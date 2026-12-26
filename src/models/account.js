import mongoose, { Schema } from 'mongoose'
import { config } from '../config.js'

const int = { type: Number, required: true, default: 0, validate: Number.isInteger }

const userSchema = new Schema({
  username: { type: String, required: true },
  usernameLower: { type: String, required: true, unique: true },
  mobile: { type: String },
  passwordHash: { type: String, select: false },
  balance: int,   // minor units
  exposure: int,  // minor units, sabhi open bets ki liability ka jod
  buttonValues: { type: [Number], default: () => config.defaultButtons },
  pinned: { type: [String], default: [] },
  status: { type: String, enum: ['ACTIVE', 'SUSPENDED'], default: 'ACTIVE' },
  betLocked: { type: Boolean, default: false },
  netPnl: int,
  totalBets: { type: Number, default: 0 },
  lastLogin: Date,
  isDemo: { type: Boolean, default: false },
  expiresAt: Date, // sirf demo accounts
}, { timestamps: true })
userSchema.index({ mobile: 1 }, { unique: true, partialFilterExpression: { mobile: { $type: 'string' } } })
userSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const sessionSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true })
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const statementSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  type: { type: String, enum: ['DEPOSIT', 'WITHDRAWAL', 'BET', 'SETTLEMENT', 'BONUS', 'ADJUSTMENT'], required: true },
  credit: int,
  debit: int,
  balance: int,
  exposure: int,
  sports: { type: String, default: 'Cricket' },
  description: { type: String, required: true },
  betId: Schema.Types.ObjectId,
  expiresAt: Date,
}, { timestamps: { createdAt: true, updatedAt: false }, collection: 'account_statements' })
statementSchema.index({ userId: 1, createdAt: -1, _id: -1 })
statementSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const couponSchema = new Schema({
  code: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  amount: int,
  bonusPercent: { type: Number, default: 0 },
  maxBonus: int,
  minDeposit: int,
  active: { type: Boolean, default: true },
  validTill: Date,
  expiresAt: Date,
  maxUses: Number,
  usageLimit: Number,
  uses: { type: Number, default: 0 },
  usedCount: { type: Number, default: 0 },
}, { timestamps: true })

const redemptionSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  couponId: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true })
redemptionSchema.index({ userId: 1, couponId: 1 }, { unique: true })

export const User = mongoose.model('User', userSchema)
export const Session = mongoose.model('Session', sessionSchema)
export const Statement = mongoose.model('AccountStatement', statementSchema)
export const Coupon = mongoose.model('Coupon', couponSchema)
export const Redemption = mongoose.model('CouponRedemption', redemptionSchema)
