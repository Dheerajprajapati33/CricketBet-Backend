import { createHash, timingSafeEqual } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { rateLimit } from 'express-rate-limit'
import { config } from '../config.js'
import { Session, User } from '../models/account.js'
import { Admin, AdminSession } from '../models/admin.js'
import { ApiError } from '../utils/errors.js'

// zod se check karke saaf data req.valid mein rakhta hai
export const validate = (schemas) => (req, _res, next) => {
  req.valid = {}
  for (const [part, schema] of Object.entries(schemas)) {
    const r = schema.safeParse(req[part] ?? {})
    if (!r.success) {
      const details = r.error.issues.map((i) => ({ field: i.path.join('.') || part, message: i.message }))
      throw new ApiError(400, 'VALIDATION', details[0].message, details)
    }
    req.valid[part] = r.data
  }
  next()
}

export async function auth(req, _res, next) {
  const token = /^Bearer (.+)$/.exec(req.get('authorization') || '')?.[1]
  const denied = new ApiError(401, 'UNAUTHORIZED', 'Please log in again')
  if (!token) throw denied
  let claims
  try { claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) } catch { throw denied }
  const [user, session] = await Promise.all([
    User.findById(claims.sub).lean(),
    Session.findOne({ _id: claims.sid, userId: claims.sub }).lean(),
  ])
  if (!user || !session) throw denied
  if (user.status === 'SUSPENDED') throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'Your account is suspended')
  req.user = user
  req.sessionId = session._id
  next()
}

const digest = (s) => createHash('sha256').update(s).digest()
export async function admin(req, _res, next) {
  const token = /^Bearer (.+)$/.exec(req.get('authorization') || '')?.[1]
  if (token) {
    const denied = new ApiError(401, 'UNAUTHORIZED', 'Admin session expired or invalid')
    let claims
    try { claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) } catch { throw denied }
    if (claims.role !== 'ADMIN') throw new ApiError(403, 'FORBIDDEN', 'Admin role required')
    const [adm, session] = await Promise.all([
      Admin.findById(claims.sub).lean(),
      AdminSession.findOne({ _id: claims.sid, adminId: claims.sub }).lean(),
    ])
    if (!adm || !session) throw denied
    req.admin = adm
    req.adminSessionId = session._id
    return next()
  }
  const key = req.get('x-admin-key') || ''
  if (config.adminKey && timingSafeEqual(digest(key), digest(config.adminKey))) {
    req.admin = { username: 'admin', role: 'ADMIN' }
    return next()
  }
  throw new ApiError(401, 'UNAUTHORIZED', 'Admin authentication required')
}

const limiter = (limit, minutes, extra) => rateLimit({
  windowMs: minutes * 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMIT', 'Too many attempts. Please wait and try again')),
  ...extra,
})
export const loginLimit = limiter(20, 15, { skipSuccessfulRequests: true })
export const signupLimit = limiter(20, 60)
export const betLimit = limiter(60, 1, { keyGenerator: (req) => String(req.user._id) })

export function errorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details && { details: err.details }) } })
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } })
  if (err.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request body is too large' } })
  console.error(err)
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong' } })
}
