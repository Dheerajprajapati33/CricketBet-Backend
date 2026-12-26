import { Router } from 'express'
import { admin as adminAuth } from '../middleware/index.js'
import authRoutes from './admin/auth.js'
import betsRoutes from './admin/bets.js'
import couponsRoutes from './admin/coupons.js'
import dashboardRoutes from './admin/dashboard.js'
import financeRoutes from './admin/finance.js'
import matchesRoutes from './admin/matches.js'
import settingsRoutes from './admin/settings.js'
import usersRoutes from './admin/users.js'

const router = Router()

// /auth handles its own public login + protected /me and /logout
router.use('/auth', authRoutes)

// All remaining /api/v1/admin/* routes require admin JWT or x-admin-key
router.use(adminAuth)
router.use('/dashboard', dashboardRoutes)
router.use('/bets', betsRoutes)
router.use('/users', usersRoutes)
router.use('/finance', financeRoutes)
router.use('/coupons', couponsRoutes)
router.use('/', settingsRoutes)
router.use('/', matchesRoutes)

export default router
