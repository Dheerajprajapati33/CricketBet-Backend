import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/index.js'
import { AuditLog, SystemSetting } from '../../models/admin.js'
import { logAudit } from '../../utils/audit.js'

const router = Router()

async function getOrCreateSettings() {
  let doc = await SystemSetting.findOne({ key: 'global' }).lean()
  if (!doc) doc = (await SystemSetting.create({ key: 'global' })).toObject()
  return {
    platformName: doc.platformName,
    maintenanceMode: doc.maintenanceMode,
    oddsDelaySeconds: doc.oddsDelaySeconds,
    globalMinStake: doc.globalMinStake,
    globalMaxStake: doc.globalMaxStake,
    maxExposurePerUser: doc.maxExposurePerUser,
    defaultStakeButtons: doc.defaultStakeButtons,
    globalAnnouncement: doc.globalAnnouncement,
  }
}

router.get('/settings', async (_req, res) => {
  res.json(await getOrCreateSettings())
})

const settingsBody = z.object({
  platformName: z.string().trim().min(1).max(100).optional(),
  maintenanceMode: z.boolean().optional(),
  oddsDelaySeconds: z.number().int().min(0).max(60).optional(),
  globalMinStake: z.number().int().positive().optional(),
  globalMaxStake: z.number().int().positive().optional(),
  maxExposurePerUser: z.number().int().positive().optional(),
  defaultStakeButtons: z.array(z.number().int().positive()).max(12).optional(),
  globalAnnouncement: z.string().max(500).optional(),
})

router.put('/settings', validate({ body: settingsBody }), async (req, res) => {
  await SystemSetting.updateOne({ key: 'global' }, { $set: req.valid.body }, { upsert: true })
  await logAudit(req.admin?.username, 'UPDATE_SETTINGS', 'SystemSettings', JSON.stringify(req.valid.body))
  res.json(await getOrCreateSettings())
})

const logQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})

router.get('/audit-logs', validate({ query: logQuery }), async (req, res) => {
  const { limit, offset } = req.valid.query
  const logs = await AuditLog.find().sort({ createdAt: -1 }).skip(offset).limit(limit).lean()
  res.json({
    logs: logs.map((l) => ({
      id: l.logId,
      actor: l.actor,
      action: l.action,
      target: l.target,
      detail: l.detail,
      timestamp: l.createdAt,
    })),
  })
})

export default router
