// Sample tournaments, matches aur coupon. Dobara chalane par sample matches reset hote hain,
// users aur bets ko nahi chhedta. Jin sample matches par bets hain unhe chhod deta hai.
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { config } from '../src/config.js'
import { connectDb } from '../src/db.js'
import { Coupon } from '../src/models/account.js'
import { Admin, SystemSetting } from '../src/models/admin.js'
import { Bet, MarketResult } from '../src/models/betting.js'
import { Match, Tournament } from '../src/models/cricket.js'
import { toMinor } from '../src/utils/money.js'

const tournaments = [
  ['test', 'Test Matches'], ['bbl', 'Twenty20 Big Bash'], ['wt20i', 'Womens International Twenty20 Matches'],
  ['ss', 'Super Smash T20'], ['t20i', 'International Twenty20 Matches'], ['virtual', 'Virtual'], ['others', 'Others'],
]

const DAY = 864e5
const ist = (day, time) => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(Date.now() + day * DAY)}T${time}:00+05:30`)
const step = (p) => (p < 2 ? 0.01 : p < 3 ? 0.02 : p < 4 ? 0.05 : 0.1)
const ladder = (best, dir) => [0, 1, 2].map((n) => ({ price: +(best + dir * n * step(best)).toFixed(2), size: [232.71, 350.32, 323.8][n] }))
const R = (runnerId, name, back, lay) => ({ runnerId, name, back: ladder(back, -1), lay: ladder(lay, 1) })
const flat = (runnerId, name, back, lay) => ({ runnerId, name, back: back ? [{ price: back, size: 25000 }] : [], lay: lay ? [{ price: lay, size: 25000 }] : [] })

const odds = (runners) => ({ marketId: 'match-odds', name: 'Match Odds', minStake: 100, maxStake: 50000, runners })
const bookmaker = (runners, suspended = false) => ({ marketId: 'bookmaker', name: 'Bookmaker', minStake: 100, maxStake: 25000, suspended, runners })
const toss = (a, b) => ({ marketId: 'toss', name: 'Toss', minStake: 100, maxStake: 500000, runners: [flat(...a, 98), flat(...b, 98)] })
const F = (marketId, name, category, noRuns) => ({ marketId, name, category, noRuns, noRate: 100, yesRuns: noRuns + 1, yesRate: 100 })

const matches = [
  { matchId: '36459682', tournamentId: 'test', team1: 'Australia', team2: 'New Zealand', startTime: ist(1, '05:00'), inTicker: true,
    noticeText: 'Sydney Sixers v Brisbane Heat: advance match bets started',
    matchOdds: odds([R('aus', 'Australia', 2.54, 2.56), R('nz', 'New Zealand', 3.85, 3.9), R('draw', 'The Draw', 2.86, 2.9)]),
    bookmaker: bookmaker([flat('aus', 'Australia'), flat('nz', 'New Zealand'), flat('draw', 'The Draw')], true),
    toss: toss(['aus', 'Australia'], ['nz', 'New Zealand']),
    fancyMarkets: [F('inn1-aus', '1st innings run AUS', 'Session', 331), F('w1-aus', 'Fall of 1st wkt AUS', 'Wicket', 34)] },
  { matchId: '36459701', tournamentId: 'bbl', team1: 'Sydney Sixers', team2: 'Brisbane Heat', startTime: ist(1, '12:35'), inTicker: true,
    matchOdds: odds([R('six', 'Sydney Sixers', 1.7, 1.71), R('hea', 'Brisbane Heat', 2.4, 2.44)]),
    bookmaker: bookmaker([flat('six', 'Sydney Sixers', 68, 73), flat('hea', 'Brisbane Heat', 139, 146)]),
    toss: toss(['six', 'Sydney Sixers'], ['hea', 'Brisbane Heat']),
    fancyMarkets: [F('o6-six', '6 over run SIX', 'Session', 47), F('o20-six', '20 over run SIX', 'Session', 164)] },
  { matchId: '36459702', tournamentId: 'bbl', team1: 'Perth Scorchers', team2: 'Melbourne Stars', startTime: ist(1, '15:45'), inTicker: true,
    matchOdds: odds([R('sco', 'Perth Scorchers', 1.81, 1.82), R('sta', 'Melbourne Stars', 2.22, 2.24)]),
    toss: toss(['sco', 'Perth Scorchers'], ['sta', 'Melbourne Stars']) },
  { matchId: '36459703', tournamentId: 'wt20i', team1: 'South Africa W', team2: 'India W', startTime: ist(1, '21:30'), inTicker: true,
    matchOdds: odds([R('saw', 'South Africa W', 2.5, 2.52), R('indw', 'India W', 1.66, 1.67)]) },
  { matchId: '36459704', tournamentId: 'ss', team1: 'Canterbury', team2: 'Otago', startTime: new Date(Date.now() - 45 * 6e4), status: 'LIVE', hasTv: true, inTicker: true,
    scoreSummary: { team1Score: '59/2 (7.5)', team2Score: '', statusText: 'Canterbury chose to bat', recentBalls: ['1', '0', '4', '1', 'W', '2'], crr: 7.53 },
    matchOdds: odds([R('can', 'Canterbury', 1.82, 1.83), R('ota', 'Otago', 2.22, 2.24)]),
    bookmaker: bookmaker([flat('can', 'Canterbury', 80, 85), flat('ota', 'Otago', 119, 126)]),
    fancyMarkets: [F('o10-can', '10 over run CAN', 'Session', 78), F('o20-can', '20 over run CAN', 'Session', 158), F('w3-can', 'Fall of 3rd wkt CAN', 'Wicket', 84)] },
  { matchId: '36459705', tournamentId: 't20i', team1: 'Thailand', team2: 'Uzbekistan', startTime: new Date(Date.now() - 80 * 6e4), status: 'LIVE', hasTv: true, isPremium: true,
    matchOdds: odds([flat('tha', 'Thailand', 1.32), flat('uzb', 'Uzbekistan', 3.1)]) },
  { matchId: '90000001', tournamentId: 'virtual', team1: 'India T10', team2: 'Pakistan T10', startTime: new Date(Date.now() + 30 * 6e4), isVirtual: true,
    bookmaker: bookmaker([flat('ind', 'India T10', 78, 83), flat('pak', 'Pakistan T10', 121, 128)]),
    fancyMarkets: [F('o4-ind', '4 over run IND', 'Session', 44)] },
]

export async function seed() {
  for (const [i, [tournamentId, name]] of tournaments.entries()) await Tournament.updateOne({ tournamentId }, { $set: { name, order: i } }, { upsert: true })
  let count = 0
  for (const m of matches) {
    if (await Bet.exists({ matchId: m.matchId })) continue
    await MarketResult.deleteMany({ matchId: m.matchId })
    await Match.deleteOne({ matchId: m.matchId })
    await Match.create({ name: `${m.team1} v ${m.team2}`, ...m })
    count++
  }
  await Coupon.updateOne({ code: 'CRICKET500' }, { $setOnInsert: { title: '500 play coins', amount: toMinor(500) } }, { upsert: true })
  const adminHash = await bcrypt.hash('Admin@2026', 10)
  await Admin.updateOne(
    { usernameLower: 'admin' },
    { $setOnInsert: { username: 'admin', usernameLower: 'admin', email: 'admin@cricketbet.exchange', passwordHash: adminHash, role: 'ADMIN' } },
    { upsert: true },
  )
  await SystemSetting.updateOne({ key: 'global' }, { $setOnInsert: { key: 'global' } }, { upsert: true })
  return count
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('scripts/seed.js')) {
  try {
    if (!config.mongoUri) throw new Error('MONGODB_URI is missing. Copy .env.example to .env first.')
    await connectDb()
    console.log(`Seeded ${await seed()} sample matches`)
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  } finally { await mongoose.disconnect() }
}
