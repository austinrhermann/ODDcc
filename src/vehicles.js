import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonify } from './materials.js';
import { WRECK_SCALE } from './track.js';
import { mulberry32 } from './rng.js';
import { bristles, blob, shape, dry, streaks, jitter } from './litter.js';

// The abandoned traffic, after the cars in REF cars_Highway: 80s saloons, an estate, a hatchback,
// muscle coupes, a camper van, a compact pickup, a flatbed, a rollback and a cab-over box truck.
// Built from extruded side profiles (with wheel arches), jittered and faceted so the edges read
// hand-made, and painted with brushwork: weathered paint, rust, grime and moss creeping up from
// the road. No badges or makers' marks. All vehicles share one atlas and one material.
// Every model is long along +z (nose at +z), wide along x, sitting on y = 0.

const COLS = 8, ROWS = 5, CELL = 128;

// abandoned paint, a little faded: from the REF photos
const PAINTS = {
  silver: '#9a9c98', grey: '#5f6163', black: '#2b2b2c', white: '#d4cfc2', cream: '#c9bb96', beige: '#ad9873',
  lightblue: '#8ea2ae', blue: '#33507a', red: '#a63b2d', maroon: '#6a2c27', orange: '#b45a2b', sage: '#878b70', teal: '#3d7d79',
};
const MOSS = ['#4b4a28', '#6d6530', '#2b2f22', '#7a6b32'];
const RUST = ['#7a3a22', '#a5552c', '#55291a'];

function fill(g, col) { g.globalAlpha = 1; g.fillStyle = col; g.fillRect(0, 0, CELL, CELL); }
function shade(hex, k) { return '#' + new THREE.Color(hex).multiplyScalar(k).getHexString(); }

/** Rough dark brush along the swatch edge: every face it's mapped on gets an inked outline. */
function ink(g, R, a = 0.75) {
  const e = [[3, 3], [125, 4], [124, 125], [4, 124], [3, 3]];
  for (let i = 0; i < 4; i++) bristles(g, R, [e[i], [(e[i][0] + e[i + 1][0]) / 2 + (R() - 0.5) * 4, (e[i][1] + e[i + 1][1]) / 2 + (R() - 0.5) * 4], e[i + 1]], 5, '#1b1c19', a);
}

/** Dirt splashed up from the road, rust breaking through and moss creeping over the paint. */
function weather(g, R, rust = 1, moss = 1) {
  for (let i = 0; i < 10; i++) bristles(g, R, [[R() * 128, 128], [R() * 128, 104 - R() * 20]], 6 + R() * 8, '#4e4636', 0.35 + R() * 0.3);
  for (let i = 0; i < Math.round(3 * rust); i++) {
    const x = 10 + R() * 108, y = 70 + R() * 50;
    blob(g, R, x, y, 6 + R() * 10, 4 + R() * 7, RUST[i % 3], R() * 3, 0.85);
    blob(g, R, x, y, 3 + R() * 4, 2 + R() * 3, RUST[2], 0, 0.9);
  }
  for (let i = 0; i < Math.round(4 * moss); i++) {
    const x = R() * 128, y = R() < 0.6 ? 100 + R() * 28 : R() * 30;
    blob(g, R, x, y, 7 + R() * 12, 5 + R() * 8, MOSS[i % 4], R() * 3, 0.9);
  }
  for (let i = 0; i < 5; i++) bristles(g, R, [[R() * 128, R() * 128], [R() * 128, R() * 128]], 1.2, '#e0dccf', 0.35);
}

function bodySwatch(col) {
  return (g, R) => {
    fill(g, col);
    streaks(g, R, 10, [shade(col, 1.15), shade(col, 0.82), col], [6, 14], 0, [0.35, 0.6]);
    bristles(g, R, [[0, 46], [128, 44]], 3, shade(col, 1.25), 0.6);
    for (const x of [52, 80]) bristles(g, R, [[x, 40], [x + 1, 108]], 1.6, shade(col, 0.5), 0.7);
    weather(g, R);
    ink(g, R);
  };
}

/** Window band: glass between pillars in the body colour, with the roof edge and sill. */
function cabinSwatch(col) {
  return (g, R) => {
    fill(g, col);
    shape(g, R, [[14, 20], [58, 18], [58, 108], [16, 110]], '#1e2622', 3);
    shape(g, R, [[70, 18], [114, 20], [112, 108], [70, 110]], '#1e2622', 3);
    for (const [a, b] of [[18, 60], [72, 112]]) {
      bristles(g, R, [[a + 4, 30], [b - 10, 90]], 5, '#46554f', 0.55);
      bristles(g, R, [[a + 12, 26], [b - 2, 70]], 2, '#6b7a72', 0.45);
    }
    // a crazed pane or two
    for (let i = 0; i < 3; i++) {
      const x = 20 + R() * 90, y = 30 + R() * 60;
      for (let k = 0; k < 4; k++) bristles(g, R, [[x, y], [x + (R() - 0.5) * 40, y + (R() - 0.5) * 40]], 1, '#9aa59f', 0.6);
    }
    for (let i = 0; i < 3; i++) blob(g, R, R() < 0.5 ? 16 + R() * 10 : 104 + R() * 10, 96 + R() * 14, 8 + R() * 6, 5 + R() * 5, MOSS[i % 4], 0, 0.85);
    ink(g, R);
  };
}

const SWATCH = {};
for (const [k, c] of Object.entries(PAINTS)) { SWATCH[`b_${k}`] = bodySwatch(c); SWATCH[`c_${k}`] = cabinSwatch(c); }
Object.assign(SWATCH, {
  // a wheel seen side-on, with the tread around it
  tire(g, R) {
    fill(g, '#1d1e1c');
    blob(g, R, 64, 64, 36, 36, '#787c7a');
    blob(g, R, 64, 64, 26, 26, '#4c4f4e');
    for (let i = 0; i < 5; i++) { const a = i * 1.2566; blob(g, R, 64 + Math.cos(a) * 15, 64 + Math.sin(a) * 15, 3, 3, '#a2a5a2'); }
    blob(g, R, 50, 80, 14, 9, RUST[0], 0.5, 0.7);
    for (let x = 4; x < 128; x += 11) bristles(g, R, [[x, 0], [x + 4, 10]], 3, '#3a3b37', 0.8);
  },
  chrome(g, R) { fill(g, '#9fa3a1'); streaks(g, R, 10, ['#d6d8d4', '#5d605e', RUST[0]], [3, 9], 0); ink(g, R, 0.5); },
  trim(g, R) { fill(g, '#262624'); streaks(g, R, 8, ['#3d3d39', '#161615'], [3, 9], 0); weather(g, R, 0.3, 0.6); },
  head(g, R) { fill(g, '#cfc9ac'); streaks(g, R, 6, ['#8f8a74', '#ece6c8'], [3, 8], 0.6); ink(g, R, 0.9); },
  tail(g, R) { fill(g, '#7c241c'); streaks(g, R, 5, ['#a8382a', '#4a1611'], [3, 8], 0); ink(g, R, 0.9); },
  grille(g, R) {
    fill(g, '#1d1e1c');
    for (let y = 16; y < 120; y += 16) bristles(g, R, [[6, y], [122, y]], 5, '#6b6e6b', 0.8);
    ink(g, R, 0.9);
  },
  deck(g, R) {
    fill(g, '#8d918e');
    for (let x = 0; x < 128; x += 16) bristles(g, R, [[x, 0], [x, 128]], 2, '#5c605d', 0.8);
    weather(g, R, 1.5, 1.2);
  },
  wood(g, R) {
    fill(g, '#6e5a42');
    for (let x = 0; x < 128; x += 18) bristles(g, R, [[x, 0], [x + 2, 128]], 3, '#3e3226', 0.9);
    streaks(g, R, 8, ['#86704f', '#54432f'], [3, 8], 1.57);
    weather(g, R, 0.2, 1.5);
  },
  box(g, R) {
    fill(g, '#cdc8ba');
    for (let x = 6; x < 128; x += 10) bristles(g, R, [[x, 2], [x, 126]], 2.5, '#9f9a8d', 0.7);
    for (let i = 0; i < 8; i++) { const x = R() * 128; bristles(g, R, [[x, 6], [x + 2, 40 + R() * 70]], 3 + R() * 4, RUST[i % 3], 0.5); }
    weather(g, R, 1, 1.2);
    ink(g, R);
  },
  rust(g, R) { fill(g, '#3a2a22'); streaks(g, R, 12, RUST, [3, 9], 0); },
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
});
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
    SWATCH[name](g, mulberry32(5000 + i * 131));
    g.restore();
  });
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}

function cellRect(name) {
  const i = CELLS.indexOf(name), m = 6 / CELL;
  const c = i % COLS, r = Math.floor(i / COLS);
  return [(c + m) / COLS, 1 - (r + 1 - m) / ROWS, (1 - 2 * m) / COLS, (1 - 2 * m) / ROWS];
}

/** Faceted, non-indexed, box-projected into a swatch; faces that look straight up can take another
 * swatch (the roof of a cabin is paint, not glass). */
function part(geo, cell, topCell = null) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  g.computeVertexNormals();
  g.computeBoundingBox();
  const lo = g.boundingBox.min, sz = g.boundingBox.getSize(new THREE.Vector3()).max(new THREE.Vector3(1e-3, 1e-3, 1e-3));
  const R0 = cellRect(cell), R1 = topCell ? cellRect(topCell) : R0;
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
    n.subVectors(c, b).cross(e.subVectors(a, b)).normalize();
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    const [u0, v0, du, dv] = n.y > 0.9 ? R1 : R0;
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

/** Extrude a side profile ([z, y] points) across the width, centred on x = 0. */
function extrude(pts, width, cell, topCell, k) {
  const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const b = 0.035;
  const g = new THREE.ExtrudeGeometry(sh, { depth: width - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1, curveSegments: 4 });
  g.rotateY(-Math.PI / 2).translate((width - 2 * b) / 2, 0, 0);
  return part(jitter(g, 0.022, k, 0.016), cell, topCell);
}

/** The outline of the lower body: top line rear to front, then back along the sill with arches. */
function bodyOutline(top, floor, wheels, R) {
  const pts = [[top[0][0], floor], ...top, [top[top.length - 1][0], floor]];
  const ar = R + 0.07;
  for (const wz of [...wheels].sort((p, q) => q - p)) {
    const a0 = Math.asin(THREE.MathUtils.clamp((floor - R) / ar, -1, 1));
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (Math.PI - 2 * a0) * (i / 6);
      pts.push([wz + ar * Math.cos(a), R + ar * Math.sin(a)]);
    }
  }
  return pts;
}

const boxAt = (w, h, d, x, y, z, cell, k = 0, topCell = null) =>
  part(jitter(new THREE.BoxGeometry(w, h, d).translate(x, y, z), 0.012, 40 + k), cell, topCell);

function wheels(list, R, tw, out) {
  for (const [x, z] of list) out.push(part(jitter(new THREE.CylinderGeometry(R, R, tw, 12, 1).rotateZ(Math.PI / 2).translate(x, R, z), 0.012, 60), 'tire'));
}

// side profiles, front at +z; numbers from the REF photos at real scale (metres)
const TYPES = {
  sedan: {
    L: 4.6, W: 1.74, R: 0.31, floor: 0.36, axles: [-1.38, 1.42], paints: ['silver', 'grey', 'lightblue', 'beige', 'black', 'maroon'],
    top: [[-2.3, 0.82], [-1.3, 0.9], [1.05, 0.88], [2.24, 0.78], [2.3, 0.6]],
    cabin: [[-1.32, 0.86], [-0.95, 1.38], [0.42, 1.4], [1.1, 0.87]], cabW: 1.5, lamp: 0.66,
  },
  wagon: {
    L: 4.75, W: 1.76, R: 0.31, floor: 0.36, axles: [-1.4, 1.45], paints: ['maroon', 'white', 'blue', 'beige'],
    top: [[-2.37, 0.84], [1.1, 0.9], [2.3, 0.8], [2.37, 0.6]],
    cabin: [[-2.34, 0.86], [-2.26, 1.42], [0.45, 1.44], [1.13, 0.88]], cabW: 1.52, lamp: 0.68, rack: true,
  },
  hatch: {
    L: 3.9, W: 1.64, R: 0.29, floor: 0.34, axles: [-1.22, 1.24], paints: ['white', 'blue', 'red', 'lightblue'],
    top: [[-1.95, 0.84], [1.22, 0.86], [1.9, 0.78], [1.95, 0.6]],
    cabin: [[-1.92, 0.84], [-1.74, 1.38], [0.32, 1.4], [0.98, 0.87]], cabW: 1.42, lamp: 0.66,
  },
  coupe: {
    L: 4.85, W: 1.82, R: 0.32, floor: 0.34, axles: [-1.45, 1.42], paints: ['orange', 'black', 'sage', 'red'],
    top: [[-2.42, 0.82], [0.95, 0.82], [2.36, 0.72], [2.42, 0.56]],
    cabin: [[-1.8, 0.8], [-1.0, 1.26], [0.15, 1.28], [0.92, 0.82]], cabW: 1.5, lamp: 0.62, scoop: true,
  },
  van: {
    L: 4.6, W: 1.84, R: 0.34, floor: 0.4, axles: [-1.5, 1.45], paints: ['white', 'cream', 'teal', 'white'],
    top: [[-2.3, 1.08], [2.24, 1.08], [2.33, 0.75]],
    cabin: [[-2.3, 1.04], [-2.27, 1.93], [1.95, 1.95], [2.3, 1.45], [2.33, 1.04]], cabW: 1.8, lamp: 0.74, rack: true,
  },
  pickup: {
    L: 4.6, W: 1.7, R: 0.33, floor: 0.42, axles: [-1.45, 1.45], paints: ['red', 'white', 'blue', 'red'],
    top: [[-2.3, 0.98], [0.95, 0.99], [2.22, 0.92], [2.3, 0.62]],
    cabin: [[-0.8, 0.96], [-0.74, 1.62], [0.25, 1.63], [0.92, 0.98]], cabW: 1.5, lamp: 0.75, bed: [-2.22, -0.88],
  },
  flatbed: {
    L: 6.6, W: 2.0, R: 0.4, floor: 0.55, axles: [-1.7, 2.45], dual: true, paints: ['red', 'orange', 'white'],
    top: [[0.75, 1.2], [1.8, 1.22], [2.45, 1.18], [3.25, 1.06], [3.3, 0.62]], start: 0.75,
    cabin: [[0.78, 1.18], [0.85, 2.0], [1.85, 2.02], [2.38, 1.2]], cabW: 1.8, lamp: 0.85, deck: 'wood',
  },
  rollback: {
    L: 7.2, W: 2.1, R: 0.42, floor: 0.58, axles: [-1.9, 2.75], dual: true, paints: ['white', 'red', 'cream'],
    top: [[1.0, 1.24], [2.0, 1.26], [2.7, 1.2], [3.55, 1.08], [3.6, 0.64]], start: 1.0,
    cabin: [[1.03, 1.22], [1.1, 2.06], [2.1, 2.08], [2.65, 1.24]], cabW: 1.85, lamp: 0.88, deck: 'deck', tilt: 0.11,
  },
  boxtruck: {
    L: 7.4, W: 2.36, R: 0.48, floor: 0.62, axles: [-2.3, 2.85], dual: true, paints: ['blue', 'beige', 'red', 'white'],
    top: [[2.0, 1.75], [3.68, 1.75], [3.7, 0.7]], start: 2.0,
    cabin: [[2.02, 1.7], [2.02, 2.72], [3.6, 2.74], [3.7, 1.7]], cabW: 2.3, lamp: 1.0, box: true,
  },
};

const cache = new Map();
/** One vehicle as a single faceted geometry with atlas UVs, cached per type and paint. */
export function vehicleGeometry(type, paint) {
  const key = `${type}/${paint}`;
  if (cache.has(key)) return cache.get(key);
  const T = TYPES[type];
  const { L, W, R, floor } = T;
  const body = `b_${paint}`, cab = `c_${paint}`;
  const parts = [];
  const z0 = T.start ?? -L / 2, zf = T.top[T.top.length - 1][0];
  const axles = T.axles.filter((z) => z > z0 + R);
  // lower body (just the cab and bonnet on the trucks)
  parts.push(extrude(bodyOutline(T.top, floor, axles, R), W, body, null, 1));
  parts.push(extrude(T.cabin, T.cabW, cab, body, 2));
  // nose: grille, lamps and bumper; tail lamps and bumper
  const ly = T.lamp, old = type === 'coupe' || type === 'flatbed' || type === 'rollback' || type === 'boxtruck';
  parts.push(boxAt(W * 0.46, 0.2, 0.06, 0, ly, zf + 0.02, 'grille', 1));
  for (const s of [-1, 1]) {
    parts.push(boxAt(0.3, 0.15, 0.06, s * (W / 2 - 0.27), ly, zf + 0.02, 'head', 2));
    if (T.start === undefined) parts.push(boxAt(0.26, 0.16, 0.06, s * (W / 2 - 0.22), T.top[0][1] - 0.14, -L / 2 - 0.03, 'tail', 3));
  }
  parts.push(boxAt(W + 0.06, 0.15, 0.16, 0, floor + 0.08, zf + 0.06, old ? 'chrome' : 'trim', 4));
  parts.push(boxAt(W + 0.06, 0.15, 0.16, 0, floor + 0.08, -L / 2 - 0.05, old ? 'chrome' : 'trim', 5));
  if (T.scoop) parts.push(boxAt(0.55, 0.08, 0.7, 0, 0.84, 1.55, body, 6));
  if (T.bed) parts.push(boxAt(W - 0.2, 0.02, T.bed[1] - T.bed[0], 0, 1.0, (T.bed[0] + T.bed[1]) / 2, 'trim', 7));
  if (T.rack) {
    const top = Math.max(...T.cabin.map((p) => p[1]));
    for (const s of [-1, 1]) parts.push(boxAt(0.05, 0.05, L * 0.5, s * (T.cabW / 2 - 0.08), top + 0.1, -0.2, 'trim', 8));
    for (const z of [-1.2, -0.2, 0.8]) parts.push(boxAt(T.cabW - 0.1, 0.04, 0.05, 0, top + 0.12, z * (L / 4.6), 'trim', 9));
  }
  // trucks: chassis rails behind the cab, then a deck or a box
  if (T.start !== undefined) {
    parts.push(boxAt(W * 0.55, 0.26, L - (L / 2 - T.start) - 0.2, 0, floor + 0.1, (-L / 2 + T.start) / 2, 'rust', 10));
    if (T.deck) {
      const len = L / 2 + T.start - 0.1, dz = (-L / 2 + T.start - 0.1) / 2;
      const deck = new THREE.BoxGeometry(W + 0.2, 0.12, len, 2, 1, 2).translate(0, 0, -len / 2).rotateX(-(T.tilt || 0)).translate(0, floor + 0.5, dz + len / 2);
      parts.push(part(jitter(deck, 0.015, 11), T.deck));
      if (!T.tilt) for (const s of [-1, 1]) parts.push(boxAt(0.06, 0.3, len, s * (W / 2 + 0.07), floor + 0.71, dz, 'deck', 12));
      parts.push(boxAt(W, 0.7, 0.08, 0, floor + 0.9, T.start - 0.12, 'chrome', 13));
    }
    if (T.box) {
      const len = L / 2 + T.start - 0.15;
      parts.push(boxAt(W + 0.04, 2.45, len, 0, floor + 0.3 + 1.225, (-L / 2 + T.start - 0.15) / 2, 'box', 14, 'box'));
    }
    for (const s of [-1, 1]) parts.push(boxAt(0.22, 0.14, 0.06, s * (W / 2 - 0.2), floor + 0.32, -L / 2 + 0.02, 'tail', 15));
  }
  const ws = [];
  const tw = 0.22, inset = W / 2 - tw / 2 - 0.02;
  for (const z of T.axles) {
    for (const s of [-1, 1]) {
      ws.push([s * inset, z]);
      if (T.dual && z < 0) ws.push([s * (inset - tw - 0.02), z]);
    }
  }
  wheels(ws, R, tw, parts);
  // built at the REF photos' real size, then scaled up so the wrecks read big against the bike
  const geo = mergeGeometries(parts, false).scale(WRECK_SCALE, WRECK_SCALE, WRECK_SCALE);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData = { type, paint, height: geo.boundingBox.max.y, L: L * WRECK_SCALE, W: W * WRECK_SCALE };
  cache.set(key, geo);
  return geo;
}

let mat = null;
export function vehicleMaterial() {
  if (mat) return mat;
  mat = toonify(new THREE.MeshLambertMaterial({ map: atlasTexture(), alphaTest: 0.5, side: THREE.DoubleSide }));
  return mat;
}

/** Which of the REF vehicles stands in for a hazard's size class; ramps need a low roof. */
const CLASSES = {
  car_sedan: { sedan: 4, wagon: 2, hatch: 2, coupe: 2 },
  car_suv: { van: 1, pickup: 1 },
  truck: { boxtruck: 2, flatbed: 1, rollback: 1 },
};
const RAMP = { car_sedan: { sedan: 1, wagon: 1 }, car_suv: { pickup: 1 }, truck: { flatbed: 1 } };
export function pickVehicle(model, rand, ramp = false) {
  const w = (ramp ? RAMP : CLASSES)[model] || CLASSES.car_sedan;
  let t = rand() * Object.values(w).reduce((a, b) => a + b, 0), type = Object.keys(w)[0];
  for (const [k, v] of Object.entries(w)) { if ((t -= v) < 0) { type = k; break; } }
  const ps = TYPES[type].paints;
  return { type, paint: ps[Math.floor(rand() * ps.length)] };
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
