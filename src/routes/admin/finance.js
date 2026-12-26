import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { validate } from '../../middleware/index.js'
import { Statement, User } from '../../models/account.js'
import { Transaction } from '../../models/admin.js'
import { logAudit } from '../../utils/audit.js'
import { ApiError, notFound } from '../../utils/errors.js'
import { fromMinor } from '../../utils/money.js'

const router = Router()

const txnView = (t) => ({
  id: t.txnId,
  _id: String(t._id),
  userId: String(t.userId),
  username: t.username,
  type: t.type,
  amount: fromMinor(t.amount),
  method: t.method,
  reference: t.reference,
  status: t.status,
  requestedAt: t.requestedAt,
  processedAt: t.processedAt ?? null,
  remark: t.remark,
})

const listQuery = z.object({
  status: z.string().toUpperCase().pipe(z.enum(['ALL', 'PENDING', 'APPROVED', 'REJECTED'])).default('ALL'),
  type: z.string().toUpperCase().pipe(z.enum(['ALL', 'DEPOSIT', 'WITHDRAWAL'])).default('ALL'),
})

router.get('/transactions', validate({ query: listQuery }), async (req, res) => {
  const { status, type } = req.valid.query
  const filter = {}
  if (status !== 'ALL') filter.status = status
  if (type !== 'ALL') filter.type = type
  const txns = await Transaction.find(filter).sort({ requestedAt: -1 }).limit(200).lean()
  res.json({ transactions: txns.map(txnView) })
})

const findByTxnKey = (txnId) => (
  mongoose.isValidObjectId(txnId) ? { $or: [{ _id: txnId }, { txnId }] } : { txnId }
)

router.post('/transactions/:txnId/approve', validate({ body: z.object({ remark: z.string().trim().max(200).default('Approved') }) }), async (req, res) => {
  const { txnId } = req.params
  const { remark } = req.valid.body

  const updated = await mongoose.connection.transaction(async (session) => {
    const txn = await Transaction.findOne(findByTxnKey(txnId)).session(session).lean()
    if (!txn) throw notFound('Transaction')
    if (txn.status !== 'PENDING') throw new ApiError(409, 'ALREADY_PROCESSED', 'Transaction is already processed')

    const isDeposit = txn.type === 'DEPOSIT'
    const userQuery = { _id: txn.userId }
    if (!isDeposit) {
      userQuery.$expr = { $gte: [{ $subtract: ['$balance', '$exposure'] }, txn.amount] }
    }
    const delta = isDeposit ? txn.amount : -txn.amount
    const user = await User.findOneAndUpdate(userQuery, { $inc: { balance: delta } }, { returnDocument: 'after', session }).lean()
    if (!user) throw new ApiError(409, 'INSUFFICIENT_BALANCE', 'User does not have enough available balance for withdrawal')

    const approved = await Transaction.findOneAndUpdate(
      { _id: txn._id, status: 'PENDING' },
      { $set: { status: 'APPROVED', remark, processedAt: new Date() } },
      { returnDocument: 'after', session },
    ).lean()
    if (!approved) throw new ApiError(409, 'ALREADY_PROCESSED', 'Transaction is already processed')

    await Statement.create([{
      userId: user._id,
      type: txn.type,
      credit: isDeposit ? txn.amount : 0,
      debit: isDeposit ? 0 : txn.amount,
      balance: user.balance,
      exposure: user.exposure,
      description: `${txn.type} approved (${txn.method}): ${remark}`,
    }], { session })

    await logAudit(req.admin?.username, `APPROVE_${txn.type}`, txn.txnId, `${fromMinor(txn.amount)} - ${remark}`, session)
    return approved
  })

  res.json({ success: true, transaction: txnView(updated) })
})

router.post('/transactions/:txnId/reject', validate({ body: z.object({ remark: z.string().trim().max(200).default('Rejected') }) }), async (req, res) => {
  const { txnId } = req.params
  const { remark } = req.valid.body

  const updated = await Transaction.findOneAndUpdate(
    { ...findByTxnKey(txnId), status: 'PENDING' },
    { $set: { status: 'REJECTED', remark, processedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean()
  if (!updated) {
    const exists = await Transaction.exists(findByTxnKey(txnId))
    if (!exists) throw notFound('Transaction')
    throw new ApiError(409, 'ALREADY_PROCESSED', 'Transaction is already processed')
  }
  await logAudit(req.admin?.username, `REJECT_${updated.type}`, updated.txnId, remark)
  res.json({ success: true, transaction: txnView(updated) })
})

export default router
