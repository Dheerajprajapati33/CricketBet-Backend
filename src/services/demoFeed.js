// Sirf development: DEMO_FEED=true par live matches ke odds aur score hilata hai.
// Asli feed aane par admin routes use karo, is file ki zaroorat nahi.
import { Match } from '../models/cricket.js'
import { publish } from './live.js'

const BALLS = ['0', '0', '1', '1', '1', '2', '4', '6', 'W']
const shift = (levels, by) => levels.map((l) => ({ price: Math.max(1.01, +(l.price + by).toFixed(2)), size: l.size }))

async function step() {
  for (const m of await Match.find({ status: 'LIVE' }).lean()) {
    if (m.matchOdds && !m.matchOdds.settled) {
      const by = Math.random() < 0.5 ? 0.01 : -0.01
      const [a, b] = m.matchOdds.runners
      Object.assign(a, { back: shift(a.back, by), lay: shift(a.lay, by) })
      Object.assign(b, { back: shift(b.back, -by), lay: shift(b.lay, -by) })
      const r = await Match.updateOne({ matchId: m.matchId, 'matchOdds.settled': false }, { $set: { 'matchOdds.runners': m.matchOdds.runners } })
      if (r.matchedCount) publish(m.matchId, 'odds_update', m.matchOdds)
    }
    const parts = /^(\d+)\/(\d+) \((\d+)\.(\d)\)$/.exec(m.scoreSummary?.team1Score || '')
    if (!parts) continue
    let [runs, wkts, over, ball] = parts.slice(1).map(Number)
    if (wkts >= 10 || over >= 20) continue
    const hit = BALLS[Math.floor(Math.random() * BALLS.length)]
    if (hit === 'W') wkts++
    else runs += Number(hit)
    if (++ball === 6) { over++; ball = 0 }
    const scoreSummary = {
      ...m.scoreSummary, team1Score: `${runs}/${wkts} (${over}.${ball})`,
      recentBalls: [...m.scoreSummary.recentBalls, hit].slice(-6), crr: +(runs / (over + ball / 6)).toFixed(2),
    }
    await Match.updateOne({ matchId: m.matchId }, { $set: { scoreSummary } })
    publish(m.matchId, 'score_update', scoreSummary)
  }
}

export function startDemoFeed() {
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try { await step() } catch (err) { console.error('Demo feed failed', err) } finally { busy = false }
  }, 4000)
  return () => clearInterval(timer)
}
