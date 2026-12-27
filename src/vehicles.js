import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonify } from './materials.js';
import { WRECK_SCALE } from './track.js';
import { mulberry32 } from './rng.js';
import { bristles, blob, dry } from './litter.js';

// The abandoned traffic: GGBot's "PSX Style Cars" (August 2023), packed by tools/build_cars.py into
// public/assets/cars (cars.json, the triangles; cars.png, every paint in one atlas). The pack's two
// 1930s cars are left out. Each skin is weathered here before it's used (dirt splashed up, rust
// breaking through, moss, sun-faded paint) and the toon shader lays its world-space moss and drips
// over that, as on everything else. All wrecks share one atlas and one material, with the moss pool
// and the weeds round them (`overgrowth`) painted into the same atlas.
// Every model is long along +z (nose at +z), wide along x, sitting on y = 0.

// m per unit of the pack: its saloons are ~6 units long, ~4.6 m real
const PACK_SCALE = 0.75;
// each wreck type: the pack model, its scale over PACK_SCALE, and its paints (atlas cells by index)
const TYPES = {
  wagon: { car: 'car1' },
  saloon: { car: 'car2' },
  hatch: { car: 'car3' },
  sedan: { car: 'car5', k: 0.88 }, // a long 70s saloon, brought down to the others' length
  police: { car: 'police', k: 0.88 },
  taxi: { car: 'taxi', k: 0.88 },
  shell: { car: 'car6' }, // already stripped and rusted through
  van: { car: 'car4' },
  stepvan: { car: 'car8' },
};
// how a hazard's size class is filled, and the low ones a ramp slab can lean on
const CLASSES = {
  car_sedan: { wagon: 2, saloon: 3, hatch: 2, sedan: 2, police: 0.6, taxi: 0.6, shell: 1.2 },
  car_suv: { van: 2, stepvan: 1, wagon: 1 },
  truck: { stepvan: 1 }, // the box van is gone: the step van is the biggest wreck
};
const RAMP = { car_sedan: { saloon: 1, sedan: 1, wagon: 1 }, car_suv: { van: 1 }, truck: { sedan: 1 } };

// weathering painted over every skin: counts per 128 px skin
const SKIN_DIRT = 9, SKIN_RUST = 5, SKIN_MOSS = 5, SKIN_FADE = 0.18; // FADE: share of grey mixed into the paint
const MOSS = ['#4b4a28', '#6d6530', '#2b2f22', '#7a6b32'];
const RUST = ['#7a3a22', '#a5552c', '#55291a'];

let pack = null;
/** The packed cars (assets.js loads them): { json, img }. */
export function useCars(cars) { pack = cars; }

// the brushwork cells (overgrowth), one row above the car skins
const CELL = 128, COLS = 8;
const SWATCH = {
  // moss pooled on the road round a wreck, with ragged edges (alpha cut)
  pool(g, R) {
    for (let i = 0; i < 26; i++) {
      const a = R() * 6.28, d = Math.sqrt(R()) * 46;
      blob(g, R, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 10 + R() * 14, 8 + R() * 10, MOSS[i % 4], R() * 3, 0.95);
    }
    for (let i = 0; i < 40; i++) { const x = 14 + R() * 100, y = 14 + R() * 100; bristles(g, R, [[x, y], [x + (R() - 0.5) * 10, y - 8 - R() * 10]], 2, MOSS[3], 0.9); }
    dry(g, R, 30, 0);
  },
  // a tuft of grass and weeds, blades drawn upward from the bottom edge
  grass(g, R) {
    for (let i = 0; i < 26; i++) {
      const x = 10 + R() * 108, h = 40 + R() * 80, lean = (R() - 0.5) * 40;
      bristles(g, R, [[x, 128], [x + lean * 0.4, 128 - h * 0.5], [x + lean, 128 - h]], 3 + R() * 4, MOSS[Math.floor(R() * 4)], 1);
    }
  },
};
const CELLS = Object.keys(SWATCH);

/** Age one 128 px skin in place: faded paint, road dirt, rust spots and moss. */
function weatherSkin(g, R, x0, y0, s) {
  g.save();
  g.translate(x0, y0);
  g.scale(s / 128, s / 128);
  g.beginPath(); g.rect(0, 0, 128, 128); g.clip();
  g.globalAlpha = SKIN_FADE; g.fillStyle = '#8a8676'; g.fillRect(0, 0, 128, 128); g.globalAlpha = 1;
  for (let i = 0; i < SKIN_DIRT; i++) { const x = R() * 128, y = R() * 128; bristles(g, R, [[x, y], [x + (R() - 0.5) * 6, y + 6 + R() * 18]], 2 + R() * 4, '#4e4636', 0.25 + R() * 0.25); }
  for (let i = 0; i < SKIN_RUST; i++) {
    const x = R() * 128, y = R() * 128;
    blob(g, R, x, y, 2 + R() * 6, 2 + R() * 4, RUST[i % 3], R() * 3, 0.75);
    if (R() < 0.6) bristles(g, R, [[x, y], [x + (R() - 0.5) * 3, y + 5 + R() * 12]], 1.5, RUST[0], 0.6);
  }
  for (let i = 0; i < SKIN_MOSS; i++) blob(g, R, R() * 128, R() * 128, 2 + R() * 6, 2 + R() * 5, MOSS[i % 4], R() * 3, 0.8);
  g.restore();
}

let atlas = null, carY = 0;
function atlasTexture() {
  if (atlas) return atlas;
  const J = pack.json;
  carY = CELL;
  const c = document.createElement('canvas');
  c.width = Math.max(COLS * CELL, J.w);
  c.height = CELL + J.h;
  const g = c.getContext('2d');
  CELLS.forEach((name, i) => {
    g.save();
    g.translate(i * CELL, 0);
    g.beginPath(); g.rect(0, 0, CELL, CELL); g.clip();
    SWATCH[name](g, mulberry32(5000 + i * 131));
    g.restore();
  });
  g.drawImage(pack.img, 0, carY);
  // every skin aged (its pulled-out edge too, so it matches what's beside it)
  const n = Math.round((J.w / J.cell) * (J.h / J.cell));
  for (let k = 0; k < n; k++) {
    const x = (k % J.cols) * J.cell, y = carY + Math.floor(k / J.cols) * J.cell;
    weatherSkin(g, mulberry32(900 + k * 37), x, y, J.cell);
  }
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.NearestFilter; // the pack's pixels stay hard, as on a PS1
  atlas.anisotropy = 4;
  return atlas;
}

function cellRect(name) {
  const i = CELLS.indexOf(name), m = 6 / CELL, H = CELL + pack.json.h, W = Math.max(COLS * CELL, pack.json.w);
  return [(i * CELL + m * CELL) / W, 1 - (CELL - m * CELL) / H, (CELL - 2 * m * CELL) / W, (CELL - 2 * m * CELL) / H];
}

const cache = new Map();
/** One wreck as a single faceted geometry with atlas UVs, cached per type and paint. */
export function vehicleGeometry(type, paint) {
  const key = `${type}/${paint}`;
  if (cache.has(key)) return cache.get(key);
  atlasTexture();
  const J = pack.json, T = TYPES[type], C = J.cars[T.car];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(C.pos, 3));
  const k = C.skins[paint % C.skins.length], s = C.size[0];
  const W = Math.max(COLS * CELL, J.w), H = CELL + J.h;
  const cx = (k % J.cols) * J.cell + J.pad, cy = carY + Math.floor(k / J.cols) * J.cell + J.pad;
  const uv = new Float32Array(C.uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = (cx + C.uv[i] * s) / W;
    uv[i + 1] = 1 - (cy + (1 - C.uv[i + 1]) * s) / H;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeBoundingBox();
  // on the road, at the pack's scale, then scaled up so the wrecks read big against the bike
  const sc = PACK_SCALE * (T.k || 1) * WRECK_SCALE;
  geo.translate(0, -geo.boundingBox.min.y, 0).scale(sc, sc, sc);
  geo.computeVertexNormals(); // plain triangles: flat faces, as the pack is drawn
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const bb = geo.boundingBox;
  geo.userData = { type, paint, height: bb.max.y, L: bb.max.z - bb.min.z, W: bb.max.x - bb.min.x };
  cache.set(key, geo);
  return geo;
}

let mat = null;
export function vehicleMaterial() {
  if (mat) return mat;
  mat = toonify(new THREE.MeshLambertMaterial({ map: atlasTexture(), alphaTest: 0.5, side: THREE.DoubleSide }));
  return mat;
}

/** Which wreck stands in for a hazard's size class (ramps need a low roof), and in which paint. */
export function pickVehicle(model, rand, ramp = false) {
  const w = (ramp ? RAMP : CLASSES)[model] || CLASSES.car_sedan;
  let t = rand() * Object.values(w).reduce((a, b) => a + b, 0), type = Object.keys(w)[0];
  for (const [k, v] of Object.entries(w)) { if ((t -= v) < 0) { type = k; break; } }
  const n = pack.json.cars[TYPES[type].car].skins.length;
  return { type, paint: Math.floor(rand() * n) };
}

/**
 * Where rain can land on a wreck: its up-facing outer surfaces (roof, bonnet, boot, a flank when it
 * lies on its side), as points in the frame `M` places the geometry in. Area-weighted samples of the
 * geometry are turned by M, and only the highest skin in each 35 cm square is kept, so nothing lands
 * on a floor or a seat under the roof.
 */
const WET_SAMPLES = 500, WET_CELL = 0.35; // samples per geometry; m square for the topmost skin
export function wetSpots(geo, M) {
  let smp = geo.userData.samples;
  if (!smp) {
    const pos = geo.attributes.position, idx = geo.index, n = idx ? idx.count / 3 : pos.count / 3;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3();
    const tri = [], area = [];
    let tot = 0;
    for (let t = 0; t < n; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
      const ar = nrm.subVectors(b, a).cross(c.clone().sub(a)).length() / 2;
      tot += ar; tri.push([i0, i1, i2]); area.push(tot);
    }
    const rnd = mulberry32(7);
    smp = new Float32Array(WET_SAMPLES * 6);
    for (let k = 0; k < WET_SAMPLES; k++) {
      const r = rnd() * tot;
      let lo = 0, hi = area.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (area[m] < r) lo = m + 1; else hi = m; }
      const [i0, i1, i2] = tri[lo];
      a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
      let u = rnd(), v = rnd();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const p = a.clone().addScaledVector(b.clone().sub(a), u).addScaledVector(c.clone().sub(a), v);
      nrm.subVectors(b, a).cross(c.clone().sub(a)).normalize();
      smp.set([p.x, p.y, p.z, nrm.x, nrm.y, nrm.z], k * 6);
    }
    geo.userData.samples = smp;
  }
  const N = new THREE.Matrix3().getNormalMatrix(M), p = new THREE.Vector3(), nr = new THREE.Vector3();
  const pts = [], top = new Map();
  for (let k = 0; k < WET_SAMPLES; k++) {
    p.set(smp[k * 6], smp[k * 6 + 1], smp[k * 6 + 2]).applyMatrix4(M);
    nr.set(smp[k * 6 + 3], smp[k * 6 + 4], smp[k * 6 + 5]).applyMatrix3(N).normalize();
    if (Math.abs(nr.y) < 0.6) continue; // walls and windscreens shed the rain (either winding: the faces are two-sided)
    const key = `${Math.floor(p.x / WET_CELL)},${Math.floor(p.z / WET_CELL)}`;
    top.set(key, Math.max(top.get(key) ?? -1e9, p.y));
    pts.push(p.x, p.y, p.z, key);
  }
  const out = [];
  for (let i = 0; i < pts.length; i += 4) if (pts[i + 1] > top.get(pts[i + 3]) - 0.12) out.push(pts[i], pts[i + 1] + 0.03, pts[i + 2]);
  return new Float32Array(out);
}

/** A wreck as a mesh, ready to place: a geometry cached per type and paint. */
export function vehicleMesh(type, paint) {
  const m = new THREE.Mesh(vehicleGeometry(type, paint), vehicleMaterial());
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Many parked wrecks as one mesh: each [type, paint, Matrix4] baked into a single geometry. */
export function vehicleBatch(list) {
  if (!list.length) return null;
  const geo = mergeGeometries(list.map(([t, p, M]) => vehicleGeometry(t, p).clone().applyMatrix4(M)), false);
  const m = new THREE.Mesh(geo, vehicleMaterial());
  m.castShadow = m.receiveShadow = true;
  m.userData.ownGeo = true;
  return m;
}

/**
 * Background traffic (the stalled cars on the crossings and interchanges, never ridden past close):
 * each car as two low boxes, body and cabin, sized to the real model and coloured from a texel of its
 * own skin, a few dozen triangles instead of hundreds, and no shadows. list: [type, paint, Matrix4].
 */
const PROXY = new Map();
function proxyGeometry(t, p) {
  const key = `${t}:${p}`;
  if (PROXY.has(key)) return PROXY.get(key);
  const g = vehicleGeometry(t, p);
  g.computeBoundingBox();
  const b = g.boundingBox, uv = g.attributes.uv;
  // a texel from the middle of the skin's own colours: the mean of its UVs
  let u = 0, v = 0;
  for (let i = 0; i < uv.count; i++) { u += uv.getX(i); v += uv.getY(i); }
  u /= uv.count; v /= uv.count;
  const W = b.max.x - b.min.x, H = b.max.y - b.min.y, Ln = b.max.z - b.min.z;
  const body = new THREE.BoxGeometry(W, H * 0.55, Ln).translate((b.min.x + b.max.x) / 2, b.min.y + H * 0.275, (b.min.z + b.max.z) / 2);
  const cab = new THREE.BoxGeometry(W * 0.86, H * 0.45, Ln * 0.55).translate((b.min.x + b.max.x) / 2, b.min.y + H * 0.775, (b.min.z + b.max.z) / 2 - Ln * 0.05);
  const m = mergeGeometries([body.toNonIndexed(), cab.toNonIndexed()], false);
  const a = m.attributes.uv;
  for (let i = 0; i < a.count; i++) a.setXY(i, u, v);
  PROXY.set(key, m);
  return m;
}
export function trafficBatch(list) {
  if (!list.length) return null;
  const geo = mergeGeometries(list.map(([t, p, M]) => proxyGeometry(t, p).clone().applyMatrix4(M)), false);
  const m = new THREE.Mesh(geo, vehicleMaterial());
  m.receiveShadow = true;
  m.userData.ownGeo = true;
  return m;
}

/** Moss mats ({ x, y, z, yaw, w, l }) and weeds ({ x, y, z, h }) over an abandoned deck (ruin.js overgrow), in one mesh. */
export function verge(mats, tufts, seed = 1) {
  const [pu, pv, pdu, pdv] = cellRect('pool'), [gu, gv, gdu, gdv] = cellRect('grass');
  const P = [], N = [], U = [], e = 0.004;
  const quad = (a, b, c, d, u, v, du, dv) => {
    for (const [q, x, y] of [[a, 0, 0], [b, 1, 0], [c, 1, 1], [a, 0, 0], [c, 1, 1], [d, 0, 1]]) { P.push(...q); N.push(0, 1, 0); U.push(u + e + x * (du - 2 * e), v + e + y * (dv - 2 * e)); }
  };
  mats.forEach((m, i) => {
    const c = Math.cos(m.yaw), s = Math.sin(m.yaw), y = m.y + 0.04 + (i % 3) * 0.012;
    const k = (x, z) => [m.x + c * x + s * z, y, m.z - s * x + c * z];
    quad(k(-m.w / 2, -m.l / 2), k(m.w / 2, -m.l / 2), k(m.w / 2, m.l / 2), k(-m.w / 2, m.l / 2), pu, pv, pdu, pdv);
  });
  let r = seed >>> 0;
  for (const t of tufts) {
    r = (r * 1664525 + 1013904223) >>> 0;
    const a = r / 4294967296 * 3.14, w = t.h * (0.7 + (r % 97) / 160);
    for (const q of [a, a + 1.57]) { const x = Math.cos(q) * w, z = Math.sin(q) * w; quad([t.x - x, t.y, t.z - z], [t.x + x, t.y, t.z + z], [t.x + x, t.y + t.h, t.z + z], [t.x - x, t.y + t.h, t.z - z], gu, gv, gdu, gdv); }
  }
  if (!P.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  const m = new THREE.Mesh(geo, vehicleMaterial());
  m.receiveShadow = true;
  m.userData.ownGeo = true;
  return m;
}

/**
 * The road grown up round the wrecks: a ragged mat of moss under each one and tufts of grass and
 * weeds along its sides, all in one mesh. cars: [{ pos, yaw, L, W, y }] (yaw = the car's world yaw).
 */
export function overgrowth(cars, rand) {
  const parts = [];
  const [pu, pv, pdu, pdv] = cellRect('pool'), [gu, gv, gdu, gdv] = cellRect('grass');
  const quad = (w, h, [u0, v0, du, dv]) => {
    const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
    return g;
  };
  for (const c of cars) {
    const M = new THREE.Matrix4().compose(c.pos, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.yaw), new THREE.Vector3(1, 1, 1));
    const pool = quad(c.W + 2.6 + rand() * 1.2, c.L + 2.4 + rand() * 1.5, [pu, pv, pdu, pdv]).rotateX(-Math.PI / 2).rotateY(rand() * 0.6 - 0.3).translate(0, (c.y || 0) + 0.035, 0);
    parts.push(pool.applyMatrix4(M));
    const n = 7 + Math.floor(rand() * 7);
    for (let i = 0; i < n; i++) {
      // round the sills and the wheels, where the weeds would take hold
      const side = rand() < 0.5 ? -1 : 1, along = (rand() - 0.5) * c.L * 1.05;
      const x = side * (c.W / 2 + rand() * 0.35 - 0.1), z = along;
      const h = 0.45 + rand() * 0.6, w = h * (1 + rand() * 0.6);
      const a = rand() * Math.PI;
      for (const turn of [0, Math.PI / 2]) {
        const t = quad(w, h, [gu, gv, gdu, gdv]).translate(0, h / 2 + (c.y || 0), 0).rotateY(a + turn).translate(x, 0, z);
        parts.push(t.applyMatrix4(M));
      }
    }
  }
  if (!parts.length) return null;
  for (const p of parts) { p.deleteAttribute('normal'); }
  const geo = mergeGeometries(parts, false);
  geo.computeVertexNormals();
  // grass and moss take their light from the sky, not from the faces of the cards
  const nrm = geo.attributes.normal;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
  const m = new THREE.Mesh(geo, vehicleMaterial());
  m.receiveShadow = true;
  m.userData.ownGeo = true;
  return m;
}
