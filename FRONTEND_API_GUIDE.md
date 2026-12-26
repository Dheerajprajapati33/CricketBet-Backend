# CricketBet Backend — Frontend Integration Guide

## 1. Base URLs

| Environment | REST API Base URL | Health Check | WebSocket URL |
|---|---|---|---|
| **Production (Render)** | `https://cricketbet-backend.onrender.com/api/v1` | `https://cricketbet-backend.onrender.com/health` | `wss://cricketbet-backend.onrender.com/ws/cricket/matches/:matchId` |
| **Local Dev** | `http://localhost:5000/api/v1` | `http://localhost:5000/health` | `ws://localhost:5000/ws/cricket/matches/:matchId` |

---

## 2. Global Rules

- **Auth Header:** Protected routes require `Authorization: Bearer <token>`.
- **Error Format:** Every error returns:
  ```json
  {
    "error": {
      "code": "ERROR_CODE",
      "message": "Human readable message",
      "details": {}
    }
  }
  ```
  Common bet error codes: `ODDS_CHANGED` (includes latest odds in `details`), `MARKET_SUSPENDED`, `MARKET_CLOSED`, `STAKE_LIMIT`, `INSUFFICIENT_BALANCE`, `VALIDATION`, `RATE_LIMIT`.
- **Dates & Pagination:** Report endpoints (`/account/statement`, `/bets/history`, `/bets/unsettled`) accept `fromDate` and `toDate` in `YYYY-MM-DD` (IST day boundaries), plus `page` (default `1`) and `limit` (default `50`, max `200`).

---

## 3. REST Endpoints

### Health
- `GET /health` → `{ "ok": true }` (`503` if DB disconnected)

### Auth (`/api/v1/auth`)
| Method | Endpoint | Auth | Body | Response |
|---|---|---|---|---|
| `POST` | `/auth/signup` | No | `{ "username": "testuser01", "mobile": "9876543210", "password": "Password@123" }` | `{ token, user }` (`201`) |
| `POST` | `/auth/login` | No | `{ "identifier": "username or 10-digit mobile", "password": "..." }` | `{ token, user }` (`200`) |
| `POST` | `/auth/demo` | No | None | `{ token, user }` (`201`, `balance: 100000`, `isDemo: true`, 24h expiry) |
| `GET` | `/auth/me` | Yes | None | `{ user }` |
| `POST` | `/auth/logout` | Yes | None | `{ "success": true }` (invalidates current session token) |
| `POST` | `/auth/change-password` | Yes | `{ "currentPassword": "...", "newPassword": "..." }` | `{ "success": true }` (logs out other sessions) |

`user` object shape:
```json
{
  "id": "...",
  "username": "testuser01",
  "mobile": "9876543210",
  "balance": 50000,
  "exposure": 0,
  "available": 50000,
  "isDemo": false
}
```

---

### Cricket (`/api/v1/cricket`)
| Method | Endpoint | Auth | Query / Params | Response |
|---|---|---|---|---|
| `GET` | `/cricket/tournaments` | No | None | `{ tournaments: [{ tournamentId, name, matches: [...] }] }` |
| `GET` | `/cricket/matches/ticker` | No | None | `{ matches: [...] }` (max 20) |
| `GET` | `/cricket/matches` | No | `live`, `virtual`, `premium` (`true`/`false`), `tournament`, `search`, `viewBy` (`TIME` \| `COMPETITION`) | `{ viewBy, matches, groups? }` |
| `GET` | `/cricket/matches/:matchId` | No | `:matchId` | `{ match }` (includes `scoreSummary`, `noticeText`, `matchOdds`, `bookmaker`, `toss`, `fancyMarkets[]`) |
| `GET` | `/cricket/pinned` | Yes | None | `{ matchIds: [...], matches: [...] }` |
| `GET` | `/cricket/pinned/:matchId` | Yes | `:matchId` | `{ matchId, pinned: true \| false }` |
| `POST` | `/cricket/pinned/:matchId` | Yes | `:matchId` | `{ matchId, pinned: true }` |
| `DELETE` | `/cricket/pinned/:matchId` | Yes | `:matchId` | `{ matchId, pinned: false }` |

---

### Bets (`/api/v1/bets`) — All require Auth
- **`POST /bets/place`**
  - Optional header: `Idempotency-Key` (8–100 chars, recommended on 1-click bets to prevent duplicate taps).
  - Request body (Match Odds / Bookmaker / Toss):
    ```json
    {
      "matchId": "36459705",
      "marketId": "match-odds",
      "runnerId": "aus",
      "betType": "BACK",
      "odds": 2.54,
      "stake": 1000,
      "isFancy": false,
      "fancyRuns": null,
      "isOneClick": false
    }
    ```
  - Request body (Fancy — `betType` accepts `BACK`/`LAY` or `YES`/`NO`):
    ```json
    {
      "matchId": "36459705",
      "marketId": "fancy-1",
      "runnerId": null,
      "betType": "YES",
      "odds": 100,
      "stake": 500,
      "isFancy": true,
      "fancyRuns": 165,
      "isOneClick": false
    }
    ```
  - Note: Server resolves `marketName`, `runnerName`, stake limits, and authoritative odds from DB. If odds worsened, returns `409 ODDS_CHANGED`; if improved, fills at better odds.
  - Response (`201`): `{ bet, balance, exposure, available }`

- **`GET /bets/history`**
  - Query: `fromDate`, `toDate`, `status` (`ALL` \| `WON` \| `LOST` \| `VOID`), `search`, `page`, `limit`
  - Response: `{ items, total, page, limit }`

- **`GET /bets/unsettled`**
  - Query: `fromDate`, `toDate`, `market` (`ALL` \| `Match Odds` \| `Bookmaker` \| `Toss` \| `Fancy`), `matchId`, `page`, `limit`
  - Response: `{ items, total, page, limit }`

---

### Account, Coupons & User Preferences — All require Auth
- **`GET /account/statement`**
  - Query: `fromDate`, `toDate`, `type` (`ALL` \| `DEPOSIT` \| `BET` \| `SETTLEMENT` \| `BONUS`), `page`, `limit`
  - Response: `{ items: [{ srNo, id, date, type, credit, debit, balance, exposure, sports, description }], total, page, limit }`
  - Note: Placing a bet creates a `BET` entry with `credit: 0, debit: 0`; `balance` updates on settlement.

- **`GET /coupons`** → `{ coupons: [{ code, title, amount, validTill, used }] }`
- **`POST /coupons/apply`**
  - Body: `{ "code": "CRICKET500" }`
  - Response: `{ code, amount, balance, exposure, available }`

- **`GET /user/button-values`** → `{ values: [100, 500, 1000, ...] }`
- **`PUT /user/button-values`**
  - Body: `{ "values": [100, 500, 1000, 5000, 10000] }` (1–12 positive integers)
  - Response: `{ values }`

---

## 4. Live Match WebSocket

Connect to:
`wss://cricketbet-backend.onrender.com/ws/cricket/matches/:matchId`

- Returns HTTP `404` if `matchId` does not exist.
- Every message is JSON:
  ```json
  {
    "type": "snapshot | odds_update | fancy_update | score_update | market_status",
    "matchId": "36459705",
    "data": {},
    "at": "2026-12-25T14:50:00.000Z"
  }
  ```
- On initial connect (and reconnect), the server immediately sends `type: "snapshot"` with the full match detail object so the UI can hydrate without missing updates.
