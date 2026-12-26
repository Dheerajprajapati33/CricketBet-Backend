# CricketBet Admin Panel — Backend API Integration Guide

> **For Admin Frontend Developer**  
> **Base URL (Local):** `http://localhost:5000/api/v1/admin`  
> **Content-Type:** `application/json`  
> **Auth Header:** `Authorization: Bearer <ADMIN_JWT_TOKEN>` (required on all routes except `/auth/login`)

---

## 1. Quick Setup (Backend)

1. Configure `.env` (copy from `.env.example`):
   - `MONGODB_URI`: MongoDB **Replica Set** URI (required for atomic betting/wallet transactions)
   - `JWT_SECRET`: Minimum 32 characters
   - `CORS_ORIGIN`: Comma-separated frontend URLs (e.g. `http://localhost:5173,http://localhost:5174`)
2. Seed database & start server:
   ```bash
   npm install
   npm run seed
   npm run dev
   ```
3. **Default Seeded Admin Credentials:**
   - **Username:** `admin`
   - **Password:** `Admin@2026`
4. **Seeded Tournament IDs:** `test`, `bbl`, `wt20i`, `ss`, `t20i`, `virtual`, `others`

---

## 2. Standard Error Format

All errors return HTTP `4xx`/`5xx` in this format:
```json
{
  "error": {
    "code": "VALIDATION",
    "message": "Invalid option: expected one of \"ALL\"|\"LIVE\"|\"UPCOMING\"|\"VIRTUAL\"|\"PREMIUM\"",
    "details": [{ "field": "filter", "message": "..." }]
  }
}
```
Common auth/status codes:
- `401 UNAUTHORIZED`: Missing/invalid/expired Bearer token
- `403 FORBIDDEN`: Non-admin token
- `404 NOT_FOUND`: Resource (match, runner, user, bet, transaction, coupon) not found
- `409`: Business conflict (`ALREADY_EXISTS`, `ALREADY_SETTLED`, `ALREADY_PROCESSED`, `INSUFFICIENT_BALANCE`, `MARKET_CLOSED`)

---

## 3. Authentication

### 1. Admin Login
`POST /api/v1/admin/auth/login` *(Public — no token)*
```json
// Request
{
  "username": "admin",
  "password": "Admin@2026"
}

// Response (200 OK)
{
  "success": true,
  "token": "<JWT_TOKEN>",
  "admin": {
    "id": "...",
    "username": "admin",
    "role": "Admin",
    "email": "admin@cricketbet.exchange"
  }
}
```

### 2. Get Current Admin
`GET /api/v1/admin/auth/me`  
**Response (`200 OK`):** `{ "admin": { "id", "username", "role", "email" } }`

### 3. Admin Logout
`POST /api/v1/admin/auth/logout`  
Invalidates the current admin session in DB.  
**Response (`200 OK`):** `{ "success": true }`

---

## 4. Dashboard

### 4. Dashboard KPIs & 7-Day Chart
`GET /api/v1/admin/dashboard/stats`
```json
// Response (200 OK)
{
  "kpis": {
    "liveMatches": 2,
    "totalExposure": 0,
    "totalUserBalances": 50000,
    "unsettledBets": 0,
    "pendingFinance": 0,
    "activeUsers": 1,
    "totalVolume": 0
  },
  "revenueSeries7d": [
    { "label": "Dec 20", "volume": 0, "ggr": 0 }
  ]
}
```

---

## 5. Matches & Series Management

### 5. List Matches
`GET /api/v1/admin/matches?filter=ALL&search=`
- `filter` (optional, single value): `ALL` | `LIVE` | `UPCOMING` | `VIRTUAL` | `PREMIUM`
- `search` (optional): matches `matchId`, match title, or tournament name

### 6. Create Match
`POST /api/v1/admin/matches`  
Auto-generates `matchId` and initializes `matchOdds` (plus optional `bookmaker` and `toss`) and logs `CREATE_MATCH`.
```json
// Request
{
  "tournamentId": "t20i",
  "team1": "India",
  "team2": "England",
  "startTime": "2026-12-27T19:30:00+05:30",
  "hasDraw": false,
  "isLive": false,
  "isVirtual": false,
  "isPremium": true,
  "hasTv": true,
  "hasBookmaker": true,
  "hasFancy": true,
  "hasToss": true
}
```
**Response (`201 Created`):** `{ "match": { ...detailView } }`

### 7. Get Single Match & Markets
`GET /api/v1/admin/matches/:matchId`  
**Response (`200 OK`):** `{ "match": { ...detailView } }` (includes `scoreSummary`, `noticeText`, `matchOdds`, `bookmaker`, `toss`, `fancyMarkets[]`).

### 8. Update Match Flags
`PATCH /api/v1/admin/matches/:matchId`  
Send any subset of:
```json
{
  "isLive": true,
  "isFeaturedTicker": true,
  "hasTv": true,
  "isPremium": true,
  "status": "LIVE",
  "noticeText": "Match started"
}
```

---

## 6. Odds, Fancy & Market Control

> **Important:** `:marketKey` must be camelCase: **`matchOdds`**, **`bookmaker`**, or **`toss`** (not `match-odds`).  
> Updates automatically broadcast over WebSocket (`/ws/cricket/matches/:matchId`).

### 9. Update Scoreboard & Notice
`PATCH /api/v1/admin/matches/:matchId/score-notice`
```json
{
  "scoreSummary": {
    "team1Score": "AUS 284/4 (76.2 ov)",
    "team2Score": "NZ Yet to bat",
    "statusText": "Day 1 - Session 3",
    "recentBalls": ["1", "0", "4", "W", "0", "2"],
    "crr": 3.72
  },
  "noticeText": "Match Odds & Fancy open."
}
```

### 10. Suspend / Resume Market
`PATCH /api/v1/admin/matches/:matchId/markets/:marketKey/status`
```json
{ "suspended": true }
```

### 11. Update Runner Odds
`PUT /api/v1/admin/matches/:matchId/markets/:marketKey/odds`
- All `odds` / `price` values must be `>= 1.01`.
- `runnerId` must exist inside that match's market (e.g. for match `36459682`: `aus`, `nz`, `draw`; for `36459703`: `saw`, `indw`).
```json
{
  "runnerId": "aus",
  "back": [
    { "odds": 2.52, "size": "323.8" },
    { "odds": 2.54, "size": "350.32" },
    { "odds": 2.56, "size": "232.71" }
  ],
  "lay": [
    { "odds": 2.58, "size": "84.83" },
    { "odds": 2.60, "size": "276.86" },
    { "odds": 2.62, "size": "238.78" }
  ]
}
```

### 12. Create Fancy Market
`POST /api/v1/admin/matches/:matchId/fancy`
```json
{
  "title": "10 Over Runs IND",
  "category": "Session",
  "noRuns": 88,
  "noRate": 100,
  "yesRuns": 90,
  "yesRate": 100,
  "min": 100,
  "max": 25000
}
```

### 13. Update Fancy Line / Suspend
`PATCH /api/v1/admin/matches/:matchId/fancy/:fancyId`
```json
{ "noRuns": 89, "yesRuns": 91, "suspended": false }
```

### 14. Settle Fancy Market
`POST /api/v1/admin/matches/:matchId/fancy/:fancyId/settle`
```json
{ "resultRuns": 92 }
```
**Response (`200 OK`):** `{ "success": true, "settledCount": 14, "resultRuns": 92 }`

---

## 7. Bets & Risk Book

### 15. List Bets
`GET /api/v1/admin/bets?status=ALL&matchId=&userId=&search=`
- `status`: `ALL` | `UNSETTLED` | `WON` | `LOST` | `VOID`

### 16. Settle Individual Bet
`POST /api/v1/admin/bets/:betId/settle`
```json
{ "outcome": "WON" } // "WON" or "LOST"
```

### 17. Void & Refund Bet
`POST /api/v1/admin/bets/:betId/void`
```json
{ "reason": "Rain / Technical error" }
```

---

## 8. Users & Wallets

### 18. List Users
`GET /api/v1/admin/users?status=ALL&search=`
- `status`: `ALL` | `ACTIVE` | `SUSPENDED`

### 19. Create Player Account
`POST /api/v1/admin/users`
```json
{
  "username": "NewPlayer11",
  "mobile": "9876501234",
  "initialBalance": 10000,
  "password": "User@123"
}
```

### 20. Update User Status / Bet Lock
`PATCH /api/v1/admin/users/:userId/status`
```json
{ "status": "SUSPENDED", "betLocked": true }
```
- `status: "SUSPENDED"` blocks player login & API requests (`403`).
- `betLocked: true` blocks `POST /api/v1/bets/place` (`403`).

### 21. Manual Wallet Credit / Debit
`POST /api/v1/admin/users/:userId/wallet`
```json
{
  "type": "CREDIT", // "CREDIT" or "DEBIT"
  "amount": 5000,
  "remark": "UPI Ref #12345"
}
```

---

## 9. Deposits & Payouts (Finance)

### 22. List Transactions
`GET /api/v1/admin/finance/transactions?status=ALL&type=ALL`
- `status`: `ALL` | `PENDING` | `APPROVED` | `REJECTED`
- `type`: `ALL` | `DEPOSIT` | `WITHDRAWAL`

### 23. Approve Transaction
`POST /api/v1/admin/finance/transactions/:txnId/approve`
```json
{ "remark": "UTR verified on bank portal" }
```

### 24. Reject Transaction
`POST /api/v1/admin/finance/transactions/:txnId/reject`
```json
{ "remark": "UTR mismatch" }
```

---

## 10. Bonus Coupons

### 25. List Coupons
`GET /api/v1/admin/coupons`

### 26. Create Coupon
`POST /api/v1/admin/coupons`
```json
{
  "code": "IPL2027",
  "title": "IPL Mega Deposit Bonus",
  "bonusPercent": 50,
  "maxBonus": 5000,
  "minDeposit": 1000,
  "usageLimit": 500,
  "expiresAt": "2027-03-31"
}
```

### 27. Toggle Coupon Active
`PATCH /api/v1/admin/coupons/:couponId`
```json
{ "active": false }
```

### 28. Delete Coupon
`DELETE /api/v1/admin/coupons/:couponId`

---

## 11. Settings & Audit Trail

### 29. Get Global Settings
`GET /api/v1/admin/settings`

### 30. Update Global Settings
`PUT /api/v1/admin/settings`
```json
{
  "platformName": "CricketBet Exchange",
  "maintenanceMode": false,
  "oddsDelaySeconds": 3,
  "globalMinStake": 100,
  "globalMaxStake": 200000,
  "maxExposurePerUser": 500000,
  "defaultStakeButtons": [100, 500, 1000, 5000, 10000, 25000],
  "globalAnnouncement": "Welcome to CricketBet Exchange!"
}
```
- When `maintenanceMode: true`, player `POST /api/v1/bets/place` returns `503 MAINTENANCE_MODE`.

### 31. Get Audit Logs
`GET /api/v1/admin/audit-logs?limit=50&offset=0`
