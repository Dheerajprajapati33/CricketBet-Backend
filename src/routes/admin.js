// Odds feed / admin panel ke liye. Har request mein header: x-admin-key
import { Router } from 'express'
import { z } from 'zod'
import { admin, validate } from '../middleware/index.js'
import { findMarket, Match, Tournament } from '../models/cricket.js'
import { publish } from '../services/live.js'
import { settleMarket } from '../services/betting.js'
import { ApiError, notFound } from '../utils/errors.js'
import { detailView } from '../utils/views.js'

const router = Router()
router.use(admin)

const id = z.string().regex(/^[\w-]{1,64}$/, 'Only letters, numbers, - and _')
const text = z.string().trim().min(1).max(200)
const level = z.object({ price: z.number().positive().max(100000), size: z.number().min(0).default(0) })
const runner = z.object({
  runnerId: id, name: text, suspended: z.boolean().default(false),
  back: z.array(level).max(3).default([]), lay: z.array(level).max(3).default([]),
})
const limits = { marketId: id, name: text, minStake: z.number().int().positive().default(100), maxStake: z.number().int().positive().default(25000), suspended: z.boolean().default(false) }
const market = z.object({ ...limits, runners: z.array(runner).min(2).max(20) })
// Decimal odds 1 se upar hone chahiye, warna profit zero ya minus ho jayega
const oddsMarket = market.refine((m) => m.runners.every((r) => [...r.back, ...r.lay].every((l) => l.price > 1)), 'Match odds must be above 1')
const runs = z.number().int().min(0).max(5000)
const rate = z.number().positive().max(10000)
const fancy = z.object({ ...limits, category: text.default('Session'), noRuns: runs, noRate: rate, yesRuns: runs, yesRate: rate })
const score = z.object({
  team1Score: z.string().max(60).default(''), team2Score: z.string().max(60).default(''), statusText: z.string().max(200).default(''),
  recentBalls: z.array(z.string().max(6)).max(24).default([]), crr: z.number().min(0).nullish(),
})
const matchBody = z.object({
  tournamentId: id, name: text, team1: text.optional(), team2: text.optional(), startTime: z.coerce.date(),
  status: z.enum(['UPCOMING', 'LIVE', 'COMPLETED']).default('UPCOMING'),
  isVirtual: z.boolean().default(false), isPremium: z.boolean().default(false), hasTv: z.boolean().default(false), inTicker: z.boolean().default(false),
  noticeText: z.string().max(500).default(''), scoreSummary: score.nullable().default(null),
  matchOdds: oddsMarket.nullable().default(null), bookmaker: market.nullable().default(null), toss: market.nullable().default(null),
  fancyMarkets: z.array(fancy).max(200).default([]),
}).refine((m) => {
  const ids = [m.matchOdds, m.bookmaker, m.toss, ...m.fancyMarkets].filter(Boolean).map((k) => k.marketId)
  return new Set(ids).size === ids.length
}, 'marketId must be unique inside a match')
const params = z.object({ matchId: id })
const marketParams = z.object({ matchId: id, marketId: id })

router.put('/tournaments/:tournamentId', validate({ params: z.object({ tournamentId: id }), body: z.object({ name: text, order: z.number().int().default(0) }) }), async (req, res) => {
  const { tournamentId } = req.valid.params
  await Tournament.updateOne({ tournamentId }, { $set: req.valid.body }, { upsert: true })
  res.json({ tournamentId, ...req.valid.body })
})

// Naya match. Bane hue match ke odds PATCH se badlo.
router.post('/matches/:matchId', validate({ params, body: matchBody }), async (req, res) => {
  const { matchId } = req.valid.params
  if (!(await Tournament.exists({ tournamentId: req.valid.body.tournamentId }))) throw notFound('Tournament')
  if (await Match.exists({ matchId })) throw new ApiError(409, 'ALREADY_EXISTS', 'This match already exists')
  const match = await Match.create({ matchId, ...req.valid.body })
  res.status(201).json({ match: detailView(match.toObject()) })
})

const matchPatch = z.object({
  status: z.enum(['UPCOMING', 'LIVE', 'COMPLETED']), startTime: z.coerce.date(), hasTv: z.boolean(), inTicker: z.boolean(),
  noticeText: z.string().max(500), scoreSummary: score,
}).partial().refine((b) => Object.keys(b).length, 'Nothing to update')
router.patch('/matches/:matchId', validate({ params, body: matchPatch }), async (req, res) => {
  const { matchId } = req.valid.params
  const match = await Match.findOneAndUpdate({ matchId }, { $set: req.valid.body }, { returnDocument: 'after' }).lean()
  if (!match) throw notFound('Match')
  const { scoreSummary, ...rest } = req.valid.body
  if (scoreSummary) publish(matchId, 'score_update', match.scoreSummary)
  if (Object.keys(rest).length) publish(matchId, 'market_status', { status: match.status, noticeText: match.noticeText, startTime: match.startTime })
  res.json({ match: detailView(match) })
})

router.post('/matches/:matchId/fancy', validate({ params, body: fancy }), async (req, res) => {
  const { matchId } = req.valid.params
  const f = req.valid.body
  const taken = ['matchOdds', 'bookmaker', 'toss', 'fancyMarkets'].map((k) => ({ [`${k}.marketId`]: f.marketId }))
  const r = await Match.updateOne({ matchId, $nor: taken }, { $push: { fancyMarkets: f } })
  if (!r.matchedCount) {
    if (await Match.exists({ matchId })) throw new ApiError(409, 'ALREADY_EXISTS', 'This marketId already exists')
    throw notFound('Match')
  }
  publish(matchId, 'fancy_update', f)
  res.status(201).json({ market: f })
})

const marketPatch = z.object({
  suspended: z.boolean(), minStake: z.number().int().positive(), maxStake: z.number().int().positive(),
  runners: z.array(z.object({ runnerId: id, suspended: z.boolean().optional(), back: z.array(level).max(3).optional(), lay: z.array(level).max(3).optional() })).max(20),
  noRuns: runs, noRate: rate, yesRuns: runs, yesRate: rate,
}).partial().refine((b) => Object.keys(b).length, 'Nothing to update')
router.patch('/matches/:matchId/markets/:marketId', validate({ params: marketParams, body: marketPatch }), async (req, res) => {
  const { matchId, marketId } = req.valid.params
  const { runners, ...body } = req.valid.body
  const match = await Match.findOne({ matchId }).lean()
  const found = match && findMarket(match, marketId)
  if (!found) throw notFound('Market')
  const { kind, market: current, path } = found
  if (current.settled) throw new ApiError(409, 'MARKET_CLOSED', 'This market is settled')
  const fancyKeys = ['noRuns', 'noRate', 'yesRuns', 'yesRate']
  if (kind === 'FANCY' ? runners : fancyKeys.some((k) => k in body)) throw new ApiError(400, 'VALIDATION', 'These fields do not belong to this market')

  const set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`${path}.${k}`, v]))
  for (const r of runners ?? []) {
    const i = current.runners.findIndex((x) => x.runnerId === r.runnerId)
    if (i < 0) throw notFound(`Runner ${r.runnerId}`)
    if (kind === 'MATCH_ODDS' && [...(r.back ?? []), ...(r.lay ?? [])].some((l) => l.price <= 1)) throw new ApiError(400, 'VALIDATION', 'Match odds must be above 1')
    for (const k of ['suspended', 'back', 'lay']) if (r[k] !== undefined) set[`${path}.runners.${i}.${k}`] = r[k]
  }
  const next = await Match.findOneAndUpdate(
    { matchId, [`${path}.marketId`]: marketId, [`${path}.settled`]: false }, { $set: set }, { returnDocument: 'after' },
  ).lean()
  if (!next) throw new ApiError(409, 'MARKET_CLOSED', 'This market is settled')
  const updated = findMarket(next, marketId).market
  if ('suspended' in body) publish(matchId, 'market_status', { marketId, suspended: updated.suspended, settled: false })
  if (kind === 'FANCY') publish(matchId, 'fancy_update', updated)
  else publish(matchId, 'odds_update', updated)
  res.json({ market: updated })
})

// result: jeetne wala runnerId, fancy ke liye final runs, ya null = sab bets void
router.post('/matches/:matchId/markets/:marketId/settle', validate({ params: marketParams, body: z.object({ result: z.union([z.string(), z.number(), z.null()]) }) }), async (req, res) => {
  const { matchId, marketId } = req.valid.params
  res.json(await settleMarket(matchId, marketId, req.valid.body.result))
})

export default router
