import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import mongoose from 'mongoose'
import { config } from './config.js'
import { errorHandler } from './middleware/index.js'
import { account, coupons, user } from './routes/account.js'
import admin from './routes/admin.js'
import auth from './routes/auth.js'
import bets from './routes/bets.js'
import cricket from './routes/cricket.js'
import { notFound } from './utils/errors.js'

export function createApp() {
  const app = express()
  app.set('trust proxy', config.trustProxy)
  app.use(helmet())
  app.use(cors({ origin: config.corsOrigins }))
  app.use(express.json({ limit: '200kb' }))

  app.get('/health', (_req, res) => {
    const ok = mongoose.connection.readyState === 1
    res.status(ok ? 200 : 503).json({ ok })
  })
  const v1 = express.Router()
  v1.use('/auth', auth)
  v1.use('/cricket', cricket)
  v1.use('/bets', bets)
  v1.use('/account', account)
  v1.use('/coupons', coupons)
  v1.use('/user', user)
  if (config.adminKey) v1.use('/admin', admin)
  app.use('/api/v1', v1)
  app.use((_req, _res, next) => next(notFound('Route')))
  app.use(errorHandler)
  return app
}
