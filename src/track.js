import * as THREE from 'three';
import { mulberry32 } from './rng.js';

export const LANE_W = 3.6;
export const SHOULDER = 0.7;
export const DECK_Y = 0;
export const GROUND_Y = -14;
export const BARRIER_H = 0.95;

export const SEC = { ROAD: 0, TUNNEL: 1, NARROW: 2, RAMP_UP: 3, RAMP_DOWN: 4 };

export function difficulty(level) {
  const k = level - 1;
  return {
    turns: Math.min(3 + level, 12),
    vmax: Math.min(30 + k * 2.6, 48),
    spacing: Math.max(15, 50 - k * 4.5),
    droneEvery: Math.max(6, 19 - k * 2),
    specials: Math.min(1 + Math.floor(level / 2), 4),
    thiefShare: Math.min(0.35 + k * 0.05, 0.6),
  };
}

/**
 * A level is a dense list of samples (1 m apart) along the freeway centerline plus hazard specs.
 * Heading h: forward = (sin h, 0, cos h); right = (-cos h, 0, sin h).
 */
export function generateLevel(level, seed) {
  const rng = mulberry32(seed);
  const D = difficulty(level);

  // ---- 1) segment plan ----
  const segs = [];
  const push = (type, len, angle, lanes, extra = {}) => segs.push({ type, len: Math.round(len), angle, lanes, ...extra });

  let heading = 0;
  push(SEC.RAMP_UP, 140, 0, 1);
  push(SEC.ROAD, 90, 0, 3);

  // which straights get a special section
  const specialSlots = new Set();
  while (specialSlots.size < Math.min(D.specials, D.turns - 1)) specialSlots.add(rng.int(1, D.turns - 1));

  for (let i = 0; i < D.turns; i++) {
    const lanes = rng.weighted({ 2: 3, 3: 4, 4: 3, 5: 2, 6: 1.5 }) | 0;
    push(SEC.ROAD, rng.range(70, 150), 0, lanes);
    if (specialSlots.has(i)) {
      const tunnel = rng.chance(0.55);
      const sl = tunnel ? rng.int(2, 3) : 1;
      push(SEC.ROAD, 50, 0, sl, { approach: true });
      push(tunnel ? SEC.TUNNEL : SEC.NARROW, tunnel ? rng.range(140, 230) : rng.range(100, 160), 0, sl);
      push(SEC.ROAD, 40, 0, sl);
    }
    // turn: keep overall heading roughly forward so the freeway never loops into itself
    let ang = THREE.MathUtils.degToRad(rng.range(22, 62));
    let dir = rng.chance(0.5) ? 1 : -1;
    if (Math.abs(heading + dir * ang) > 1.25) dir = -dir;
    heading += dir * ang;
    const radius = rng.range(95, 210);
    push(SEC.ROAD, ang * radius, dir * ang, segs[segs.length - 1].lanes, { turn: i + 1, dir });
  }
  push(SEC.ROAD, 140, 0, 2);
  push(SEC.ROAD, 60, 0, 1, { approach: true });
  // off-ramp: bear right and drop to street level
  push(SEC.RAMP_DOWN, 190, -0.5, 1, { dir: -1 });
  push(SEC.RAMP_DOWN, 40, 0, 1, { tail: true });

  // ---- 2) sample the centerline ----
  const total = segs.reduce((a, s) => a + s.len, 0);
  const n = total + 1;
  const px = new Float32Array(n), pz = new Float32Array(n), py = new Float32Array(n);
  const hd = new Float32Array(n), lanes = new Float32Array(n), type = new Uint8Array(n), turnIdx = new Uint8Array(n);
  const segIdx = new Uint16Array(n);
  let x = 0, z = 0, h = 0, s = 0, prevLanes = 1, turnsDone = 0;
  const sections = [];
  const turns = [];
  segs.forEach((sg, si) => {
    sg.s0 = s;
    sg.s1 = s + sg.len;
    if (sg.type !== SEC.ROAD) sections.push({ type: sg.type, s0: sg.s0, s1: sg.s1 });
    if (sg.turn) turns.push({ s0: sg.s0, s1: sg.s1, dir: sg.dir, index: sg.turn });
    const taper = Math.min(40, sg.len * 0.6);
    for (let i = 0; i < sg.len; i++, s++) {
      const t = i / sg.len;
      const k = sg.angle ? (sg.angle / sg.len) * (Math.PI / 2) * Math.sin(Math.PI * (t + 0.5 / sg.len)) : 0;
      px[s] = x; pz[s] = z; hd[s] = h; type[s] = sg.type; segIdx[s] = si; turnIdx[s] = turnsDone;
      const lt = Math.min(1, i / taper);
      lanes[s] = prevLanes + (sg.lanes - prevLanes) * (lt * lt * (3 - 2 * lt));
      h += k;
      x += Math.sin(h);
      z += Math.cos(h);
    }
    if (sg.turn) turnsDone = sg.turn;
    prevLanes = sg.lanes;
  });
  px[s] = x; pz[s] = z; hd[s] = h; lanes[s] = prevLanes; type[s] = SEC.RAMP_DOWN; turnIdx[s] = turnsDone; segIdx[s] = segs.length - 1;

  // elevation: on-ramp climbs, off-ramp descends
  for (let i = 0; i < n; i++) {
    const sg = segs[segIdx[i]];
    let y = DECK_Y;
    if (sg.type === SEC.RAMP_UP) {
      const t = (i - sg.s0) / sg.len;
      y = GROUND_Y + (DECK_Y - GROUND_Y) * smooth(t);
    } else if (sg.type === SEC.RAMP_DOWN) {
      y = sg.tail ? GROUND_Y : DECK_Y + (GROUND_Y - DECK_Y) * smooth((i - sg.s0) / sg.len);
    }
    py[i] = y;
  }

  const exitS = segs[segs.length - 1].s0 + 12;
  const rampDownS = segs[segs.length - 2].s0;

  // ---- 3) hazards ----
  const hazards = [];
  const nearSection = (ss, pad) => sections.some((sc) => (sc.type === SEC.TUNNEL || sc.type === SEC.NARROW) && ss > sc.s0 - pad && ss < sc.s0 + pad);
  const stableLanes = (ss) => {
    const a = lanes[Math.max(0, ss - 14)], b = lanes[Math.min(n - 1, ss + 14)];
    return Math.abs(a - b) < 0.01 && Math.abs(a - Math.round(a)) < 0.01 ? Math.round(a) : 0;
  };
  const laneX = (ln, i) => -ln * LANE_W / 2 + (i + 0.5) * LANE_W;

  let hs = 230;
  while (hs < rampDownS - 70) {
    hs = Math.round(hs); // typed-array lookups need integer indices
    const L = stableLanes(hs);
    const sec = type[hs];
    if (!L || nearSection(hs, 28)) { hs += 8; continue; }
    if (sec === SEC.NARROW) {
      hazards.push({ type: 'hole', s: hs, x: rng.chance(0.5) ? -1.1 : 1.1, hl: 1.3, hw: 1.0, rot: rng.range(-0.4, 0.4) });
      hs += Math.round(D.spacing * rng.range(0.9, 1.4));
      continue;
    }
    let kind = rng.weighted({ hole: 26, car: 26, truck: L >= 2 ? 9 : 0, row: L >= 2 ? 15 : 0, ramp: 14, pair: L >= 3 ? 10 : 0 });
    if (sec === SEC.TUNNEL && (kind === 'row' || kind === 'ramp')) kind = 'car';
    const lane = rng.int(0, L - 1);
    const lx = laneX(L, lane);
    if (kind === 'hole') {
      hazards.push({ type: 'hole', s: hs, x: lx + rng.range(-0.6, 0.6), hl: 1.4, hw: 1.3, rot: rng.range(0, Math.PI) });
    } else if (kind === 'car' || kind === 'pair') {
      const lanesUsed = kind === 'pair' ? pickDistinct(rng, L, 2) : [lane];
      for (const li of lanesUsed) {
        const yaw = rng.range(-0.45, 0.45);
        hazards.push({ type: 'car', model: rng.chance(0.5) ? 'car_sedan' : 'car_suv', s: hs + rng.range(-2, 2), x: laneX(L, li) + rng.range(-0.4, 0.4), hl: 2.3, hw: 0.95 + Math.abs(Math.sin(yaw)) * 1.3, rot: yaw });
      }
    } else if (kind === 'truck') {
      const yaw = rng.range(-0.2, 0.2);
      hazards.push({ type: 'car', model: 'truck', s: hs, x: lx, hl: 3.8, hw: 1.3 + Math.abs(Math.sin(yaw)) * 2.5, rot: yaw });
    } else if (kind === 'row') {
      const count = rng.int(4, 6 + level);
      for (let c = 0; c < count; c++) {
        const yaw = rng.range(-0.12, 0.12);
        hazards.push({ type: 'car', model: rng.chance(0.6) ? 'car_sedan' : 'car_suv', s: hs + c * 6.4, x: lx + rng.range(-0.2, 0.2), hl: 2.3, hw: 1.0 + Math.abs(Math.sin(yaw)) * 1.3, rot: yaw, row: true });
      }
      hs += count * 6.4;
    } else if (kind === 'ramp') {
      hazards.push({ type: 'ramp', model: rng.chance(0.5) ? 'car_sedan' : 'car_suv', s: hs, x: lx, hl: 2.3, hw: 1.05, rot: 0 });
    }
    hs += Math.round(D.spacing * rng.range(0.75, 1.35));
  }
  hazards.sort((a, b) => a.s - b.s);

  // scenery seed per chunk is derived from the level seed
  const avgSpeed = D.vmax * 0.66;
  const timeLimit = Math.ceil(exitS / avgSpeed + 14);
  const rivalTime = timeLimit * 0.8;

  return {
    level, seed, D, n, total, px, pz, py, hd, lanes, type, turnIdx, segs, sections, turns, hazards,
    exitS, rampDownS, timeLimit, rivalSpeed: exitS / rivalTime, turnCount: D.turns,
  };
}

function smooth(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

function pickDistinct(rng, L, k) {
  const a = [...Array(L).keys()];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, k);
}

/** Interpolated frame at distance s. Writes into out {pos, fwd, right, heading, lanes, half, y, type}. */
export function frameAt(L, s, out = {}) {
  const sc = Math.min(Math.max(s, 0), L.n - 1.001);
  const i = Math.floor(sc), f = sc - i;
  const j = Math.min(i + 1, L.n - 1);
  const h = L.hd[i] + (L.hd[j] - L.hd[i]) * f;
  out.heading = h;
  out.pos = out.pos || new THREE.Vector3();
  out.pos.set(L.px[i] + (L.px[j] - L.px[i]) * f, L.py[i] + (L.py[j] - L.py[i]) * f, L.pz[i] + (L.pz[j] - L.pz[i]) * f);
  out.fwd = out.fwd || new THREE.Vector3();
  out.fwd.set(Math.sin(h), 0, Math.cos(h));
  out.right = out.right || new THREE.Vector3();
  out.right.set(-Math.cos(h), 0, Math.sin(h));
  out.lanes = L.lanes[i] + (L.lanes[j] - L.lanes[i]) * f;
  out.half = out.lanes * LANE_W / 2;
  out.type = L.type[i];
  out.slope = L.py[j] - L.py[i];
  return out;
}

export function sectionAt(L, s) {
  for (const sc of L.sections) if (s >= sc.s0 && s < sc.s1) return sc;
  return null;
}
