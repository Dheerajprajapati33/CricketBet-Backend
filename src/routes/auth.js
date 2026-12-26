import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { z } from 'zod'
import { config } from '../config.js'
import { auth, loginLimit, signupLimit, validate } from '../middleware/index.js'
import { Session, Statement, User } from '../models/account.js'
import { ApiError, isDuplicate } from '../utils/errors.js'
import { toMinor } from '../utils/money.js'
import { userView } from '../utils/views.js'

const router = Router()
const password = z.string().min(6, 'Password needs at least 6 characters')
  .refine((s) => Buffer.byteLength(s) <= 72, 'Password is too long')
const signupBody = z.object({
  username: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{2,19}$/, 'Username must be 3 to 20 letters, numbers or _, starting with a letter'),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'),
  password,
})
const loginBody = z.object({ identifier: z.string().trim().min(1, 'Enter username or mobile').max(40), password: z.string().min(1, 'Enter password').max(200) })
const changeBody = z.object({ currentPassword: z.string().min(1, 'Enter current password').max(200), newPassword: password })
  .refine((b) => b.currentPassword !== b.newPassword, { path: ['newPassword'], message: 'New password must be different' })

async function openSession(user) {
  const expiresAt = user.expiresAt ?? new Date(Date.now() + config.jwtDays * 864e5)
  const session = await Session.create({ userId: user._id, expiresAt })
  const token = jwt.sign({ sid: String(session._id) }, config.jwtSecret, {
    subject: String(user._id), algorithm: 'HS256', expiresIn: Math.floor((expiresAt - Date.now()) / 1000),
  })
  return { token, user: userView(user) }
}

function createUser(fields, coins) {
  return mongoose.connection.transaction(async (session) => {
    const balance = toMinor(coins)
    const [user] = await User.create([{ ...fields, usernameLower: fields.username.toLowerCase(), balance }], { session })
    if (balance) {
      await Statement.create([{ userId: user._id, type: 'BONUS', credit: balance, balance, description: 'Welcome play coins', expiresAt: fields.expiresAt }], { session })
    }
    return user.toObject()
  })
}

router.post('/signup', signupLimit, validate({ body: signupBody }), async (req, res) => {
  const { username, mobile, password: plain } = req.valid.body
  try {
    const user = await createUser({ username, mobile, passwordHash: await bcrypt.hash(plain, 11) }, config.signupCoins)
    res.status(201).json(await openSession(user))
  } catch (err) {
    if (!isDuplicate(err)) throw err
    const field = err.keyPattern?.mobile ? 'mobile' : 'username'
    throw new ApiError(409, 'ALREADY_EXISTS', `This ${field} is already registered`, [{ field }])
  }
})

// User na mile tab bhi bcrypt chalta hai, taaki time se pata na chale ki account hai ya nahi
const dummyHash = bcrypt.hashSync(randomBytes(16).toString('hex'), 11)
router.post('/login', loginLimit, validate({ body: loginBody }), async (req, res) => {
  const { identifier, password: plain } = req.valid.body
  const user = await User.findOne({ $or: [{ usernameLower: identifier.toLowerCase() }, { mobile: identifier }] }).select('+passwordHash').lean()
  const ok = await bcrypt.compare(plain, user?.passwordHash ?? dummyHash)
  if (!ok || !user?.passwordHash) throw new ApiError(401, 'INVALID_LOGIN', 'Username or password is not correct')
  if (user.status === 'SUSPENDED') throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'Your account is suspended')
  await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } })
  res.json(await openSession(user))
})

router.post('/demo', signupLimit, async (_req, res) => {
  const user = await createUser({
    username: `demo_${randomBytes(5).toString('hex')}`, isDemo: true, expiresAt: new Date(Date.now() + config.demoHours * 36e5),
  }, config.demoCoins)
  res.status(201).json(await openSession(user))
})

router.get('/me', auth, (req, res) => res.json({ user: userView(req.user) }))

router.post('/logout', auth, async (req, res) => {
  await Session.deleteOne({ _id: req.sessionId })
  res.json({ success: true })
})

router.post('/change-password', auth, loginLimit, validate({ body: changeBody }), async (req, res) => {
  if (req.user.isDemo) throw new ApiError(403, 'DEMO_ACCOUNT', 'Demo accounts have no password')
  const { currentPassword, newPassword } = req.valid.body
  const { passwordHash } = await User.findById(req.user._id).select('+passwordHash').lean()
  if (!(await bcrypt.compare(currentPassword, passwordHash))) throw new ApiError(400, 'WRONG_PASSWORD', 'Current password is not correct')
  await User.updateOne({ _id: req.user._id }, { $set: { passwordHash: await bcrypt.hash(newPassword, 11) } })
  await Session.deleteMany({ userId: req.user._id, _id: { $ne: req.sessionId } }) // baaki devices logout
  res.json({ success: true })
})

export default router
