// Database document -> API response
import { fromMinor } from './money.js'
import { KINDS } from './bets.js'

export const userView = (u) => ({
  id: String(u._id), username: u.username, mobile: u.mobile ?? null,
  balance: fromMinor(u.balance), exposure: fromMinor(u.exposure),
  available: fromMinor(u.balance - u.exposure), isDemo: u.isDemo,
})

export const betView = (b) => ({
  id: String(b._id), matchId: b.matchId, matchName: b.matchName,
  marketId: b.marketId, marketName: b.marketName, market: KINDS[b.kind],
  runnerId: b.runnerId ?? null, runnerName: b.runnerName, betType: b.betType,
  odds: b.odds, isFancy: b.kind === 'FANCY', fancyRuns: b.fancyRuns ?? null, isOneClick: b.isOneClick,
  stake: fromMinor(b.stake), potentialProfit: fromMinor(b.profit), liability: fromMinor(b.liability),
  status: b.status, result: b.result ?? null,
  profitLoss: b.profitLoss == null ? null : fromMinor(b.profitLoss),
  placedAt: b.createdAt, settledAt: b.settledAt ?? null,
})

const open = (m) => (m && !m.settled ? m : null)
const summary = (m) => ({
  matchId: m.matchId, tournamentId: m.tournamentId, name: m.name, team1: m.team1, team2: m.team2,
  startTime: m.startTime, status: m.status, isLive: m.status === 'LIVE', isVirtual: m.isVirtual, isPremium: m.isPremium,
  hasTv: m.hasTv, hasFancy: m.fancyMarkets.some((f) => !f.settled), hasBookmaker: !!open(m.bookmaker), hasToss: !!open(m.toss),
})
export const lobbyView = (m) => ({ ...summary(m), scoreSummary: m.scoreSummary, matchOdds: open(m.matchOdds) })
export const tickerView = (m) => ({ matchId: m.matchId, name: m.name, startTime: m.startTime, isLive: m.status === 'LIVE' })
export const detailView = (m) => ({
  ...summary(m), noticeText: m.noticeText, scoreSummary: m.scoreSummary, matchOdds: open(m.matchOdds),
  bookmaker: open(m.bookmaker), toss: open(m.toss), fancyMarkets: m.fancyMarkets.filter((f) => !f.settled),
})
