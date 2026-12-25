import { Router } from 'express'
import { z } from 'zod'
import { auth, betLimit, validate } from '../middleware/index.js'
import { Bet } from '../models/betting.js'
import { placeBet } from '../services/betting.js'
import { KINDS } from '../utils/bets.js'
import { dateFilter, reportQuery } from '../utils/dates.js'
import { betView, userView } from '../utils/views.js'

const router = Router()
router.use(auth)

const id = z.string().trim().min(1).max(64)
const placeBody = z.object({
  matchId: id,
  marketId: id,
  runnerId: id.nullish(),
  betType: z.string().toUpperCase().pipe(z.enum(['BACK', 'LAY', 'YES', 'NO'])).transform((t) => ({ YES: 'BACK', NO: 'LAY' })[t] ?? t),
  odds: z.number().positive().max(100000),
  stake: z.number().int('Stake must be a whole number').positive().max(1e9),
  isFancy: z.boolean().default(false),
  fancyRuns: z.number().int().min(0).nullish(),
  isOneClick: z.boolean().default(false),
}).superRefine((b, ctx) => {
  if (b.isFancy && b.fancyRuns == null) ctx.addIssue({ code: 'custom', path: ['fancyRuns'], message: 'fancyRuns is required for fancy bets' })
  if (!b.isFancy && !b.runnerId) ctx.addIssue({ code: 'custom', path: ['runnerId'], message: 'runnerId is required' })
})
const placeHeaders = z.object({ 'idempotency-key': z.string().min(8).max(100).optional() })

router.post('/place', betLimit, validate({ body: placeBody, headers: placeHeaders }), async (req, res) => {
  const { bet, user } = await placeBet(req.user, req.valid.body, req.valid.headers['idempotency-key'])
  const { balance, exposure, available } = userView(user)
  res.status(201).json({ bet: betView(bet), balance, exposure, available })
})

async function list(res, filter, sort, { page, limit }) {
  const [items, total] = await Promise.all([
    Bet.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    Bet.countDocuments(filter),
  ])
  res.json({ items: items.map(betView), total, page, limit })
}

const historyQuery = z.object({
  ...reportQuery,
  status: z.string().toUpperCase().pipe(z.enum(['ALL', 'WON', 'LOST', 'VOID'])).default('ALL'),
  search: z.string().trim().max(60).optional(),
})
router.get('/history', validate({ query: historyQuery }), (req, res) => {
  const q = req.valid.query
  const filter = { userId: req.user._id, status: q.status === 'ALL' ? { $ne: 'OPEN' } : q.status, ...dateFilter('settledAt', q) }
  if (q.search) {
    const rx = { $regex: q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
    filter.$or = [{ matchName: rx }, { marketName: rx }, { runnerName: rx }]
  }
  return list(res, filter, { settledAt: -1, _id: -1 }, q)
})

const kindOf = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v, k]))
const unsettledQuery = z.object({ ...reportQuery, market: z.enum(['ALL', ...Object.values(KINDS)]).default('ALL'), matchId: id.optional() })
router.get('/unsettled', validate({ query: unsettledQuery }), (req, res) => {
  const q = req.valid.query
  const filter = { userId: req.user._id, status: 'OPEN', ...dateFilter('createdAt', q) }
  if (q.market !== 'ALL') filter.kind = kindOf[q.market]
  if (q.matchId) filter.matchId = q.matchId
  return list(res, filter, { createdAt: -1, _id: -1 }, q)
})

export default router
