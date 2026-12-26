import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { frameAt, SEC, SHOULDER } from './track.js';
import { toonify } from './materials.js';
import { mulberry32 } from './rng.js';

// Road litter in 3D: dead couriers' skeletons heaped in piles, trash and rubble. Riding through
// never slows the bike; pieces scatter, tumble and settle instead. Low-poly shapes with jittered,
// faceted silhouettes and brush-painted surfaces (bones in the REF deathscreen.png palette, trash
// after the highway debris in REF cars_Highway), shaded by the toon ramp. They cast shadows from
// the sun and the headlight. Every piece in the level is one BatchedMesh, so one draw call.

export const LITTER_LAYER = 3; // the headlight's shadow pass draws only this layer

const COLS = 8, ROWS = 4, CELL = 128;
// m of route per big heap (one of the dead and one of trash), and per small bundle of each kind
const LITTER_HEAP = 520;
const LITTER_BONES = 45;
const LITTER_TRASH = 32;
const LITTER_RUBBLE = 55;
// under the crossed towers (track.js): what broke off them heaped on the road
const XT_REACH = 22; // m either side of the crossing
const XT_HEAPS = 14; // heaps tried
const LITTER_DENSITY = 0.48; // scales how many heaps of every kind there are (0.8, then 40% fewer)
const LITTER_SCALE = 1.15; // every piece is built this much larger (hit radius and stacking follow)
// these are built this much larger again (the owner's pick from the litter lineup)
const GROW = 1.3;
// big piles of the dead: a heap's radius m and how many bones go on it; and the small piles between
const BONE_HEAP_N = [70, 95];
// how the big heaps lie (the owner's picks D and E of the pile options): swept up against a barrier into a
// long ridge (drift), or a mound with a tail strewn on down the road (spill). Pieces settle on a height
// field: a few drop points are tried and the lowest landing kept, so they fill hollows instead of
// stacking towers, and nothing sits higher than the pile's slope allows at that distance from its crest.
const DRIFT_SHARE = 0.5; // of the big heaps, this share are drifts, the rest spills
const DRIFT_LONG = [2.0, 2.2]; // m, spread along the barrier (bones, trash)
const DRIFT_DEEP = [0.9, 1.0]; // m, spread out from it
const SPILL_CORE = 0.62; // share of a spill in its mound; the rest is the tail
const SPILL_SIG = [0.6, 0.7]; // m, the mound's spread (bones, trash)
const SPILL_TAIL = 6; // m the tail runs on down the road
const PILE_PEAK = { drift: [1.3, 1.5], spill: [1.1, 1.3] }; // m, the highest a heap gets (bones, trash)
const PILE_SLOPE = { drift: 0.9, spill: 0.8 }; // m it drops for every m out from the crest
const PILE_SINK = [0.32, 0.25]; // share of a piece's height pressed into what's under it (bones, trash)
const PILE_TRIES = 3; // drop points tried per piece
const PILE_CELL = 0.1; // m, the height field's cell
const BONE_PILE_N = [10, 16];
const GROWN = new Set(['brick', 'jerry', 'cone', 'drum', 'drumUp', 'can', 'bottle', 'bucket',
  'skull', 'ribs', 'pelvis', 'spine', 'femur', 'shin', 'arm', 'forearm']);
const MAX_PIECES = 12000; // in a level
// The BatchedMesh only holds the pieces near the bike, in slots handed on as it rides: three sends every
// slot's matrix to the GPU whenever one piece moves, and walks them all three times a frame. The most in
// reach at once on any of 90 test routes was 340.
const SLOTS = 768;
// Only pieces this close are drawn (m ahead of and behind the bike): past that they're specks in
// the haze, and on a phone every triangle counts (each piece draws in the sun and headlight shadows too)
const DRAW_AHEAD = 170, DRAW_BEHIND = 30;
// A direct hit throws a piece on ahead at this many times the bike's speed (plus up to 0.25)...
const KICK_AHEAD = 1.2;
// ...and up at this many m/s (plus up to 2.4, scaled by how hard it was hit), high enough to cross the
// handlebar view
const KICK_LIFT = 2.4;
const WASH_ALT = 5; // m: a drone lower than this blows the light litter about
const WASH = 0.55; // how hard its downwash throws a piece, right under it (a front-wheel hit is 1)
const WASH_R = 2.6; // m round the drone the downwash reaches
const BLAST_R = 7; // m round a crashing drone's impact that litter is thrown
const HIT_W = 0.75; // m either side of the bike's line (plus the piece's radius) that counts as a direct hit

const C = {
  bone: '#8d9a92', boneLt: '#b9c3bb', boneDk: '#55625c', socket: '#161b1a',
  acid: '#c3d03a', acidDk: '#7d8a22', olive: '#4b4330',
  paper: '#d9d3c6', paperDk: '#a39d90', ink: '#5f5a52',
  rust: '#8a3b2a', metal: '#6b6f73', card: '#8a6a48', cardDk: '#5d452c', tape: '#c8b48a', glass: '#3d5a45',
  conc: '#bdb6a6', concDk: '#7a7468', asph: '#3e3d3b', asphLt: '#5c5a56', stripe: '#d8d2c0', brick: '#8a4a32', rebar: '#6b3a24',
  rubber: '#232422', rubberLt: '#45463f', leather: '#5a4a34', leatherDk: '#382d20', bag: '#30352f', bagLt: '#4d5449',
  sack: '#cfc9bd', sackDk: '#9d978b',
  wood: '#6e5638', woodDk: '#3c2e1e', drum: '#2f4a63', helmet: '#d8b22c', tarp: '#2c3329',
};

// physics classes: gravity, air drag, bounce, ground friction, how hard a hit throws it, how far
// it's carried on, lift, spin, and how much the bike's wake moves it when it passes close by
const CLS = {
// Everything falls a bit faster than real gravity and barely bounces, so the junk reads as heavy.
  bone: { grav: 14, drag: 0.5, bounce: 0.15, fric: 6.5, kick: 1, carry: 1, lift: 0.85, spin: 0.75, wake: 0.3 },
  paper: { grav: 4.5, drag: 1.5, bounce: 0.05, fric: 5, kick: 1.1, carry: 1, lift: 1.4, spin: 0.6, wake: 0.5, flutter: true },
  light: { grav: 14, drag: 0.45, bounce: 0.2, fric: 3, kick: 1, carry: 1, lift: 0.85, spin: 0.85, wake: 0.2 },
  soft: { grav: 14, drag: 0.8, bounce: 0.05, fric: 8, kick: 0.85, carry: 0.8, lift: 0.65, spin: 0.4, wake: 0.12 },
  rubber: { grav: 14, drag: 0.35, bounce: 0.28, fric: 4, kick: 0.75, carry: 0.8, lift: 0.7, spin: 0.7, wake: 0 },
  heavy: { grav: 14, drag: 0.35, bounce: 0.08, fric: 9, kick: 0.5, carry: 0.6, lift: 0.4, spin: 0.45, wake: 0 },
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
  wood(g, R) {
    fill(g, C.wood);
    for (let y = 4; y < 128; y += 21) bristles(g, R, [[0, y], [128, y + 2]], 3, C.woodDk, 0.9);
    streaks(g, R, 10, ['#8a6e48', '#54412a'], [3, 8], 0, [0.4, 0.7]);
    for (let i = 0; i < 3; i++) blob(g, R, R() * 128, R() * 128, 10, 7, C.olive, R() * 3, 0.5);
  },
  drum(g, R) {
    fill(g, C.drum);
    streaks(g, R, 8, ['#3d5d7a', '#22364a'], [4, 10], 1.57);
    for (let i = 0; i < 6; i++) blob(g, R, R() * 128, R() * 128, 8 + R() * 10, 5 + R() * 8, C.rust, R() * 3, 0.85);
    for (const y of [30, 98]) bristles(g, R, [[0, y], [128, y]], 5, '#1b2a38', 0.8);
  },
  mattress(g, R) {
    fill(g, '#cdc6b5');
    for (let x = 6; x < 128; x += 12) bristles(g, R, [[x, 0], [x, 128]], 3, '#8c9aa6', 0.7);
    for (let i = 0; i < 5; i++) blob(g, R, R() * 128, R() * 128, 14 + R() * 14, 10 + R() * 10, '#86704a', R() * 3, 0.45);
    for (let i = 0; i < 3; i++) blob(g, R, R() * 128, R() * 128, 10, 8, C.olive, R() * 3, 0.55);
  },
  // the orange traffic drum, after the owner's photo: orange and white bands, scuffed and faded
  barrel(g, R) {
    fill(g, '#d2602c');
    for (const y of [26, 77]) bristles(g, R, [[0, y + 12], [128, y + 12]], 22, '#e4ded0', 0.95);
    streaks(g, R, 8, ['#a84a22', '#e8834a', '#4a4440'], [2, 6], 1.57);
    for (let i = 0; i < 4; i++) blob(g, R, R() * 128, R() * 128, 8 + R() * 8, 5 + R() * 6, '#3a3632', R() * 3, 0.35);
  },
  cone(g, R) {
    fill(g, '#c85a26');
    bristles(g, R, [[0, 52], [128, 50]], 16, '#e3dccb', 0.95);
    streaks(g, R, 6, ['#9a4519', '#de7637'], [3, 8], 1.57);
  },
  plastic(g, R) {
    fill(g, '#959383');
    streaks(g, R, 8, ['#b0ae9e', '#6c6a5e'], [3, 9], 0.3);
  },
  screen(g, R) {
    fill(g, '#1f2523');
    bristles(g, R, [[20, 24], [90, 60]], 8, '#3e4a46', 0.6);
    for (let k = 0; k < 4; k++) bristles(g, R, [[60, 64], [60 + (R() - 0.5) * 100, 64 + (R() - 0.5) * 100]], 1.2, '#8d9893', 0.7);
  },
  // the dead couriers' kit: the same yellow as the courier's own helmet and bag
  helmet(g, R) {
    fill(g, C.helmet);
    streaks(g, R, 8, ['#e9c84a', '#9c7f1e'], [3, 8], 0.5);
    for (let i = 0; i < 8; i++) bristles(g, R, [[R() * 128, R() * 128], [R() * 128, R() * 128]], 1.4, '#3a3425', 0.6);
  },
  tarp(g, R) {
    fill(g, C.tarp);
    streaks(g, R, 12, ['#465041', '#191d17'], [3, 9], 0.8, [0.5, 0.8]);
  },
  courier(g, R) {
    fill(g, C.acid);
    streaks(g, R, 8, [C.acidDk, '#d9e25a'], [4, 10], 0.2);
    bristles(g, R, [[0, 40], [128, 42]], 12, '#2a2c26', 0.9);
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
function hash(x, y, z, k) {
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

function crate() {
  const parts = [part(jitter(new THREE.BoxGeometry(0.6, 0.48, 0.6), 0.02, 40), 'wood')];
  for (const z of [-1, 1]) for (const y of [-0.14, 0.14]) parts.push(part(jitter(new THREE.BoxGeometry(0.64, 0.08, 0.03).translate(0, y, z * 0.31), 0.01, 41), 'wood'));
  for (const x of [-1, 1]) parts.push(part(new THREE.BoxGeometry(0.03, 0.08, 0.64).translate(x * 0.31, 0.14, 0), 'wood'));
  return merge(parts);
}


/** An oil drum, dented and rusting through; up = standing on end. */
function drum(up) {
  const parts = [part(jitter(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 12, 3), 0.025, 44), 'drum')];
  for (const y of [-0.15, 0.15]) parts.push(part(new THREE.TorusGeometry(0.295, 0.018, 3, 12).rotateX(Math.PI / 2).translate(0, y, 0), 'drum'));
  const g = merge(parts);
  return up ? g : g.rotateZ(Math.PI / 2);
}


/** An orange traffic drum: a ribbed shell on its black rubber base ring; down = knocked off it. */
function barrel(up) {
  const pts = [[0, 0], [0.27, 0], [0.27, 0.16], [0.255, 0.2], [0.262, 0.36], [0.248, 0.4], [0.255, 0.56], [0.24, 0.6], [0.245, 0.78], [0.22, 0.9], [0.17, 0.93], [0, 0.93]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const parts = [part(jitter(new THREE.LatheGeometry(pts, 10).translate(0, -0.46, 0), 0.015, 61), 'barrel'),
    part(new THREE.BoxGeometry(0.26, 0.07, 0.05).translate(0, 0.5, 0), 'barrel')];
  if (up) parts.push(part(jitter(new THREE.CylinderGeometry(0.43, 0.45, 0.06, 10).translate(0, -0.46, 0), 0.02, 62), 'rubber'));
  const g = merge(parts);
  return up ? g : g.rotateZ(Math.PI / 2);
}

function cone() {
  return merge([part(jitter(new THREE.ConeGeometry(0.15, 0.48, 8, 1).translate(0, 0.26, 0), 0.01, 47), 'cone'), part(new THREE.BoxGeometry(0.36, 0.04, 0.36).translate(0, 0.02, 0), 'rubber')]);
}

function tv() {
  return merge([part(jitter(new THREE.BoxGeometry(0.56, 0.46, 0.5), 0.02, 48), 'plastic'), part(new THREE.BoxGeometry(0.44, 0.34, 0.02).translate(0, 0.02, 0.255), 'screen')]);
}

function bucket() {
  const pts = [[0, 0], [0.12, 0], [0.155, 0.3], [0.14, 0.3], [0.108, 0.03], [0, 0.03]].map(([x, y]) => new THREE.Vector2(x, y));
  return part(jitter(new THREE.LatheGeometry(pts, 9), 0.008, 50), 'plastic');
}


function jerrycan() {
  return merge([part(jitter(new THREE.BoxGeometry(0.2, 0.46, 0.36), 0.012, 52), 'rust'), part(new THREE.BoxGeometry(0.06, 0.06, 0.2).translate(0, 0.26, -0.04), 'rust')]);
}

function helmet() {
  const r = 0.16;
  const shell = new THREE.SphereGeometry(r, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(1, 0.95, 1.15);
  return merge([part(jitter(shell, 0.01, 49), 'helmet'), part(new THREE.BoxGeometry(r * 1.3, r * 0.35, 0.02).translate(0, r * 0.45, r * 1.02), 'screen')]);
}

function boot() {
  return merge([
    part(new THREE.BoxGeometry(0.12, 0.04, 0.3).translate(0, 0.02, 0.02), 'rubber'),
    part(jitter(new THREE.BoxGeometry(0.11, 0.1, 0.26).translate(0, 0.09, 0.03), 0.01, 53), 'leather'),
    part(jitter(new THREE.BoxGeometry(0.11, 0.24, 0.12).translate(0, 0.2, -0.07), 0.01, 54), 'leather'),
  ]);
}

/** A courier's delivery bag, still strapped up. */
function courierBag() {
  return merge([
    part(jitter(new THREE.BoxGeometry(0.44, 0.4, 0.3, 2, 2, 1), 0.03, 55), 'courier'),
    part(jitter(new THREE.BoxGeometry(0.46, 0.05, 0.2).translate(0, 0.21, 0.06), 0.01, 56), 'courier'),
    tube([[-0.15, -0.18, -0.16], [-0.17, 0.05, -0.22], [-0.12, 0.2, -0.16]], 0.02, 'rubber', 4),
    tube([[0.15, -0.18, -0.16], [0.17, 0.05, -0.22], [0.12, 0.2, -0.16]], 0.02, 'rubber', 4),
  ]);
}


function spine() {
  const parts = [];
  for (let i = 0; i < 8; i++) {
    const z = (i - 3.5) * 0.06 * B, y = Math.sin(i * 0.55) * 0.02 * B;
    parts.push(part(jitter(new THREE.IcosahedronGeometry(0.032 * B, 0).scale(1.3, 0.8, 0.75).translate(0, y, z), 0.006, 60 + i), 'bone'));
    parts.push(part(new THREE.ConeGeometry(0.012 * B, 0.05 * B, 4).translate(0, y + 0.035 * B, z), 'bone'));
  }
  return merge(parts);
}

// name: [builder, physics class]
const PIECES = {
  skull: [skull, 'bone'], ribs: [ribcage, 'bone'], pelvis: [pelvis, 'bone'],
  femur: [() => longBone(0.45 * B, 0.05 * B, 1), 'bone'], shin: [() => longBone(0.4 * B, 0.042 * B, 2), 'bone'],
  arm: [() => longBone(0.3 * B, 0.036 * B, 3), 'bone'], forearm: [() => longBone(0.26 * B, 0.03 * B, 4), 'bone'],
  cap: [cap, 'paper'], jacket: [() => sheet(1.0, 0.85, 6, 5, 0.05, 'cloth', 11), 'paper'],
  news: [() => sheet(0.66, 0.5, 3, 3, 0.025, 'news', 13), 'paper'],
  can: [() => part(jitter(new THREE.CylinderGeometry(0.07, 0.07, 0.25, 8, 1).rotateZ(Math.PI / 2), 0.02, 15), 'can'), 'light'],
  bottle: [bottle, 'light'], bag: [() => bag(0.32, 'bag', 16), 'soft'],
  box: [box, 'light'], suitcase: [suitcase, 'heavy'], tire: [tire, 'rubber'],
  conc: [() => chunk(0.36, 'conc', 18), 'heavy'], conc2: [() => chunk(0.27, 'concDk', 19, 0.7), 'heavy'],
  asph: [() => part(jitter(new THREE.BoxGeometry(1.05, 0.1, 0.72, 3, 1, 2), 0.06, 20, 0.02), 'asph'), 'heavy'],
  brick: [() => part(jitter(new THREE.BoxGeometry(0.34, 0.12, 0.17), 0.015, 22), 'brick'), 'heavy'],
  rebar: [rebar, 'heavy'], rubble: [rubble, 'heavy'],
  crate: [crate, 'heavy'], drum: [() => drum(false), 'heavy'], drumUp: [() => drum(true), 'heavy'],
  barrel: [() => barrel(true), 'light'], barrelDown: [() => barrel(false), 'light'],
  cone: [cone, 'light'], tv: [tv, 'heavy'], bucket: [bucket, 'light'],
  jerry: [jerrycan, 'light'], helmet: [helmet, 'light'], boot: [boot, 'soft'], cbag: [courierBag, 'soft'],
  spine: [spine, 'bone'],
};

// a courier who never made it, lying on their back, head toward +v: [piece, across, along, turn] (life-size metres)
const SKELETON = [
  ['jacket', 0, 0.3, 0], ['ribs', 0, 0.33, 0], ['skull', 0, 0.72, 0], ['pelvis', 0, 0, 0],
  ['femur', -0.09, -0.25, 0.08], ['femur', 0.09, -0.25, -0.08], ['shin', -0.11, -0.68, 0.03], ['shin', 0.11, -0.68, -0.05],
  ['arm', -0.22, 0.36, 0.25], ['arm', 0.22, 0.36, -0.2], ['forearm', -0.29, 0.07, 0.1], ['forearm', 0.3, 0.07, -0.15],
  ['cap', 0.26, 0.92, 0.7],
];
const LOOSE_BONES = ['skull', 'skull', 'femur', 'femur', 'shin', 'shin', 'arm', 'forearm', 'pelvis', 'ribs', 'spine', 'helmet', 'boot'];
// a heap of the dead: bones over the bulk of body bags, couriers' bags and whatever they fell on
const BONE_PILE = ['skull', 'skull', 'skull', 'femur', 'femur', 'femur', 'shin', 'shin', 'arm', 'arm', 'forearm', 'forearm', 'pelvis', 'pelvis', 'ribs', 'ribs', 'ribs', 'spine', 'spine', 'helmet', 'helmet', 'boot', 'jacket'];
const BONE_BULK = ['cbag', 'cbag', 'crate', 'tire'];
const TRASH = [
  'bag', 'bag', 'bag', 'bag', 'box', 'box', 'box', 'suitcase', 'tire', 'tire', 'crate', 'crate', 'crate', 'drum', 'drumUp', 'drumUp',
  'barrel', 'barrelDown', 'cone', 'tv', 'tv', 'bucket', 'jerry', 'news', 'can', 'can', 'bottle', 'jacket',
];
const SMALL_TRASH = ['news', 'can', 'can', 'bottle', 'bag', 'box', 'tire', 'cone', 'barrel', 'barrelDown', 'bucket', 'jerry', 'crate', 'drumUp', 'tv'];
const RUBBLE = ['conc', 'conc', 'conc2', 'conc2', 'asph', 'brick', 'brick', 'rebar', 'rubble', 'rubble'];

export class Litter {
  constructor(scene) {
    const mat = new THREE.MeshLambertMaterial({ map: atlasTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
    toonify(mat, { weather: false }); // pieces fly about; world-space moss would swim over them
    this.mat = mat;
    this.geos = {};
    const built = Object.entries(PIECES).map(([name, [make]]) => { const k = LITTER_SCALE * (GROWN.has(name) ? GROW : 1); return [name, make().scale(k, k, k)]; });
    const verts = built.reduce((n, [, g]) => n + g.attributes.position.count, 0);
    this.mesh = new THREE.BatchedMesh(SLOTS, verts, 0, mat);
    for (const [name, g] of built) {
      g.computeBoundingBox();
      const bb = g.boundingBox;
      this.geos[name] = {
        id: this.mesh.addGeometry(g), cls: CLS[PIECES[name][1]],
        // resting height of its centre, and a hit radius from its footprint
        base: -bb.min.y + 0.012, r: Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.4, ht: bb.max.y - bb.min.y,
      };
    }
    this.free = [];
    this.col = new THREE.Color(1, 1, 1);
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.mesh.addInstance(this.geos.skull.id);
      this.mesh.setVisibleAt(slot, false);
      this.mesh.setColorAt(slot, this.col);
      this.free.push(slot);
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
    this.hits = [];
    this.fan = { v: 0, xdot: 0 }; // what a drone's downwash or crash kicks with, standing in for a bike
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
    const S0 = L.rampUpS + 40, S1 = L.rampDownS - 70;
    const spots = [];
    const ok = (s, x, rad) => {
      if (s - rad < S0 || s + rad > S1) return false;
      for (const ds of [-rad, 0, rad]) {
        const t = frameAt(L, s + ds, F).type;
        if (t === SEC.RAMP_UP || t === SEC.RAMP_DOWN) return false;
      }
      if ([...L.gaps, ...L.edges].some((g) => s + rad > g.s0 - 6 && s - rad < g.s1 + 6)) return false;
      if (L.hazards.some((h) => Math.abs(h.s - s) < rad + h.hl + 1 && Math.abs(h.x - x) < rad + h.hw + 0.8)) return false;
      // heaps keep a little apart, but may lie side by side across the lanes
      if (spots.some((c) => Math.abs(c.s - s) < rad + c.rad + 2 && Math.abs(c.x - x) < rad + c.rad + 1.5)) return false;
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
    const put = (name, s, x, yaw, o = {}) => {
      const e = { name, s, x, yaw, h: o.h || 0, tx: o.tx || 0, tz: o.tz || 0, under: o.under || null };
      out.push(e);
      return e;
    };
    const names = (n, list) => Array.from({ length: n }, () => pick(list));
    const skeleton = (s, x, yaw, mess) => {
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      for (const [n, u, v, turn] of SKELETON) {
        if (R() < mess * 0.35) continue; // carried off
        const du = u * B * LITTER_SCALE + rand(-1, 1) * mess * 0.3, dv = v * B * LITTER_SCALE + rand(-1, 1) * mess * 0.3; // the grown bones overlap: heaped, not laid out
        // some died in their helmets, some with the bag still on
        const name = n === 'cap' && R() < 0.5 ? 'helmet' : n;
        put(name, s + du * sy + dv * cy, x + du * cy - dv * sy, yaw + turn + rand(-1, 1) * mess * 0.6);
      }
      if (R() < 0.4) {
        const a = rand(0, 6.28), d = rand(0.6, 1.1);
        put('cbag', s + Math.sin(a) * d, x + Math.cos(a) * d, rand(-3.14, 3.14));
      }
    };
    // A heap: the big things go down first and the rest is piled on them, up to `layers` deep,
    // each piece resting (tipped) on the highest thing under it. Every piece remembers what holds it
    // up, so knocking that out brings it down.
    const heap = (s, x, rad, list, layers = 1, tilt = 0.45, onto = 0.7) => {
      const G = this.geos;
      list.sort((a, b) => G[b].r * G[b].ht - G[a].r * G[a].ht);
      const placed = [];
      const under = (ps, px, r) => placed.filter((q) => Math.hypot(q.s - ps, q.x - px) < (q.r + r) * 0.8);
      for (const name of list) {
        const g = G[name];
        let got = null;
        for (let t = 0; t < 10 && !got; t++) {
          let ps, px;
          const open = placed.filter((q) => q.layer < layers);
          if (layers > 1 && open.length && R() < onto) {
            // drop it on something already in the heap, nearer the middle more often
            open.sort((a, b) => Math.hypot(a.s - s, a.x - x) - Math.hypot(b.s - s, b.x - x));
            const q = open[Math.floor(Math.pow(R(), 1.6) * open.length)];
            ps = q.s + rand(-0.5, 0.5) * q.r;
            px = q.x + rand(-0.5, 0.5) * q.r;
          } else {
            const a = R() * 6.28, d = Math.sqrt(R()) * rad;
            ps = s + Math.sin(a) * d;
            px = x + Math.cos(a) * d;
          }
          let h = 0, layer = 0;
          for (const q of under(ps, px, g.r)) if (q.top > h) { h = q.top; layer = q.layer; }
          // thin things (bones, sheets) nest into what's under them: half a layer each
          const next = layer + (g.ht < 0.18 ? 0.5 : 1);
          if (next <= layers) got = { ps, px, h, layer: next };
        }
        if (!got) continue;
        const holds = under(got.ps, got.px, g.r).filter((q) => q.top > got.h - 0.2).map((q) => q.e);
        const tl = got.layer > 1 ? tilt : 0;
        const e = put(name, got.ps, got.px, rand(-3.14, 3.14), { h: got.h, tx: rand(-tl, tl), tz: rand(-tl, tl), under: holds });
        placed.push({ s: got.ps, x: got.px, r: g.r, top: got.h + g.ht * 0.8, layer: got.layer, e });
      }
    };
    // a big heap (k 0 bones, 1 trash), a drift against the nearer barrier or a spill down the road
    const pile = (s, x, list, k) => {
      const G = this.geos;
      const half = frameAt(L, s, F).half, side = x < 0 ? -1 : 1, wall = side * (half + SHOULDER - 0.3);
      // the spot find() just kept is this heap's own: set it aside while the barrier side is checked
      const own = spots.pop();
      const drift = R() < DRIFT_SHARE && ok(s, wall - side * 1, 0.5);
      if (own) { if (drift) own.x = wall - side * 1; spots.push(own); }
      const gauss = () => (R() + R() + R() + R() - 2) / 0.577;
      const drop = drift
        ? () => [s + gauss() * DRIFT_LONG[k], wall - side * Math.abs(gauss()) * DRIFT_DEEP[k]]
        : () => {
          if (R() < SPILL_CORE) return [s + gauss() * SPILL_SIG[k], x + gauss() * SPILL_SIG[k]];
          const d = Math.pow(R(), 0.7) * SPILL_TAIL;
          return [s + 0.5 + d, x + gauss() * (0.3 + d * 0.22)];
        };
      const crest = drift ? (ps, px) => Math.abs(px - wall) : (ps, px) => Math.hypot(px - x, Math.min(0, ps - s)) + Math.max(0, ps - s) * 0.6;
      const style = drift ? 'drift' : 'spill', peak = PILE_PEAK[style][k], slope = PILE_SLOPE[style], sink = PILE_SINK[k];
      // the height field, in s (rows) and x (columns) round the heap
      const NS = Math.ceil((2 * (drift ? DRIFT_LONG[k] * 2.5 : SPILL_TAIL + 3)) / PILE_CELL), NX = Math.ceil(12 / PILE_CELL);
      const hf = new Float32Array(NS * NX), s0 = s - (NS * PILE_CELL) / 2, x0 = x - (NX * PILE_CELL) / 2;
      const at = (ps, px) => {
        const i = Math.round((px - x0) / PILE_CELL), j = Math.round((ps - s0) / PILE_CELL);
        return i < 0 || j < 0 || i >= NX || j >= NS ? 0 : hf[j * NX + i];
      };
      const land = (ps, px, rr) => {
        let h = 0;
        for (let a = 0; a < 6.28; a += 0.7) for (const f of [0, 0.5, 1]) h = Math.max(h, at(ps + Math.sin(a) * rr * f, px + Math.cos(a) * rr * f));
        return h;
      };
      list.sort((a, b) => G[b].r * G[b].ht - G[a].r * G[a].ht);
      const placed = [];
      for (const name of list) {
        const g = G[name], rr = Math.max(0.12, g.r * 0.9);
        let ps, px, h = Infinity;
        for (let t = 0, got = 0; t < 14 && got < PILE_TRIES; t++) {
          const [cs, cx] = drop(), ch = land(cs, cx, rr);
          if (ch + g.ht * (1 - sink) > Math.max(0.25, peak - crest(cs, cx) * slope)) continue;
          got++;
          if (ch < h) { h = ch; ps = cs; px = cx; }
        }
        if (ps === undefined) continue;
        // lie on the slope it landed on
        const gx = (at(ps, px + rr) - at(ps, px - rr)) / (2 * rr), gs = (at(ps + rr, px) - at(ps - rr, px)) / (2 * rr);
        const y = Math.max(0, h - g.ht * sink);
        const holds = placed.filter((q) => Math.hypot(q.s - ps, q.x - px) < (q.r + g.r) * 0.8 && q.top > y - 0.2).map((q) => q.e);
        const e = put(name, ps, px, rand(-3.14, 3.14), {
          h: y, tx: THREE.MathUtils.clamp(Math.atan(gs), -0.75, 0.75) + rand(-0.15, 0.15),
          tz: -THREE.MathUtils.clamp(Math.atan(gx), -0.75, 0.75) + rand(-0.15, 0.15), under: holds.length ? holds : null,
        });
        const top = y + g.ht;
        placed.push({ s: ps, x: px, r: g.r, top, e });
        const ci = Math.round((px - x0) / PILE_CELL), cj = Math.round((ps - s0) / PILE_CELL), cr = Math.ceil(rr / PILE_CELL);
        for (let j = cj - cr; j <= cj + cr; j++) for (let i = ci - cr; i <= ci + cr; i++) {
          if (i < 0 || j < 0 || i >= NX || j >= NS) continue;
          const d = (Math.hypot(i - ci, j - cj) * PILE_CELL) / rr;
          if (d <= 1) hf[j * NX + i] = Math.max(hf[j * NX + i], top * (1 - 0.35 * d * d));
        }
      }
    };
    // a big heap of the dead and one of trash every LITTER_HEAP metres or so
    const N = Math.max(2, Math.round(((S1 - S0) / LITTER_HEAP) * LITTER_DENSITY)), span = (S1 - S0) / N;
    for (let i = 0; i < N; i++) {
      // the dead
      const b = find(S0 + span * (i + 0.1), S0 + span * (i + 0.5), 4);
      if (b) {
        const nSk = int(3, 5);
        for (let k = 0; k < nSk; k++) {
          const a = R() * 6.28, d = rand(0.8, 2.8);
          skeleton(b.s + Math.sin(a) * d, b.x + Math.cos(a) * d, R() * 6.28, rand(0.1, 0.6));
        }
        pile(b.s, b.x, [...names(int(6, 9), BONE_BULK), ...names(int(...BONE_HEAP_N), BONE_PILE)], 0);
        heap(b.s, b.x, 3.2, names(int(2, 4), ['cap', 'jacket', 'helmet', 'boot']));
      }
      // trash
      const t = find(S0 + span * (i + 0.55), S0 + span * (i + 0.95), 3.5);
      if (t) {
        pile(t.s, t.x, names(int(34, 50), TRASH), 1);
        heap(t.s, t.x, 4, names(int(5, 9), ['news', 'can', 'bottle', 'cone', 'bucket']));
      }
    }
    // and small bundles all along the route between them
    const per = (m) => Math.round(((S1 - S0) / m) * LITTER_DENSITY * rand(0.85, 1.15));
    for (let i = per(LITTER_BONES); i > 0; i--) {
      const p = find(S0, S1, 1.6);
      if (!p) continue;
      if (R() < 0.65) skeleton(p.s, p.x, R() * 6.28, rand(0, 0.5));
      else heap(p.s, p.x, 1.3, names(int(...BONE_PILE_N), LOOSE_BONES), 3);
    }
    for (let i = per(LITTER_TRASH); i > 0; i--) {
      const p = find(S0, S1, 1.3);
      if (p) heap(p.s, p.x, 1.3, names(int(5, 10), SMALL_TRASH), 2);
    }
    for (let i = per(LITTER_RUBBLE); i > 0; i--) {
      const p = find(S0, S1, 1.5);
      if (p) heap(p.s, p.x, 1.5, names(int(4, 8), RUBBLE), 2);
    }
    for (const t of L.xtowers || []) for (let k = 0; k < XT_HEAPS; k++) {
      const p = find(t.s - XT_REACH, t.s + XT_REACH, 1.3);
      if (p) heap(p.s, p.x, 1.3, names(int(5, 9), RUBBLE), 2);
    }
    out.sort((a, b) => a.s - b.s);
    for (const o of out) {
      if (this.pieces.length >= MAX_PIECES) break;
      const half = frameAt(L, o.s, F).half;
      if (Math.abs(o.x) > half + SHOULDER - 0.2 || o.s < S0 - 5 || o.s > S1 + 5) continue; // out to the barrier: drifts lie against it
      const G = this.geos[o.name];
      const p = {
        name: o.name, cls: G.cls, r: G.r, base: G.base, L,
        s: o.s, x: o.x, h: o.h, yaw: o.yaw, tx: o.tx, tz: o.tz,
        vs: 0, vx: 0, vh: 0, wy: 0, wt: 0, wr: 0, cool: 0, seed: R() * 6.28, above: null, geo: G.id, slot: -1,
      };
      o.piece = p;
      p.tint = rand(0.82, 1.08);
      p.tintG = p.tint * rand(0.97, 1.02);
      this.pieces.push(p);
    }
    // tell each piece what rests on it
    for (const o of out) if (o.piece && o.under) for (const u of o.under) if (u.piece) (u.piece.above ||= []).push(o.piece);
  }

  /** Put a drawn piece where it lies (one out of reach has no slot and nothing to place). */
  place(p) {
    if (p.slot < 0) return;
    const F = frameAt(this.L, p.s, this.F);
    this.T.copy(F.pos).addScaledVector(F.right, p.x);
    this.T.y += p.base + p.h;
    this.E.set(p.tx, F.heading + p.yaw, p.tz);
    this.Q.setFromEuler(this.E);
    this.mesh.setMatrixAt(p.slot, this.M.compose(this.T, this.Q, this.S));
  }

  /** Throw a piece: strength 1 for a direct hit, less for the wake of a bike passing close by. */
  kick(p, P, dx, strength, own = true) {
    const c = p.cls, v = P.v;
    const k = Math.min(1.2, v / 25) * c.kick * strength;
    if (k < 0.04) return;
    const sgn = Math.sign(dx) || (Math.random() < 0.5 ? -1 : 1);
    const R = Math.random;
    if (strength > 0.9) {
      // struck by the front wheel: punted on ahead, faster than the bike and up into the light, so
      // it tumbles in front of the rider (and fills the handlebar view) before the bike catches up
      // and punts it on again. Heavy junk barely outruns the bike; paper and cans fly.
      p.vs = v * (KICK_AHEAD + R() * 0.25) * (0.5 + 0.5 * c.carry);
      p.vx = sgn * (0.4 + R() * 1.6) * k + (P.xdot || 0) * 0.6;
      p.vh = (KICK_LIFT + R() * 2.4) * k * c.lift;
    } else {
      // brushed by the wake: shoved aside and dragged along, falling back slowly
      p.vs = v * (0.75 + R() * 0.3) * c.carry;
      p.vx = sgn * (1.2 + R() * 3.4) * k + (P.xdot || 0) * 0.3;
      p.vh = (1.6 + R() * 3.4) * k * c.lift;
    }
    p.wy = (R() - 0.5) * 14 * k;
    p.wt = (R() - 0.5) * 20 * k * c.spin;
    p.wr = (R() - 0.5) * 20 * k * c.spin;
    p.cool = 0.5;
    this.active.add(p);
    this.release(p);
    // only the first punt jolts the camera: dribbling it on down the road shouldn't keep shaking
    if (own && strength > 0.9 && !p.punted) { p.punted = true; this.hits.push(p); }
  }

  /** Whatever rested on p loses its footing: it slides off and drops, and so on up the stack. */
  release(p) {
    const list = p.above;
    if (!list) return;
    p.above = null;
    const R = Math.random;
    for (const q of list) {
      if (this.active.has(q)) continue;
      // dragged along after what it rested on
      q.vs = p.vs * 0.7 + (R() - 0.5) * 0.8;
      q.vx = p.vx * 0.35 + (R() - 0.5) * 1.4;
      q.vh = 0.3 + R() * 0.8;
      q.wt = (R() - 0.5) * 5;
      q.wr = (R() - 0.5) * 5;
      q.wy = (R() - 0.5) * 3;
      q.cool = 0.15;
      this.active.add(q);
      this.release(q);
    }
  }

  /** Draw only the pieces near the bike (the title's long lens looks further ahead). */
  cull(s, ahead = DRAW_AHEAD) {
    if (Math.abs(s - (this.cullS ?? -1e9)) < 4) return;
    this.cullS = s;
    const a = s - DRAW_BEHIND, b = s + ahead;
    // give up the slots of what's gone out of reach first, then hand them to what's come into it
    for (const p of this.pieces) if (p.slot >= 0 && !(p.s > a && p.s < b)) this.drop(p);
    for (const p of this.near(a, b)) {
      if (p.slot >= 0) continue;
      if (!this.free.length) break;
      p.slot = this.free.pop();
      this.mesh.setGeometryIdAt(p.slot, p.geo);
      this.mesh.setColorAt(p.slot, this.col.setRGB(p.tint, p.tintG, p.tint));
      this.mesh.setVisibleAt(p.slot, true);
      this.place(p);
    }
  }

  drop(p) {
    if (p.slot < 0) return;
    this.mesh.setVisibleAt(p.slot, false);
    this.free.push(p.slot);
    p.slot = -1;
  }

  /** Hit-test against the bike and fly whatever was hit. Returns pieces hit hard this frame. */
  /** The pieces whose s lies in [a, b] (they're sorted by s). */
  *near(a, b) {
    const list = this.pieces;
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].s < a) lo = m + 1; else hi = m; }
    for (let i = lo; i < list.length && list[i].s < b; i++) yield list[i];
  }

  /** A bike riding through: the front wheel, the forks and the footpegs all punt it on. own: the
   * courier's bike (its punts jolt the camera); bots and other RACE riders scatter it just the same. */
  sweep(P, own) {
    if (P.falling || (P.yAir || 0) >= 0.5 || !(P.v >= 2)) return;
    for (const p of this.near(P.s - 6, P.s + 6)) {
      const ds = p.s - P.s;
      if (ds < -1.1 || ds > 1.3 || p.cool > 0 || p.h > 1.7) continue;
      const dx = p.x - P.x, ax = Math.abs(dx);
      if (ax < HIT_W + p.r) this.kick(p, P, dx, 1, own);
      else if (ax < 1.5 + p.r && P.v > 10 && p.cls.wake) this.kick(p, P, dx, p.cls.wake, own);
    }
  }

  /** A drone flying low: its downwash blows the light stuff (paper, bags, cans) out from under it. */
  wash(d) {
    if (d.state === 'gone' || !(d.alt < WASH_ALT)) return;
    const k = WASH * (1 - d.alt / WASH_ALT);
    this.fan.v = Math.max(d.v || 0, 14);
    for (const p of this.near(d.s - WASH_R, d.s + WASH_R)) {
      const dx = p.x - d.x;
      if (p.cool > 0 || !p.cls.wake || Math.abs(dx) > WASH_R || Math.abs(p.s - d.s) > WASH_R) continue;
      this.kick(p, this.fan, dx, k * p.cls.wake, false);
    }
  }

  /** A crashed drone hitting the road: everything within r m is thrown out and up from (s, x). */
  blast(s, x, r = BLAST_R) {
    this.fan.v = 30;
    for (const p of this.near(s - r, s + r)) {
      const ds = p.s - s, dx = p.x - x, d = Math.hypot(ds, dx);
      if (d > r) continue;
      this.kick(p, this.fan, dx, 1.2 * (1 - d / r) + 0.3, false);
      p.vs = (ds >= 0 ? 1 : -1) * (4 + Math.random() * 6) * (1 - d / r) + p.vs * 0.2; // out from the hit, not on down the road
    }
  }

  update(dt, P, bikes = [], drones = []) {
    this.t += dt;
    this.hits.length = 0;
    if (!this.L) return this.hits;
    this.cull(P.s);
    this.sweep(P, true);
    for (const b of bikes) if (b && b !== P) this.sweep(b, false);
    for (const d of drones) this.wash(d);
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
        if (p.vh < -2) {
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
    for (const p of this.pieces) this.drop(p);
    this.pieces = [];
    this.active.clear();
    this.cullS = null;
    this.L = null;
  }
}
