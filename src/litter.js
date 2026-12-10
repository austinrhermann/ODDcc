import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { frameAt, SEC } from './track.js';
import { toonify } from './materials.js';
import { mulberry32 } from './rng.js';

// Road litter in 3D: dead couriers' skeletons heaped in piles, trash and rubble. Riding through
// never slows the bike; pieces scatter, tumble and settle instead. Low-poly shapes with jittered,
// faceted silhouettes and brush-painted surfaces (bones in the REF deathscreen.png palette, trash
// after the highway debris in REF cars_Highway), shaded by the toon ramp. They cast shadows from
// the sun and the headlight. Every piece in the level is one BatchedMesh, so one draw call.

export const LITTER_LAYER = 3; // the headlight's shadow pass draws only this layer

const COLS = 8, ROWS = 4, CELL = 128;

const C = {
  bone: '#8d9a92', boneLt: '#b9c3bb', boneDk: '#55625c', socket: '#161b1a',
  acid: '#c3d03a', acidDk: '#7d8a22', olive: '#4b4330',
  paper: '#d9d3c6', paperDk: '#a39d90', ink: '#5f5a52',
  rust: '#8a3b2a', metal: '#6b6f73', card: '#8a6a48', cardDk: '#5d452c', tape: '#c8b48a', glass: '#3d5a45',
  conc: '#bdb6a6', concDk: '#7a7468', asph: '#3e3d3b', asphLt: '#5c5a56', stripe: '#d8d2c0', brick: '#8a4a32', rebar: '#6b3a24',
  rubber: '#232422', rubberLt: '#45463f', leather: '#5a4a34', leatherDk: '#382d20', bag: '#30352f', bagLt: '#4d5449',
  sack: '#cfc9bd', sackDk: '#9d978b',
};

// physics classes: gravity, air drag, bounce, ground friction, how hard a hit throws it, how far
// it's carried on, lift, spin, and how much the bike's wake moves it when it passes close by
const CLS = {
  bone: { grav: 9.8, drag: 0.5, bounce: 0.35, fric: 5, kick: 1, carry: 1, lift: 1, spin: 1, wake: 0.35 },
  paper: { grav: 3, drag: 1.5, bounce: 0.1, fric: 4, kick: 1.15, carry: 1, lift: 1.7, spin: 0.7, wake: 0.6, flutter: true },
  light: { grav: 9.8, drag: 0.4, bounce: 0.45, fric: 1.8, kick: 1.1, carry: 1.05, lift: 1, spin: 1.2, wake: 0.25 },
  soft: { grav: 9.8, drag: 0.8, bounce: 0.15, fric: 6, kick: 0.9, carry: 0.85, lift: 0.8, spin: 0.5, wake: 0.15 },
  rubber: { grav: 9.8, drag: 0.3, bounce: 0.55, fric: 3, kick: 0.8, carry: 0.8, lift: 0.8, spin: 0.9, wake: 0 },
  heavy: { grav: 9.8, drag: 0.3, bounce: 0.22, fric: 7, kick: 0.55, carry: 0.6, lift: 0.45, spin: 0.6, wake: 0 },
};

// ---------------- brush painting ----------------
export function bristles(g, R, pts, w, col, a = 1) {
  const n = Math.max(3, Math.round(w / 2));
  const nm = pts.map((p, i) => {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(pts.length - 1, i + 1)];
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  });
  g.strokeStyle = col;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.globalAlpha = a;
  g.lineWidth = w * 0.7;
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.stroke();
  for (let b = 0; b < n; b++) {
    const off = (b / (n - 1) - 0.5) * w * 0.85;
    g.globalAlpha = a * (0.65 + R() * 0.35);
    g.lineWidth = (w / n) * (1.7 + R() * 1.2);
    g.beginPath();
    pts.forEach((p, i) => {
      const x = p[0] + nm[i][0] * off + (R() - 0.5) * w * 0.1, y = p[1] + nm[i][1] * off + (R() - 0.5) * w * 0.1;
      if (i) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.stroke();
  }
  g.globalAlpha = 1;
}

export function blob(g, R, x, y, rx, ry, col, rot = 0, a = 1) {
  g.fillStyle = col;
  for (let i = 0; i < 8; i++) {
    g.globalAlpha = a * (0.8 + R() * 0.2);
    g.beginPath();
    g.ellipse(x + (R() - 0.5) * rx * 0.3, y + (R() - 0.5) * ry * 0.3, rx * (0.72 + R() * 0.28), ry * (0.72 + R() * 0.28), rot + (R() - 0.5) * 0.35, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

export function shape(g, R, pts, col, jag = 3) {
  g.fillStyle = col;
  g.globalAlpha = 1;
  g.beginPath();
  pts.forEach((p, i) => {
    const x = p[0] + (R() - 0.5) * jag, y = p[1] + (R() - 0.5) * jag;
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  });
  g.closePath();
  g.fill();
}

/** Scratch dry-brush streaks out of the paint, so the alpha-cut edges read as brushwork. */
export function dry(g, R, n, ang = 0) {
  g.globalCompositeOperation = 'destination-out';
  g.strokeStyle = '#000';
  g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = 8 + R() * 112, y = 8 + R() * 112, l = 5 + R() * 14, a = ang + (R() - 0.5) * 0.5;
    g.globalAlpha = 0.7 + R() * 0.3;
    g.lineWidth = 1 + R() * 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
}

function fill(g, col) {
  g.globalAlpha = 1;
  g.fillStyle = col;
  g.fillRect(0, 0, CELL, CELL);
}

/** Loose brush streaks across a swatch. */
export function streaks(g, R, n, cols, w = [3, 9], ang = 0, a = [0.4, 0.8]) {
  for (let i = 0; i < n; i++) {
    const x = R() * CELL, y = R() * CELL, l = 20 + R() * 60, t = ang + (R() - 0.5) * 0.6;
    bristles(g, R, [[x, y], [x + Math.cos(t) * l * 0.5, y + Math.sin(t) * l * 0.5 + (R() - 0.5) * 8], [x + Math.cos(t) * l, y + Math.sin(t) * l]],
      w[0] + R() * (w[1] - w[0]), cols[i % cols.length], a[0] + R() * (a[1] - a[0]));
  }
}

// surface swatches, one 128 px cell each. Solid ones fill the whole cell; the sheets (cloth, rag,
// news) are ragged shapes with transparent surrounds, so the alpha cut gives them torn edges.
const SWATCH = {
  bone(g, R) {
    fill(g, C.bone);
    streaks(g, R, 16, [C.boneLt, C.boneDk, C.bone], [3, 10], 0);
    for (let i = 0; i < 5; i++) bristles(g, R, [[R() * 128, R() * 128], [R() * 128, R() * 128]], 1.5, C.socket, 0.5);
  },
  // the skull's sphere is mapped equirectangular: the face looks out at u = 0.25 (x 32), equator y 64
  skull(g, R) {
    fill(g, C.bone);
    streaks(g, R, 12, [C.boneLt, C.boneDk], [3, 8], 0);
    blob(g, R, 32, 56, 8, 9, C.boneDk);
    blob(g, R, 23, 57, 6.5, 6, C.socket);
    blob(g, R, 41, 57, 6.5, 6, C.socket);
    shape(g, R, [[32, 64], [28, 73], [36, 73]], C.socket, 1.5);
    for (let x = 24; x <= 40; x += 3.2) bristles(g, R, [[x, 79], [x + 0.5, 86]], 2.4, C.boneLt, 0.9);
    bristles(g, R, [[23, 82.5], [41, 82.5]], 1.2, C.socket, 0.8);
  },
  cloth(g, R) {
    shape(g, R, [[8, 14], [118, 8], [122, 64], [116, 118], [70, 110], [40, 122], [6, 112], [12, 60]], C.acid, 10);
    streaks(g, R, 9, [C.acidDk, C.olive, C.acidDk], [6, 14], 0.2, [0.6, 0.9]);
    dry(g, R, 26, 0.1);
  },
  rag(g, R) {
    shape(g, R, [[10, 24], [60, 8], [120, 20], [114, 80], [98, 120], [44, 112], [8, 96]], '#6a6248', 10);
    streaks(g, R, 8, [C.olive, '#8c8466', C.acidDk], [6, 12], 0.3, [0.6, 0.9]);
    dry(g, R, 20, 0.3);
  },
  news(g, R) {
    shape(g, R, [[8, 12], [120, 8], [122, 118], [6, 122]], C.paper, 6);
    bristles(g, R, [[64, 10], [66, 118]], 3, C.paperDk, 0.8);
    bristles(g, R, [[16, 20], [56, 18]], 8, C.ink, 0.9);
    for (let y = 36; y < 112; y += 7) {
      bristles(g, R, [[16, y], [56, y - 1]], 2, C.ink, 0.55);
      bristles(g, R, [[74, y - 2], [112, y - 3]], 2, C.ink, 0.55);
    }
    dry(g, R, 12, 0);
  },
  paper(g, R) {
    fill(g, C.paper);
    streaks(g, R, 10, [C.paperDk, C.ink], [1.5, 4], 0, [0.4, 0.7]);
  },
  card(g, R) {
    fill(g, C.card);
    streaks(g, R, 8, [C.cardDk, '#9b7a55'], [3, 8], 0);
    bristles(g, R, [[0, 60], [128, 64]], 16, C.tape, 0.9);
    bristles(g, R, [[60, 0], [64, 128]], 3, C.cardDk, 0.8);
  },
  can(g, R) {
    fill(g, C.rust);
    streaks(g, R, 6, ['#b06048', '#5e2a1c'], [3, 8], 1.57);
    bristles(g, R, [[50, 0], [54, 128]], 26, C.acid, 0.9);
    bristles(g, R, [[0, 6], [128, 6]], 10, C.metal, 0.9);
    bristles(g, R, [[0, 122], [128, 122]], 10, C.metal, 0.9);
  },
  glass(g, R) {
    fill(g, C.glass);
    bristles(g, R, [[20, 10], [24, 118]], 6, '#7fa08a', 0.7);
    streaks(g, R, 4, ['#2b4233'], [4, 8], 1.57);
  },
  bag(g, R) {
    fill(g, C.bag);
    streaks(g, R, 12, [C.bagLt, '#1d201c'], [2, 6], 0.9, [0.5, 0.8]);
  },
  sack(g, R) {
    fill(g, C.sack);
    streaks(g, R, 10, [C.sackDk, '#e2ddd2'], [2, 6], 1.2, [0.5, 0.8]);
  },
  conc(g, R) {
    fill(g, C.conc);
    streaks(g, R, 8, [C.concDk, '#d1cabb'], [4, 12], 0.4);
    for (let i = 0; i < 22; i++) blob(g, R, R() * 128, R() * 128, 1.6, 1.6, C.concDk, 0, 0.7);
    for (let i = 0; i < 3; i++) bristles(g, R, [[R() * 128, R() * 128], [R() * 128, R() * 128]], 1.5, '#4f4a42', 0.8);
  },
  concDk(g, R) {
    fill(g, C.concDk);
    streaks(g, R, 8, [C.conc, '#5f5a50'], [4, 12], -0.4);
    for (let i = 0; i < 18; i++) blob(g, R, R() * 128, R() * 128, 1.6, 1.6, C.conc, 0, 0.6);
  },
  asph(g, R) {
    fill(g, C.asph);
    for (let i = 0; i < 30; i++) blob(g, R, R() * 128, R() * 128, 1.4, 1.4, C.asphLt, 0, 0.8);
    bristles(g, R, [[54, 0], [60, 128]], 22, C.stripe, 0.85);
    streaks(g, R, 4, [C.asphLt], [4, 8], 0.2);
  },
  brick(g, R) {
    fill(g, C.brick);
    streaks(g, R, 8, ['#a8644a', '#5e2c1d'], [5, 12], 0);
    for (let i = 0; i < 4; i++) blob(g, R, R() * 128, R() * 128, 5, 4, C.conc, 0, 0.7);
  },
  rust(g, R) {
    fill(g, C.rebar);
    streaks(g, R, 10, [C.rust, '#4a2618'], [3, 8], 1.57);
  },
  rubber(g, R) {
    fill(g, C.rubber);
    for (let x = 4; x < 128; x += 12) bristles(g, R, [[x, 10], [x + 6, 64], [x, 118]], 4, C.rubberLt, 0.8);
    streaks(g, R, 4, ['#55564d'], [2, 5], 0);
  },
  leather(g, R) {
    fill(g, C.leather);
    streaks(g, R, 8, [C.leatherDk, '#6e5c42'], [3, 9], 0);
    bristles(g, R, [[0, 40], [128, 42]], 9, C.leatherDk, 0.9);
    bristles(g, R, [[0, 88], [128, 86]], 9, C.leatherDk, 0.9);
  },
  metal(g, R) {
    fill(g, C.metal);
    streaks(g, R, 10, ['#8b8f92', '#45484b', C.rust], [3, 8], 0.3);
  },
};
const CELLS = Object.keys(SWATCH);

let atlas = null;
function atlasTexture() {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = COLS * CELL;
  c.height = ROWS * CELL;
  const g = c.getContext('2d');
  CELLS.forEach((name, i) => {
    g.save();
    g.translate((i % COLS) * CELL, Math.floor(i / COLS) * CELL);
    g.beginPath();
    g.rect(0, 0, CELL, CELL);
    g.clip();
    SWATCH[name](g, mulberry32(1000 + i * 77));
    g.restore();
  });
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}

// ---------------- geometry ----------------
/** The inner part of a swatch in atlas UVs (a margin keeps mip levels from bleeding across). */
function cellRect(name) {
  const i = CELLS.indexOf(name), m = 8 / CELL;
  const c = i % COLS, r = Math.floor(i / COLS);
  return [(c + m) / COLS, 1 - (r + 1 - m) / ROWS, (1 - 2 * m) / COLS, (1 - 2 * m) / ROWS];
}

/** Deterministic -0.5..0.5 from a position, so vertices that share a corner move together (no cracks). */
export function hash(x, y, z, k) {
  let h = (Math.round(x * 997) * 73856093) ^ (Math.round(y * 997) * 19349663) ^ (Math.round(z * 997) * 83492791) ^ Math.imul(k, 2654435761);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return ((h >>> 0) % 10000) / 10000 - 0.5;
}
export function jitter(geo, amt, k = 1, ay = amt) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    p.setXYZ(i, x + hash(x, y, z, k) * amt, y + hash(x, y, z, k + 7) * ay, z + hash(x, y, z, k + 13) * amt);
  }
  return geo;
}

/** Faceted (flat-normal), non-indexed, position + normal + uv. Box-projects UVs into a swatch,
 * each face along its own main axis, unless keepUV (the skull sphere keeps its own). */
function part(geo, cell, keepUV = false) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && !(keepUV && k === 'uv')) g.deleteAttribute(k);
  g.computeVertexNormals();
  const [u0, v0, du, dv] = cellRect(cell);
  const p = g.attributes.position;
  if (keepUV) {
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
    return g;
  }
  g.computeBoundingBox();
  const lo = g.boundingBox.min, sz = g.boundingBox.getSize(new THREE.Vector3()).max(new THREE.Vector3(1e-3, 1e-3, 1e-3));
  const uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
    n.subVectors(c, b).cross(b.clone().sub(a));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let j = 0; j < 3; j++) {
      const q = [a, b, c][j];
      let s, r;
      if (ay >= ax && ay >= az) { s = (q.x - lo.x) / sz.x; r = (q.z - lo.z) / sz.z; }
      else if (ax >= az) { s = (q.z - lo.z) / sz.z; r = (q.y - lo.y) / sz.y; }
      else { s = (q.x - lo.x) / sz.x; r = (q.y - lo.y) / sz.y; }
      uv[(t + j) * 2] = u0 + s * du;
      uv[(t + j) * 2 + 1] = v0 + r * dv;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
const merge = (parts) => mergeGeometries(parts, false);
const tube = (pts, r, cell, seg = 6) => part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, 4), cell);

const B = 1.6; // bones are drawn this much larger than life so they read from the chase camera

function longBone(len, r, k) {
  const parts = [part(jitter(new THREE.CylinderGeometry(r * 0.5, r * 0.56, len, 6, 2).rotateX(Math.PI / 2), r * 0.12, k), 'bone')];
  for (const end of [-1, 1]) for (const side of [-1, 1]) {
    parts.push(part(jitter(new THREE.IcosahedronGeometry(r * 0.62, 0).translate(side * r * 0.4, 0, end * len * 0.5), r * 0.15, k + 3), 'bone'));
  }
  return merge(parts);
}

/** A skull lying face up, the top of the head toward +z. */
function skull() {
  const r = 0.1 * B;
  const face = (g) => g.rotateX(-Math.PI / 2).rotateY(Math.PI);
  const sph = face(new THREE.SphereGeometry(r, 10, 8).scale(0.86, 0.9, 1.1));
  const p = sph.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.62 * r));
  const jaw = face(new THREE.BoxGeometry(r * 1.1, r * 0.32, r * 0.7, 2, 1, 1).translate(0, -0.58 * r, 0.5 * r));
  return merge([part(sph, 'skull', true), part(jitter(jaw, r * 0.1, 5), 'bone')]);
}

function ribcage() {
  const parts = [part(new THREE.CylinderGeometry(0.024 * B, 0.026 * B, 0.42 * B, 5).rotateX(Math.PI / 2).translate(0, 0.012 * B, 0), 'bone')];
  for (let i = 0; i < 6; i++) {
    const z = (-0.17 + i * 0.066) * B, w = (0.135 - Math.abs(i - 2.2) * 0.012) * B, h = (0.115 - Math.abs(i - 2.5) * 0.01) * B;
    for (const s of [-1, 1]) {
      parts.push(tube([[0, 0.015 * B, z], [s * w * 0.55, h, z + 0.01 * B], [s * w, h * 0.55, z + 0.02 * B], [s * w * 1.02, 0.008 * B, z + 0.035 * B]], 0.012 * B, 'bone'));
    }
  }
  return merge(parts);
}

function pelvis() {
  const wing = (s) => part(jitter(new THREE.IcosahedronGeometry(0.09 * B, 1).scale(1, 0.35, 0.78).rotateZ(s * 0.5).translate(s * 0.075 * B, 0.03 * B, 0), 0.012 * B, 2), 'bone');
  return merge([wing(-1), wing(1), part(new THREE.IcosahedronGeometry(0.05 * B, 0).translate(0, 0.02 * B, -0.04 * B), 'bone')]);
}

function cap() {
  const r = 0.13;
  const crown = new THREE.SphereGeometry(r, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.75, 1.12);
  const brim = new THREE.CylinderGeometry(r * 0.85, r * 0.9, 0.014, 8).scale(1, 1, 1.25).translate(0, 0.007, r * 0.75);
  return merge([part(jitter(crown, 0.012, 3), 'cloth'), part(brim, 'cloth')]);
}

/** A crumpled sheet (cloth, rag, newspaper): a few centimetres of folds over the road. */
function sheet(w, l, segW, segL, fold, cell, k) {
  const g = new THREE.PlaneGeometry(w, l, segW, segL).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, fold * (0.6 + hash(x, 0, z, k) * 1.6 + 0.5 * Math.sin(x * 9 + k) * Math.cos(z * 7 - k)));
  }
  return part(g, cell);
}

function bottle() {
  const pts = [[0, 0], [0.07, 0], [0.078, 0.025], [0.078, 0.24], [0.036, 0.31], [0.026, 0.39], [0.03, 0.41], [0, 0.41]].map(([x, y]) => new THREE.Vector2(x, y));
  return part(new THREE.LatheGeometry(pts, 7).translate(0, -0.2, 0).rotateZ(Math.PI / 2), 'glass');
}

function bag(r, cell, k) {
  const body = jitter(new THREE.IcosahedronGeometry(r, 1).scale(1, 0.55, 1.15), r * 0.25, k);
  const knot = new THREE.ConeGeometry(r * 0.18, r * 0.45, 5).rotateX(Math.PI / 2).translate(0, r * 0.15, r * 1.25);
  return merge([part(body, cell), part(jitter(knot, r * 0.05, k + 1), cell)]);
}

function box() {
  const g = new THREE.BoxGeometry(0.62, 0.42, 0.5, 2, 2, 2);
  const p = g.attributes.position;
  // the lid caves in
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.1 && Math.abs(p.getX(i)) < 0.2 && Math.abs(p.getZ(i)) < 0.2) p.setY(i, p.getY(i) - 0.08);
  return part(jitter(g, 0.04, 4), 'card');
}

function suitcase() {
  const body = jitter(new THREE.BoxGeometry(0.72, 0.24, 0.5, 2, 1, 2), 0.012, 6);
  const handle = new THREE.TorusGeometry(0.08, 0.018, 4, 8, Math.PI).rotateX(-Math.PI / 2).translate(0, 0.02, 0.25);
  return merge([part(body, 'leather'), part(handle, 'metal')]);
}

function tire() {
  const t = jitter(new THREE.TorusGeometry(0.34, 0.13, 6, 14).rotateX(Math.PI / 2), 0.02, 8);
  const rim = new THREE.CylinderGeometry(0.21, 0.21, 0.1, 10).translate(0, -0.02, 0);
  return merge([part(t, 'rubber'), part(rim, 'metal')]);
}

function chunk(r, cell, k, sy = 0.55) {
  return part(jitter(new THREE.DodecahedronGeometry(r, 0).scale(1.2, sy, 1), r * 0.3, k), cell);
}

function rebar() {
  return merge([
    chunk(0.3, 'conc', 21),
    tube([[0.05, 0, 0], [0.1, 0.25, 0.08], [0.06, 0.5, 0.26], [-0.05, 0.6, 0.48]], 0.018, 'rust', 8),
    tube([[-0.08, 0, -0.04], [-0.16, 0.22, -0.04], [-0.3, 0.36, 0.1]], 0.016, 'rust', 6),
  ]);
}

function rubble() {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3, d = 0.1 + (i % 3) * 0.12, r = 0.07 + (i % 2) * 0.06;
    parts.push(part(jitter(new THREE.IcosahedronGeometry(r, 0).scale(1, 0.6, 1).translate(Math.cos(a) * d, 0, Math.sin(a) * d), r * 0.3, 30 + i), i % 2 ? 'conc' : 'concDk'));
  }
  return merge(parts);
}

// name: [builder, physics class]
const PIECES = {
  skull: [skull, 'bone'], ribs: [ribcage, 'bone'], pelvis: [pelvis, 'bone'],
  femur: [() => longBone(0.45 * B, 0.05 * B, 1), 'bone'], shin: [() => longBone(0.4 * B, 0.042 * B, 2), 'bone'],
  arm: [() => longBone(0.3 * B, 0.036 * B, 3), 'bone'], forearm: [() => longBone(0.26 * B, 0.03 * B, 4), 'bone'],
  cap: [cap, 'paper'], jacket: [() => sheet(1.0, 0.85, 6, 5, 0.05, 'cloth', 11), 'paper'],
  rag: [() => sheet(0.75, 0.6, 4, 4, 0.04, 'rag', 12), 'paper'], news: [() => sheet(0.66, 0.5, 3, 3, 0.025, 'news', 13), 'paper'],
  paper: [() => part(jitter(new THREE.IcosahedronGeometry(0.12, 1), 0.05, 14), 'paper'), 'light'],
  can: [() => part(jitter(new THREE.CylinderGeometry(0.07, 0.07, 0.25, 8, 1).rotateZ(Math.PI / 2), 0.02, 15), 'can'), 'light'],
  bottle: [bottle, 'light'], bag: [() => bag(0.32, 'bag', 16), 'soft'], sack: [() => bag(0.24, 'sack', 17), 'soft'],
  box: [box, 'light'], suitcase: [suitcase, 'heavy'], tire: [tire, 'rubber'],
  conc: [() => chunk(0.36, 'conc', 18), 'heavy'], conc2: [() => chunk(0.27, 'concDk', 19, 0.7), 'heavy'],
  asph: [() => part(jitter(new THREE.BoxGeometry(1.05, 0.1, 0.72, 3, 1, 2), 0.06, 20, 0.02), 'asph'), 'heavy'],
  brick: [() => part(jitter(new THREE.BoxGeometry(0.34, 0.12, 0.17), 0.015, 22), 'brick'), 'heavy'],
  rebar: [rebar, 'heavy'], rubble: [rubble, 'heavy'],
};

// a courier who never made it, lying on their back, head toward +v: [piece, across, along, turn] (life-size metres)
const SKELETON = [
  ['jacket', 0, 0.3, 0], ['ribs', 0, 0.33, 0], ['skull', 0, 0.72, 0], ['pelvis', 0, 0, 0],
  ['femur', -0.09, -0.25, 0.08], ['femur', 0.09, -0.25, -0.08], ['shin', -0.11, -0.68, 0.03], ['shin', 0.11, -0.68, -0.05],
  ['arm', -0.22, 0.36, 0.25], ['arm', 0.22, 0.36, -0.2], ['forearm', -0.29, 0.07, 0.1], ['forearm', 0.3, 0.07, -0.15],
  ['cap', 0.26, 0.92, 0.7],
];
const LOOSE_BONES = ['skull', 'skull', 'femur', 'femur', 'shin', 'shin', 'arm', 'forearm', 'pelvis', 'ribs'];
const TRASH = ['bag', 'bag', 'bag', 'bag', 'sack', 'sack', 'box', 'box', 'suitcase', 'tire', 'news', 'news', 'paper', 'paper', 'can', 'can', 'bottle', 'rag', 'jacket'];
const SMALL_TRASH = ['news', 'paper', 'can', 'can', 'bottle', 'bag', 'sack', 'box', 'rag', 'tire'];
const RUBBLE = ['conc', 'conc', 'conc2', 'conc2', 'asph', 'brick', 'brick', 'rebar', 'rubble', 'rubble'];

export class Litter {
  constructor(scene) {
    const mat = new THREE.MeshLambertMaterial({ map: atlasTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
    toonify(mat, { weather: false }); // pieces fly about; world-space moss would swim over them
    this.mat = mat;
    this.geos = {};
    const built = Object.entries(PIECES).map(([name, [make]]) => [name, make()]);
    const verts = built.reduce((n, [, g]) => n + g.attributes.position.count, 0);
    this.mesh = new THREE.BatchedMesh(1600, verts, 0, mat);
    for (const [name, g] of built) {
      g.computeBoundingBox();
      const bb = g.boundingBox;
      this.geos[name] = {
        id: this.mesh.addGeometry(g), cls: CLS[PIECES[name][1]],
        // resting height of its centre, and a hit radius from its footprint
        base: -bb.min.y + 0.012, r: Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.4,
      };
    }
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; // each piece is culled on its own
    this.mesh.sortObjects = false;
    this.mesh.layers.enable(LITTER_LAYER);
    scene.add(this.mesh);
    this.pieces = [];
    this.active = new Set();
    this.F = {};
    this.M = new THREE.Matrix4();
    this.Q = new THREE.Quaternion();
    this.E = new THREE.Euler(0, 0, 0, 'YXZ');
    this.S = new THREE.Vector3(1, 1, 1);
    this.T = new THREE.Vector3();
    this.col = new THREE.Color();
    this.hits = [];
    this.t = 0;
  }

  /** Lay out the whole level: 5-6 heaps of the dead and 5-6 trash heaps spread along the route,
   * with smaller scatterings of bones, trash and rubble between them. */
  setLevel(L) {
    this.clear();
    this.L = L;
    const R = mulberry32((L.seed * 31337 + 0x51f) >>> 0);
    const rand = (a, b) => a + R() * (b - a);
    const int = (a, b) => Math.floor(rand(a, b + 1));
    const pick = (list) => list[Math.floor(R() * list.length)];
    const F = this.F;
    const S0 = 110, S1 = L.rampDownS - 70;
    const spots = [];
    const ok = (s, x, rad) => {
      if (s - rad < S0 || s + rad > S1) return false;
      for (const ds of [-rad, 0, rad]) {
        const t = frameAt(L, s + ds, F).type;
        if (t === SEC.RAMP_UP || t === SEC.RAMP_DOWN) return false;
      }
      if ([...L.gaps, ...L.edges].some((g) => s + rad > g.s0 - 6 && s - rad < g.s1 + 6)) return false;
      if (L.hazards.some((h) => Math.abs(h.s - s) < rad + h.hl + 1 && Math.abs(h.x - x) < rad + h.hw + 0.8)) return false;
      if (spots.some((c) => Math.abs(c.s - s) < rad + c.rad + 4)) return false;
      return true;
    };
    const find = (a, b, rad) => {
      for (let i = 0; i < 30; i++) {
        const s = rand(a, b);
        const half = frameAt(L, s, F).half;
        const x = rand(-1, 1) * Math.max(0, half - rad * 0.6 - 0.5);
        if (ok(s, x, rad)) { spots.push({ s, x, rad }); return { s, x }; }
      }
      return null;
    };
    const out = [];
    const put = (name, s, x, yaw, o = {}) => out.push({ name, s, x, yaw, h: o.h || 0, tx: o.tx || 0, tz: o.tz || 0 });
    const skeleton = (s, x, yaw, mess) => {
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      for (const [n, u, v, turn] of SKELETON) {
        if (R() < mess * 0.35) continue; // carried off
        const du = u * B + rand(-1, 1) * mess * 0.3, dv = v * B + rand(-1, 1) * mess * 0.3;
        put(n, s + du * sy + dv * cy, x + du * cy - dv * sy, yaw + turn + rand(-1, 1) * mess * 0.6);
      }
    };
    // a heap: pieces thrown around a centre, stacked higher toward the middle and tipped every which way
    const heap = (s, x, rad, n, list, tall) => {
      for (let i = 0; i < n; i++) {
        const a = R() * 6.28, d = Math.sqrt(R()) * rad, k = Math.max(0, 1 - d / rad);
        const lift = k * tall * rand(0.4, 1);
        put(pick(list), s + Math.sin(a) * d, x + Math.cos(a) * d, rand(-3.14, 3.14),
          { h: lift, tx: lift > 0.05 ? rand(-0.6, 0.6) : 0, tz: lift > 0.05 ? rand(-0.6, 0.6) : 0 });
      }
    };
    const N = int(5, 6), span = (S1 - S0) / N;
    for (let i = 0; i < N; i++) {
      // the dead
      const b = find(S0 + span * (i + 0.1), S0 + span * (i + 0.5), 4);
      if (b) {
        const nSk = int(3, 5);
        for (let k = 0; k < nSk; k++) {
          const a = R() * 6.28, d = rand(0.8, 2.8);
          skeleton(b.s + Math.sin(a) * d, b.x + Math.cos(a) * d, R() * 6.28, rand(0.1, 0.6));
        }
        heap(b.s, b.x, 2, int(18, 28), LOOSE_BONES, 0.5);
        heap(b.s, b.x, 3.2, int(1, 3), ['cap', 'jacket', 'rag'], 0);
      }
      // trash
      const t = find(S0 + span * (i + 0.55), S0 + span * (i + 0.95), 3.5);
      if (t) {
        heap(t.s, t.x, 2.8, int(24, 38), TRASH, 0.5);
        heap(t.s, t.x, 4, int(4, 8), ['news', 'paper', 'can', 'bottle'], 0);
      }
    }
    for (let i = int(8, 11); i > 0; i--) {
      const p = find(S0, S1, 1.6);
      if (!p) continue;
      if (R() < 0.65) skeleton(p.s, p.x, R() * 6.28, rand(0, 0.5));
      else heap(p.s, p.x, 1, int(2, 5), LOOSE_BONES, 0.15);
    }
    for (let i = int(10, 14); i > 0; i--) {
      const p = find(S0, S1, 1.3);
      if (p) heap(p.s, p.x, 1.2, int(2, 6), SMALL_TRASH, 0.2);
    }
    for (let i = int(8, 12); i > 0; i--) {
      const p = find(S0, S1, 1.5);
      if (p) heap(p.s, p.x, 1.5, int(3, 7), RUBBLE, 0.1);
    }
    out.sort((a, b) => a.s - b.s);
    for (const o of out) {
      const half = frameAt(L, o.s, F).half;
      if (Math.abs(o.x) > half - 0.35 || o.s < S0 - 5 || o.s > S1 + 5) continue;
      const G = this.geos[o.name];
      const p = {
        name: o.name, cls: G.cls, r: G.r, base: G.base, L,
        s: o.s, x: o.x, h: o.h, yaw: o.yaw, tx: o.tx, tz: o.tz,
        vs: 0, vx: 0, vh: 0, wy: 0, wt: 0, wr: 0, cool: 0, seed: R() * 6.28,
      };
      p.id = this.mesh.addInstance(G.id);
      const tint = rand(0.82, 1.08);
      this.mesh.setColorAt(p.id, this.col.setRGB(tint, tint * rand(0.97, 1.02), tint));
      this.place(p);
      this.pieces.push(p);
    }
  }

  place(p) {
    const F = frameAt(this.L, p.s, this.F);
    this.T.copy(F.pos).addScaledVector(F.right, p.x);
    this.T.y += p.base + p.h;
    this.E.set(p.tx, F.heading + p.yaw, p.tz);
    this.Q.setFromEuler(this.E);
    this.mesh.setMatrixAt(p.id, this.M.compose(this.T, this.Q, this.S));
  }

  /** Throw a piece: strength 1 for a direct hit, less for the wake of a bike passing close by. */
  kick(p, P, dx, strength) {
    const c = p.cls, v = P.v;
    const k = Math.min(1.2, v / 25) * c.kick * strength;
    if (k < 0.04) return;
    const sgn = Math.sign(dx) || (Math.random() < 0.5 ? -1 : 1);
    const R = Math.random;
    // struck by the front wheel: flicked on ahead at close to the bike's own speed
    p.vs = v * (0.55 + R() * 0.4) * c.carry * strength;
    p.vx = sgn * (1.2 + R() * 3.4) * k + (P.xdot || 0) * 0.3;
    p.vh = (1.6 + R() * 3.4) * k * c.lift;
    p.wy = (R() - 0.5) * 14 * k;
    p.wt = (R() - 0.5) * 20 * k * c.spin;
    p.wr = (R() - 0.5) * 20 * k * c.spin;
    p.cool = 0.5;
    this.active.add(p);
    if (strength > 0.9) this.hits.push(p);
  }

  /** Hit-test against the bike and fly whatever was hit. Returns pieces hit hard this frame. */
  update(dt, P) {
    this.t += dt;
    this.hits.length = 0;
    if (!this.L) return this.hits;
    const onRoad = !P.falling && (P.yAir || 0) < 0.5;
    if (onRoad && P.v >= 2) {
      // pieces are sorted by s: jump to the ones around the bike
      const list = this.pieces;
      let lo = 0, hi = list.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].s < P.s - 6) lo = m + 1; else hi = m; }
      for (let i = lo; i < list.length && list[i].s < P.s + 6; i++) {
        const p = list[i];
        const ds = p.s - P.s;
        if (ds < -1.1 || ds > 1.3 || p.cool > 0 || p.h > 0.9) continue;
        const dx = p.x - P.x, ax = Math.abs(dx);
        if (ax < 0.42 + p.r) this.kick(p, P, dx, 1);
        else if (ax < 1.5 + p.r && P.v > 10 && p.cls.wake) this.kick(p, P, dx, p.cls.wake);
      }
    }
    for (const p of this.active) {
      const c = p.cls;
      p.cool -= dt;
      if (p.h > 0 || p.vh > 0) {
        p.vh -= c.grav * dt;
        const air = Math.exp(-c.drag * dt);
        p.vs *= air;
        p.vx *= air;
        p.tx += p.wt * dt;
        p.tz += p.wr * dt;
        if (c.flutter) {
          // sheets see-saw down instead of dropping
          p.vx += Math.sin(this.t * 5 + p.seed) * 4 * dt;
          p.tz = Math.sin(this.t * 6 + p.seed) * 0.7 + p.wr * 0.05;
          if (p.vh < -1.4) p.vh = -1.4;
        }
      }
      p.s += p.vs * dt;
      p.x += p.vx * dt;
      p.h += p.vh * dt;
      p.yaw += p.wy * dt;
      if (p.h <= 0) {
        p.h = 0;
        if (p.vh < -1.2) {
          p.vh = -p.vh * c.bounce;
          p.wt *= 0.6;
          p.wr *= 0.6;
        } else {
          p.vh = 0;
          const f = Math.exp(-c.fric * dt);
          p.vs *= f;
          p.vx *= f;
          p.wy *= f;
          p.wt = p.wr = 0;
          // settle the right way up or upside down
          const flat = (a) => Math.round(a / Math.PI) * Math.PI;
          p.tx += (flat(p.tx) - p.tx) * Math.min(1, dt * 14);
          p.tz += (flat(p.tz) - p.tz) * Math.min(1, dt * 14);
          if (Math.abs(p.vs) + Math.abs(p.vx) < 0.05 && Math.abs(flat(p.tx) - p.tx) + Math.abs(flat(p.tz) - p.tz) < 0.01) {
            p.vs = p.vx = 0;
            this.active.delete(p);
          }
        }
      }
      // the barriers keep it on the deck
      const F = frameAt(this.L, p.s, this.F);
      const lim = F.half - 0.2 - p.r * 0.5;
      if (Math.abs(p.x) > lim) { p.x = Math.sign(p.x) * lim; p.vx *= -0.35; }
      this.place(p);
    }
    // keep the list sorted for the hit search: settled pieces move a little at most
    if (this.active.size) this.pieces.sort((a, b) => a.s - b.s);
    return this.hits;
  }

  clear() {
    for (const p of this.pieces) this.mesh.deleteInstance(p.id);
    this.pieces = [];
    this.active.clear();
    this.L = null;
  }
}
