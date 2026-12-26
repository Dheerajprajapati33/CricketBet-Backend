import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/index.js'
import { Coupon } from '../../models/account.js'
import { logAudit } from '../../utils/audit.js'
import { ApiError, isDuplicate, notFound } from '../../utils/errors.js'
import { fromMinor, toMinor } from '../../utils/money.js'

const router = Router()

const couponView = (c) => ({
  id: String(c._id),
  code: c.code,
  title: c.title,
  amount: fromMinor(c.amount ?? 0),
  bonusPercent: c.bonusPercent ?? 0,
  maxBonus: fromMinor(c.maxBonus ?? 0),
  minDeposit: fromMinor(c.minDeposit ?? 0),
  usageLimit: c.usageLimit ?? c.maxUses ?? null,
  usedCount: c.usedCount ?? c.uses ?? 0,
  expiresAt: c.expiresAt ?? c.validTill ?? null,
  active: c.active,
  createdAt: c.createdAt,
})

router.get('/', async (_req, res) => {
  const list = await Coupon.find().sort({ createdAt: -1 }).lean()
  res.json({ coupons: list.map(couponView) })
})

const createBody = z.object({
  code: z.string().trim().min(2).max(32).transform((s) => s.toUpperCase()),
  title: z.string().trim().min(1).max(120),
  amount: z.number().nonnegative().default(0),
  bonusPercent: z.number().min(0).max(500).default(0),
  maxBonus: z.number().nonnegative().default(0),
  minDeposit: z.number().nonnegative().default(0),
  usageLimit: z.number().int().positive().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
})

router.post('/', validate({ body: createBody }), async (req, res) => {
  const b = req.valid.body
  try {
    const c = await Coupon.create({
      code: b.code,
      title: b.title,
      amount: toMinor(b.amount || b.maxBonus),
      bonusPercent: b.bonusPercent,
      maxBonus: toMinor(b.maxBonus),
      minDeposit: toMinor(b.minDeposit),
      usageLimit: b.usageLimit ?? null,
      maxUses: b.usageLimit ?? null,
      expiresAt: b.expiresAt ?? null,
      validTill: b.expiresAt ?? null,
    })
    await logAudit(req.admin?.username, 'CREATE_COUPON', b.code, b.title)
    res.status(201).json({ coupon: couponView(c.toObject()) })
  } catch (err) {
    if (isDuplicate(err)) throw new ApiError(409, 'ALREADY_EXISTS', 'Coupon code already exists')
    throw err
  }
})

router.patch('/:couponId', validate({ body: z.object({ active: z.boolean() }) }), async (req, res) => {
  const c = await Coupon.findByIdAndUpdate(
    req.params.couponId,
    { $set: { active: req.valid.body.active } },
    { returnDocument: 'after' },
  ).lean()
  if (!c) throw notFound('Coupon')
  await logAudit(req.admin?.username, 'UPDATE_COUPON', c.code, `active=${c.active}`)
  res.json({ coupon: couponView(c) })
})

router.delete('/:couponId', async (req, res) => {
  const c = await Coupon.findByIdAndDelete(req.params.couponId).lean()
  if (!c) throw notFound('Coupon')
  await logAudit(req.admin?.username, 'DELETE_COUPON', c.code, 'Deleted coupon')
  res.json({ success: true })
})

export default router
