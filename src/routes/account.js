import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { auth, validate } from '../middleware/index.js'
import { Coupon, Redemption, Statement, User } from '../models/account.js'
import { ApiError, isDuplicate } from '../utils/errors.js'
import { dateFilter, reportQuery } from '../utils/dates.js'
import { fromMinor } from '../utils/money.js'
import { userView } from '../utils/views.js'

export const account = Router().use(auth)
export const coupons = Router().use(auth)
export const user = Router().use(auth)

/* ---------- statement ---------- */
const statementQuery = z.object({ ...reportQuery, type: z.string().toUpperCase().pipe(z.enum(['ALL', 'DEPOSIT', 'BET', 'SETTLEMENT', 'BONUS'])).default('ALL') })
account.get('/statement', validate({ query: statementQuery }), async (req, res) => {
  const { page, limit, type, ...dates } = req.valid.query
  const filter = { userId: req.user._id, ...dateFilter('createdAt', dates), ...(type !== 'ALL' && { type }) }
  const skip = (page - 1) * limit
  const [rows, total] = await Promise.all([
    Statement.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Statement.countDocuments(filter),
  ])
  res.json({
    items: rows.map((s, i) => ({
      srNo: skip + i + 1, id: String(s._id), date: s.createdAt, type: s.type,
      credit: fromMinor(s.credit), debit: fromMinor(s.debit), balance: fromMinor(s.balance), exposure: fromMinor(s.exposure),
      sports: s.sports, description: s.description,
    })),
    total, page, limit,
  })
})

/* ---------- coupons ---------- */
const usable = () => ({
  active: true,
  $and: [
    { $or: [{ validTill: null }, { validTill: { $gt: new Date() } }] },
    { $or: [{ maxUses: null }, { $expr: { $lt: ['$uses', '$maxUses'] } }] },
  ],
})
coupons.get('/', async (req, res) => {
  const [list, used] = await Promise.all([Coupon.find(usable()).sort({ createdAt: -1 }).lean(), Redemption.find({ userId: req.user._id }).lean()])
  const usedIds = new Set(used.map((r) => String(r.couponId)))
  res.json({
    coupons: list.map((c) => ({ code: c.code, title: c.title, amount: fromMinor(c.amount), validTill: c.validTill ?? null, used: usedIds.has(String(c._id)) })),
  })
})
coupons.post('/apply', validate({ body: z.object({ code: z.string().trim().toUpperCase().min(1, 'Enter a coupon code').max(40) }) }), async (req, res) => {
  const { code } = req.valid.body
  try {
    const out = await mongoose.connection.transaction(async (session) => {
      const coupon = await Coupon.findOneAndUpdate({ code, ...usable() }, { $inc: { uses: 1 } }, { session }).lean()
      if (!coupon) throw new ApiError(400, 'INVALID_COUPON', 'This coupon code is not valid')
      await Redemption.create([{ userId: req.user._id, couponId: coupon._id }], { session })
      const u = await User.findByIdAndUpdate(req.user._id, { $inc: { balance: coupon.amount } }, { returnDocument: 'after', session }).lean()
      await Statement.create([{
        userId: u._id, type: 'BONUS', credit: coupon.amount, balance: u.balance, exposure: u.exposure, description: `Coupon ${code}`, expiresAt: u.expiresAt,
      }], { session })
      return { u, amount: coupon.amount }
    })
    const { balance, exposure, available } = userView(out.u)
    res.json({ code, amount: fromMinor(out.amount), balance, exposure, available })
  } catch (err) {
    if (isDuplicate(err)) throw new ApiError(409, 'COUPON_USED', 'You have already used this coupon')
    throw err
  }
})

/* ---------- stake buttons ---------- */
const buttonsBody = z.object({ values: z.array(z.number().int().min(1).max(10_000_000)).min(1).max(12) })
user.get('/button-values', (req, res) => res.json({ values: req.user.buttonValues }))
user.put('/button-values', validate({ body: buttonsBody }), async (req, res) => {
  const { values } = req.valid.body
  await User.updateOne({ _id: req.user._id }, { $set: { buttonValues: values } })
  res.json({ values })
})
