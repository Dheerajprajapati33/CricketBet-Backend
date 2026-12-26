import { randomBytes } from 'node:crypto'
import { AuditLog } from '../models/admin.js'

export async function logAudit(actor, action, target, detail = '', session = null) {
  const logId = `LOG-${randomBytes(3).toString('hex').toUpperCase()}`
  const doc = { logId, actor: actor || 'admin', action, target: String(target), detail }
  if (session) return AuditLog.create([doc], { session })
  return AuditLog.create(doc)
}

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
