import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/index.js'
import { Bet } from '../../models/betting.js'
import { findMarket, Match, Tournament } from '../../models/cricket.js'
import { settleMarket } from '../../services/betting.js'
import { publish } from '../../services/live.js'
import { escapeRegex, logAudit } from '../../utils/audit.js'
import { ApiError, notFound } from '../../utils/errors.js'
import { detailView } from '../../utils/views.js'

const router = Router()

const id = z.string().regex(/^[\w-]{1,64}$/, 'Only letters, numbers, - and _')
const text = z.string().trim().min(1).max(200)
const level = z.object({ price: z.number().positive().max(100000), size: z.coerce.number().min(0).default(0) })
const runner = z.object({
  runnerId: id, name: text, suspended: z.boolean().default(false),
  back: z.array(level).max(3).default([]), lay: z.array(level).max(3).default([]),
})
const limits = { marketId: id, name: text, minStake: z.number().int().positive().default(100), maxStake: z.number().int().positive().default(25000), suspended: z.boolean().default(false) }
const market = z.object({ ...limits, runners: z.array(runner).min(2).max(20) })
const oddsMarket = market.refine((m) => m.runners.every((r) => [...r.back, ...r.lay].every((l) => l.price > 1)), 'Match odds must be above 1')
const runs = z.number().int().min(0).max(5000)
const rate = z.number().positive().max(10000)
const fancy = z.object({ ...limits, category: text.default('Session'), noRuns: runs, noRate: rate, yesRuns: runs, yesRate: rate })
const score = z.object({
  team1Score: z.string().max(60).default(''), team2Score: z.string().max(60).default(''), statusText: z.string().max(200).default(''),
  recentBalls: z.array(z.string().max(6)).max(24).default([]), crr: z.coerce.number().min(0).nullish(),
})

const matchBody = z.object({
  tournamentId: id, name: text, team1: text.optional(), team2: text.optional(), startTime: z.coerce.date(),
  hasDraw: z.boolean().default(false),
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

// Admin Panel: GET /matches
const listQuery = z.object({
  filter: z.string().toUpperCase().pipe(z.enum(['ALL', 'LIVE', 'UPCOMING', 'VIRTUAL', 'PREMIUM'])).default('ALL'),
  search: z.string().trim().max(80).optional(),
})

router.get('/matches', validate({ query: listQuery }), async (req, res) => {
  const { filter: f, search } = req.valid.query
  const query = {}
  if (f === 'LIVE') query.status = 'LIVE'
  else if (f === 'UPCOMING') query.status = 'UPCOMING'
  else if (f === 'VIRTUAL') query.isVirtual = true
  else if (f === 'PREMIUM') query.isPremium = true

  const tournaments = await Tournament.find().lean()
  const tMap = new Map(tournaments.map((t) => [t.tournamentId, t.name]))

  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' }
    const matchingT = tournaments.filter((t) => new RegExp(escapeRegex(search), 'i').test(t.name)).map((t) => t.tournamentId)
    query.$or = [{ matchId: rx }, { name: rx }, ...(matchingT.length ? [{ tournamentId: { $in: matchingT } }] : [])]
  }

  const list = await Match.find(query).sort({ startTime: -1 }).limit(200).lean()
  res.json({
    matches: list.map((m) => ({
      id: m.matchId,
      title: m.name,
      team1: m.team1,
      team2: m.team2,
      hasDraw: Boolean(m.hasDraw),
      tournament: tMap.get(m.tournamentId) ?? m.tournamentId,
      tournamentId: m.tournamentId,
      dateTimeIST: m.startTime,
      status: m.status,
      isLive: m.status === 'LIVE',
      isVirtual: m.isVirtual,
      isPremium: m.isPremium,
      isFeaturedTicker: m.inTicker,
      hasTv: m.hasTv,
      hasFancy: m.fancyMarkets.some((x) => !x.settled),
      hasBookmaker: Boolean(m.bookmaker && !m.bookmaker.settled),
      hasToss: Boolean(m.toss && !m.toss.settled),
    })),
  })
})

// Admin Panel: POST /matches (auto-generates matchId & default markets)
const createPanelMatchBody = z.object({
  tournamentId: id,
  team1: text,
  team2: text,
  dateTimeIST: z.string().optional(),
  startTime: z.coerce.date().optional(),
  hasDraw: z.boolean().default(false),
  isLive: z.boolean().default(false),
  isVirtual: z.boolean().default(false),
  isPremium: z.boolean().default(false),
  hasTv: z.boolean().default(false),
  hasBookmaker: z.boolean().default(true),
  hasFancy: z.boolean().default(true),
  hasToss: z.boolean().default(true),
})

router.post('/matches', validate({ body: createPanelMatchBody }), async (req, res) => {
  const b = req.valid.body
  if (!(await Tournament.exists({ tournamentId: b.tournamentId }))) throw notFound('Tournament')
  const matchId = String(Math.floor(10000000 + Math.random() * 90000000))
  const r1 = { runnerId: b.team1.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 't1', name: b.team1, back: [{ price: 1.9, size: 1000 }], lay: [{ price: 1.95, size: 1000 }] }
  const r2 = { runnerId: b.team2.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 't2', name: b.team2, back: [{ price: 2.0, size: 1000 }], lay: [{ price: 2.05, size: 1000 }] }
  const runners = b.hasDraw ? [r1, r2, { runnerId: 'draw', name: 'The Draw', back: [{ price: 3.5, size: 500 }], lay: [{ price: 3.6, size: 500 }] }] : [r1, r2]

  const match = await Match.create({
    matchId,
    tournamentId: b.tournamentId,
    name: `${b.team1} v ${b.team2}`,
    team1: b.team1,
    team2: b.team2,
    hasDraw: b.hasDraw,
    startTime: b.startTime ?? new Date(),
    status: b.isLive ? 'LIVE' : 'UPCOMING',
    isVirtual: b.isVirtual,
    isPremium: b.isPremium,
    hasTv: b.hasTv,
    matchOdds: { marketId: 'match-odds', name: 'Match Odds', minStake: 100, maxStake: 50000, runners },
    bookmaker: b.hasBookmaker ? { marketId: 'bookmaker', name: 'Bookmaker', minStake: 100, maxStake: 25000, runners: runners.map((r) => ({ runnerId: r.runnerId, name: r.name, back: [], lay: [] })) } : null,
    toss: b.hasToss ? { marketId: 'toss', name: 'Toss', minStake: 100, maxStake: 500000, runners: [r1, r2].map((r) => ({ runnerId: r.runnerId, name: r.name, back: [{ price: 98, size: 25000 }], lay: [] })) } : null,
  })
  await logAudit(req.admin?.username, 'CREATE_MATCH', matchId, match.name)
  res.status(201).json({ match: detailView(match.toObject()) })
})

// Existing feed endpoint: POST /matches/:matchId
router.post('/matches/:matchId', validate({ params, body: matchBody }), async (req, res) => {
  const { matchId } = req.valid.params
  if (!(await Tournament.exists({ tournamentId: req.valid.body.tournamentId }))) throw notFound('Tournament')
  if (await Match.exists({ matchId })) throw new ApiError(409, 'ALREADY_EXISTS', 'This match already exists')
  const match = await Match.create({ matchId, ...req.valid.body })
  await logAudit(req.admin?.username, 'CREATE_MATCH', matchId, match.name)
  res.status(201).json({ match: detailView(match.toObject()) })
})

// Admin Panel: GET /matches/:matchId
router.get('/matches/:matchId', validate({ params }), async (req, res) => {
  const match = await Match.findOne({ matchId: req.valid.params.matchId }).lean()
  if (!match) throw notFound('Match')
  res.json({ match: detailView(match) })
})

const matchPatch = z.object({
  status: z.enum(['UPCOMING', 'LIVE', 'COMPLETED']),
  startTime: z.coerce.date(),
  hasTv: z.boolean(),
  inTicker: z.boolean(),
  isFeaturedTicker: z.boolean(),
  isPremium: z.boolean(),
  isLive: z.boolean(),
  noticeText: z.string().max(500),
  scoreSummary: score,
}).partial().refine((b) => Object.keys(b).length, 'Nothing to update')

router.patch('/matches/:matchId', validate({ params, body: matchPatch }), async (req, res) => {
  const { matchId } = req.valid.params
  const { isLive, isFeaturedTicker, ...rest } = req.valid.body
  const update = { ...rest }
  if (isLive !== undefined && !update.status) update.status = isLive ? 'LIVE' : 'UPCOMING'
  if (isFeaturedTicker !== undefined) update.inTicker = isFeaturedTicker

  const match = await Match.findOneAndUpdate({ matchId }, { $set: update }, { returnDocument: 'after' }).lean()
  if (!match) throw notFound('Match')
  if (update.scoreSummary) publish(matchId, 'score_update', match.scoreSummary)
  if (Object.keys(rest).length || isLive !== undefined) {
    publish(matchId, 'market_status', { status: match.status, noticeText: match.noticeText, startTime: match.startTime })
  }
  res.json({ match: detailView(match) })
})

// Admin Panel: PATCH /matches/:matchId/score-notice
router.patch('/matches/:matchId/score-notice', validate({ params, body: z.object({ scoreSummary: score.optional(), noticeText: z.string().max(500).optional() }) }), async (req, res) => {
  const { matchId } = req.valid.params
  const match = await Match.findOneAndUpdate({ matchId }, { $set: req.valid.body }, { returnDocument: 'after' }).lean()
  if (!match) throw notFound('Match')
  if (req.valid.body.scoreSummary) publish(matchId, 'score_update', match.scoreSummary)
  if (req.valid.body.noticeText !== undefined) publish(matchId, 'market_status', { noticeText: match.noticeText })
  res.json({ match: detailView(match) })
})

const marketKeyParams = z.object({ matchId: id, marketKey: z.enum(['matchOdds', 'bookmaker', 'toss']) })

// Admin Panel: PATCH /matches/:matchId/markets/:marketKey/status
router.patch('/matches/:matchId/markets/:marketKey/status', validate({ params: marketKeyParams, body: z.object({ suspended: z.boolean() }) }), async (req, res) => {
  const { matchId, marketKey } = req.valid.params
  const { suspended } = req.valid.body
  const match = await Match.findOneAndUpdate(
    { matchId, [marketKey]: { $ne: null } },
    { $set: { [`${marketKey}.suspended`]: suspended } },
    { returnDocument: 'after' },
  ).lean()
  if (!match) throw notFound('Market')
  const m = match[marketKey]
  publish(matchId, 'market_status', { marketId: m.marketId, suspended: m.suspended, settled: m.settled })
  await logAudit(req.admin?.username, suspended ? 'SUSPEND_MARKET' : 'RESUME_MARKET', `${matchId} / ${m.name}`, '')
  res.json({ market: m })
})

// Admin Panel: PUT /matches/:matchId/markets/:marketKey/odds
const oddsBody = z.object({
  runnerId: id,
  back: z.array(z.object({ odds: z.number().optional(), price: z.number().optional(), size: z.coerce.number().min(0).default(0) })).max(3).default([]),
  lay: z.array(z.object({ odds: z.number().optional(), price: z.number().optional(), size: z.coerce.number().min(0).default(0) })).max(3).default([]),
})

router.put('/matches/:matchId/markets/:marketKey/odds', validate({ params: marketKeyParams, body: oddsBody }), async (req, res) => {
  const { matchId, marketKey } = req.valid.params
  const { runnerId, back, lay } = req.valid.body
  const norm = (arr) => arr.map((l) => ({ price: l.price ?? l.odds, size: l.size }))
  const backNorm = norm(back)
  const layNorm = norm(lay)
  if ([...backNorm, ...layNorm].some((l) => !Number.isFinite(l.price) || l.price < 1.01)) {
    throw new ApiError(400, 'VALIDATION', 'All odds must be >= 1.01')
  }

  const match = await Match.findOne({ matchId }).lean()
  const current = match?.[marketKey]
  if (!current) throw notFound('Market')
  const idx = current.runners.findIndex((r) => r.runnerId === runnerId)
  if (idx < 0) throw notFound(`Runner ${runnerId}`)

  const next = await Match.findOneAndUpdate(
    { matchId },
    { $set: { [`${marketKey}.runners.${idx}.back`]: backNorm, [`${marketKey}.runners.${idx}.lay`]: layNorm } },
    { returnDocument: 'after' },
  ).lean()
  publish(matchId, 'odds_update', next[marketKey])
  res.json({ market: next[marketKey] })
})

// POST /matches/:matchId/fancy (supports both feed schema & Admin Panel schema)
const createFancyBody = z.object({
  marketId: id.optional(),
  name: text.optional(),
  title: text.optional(),
  category: text.default('Session'),
  noRuns: runs,
  noRate: rate,
  yesRuns: runs,
  yesRate: rate,
  minStake: z.number().int().positive().optional(),
  maxStake: z.number().int().positive().optional(),
  min: z.number().int().positive().optional(),
  max: z.number().int().positive().optional(),
  suspended: z.boolean().default(false),
})

router.post('/matches/:matchId/fancy', validate({ params, body: createFancyBody }), async (req, res) => {
  const { matchId } = req.valid.params
  const b = req.valid.body
  const name = b.name || b.title
  if (!name) throw new ApiError(400, 'VALIDATION', 'name or title is required')
  const f = {
    marketId: b.marketId || `fancy-${randomBytes(3).toString('hex')}`,
    name,
    category: b.category,
    noRuns: b.noRuns,
    noRate: b.noRate,
    yesRuns: b.yesRuns,
    yesRate: b.yesRate,
    minStake: b.minStake ?? b.min ?? 100,
    maxStake: b.maxStake ?? b.max ?? 25000,
    suspended: b.suspended,
  }
  const taken = ['matchOdds', 'bookmaker', 'toss', 'fancyMarkets'].map((k) => ({ [`${k}.marketId`]: f.marketId }))
  const r = await Match.updateOne({ matchId, $nor: taken }, { $push: { fancyMarkets: f } })
  if (!r.matchedCount) {
    if (await Match.exists({ matchId })) throw new ApiError(409, 'ALREADY_EXISTS', 'This marketId already exists')
    throw notFound('Match')
  }
  publish(matchId, 'fancy_update', f)
  res.status(201).json({ market: f })
})

// Admin Panel: PATCH /matches/:matchId/fancy/:fancyId
const fancyPatch = z.object({
  noRuns: runs.optional(),
  yesRuns: runs.optional(),
  noRate: rate.optional(),
  yesRate: rate.optional(),
  suspended: z.boolean().optional(),
}).refine((b) => Object.keys(b).length, 'Nothing to update')

router.patch('/matches/:matchId/fancy/:fancyId', validate({ params: z.object({ matchId: id, fancyId: id }), body: fancyPatch }), async (req, res) => {
  const { matchId, fancyId } = req.valid.params
  const set = Object.fromEntries(Object.entries(req.valid.body).map(([k, v]) => [`fancyMarkets.$.${k}`, v]))
  const next = await Match.findOneAndUpdate(
    { matchId, 'fancyMarkets.marketId': fancyId, 'fancyMarkets.settled': false },
    { $set: set },
    { returnDocument: 'after' },
  ).lean()
  if (!next) throw notFound('Fancy market')
  const updated = next.fancyMarkets.find((x) => x.marketId === fancyId)
  publish(matchId, 'fancy_update', updated)
  res.json({ market: updated })
})

// Admin Panel: POST /matches/:matchId/fancy/:fancyId/settle
router.post('/matches/:matchId/fancy/:fancyId/settle', validate({ params: z.object({ matchId: id, fancyId: id }), body: z.object({ resultRuns: runs }) }), async (req, res) => {
  const { matchId, fancyId } = req.valid.params
  const { resultRuns } = req.valid.body
  const out = await settleMarket(matchId, fancyId, resultRuns)
  await logAudit(req.admin?.username, 'SETTLE_FANCY', `${matchId} / ${fancyId}`, `Result runs: ${resultRuns}`)
  res.json({ success: true, settledCount: out.settledBets, resultRuns })
})

// Existing feed endpoint: PATCH /matches/:matchId/markets/:marketId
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

// Existing feed endpoint: POST /matches/:matchId/markets/:marketId/settle
router.post('/matches/:matchId/markets/:marketId/settle', validate({ params: marketParams, body: z.object({ result: z.union([z.string(), z.number(), z.null()]) }) }), async (req, res) => {
  const { matchId, marketId } = req.valid.params
  res.json(await settleMarket(matchId, marketId, req.valid.body.result))
})

export default router
