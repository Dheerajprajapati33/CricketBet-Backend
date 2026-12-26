import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { validate } from '../../middleware/index.js'
import { Statement, User } from '../../models/account.js'
import { Bet } from '../../models/betting.js'
import { escapeRegex, logAudit } from '../../utils/audit.js'
import { ApiError, notFound } from '../../utils/errors.js'
import { fromMinor } from '../../utils/money.js'

const router = Router()

const adminBetView = (b, username) => ({
  id: String(b._id),
  userId: String(b.userId),
  username: username ?? 'unknown',
  matchId: b.matchId,
  matchTitle: b.matchName,
  marketId: b.marketId,
  marketName: b.marketName,
  runnerId: b.runnerId ?? null,
  runnerName: b.runnerName,
  betType: b.betType,
  odds: b.odds,
  stake: fromMinor(b.stake),
  liability: fromMinor(b.liability),
  potentialProfit: fromMinor(b.profit),
  status: b.status === 'OPEN' ? 'UNSETTLED' : b.status,
  pnl: b.profitLoss == null ? 0 : fromMinor(b.profitLoss),
  isFancy: b.kind === 'FANCY',
  fancyRuns: b.fancyRuns ?? null,
  placedAt: b.createdAt,
})

const listQuery = z.object({
  status: z.string().toUpperCase().pipe(z.enum(['ALL', 'UNSETTLED', 'OPEN', 'WON', 'LOST', 'VOID'])).default('ALL'),
  matchId: z.string().trim().optional(),
  userId: z.string().trim().optional(),
  search: z.string().trim().max(80).optional(),
})

router.get('/', validate({ query: listQuery }), async (req, res) => {
  const q = req.valid.query
  const filter = {}
  if (q.status !== 'ALL') filter.status = q.status === 'UNSETTLED' ? 'OPEN' : q.status
  if (q.matchId) filter.matchId = q.matchId
  if (q.userId && mongoose.isValidObjectId(q.userId)) filter.userId = q.userId
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' }
    const matchingUsers = await User.find({ username: rx }).select('_id').lean()
    const or = [{ matchName: rx }, { runnerName: rx }, { marketName: rx }]
    if (mongoose.isValidObjectId(q.search)) or.push({ _id: q.search })
    if (matchingUsers.length) or.push({ userId: { $in: matchingUsers.map((u) => u._id) } })
    filter.$or = or
  }

  const bets = await Bet.find(filter).sort({ createdAt: -1 }).limit(200).lean()
  const userIds = [...new Set(bets.map((b) => String(b.userId)))]
  const users = await User.find({ _id: { $in: userIds } }).select('username').lean()
  const userMap = new Map(users.map((u) => [String(u._id), u.username]))

  res.json({ bets: bets.map((b) => adminBetView(b, userMap.get(String(b.userId)))) })
})

router.post('/:betId/settle', validate({ body: z.object({ outcome: z.enum(['WON', 'LOST']) }) }), async (req, res) => {
  const { betId } = req.params
  const { outcome } = req.valid.body
  if (!mongoose.isValidObjectId(betId)) throw notFound('Bet')

  const result = await mongoose.connection.transaction(async (session) => {
    const bet = await Bet.findById(betId).session(session).lean()
    if (!bet) throw notFound('Bet')
    if (bet.status !== 'OPEN') throw new ApiError(409, 'ALREADY_SETTLED', 'Bet is already settled')

    const pl = outcome === 'WON' ? bet.profit : -bet.liability
    const claimed = await Bet.findOneAndUpdate(
      { _id: bet._id, status: 'OPEN' },
      { $set: { status: outcome, profitLoss: pl, result: outcome, settledAt: new Date() } },
      { returnDocument: 'after', session },
    ).lean()
    if (!claimed) throw new ApiError(409, 'ALREADY_SETTLED', 'Bet is already settled')

    const user = await User.findByIdAndUpdate(
      bet.userId,
      { $inc: { balance: pl, exposure: -bet.liability, netPnl: pl } },
      { returnDocument: 'after', session },
    ).lean()
    if (user) {
      await Statement.create([{
        userId: user._id,
        type: 'SETTLEMENT',
        credit: Math.max(pl, 0),
        debit: Math.max(-pl, 0),
        balance: user.balance,
        exposure: user.exposure,
        betId: bet._id,
        description: `Admin settled (${outcome}): ${bet.matchName} / ${bet.runnerName}`,
      }], { session })
    }
    await logAudit(req.admin?.username, 'SETTLE_BET', betId, `Outcome: ${outcome}`, session)
    return adminBetView(claimed, user?.username)
  })

  res.json({ success: true, bet: result })
})

router.post('/:betId/void', validate({ body: z.object({ reason: z.string().trim().max(200).default('Admin voided') }) }), async (req, res) => {
  const { betId } = req.params
  const { reason } = req.valid.body
  if (!mongoose.isValidObjectId(betId)) throw notFound('Bet')

  const result = await mongoose.connection.transaction(async (session) => {
    const bet = await Bet.findById(betId).session(session).lean()
    if (!bet) throw notFound('Bet')
    if (bet.status !== 'OPEN') throw new ApiError(409, 'ALREADY_SETTLED', 'Bet is already settled')

    const claimed = await Bet.findOneAndUpdate(
      { _id: bet._id, status: 'OPEN' },
      { $set: { status: 'VOID', profitLoss: 0, result: 'Void', settledAt: new Date() } },
      { returnDocument: 'after', session },
    ).lean()
    if (!claimed) throw new ApiError(409, 'ALREADY_SETTLED', 'Bet is already settled')

    const user = await User.findByIdAndUpdate(
      bet.userId,
      { $inc: { exposure: -bet.liability } },
      { returnDocument: 'after', session },
    ).lean()
    if (user) {
      await Statement.create([{
        userId: user._id,
        type: 'SETTLEMENT',
        credit: 0,
        debit: 0,
        balance: user.balance,
        exposure: user.exposure,
        betId: bet._id,
        description: `Admin voided: ${bet.matchName} / ${bet.runnerName} (${reason})`,
      }], { session })
    }
    await logAudit(req.admin?.username, 'VOID_BET', betId, reason, session)
    return adminBetView(claimed, user?.username)
  })

  res.json({ success: true, bet: result })
})

export default router
