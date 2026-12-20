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
import { frameAt, districtAt, LANE_W, BARRIER_H, GROUND_Y, SHOULDER, BARRIER_W } from './track.js';
import { toonMaterial, enableCutout } from './materials.js';
import { megaCanvas } from './megafont.js';
import { vehicleBatch, pickVehicle } from './vehicles.js';
import { mulberry32 } from './rng.js';

export const IX_REACH = 330; // m along the route either side of its middle
const IX_CLEAR = 5.0; // m, least height between two decks that cross (6.5 at first; tightened so the stack feels compact)
const ROUTE_CLEAR = 6.5; // m, least height of a deck over the route itself, so the rider and camera pass under
const MERGE_DH = 2.5; // m: decks this close in height where they meet are joining, not crossing
const STEP = 3; // m between deck samples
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
const RUN_PAIR = 0.35;
const TRAFFIC_FILL = 0.4, TRAFFIC_MAX = 60; // share of the interchange's lanes filled with stalled cars, and the most in all
const WOBBLE_X = 9, WOBBLE_H = 1.8; // m: the flyovers bend and dip this much off their straight lines
const ALONG_STEP = 70, ALONG_Z = 3, ALONG_H = 2.2; // m: the side carriageways drift and swell this much every ALONG_STEP // chance one comes as a stacked pair, a second deck a tier up beside it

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
const ALONG = new Set(['i96n', 'i96nn', 'i96s']); // run with the route: no skew, no stretch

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
  const w = () => rand(-WOBBLE_X, WOBBLE_X), wh = () => rand(-WOBBLE_H, WOBBLE_H);
  let i = 0;
  for (const dir of [-1, 1]) {
    for (let u = RUN_KEEP + rand(0, 25); u < IX_REACH - 30; u += rand(...RUN_GAP)) {
      const tiers = R() < RUN_PAIR ? [0, 2] : [(R() * 3) | 0];
      const kMax = Math.max(0, Math.min(RUN_SKEW, (IX_REACH - u - 40) / RUN_OUT[1])); // stay inside the interchange's reach
      const k = rand(-kMax, kMax), bend = rand(-25, 25), oL = rand(...RUN_OUT), oR = rand(...RUN_OUT);
      for (const [j, t] of tiers.entries()) {
        const h = rand(...RUN_H[t]), x = dir * u + j * rand(8, 14) * dir;
        out.push(['run' + i++, pickLanes(R), true, true, [
          [x - k * oL + bend, -oL, G], [x - k * oL * 0.6 + bend * 0.6 + w(), -oL * 0.6, h * 0.45 + wh()], [x - k * 50 + bend * 0.2 + w(), -50, h + wh()],
          [x + w(), 0, h + wh()], [x + k * 50 - bend * 0.2 + w(), 50, h + wh()], [x + k * oR * 0.6 - bend * 0.6 + w(), oR * 0.6, h * 0.45 + wh()], [x + k * oR - bend, oR, G]]]);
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
  const XR = mulberry32((ic.seed ^ 0x2545f491) >>> 0);
  const xLanes = { x1: X_LANES[(XR() * X_LANES.length) | 0], x2: X_LANES[(XR() * X_LANES.length) | 0] };
  const decks = [];
  for (const [name, lanes0, girders, piers, cp0] of [...PLAN, ...runFlyovers(ic)]) {
    if (['ne', 'nw', 'sw', 'se'].includes(name) && !ic.corners.includes(name)) continue;
    if ((name === 'svcW' || name === 'svcE') && !ic.svc) continue;
    if (name === 'i96nn' && !ic.nn) continue;
    if (name === 'i96s' && !ic.south) continue;
    const lanes = name.startsWith('m39') ? ic.m39 : name === 'x1' || name === 'x2' ? xLanes[name] : lanes0;
    const along = ALONG.has(name);
    // the side carriageways drift and swell a little along their run instead of lying dead straight
    let cpIn = cp0;
    if (along) {
      cpIn = [];
      const [a0, a1] = [cp0[0], cp0[cp0.length - 1]];
      for (let x = a0[0]; x < a1[0]; x += ALONG_STEP) {
        const t = (x - a0[0]) / (a1[0] - a0[0]), z = a0[1] + (a1[1] - a0[1]) * t, edge = x === a0[0];
        cpIn.push([x, z + (edge ? 0 : (XR() * 2 - 1) * ALONG_Z), edge ? 0 : (XR() * 2 - 1) * ALONG_H]);
      }
      cpIn.push(a1);
    }
    const cp = cpIn.map(([x, z, h]) => {
      let hh = h;
      if (name === 'x1' && h === 9) hh = ic.hx[0];
      if (name === 'x2' && h === 16) hh = ic.hx[1];
      const xx = along ? x : x * (name.length === 2 ? ic.stretch : 1) + ic.skew * z;
      return [xx, z * ic.flip, hh];
    });
    const ground = cp.every((p) => p[2] === G);
    // the ground, as a height over the route where each point stands (interpolating a marker would overshoot)
    const ref = cp.map(([x, z, h]) => [x, z, h === G ? GROUND_Y + GROUND_LIFT - routeY(x) : h]);
    const pts = catmull(ref).map(([u, v, h], i, all) => {
      frameAt(L, ic.s + u, F);
      const x = F.pos.x + F.right.x * v, z = F.pos.z + F.right.z * v;
      const fixed = ground || (i === 0 && cp[0][2] === G) || (i === all.length - 1 && cp[cp.length - 1][2] === G);
      return { x, z, u, y: ground ? GROUND_Y + GROUND_LIFT : Math.max(GROUND_Y + GROUND_LIFT, F.pos.y + h), fixed };
    });
    decks.push({ name, lanes, girders, piers, ground, along, pts, half: (lanes * LANE_W) / 2 + 1.3 });
  }
  // the route itself, for the clash check (fixed)
  const route = { name: 'route', fixed: true, pts: [], half: 0 };
  for (let u = -IX_REACH - 30; u <= IX_REACH + 30; u += STEP) {
    frameAt(L, ic.s + u, F);
    route.pts.push({ x: F.pos.x, z: F.pos.z, y: F.pos.y, fixed: true, half: F.half + 1.4 });
  }
  route.half = Math.max(...route.pts.map((p) => p.half));
  // lift (or drop) each deck clear of the ones laid before it, then smooth, a few rounds
  const placed = [route];
  for (const d of decks) {
    if (!d.ground && !d.along) {
      // never above the highest flyover's height plus a deck
      const top = Math.max(...d.pts.map((p) => p.y)) + IX_CLEAR;
      for (let round = 0; round < 5; round++) {
        let moved = false;
        for (let pi = 0; pi < d.pts.length; pi++) {
          const p = d.pts[pi];
          if (p.fixed) continue;
          for (const o of placed) for (const q of o.pts) {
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
  // a coarse grid of the footprint, so the city, plants and the route's pillars keep off it quickly
  const grid = new Map(), CELL = 12;
  decks.forEach((d, di) => {
    for (const p of d.pts) {
      const k = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL);
      const list = grid.get(k) || (grid.set(k, []), grid.get(k));
      list.push(p.x, p.z, d.half, p.y, di);
    }
  });
  ic.grid = { cells: grid, CELL };
  ic.decks = decks;
  return decks;
}

/** Would a column of radius r at (x, z) come down through the route's own deck? */
function underRoute(L, s, x, z, r) {
  for (let i = Math.max(0, Math.floor(s - IX_REACH - 60)); i <= Math.min(L.n - 1, s + IX_REACH + 60); i += 2) {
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

/** The interchange's own materials and sign faces, made at boot so the warm-up compiles them. */
export function interchangeMaterials() {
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
    blue: enableCutout(toonMaterial({ color: 0x6f93b8, side: THREE.DoubleSide })), // the painted steel girders
    conc: toonMaterial({ color: 0xb9b2a3 }),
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
    const byMat = new Map();
    for (const d of list) {
      const rows = [];
      let len = 0;
      d.pts.forEach((p, i) => {
        const a = d.pts[Math.max(0, i - 1)], b = d.pts[Math.min(d.pts.length - 1, i + 1)];
        const fx = b.x - a.x, fz = b.z - a.z, fl = Math.hypot(fx, fz) || 1;
        if (i) len += Math.hypot(p.x - d.pts[i - 1].x, p.y - d.pts[i - 1].y, p.z - d.pts[i - 1].z);
        rows.push({ pos: new THREE.Vector3(p.x, p.y, p.z), right: new THREE.Vector3(-fz / fl, 0, fx / fl), half: (d.lanes * LANE_W) / 2, lanes: d.lanes, s: len + 700, H: BARRIER_H });
      });
      const mg = world.deckMeshes(rows, { road: world.crossRoad, barrier: X.barrier, side: d.girders ? M.blue : X.side, under: X.under });
      for (const m of mg.children) {
        (byMat.get(m.material) || (byMat.set(m.material, []), byMat.get(m.material))).push(m.geometry);
      }
    }
    // one mesh per material for the lot
    for (const [mat, geos] of byMat) {
      const geo = mergeGeometries(geos, false);
      geos.forEach((q) => q.dispose());
      const m = new THREE.Mesh(geo, mat);
      m.userData.ownGeo = true;
      m.castShadow = mat !== world.crossRoad;
      m.receiveShadow = true;
      g.add(m);
    }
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
        const blocked = spots.some(([sx, sz]) => onInterchange(ic, sx, sz, COL_R + 0.5, top, di) || underRoute(L, ic.s, sx, sz, COL_R + 0.5));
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
    if (districtAt(L, ic.s).wet) for (const [x, z] of cols) world.addFoam(g, x, z, COL_R + 0.6);
  };

  // gantries over the route, street lights along it, a clearance sign on a fascia
  const props = () => {
    const F = {};
    const steel = [], lampHeads = [];
    const box = (arr, x, y, z, sx, sy, sz, yaw = 0, rx = 0, rz = 0) => arr.push([x, y, z, sx, sy, sz, yaw, rx, rz]);
    const panels = [];
    const gantry = (u, broken, a, b) => {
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
      for (let u = -IX_REACH + rand(0, 30); u < IX_REACH; u += rand(...LIGHT_EVERY)) {
        frameAt(L, ic.s + u, F);
        if (world.L.gaps.some((q) => ic.s + u > q.s0 - 4 && ic.s + u < q.s1 + 4)) continue;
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
      for (const p of over.pts) {
        const u = (p.u ?? 0);
        frameAt(L, ic.s + u, F);
        const d = Math.hypot(p.x - F.pos.x, p.z - F.pos.z);
        if (d < 3 && p.y - F.pos.y > 6 && (!best || d < best.d)) best = { p, d, yaw: F.heading };
      }
      if (best) panel(M.clearance, 4.2, 1.05, best.p.x - Math.sin(best.yaw) * 3.2, best.p.y - 1.6, best.p.z - Math.cos(best.yaw) * 3.2, best.yaw + Math.PI, 0, 0);
    }
  };

  // stalled traffic on every road of it, lane by lane, nose to tail with gaps (none of it is ridden)
  const traffic = () => {
    const T = mulberry32((ic.seed * 13 + 5) >>> 0), list = [];
    const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion();
    for (const d of decks) {
      for (let lane = 0; lane < d.lanes; lane++) {
        const off = -d.lanes * LANE_W / 2 + LANE_W * (lane + 0.5), back = lane < d.lanes / 2 ? 0 : Math.PI;
        let next = T.range(3, 20);
        for (let i = 1, acc = 0; i < d.pts.length && list.length < TRAFFIC_MAX; i++) {
          const a = d.pts[i - 1], b = d.pts[i];
          acc += Math.hypot(b.x - a.x, b.z - a.z);
          if (acc < next) continue;
          acc = 0;
          next = T.range(7, 12);
          if (T() > TRAFFIC_FILL) { next += T.range(10, 40); continue; }
          const fx = b.x - a.x, fz = b.z - a.z, fl = Math.hypot(fx, fz) || 1, rx = -fz / fl, rz = fx / fl;
          const yaw = Math.atan2(fx, fz) + back + T.range(-0.2, 0.2), pitch = -Math.atan2(b.y - a.y, fl) * (back ? -1 : 1);
          Q.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
          const v = pickVehicle(T() < 0.12 ? 'truck' : T() < 0.6 ? 'car_sedan' : 'car_suv', T);
          list.push([v.type, v.paint, M4.clone().compose(new THREE.Vector3(b.x + rx * off, b.y, b.z + rz * off), Q, new THREE.Vector3(1, 1, 1))]);
        }
      }
    }
    const m = vehicleBatch(list);
    if (m) g.add(m);
  };

  return [
    ...decks.filter((d) => d.ground).map((d) => deckGroup([d])),
    deckGroup(decks.filter((d) => d.along)),
    // the flyovers and ramps, three to a piece so no frame builds too many
    ...(() => { const up = decks.filter((d) => !d.ground && !d.along), out = []; for (let i = 0; i < up.length; i += 3) out.push(deckGroup(up.slice(i, i + 3))); return out; })(),
    piers,
    props,
    traffic,
  ];
}
