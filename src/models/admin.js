import mongoose, { Schema } from 'mongoose'

const int = { type: Number, required: true, default: 0, validate: Number.isInteger }

const adminSchema = new Schema({
  username: { type: String, required: true },
  usernameLower: { type: String, required: true, unique: true },
  email: { type: String, default: '' },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['ADMIN'], default: 'ADMIN' },
}, { timestamps: true })

const adminSessionSchema = new Schema({
  adminId: { type: Schema.Types.ObjectId, required: true, index: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true })
adminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const transactionSchema = new Schema({
  txnId: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  username: { type: String, required: true },
  type: { type: String, enum: ['DEPOSIT', 'WITHDRAWAL'], required: true },
  amount: int, // minor units
  method: { type: String, required: true },
  reference: { type: String, default: '' },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', index: true },
  remark: { type: String, default: '' },
  requestedAt: { type: Date, default: Date.now },
  processedAt: Date,
}, { timestamps: true })
transactionSchema.index({ status: 1, type: 1, requestedAt: -1 })

const systemSettingSchema = new Schema({
  key: { type: String, required: true, unique: true, default: 'global' },
  platformName: { type: String, default: 'CricketBet Exchange' },
  maintenanceMode: { type: Boolean, default: false },
  oddsDelaySeconds: { type: Number, default: 3 },
  globalMinStake: { type: Number, default: 100 },
  globalMaxStake: { type: Number, default: 200000 },
  maxExposurePerUser: { type: Number, default: 500000 },
  defaultStakeButtons: { type: [Number], default: () => [100, 500, 1000, 5000, 10000, 25000] },
  globalAnnouncement: { type: String, default: 'Welcome to CricketBet Exchange!' },
}, { timestamps: true })

const auditLogSchema = new Schema({
  logId: { type: String, required: true, unique: true },
  actor: { type: String, required: true },
  action: { type: String, required: true },
  target: { type: String, required: true },
  detail: { type: String, default: '' },
}, { timestamps: { createdAt: true, updatedAt: false } })
auditLogSchema.index({ createdAt: -1 })

export const Admin = mongoose.model('Admin', adminSchema)
export const AdminSession = mongoose.model('AdminSession', adminSessionSchema)
export const Transaction = mongoose.model('Transaction', transactionSchema)
export const SystemSetting = mongoose.model('SystemSetting', systemSettingSchema)
export const AuditLog = mongoose.model('AuditLog', auditLogSchema)
