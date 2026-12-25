// Asli MongoDB replica set par chalta hai. npm test khud ek temporary MongoDB uthata hai.
// Apna test server dena ho: TEST_MONGODB_URI=... npm test  (is database ka data mit jayega)
import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, test } from 'node:test'
import mongoose from 'mongoose'
import WebSocket from 'ws'

process.env.JWT_SECRET = 'j'.repeat(40)
process.env.ADMIN_KEY = 'a'.repeat(40)
process.env.SIGNUP_COINS = '10000'
process.env.CORS_ORIGIN = 'http://localhost:5173'

const { createApp } = await import('../src/app.js')
const { connectDb } = await import('../src/db.js')
const { attachLive } = await import('../src/services/live.js')
const { sweep } = await import('../src/services/betting.js')
const { seed } = await import('../scripts/seed.js')
const { User, Statement } = await import('../src/models/account.js')
const { Bet, MarketResult } = await import('../src/models/betting.js')

let base, server, stopLive, replSet
before(async () => {
  let uri = process.env.TEST_MONGODB_URI
  if (!uri) {
    const { MongoMemoryReplSet } = await import('mongodb-memory-server')
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    uri = replSet.getUri('cricketbet_test')
  }
  await mongoose.connect(uri)
  assert.match(mongoose.connection.name, /test/, 'Test database name must contain "test"')
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
  await connectDb(uri)
  await seed()
  server = http.createServer(createApp())
  stopLive = attachLive(server)
  await new Promise((r) => server.listen(0, r))
  base = `127.0.0.1:${server.address().port}`
})
after(async () => {
  stopLive(); server.close(); await mongoose.disconnect(); await replSet?.stop()
})

async function call(method, path, { token, body, headers } = {}) {
  const res = await fetch(`http://${base}/api/v1${path}`, {
    method, headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
  })
  return { status: res.status, ...(await res.json()) }
}
const admin = (method, path, body) => call(method, `/admin${path}`, { body, headers: { 'x-admin-key': process.env.ADMIN_KEY } })
const demo = async () => (await call('POST', '/auth/demo')).token
const me = async (token) => (await call('GET', '/auth/me', { token })).user
const place = (token, over = {}, headers) => call('POST', '/bets/place', { token, headers, body: {
  matchId: '36459682', marketId: 'match-odds', marketName: 'Match Odds', runnerId: 'aus', runnerName: 'Australia',
  betType: 'BACK', odds: 2.54, stake: 1000, isFancy: false, fancyRuns: null, isOneClick: false, ...over } })

test('signup, login, logout and change password', async () => {
  const body = { username: 'Rahul_1', mobile: '9876543210', password: 'secret1' }
  const s = await call('POST', '/auth/signup', { body })
  assert.equal(s.status, 201)
  assert.equal(s.user.balance, 10000)
  assert.equal(s.user.mobile, '9876543210')
  assert.equal(s.user.passwordHash, undefined)
  assert.equal((await call('POST', '/auth/signup', { body: { ...body, mobile: '9876543211', username: 'RAHUL_1' } })).status, 409)
  assert.equal((await call('POST', '/auth/signup', { body: { ...body, username: 'other' } })).error.details[0].field, 'mobile')
  assert.equal((await call('POST', '/auth/signup', { body: { ...body, mobile: '123' } })).status, 400)
  assert.equal((await call('POST', '/auth/login', { body: { identifier: 'rahul_1', password: 'nope' } })).status, 401)
  assert.equal((await call('POST', '/auth/login', { body: { identifier: { $ne: null }, password: 'x' } })).status, 400)
  const l = await call('POST', '/auth/login', { body: { identifier: '9876543210', password: 'secret1' } })
  assert.equal(l.status, 200)

  const change = (currentPassword, newPassword) => call('POST', '/auth/change-password', { token: l.token, body: { currentPassword, newPassword } })
  assert.equal((await change('wrong1', 'secret2')).error.code, 'WRONG_PASSWORD')
  assert.equal((await change('secret1', 'secret2')).status, 200)
  assert.equal((await call('GET', '/auth/me', { token: s.token })).status, 401, 'other sessions end')
  assert.equal((await call('GET', '/auth/me', { token: l.token })).status, 200)
  await call('POST', '/auth/logout', { token: l.token })
  assert.equal((await call('GET', '/auth/me', { token: l.token })).status, 401)
  assert.equal((await call('GET', '/auth/me')).status, 401)
})

test('lobby, ticker, detail, tournaments and pins', async () => {
  const all = await call('GET', '/cricket/matches')
  assert.equal(all.matches.length, 7)
  const aus = all.matches.find((m) => m.matchId === '36459682')
  assert.equal(aus.matchOdds.runners[0].back.length, 3)
  assert.deepEqual([aus.isLive, aus.hasFancy, aus.hasBookmaker, aus.hasToss], [false, true, true, true])
  assert.equal((await call('GET', '/cricket/matches?live=true')).matches.length, 2)
  assert.equal((await call('GET', '/cricket/matches?virtual=true&premium=true')).matches.length, 2)
  assert.equal((await call('GET', '/cricket/matches?search=sydney')).matches.length, 1)
  assert.equal((await call('GET', '/cricket/matches?search=.*(')).matches.length, 0)
  assert.equal((await call('GET', '/cricket/matches?tournament=bbl&viewBy=COMPETITION')).groups[0].matches.length, 2)
  assert.equal((await call('GET', '/cricket/matches?viewBy=x')).status, 400)
  assert.equal((await call('GET', '/cricket/matches/ticker')).matches.length, 5)
  assert.equal((await call('GET', '/cricket/tournaments')).tournaments.length, 7)
  const { match } = await call('GET', '/cricket/matches/36459682')
  assert.equal(match.bookmaker.suspended, true)
  assert.equal(match.fancyMarkets[0].yesRuns, 332)
  assert.equal((await call('GET', '/cricket/matches/nope')).status, 404)

  const token = await demo()
  assert.equal((await call('POST', '/cricket/pinned/36459682', { token })).pinned, true)
  await call('POST', '/cricket/pinned/36459682', { token })
  assert.deepEqual((await call('GET', '/cricket/pinned', { token })).matchIds, ['36459682'])
  assert.equal((await call('GET', '/cricket/pinned/36459682', { token })).pinned, true)
  await call('DELETE', '/cricket/pinned/36459682', { token })
  assert.deepEqual((await call('GET', '/cricket/pinned', { token })).matchIds, [])
})

test('bet placement checks', async () => {
  const token = await demo()
  const ok = await place(token)
  assert.equal(ok.status, 201)
  assert.deepEqual([ok.balance, ok.exposure, ok.available, ok.bet.potentialProfit], [100000, 1000, 99000, 1540])
  const lay = await place(token, { betType: 'LAY', odds: 2.56 })
  assert.deepEqual([lay.bet.potentialProfit, lay.bet.liability, lay.exposure], [1000, 1560, 2560])
  const tossBet = await place(token, { marketId: 'toss', odds: 98 })
  assert.equal(tossBet.bet.potentialProfit, 980)
  const f = await place(token, { marketId: 'inn1-aus', isFancy: true, runnerId: null, fancyRuns: 331, odds: 100, betType: 'NO' })
  assert.deepEqual([f.bet.betType, f.bet.fancyRuns, f.bet.market], ['LAY', 331, 'Fancy'])

  assert.equal((await place(token, { odds: 2.6 })).error.code, 'ODDS_CHANGED')
  assert.equal((await place(token, { odds: 2.6 })).error.details.odds, 2.54)
  assert.equal((await place(token, { odds: 2.4 })).bet.odds, 2.54, 'a better price is given to the user')
  assert.equal((await place(token, { marketId: 'inn1-aus', isFancy: true, runnerId: null, fancyRuns: 330, odds: 100 })).error.code, 'ODDS_CHANGED')
  assert.equal((await place(token, { marketId: 'bookmaker' })).error.code, 'MARKET_SUSPENDED')
  assert.equal((await place(token, { stake: 50 })).error.code, 'STAKE_LIMIT')
  assert.equal((await place(token, { stake: 50001 })).error.code, 'STAKE_LIMIT')
  for (const stake of [-100, 0, 100.5, '1000', null]) assert.equal((await place(token, { stake })).status, 400)
  assert.equal((await place(token, { marketId: 'none' })).error.code, 'MARKET_CLOSED')
  assert.equal((await place(undefined)).status, 401)
  assert.equal((await call('GET', '/bets/unsettled?market=Fancy', { token })).total, 1)
  assert.equal((await call('GET', '/bets/unsettled?matchId=36459682', { token })).total, 5)
})

test('parallel bets never cross the balance', async () => {
  const token = await demo()
  const results = await Promise.all(Array.from({ length: 12 }, () => place(token, { stake: 30000 })))
  assert.equal(results.filter((r) => r.status === 201).length, 3)
  assert.ok(results.filter((r) => r.status !== 201).every((r) => r.error.code === 'INSUFFICIENT_BALANCE'))
  assert.equal((await me(token)).exposure, 90000)
})

test('the same Idempotency-Key places one bet', async () => {
  const token = await demo()
  const r = await Promise.all(Array.from({ length: 5 }, () => place(token, {}, { 'Idempotency-Key': 'tap-12345' })))
  assert.equal(new Set(r.map((x) => x.bet.id)).size, 1)
  assert.equal((await me(token)).exposure, 1000)
})

test('admin feed, websocket and settlement', async () => {
  const id = '36459701'
  const ws = new WebSocket(`ws://${base}/ws/cricket/matches/${id}`)
  const events = []
  ws.on('message', (d) => events.push(JSON.parse(d)))
  await new Promise((r) => ws.once('message', r))
  assert.equal(events[0].type, 'snapshot')

  assert.equal((await call('PATCH', `/admin/matches/${id}`, { body: { status: 'LIVE' } })).status, 401)
  const token = await demo()
  const bet = (o) => place(token, { matchId: id, runnerId: 'six', odds: 1.7, ...o })
  const win = await bet({})
  const lose = await bet({ betType: 'LAY', odds: 1.71 })
  const yes = await bet({ marketId: 'o6-six', isFancy: true, runnerId: null, fancyRuns: 48, odds: 100 })
  const no = await bet({ marketId: 'o6-six', isFancy: true, runnerId: null, fancyRuns: 47, odds: 100, betType: 'LAY', stake: 500 })
  const voided = await bet({ marketId: 'toss', odds: 98 })
  for (const b of [win, lose, yes, no, voided]) assert.equal(b.status, 201, JSON.stringify(b.error))

  const m = `/matches/${id}/markets`
  assert.equal((await admin('PATCH', `${m}/match-odds`, { suspended: true })).status, 200)
  assert.equal((await bet({})).error.code, 'MARKET_SUSPENDED')
  assert.equal((await admin('PATCH', `${m}/match-odds`, { suspended: false, runners: [{ runnerId: 'six', back: [{ price: 1.5 }] }] })).status, 200)
  assert.equal((await admin('PATCH', `${m}/match-odds`, { runners: [{ runnerId: 'six', back: [{ price: 1 }] }] })).status, 400)
  assert.equal((await admin('PATCH', `${m}/o6-six`, { noRuns: 50, noRate: 110, yesRuns: 50, yesRate: 90 })).status, 200)
  assert.equal((await admin('PATCH', `/matches/${id}`, { scoreSummary: { team1Score: '10/0 (1.0)', recentBalls: ['4'], crr: 10 } })).status, 200)

  assert.equal((await admin('POST', `${m}/match-odds/settle`, { result: 'zzz' })).status, 400)
  assert.equal((await admin('POST', `${m}/match-odds/settle`, { result: 'six' })).settledBets, 2)
  assert.equal((await admin('POST', `${m}/match-odds/settle`, { result: 'six' })).settledBets, 0, 'repeat pays nothing')
  assert.equal((await admin('POST', `${m}/match-odds/settle`, { result: 'hea' })).error.code, 'ALREADY_SETTLED')
  await admin('POST', `${m}/o6-six/settle`, { result: 48 })
  await admin('POST', `${m}/toss/settle`, { result: null })
  assert.equal((await bet({})).error.code, 'MARKET_CLOSED')

  // +700 (back) -710 (lay) +1000 (yes 48) -500 (no 47) +0 (void)
  const u = await me(token)
  assert.deepEqual([u.balance, u.exposure], [100490, 0])
  const count = async (s) => (await call('GET', `/bets/history?status=${s}`, { token })).total
  assert.deepEqual([await count('ALL'), await count('WON'), await count('LOST'), await count('VOID')], [5, 2, 2, 1])
  assert.equal((await call('GET', '/bets/history?search=6%20over', { token })).total, 2)
  assert.equal((await call('GET', '/bets/history?fromDate=2020-01-01&toDate=2020-01-02', { token })).total, 0)
  assert.equal((await call('GET', '/bets/history?fromDate=2020-02-31', { token })).status, 400)

  const st = await call('GET', '/account/statement?limit=200', { token })
  assert.equal(st.items[0].srNo, 1)
  assert.equal(st.items.reduce((s, r) => s + r.credit - r.debit, 0), 100490, 'statement adds up to the balance')
  assert.equal((await call('GET', '/account/statement?type=SETTLEMENT', { token })).total, 5)

  await new Promise((r) => setTimeout(r, 100))
  const types = new Set(events.map((e) => e.type))
  for (const t of ['odds_update', 'fancy_update', 'score_update', 'market_status']) assert.ok(types.has(t), t)
  ws.close()
})

test('sweep finishes a settlement that was cut off', async () => {
  const token = await demo()
  await place(token, { matchId: '36459702', runnerId: 'sco', odds: 1.81 })
  await MarketResult.create({ matchId: '36459702', marketId: 'match-odds', result: 'sco', label: 'Perth Scorchers' })
  await Promise.all([sweep(), sweep()])
  const u = await me(token)
  assert.deepEqual([u.balance, u.exposure], [100810, 0])
})

test('bets racing with settlement are never left open or paid twice', async () => {
  const tokens = await Promise.all(Array.from({ length: 8 }, demo))
  const bets = tokens.flatMap((t) => [1, 2, 3].map(() => place(t, { matchId: '36459703', runnerId: 'indw', odds: 1.66 })))
  const settled = admin('POST', '/matches/36459703/markets/match-odds/settle', { result: 'indw' })
  await Promise.all([...bets, settled])
  await sweep()
  assert.equal(await Bet.countDocuments({ matchId: '36459703', status: 'OPEN' }), 0)
  for (const t of tokens) {
    const u = await me(t)
    const won = (await call('GET', '/bets/history', { token: t })).total
    assert.deepEqual([u.balance, u.exposure], [100000 + won * 660, 0])
  }
})

test('coupons and stake buttons', async () => {
  const token = await demo()
  assert.equal((await call('GET', '/coupons', { token })).coupons[0].used, false)
  const r = await Promise.all([1, 2, 3].map(() => call('POST', '/coupons/apply', { token, body: { code: 'cricket500' } })))
  assert.equal(r.filter((x) => x.status === 200).length, 1)
  assert.equal((await me(token)).balance, 100500)
  assert.equal((await call('GET', '/coupons', { token })).coupons[0].used, true)
  assert.equal((await call('POST', '/coupons/apply', { token, body: { code: 'NOPE' } })).error.code, 'INVALID_COUPON')
  assert.equal((await call('GET', '/user/button-values', { token })).values.length, 8)
  assert.deepEqual((await call('PUT', '/user/button-values', { token, body: { values: [200, 400] } })).values, [200, 400])
  assert.equal((await call('PUT', '/user/button-values', { token, body: { values: [0] } })).status, 400)
})

test('admin can add a match and fancy', async () => {
  const market = { marketId: 'match-odds', name: 'Match Odds', runners: [{ runnerId: 'a', name: 'A', back: [{ price: 2 }] }, { runnerId: 'b', name: 'B' }] }
  const body = { tournamentId: 'others', name: 'A v B', startTime: '2030-01-01T10:00:00Z', matchOdds: market }
  assert.equal((await admin('POST', '/matches/777', body)).status, 201)
  assert.equal((await admin('POST', '/matches/777', body)).status, 409)
  const f = { marketId: 'f1', name: '6 over run A', noRuns: 40, noRate: 100, yesRuns: 41, yesRate: 100 }
  assert.equal((await admin('POST', '/matches/777/fancy', f)).status, 201)
  assert.equal((await admin('POST', '/matches/777/fancy', f)).status, 409)
  assert.equal((await call('GET', '/cricket/matches/777')).match.fancyMarkets.length, 1)
})

test('every user balance matches their statement and open bets', async () => {
  for (const u of await User.find().lean()) {
    const rows = await Statement.find({ userId: u._id }).lean()
    assert.equal(rows.reduce((s, r) => s + r.credit - r.debit, 0), u.balance)
    const open = await Bet.find({ userId: u._id, status: 'OPEN' }).lean()
    assert.equal(open.reduce((s, b) => s + b.liability, 0), u.exposure)
  }
})
