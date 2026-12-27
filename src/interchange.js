// Interchanges: a set piece of freeways stacked around the route, after the owner's photos and OSM
// export (osm2world) of the M-39 x I-96 interchange in Detroit (42.3787, -83.2168). The route is I-96's
// middle carriageway. M-39 and its service drives run on the ground under everything; the other I-96
// carriageways run beside the route at its height; two flyovers cross in an X over the route and over
// each other; corner ramps sweep up from M-39 to the outer carriageways. track.js places them and picks
// each one's variation (`L.interchanges`); world.js streams them in a piece per frame (`pieces`). Every
// deck is checked against every other: where two would pass closer than IX_CLEAR the later one is lifted
// over (or dropped under) and its height smoothed, and a pier only stands where its column reaches the
// ground clear of every road and deck below. Scenery only: nothing here is ridden.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { frameAt, districtAt, RAIL_W, LANE_W, BARRIER_H, GROUND_Y, SHOULDER, BARRIER_W } from './track.js';
import { toonMaterial, enableCutout } from './materials.js';
import { megaCanvas } from './megafont.js';
import { pickVehicle } from './vehicles.js';
import { trafficBatch } from './carshells.js';
import { ruin } from './ruin.js';
import { mulberry32 } from './rng.js';

const GROUND_LEVEL = -14; // m: track.js's GROUND_Y, which isn't loaded yet when the constants below are made
// how long an interchange is, short, medium and long: m along the route either side of its middle (track.js deals the
// sizes out). A short one has only some of its kind's ramps; a long one has two sets of them, the second mirrored
export const IX_REACH = { classic: [120, 180, 333], loops: [125, 180, 333], braid: [125, 165, 333], trench: [230, 293, 400] };
const SETS_APART = 0.46; // of its reach: how far out from a long one's middle each set of ramps is centred
const CROSS_CLEAR = 4.8; // m, least height between a lone crossing and an interchange's decks it passes among
const IX_CLEAR = 5.0; // m, least height between two decks that cross (6.5 at first; tightened so the stack feels compact)
const ROUTE_CLEAR = 6.5; // m, least height of a deck over the route itself, so the rider and camera pass under
const MERGE_DH = 2.5; // m: decks this close in height where they meet are joining, not crossing
const STEP = 6; // m between deck samples (3 at first: twice the triangles for curves you can't tell apart at this distance)
const PIER_EVERY = 27; // m between piers along a deck
const PIER_DROP = 1.9 + 0.9; // m from the road surface to the pier's top: deck, then the cap
const GROUND_LIFT = 0.12; // m the ground roads sit over the ground plane
const COL_R = 0.9; // m, pier column radius
const LIGHT_EVERY = [32, 48]; // m between street lights along the route
const LIGHT_H = 12; // m
// more flyovers over the route, repeated along the interchange's long straight runs so it reads as a
// stack all the way through, not one peak (the owner's aerials of the Southfield interchange)
const RUN_GAP = [40, 70]; // m between them along the route
const RUN_KEEP = 75; // m kept clear either side of the X in the middle
const RUN_H = [[7.2, 8], [11.5, 12.5], [16, 17]]; // m, the heights they're drawn at, low, mid and high tier
const RUN_OUT = [150, 230]; // m out to each side where they come down to the ground
const RUN_SKEW = 0.45; // most they lean off square (along per out)
const RUN_LANES = { 1: 2, 2: 3, 3: 3, 4: 2, 6: 1.5, 8: 1.2, 10: 0.8, 12: 0.7, 16: 0.5 }; // how wide the repeated flyovers are, lanes: weights (some thin, some massive)
const X_LANES = [1, 2, 3, 5, 8, 12, 16]; // the X flyovers, picked from the interchange's own seed
const RUN_PAIR = 0.35; // chance one comes as a stacked pair, a second deck a tier up beside it
const TRAFFIC_FILL = 0.82, TRAFFIC_MAX = 300, TRAFFIC_GAP = [6.4, 9.5]; // share of the interchange's lanes filled with stalled cars, the most in all, and m from one to the next

// The Southfield layout, metres from the middle: x along the route, z out to its right, h above the
// route (G: on the ground). [name, lanes, blue girders, piers, side road?, control points]
const G = 'G';
const PLAN = [
  ['m39w', 3, false, false, [[-36, -320, G], [-24, -100, G], [-14, 100, G], [-2, 320, G]]],
  ['m39e', 3, false, false, [[-14, -320, G], [-2, -100, G], [8, 100, G], [20, 320, G]]],
  ['svcW', 2, false, false, [[-75, -320, G], [-62, -100, G], [-55, 100, G], [-50, 320, G]]],
  ['svcE', 2, false, false, [[40, -220, G], [50, 0, G], [58, 200, G], [62, 320, G]]],
  ['i96n', 3, true, true, [[-320, -24, 0], [0, -21, 0], [320, -20, 0]]],
  ['i96nn', 2, true, true, [[-300, -42, 0], [0, -39, 0], [230, -38, 0]]],
  ['i96s', 2, true, true, [[-320, 27, 0], [0, 24, 0], [230, 24, 0]]],
  ['x1', 1, true, true, [[-60, -210, G], [-55, -150, -6], [-46, -80, 6], [-34, -46, 9], [-18, -10, 9], [-4, 20, 9], [8, 50, 8], [14, 95, -2], [18, 170, G]]],
  ['x2', 1, true, true, [[2, -210, G], [4, -140, -4], [0, -80, 10], [-10, -40, 16], [-22, 0, 16], [-32, 40, 16], [-34, 80, 6], [-30, 150, -6], [-27, 233, G]]],
  ['ne', 1, true, true, [[-6, -320, G], [10, -200, -10], [20, -130, -3], [40, -100, 2], [75, -80, 3], [130, -70, 1], [200, -68, 0], [300, -66, 0]]],
  ['nw', 1, true, true, [[-90, -260, G], [-95, -170, -8], [-110, -110, -2], [-150, -78, 1], [-200, -72, 0], [-320, -70, 0]]],
  ['sw', 1, true, true, [[-42, 300, G], [-45, 200, -9], [-58, 120, -3], [-90, 82, 1], [-140, 70, 0], [-320, 66, 0]]],
  ['se', 1, true, true, [[32, 300, G], [34, 190, -8], [45, 130, -2], [80, 92, 2], [130, 78, 1], [230, 74, 0], [320, 72, 0]]],
];
const ALONG = new Set(['i96n', 'i96nn', 'i96s', 'tn', 'tnn', 'ts', 'tss']); // run with the route: no skew, no stretch

// ---- the other kinds, after the owner's Google Earth captures of Detroit's interchanges ----
// Same decks as PLAN's: [name, lanes, blue girders, piers, control points]; kindDecks varies them.
export const IX_KINDS = ['classic', 'loops', 'braid', 'trench'];
/** Points round an arc of radius r about (cu, cv), from a0 to a1 degrees, climbing h0 to h1. */
const arc = (cu, cv, r, a0, a1, h0, h1, n = 7) => Array.from({ length: n }, (_, i) => { const k = i / (n - 1), a = (a0 + (a1 - a0) * k) * Math.PI / 180; return [cu + Math.cos(a) * r, cv + Math.sin(a) * r, h0 + (h1 - h0) * k]; });
const H = 1.8; // m, half a lane (a number, since track.js isn't loaded yet when this runs): a fork's branches start this far either side of the trunk's middle
const KINDS = {
  // two hairpin ramps bulging out over the route either side of a wide overpass and its slip bridges
  loops: [
    ['svcW', 2, false, false, [[-320, -128, G], [0, -132, G], [320, -128, G]]], ['svcE', 2, false, false, [[-320, 128, G], [0, 132, G], [320, 128, G]]],
    ['wide', 8, false, true, [[-14, -330, G], [-8, -170, 1], [-3, -70, 7.6], [0, 0, 8], [3, 70, 7.6], [8, 170, 1], [14, 330, G]]],
    ['slipA', 1, false, true, [[-95, -300, G], [-70, -170, 0], [-46, -70, 7.4], [-42, 0, 8], [-46, 70, 7.4], [-66, 170, 0], [-90, 300, G]]],
    ['slipB', 1, false, true, [[95, -300, G], [70, -170, 0], [46, -70, 7.4], [42, 0, 8], [46, 70, 7.4], [66, 170, 0], [90, 300, G]]],
    ['hairA', 1, true, true, [[-80, -104, G], [20, -96, -8], [90, -62, 3], ...arc(150, 0, 52, 270, 450, 8.5, 8.5), [90, 62, 3], [20, 96, -8], [-80, 104, G]]],
    ['hairB', 1, true, true, [[80, -76, G], [-20, -72, -8], [-85, -58, 3], ...arc(-145, 0, 52, 270, 90, 8.5, 8.5), [-85, 58, 3], [-20, 72, -8], [80, 76, G]]],
  ],
  // ramps that fork and braid over the route and each other
  braid: [
    ['m39w', 4, false, false, [[-12, -330, G], [-10, 0, G], [-12, 330, G]]], ['m39e', 4, false, false, [[12, -330, G], [14, 0, G], [12, 330, G]]],
    ['A', 2, true, true, [[-320, -30, 0], [-240, -30, 1], [-180, -30, 4]]],
    ['A1', 1, true, true, [[-180, -30 - H, 4], [-155, -30 - H - 0.8, 5], [-110, -46, 7], [-75, -80, 7], [-58, -130, 3], [-52, -220, -6], [-52, -320, G]]],
    ['A2', 1, true, true, [[-180, -30 + H, 4], [-155, -30 + H + 0.8, 5.4], [-110, -22, 8], [-60, -4, 9], [-20, 22, 9.5], [6, 62, 8], [18, 120, 3], [22, 220, -6], [22, 330, G]]],
    ['B', 2, true, true, [[320, 30, 0], [240, 30, 1], [180, 30, 4]]],
    ['B1', 1, true, true, [[180, 30 + H, 4], [155, 30 + H + 0.8, 5], [110, 46, 7], [75, 80, 7], [58, 130, 3], [52, 220, -6], [52, 320, G]]],
    ['B2', 1, true, true, [[180, 30 - H, 4], [155, 30 - H - 0.8, 6.5], [110, 22, 11], [60, 4, 14.5], [20, -22, 15], [-6, -62, 13], [-18, -120, 6], [-22, -220, -5], [-22, -330, G]]],
    ['C', 1, true, true, [[-110, -330, G], [-104, -220, -4], [-84, -120, 12], [-40, -62, 20], [20, -26, 21], [90, 0, 20], [150, 30, 15], [215, 58, 6], [320, 66, 0]]],
    ['D', 1, true, true, [[110, -330, G], [106, -220, -6], [122, -120, 0], [170, -62, 2], [240, -34, 1], [320, -30, 0]]],
    ['E', 1, true, true, [[-110, 330, G], [-106, 220, -6], [-122, 120, 0], [-170, 62, 2], [-240, 34, 1], [-320, 30, 0]]],
  ],
};
/**
 * One interchange's decks, no two the same: from its own seed it draws which of its kind's ramps it has, how wide they
 * are, how far they're drawn out along the route and how high; its size (ic.size, 0 short to 2 long) how many sets.
 */
function kindDecks(ic) {
  const R = mulberry32((ic.seed ^ 0x3c6ef372) >>> 0), rand = (a, b) => a + R() * (b - a), pick = (a) => a[(R() * a.length) | 0];
  const base = Object.fromEntries((KINDS[ic.kind] || []).map((d) => [d[0], d]));
  const out = [];
  // a deck of the kind's, drawn in along the route by k, moved to c, and mirrored across (m) or along (e) it; set: which set of ramps it's in
  const put = (name, set, c, k, { m = 1, e = 1, lanes, up = 0 } = {}) => {
    const [, n, g, p, cp] = base[name];
    out.push([name, lanes ?? n, g, p, cp.map(([x, z, h]) => [c + x * k * e, z * m, h === G || h < 6 ? h : h + up]), set]);
  };
  const sets = ic.size === 2 ? [-1, 1] : [0], at = ic.reach * SETS_APART;
  if (ic.kind === 'loops') {
    for (const n of ['svcW', 'svcE']) if (R() < 0.8) out.push([n, 2, false, false, [[-ic.reach - 40, n === 'svcW' ? -128 : 128, G], [0, n === 'svcW' ? -132 : 132, G], [ic.reach + 40, n === 'svcW' ? -128 : 128, G]], 0]);
    sets.forEach((sd, i) => {
      const k = rand(0.78, 0.94), m = sd > 0 ? -1 : 1, lanes = pick([4, 6, 8, 8, 10, 12]), up = rand(0, 1.6);
      if (ic.size === 0) {
        // short: the overpass and one hairpin, side by side
        const e = pick([-1, 1]);
        put('wide', i, -e * 72, k, { lanes });
        put('hairA', i, -e * 100, k, { e, up });
        if (R() < 0.5) put('slipA', i, -e * 72, k);
        return;
      }
      const c = sd * at, gone = R(); // one set in three has only one of its hairpins
      put('wide', i, c, k, { m, lanes });
      const near = 1 + Math.max(0, lanes - 8) * 0.04; // a wide overpass shoves its slip bridges out
      if (R() < 0.75) put('slipA', i, c, k * near, { m });
      if (R() < 0.75) put('slipB', i, c, k * near, { m });
      if (gone > 0.17) put('hairA', i, c, k, { m, up });
      if (gone < 0.83) put('hairB', i, c, k, { m, up: rand(0, 1.6) });
    });
  } else if (ic.kind === 'braid') {
    sets.forEach((sd, i) => {
      const k = ic.size === 0 ? 0.6 : rand(0.72, 0.86), m = sd > 0 ? -1 : 1, c = sd * at, up = rand(0, 2);
      if (R() < 0.85) put('m39w', i, c, k, { lanes: pick([2, 3, 4]) });
      if (R() < 0.85) put('m39e', i, c, k, { lanes: pick([2, 3, 4]) });
      const forks = ic.size === 0 ? [pick(['A', 'B'])] : R() < 0.75 ? ['A', 'B'] : [pick(['A', 'B'])];
      for (const f of forks) for (const n of [f, f + '1', f + '2']) put(n, i, c, k, { m, up: n.length > 1 ? up : 0 });
      const more = ['C', 'D', 'E'].filter(() => R() < (ic.size === 0 ? 0.35 : 0.7));
      if (forks.length < 2 && !more.includes('C')) more.push('C'); // always enough passing over the road
      for (const n of more) put(n, i, c, k, { m, lanes: R() < 0.25 ? 2 : 1 });
    });
  } else if (ic.kind === 'trench') {
    // streets, footbridges and ramps over the cut at street level, in a different order each time, as many as there's room for
    const flat = ic.reach - CUT_SLOPE, end = flat - 14;
    out.push(['ts', pick([2, 3, 3, 4]), false, false, [[-flat - 96, 70, G], [-flat - 46, 46, G], [-flat - 4, 23.5, 0], [0, 23.5, 0], [flat + 4, 23.5, 0], [flat + 46, 46, G], [flat + 96, 70, G]], 0]);
    let was = '', n = 0;
    for (let u = -end + rand(0, 8); u < end - 12;) {
      const room = end - u, kinds = [['street', 30, 3], ['foot', 26, 2], ['swoop', 66, 2], ['hair', 116, 2.5]].filter(([q, w]) => w <= room + 6 && q !== was);
      if (!kinds.length) break;
      let k = R() * kinds.reduce((a, q) => a + q[2], 0);
      const [what, wide] = kinds.find((q) => (k -= q[2]) < 0) || kinds[0], e = pick([-1, 1]), m = pick([-1, 1]), c = u + wide / 2;
      const deck = (lanes, g, p, cp) => out.push([what + n++, lanes, g, p, cp.map(([x, z, h]) => [c + x * e, z * m, h]), 0]);
      if (what === 'street') { const sk = rand(0, 9); deck(pick([2, 3, 4, 5]), false, false, [[-sk, -130, CUT_H], [0, 0, CUT_H], [sk, 130, CUT_H]]); }
      if (what === 'foot') deck(1, true, false, [[-8, -120, 7.4], [-2, -60, 7.4], [2, -20, 7.8], [0, 20, 7.8], [2, 60, 7.4], [6, 120, 7.4]]);
      if (what === 'swoop') { const h = rand(12, 17); deck(1, true, true, [[-27, -112, 7.4], [-17, -66, 9.5], [-3, -24, h - 1], [9, 6, h], [19, 34, h - 2.5], [25, 78, 8.5], [27, 125, 7.4]]); }
      if (what === 'hair') { const r = rand(36, 46), h = rand(9.2, 11.5); deck(1, true, true, [[54, -90, 7.4], [38, -r - 24, 8], [14, -r - 8, h - 1], ...arc(-14, 0, r, 270, 90, h, h), [14, r + 8, h - 1], [38, r + 24, 8], [54, 90, 7.4]]); }
      was = what;
      u += wide + rand(6, 34);
    }
  }
  return out;
}

// decks of one fork: the trunk and its two branches join, so they never lift clear of each other
const FAM = { A1: 'A', A2: 'A', A: 'A', B1: 'B', B2: 'B', B: 'B' };
const CUT = 33, CUT_H = 7.4; // m from the route to the cut's walls, and up to street level
// the sunk freeway: the route drops CUT_DIP m from its usual height, nearly down to the ground, runs level (reach - CUT_SLOPE) m
// either side of the middle and climbs back out; the banks (street level) rise out of the ground beside it as it comes down
export const CUT_DIP = 11.4, CUT_SLOPE = 101; // m
export const CUT_WATER = GROUND_LEVEL + 1.35; // the flood in it, which its ends run down into the ground (CUT_SHORE m)
const CUT_BANK = 53, CUT_SHORE = 26; // m in from the cut's ends to where the banks start
const CUT_WAVE = 5; // m between the points of the flood in a cut, so its waves can heave
const CUT_WIDE = 100; // m from the route the raised street level runs out to
const CUT_RISE = 44; // m along the route over which the banks climb to street level at each end
const MAST_H = 34; // m over the route, the high-mast lights
/** Street level beside a cut, u along the route from its middle, as a height over the route at y. */
const cutTop = (ic, u, y) => GROUND_Y + (CUT_H - CUT_DIP - GROUND_Y) * THREE.MathUtils.smoothstep(ic.reach - CUT_BANK - Math.abs(u), 0, CUT_RISE) - y;

const pickLanes = (R) => {
  const tot = Object.values(RUN_LANES).reduce((a, b) => a + b, 0);
  let k = R() * tot;
  for (const [n, w] of Object.entries(RUN_LANES)) if ((k -= w) < 0) return +n;
  return 1;
};

/** The repeated flyovers for one interchange, drawn from its own seed so its other parts are as before. */
function runFlyovers(ic) {
  const R = mulberry32((ic.seed ^ 0x5bd1e995) >>> 0), rand = (a, b) => a + R() * (b - a);
  const out = [];
  let i = 0;
  for (const dir of [-1, 1]) {
    for (let u = RUN_KEEP + rand(0, 25); u < ic.reach - 20; u += rand(...RUN_GAP)) {
      const tiers = R() < RUN_PAIR ? [0, 2] : [(R() * 3) | 0];
      const kMax = Math.max(0, Math.min(RUN_SKEW, (ic.reach + 60 - u) / RUN_OUT[1])); // stay inside the interchange's reach
      const k = rand(-kMax, kMax), bend = rand(-25, 25), oL = rand(...RUN_OUT), oR = rand(...RUN_OUT);
      for (const [j, t] of tiers.entries()) {
        const h = rand(...RUN_H[t]), x = dir * u + j * rand(8, 14) * dir;
        out.push(['run' + i++, pickLanes(R), true, true, [
          [x - k * oL + bend, -oL, G], [x - k * oL * 0.6 + bend * 0.6, -oL * 0.6, h * 0.45], [x - k * 50 + bend * 0.2, -50, h],
          [x, 0, h], [x + k * 50 - bend * 0.2, 50, h], [x + k * oR * 0.6 - bend * 0.6, oR * 0.6, h * 0.45], [x + k * oR - bend, oR, G]]]);
      }
    }
  }
  return out;
}

/** A variation for one interchange at s (track.js calls this with its seeded rng). */
export function planVariant(rng, s) {
  const corners = ['ne', 'nw', 'sw', 'se'].filter(() => rng.chance(0.78));
  for (const c of ['ne', 'sw']) if (corners.length < 2 && !corners.includes(c)) corners.push(c);
  return {
    s, seed: rng.int(1, 1e9),
    flip: rng.chance(0.5) ? -1 : 1, // mirror across the route
    skew: rng.range(-0.2, 0.2), // M-39 meets the route this far off square (rise per metre out)
    stretch: rng.range(0.85, 1.2), // the ramps' sweep along the route
    hx: [rng.range(7.2, 8), rng.range(11.8, 13)], // m, the X flyovers over the route
    corners, nn: rng.chance(0.7), south: rng.chance(0.85), svc: rng.chance(0.7),
    m39: rng.int(2, 4), // lanes each way on M-39
  };
}

const catmull = (cp) => {
  const out = [];
  for (let i = 0; i < cp.length - 1; i++) {
    const p0 = cp[Math.max(0, i - 1)], p1 = cp[i], p2 = cp[i + 1], p3 = cp[Math.min(cp.length - 1, i + 2)];
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / STEP));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1, 2].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(cp[cp.length - 1]);
  return out;
};

/**
 * Lay an interchange out in world space: its decks as samples { x, z, y } every STEP m, with their
 * half widths, clashes resolved. Cached on ic.decks (and a footprint grid on ic.grid for the city).
 */
export function layoutInterchange(L, ic) {
  if (ic.decks) return ic.decks;
  const F = {};
  const routeY = (u) => frameAt(L, ic.s + u, F).pos.y;
  const LINE = 95, lineAt = (u) => { let h = 0; for (let k = -LINE; k <= LINE; k += 19) h += L.hd[Math.max(0, Math.min(L.n - 1, Math.round(ic.s + u + k)))]; return h / 11; }; // the route's heading, averaged over LINE m either way
  const XR = mulberry32((ic.seed ^ 0x2545f491) >>> 0);
  const xLanes = { x1: X_LANES[(XR() * X_LANES.length) | 0], x2: X_LANES[(XR() * X_LANES.length) | 0] };
  const decks = [];
  const own = ic.kind !== 'classic';
  for (const [name, lanes0, girders, piers, cp0, set = 0] of own ? kindDecks(ic) : [...PLAN, ...runFlyovers(ic)]) {
    if (['ne', 'nw', 'sw', 'se'].includes(name) && !ic.corners.includes(name)) continue;
    if ((name === 'svcW' || name === 'svcE') && !ic.svc && !own) continue;
    if (name === 'i96nn' && !ic.nn) continue;
    if (name === 'i96s' && !ic.south) continue;
    const lanes = own ? lanes0 : name.startsWith('m39') ? ic.m39 : name === 'x1' || name === 'x2' ? xLanes[name] : lanes0;
    const along = ALONG.has(name);
    const cp = cp0.map(([x, z, h]) => {
      let hh = h;
      if (name === 'x1' && h === 9) hh = ic.hx[0];
      if (name === 'x2' && h === 16) hh = ic.hx[1];
      const xx = own ? x : along ? x : x * (name.length === 2 ? ic.stretch : 1) + ic.skew * z;
      return [xx, z * ic.flip, hh];
    });
    const ground = cp.every((p) => p[2] === G);
    // the ground, as a height over the route where each point stands (interpolating a marker would overshoot)
    const ref = cp.map(([x, z, h]) => [x, z, h === G ? GROUND_Y + GROUND_LIFT - routeY(x) : h]);
    // (cut off at the interchange's ends)
    const pts = catmull(ref).filter(([u]) => Math.abs(u) <= ic.reach).map(([u, v, h], i, all) => {
      frameAt(L, ic.s + u, F);
      // far out to the side it follows the route's general line, not each curve of its weave, or it would fold over itself
      const w = THREE.MathUtils.smoothstep(Math.abs(v), 24, 80), hd = F.heading + w * (lineAt(u) - F.heading);
      const x = F.pos.x - Math.cos(hd) * v, z = F.pos.z + Math.sin(hd) * v;
      const fixed = ground || (i === 0 && cp[0][2] === G) || (i === all.length - 1 && cp[cp.length - 1][2] === G);
      return { x, z, u, y: ground ? GROUND_Y + GROUND_LIFT : Math.max(GROUND_Y + GROUND_LIFT, F.pos.y + h), fixed };
    });
    if (pts.length < 3) continue;
    decks.push({ fam: FAM[name] && FAM[name] + set, name, lanes, girders, piers, ground, along, pts, half: (lanes * LANE_W) / 2 + 1.3 });
  }
  // the route itself, for the clash check (fixed)
  const route = { name: 'route', fixed: true, pts: [], half: 0 };
  for (let u = -ic.reach - 30; u <= ic.reach + 30; u += STEP) {
    frameAt(L, ic.s + u, F);
    route.pts.push({ x: F.pos.x, z: F.pos.z, y: F.pos.y, fixed: true, half: F.half + 1.4 });
  }
  route.half = Math.max(...route.pts.map((p) => p.half));
  // lift (or drop) each deck clear of the ones laid before it, then smooth, a few rounds
  const placed = [route];
  // one laid back to back with the last: its decks clear that one's too
  const prev = L.interchanges?.[L.interchanges.indexOf(ic) - 1];
  if (prev) layoutInterchange(L, prev);
  if (prev && ic.kind !== 'trench' && prev.kind !== 'trench' && prev.s + prev.reach > ic.s - ic.reach - 40) placed.push(...layoutInterchange(L, prev).map((d) => ({ ...d, name: 'prev', fam: null })));
  for (const d of decks) {
    if (!d.ground && !d.along && ic.kind !== 'trench' && d.name !== 'A' && d.name !== 'B') {
      // never above the highest flyover's height plus a deck
      const top = Math.max(...d.pts.map((p) => p.y)) + IX_CLEAR;
      for (let round = 0; round < 5; round++) {
        let moved = false;
        for (let pi = 0; pi < d.pts.length; pi++) {
          const p = d.pts[pi];
          if (p.fixed) continue;
          for (const o of placed) if (!(d.fam && o.fam === d.fam)) for (const q of o.pts) {
            const reach = d.half + (q.half || o.half);
            if (Math.abs(q.x - p.x) > reach || Math.abs(q.z - p.z) > reach || Math.hypot(q.x - p.x, q.z - p.z) > reach) continue;
            const dh = p.y - q.y, clear = o.name === 'route' ? ROUTE_CLEAR : IX_CLEAR;
            if (Math.abs(dh) >= clear) continue;
            // a ramp coming down to the ground roads is joining them, not crossing
            if (o.ground && p.y - GROUND_Y < IX_CLEAR + MERGE_DH) continue;
            const under = q.y - clear;
            if (dh < 0 && under - GROUND_Y > 6) p.y = under; else p.y = Math.min(q.y + clear, top);
            moved = true;
          }
        }
        if (!moved) break;
        // smooth what moved, keeping the ends where they are
        for (let k = 0; k < 6; k++) for (let i = 1; i < d.pts.length - 1; i++) {
          const p = d.pts[i];
          if (p.fixed || d.pts[i - 1].fixed && d.pts[i + 1].fixed) continue;
          p.y = (d.pts[i - 1].y + p.y * 2 + d.pts[i + 1].y) / 4;
        }
      }
    }
    placed.push(d);
  }
  // none comes down on the route itself where a hill rises under it: it's lifted clear there, and eased up to that either side
  for (const d of decks) {
    if (d.ground || d.along) continue;
    const need = d.pts.map((p) => {
      let y = -Infinity;
      for (const q of route.pts) if (p.y > q.y - 2.2 && p.y < q.y + ROUTE_CLEAR && Math.hypot(p.x - q.x, p.z - q.z) < d.half + q.half) y = Math.max(y, q.y + ROUTE_CLEAR);
      return y;
    });
    need.forEach((y, i) => { if (y > -Infinity) d.pts.forEach((p, j) => { const h = y - Math.max(0, Math.abs(i - j) - 1) * STEP * 0.14; if (h > p.y && !p.fixed) p.y = h; }); });
  }
  // where one still runs into a deck of the last interchange, it's broken off there (the longest clear stretch stays)
  if (prev && prev.s + prev.reach > ic.s - ic.reach - 40) for (const d of decks) {
    if (d.ground) continue;
    const bad = (p) => p.y - GROUND_Y > 1.6 && prev.decks.some((o) => o.pts.some((q) => Math.abs(p.y - q.y) < 2.6 && Math.hypot(p.x - q.x, p.z - q.z) < d.half + o.half));
    let a = 0, best = [0, 0];
    for (let i = 0; i <= d.pts.length; i++) if (i === d.pts.length || bad(d.pts[i])) { if (i - a > best[1] - best[0]) best = [a, i]; a = i + 1; }
    if (best[1] - best[0] > 2) d.pts = d.pts.slice(...best);
  }
  // a coarse grid of the footprint, so the city, plants and the route's pillars keep off it quickly
  const grid = new Map(), CELL = 12;
  decks.forEach((d, di) => {
    for (const p of d.pts) {
      const k = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL);
      const list = grid.get(k) || (grid.set(k, []), grid.get(k));
      list.push(p.x, p.z, d.half, p.y, di);
    }
  });
  if (ic.kind === 'trench') for (let u = CUT_BANK + 14 - ic.reach; u <= ic.reach - CUT_BANK - 14; u += 9) for (let v = -CUT - 12; v <= CUT + 12; v += 9) {
    frameAt(L, ic.s + u, F); const x = F.pos.x + F.right.x * v, z = F.pos.z + F.right.z * v, k = Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
    (grid.get(k) || (grid.set(k, []), grid.get(k))).push(x, z, 8, 1e9, -1);
  }
  ic.grid = { cells: grid, CELL };
  ic.decks = decks;
  return decks;
}

/** Would a column of radius r at (x, z) come down through the route's own deck? */
function underRoute(L, s, x, z, r) {
  for (let i = Math.max(0, Math.floor(s - 470)); i <= Math.min(L.n - 1, s + 470); i += 2) {
    if (Math.abs(x - L.px[i]) > 40 || Math.abs(z - L.pz[i]) > 40) { i += 6; continue; }
    const lim = (L.lanes[i] * LANE_W) / 2 + SHOULDER + BARRIER_W + r;
    const dx = x - L.px[i], dz = z - L.pz[i];
    if (dx * dx + dz * dz < lim * lim) return true;
  }
  return false;
}

/** Is a footprint of radius r at (x, z) on any of this interchange's decks (only those lower than below, other than deck self, if given)? */
export function onInterchange(ic, x, z, r, below, self) {
  const { cells, CELL } = ic.grid;
  const reach = r + 12;
  for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
    for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
      const l = cells.get(i + ',' + j);
      if (!l) continue;
      for (let k = 0; k < l.length; k += 5) {
        if (below !== undefined && (l[k + 4] === self || l[k + 3] >= below)) continue;
        const d = l[k + 2] + r, dx = l[k] - x, dz = l[k + 1] - z;
        if (dx * dx + dz * dz < d * d) return true;
      }
    }
  }
  return false;
}

// a lone crossing as a strip: its middle, direction, half width and deck height
const strip = (L, c, F = {}) => { frameAt(L, c.s, F); return { x: F.pos.x, z: F.pos.z, y: F.pos.y + c.dy, dx: Math.sin(c.ang), dz: Math.cos(c.ang), half: (c.style === 'rail' ? RAIL_W : c.lanes * LANE_W) / 2 + 1.3, len: Math.max(c.lenL, c.lenR) + 6 }; };
const onStrip = (q, x, z, r) => { const ex = x - q.x, ez = z - q.z; return Math.abs(ex * q.dx + ez * q.dz) < q.len + r && Math.abs(ex * q.dz - ez * q.dx) < q.half + r; };

/** Can lone crossing c pass among the decks of the interchanges round it, CROSS_CLEAR over or under every one (track.js)? */
export function crossingFits(L, c) {
  const q = strip(L, c);
  for (const ic of L.interchanges) {
    if (Math.abs(ic.s - c.s) > ic.reach + 190) continue;
    // a sunk freeway's streets and banks stand at street level: only something well over that gets by
    if (ic.kind === 'trench' && Math.abs(ic.s - c.s) < ic.reach - CUT_BANK + 20 && q.y < CUT_H - CUT_DIP + 2.2) return false;
    for (const d of layoutInterchange(L, ic)) for (const p of d.pts) if (Math.abs(p.y - q.y) < CROSS_CLEAR && onStrip(q, p.x, p.z, d.half)) return false;
  }
  return true;
}
/** Can side deck par run through the interchanges round it, with room for a rider under every deck over it (track.js, whose deckShape is passed in)? */
export function deckFits(L, par, shape) {
  const F = {}, sh = {};
  for (let s = par.s0; s <= par.s1; s += 5) {
    frameAt(L, s, F); shape(L, par, s, sh);
    const x = F.pos.x + F.right.x * sh.off, z = F.pos.z + F.right.z * sh.off, y = F.pos.y + sh.dy;
    if (y < GROUND_Y + 2.5) continue; // still down on the ground
    for (const ic of L.interchanges) {
      if (Math.abs(ic.s - s) > ic.reach + 60) continue;
      for (const d of layoutInterchange(L, ic)) for (const p of d.pts) if (p.y - y < 5.6 && p.y - y > -2.6 && Math.hypot(p.x - x, p.z - z) < d.half + sh.half + 1.2) return false;
    }
  }
  return true;
}
/** Is a column of radius r at (x, z), up to height top, in the way of a lone crossing? */
const underCross = (L, s, x, z, r, top) => (L.crossings || []).some((c) => !c.keep && !c.entry && Math.abs(c.s - s) < 600 && (c.strip || (c.strip = strip(L, c))).y - 2 < top && onStrip(c.strip, x, z, r));
/** Is it in the way of a neighbouring interchange's decks? */
const underNext = (L, ic, x, z, r, top) => L.interchanges.some((o) => o !== ic && Math.abs(o.s - ic.s) < o.reach + ic.reach + 60 && (layoutInterchange(L, o), onInterchange(o, x, z, r, top)));

/** The interchange's own materials and sign faces, made at boot so the warm-up compiles them. */
export function interchangeMaterials(decay = 0) {
  const sign = (lines, bg, fg, w, h, seed) => {
    const R = mulberry32(seed), rand = (a, b) => a + R() * (b - a);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, w, h);
    x.strokeStyle = fg; x.lineWidth = 8; x.strokeRect(14, 14, w - 28, h - 28);
    x.strokeStyle = fg;
    const lh = (h - 60) / lines.length;
    lines.forEach((t, i) => megaCanvas(x, t, w / 2, 34 + lh * (i + 0.5) - lh * 0.32, lh * 0.62 * 0.8, { align: 'center', weight: 0.8 })); // lettering 20% under its first size
    // weathered after the owner's Southfield photos: faded patches, rust run from the bolts, shot holes
    for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(${200 + rand(0, 40)},${200 + rand(0, 40)},190,${rand(0.04, 0.16)})`; x.fillRect(rand(0, w), rand(0, h), rand(20, 120), rand(10, 60)); }
    for (let i = 0; i < 9; i++) { x.fillStyle = `rgba(110,60,30,${rand(0.3, 0.7)})`; x.fillRect(rand(20, w - 20), rand(0, h * 0.3), rand(3, 7), rand(40, h)); }
    for (let i = 0; i < 6; i++) { x.fillStyle = '#111'; x.beginPath(); x.arc(rand(0, w), rand(0, h), rand(3, 6), 0, 6.3); x.fill(); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    return toonMaterial({ map: t });
  };
  return {
    blue: enableCutout(toonMaterial({ color: 0x6f93b8, side: THREE.DoubleSide }, { decay })), // the painted steel girders
    conc: toonMaterial({ color: 0xb9b2a3 }, { decay }),
    steel: toonMaterial({ color: 0x7d7f80 }),
    rust: toonMaterial({ color: 0x6b5446 }),
    lamp: toonMaterial({ color: 0xc9c2b0 }),
    signs: [
      sign(['LOCAL EXITS', 'GRAND BLVD', 'RIVER AVE'], '#1f6b45', '#e8eadf', 512, 256, 3),
      sign(['EAST', 'DOWNTOWN', 'RAMP 30'], '#1f6b45', '#e8eadf', 512, 256, 5),
      sign(['WEST', 'LANSING', 'RAMP 30'], '#1f6b45', '#e8eadf', 512, 256, 7),
      sign(['NORTH 39', 'SOUTHFIELD'], '#1f6b45', '#e8eadf', 512, 256, 9),
    ],
    clearance: sign(['14 FT 0 IN'], '#d9a521', '#1a1a1a', 512, 128, 11),
  };
}

/**
 * The build of one interchange as a list of functions, each adding one piece to group g (world.js calls
 * one a frame): the ground roads, the route-level decks, the ramps, the piers, and the props.
 */
export function pieces(world, ic, g) {
  const L = world.L;
  const decks = layoutInterchange(L, ic);
  const M = world.mats.ix, X = world.mats.cross;
  const R = mulberry32(ic.seed);
  const rand = (a, b) => a + R() * (b - a);
  const Y = new THREE.Vector3(0, 1, 0);

  const deckGroup = (list) => () => {
    const wrecks = [];
    for (const d of list) {
      const rows = [];
      let len = 0;
      d.pts.forEach((p, i) => {
        const a = d.pts[Math.max(0, i - 1)], b = d.pts[Math.min(d.pts.length - 1, i + 1)];
        const fx = b.x - a.x, fz = b.z - a.z, fl = Math.hypot(fx, fz) || 1;
        if (i) len += Math.hypot(p.x - d.pts[i - 1].x, p.y - d.pts[i - 1].y, p.z - d.pts[i - 1].z);
        rows.push({ pos: new THREE.Vector3(p.x, p.y, p.z), right: new THREE.Vector3(-fz / fl, 0, fx / fl), half: (d.lanes * LANE_W) / 2, lanes: d.lanes, s: len + 700, H: BARRIER_H });
        const sib = d.fam && d.name.length === 2 && decks.find((o) => o.fam === d.fam && o !== d && o.name.length === 2);
        if (sib && i < 14) {
          const r = rows[i], need = LANE_W + 2 * (SHOULDER + BARRIER_W) + 0.4;
          let best = 1e9, sg = 1;
          for (const q of sib.pts) { const ex = q.x - p.x, ez = q.z - p.z, dd = Math.hypot(ex, ez); if (dd < best) { best = dd; sg = Math.sign(ex * r.right.x + ez * r.right.z); } }
          if (best < need) { if (sg < 0) r.barL = false; else r.barR = false; if (d.name[1] === '2') r.pos.y += 0.03; } else if (!d.gore) { d.gore = { x: (p.x + r.right.x * sg * best / 2), y: p.y, z: (p.z + r.right.z * sg * best / 2), yaw: Math.atan2(fx, fz) }; }
        }
      });
      // broken up (ruin.js); a length only falls in where it's clear of the route, the side decks and every deck below, and not over a cut
      const di = decks.indexOf(d);
      d.ruin = ruin(rows, ic.seed + di * 101, (x, z, r, y) => ic.kind !== 'trench' && !underRoute(L, ic.s, x, z, r + 6) && world.clearOfPar(x, z, r + 3, ic.s) && !onInterchange(ic, x, z, r, y - 1, di) && !underNext(L, ic, x, z, r, y) && !underCross(L, ic.s, x, z, r, y), { ground: d.ground });
      d.ruin.mats = { road: world.crossRoad, barrier: X.barrier, side: d.girders ? M.blue : X.side, under: X.under };
      wrecks.push(d.ruin);
    }
    world.ruinMeshes(g, wrecks, null, ic.seed + decks.indexOf(list[0]) * 13);
  };

  // piers: round columns under a hammerhead cap, clear of every road and deck below
  const piers = () => {
    const cols = [], caps = [];
    decks.forEach((d, di) => {
      if (!d.piers) return;
      let acc = PIER_EVERY;
      d.pts.forEach((p, i) => {
        if (i) acc += Math.hypot(p.x - d.pts[i - 1].x, p.z - d.pts[i - 1].z);
        if (acc < PIER_EVERY) return;
        const top = p.y - PIER_DROP;
        if (top - GROUND_Y < 3) return;
        const a = d.pts[Math.max(0, i - 1)], b = d.pts[Math.min(d.pts.length - 1, i + 1)];
        const fx = b.x - a.x, fz = b.z - a.z, fl = Math.hypot(fx, fz) || 1;
        const rx = -fz / fl, rz = fx / fl;
        const halfW = (d.lanes * LANE_W) / 2;
        // a column every 10 m or so across it, so the wide ones stand on a row of them
        const nc = halfW > 5 ? Math.max(2, Math.round((halfW * 2) / 10)) : 1;
        const spots = (nc === 1 ? [0] : [...Array(nc)].map((_, k) => -halfW * 0.7 + (k / (nc - 1)) * halfW * 1.4)).map((c) => [p.x + rx * c, p.z + rz * c]);
        const blocked = spots.some(([sx, sz]) => onInterchange(ic, sx, sz, COL_R + 0.5, top, di) || underRoute(L, ic.s, sx, sz, COL_R + 0.5) || underCross(L, ic.s, sx, sz, COL_R + 0.5, top) || underNext(L, ic, sx, sz, COL_R + 0.5, top) || !world.clearOfPar(sx, sz, COL_R + 0.5, ic.s));
        if (blocked) return;
        acc = 0;
        const yaw = Math.atan2(rx, rz);
        caps.push([p.x, top + 0.55, p.z, yaw, halfW * 2 + 1.4]);
        for (const [sx, sz] of spots) cols.push([sx, sz, top]);
      });
    });
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), Mx = new THREE.Matrix4();
    const colGeo = world.ixColGeo || (world.ixColGeo = new THREE.CylinderGeometry(COL_R * 0.95, COL_R * 1.05, 1, 8));
    const cm = new THREE.InstancedMesh(colGeo, X.pillar, Math.max(1, cols.length));
    cols.forEach(([x, z, top], i) => cm.setMatrixAt(i, Mx.compose(T.set(x, (GROUND_Y + top) / 2, z), Q.identity(), S.set(1, top - GROUND_Y, 1))));
    cm.count = cols.length;
    const box = world.boxGeo || (world.boxGeo = new THREE.BoxGeometry(1, 1, 1));
    const km = new THREE.InstancedMesh(box, M.conc, Math.max(1, caps.length));
    caps.forEach(([x, y, z, yaw, w], i) => km.setMatrixAt(i, Mx.compose(T.set(x, y, z), Q.setFromAxisAngle(Y, yaw), S.set(w, 1.1, 1.8))));
    km.count = caps.length;
    for (const m of [cm, km]) { m.castShadow = m.receiveShadow = true; g.add(m); }
    if (districtAt(L, ic.s).wet || ic.kind === 'trench') for (const [x, z] of cols) world.addFoam(g, x, z, COL_R + 0.6);
  };

  // gantries over the route, street lights along it, a clearance sign on a fascia
  // the other kinds' extras: high-mast lights, crash barrels at a fork, a cut's walls and street level
  const kit = () => {
    const B = new world.Boxes(), p = new THREE.Vector3(), F = {};
    const at = (u, v, y) => { frameAt(L, ic.s + u, F); return p.copy(F.pos).addScaledVector(F.right, v).setY(F.pos.y + y); };
    const mast = (u, v, base) => {
      at(u, v, 0); const x = p.x, z = p.z, top = F.pos.y + MAST_H, y0 = base ?? GROUND_Y;
      if (onInterchange(ic, x, z, 2.5, 1e8, -9) || underRoute(L, ic.s, x, z, 2) || underCross(L, ic.s, x, z, 2, 1e8) || underNext(L, ic, x, z, 2.5, 1e8)) return;
      B.add('conc', p.set(x, y0 + 0.6, z), 1.8, 1.2, 1.8);
      for (let k = 0; k < 3; k++) B.add('back', p.set(x, y0 + (top - y0) * (k + 0.5) / 3, z), 0.62 - k * 0.13, (top - y0) / 3, 0.62 - k * 0.13);
      B.add('dark', p.set(x, top - 0.6, z), 2.4, 0.18, 2.4);
      for (let a = 0; a < 6; a++) B.add('lamp', p.set(x + Math.cos(a * 1.047) * 1.7, top - 0.9, z + Math.sin(a * 1.047) * 1.7), 0.8, 0.45, 0.8, -a * 1.047);
    };
    const step = ic.kind === 'trench' ? CUT + 6 : 58;
    for (let u = -ic.reach + 30; u <= ic.reach - 50; u += 88) for (const sd of [-1, 1]) for (const o of [0, 10, 20, 30]) { const n = B.pos.length; at(u + (sd > 0 ? 40 : 0), 0, 0); mast(u + (sd > 0 ? 40 : 0), sd * (step + o), ic.kind === 'trench' ? F.pos.y + cutTop(ic, u + (sd > 0 ? 40 : 0), F.pos.y) : undefined); if (B.pos.length > n) break; }
    // sand barrels in front of a fork's nose
    for (const d of decks) if (d.gore) {
      const { x, y, z, yaw } = d.gore, fx = Math.sin(yaw), fz = Math.cos(yaw);
      if (d.name[1] === '2') continue;
      for (const [f, r, h] of [[-1.5, -0.55, 1.1], [-1.5, 0.55, 1.1], [-2.8, -0.5, 1], [-2.8, 0.5, 1], [-4, 0, 0.9], [-5.1, 0, 0.85]]) for (const t of [0, 0.785]) B.add('crash', p.set(x + fx * f + fz * r, y + h / 2, z + fz * f - fx * r), 0.72, h, 0.72, yaw + t);
      B.add('back', p.set(x + fx * 0.3, y + 1.6, z + fz * 0.3), 1.0, 1.35, 0.06, yaw + Math.PI, 0, 0, 'chevron');
    }
    if (ic.kind === 'trench') cutWalls(B);
    const m = B.mesh(world.mats.roadside);
    if (m) g.add(m);
  };

  // the sunk freeway: walls either side, the flood between them, and banks up to street level behind
  const cutWalls = (B) => {
    const F = {}, up = new THREE.Vector3(0, 1, 0), S = 8;
    const row = (u, sd) => {
      frameAt(L, ic.s + u, F);
      const o = F.pos.clone(), rt = F.right.clone().multiplyScalar(sd), t = cutTop(ic, u, o.y);
      return { t, u, wl: ic.water - o.y, gl: GROUND_Y - o.y, half: F.half + SHOULDER + BARRIER_W - 0.1, yaw: F.heading, rt, P: (v, y) => o.clone().addScaledVector(rt, v).setY(o.y + y) };
    };
    let u0 = Infinity, u1 = -Infinity; // the flooded stretch: wherever the walls stand over the water
    const wet = (q) => q.t > q.wl + 0.5;
    const twin = decks.find((d) => d.name === 'ts'), TWIN = 23.5, twinSide = (sd) => sd === ic.flip; // the other carriageway (KINDS.trench)
    for (const sd of [-1, 1]) {
      let a = row(-ic.reach, sd);
      for (let u = -ic.reach + S; u <= ic.reach; u += S) {
        const b = row(u, sd), into = a.rt.clone().negate(), out = a.rt;
        const flat = (m, v0, v1, dy) => B.quad(m, a.P(v0, a.t + dy), a.P(v1, a.t + dy), b.P(v1, b.t + dy), b.P(v0, b.t + dy), up);
        const wall = (m, v, y0, y1, n, vb = () => v) => B.quad(m, a.P(v, y0(a)), b.P(vb(b), y0(b)), b.P(vb(b), y1(b)), a.P(v, y1(a)), n);
        const base = (q) => q.gl - 0.5;
        // low down both carriageways stand on solid walls, in the water and on the ground at either end of it
        if (a.gl > -6.5 || b.gl > -6.5) wall('conc', a.half, base, () => -1.5, out, (q) => q.half);
        if (twinSide(sd) && Math.max(Math.abs(a.u), Math.abs(b.u)) <= ic.reach - CUT_SLOPE) for (const [v, n] of [[TWIN - twin.half + 0.25, into], [TWIN + twin.half - 0.25, out]]) wall('conc', v, base, () => -1.5, n);
        if (wet(a) && wet(b)) { u0 = Math.min(u0, a.u); u1 = Math.max(u1, b.u); }
        if (a.t > a.gl + 0.02 || b.t > b.gl + 0.02) {
          wall('conc', CUT, base, (q) => q.t + 0.5, into);
          B.quad('conc', a.P(CUT, a.t + 0.5), a.P(CUT + 0.6, a.t + 0.5), b.P(CUT + 0.6, b.t + 0.5), b.P(CUT, b.t + 0.5), up);
          wall('conc', CUT + 0.6, (q) => q.t, (q) => q.t + 0.5, out);
          if (a.t - a.gl > 4) {
            B.add('conc', a.P(CUT - 0.1, (a.t + base(a)) / 2 + 0.2), 0.5, a.t - base(a) + 0.4, 0.7, a.yaw); // a pilaster every S m
            for (const y of [0.9, 1.4]) B.beam('back', a.P(CUT + 0.3, a.t + y), b.P(CUT + 0.3, b.t + y), 0.09); // the handrail
            B.add('back', a.P(CUT + 0.3, a.t + 0.95), 0.1, 0.95, 0.1, a.yaw);
          }
          flat('conc', CUT + 0.6, CUT + 5, 0.04); // pavement
          flat('dark', CUT + 5, CUT + 14, 0.02); // the service drive
          for (let v = CUT + 14; v < CUT_WIDE; v += 18) flat('street', v, Math.min(CUT_WIDE, v + 18), 0.03); // rough ground
          // and away from the road the bank slopes back down to the ground
          B.quad('street', a.P(CUT_WIDE, a.t + 0.03), a.P(CUT_WIDE + 28, a.gl - 0.1), b.P(CUT_WIDE + 28, b.gl - 0.1), b.P(CUT_WIDE, b.t + 0.03), up);
        }
        a = b;
      }
    }
    // the water: one level sheet from wall to wall, under both carriageways, foaming a little along the walls; at
    // each end it slopes down under the ground, so it stops at a shore between the walls
    if (u1 <= u0) return;
    u0 -= CUT_SHORE; u1 += CUT_SHORE;
    const cols = Math.round(2 * CUT / CUT_WAVE), rows = Math.round((u1 - u0) / CUT_WAVE), pos = [], nor = [], sh = [], idx = [];
    for (let i = 0; i <= rows; i++) {
      const u = u0 + (u1 - u0) * i / rows;
      frameAt(L, ic.s + u, F);
      for (let k = 0; k <= cols; k++) {
        const v = CUT * (2 * k / cols - 1);
        const e = THREE.MathUtils.clamp(1 - (Math.min(u - u0, u1 - u) + 4 * Math.sin(v * 0.16)) / CUT_SHORE, 0, 1);
        pos.push(F.pos.x + F.right.x * v, ic.water - (ic.water - GROUND_Y + 0.6) * e * e, F.pos.z + F.right.z * v); nor.push(0, 1, 0); sh.push(e > 0 ? 1 - e * 0.4 : k === 0 || k === cols ? 0.6 : 0);
        if (i && k) { const q = i * (cols + 1) + k, o = q - cols - 1; idx.push(o - 1, q - 1, o, o, q - 1, q); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('aShore', new THREE.Float32BufferAttribute(sh, 1));
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, world.mats.water);
    m.userData.ownGeo = true;
    m.receiveShadow = true;
    g.add(m);
  };

  const props = () => {
    const F = {};
    const steel = [], lampHeads = [];
    const box = (arr, x, y, z, sx, sy, sz, yaw = 0, rx = 0, rz = 0) => arr.push([x, y, z, sx, sy, sz, yaw, rx, rz]);
    const panels = [];
    const nearCross = (u, pad) => L.crossings.some((c) => c.over && Math.abs(c.s - ic.s - u) < pad + c.lanes * LANE_W / 2);
    const gantry = (u, broken, a, b) => {
      if (nearCross(u, 6)) return;
      frameAt(L, ic.s + u, F);
      const half = F.half + 1.2, yaw = F.heading, top = F.pos.y + 7.2;
      const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = F.right.x, rz = F.right.z;
      for (const sd of [-1, 1]) for (const k of [0, 1.2]) box(steel, F.pos.x + rx * sd * half + fx * k, F.pos.y + 3.6, F.pos.z + rz * sd * half + fz * k, 0.35, 7.2, 0.35, yaw);
      for (const dy of [0, 1.1]) box(steel, F.pos.x, top + dy, F.pos.z, half * 2 + 0.6, 0.22, 0.22, yaw);
      for (let x = -half; x < half; x += 1.4) box(steel, F.pos.x + rx * (x + 0.7), top + 0.55, F.pos.z + rz * (x + 0.7), 0.12, 1.5, 0.12, yaw, 0, 0.7);
      panels.push([M.signs[a], 6.2, 3.1, F.pos.x + rx * -half * 0.45 - fx * 0.3, top - 1.2, F.pos.z + rz * -half * 0.45 - fz * 0.3, yaw + Math.PI, 0, 0]);
      if (broken) panels.push([M.signs[b], 5.2, 2.6, F.pos.x + rx * half * 0.5 - fx * 0.4, top - 2.3, F.pos.z + rz * half * 0.5 - fz * 0.4, yaw + Math.PI, 0.25, -0.7]);
      else panels.push([M.signs[b], 5.2, 2.6, F.pos.x + rx * half * 0.5 - fx * 0.3, top - 1.0, F.pos.z + rz * half * 0.5 - fz * 0.3, yaw + Math.PI, 0, 0]);
    };
    const n = R() < 0.6 ? 2 : 1;
    for (let k = 0; k < n; k++) gantry(k ? rand(40, 110) : -rand(70, 150), R() < 0.5, Math.floor(rand(0, 4)), Math.floor(rand(0, 4)));
    // street lights on both barriers: cobra head, twin arm, bent over, or snapped and lying on the shoulder
    for (const side of [-1, 1]) {
      for (let u = -ic.reach + rand(0, 30); u < ic.reach; u += rand(...LIGHT_EVERY)) {
        frameAt(L, ic.s + u, F);
        if (world.L.gaps.some((q) => ic.s + u > q.s0 - 4 && ic.s + u < q.s1 + 4)) continue;
        if (nearCross(u, 9)) continue;
        const bx = F.pos.x + F.right.x * side * (F.half + 1.0), bz = F.pos.z + F.right.z * side * (F.half + 1.0), y0 = F.pos.y;
        const fx = Math.sin(F.heading), fz = Math.cos(F.heading), yaw = F.heading;
        const kind = R() < 0.12 ? 'snapped' : R() < 0.2 ? 'bent' : R() < 0.35 ? 'twin' : 'arm';
        if (kind === 'snapped') {
          box(steel, bx, y0 + 1.1, bz, 0.32, 2.2, 0.32, yaw);
          box(steel, bx - F.right.x * side * 0.3 + fx * (LIGHT_H / 2 - 1), y0 + 0.3, bz - F.right.z * side * 0.3 + fz * (LIGHT_H / 2 - 1), 0.3, 0.3, LIGHT_H - 2, yaw);
          continue;
        }
        const lean = kind === 'bent' ? -side * rand(0.3, 0.5) : 0;
        // the pole, tipped over toward the road when bent
        const tx = -Math.sin(lean) * LIGHT_H, ty = Math.cos(lean) * LIGHT_H;
        box(steel, bx + F.right.x * tx / 2, y0 + ty / 2, bz + F.right.z * tx / 2, 0.32, LIGHT_H, 0.32, yaw, 0, lean);
        const tipx = bx + F.right.x * tx, tipz = bz + F.right.z * tx, tipy = y0 + ty;
        for (const a of kind === 'twin' ? [-1, 1] : [-side]) {
          box(steel, tipx + F.right.x * a * 1.1, tipy, tipz + F.right.z * a * 1.1, 2.4, 0.12, 0.12, yaw);
          box(lampHeads, tipx + F.right.x * a * 2.2, tipy - 0.1, tipz + F.right.z * a * 2.2, 0.9, 0.22, 0.4, yaw);
        }
      }
    }
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), Mx = new THREE.Matrix4(), E = new THREE.Euler();
    const box3 = world.boxGeo || (world.boxGeo = new THREE.BoxGeometry(1, 1, 1));
    for (const [list, mat] of [[steel, M.steel], [lampHeads, M.lamp]]) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(box3, mat, list.length);
      list.forEach(([x, y, z, sx, sy, sz, yaw, rx, rz], i) => {
        E.set(rx, yaw, rz, 'YXZ');
        im.setMatrixAt(i, Mx.compose(T.set(x, y, z), Q.setFromEuler(E), S.set(sx, sy, sz)));
      });
      im.castShadow = true;
      g.add(im);
    }
    const panel = (mat, w, h, x, y, z, yaw, tilt, roll) => {
      const m = new THREE.Mesh(box3, [M.rust, M.rust, M.rust, M.rust, mat, M.rust]);
      m.scale.set(w, h, 0.12);
      m.position.set(x, y, z);
      m.rotation.set(tilt, yaw, roll, 'YXZ');
      m.castShadow = true;
      g.add(m);
    };
    for (const p of panels) panel(...p);
    // the faded clearance sign on the nearest girder that crosses over the route
    const over = decks.find((d) => !d.ground && !d.along && d.girders);
    if (over) {
      let best = null;
      over.pts.forEach((p, i) => {
        const u = (p.u ?? 0);
        frameAt(L, ic.s + u, F);
        const d = Math.hypot(p.x - F.pos.x, p.z - F.pos.z);
        if (d < 3 && p.y - F.pos.y > 6 && (!best || d < best.d)) best = { p, d, i, yaw: F.heading };
      });
      if (best) {
        // on the face the courier rides up to, out past the deck's edge (however wide it is) and turned to
        // lie flat on it, so it never ends up inside the deck
        const { p, i } = best, q = over.pts[Math.min(over.pts.length - 1, i + 1)], o = over.pts[Math.max(0, i - 1)];
        let dx = q.x - o.x, dz = q.z - o.z;
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl; dz /= dl;
        let nx = -dz, nz = dx; // the deck's side normal
        const fx = Math.sin(best.yaw), fz = Math.cos(best.yaw), k = fx * nx + fz * nz;
        if (k > 0) { nx = -nx; nz = -nz; } // the side facing the oncoming courier
        if (Math.abs(k) > 0.3) {
          const out = over.half + 0.3;
          panel(M.clearance, 4.2, 1.05, p.x + nx * out, p.y - 0.9, p.z + nz * out, Math.atan2(nx, nz), 0, 0);
        }
      }
    }
  };

  // stalled traffic on every road of it, lane by lane, nose to tail with gaps (none of it is ridden)
  const traffic = () => {
    const T = mulberry32((ic.seed * 13 + 5) >>> 0), list = [];
    const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion();
    for (const d of decks) {
      if (d.name.startsWith('foot')) continue; // the footbridge
      for (let lane = 0; lane < d.lanes; lane++) {
        const off = -d.lanes * LANE_W / 2 + LANE_W * (lane + 0.5), back = lane < d.lanes / 2 ? 0 : Math.PI;
        let next = T.range(3, 20);
        // (the deck's points are further apart than the cars, so each stands between two of them)
        for (let i = 1, run = 0; i < d.pts.length; i++) {
          const a = d.pts[i - 1], b = d.pts[i], len = Math.hypot(b.x - a.x, b.z - a.z);
          run += len;
          while (next <= run) {
          const k = 1 - (run - next) / (len || 1);
          next += T.range(...TRAFFIC_GAP);
          if (T() > TRAFFIC_FILL) { next += T.range(8, 28); continue; }
          const fx = b.x - a.x, fz = b.z - a.z, fl = Math.hypot(fx, fz) || 1, rx = -fz / fl, rz = fx / fl;
          const yaw = Math.atan2(fx, fz) + back + T.range(-0.2, 0.2), pitch = -Math.atan2(b.y - a.y, fl) * (back ? -1 : 1);
          Q.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
          const sag = d.ruin ? d.ruin.at(d.ruin.cum[i - 1] + (d.ruin.cum[i] - d.ruin.cum[i - 1]) * k, off) : 0;
          if (sag === null) continue; // a hole there
          const v = pickVehicle(T() < 0.12 ? 'truck' : T() < 0.6 ? 'car_sedan' : 'car_suv', T);
          list.push([v.type, v.paint, M4.clone().compose(new THREE.Vector3(a.x + (b.x - a.x) * k + rx * off, a.y + (b.y - a.y) * k + sag, a.z + (b.z - a.z) * k + rz * off), Q, new THREE.Vector3(1, 1, 1))]);
          }
        }
      }
    }
    // over the most, thinned evenly, so no deck is left empty
    const m = trafficBatch(list.length > TRAFFIC_MAX ? list.filter((_, i) => Math.floor((i + 1) * TRAFFIC_MAX / list.length) > Math.floor(i * TRAFFIC_MAX / list.length)) : list); // simple shells wearing the real cars' pictures (carshells.js)
    if (m) g.add(m);
  };

  return [
    ...decks.filter((d) => d.ground).map((d) => deckGroup([d])),
    deckGroup(decks.filter((d) => d.along)),
    // the flyovers and ramps, three to a piece so no frame builds too many
    ...(() => { const up = decks.filter((d) => !d.ground && !d.along), out = []; for (let i = 0; i < up.length; i += 3) out.push(deckGroup(up.slice(i, i + 3))); return out; })(),
    piers,
    ...(ic.kind !== 'classic' ? [kit] : []),
    props,
    traffic,
  ];
}
