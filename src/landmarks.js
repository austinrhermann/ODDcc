// Landmark buildings mixed in among the city's plain blocks, and the towers toppled across the freeway.
// The owner's picks from the building sketches: an art-deco stepped tower, an open parking garage with
// wrecks parked inside, a tower leaning away from the road, an unfinished steel frame with a tower crane,
// a drowned tower with a shanty town on its roof, and a block with giant letters on its roof. Their walls
// go into world.js's facade buckets (same materials, same UVs as every block); steel, gold, tin and the
// letters are boxes in the roadside atlas (roadside.js), one mesh a chunk.
import * as THREE from 'three';
import { Boxes } from './roadside.js';
import { pickVehicle } from './vehicles.js';
import { GROUND_Y, XT_CLEAR } from './track.js';

// chance a block becomes a landmark: tower rows (far back on the right) and the rest
export const LANDMARK_TOWER = 0.2;
export const LANDMARK_BLOCK = 0.045;
const TOWER_KINDS = { deco: 3, skeleton: 2, leaning: 2, rooftown: 3 };
const BLOCK_KINDS = { garage: 3, letters: 2 };
const DECO_TIERS = [[0.42, 1], [0.24, 0.78], [0.16, 0.58], [0.12, 0.42]]; // share of the height, of the width
const LEAN = [0.14, 0.24]; // rad a leaning tower tips away from the road
const FLOOR_H = 4.2; // m: the steel frame's storeys
const GARAGE_H = 3.4; // m: the garage's decks
const CRANE_OVER = 16; // m the crane's mast stands over the frame's top

// the crossed towers' rubble: round each one's foot, and spilled down the building it fell against
const FOOT_RUBBLE = 80; // chunks round a foot
const REST_RUBBLE = 45; // chunks down the building it rests on
const XT_OVER = 4; // m a tower runs on past where it rests
// the fall (World.updateCrossed): it stands until the courier comes within XT_TRIGGER, shakes, then falls,
// timed to land just as they pass under it, drawn at XT_FPS like the rider
export const XT_TRIGGER = 220; // m before the towers when they start to go
export const XT_SHAKE = 0.22; // share of the fall's time spent shaking before it tips
export const XT_FPS = 12;
export const XT_TIME = [1.44, 6]; // s the whole thing takes, at the least and the most
export const XT_PACE = 0.8; // of the time the courier takes to reach them: it's down a little before they're under it

const UP = new THREE.Vector3(0, 1, 0);

/** Pick a kind for a block, or null to leave it plain. */
export function landmarkKind(rng, tower) {
  if (rng() > (tower ? LANDMARK_TOWER : LANDMARK_BLOCK)) return null;
  const w = tower ? TOWER_KINDS : BLOCK_KINDS;
  let r = rng() * Object.values(w).reduce((a, b) => a + b, 0);
  for (const [k, v] of Object.entries(w)) if ((r -= v) < 0) return k;
  return null;
}

/**
 * A facade box like world.js's addBox, but placed by a full transform M (its base's middle at the
 * origin, x along the road for w, y up for h, z across for d), so it can lean.
 */
export function addBoxM(b, roof, M, w, h, d) {
  const N = new THREE.Matrix3().setFromMatrix4(M).invert().transpose();
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const hw = w / 2, hd = d / 2;
  const walls = [
    [[-hw, -hd], [hw, -hd], w, [0, 0, -1]],
    [[hw, -hd], [hw, hd], d, [1, 0, 0]],
    [[hw, hd], [-hw, hd], w, [0, 0, 1]],
    [[-hw, hd], [-hw, -hd], d, [-1, 0, 0]],
  ];
  const put = (arr, x, y, z) => { v.set(x, y, z).applyMatrix4(M); arr.push(v.x, v.y, v.z); };
  for (const [a, c, len, nn] of walls) {
    const i = b.pos.length / 3;
    put(b.pos, a[0], 0, a[1]); put(b.pos, c[0], 0, c[1]); put(b.pos, a[0], h, a[1]); put(b.pos, c[0], h, c[1]);
    n.set(...nn).applyMatrix3(N).normalize();
    for (let k = 0; k < 4; k++) b.nor.push(n.x, n.y, n.z);
    b.uv.push(0, 0, len / 12, 0, 0, h / 15, len / 12, h / 15);
    b.idx.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  }
  const i = roof.pos.length / 3;
  put(roof.pos, -hw, h, -hd); put(roof.pos, hw, h, -hd); put(roof.pos, -hw, h, hd); put(roof.pos, hw, h, hd);
  n.set(0, 1, 0).applyMatrix3(N).normalize();
  for (let k = 0; k < 4; k++) roof.nor.push(n.x, n.y, n.z);
  roof.uv.push(0, 0, w / 14, 0, 0, d / 14, w / 14, d / 14);
  roof.idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
}

/** A frame at p: x along the road (yaw), y up (tipped by `lean` toward `out`), z across. */
function frame(p, yaw, out = null, lean = 0) {
  const ax = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  let ay = UP.clone();
  if (lean && out) ay = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(out, Math.sin(lean)).normalize();
  const az = new THREE.Vector3().crossVectors(ax, ay).normalize();
  ax.crossVectors(ay, az).normalize();
  return new THREE.Matrix4().makeBasis(ax, ay, az).setPosition(p);
}
// a point in a frame M: (x along, y up, z across)
const pt = (M, x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(M);

/**
 * Build one landmark into the chunk's buckets. o: { kind, p (ground middle, y ignored), yaw, w, d, h,
 * out (unit vector away from the road), wall (facade bucket), roof (roof bucket), box (Boxes),
 * cars (list for trafficBatch), rng }. Returns the radius of its footprint.
 */
export function buildLandmark(o) {
  const { kind, yaw, out, wall, roof, box, rng } = o;
  const range = (a, b) => a + rng() * (b - a);
  const p = o.p.clone().setY(GROUND_Y);
  const M = frame(p, yaw);
  // yaw of a box whose +z faces the road
  const faceRoad = Math.atan2(-out.x, -out.z);
  let { w, d, h } = o;

  if (kind === 'deco') {
    // after Detroit's 1920s towers: setbacks up to a crown of gold piers, a drum and a spire
    w = d = Math.max(16, Math.min(w, d, 30));
    h = Math.max(h, 70) * 1.15;
    let y = 0;
    for (const [sh, k] of DECO_TIERS) {
      const th = h * sh;
      addBoxM(wall, roof, frame(pt(M, 0, y, 0), yaw), w * k, th, d * k);
      y += th;
    }
    const top = pt(M, 0, y, 0), r = w * 0.42 * 0.36;
    for (let i = 0; i < 4; i++) {
      const a = yaw + Math.PI / 4 + (i * Math.PI) / 2;
      box.add('gold', top.clone().add(new THREE.Vector3(Math.sin(a) * r, 4, Math.cos(a) * r)), 1.4, 8, 1.4, yaw);
    }
    box.add('gold', top.clone().setY(top.y + 3), w * 0.22, 6, w * 0.22, yaw + Math.PI / 4);
    box.add('gold', top.clone().setY(top.y + 8), w * 0.13, 4, w * 0.13, yaw);
    box.add('gold', top.clone().setY(top.y + 15), 0.9, 12, 0.9, yaw);
    return Math.hypot(w, d) / 2;
  }

  if (kind === 'leaning') {
    // a slender tower tipped away from the road, its foot broken up in rubble
    w *= 0.75; d *= 0.75;
    h = Math.max(h, 60);
    addBoxM(wall, roof, frame(p, yaw, out, range(...LEAN)), w, h, d);
    for (let i = 0; i < 14; i++) {
      const q = pt(M, range(-w, w) * 0.7, 0, range(-d, d) * 0.7);
      const s = range(1.2, 3.5);
      box.add('conc', q.setY(GROUND_Y + s * 0.3), s * range(1, 2), s, s * range(1, 2), range(0, 6), range(-0.4, 0.4), range(-0.4, 0.4));
    }
    return Math.hypot(w, d) / 2 + h * 0.2;
  }

  if (kind === 'skeleton') {
    // never finished: a rusted steel frame, a concrete podium, and the tower crane that built it
    const s = Math.max(16, Math.min(w, d, 24)), n = Math.min(18, Math.max(6, Math.floor(h / FLOOR_H)));
    const cols = 4, step = s / (cols - 1);
    addBoxM(wall, roof, M, s + 1, FLOOR_H * 2, s + 1);
    for (let k = 2; k <= n; k++) {
      const y = k * FLOOR_H;
      const top = k > n - 3; // the last floors only half framed
      for (let a = 0; a < cols; a++) for (let c = 0; c < cols; c++) {
        if (top && (a + c) % 2) continue;
        if (k < n) box.beam('rust', pt(M, -s / 2 + a * step, y, -s / 2 + c * step), pt(M, -s / 2 + a * step, y + FLOOR_H, -s / 2 + c * step), 0.45);
      }
      for (let a = 0; a < cols; a++) {
        box.beam('rust', pt(M, -s / 2 + a * step, y, -s / 2), pt(M, -s / 2 + a * step, y, s / 2), 0.35, 0.5);
        if (!top || a % 2 === 0) box.beam('rust', pt(M, -s / 2, y, -s / 2 + a * step), pt(M, s / 2, y, -s / 2 + a * step), 0.35, 0.5);
      }
    }
    // the crane, out on the far side: a lattice mast, its jib along the road, a counterweight, a hook
    const far = Math.sign(new THREE.Vector3().setFromMatrixColumn(M, 2).dot(out)) || 1;
    const mx = 0, mz = far * (s / 2 + 5), mTop = n * FLOOR_H + CRANE_OVER;
    for (let y = 0; y < mTop; y += 3) {
      for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box.beam('crane', pt(M, mx + dx, y, mz + dz), pt(M, mx + dx, y + 3, mz + dz), 0.22);
      box.beam('crane', pt(M, mx - 1, y, mz - 1), pt(M, mx + 1, y + 3, mz + 1), 0.15);
      box.beam('crane', pt(M, mx - 1, y, mz + 1), pt(M, mx + 1, y + 3, mz - 1), 0.15);
    }
    const jib = s * 1.6;
    box.beam('crane', pt(M, mx - jib, mTop + 1, mz), pt(M, mx + jib * 0.35, mTop + 1, mz), 1.6, 1.8);
    box.add('dark', pt(M, mx + 1.5, mTop - 1, mz), 3, 3, 3, yaw);
    box.add('conc', pt(M, mx + jib * 0.3, mTop - 0.2, mz), 4, 3, 3.4, yaw);
    const hx = -jib * range(0.4, 0.85), hy = mTop - range(10, 26);
    box.beam('dark', pt(M, hx, mTop + 0.2, mz), pt(M, hx, hy, mz), 0.08);
    box.add('dark', pt(M, hx, hy - 0.7, mz), 1.2, 1.4, 0.5, yaw);
    return Math.hypot(s, s) / 2 + 6;
  }

  if (kind === 'rooftown') {
    // the drowned tower's roof is where people live now: tin shacks, tarps, a water tank, aerials
    w = Math.max(18, Math.min(w, 28)); d = Math.max(18, Math.min(d, 28));
    h = Math.min(Math.max(h, 40), 70);
    addBoxM(wall, roof, M, w, h, d);
    const y0 = GROUND_Y + h;
    const shacks = Math.floor(range(6, 11));
    for (let i = 0; i < shacks; i++) {
      const sw = range(2.6, 4.8), sh = range(2.2, 3.2), sd = range(2.6, 4.4);
      const q = pt(M, range(-0.5, 0.5) * (w - sw), h + sh / 2, range(-0.5, 0.5) * (d - sd));
      box.add(['tin', 'brick', 'tin', 'rustLt'][i % 4], q, sw, sh, sd, yaw + range(-0.3, 0.3));
      box.add(rng() < 0.5 ? 'tarp' : 'tin', q.clone().setY(y0 + sh + 0.1), sw + 0.6, 0.12, sd + 0.6, yaw + range(-0.3, 0.3), range(-0.15, 0.15));
      if (i === 0) for (let k = 0; k < 3; k++) box.add('tarp', pt(M, range(-0.4, 0.4) * w, h + 1.4, range(-0.4, 0.4) * d), range(3, 5), 0.08, range(2, 4), range(0, 6), range(-0.3, 0.3), range(-0.3, 0.3));
    }
    const tq = pt(M, w * 0.3, h, -d * 0.3);
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box.add('dark', tq.clone().add(new THREE.Vector3(dx, 1.5, dz)), 0.2, 3, 0.2);
    box.add('rust', tq.clone().setY(tq.y + 4.6), 3, 3.2, 3, yaw + 0.4);
    for (let k = 0; k < 3; k++) box.add('dark', pt(M, range(-0.4, 0.4) * w, h + 3, range(-0.4, 0.4) * d), 0.12, 6, 0.12);
    return Math.hypot(w, d) / 2;
  }

  if (kind === 'garage') {
    // open decks on columns, wrecks still parked on every level
    w = Math.max(18, Math.min(w, 34)); d = Math.max(16, Math.min(d, 28));
    const n = Math.min(7, Math.max(2, Math.floor(h / GARAGE_H)));
    const cx = Math.max(2, Math.round(w / 7.5)), cz = Math.max(2, Math.round(d / 7.5));
    for (let k = 0; k <= n; k++) {
      const y = k * GARAGE_H;
      box.add('conc', pt(M, 0, y + 0.2, 0), w, 0.4, d, yaw);
      if (k === 0) continue;
      // parapets round the deck, a stretch knocked out of each
      for (const [ax, az, len, along] of [[0, -d / 2, w, true], [0, d / 2, w, true], [-w / 2, 0, d, false], [w / 2, 0, d, false]]) {
        const cut = range(0.2, 0.8);
        for (const [a, b] of [[0, cut - 0.08], [cut + 0.08, 1]]) {
          const mid = (a + b) / 2 - 0.5, l = (b - a) * len;
          box.add('conc', pt(M, along ? ax + mid * len : ax, y + 0.85, along ? az : az + mid * len), along ? l : 0.25, 0.9, along ? 0.25 : l, yaw);
        }
      }
    }
    for (let a = 0; a <= cx; a++) for (let c = 0; c <= cz; c++) {
      const q = pt(M, -w / 2 + (a * w) / cx, 0, -d / 2 + (c * d) / cz);
      box.add('conc', q.setY(GROUND_Y + (n * GARAGE_H) / 2), 0.6, n * GARAGE_H, 0.6, yaw);
    }
    // the ramp between decks, along one side
    box.beam('conc', pt(M, -w / 2 + 4, GARAGE_H, d / 2 - 3), pt(M, w / 2 - 4, 0.4, d / 2 - 3), 5, 0.35);
    // parked wrecks: two rows a deck
    for (let k = 0; k < n; k++) for (const zz of [-d / 4, d / 4]) for (let x = -w / 2 + 3; x < w / 2 - 2.5; x += 3.2) {
      if (rng() > 0.6) continue;
      const v = pickVehicle(rng() < 0.6 ? 'car_sedan' : 'car_suv', rng);
      const q = pt(M, x, k * GARAGE_H + 0.4, zz + range(-0.5, 0.5));
      o.cars.push([v.type, v.paint, new THREE.Matrix4().compose(q, new THREE.Quaternion().setFromAxisAngle(UP, yaw + Math.PI / 2 + (rng() < 0.5 ? 0 : Math.PI) + range(-0.15, 0.15)), new THREE.Vector3(1, 1, 1))]);
    }
    return Math.hypot(w, d) / 2;
  }

  if (kind === 'letters') {
    // a plain block with giant letters on its roof, turned to the road, on a steel frame
    addBoxM(wall, roof, M, w, h, d);
    const sw = Math.min(w * 0.95, 30), sh = sw / 7.2;
    const base = pt(M, 0, h, 0).addScaledVector(out, -d * 0.25);
    const cell = rng() < 0.6 ? 'sign0' : 'sign1';
    box.add(cell, base.clone().setY(base.y + 1.2 + sh / 2), sw, sh, 0.05, faceRoad, 0, 0, cell);
    const side = new THREE.Vector3(Math.cos(faceRoad), 0, -Math.sin(faceRoad));
    for (let i = 0; i <= 6; i++) {
      const q = base.clone().addScaledVector(side, (i / 6 - 0.5) * sw * 0.92).addScaledVector(out, 0.5);
      box.add('dark', q.clone().setY(base.y + (1.2 + sh) / 2), 0.18, 1.2 + sh, 0.18);
      if (i < 6) box.beam('dark', q.clone().setY(base.y + 1.2), q.clone().addScaledVector(side, sw * 0.92 / 6).setY(base.y + 1.2 + sh * 0.9), 0.1);
    }
    return Math.hypot(w, d) / 2;
  }
  return Math.hypot(w, d) / 2;
}

/**
 * Crossed towers (L.xtowers): two skyscrapers fallen from opposite sides of the freeway into each other,
 * an X high over the road (the owner's pick of the sketches). Each one's foot lies in a crater of rubble
 * out past the barrier, far enough out that its underside clears the road by XT_CLEAR all the way across
 * (worked out from how high it rests), and its top rests on a building across the road. They stand side
 * by side along the road, just touching, so neither runs through the other. F: the road frame at the spot.
 * The towers themselves come back as parts ({ wall, roof } local geometry and their poses) for world.js
 * to give each its own mesh, so they can stand and then fall as the courier comes.
 */
export function buildCrossed(xt, F, wall, roof, box, rng) {
  const range = (a, b) => a + rng() * (b - a);
  const along = new THREE.Vector3(Math.sin(F.heading), 0, Math.cos(F.heading));
  const P = (x, y, z) => F.pos.clone().addScaledVector(F.right, x).addScaledVector(along, z).setY(F.pos.y + y);
  const half = F.half + 1.2, drop = F.pos.y - GROUND_Y;
  const flat = new THREE.Matrix4().makeBasis(F.right, UP, new THREE.Vector3().crossVectors(F.right, UP));
  const chunk = (q, sz, cell = 'conc') => box.add(cell, q, sz * range(0.8, 1.8), sz * range(0.5, 1), sz * range(0.8, 1.8), range(0, 6), range(-0.6, 0.6), range(-0.6, 0.6));
  const parts = [];
  for (const t of xt.pair) {
    const sd = t.side, z = t.z;
    // how far out its foot must be for the underside to clear the barrier on that side by XT_CLEAR: the
    // underside runs straight from the foot (on the ground, a little up its crater) to where it rests
    const y0 = -drop + 2, rise = t.restH - y0, need = XT_CLEAR - y0;
    const span = half * 2 + t.rest; // barrier to barrier, then out to where it rests
    const foot = Math.max(8, (need * span) / (rise - need) + 1);
    const b = P(-sd * (half + foot), y0, z), q = P(sd * (half + t.rest), t.restH, z);
    const u = q.clone().sub(b).normalize();
    const ax = new THREE.Vector3().crossVectors(u, F.right).normalize();
    const az = new THREE.Vector3().crossVectors(ax, u).normalize();
    if (az.y < 0) { az.negate(); ax.negate(); }
    // its underside on that line: the box's middle is half its thickness above it. Built standing at the
    // origin in its own mesh, so it can fall: qUp stands it on its foot, qDown lays it where it rests
    // (a turn about ax, the axis along the road)
    const base = b.clone().addScaledVector(az, t.d / 2).addScaledVector(u, -4);
    const tw = { pos: [], nor: [], uv: [], idx: [] }, tr = { pos: [], nor: [], uv: [], idx: [] };
    addBoxM(tw, tr, new THREE.Matrix4(), t.w, b.distanceTo(q) + 4 + XT_OVER, t.d);
    const qDown = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, u, az));
    const qUp = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, UP, new THREE.Vector3().crossVectors(ax, UP)));
    // standing, its foot sits down in the ground (the crater it leaves is what it lies in)
    parts.push({ wall: tw, roof: tr, base, up: base.clone().setY(F.pos.y - drop - 1), qUp, qDown, foot: b, top: q, axis: ax.clone(), len: b.distanceTo(q) });
    // the building it fell against, its roof just under where the tower rests
    const bw = range(16, 22);
    addBoxM(wall, roof, flat.clone().setPosition(P(sd * (half + t.rest + bw / 2 - 2), -drop, z)), bw, t.restH + drop - t.d * 0.3, range(18, 24));
    // the crater round its foot, and rubble spilled down the building it hit
    for (let i = 0; i < FOOT_RUBBLE; i++) {
      const r = Math.sqrt(rng()) * 14;
      chunk(P(-sd * (half + foot + range(-0.6, 0.6) * r), -drop + (1 - r / 14) * 8 * rng(), z + range(-1, 1) * r), range(1.2, 3.6), rng() < 0.8 ? 'conc' : 'brick');
    }
    // spilled down the building it hit: a heap at the wall's foot, and broken pieces on its roof where it struck
    const face = half + t.rest - 2;
    for (let i = 0; i < REST_RUBBLE; i++) {
      const r = rng();
      chunk(P(sd * (face - r * 9), -drop + (1 - r) * 9 * rng(), z + range(-10, 10)), range(1, 3), rng() < 0.85 ? 'conc' : 'dark');
    }
    for (let i = 0; i < 12; i++) chunk(P(sd * (face + range(1, 8)), t.restH - t.d * 0.3 + range(0, 1.5), z + range(-7, 7)), range(0.8, 2.2));
  }
  // (what broke off them lies on the road under them as litter rubble: litter.js, XT_*)
  return parts;
}
