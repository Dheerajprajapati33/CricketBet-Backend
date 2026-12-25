# CricketBet Backend

Node.js + Express 5 + MongoDB. `API_REQUIREMENTS.md` ke saare endpoints aur WebSocket. Balance play coins mein hai, deposit ya withdraw ka koi endpoint nahi hai.

## Chalana

1. Node.js 20 ya naya install karo.
2. MongoDB **replica set** chahiye, kyunki bets transactions use karti hain. Do tareeke:
   - **MongoDB Atlas** (free cluster chalega): connection string copy karo.
   - **Docker:** `docker compose up -d`. `.env.example` wala `MONGODB_URI` isi ke liye hai.
3. `.env.example` ko `.env` naam se copy karo aur bharo: `MONGODB_URI`, `JWT_SECRET`, `ADMIN_KEY`, `CORS_ORIGIN`. Secret banane ki command usi file mein hai.
4. ```bash
   npm install
   npm run seed    # sample matches aur coupon CRICKET500
   npm run dev     # http://localhost:5000/api/v1
   ```

`DEMO_FEED=true` rakhoge to live matches ke odds aur score khud hilte rahenge.

Tests: `npm test` (pehli baar temporary MongoDB download karta hai).

## Endpoints

Login wale routes mein header: `Authorization: Bearer <token>`. Sab ke aage `/api/v1`.

| Route | Login | Response |
|---|---|---|
| `POST /auth/signup`, `/auth/login`, `/auth/demo` | | `{ token, user }` |
| `GET /auth/me` | haan | `{ user }` |
| `POST /auth/logout` | haan | `{ success }` |
| `POST /auth/change-password` `{ currentPassword, newPassword }` | haan | `{ success }` |
| `GET /cricket/tournaments` | | `{ tournaments: [{ tournamentId, name, matches }] }` |
| `GET /cricket/matches/ticker` | | `{ matches }` |
| `GET /cricket/matches` | | `{ viewBy, matches, groups? }` |
| `GET /cricket/matches/:matchId` | | `{ match }` |
| `GET /cricket/pinned`, `GET/POST/DELETE /cricket/pinned/:matchId` | haan | `{ matchIds, matches }`, `{ matchId, pinned }` |
| `POST /bets/place` | haan | `{ bet, balance, exposure, available }` |
| `GET /bets/history`, `/bets/unsettled`, `/account/statement` | haan | `{ items, total, page, limit }` |
| `GET /coupons` | haan | `{ coupons }` |
| `POST /coupons/apply` `{ code }` | haan | `{ code, amount, balance, exposure, available }` |
| `GET/PUT /user/button-values` `{ values: [100, 500] }` | haan | `{ values }` |

Reports mein `page` aur `limit` (default 50, max 200) bhi chalte hain. Dates `YYYY-MM-DD`, IST din ke hisaab se.

Error hamesha: `{ "error": { "code": "ODDS_CHANGED", "message": "...", "details": {} } }`

Bet ke error codes: `ODDS_CHANGED` (details mein naye odds), `MARKET_SUSPENDED`, `MARKET_CLOSED`, `STAKE_LIMIT`, `INSUFFICIENT_BALANCE`, `VALIDATION`, `RATE_LIMIT`.

### WebSocket

`ws://localhost:5000/ws/cricket/matches/:matchId`. Message: `{ type, matchId, data, at }`. Judte hi `snapshot` aata hai, phir `odds_update`, `fancy_update`, `score_update`, `market_status`.

## Hisaab ke rules

| Market | Odds | BACK 100 | LAY 100 |
|---|---|---|---|
| Match Odds | decimal, 2.54 | jeet 154, haar 100 | jeet 100, haar 154 |
| Bookmaker, Toss | rate per 100, 98 | jeet 98, haar 100 | jeet 100, haar 98 |
| Fancy | rate per 100 | YES: final runs >= line | NO: final runs < line |

- Fancy mein `betType` `BACK`/`LAY` ya `YES`/`NO` dono chalte hain.
- Naam, limits aur odds database se liye jaate hain. Client ke odds sirf compare hote hain: price kharab hui to `ODDS_CHANGED`, behtar hui to user ko behtar price.
- Exposure = saari open bets ki liability ka seedha jod (doc ke rule ke hisaab se). Ek hi market mein BACK aur LAY ek doosre ko kaat te nahi.
- Bet lagne par statement mein `BET` entry banti hai par credit/debit 0 rehta hai, kyunki paisa settlement par hi balance se ghat-ta ya badhta hai.
- 1-click mein double tap se bachne ke liye har tap par naya `Idempotency-Key` header bhejo.

## Admin / odds feed

Doc mein odds daalne aur result dene ke endpoints nahi the, par unke bina koi bet settle nahi ho sakti, isliye ye jode hain. Header: `x-admin-key`. `ADMIN_KEY` khaali ho to ye routes band rehte hain.

| Route | Kaam |
|---|---|
| `PUT /admin/tournaments/:tournamentId` | Tournament banao ya badlo |
| `POST /admin/matches/:matchId` | Naya match, markets ke saath |
| `PATCH /admin/matches/:matchId` | Status, score, notice |
| `POST /admin/matches/:matchId/fancy` | Naya fancy market |
| `PATCH /admin/matches/:matchId/markets/:marketId` | Odds, suspend, limits |
| `POST /admin/matches/:matchId/markets/:marketId/settle` | `{ "result": "aus" }`, fancy ke liye `{ "result": 332 }`, void ke liye `{ "result": null }` |

Ek baar diya hua result badal nahi sakta. Server beech mein band ho jaye to baaki bets 15 second ke andar khud settle hoti hain.

## Production se pehle

- Mobile number OTP se verify nahi hota.
- WebSocket updates ek hi server process ke andar jaate hain. Ek se zyada process chalao to beech mein Redis pub/sub lagana hoga. Rate limit bhi per process hai.
- HTTPS ke peeche chalao aur proxy ho to `TRUST_PROXY=1` rakho.
