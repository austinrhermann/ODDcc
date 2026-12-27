// Ruin for the roads the courier can't ride: the interchanges' decks and the lone crossings (the owner wants them
// far gone, against the route's own road). Along each deck it breaks the slab into segments that have settled a
// little out of line, punches holes, knocks out stretches of barrier with the edge bitten away, and, where nothing
// stands underneath, drops a whole length of road, folded down to the ground on its reinforcement. world.js
// (deckMeshes) builds the rows it gives back; overgrow() plants them.
import * as THREE from 'three';
import { mulberry32 } from './rng.js';
import { LANE_W, GROUND_Y, SHOULDER } from './track.js';

const HOLE_EVERY = [26, 62], HOLE_LEN = [4, 13], HOLE_HW = [0.9, 3.4]; // m
const GAP_EVERY = [16, 42], GAP_LEN = [6, 26], GAP_BITE = [0.4, 2.2]; // m: barrier gone, and how far the edge has gone with it
const CRACK_EVERY = [24, 60], CRACK_W = [0.35, 1.1]; // m: a break right across
const SAG = 0.32, TILT = 0.028; // m, rad: how far a broken segment sits out of line
const FALL_EVERY = [55, 130], FALL_LEN = [17, 30], FALL_SLOPE = 1.25, FALL_H = 5; // m, m, rise per m at most, m of height it takes
const POOL_EVERY = [8, 19], TUFT_EVERY = [4, 10], VINE_EVERY = [8, 20]; // m along each side: moss mats, weeds, hanging moss

/**
 * Break up a deck. rows: deckMeshes rows ({ pos, right, half, lanes, s, H, barL?, barR? }) in order. canFall(x, z, r, y):
 * may a length of it that wide drop here from height y. o.ground: it lies on the ground (nothing to fall from).
 * Returns { runs: [rows, ...], cum, at(d, x), falls, ends }: at() is null where there's no road at d m along and x m across.
 */
export function ruin(rows, seed, canFall, o = {}) {
  const R = mulberry32((seed ^ 0x2f6e2b1) >>> 0), rand = (a, b) => a + R() * (b - a);
  const cum = [0];
  for (let i = 1; i < rows.length; i++) cum.push(cum[i - 1] + Math.hypot(rows[i].pos.x - rows[i - 1].pos.x, rows[i].pos.z - rows[i - 1].pos.z));
  const len = cum[cum.length - 1], half = rows[0].half;
  const base = (d) => {
    let i = 1;
    while (i < rows.length - 1 && cum[i] < d) i++;
    const a = rows[i - 1], b = rows[i], f = Math.min(1, Math.max(0, (d - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1])));
    return { ...a, pos: a.pos.clone().lerp(b.pos, f), right: a.right.clone().lerp(b.right, f).normalize(), s: a.s + (b.s - a.s) * f, barL: a.barL !== false && b.barL !== false, barR: a.barR !== false && b.barR !== false };
  };
  const clear = (list, a, b, pad) => !list.some((q) => b > q.a - pad && a < q.b + pad);
  // lengths fallen in
  const falls = [];
  if (!o.ground) for (let d = rand(10, FALL_EVERY[1]); d < len - 20; d += rand(...FALL_EVERY)) {
    const L = rand(...FALL_LEN), a = d, b = d + L;
    if (b > len - 8) break;
    let ok = true, low = Infinity;
    for (let k = 0; ok && k <= 4; k++) { const q = base(a + L * k / 4); low = Math.min(low, q.pos.y - GROUND_Y); ok = low > FALL_H && canFall(q.pos.x, q.pos.z, half + 2, q.pos.y); }
    if (ok) falls.push({ a, b, mid: a + L * rand(0.38, 0.62), one: R() < 0.3 ? (R() < 0.5 ? 1 : 2) : 0 }); // (now and then only one of its halves is still hanging there)
  }
  const cracks = [];
  for (let d = rand(12, CRACK_EVERY[1]); d < len - 12; d += rand(...CRACK_EVERY)) { const w = rand(...CRACK_W); if (clear(falls, d, d + w, 5)) cracks.push({ a: d, b: d + w }); }
  const holes = [];
  const taken = [...falls, ...cracks];
  for (let d = rand(8, HOLE_EVERY[1]); d < len - 16; d += rand(...HOLE_EVERY)) {
    const L = rand(...HOLE_LEN), hw = Math.min(rand(...HOLE_HW), half * 0.62), xc = rand(-1, 1) * (half - hw - 0.3);
    if (clear(taken, d, d + L, 2)) holes.push({ a: d, b: d + L, hw, xc, k: R() * 9 });
  }
  const gaps = [];
  for (const side of [-1, 1]) for (let d = rand(0, GAP_EVERY[1]); d < len - 6; d += rand(...GAP_EVERY)) { const L = rand(...GAP_LEN); gaps.push({ a: d, b: Math.min(len, d + L), side, bite: Math.min(half * 0.4, rand(...GAP_BITE)), k: R() * 9 }); d += L; }

  // the road left standing: runs between the breaks, each settled a little its own way
  const cuts = [...falls, ...cracks].sort((p, q) => p.a - q.a), runs = [], ends = [], solid = [];
  const flat = o.ground ? 0.25 : 1;
  let from = 0;
  for (const c of [...cuts, { a: len, b: len, end: true }]) {
    if (c.a - from > 1) solid.push({ a: from, b: c.a, y0: from ? -R() * SAG * flat : 0, y1: c.end ? 0 : -R() * SAG * flat, roll: from && !c.end ? rand(-TILT, TILT) * Math.min(1, 6 / half) * flat : 0 });
    from = c.b;
  }
  const jag = (k, d) => Math.sin(d * 1.9 + k) * 0.5 + Math.sin(d * 4.3 + k * 2.1) * 0.5;
  const row = (d, S) => {
    const r = base(d), f = S ? (d - S.a) / Math.max(1e-6, S.b - S.a) : 0;
    if (S) { r.pos.y += S.y0 + (S.y1 - S.y0) * f; r.roll = S.roll; }
    for (const g of gaps) if (d > g.a && d < g.b) {
      const b = g.bite * Math.sin(Math.PI * (d - g.a) / (g.b - g.a)) ** 0.5 * (0.75 + 0.25 * jag(g.k, d));
      if (g.side < 0) { r.barL = false; r.biteL = b; } else { r.barR = false; r.biteR = b; }
    }
    return r;
  };
  for (const S of solid) {
    const at = new Set([S.a, S.b]);
    for (const g of gaps) for (const d of [g.a - 0.02, g.a + 0.02, g.a + (g.b - g.a) * 0.35, g.a + (g.b - g.a) * 0.7, g.b + 0.02]) if (d > S.a && d < S.b) at.add(d);
    // (the deck's own rows only where no break has put one near: they're a phone's triangles)
    const near = (d) => { for (const q of at) if (Math.abs(q - d) < 3.2) return true; return false; };
    for (const d of cum) if (d > S.a + 1 && d < S.b - 1 && !near(d)) at.add(d);
    const mine = holes.filter((h) => h.a > S.a && h.b < S.b);
    const ds = [...at].filter((d) => !mine.some((h) => d > h.a - 0.3 && d < h.b + 0.3)).map((d) => ({ d }));
    for (const h of mine) {
      const n = Math.max(2, Math.round((h.b - h.a) / 4));
      ds.push({ d: h.a, h, lip: 1 });
      for (let k = 0; k <= n; k++) ds.push({ d: h.a + 0.01 + (h.b - h.a - 0.02) * k / n, h, open: true, u: k / n });
      ds.push({ d: h.b, h, lip: -1 });
    }
    ds.sort((p, q) => p.d - q.d);
    const out = ds.map(({ d, h, open, u = 0, lip }) => {
      const r = row(d, S);
      if (h) {
        const e = lip ? (lip > 0 ? 0 : 1) : u, w = h.hw * (0.55 + 0.45 * Math.sin(Math.PI * e)) * (0.85 + 0.2 * jag(h.k, d)), c = h.xc + jag(h.k + 3, d) * 0.25;
        r.split = [c - w, c + w];
        if (open) r.holeRow = true;
      }
      return r;
    });
    out[0].cap = -1; out[out.length - 1].cap = 1;
    runs.push(out);
    if (S.a > 0) ends.push({ r: out[0], dir: -1 });
    if (S.b < len) ends.push({ r: out[out.length - 1], dir: 1 });
  }
  // the fallen lengths, each half still hinged on the end it broke from and folded down to the ground
  for (const f of falls) for (const [d0, d1, k] of [[f.a + 0.5, f.mid - 0.4, 1], [f.b - 0.5, f.mid + 0.4, 2]]) {
    if (f.one === k) continue;
    const dir = Math.sign(d1 - d0), top = base(d0).pos.y - 0.5, slope = Math.min(FALL_SLOPE, (top - GROUND_Y - 0.3) / Math.abs(d1 - d0));
    const piece = [];
    for (let i = 0; i <= 3; i++) { const d = d0 + (d1 - d0) * i / 3, r = row(d); r.pos.y = Math.max(GROUND_Y + 0.35, top - slope * Math.abs(d - d0)); r.roll = 0.03 * jag(f.a, 1); if (i > 1) r.barR = false; piece.push(r); }
    if (dir < 0) piece.reverse();
    piece[0].cap = -1; piece[piece.length - 1].cap = 1;
    runs.push(piece);
  }
  const at = (d, x) => {
    const S = solid.find((q) => d > q.a + 2 && d < q.b - 2);
    if (!S || holes.some((h) => d > h.a - 2.6 && d < h.b + 2.6 && Math.abs(x - h.xc) < h.hw + 1.4)) return null;
    if (gaps.some((g) => d > g.a - 2 && d < g.b + 2 && g.side * x > half - g.bite - 0.9)) return null;
    return S.y0 + (S.y1 - S.y0) * (d - S.a) / (S.b - S.a) + x * S.roll;
  };
  return { runs, cum, len, half, at, base, solid, ends, falls: falls.map((f) => ({ r: base(f.mid), len: f.b - f.a })) };
}

/** Rebar out of the broken ends, and the rubble under a fallen length, as boxes (roadside.js Boxes). */
export function debris(B, q, seed) {
  const R = mulberry32((seed ^ 0x71c9) >>> 0), rand = (a, b) => a + R() * (b - a), p = new THREE.Vector3(), e = new THREE.Vector3();
  for (const { r, dir } of q.ends) {
    const f = new THREE.Vector3(r.right.z, 0, -r.right.x).multiplyScalar(dir), n = Math.min(4, Math.round(r.half * 0.8));
    for (let i = 0; i < n; i++) {
      p.copy(r.pos).addScaledVector(r.right, rand(-1, 1) * r.half); p.y += -0.4 + rand(-0.5, 0.2);
      e.copy(p).addScaledVector(f, rand(0.5, 2)); e.y -= rand(-0.2, 0.9);
      B.beam('rust', p, e, 0.07);
    }
  }
  for (const { r, len } of q.falls) for (let i = 0; i < 6; i++) {
    const s = rand(0.8, 2.8);
    p.copy(r.pos).addScaledVector(r.right, rand(-1.15, 1.15) * r.half).add(e.set(r.right.z, 0, -r.right.x).multiplyScalar(rand(-0.4, 0.4) * len)).setY(GROUND_Y + s * 0.2);
    B.add(R() < 0.8 ? 'conc' : 'dark', p, s * 1.3, s * 0.7, s, R() * 6, rand(-0.5, 0.5), rand(-0.5, 0.5));
  }
}

/** Where things have taken root on it: { mats, tufts, vines } for vehicles.js verge() and world.js addMoss(). */
export function overgrow(q, seed, thick = 1) {
  const R = mulberry32((seed ^ 0x5ee3d) >>> 0), rand = (a, b) => a + R() * (b - a);
  const mats = [], tufts = [], vines = [];
  const put = (list, d, x, more) => { const y = q.at(d, x); if (y === null) return; const r = q.base(d); list.push({ x: r.pos.x + r.right.x * x, y: r.pos.y + y, z: r.pos.z + r.right.z * x, yaw: Math.atan2(r.right.z, -r.right.x), ...more }); };
  for (const side of [-1, 1]) {
    for (let d = rand(0, 9); d < q.len; d += rand(...POOL_EVERY) / thick) { const w = Math.min(q.half * 1.3, rand(2.4, 6)); put(mats, d, side * (q.half - w * rand(0.25, 0.6)), { w, l: rand(3, 9) }); }
    for (let d = rand(0, 5); d < q.len; d += rand(...TUFT_EVERY) / thick) put(tufts, d, side * (q.half + SHOULDER * 0.3 - R() * R() * LANE_W * 0.8), { h: R() < 0.12 ? rand(1.4, 2.3) : rand(0.5, 1.1) });
    for (let d = rand(0, 9); d < q.len; d += rand(...VINE_EVERY) / thick) if (q.at(d, 0) !== null) { const r = q.base(d); vines.push({ pos: r.pos, right: r.right, side, bar: q.at(d, side * (q.half - 1)) !== null }); }
  }
  // and grass up through the breaks across it
  for (const { r } of q.ends) for (let i = 0; i < Math.min(5, r.half); i++) { const x = rand(-1, 1) * r.half; tufts.push({ x: r.pos.x + r.right.x * x, y: r.pos.y + (r.roll || 0) * x - 0.05, z: r.pos.z + r.right.z * x, h: rand(0.5, 1.3) }); }
  return { mats, tufts, vines };
}
