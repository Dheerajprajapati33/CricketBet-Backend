import mongoose from 'mongoose'
import { Statement, User } from '../models/account.js'
import { SystemSetting } from '../models/admin.js'
import { Bet, MarketResult } from '../models/betting.js'
import { findMarket, Match } from '../models/cricket.js'
import { amounts, outcome } from '../utils/bets.js'
import { ApiError, isDuplicate, notFound } from '../utils/errors.js'
import { fromMinor, toMinor } from '../utils/money.js'
import { publish } from './live.js'

const conflict = (code, message, details) => new ApiError(409, code, message, details)

// Client ke bheje odds/naam par bharosa nahi: price, naam aur limits database se aate hain.
function quote(match, req) {
  const found = match && match.status !== 'COMPLETED' && findMarket(match, req.marketId)
  if (!found || found.market.settled) throw conflict('MARKET_CLOSED', 'This market is closed')
  const { kind, market } = found
  if (req.isFancy !== (kind === 'FANCY')) throw new ApiError(400, 'VALIDATION', 'isFancy does not match this market')
  if (market.suspended) throw conflict('MARKET_SUSPENDED', 'Market is suspended')

  const back = req.betType === 'BACK'
  let odds, fancyRuns, runner
  if (kind === 'FANCY') {
    fancyRuns = back ? market.yesRuns : market.noRuns
    odds = back ? market.yesRate : market.noRate
    if (fancyRuns == null || !odds) throw conflict('MARKET_SUSPENDED', 'Market is suspended')
    const worse = fancyRuns === req.fancyRuns
      ? (back ? odds < req.odds : odds > req.odds)
      : (back ? fancyRuns > req.fancyRuns : fancyRuns < req.fancyRuns)
    if (worse) throw conflict('ODDS_CHANGED', 'The line has changed', { odds, fancyRuns })
  } else {
    runner = market.runners.find((r) => r.runnerId === req.runnerId)
    if (!runner) throw notFound('Runner')
    odds = runner[back ? 'back' : 'lay'][0]?.price
    if (runner.suspended || !odds) throw conflict('MARKET_SUSPENDED', 'This selection is suspended')
    if (back ? odds < req.odds : odds > req.odds) throw conflict('ODDS_CHANGED', 'The odds have changed', { odds })
  }
  if (req.stake < market.minStake) throw new ApiError(400, 'STAKE_LIMIT', `Minimum stake is ${market.minStake}`)
  if (req.stake > market.maxStake) throw new ApiError(400, 'STAKE_LIMIT', `Maximum stake is ${market.maxStake}`)
  return { kind, market, odds, fancyRuns, runner }
}

export async function placeBet(user, req, idempotencyKey) {
  if (user.status === 'SUSPENDED') throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'Your account is suspended')
  if (user.betLocked) throw new ApiError(403, 'BET_LOCKED', 'Betting is locked on your account')
  const settings = await SystemSetting.findOne({ key: 'global' }).lean()
  if (settings?.maintenanceMode) throw new ApiError(503, 'MAINTENANCE_MODE', 'Platform is under maintenance')

  const existing = () => Bet.findOne({ userId: user._id, idempotencyKey }).lean()
  if (idempotencyKey) {
    const old = await existing()
    if (old) return { bet: old, user: await User.findById(user._id).lean() }
  }
  try {
    return await mongoose.connection.transaction(async (session) => {
      const match = await Match.findOne({ matchId: req.matchId }).session(session).lean()
      const q = quote(match, req)
      if (settings?.globalMinStake && req.stake < settings.globalMinStake) {
        throw new ApiError(400, 'STAKE_LIMIT', `Minimum global stake is ${settings.globalMinStake}`)
      }
      if (settings?.globalMaxStake && req.stake > settings.globalMaxStake) {
        throw new ApiError(400, 'STAKE_LIMIT', `Maximum global stake is ${settings.globalMaxStake}`)
      }
      const stake = toMinor(req.stake)
      const { profit, liability } = amounts(q.kind, req.betType, q.odds, stake)
      if (settings?.maxExposurePerUser && (user.exposure + liability) > toMinor(settings.maxExposurePerUser)) {
        throw conflict('EXPOSURE_LIMIT', 'Maximum exposure limit exceeded')
      }

      // liability <= balance - exposure, check aur update ek hi atomic step mein
      const updated = await User.findOneAndUpdate(
        { _id: user._id, $expr: { $gte: [{ $subtract: ['$balance', '$exposure'] }, liability] } },
        { $inc: { exposure: liability, totalBets: 1 } },
        { returnDocument: 'after', session },
      ).lean()
      if (!updated) throw conflict('INSUFFICIENT_BALANCE', 'Not enough coins for this bet')

      const [bet] = await Bet.create([{
        userId: user._id, matchId: match.matchId, matchName: match.name,
        marketId: q.market.marketId, marketName: q.market.name, kind: q.kind,
        runnerId: q.runner?.runnerId, runnerName: q.runner?.name ?? q.market.name,
        betType: req.betType, odds: q.odds, fancyRuns: q.fancyRuns, stake, profit, liability,
        isOneClick: req.isOneClick, idempotencyKey, expiresAt: user.expiresAt,
      }], { session })
      // Bet lagne par balance nahi, sirf exposure badalta hai
      await Statement.create([{
        userId: user._id, type: 'BET', balance: updated.balance, exposure: updated.exposure, betId: bet._id, expiresAt: user.expiresAt,
        description: `Bet placed: ${match.name} / ${bet.marketName} / ${bet.runnerName} ${bet.betType} ${bet.fancyRuns != null ? `${bet.fancyRuns} @ ` : '@ '}${bet.odds}, stake ${req.stake}, exposure ${fromMinor(liability)}`,
      }], { session })
      return { bet: bet.toObject(), user: updated }
    })
  } catch (err) {
    // Do ek jaisi request saath aayi: pehli wali bet hi lautao
    if (idempotencyKey && isDuplicate(err)) return { bet: await existing(), user: await User.findById(user._id).lean() }
    throw err
  }
}

/* ---------- settlement ---------- */

export async function settleMarket(matchId, marketId, result) {
  const match = await Match.findOne({ matchId }).lean()
  const found = match && findMarket(match, marketId)
  if (!found) throw notFound('Market')
  const { kind, market, path } = found

  let label = 'Void'
  if (result !== null) {
    if (kind === 'FANCY') {
      if (!Number.isInteger(result) || result < 0) throw new ApiError(400, 'VALIDATION', 'Fancy result must be a whole number')
      label = String(result)
    } else {
      const winner = market.runners.find((r) => r.runnerId === result)
      if (!winner) throw new ApiError(400, 'VALIDATION', 'Result must be a runnerId of this market')
      label = winner.name
    }
  }

  // Result pehle pakka hota hai. Uske baad server band bhi ho jaye to sweep() baaki bets poori karega.
  try {
    await MarketResult.create({ matchId, marketId, result, label })
  } catch (err) {
    if (!isDuplicate(err)) throw err
    const old = await MarketResult.findOne({ matchId, marketId }).lean()
    if (old.result !== result) throw conflict('ALREADY_SETTLED', `Market is already settled as ${old.label}`)
  }
  await Match.updateOne({ matchId, [`${path}.marketId`]: marketId }, { $set: { [`${path}.settled`]: true, [`${path}.suspended`]: true } })
  publish(matchId, 'market_status', { marketId, suspended: true, settled: true, result: label })
  return { matchId, marketId, result: label, settledBets: await settleOpenBets({ matchId, marketId, result, label }) }
}

async function settleOpenBets({ matchId, marketId, result, label }) {
  let done = 0
  const bets = Bet.find({ status: 'OPEN', matchId, marketId }).lean().cursor()
  for await (const bet of bets) if (await settleBet(bet, result, label)) done++
  return done
}

// Dobara chalane par bhi surakshit: sirf OPEN bet ko hi uthata hai
function settleBet(bet, result, label) {
  const { status, pl } = outcome(bet, result)
  return mongoose.connection.transaction(async (session) => {
    const claimed = await Bet.findOneAndUpdate(
      { _id: bet._id, status: 'OPEN' },
      { $set: { status, profitLoss: pl, result: label, settledAt: new Date() } },
      { session },
    ).lean()
    if (!claimed) return false
    const user = await User.findByIdAndUpdate(bet.userId, { $inc: { balance: pl, exposure: -bet.liability, netPnl: pl } }, { returnDocument: 'after', session }).lean()
    if (user) {
      await Statement.create([{
        userId: user._id, type: 'SETTLEMENT', credit: Math.max(pl, 0), debit: Math.max(-pl, 0),
        balance: user.balance, exposure: user.exposure, betId: bet._id, expiresAt: user.expiresAt,
        description: `${status}: ${bet.matchName} / ${bet.marketName} / ${bet.runnerName} ${bet.betType}, result ${label}`,
      }], { session })
    }
    return true
  })
}

// Adhoori settlement (crash, ya settle ke bilkul saath aayi bet) poori karta hai
export async function sweep() {
  const groups = await Bet.aggregate([
    { $match: { status: 'OPEN' } },
    { $group: { _id: { matchId: '$matchId', marketId: '$marketId' } } },
    { $lookup: { from: MarketResult.collection.name, let: { m: '$_id.matchId', k: '$_id.marketId' }, as: 'r',
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$matchId', '$$m'] }, { $eq: ['$marketId', '$$k'] }] } } }] } },
    { $match: { 'r.0': { $exists: true } } },
  ])
  for (const g of groups) await settleOpenBets(g.r[0])
}

export function startSweeper() {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    try { await sweep() } catch (err) { console.error('Settlement sweep failed', err) } finally { running = false }
  }, 15_000)
  return () => clearInterval(timer)
}
