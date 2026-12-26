import { Router } from 'express'
import { User } from '../../models/account.js'
import { Transaction } from '../../models/admin.js'
import { Bet } from '../../models/betting.js'
import { Match } from '../../models/cricket.js'
import { fromMinor } from '../../utils/money.js'

const router = Router()

router.get('/stats', async (_req, res) => {
  const sevenDaysAgo = new Date(Date.now() - 6 * 864e5)
  sevenDaysAgo.setHours(0, 0, 0, 0)

  const [liveMatches, userAgg, unsettledBets, pendingFinance, activeUsers, volumeAgg, seriesAgg] = await Promise.all([
    Match.countDocuments({ status: 'LIVE' }),
    User.aggregate([{ $group: { _id: null, exposure: { $sum: '$exposure' }, balance: { $sum: '$balance' } } }]),
    Bet.countDocuments({ status: 'OPEN' }),
    Transaction.countDocuments({ status: 'PENDING' }),
    User.countDocuments({ status: 'ACTIVE', isDemo: false }),
    Bet.aggregate([{ $group: { _id: null, total: { $sum: '$stake' } } }]),
    Bet.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } },
          volume: { $sum: '$stake' },
          settledPnl: { $sum: { $cond: [{ $in: ['$status', ['WON', 'LOST']] }, { $ifNull: ['$profitLoss', 0] }, 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ])

  const byDay = new Map(seriesAgg.map((d) => [d._id, d]))
  const fmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' })
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
  const revenueSeries7d = []
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(Date.now() - i * 864e5)
    const row = byDay.get(dayKey.format(dt))
    revenueSeries7d.push({
      label: fmt.format(dt),
      volume: fromMinor(row?.volume ?? 0),
      ggr: fromMinor(-(row?.settledPnl ?? 0)),
    })
  }

  res.json({
    kpis: {
      liveMatches,
      totalExposure: fromMinor(userAgg[0]?.exposure ?? 0),
      totalUserBalances: fromMinor(userAgg[0]?.balance ?? 0),
      unsettledBets,
      pendingFinance,
      activeUsers,
      totalVolume: fromMinor(volumeAgg[0]?.total ?? 0),
    },
    revenueSeries7d,
  })
})

export default router
