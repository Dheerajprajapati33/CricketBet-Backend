import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { config } from '../../config.js'
import { admin as adminAuth, loginLimit, validate } from '../../middleware/index.js'
import { Admin, AdminSession } from '../../models/admin.js'
import { ApiError } from '../../utils/errors.js'

const router = Router()

const loginBody = z.object({
  username: z.string().trim().min(1, 'Username is required').max(60),
  password: z.string().min(1, 'Password is required').max(200),
})

const adminView = (a) => ({
  id: String(a._id),
  username: a.username,
  role: 'Admin',
  email: a.email || `${a.username}@cricketbet.exchange`,
})

const dummyHash = bcrypt.hashSync(randomBytes(16).toString('hex'), 11)

router.post('/login', loginLimit, validate({ body: loginBody }), async (req, res) => {
  const { username, password } = req.valid.body
  const adm = await Admin.findOne({ usernameLower: username.toLowerCase() }).select('+passwordHash').lean()
  const ok = await bcrypt.compare(password, adm?.passwordHash ?? dummyHash)
  if (!ok || !adm?.passwordHash) throw new ApiError(401, 'INVALID_LOGIN', 'Invalid admin credentials')

  const expiresAt = new Date(Date.now() + config.jwtDays * 864e5)
  const session = await AdminSession.create({ adminId: adm._id, expiresAt })
  const token = jwt.sign(
    { sid: String(session._id), role: 'ADMIN' },
    config.jwtSecret,
    { subject: String(adm._id), algorithm: 'HS256', expiresIn: Math.floor((expiresAt - Date.now()) / 1000) },
  )
  res.json({ success: true, token, admin: adminView(adm) })
})

router.get('/me', adminAuth, (req, res) => {
  res.json({ admin: adminView(req.admin) })
})

router.post('/logout', adminAuth, async (req, res) => {
  if (req.adminSessionId) await AdminSession.deleteOne({ _id: req.adminSessionId })
  res.json({ success: true })
})

export default router
