// Bet ka hisaab. Sab amounts minor units (1/100 coin) mein.
//
// Match Odds         -> decimal odds:   100 @ 2.54 = profit 154
// Bookmaker aur Toss -> rate per 100:   100 @ 98   = profit 98
// Fancy              -> rate per 100, YES (BACK) / NO (LAY) fancyRuns par
export const KINDS = { MATCH_ODDS: 'Match Odds', BOOKMAKER: 'Bookmaker', TOSS: 'Toss', FANCY: 'Fancy' }

export function amounts(kind, betType, odds, stakeMinor) {
  const win = Math.round(stakeMinor * (kind === 'MATCH_ODDS' ? odds - 1 : odds / 100))
  return betType === 'BACK' ? { profit: win, liability: stakeMinor } : { profit: stakeMinor, liability: win }
}

// result: jeetne wala runnerId, fancy ke liye final runs, ya null (void)
export function outcome(bet, result) {
  if (result === null) return { status: 'VOID', pl: 0 }
  const hit = bet.kind === 'FANCY' ? result >= bet.fancyRuns : result === bet.runnerId
  return hit === (bet.betType === 'BACK') ? { status: 'WON', pl: bet.profit } : { status: 'LOST', pl: -bet.liability }
}
