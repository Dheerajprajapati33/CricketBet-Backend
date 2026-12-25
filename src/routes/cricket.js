import { Router } from 'express'
import { z } from 'zod'
import { auth, validate } from '../middleware/index.js'
import { User } from '../models/account.js'
import { Match, Tournament } from '../models/cricket.js'
import { ApiError, notFound } from '../utils/errors.js'
import { detailView, lobbyView, tickerView } from '../utils/views.js'

const router = Router()
const flag = z.enum(['true', 'false', '1', '0', '']).optional().transform((v) => v === 'true' || v === '1')
const lobbyQuery = z.object({
  live: flag, virtual: flag, premium: flag,
  tournament: z.string().trim().max(64).optional(),
  search: z.string().trim().max(60).optional(),
  viewBy: z.string().toUpperCase().pipe(z.enum(['TIME', 'COMPETITION'])).default('TIME'),
})
const matchParams = z.object({ matchId: z.string().regex(/^[\w-]{1,64}$/, 'Match id is not valid') })
const notOver = { status: { $ne: 'COMPLETED' } }
const byTime = { startTime: 1, matchId: 1 }
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

router.get('/tournaments', async (_req, res) => {
  const [tournaments, matches] = await Promise.all([
    Tournament.find().sort({ order: 1, name: 1 }).lean(),
    Match.find(notOver).select('matchId name tournamentId startTime status').sort(byTime).lean(),
  ])
  res.json({
    tournaments: tournaments.map((t) => ({
      tournamentId: t.tournamentId, name: t.name,
      matches: matches.filter((m) => m.tournamentId === t.tournamentId).map(tickerView),
    })),
  })
})

router.get('/matches/ticker', async (_req, res) => {
  const matches = await Match.find({ ...notOver, inTicker: true }).select('matchId name startTime status').sort(byTime).limit(20).lean()
  res.json({ matches: matches.map(tickerView) })
})

router.get('/matches', validate({ query: lobbyQuery }), async (req, res) => {
  const { live, virtual, premium, tournament, search, viewBy } = req.valid.query
  const filter = { ...notOver }
  // Ek se zyada filter on ho to koi bhi ek match hona kaafi hai
  const any = [live && { status: 'LIVE' }, virtual && { isVirtual: true }, premium && { isPremium: true }].filter(Boolean)
  if (any.length) filter.$or = any
  if (tournament) filter.tournamentId = tournament
  if (search) filter.name = { $regex: escape(search), $options: 'i' }
  const matches = (await Match.find(filter).sort(byTime).limit(500).lean()).map(lobbyView)
  if (viewBy === 'TIME') return res.json({ viewBy, matches })
  const tournaments = await Tournament.find().sort({ order: 1, name: 1 }).lean()
  const groups = tournaments
    .map((t) => ({ tournamentId: t.tournamentId, name: t.name, matches: matches.filter((m) => m.tournamentId === t.tournamentId) }))
    .filter((g) => g.matches.length)
  res.json({ viewBy, matches, groups })
})

router.get('/matches/:matchId', validate({ params: matchParams }), async (req, res) => {
  const match = await Match.findOne({ matchId: req.valid.params.matchId }).lean()
  if (!match) throw notFound('Match')
  res.json({ match: detailView(match) })
})

router.get('/pinned', auth, async (req, res) => {
  const matches = await Match.find({ ...notOver, matchId: { $in: req.user.pinned } }).sort(byTime).lean()
  res.json({ matchIds: req.user.pinned, matches: matches.map(tickerView) })
})
router.route('/pinned/:matchId')
  .all(auth, validate({ params: matchParams }))
  .get((req, res) => res.json({ matchId: req.valid.params.matchId, pinned: req.user.pinned.includes(req.valid.params.matchId) }))
  .post(async (req, res) => {
    const { matchId } = req.valid.params
    if (!(await Match.exists({ matchId }))) throw notFound('Match')
    const r = await User.updateOne(
      { _id: req.user._id, $or: [{ pinned: matchId }, { 'pinned.99': { $exists: false } }] },
      { $addToSet: { pinned: matchId } },
    )
    if (!r.matchedCount) throw new ApiError(409, 'PIN_LIMIT', 'You can pin up to 100 matches')
    res.json({ matchId, pinned: true })
  })
  .delete(async (req, res) => {
    await User.updateOne({ _id: req.user._id }, { $pull: { pinned: req.valid.params.matchId } })
    res.json({ matchId: req.valid.params.matchId, pinned: false })
  })

export default router
