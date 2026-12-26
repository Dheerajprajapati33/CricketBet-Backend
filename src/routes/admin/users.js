import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { z } from 'zod'
import { validate } from '../../middleware/index.js'
import { Statement, User } from '../../models/account.js'
import { Transaction } from '../../models/admin.js'
import { escapeRegex, logAudit } from '../../utils/audit.js'
import { ApiError, isDuplicate, notFound } from '../../utils/errors.js'
import { fromMinor, toMinor } from '../../utils/money.js'

const router = Router()

const adminUserView = (u) => ({
  id: String(u._id),
  username: u.username,
  mobile: u.mobile ?? null,
  balance: fromMinor(u.balance ?? 0),
  exposure: fromMinor(u.exposure ?? 0),
  netPnl: fromMinor(u.netPnl ?? 0),
  totalBets: u.totalBets ?? 0,
  status: u.status ?? 'ACTIVE',
  betLocked: Boolean(u.betLocked),
  isDemo: Boolean(u.isDemo),
  joinedAt: u.createdAt,
  lastLogin: u.lastLogin ?? null,
})

const listQuery = z.object({
  search: z.string().trim().max(60).optional(),
  status: z.string().toUpperCase().pipe(z.enum(['ALL', 'ACTIVE', 'SUSPENDED'])).default('ALL'),
})

router.get('/', validate({ query: listQuery }), async (req, res) => {
  const { search, status } = req.valid.query
  const filter = {}
  if (status !== 'ALL') filter.status = status
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' }
    const or = [{ username: rx }, { mobile: rx }]
    if (mongoose.isValidObjectId(search)) or.push({ _id: search })
    filter.$or = or
  }
  const users = await User.find(filter).sort({ createdAt: -1 }).limit(200).lean()
  res.json({ users: users.map(adminUserView) })
})

const createBody = z.object({
  username: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{2,19}$/, 'Username must be 3-20 alphanumeric/_ chars'),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'),
  initialBalance: z.number().nonnegative().default(0),
  password: z.string().min(6).max(72).optional(),
})

router.post('/', validate({ body: createBody }), async (req, res) => {
  const { username, mobile, initialBalance, password } = req.valid.body
  const rawPass = password || randomBytes(6).toString('hex')
  const passwordHash = await bcrypt.hash(rawPass, 11)
  const balance = toMinor(initialBalance)

  try {
    const user = await mongoose.connection.transaction(async (session) => {
      const [created] = await User.create([{
        username,
        usernameLower: username.toLowerCase(),
        mobile,
        passwordHash,
        balance,
      }], { session })
      if (balance > 0) {
        await Statement.create([{
          userId: created._id,
          type: 'DEPOSIT',
          credit: balance,
          balance,
          description: 'Initial balance by Admin',
        }], { session })
      }
      await logAudit(req.admin?.username, 'CREATE_USER', username, `Initial balance: ${initialBalance}`, session)
      return created.toObject()
    })
    res.status(201).json({ user: adminUserView(user) })
  } catch (err) {
    if (!isDuplicate(err)) throw err
    const field = err.keyPattern?.mobile ? 'mobile' : 'username'
    throw new ApiError(409, 'ALREADY_EXISTS', `This ${field} is already registered`)
  }
})

const statusBody = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  betLocked: z.boolean().optional(),
}).refine((b) => b.status !== undefined || b.betLocked !== undefined, 'Provide status or betLocked')

router.patch('/:userId/status', validate({ body: statusBody }), async (req, res) => {
  const { userId } = req.params
  if (!mongoose.isValidObjectId(userId)) throw notFound('User')
  const user = await User.findByIdAndUpdate(userId, { $set: req.valid.body }, { returnDocument: 'after' }).lean()
  if (!user) throw notFound('User')
  await logAudit(req.admin?.username, 'UPDATE_USER_STATUS', user.username, JSON.stringify(req.valid.body))
  res.json({ user: adminUserView(user) })
})

const walletBody = z.object({
  type: z.enum(['CREDIT', 'DEBIT']),
  amount: z.number().positive('Amount must be positive').max(1e9),
  remark: z.string().trim().max(200).default('Admin Adjustment'),
})

router.post('/:userId/wallet', validate({ body: walletBody }), async (req, res) => {
  const { userId } = req.params
  const { type, amount, remark } = req.valid.body
  if (!mongoose.isValidObjectId(userId)) throw notFound('User')
  const minor = toMinor(amount)

  const updated = await mongoose.connection.transaction(async (session) => {
    const query = { _id: userId }
    if (type === 'DEBIT') {
      query.$expr = { $gte: [{ $subtract: ['$balance', '$exposure'] }, minor] }
    }
    const delta = type === 'CREDIT' ? minor : -minor
    const user = await User.findOneAndUpdate(
      query,
      { $inc: { balance: delta } },
      { returnDocument: 'after', session },
    ).lean()
    if (!user) {
      if (!(await User.exists({ _id: userId }).session(session))) throw notFound('User')
      throw new ApiError(409, 'INSUFFICIENT_BALANCE', 'Debit exceeds available balance')
    }

    const txnId = `TXN-${randomBytes(3).toString('hex').toUpperCase()}`
    await Transaction.create([{
      txnId,
      userId: user._id,
      username: user.username,
      type: type === 'CREDIT' ? 'DEPOSIT' : 'WITHDRAWAL',
      amount: minor,
      method: 'Admin Adjustment',
      reference: txnId,
      status: 'APPROVED',
      remark,
      processedAt: new Date(),
    }], { session })

    await Statement.create([{
      userId: user._id,
      type: 'ADJUSTMENT',
      credit: type === 'CREDIT' ? minor : 0,
      debit: type === 'DEBIT' ? minor : 0,
      balance: user.balance,
      exposure: user.exposure,
      description: `Admin ${type}: ${remark}`,
    }], { session })

    await logAudit(req.admin?.username, `WALLET_${type}`, user.username, `${amount} (${remark})`, session)
    return user
  })

  res.json({ success: true, user: adminUserView(updated) })
})

export default router
