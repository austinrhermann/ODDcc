// Points, for deliveries and races alike, and the one shared leaderboard they both feed (api/scores.js).
// A run's points are a big pool: every second left on the route's clock pays PER_SECOND, the harder
// routes pay more of everything (ROUTE_MULT, route A to C), and a race finished without the package
// is fined hard (LOST_FINE).

export const PER_SECOND = 10; // points for each second left on the clock at the drop
export const ROUTE_MULT = [1, 2, 3]; // route A, B, C
export const RIVAL_BONUS = 300; // delivery: beat the 0-MEGA drone to the drop (before the route's multiplier)
export const PLACE_BONUS = [1000, 600, 300]; // race: 1st, 2nd, 3rd (before the multiplier)
export const LOST_FINE = 1500; // race: finished without the package (before the multiplier)
const LOST_SHARE = 0.75; // a delivery that arrives without its package loses this share of its points

const mult = (L) => ROUTE_MULT[L.tier ?? 0] ?? 1;

/** A delivery's points: remaining s on the clock, and whether the rival drone got there first. */
export function deliveryScore(L, remaining, rivalFirst, pkg = true) {
  const parts = [['Time left', PER_SECOND * Math.max(0, remaining)]];
  if (!rivalFirst) parts.push(['Beat the 0-MEGA drone', RIVAL_BONUS]);
  // a thief got away with it: you still arrive, but for a fraction of the pay
  if (!pkg) parts.push(['Package lost', -parts.reduce((a, [, v]) => a + v, 0) * LOST_SHARE]);
  return scored(L, parts);
}

/** A race's points: finish time s, place 0..2, and whether the package came home. */
export function raceScore(L, time, place, pkg) {
  const parts = [['Time left', PER_SECOND * Math.max(0, L.timeLimit - time)], [`Place ${place + 1}`, PLACE_BONUS[place] ?? 0]];
  if (pkg === false) parts.push(['Package lost', -LOST_FINE]);
  return scored(L, parts);
}

// each part times the route's multiplier, rounded; the total never goes below 0
function scored(L, parts) {
  const m = mult(L);
  const rows = parts.map(([k, v]) => [k, Math.round(v * m)]);
  return { rows, mult: m, total: Math.max(0, rows.reduce((a, [, v]) => a + v, 0)) };
}

// ---- the leaderboard ----
export const BOARD_SIZE = 20; // rows shown
const API = './api/scores';

/** The top runs, best first: [{ name, score, mode: 'D'|'R', route: 'A'|'B'|'C' }], or null when it can't be reached. */
export async function fetchBoard() {
  try {
    const r = await fetch(API, { cache: 'no-store' });
    if (!r.ok) return null;
    return (await r.json()).top || [];
  } catch { return null; }
}

/** Send a run to the board; resolves to its rank (1 = top) or null when it failed. */
export async function submitScore(entry) {
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entry) });
    if (!r.ok) return null;
    return (await r.json()).rank ?? null;
  } catch { return null; }
}
