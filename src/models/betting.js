import mongoose, { Schema } from 'mongoose'
import { KINDS } from '../utils/bets.js'

const betSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  matchId: { type: String, required: true },
  matchName: { type: String, required: true },
  marketId: { type: String, required: true },
  marketName: { type: String, required: true },
  kind: { type: String, enum: Object.keys(KINDS), required: true },
  runnerId: String,
  runnerName: { type: String, required: true },
  betType: { type: String, enum: ['BACK', 'LAY'], required: true },
  odds: { type: Number, required: true },
  fancyRuns: Number,
  stake: { type: Number, required: true },     // minor units
  profit: { type: Number, required: true },    // minor units, jeetne par
  liability: { type: Number, required: true }, // minor units, haarne par
  isOneClick: { type: Boolean, default: false },
  status: { type: String, enum: ['OPEN', 'WON', 'LOST', 'VOID'], default: 'OPEN' },
  profitLoss: Number,
  result: String,
  settledAt: Date,
  idempotencyKey: String,
  expiresAt: Date,
}, { timestamps: true })
betSchema.index({ userId: 1, status: 1, createdAt: -1 })
betSchema.index({ userId: 1, settledAt: -1 })
betSchema.index({ status: 1, matchId: 1, marketId: 1 })
betSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } })
betSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

// Har market ka final result. Ek baar likhne ke baad badalta nahi.
const resultSchema = new Schema({
  matchId: { type: String, required: true },
  marketId: { type: String, required: true },
  result: Schema.Types.Mixed, // runnerId | runs | null (void)
  label: { type: String, required: true },
}, { timestamps: true })
resultSchema.index({ matchId: 1, marketId: 1 }, { unique: true })

export const Bet = mongoose.model('Bet', betSchema)
export const MarketResult = mongoose.model('MarketResult', resultSchema)
