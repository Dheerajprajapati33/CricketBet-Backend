import mongoose, { Schema } from 'mongoose'

const level = new Schema({ price: { type: Number, required: true }, size: { type: Number, default: 0 } }, { _id: false })
const runner = new Schema({
  runnerId: { type: String, required: true },
  name: { type: String, required: true },
  suspended: { type: Boolean, default: false },
  back: { type: [level], default: [] }, // [0] sabse achha price
  lay: { type: [level], default: [] },
}, { _id: false })

const limits = {
  marketId: { type: String, required: true },
  minStake: { type: Number, default: 100 },
  maxStake: { type: Number, default: 25000 },
  suspended: { type: Boolean, default: false },
  settled: { type: Boolean, default: false },
}
const market = new Schema({ ...limits, name: { type: String, required: true }, runners: [runner] }, { _id: false })
const fancy = new Schema({
  ...limits,
  name: { type: String, required: true },
  category: { type: String, default: 'Session' },
  noRuns: Number, noRate: Number, yesRuns: Number, yesRate: Number,
}, { _id: false })

const matchSchema = new Schema({
  matchId: { type: String, required: true, unique: true },
  tournamentId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  team1: String,
  team2: String,
  hasDraw: { type: Boolean, default: false },
  startTime: { type: Date, required: true },
  status: { type: String, enum: ['UPCOMING', 'LIVE', 'COMPLETED'], default: 'UPCOMING' },
  isVirtual: { type: Boolean, default: false },
  isPremium: { type: Boolean, default: false },
  hasTv: { type: Boolean, default: false },
  inTicker: { type: Boolean, default: false },
  noticeText: { type: String, default: '' },
  scoreSummary: {
    type: new Schema({ team1Score: String, team2Score: String, statusText: String, recentBalls: [String], crr: Number }, { _id: false }),
    default: null,
  },
  matchOdds: { type: market, default: null },
  bookmaker: { type: market, default: null },
  toss: { type: market, default: null },
  fancyMarkets: { type: [fancy], default: [] },
}, { timestamps: true })
matchSchema.index({ status: 1, startTime: 1 })

const tournamentSchema = new Schema({
  tournamentId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  order: { type: Number, default: 0 },
}, { timestamps: true })

export const Match = mongoose.model('Match', matchSchema)
export const Tournament = mongoose.model('Tournament', tournamentSchema)

export const FIELD = { MATCH_ODDS: 'matchOdds', BOOKMAKER: 'bookmaker', TOSS: 'toss' }

export function findMarket(match, marketId) {
  for (const [kind, field] of Object.entries(FIELD)) {
    if (match[field]?.marketId === marketId) return { kind, market: match[field], path: field }
  }
  const i = match.fancyMarkets.findIndex((f) => f.marketId === marketId)
  return i < 0 ? null : { kind: 'FANCY', market: match.fancyMarkets[i], path: `fancyMarkets.${i}` }
}
