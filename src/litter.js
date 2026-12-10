import * as THREE from 'three';
import { frameAt, SEC } from './track.js';
import { toonify } from './materials.js';
import { mulberry32 } from './rng.js';

// Road litter: trash, rubble and dead couriers' skeletons painted as flat 2D sprites lying on the
// deck. Riding through them never slows the bike; they scatter, tumble and fall apart instead.
// The skeletons follow REF deathscreen.png: slate grey-green bones, yellow-green courier caps and
// jacket rags. Everything is brush-painted into one atlas and drawn as one instanced mesh a chunk.

const COLS = 8, ROWS = 4, CELL = 128;

const C = {
  bone: '#8d9a92', boneLt: '#b9c3bb', boneDk: '#55625c', socket: '#161b1a',
  acid: '#c3d03a', acidDk: '#7d8a22', olive: '#4b4330',
  paper: '#d9d3c6', paperDk: '#a39d90', ink: '#5f5a52',
  rust: '#8a3b2a', metal: '#6b6f73', navy: '#2b3140', card: '#8a6a48', cardDk: '#5d452c', tape: '#c8b48a', glass: '#3d5a45',
  conc: '#bdb6a6', concDk: '#7a7468', asph: '#3e3d3b', asphLt: '#5c5a56', stripe: '#d8d2c0', brick: '#8a4a32', rebar: '#6b3a24',
};

// physics classes: gravity, air drag, bounce, ground friction, how hard a hit throws it, lift, spin
const CLS = {
  bone: { grav: 9.8, drag: 0.5, bounce: 0.35, fric: 5, kick: 1, carry: 1, lift: 1, spin: 1, wake: 0.35 },
  paper: { grav: 3, drag: 1.5, bounce: 0.1, fric: 4, kick: 1.15, carry: 1, lift: 1.7, spin: 0.7, wake: 0.6, flutter: true },
  light: { grav: 9.8, drag: 0.4, bounce: 0.45, fric: 1.8, kick: 1.1, carry: 1.05, lift: 1, spin: 1.2, wake: 0.25 },
  heavy: { grav: 9.8, drag: 0.3, bounce: 0.22, fric: 7, kick: 0.55, carry: 0.6, lift: 0.45, spin: 0.6, wake: 0 },
};

// ---------------- brush painting ----------------
function bristles(g, R, pts, w, col, a = 1) {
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

function blob(g, R, x, y, rx, ry, col, rot = 0, a = 1) {
  g.fillStyle = col;
  for (let i = 0; i < 8; i++) {
    g.globalAlpha = a * (0.8 + R() * 0.2);
    g.beginPath();
    g.ellipse(x + (R() - 0.5) * rx * 0.3, y + (R() - 0.5) * ry * 0.3, rx * (0.72 + R() * 0.28), ry * (0.72 + R() * 0.28), rot + (R() - 0.5) * 0.35, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

function shape(g, R, pts, col, jag = 3) {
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
function dry(g, R, n, ang = 0) {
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

function bone(g, R, x0, y0, x1, y1, w) {
  bristles(g, R, [[x0, y0], [(x0 + x1) / 2, (y0 + y1) / 2], [x1, y1]], w, C.bone);
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
  for (const [x, y] of [[x0, y0], [x1, y1]]) {
    blob(g, R, x + nx * w * 0.45, y + ny * w * 0.45, w * 0.62, w * 0.62, C.bone);
    blob(g, R, x - nx * w * 0.45, y - ny * w * 0.45, w * 0.62, w * 0.62, C.bone);
  }
  bristles(g, R, [[x0 + nx * w * 0.3, y0 + ny * w * 0.3], [x1 + nx * w * 0.3, y1 + ny * w * 0.3]], w * 0.3, C.boneDk, 0.8);
  bristles(g, R, [[x0 - nx * w * 0.25, y0 - ny * w * 0.25], [x1 - nx * w * 0.25, y1 - ny * w * 0.25]], w * 0.22, C.boneLt, 0.7);
}

// each painter works in a 128 px cell; the top of the cell lies toward the road ahead
const PAINT = {
  skull(g, R) {
    blob(g, R, 64, 52, 36, 40, C.bone);
    blob(g, R, 64, 92, 25, 17, C.bone);
    bristles(g, R, [[36, 30], [30, 56], [40, 84]], 8, C.boneDk, 0.8);
    bristles(g, R, [[70, 20], [90, 30], [96, 50]], 6, C.boneLt, 0.7);
    blob(g, R, 49, 62, 11, 10, C.socket);
    blob(g, R, 79, 62, 11, 10, C.socket);
    shape(g, R, [[64, 70], [58, 82], [70, 82]], C.socket, 2);
    for (let x = 48; x <= 80; x += 6) bristles(g, R, [[x, 86], [x + 1, 100]], 4, C.boneLt, 0.9);
    bristles(g, R, [[46, 93], [82, 93]], 2, C.socket, 0.8);
    dry(g, R, 18, -1.2);
  },
  ribs(g, R) {
    for (let i = 0; i < 6; i++) {
      const y = 20 + i * 16, sp = 44 - Math.abs(i - 2) * 4;
      bristles(g, R, [[60, y], [64 - sp, y + 6], [64 - sp + 4, y + 20]], 7, C.bone);
      bristles(g, R, [[68, y], [64 + sp, y + 6], [64 + sp - 4, y + 20]], 7, C.bone);
    }
    bristles(g, R, [[64, 10], [64, 64], [64, 118]], 11, C.boneDk);
    for (let y = 16; y < 118; y += 9) bristles(g, R, [[59, y], [69, y]], 3, C.boneLt, 0.8);
    dry(g, R, 14, 0);
  },
  pelvis(g, R) {
    blob(g, R, 40, 58, 26, 32, C.bone, -0.45);
    blob(g, R, 88, 58, 26, 32, C.bone, 0.45);
    blob(g, R, 64, 56, 13, 26, C.boneDk);
    blob(g, R, 50, 86, 9, 8, C.socket);
    blob(g, R, 78, 86, 9, 8, C.socket);
    bristles(g, R, [[22, 42], [40, 30], [56, 40]], 5, C.boneLt, 0.7);
    dry(g, R, 14, 0.6);
  },
  femur(g, R) { bone(g, R, 64, 18, 64, 110, 15); dry(g, R, 10, 1.57); },
  shin(g, R) { bone(g, R, 62, 22, 66, 106, 10); dry(g, R, 8, 1.57); },
  cap(g, R) {
    blob(g, R, 64, 52, 40, 34, C.acid);
    blob(g, R, 64, 92, 36, 17, C.olive);
    blob(g, R, 64, 88, 32, 13, C.acidDk);
    bristles(g, R, [[34, 46], [64, 24], [94, 46]], 6, C.acidDk, 0.8);
    bristles(g, R, [[64, 22], [64, 70]], 4, C.acidDk, 0.7);
    blob(g, R, 64, 24, 5, 5, C.acidDk);
    dry(g, R, 14, 0.3);
  },
  jacket(g, R) {
    shape(g, R, [[14, 20], [110, 14], [116, 70], [98, 108], [70, 96], [44, 114], [12, 92]], C.acid, 8);
    bristles(g, R, [[20, 40], [70, 30], [112, 44]], 12, C.acidDk, 0.8);
    bristles(g, R, [[24, 80], [60, 74], [104, 84]], 10, C.olive, 0.85);
    bristles(g, R, [[62, 18], [60, 104]], 5, C.olive, 0.7);
    dry(g, R, 22, 0.1);
  },
  hand(g, R) {
    blob(g, R, 64, 84, 18, 14, C.bone);
    for (let i = 0; i < 5; i++) {
      const a = -2.3 + i * 0.4, l = 34 + (i === 2 ? 8 : 0);
      bristles(g, R, [[64, 80], [64 + Math.cos(a) * l * 0.5, 80 + Math.sin(a) * l * 0.5], [64 + Math.cos(a) * l, 80 + Math.sin(a) * l]], 6, C.bone);
    }
    dry(g, R, 6, 1.2);
  },
  news(g, R) {
    shape(g, R, [[12, 22], [116, 14], [118, 104], [10, 112]], C.paper, 5);
    bristles(g, R, [[64, 16], [66, 110]], 3, C.paperDk, 0.8);
    bristles(g, R, [[20, 28], [56, 26]], 7, C.ink, 0.9);
    for (let y = 42; y < 104; y += 7) {
      bristles(g, R, [[20, y], [56, y - 1]], 2, C.ink, 0.55);
      bristles(g, R, [[72, y - 2], [108, y - 3]], 2, C.ink, 0.55);
    }
    dry(g, R, 10, 0);
  },
  ball(g, R) {
    blob(g, R, 64, 64, 38, 34, C.paper);
    for (let i = 0; i < 7; i++) {
      const a = R() * 6.28, b = a + 1 + R();
      bristles(g, R, [[64 + Math.cos(a) * 30, 64 + Math.sin(a) * 26], [64 + Math.cos(b) * 10, 64 + Math.sin(b) * 9]], 3, i % 2 ? C.paperDk : C.ink, 0.7);
    }
    dry(g, R, 8, 0.8);
  },
  can(g, R) {
    bristles(g, R, [[64, 26], [64, 102]], 36, C.rust);
    blob(g, R, 64, 24, 18, 7, C.metal);
    blob(g, R, 64, 104, 18, 7, C.metal);
    bristles(g, R, [[47, 58], [81, 62]], 10, C.acid, 0.9);
    bristles(g, R, [[54, 34], [56, 96]], 4, '#b06048', 0.7);
    dry(g, R, 8, 1.57);
  },
  bag(g, R) {
    blob(g, R, 64, 70, 46, 38, '#cfc9bd');
    blob(g, R, 50, 58, 24, 22, '#e2ddd2');
    bristles(g, R, [[34, 34], [40, 14], [52, 32]], 5, '#cfc9bd');
    bristles(g, R, [[76, 32], [88, 12], [94, 34]], 5, '#cfc9bd');
    for (let i = 0; i < 5; i++) bristles(g, R, [[30 + i * 15, 50 + R() * 10], [36 + i * 14, 96 + R() * 10]], 3, '#9d978b', 0.6);
    dry(g, R, 10, 1.3);
  },
  card(g, R) {
    shape(g, R, [[14, 16], [114, 20], [110, 110], [22, 114], [12, 70]], C.card, 6);
    bristles(g, R, [[16, 62], [112, 66]], 12, C.tape, 0.9);
    bristles(g, R, [[62, 18], [60, 112]], 3, C.cardDk, 0.8);
    bristles(g, R, [[20, 24], [110, 30]], 4, C.cardDk, 0.6);
    dry(g, R, 14, 0);
  },
  bottle(g, R) {
    bristles(g, R, [[64, 46], [64, 112]], 26, C.glass);
    bristles(g, R, [[64, 14], [64, 46]], 11, C.glass);
    bristles(g, R, [[56, 54], [56, 104]], 4, '#7fa08a', 0.8);
    dry(g, R, 6, 1.57);
  },
  rag(g, R) {
    blob(g, R, 64, 64, 50, 40, '#6a6248', 0.3);
    bristles(g, R, [[24, 50], [64, 62], [102, 46]], 9, C.olive, 0.9);
    bristles(g, R, [[30, 84], [70, 76], [104, 90]], 8, '#8c8466', 0.8);
    bristles(g, R, [[40, 30], [44, 98]], 6, C.acidDk, 0.7);
    dry(g, R, 16, 0.2);
  },
  conc(g, R) {
    shape(g, R, [[18, 34], [58, 12], [108, 26], [116, 76], [84, 112], [30, 104], [10, 70]], C.conc, 7);
    shape(g, R, [[64, 66], [116, 76], [84, 112], [40, 104]], C.concDk, 5);
    bristles(g, R, [[30, 40], [58, 56], [64, 66]], 2, '#4f4a42', 0.8);
    bristles(g, R, [[70, 30], [64, 66]], 2, '#4f4a42', 0.7);
    for (let i = 0; i < 12; i++) blob(g, R, 20 + R() * 88, 20 + R() * 80, 2, 2, C.concDk, 0, 0.7);
    dry(g, R, 10, 0.4);
  },
  conc2(g, R) {
    shape(g, R, [[30, 22], [96, 30], [112, 88], [62, 108], [18, 84]], C.conc, 6);
    shape(g, R, [[18, 84], [62, 108], [70, 70], [30, 60]], C.concDk, 4);
    bristles(g, R, [[40, 30], [70, 70]], 2, '#4f4a42', 0.8);
    dry(g, R, 8, -0.4);
  },
  asph(g, R) {
    shape(g, R, [[10, 30], [70, 10], [118, 30], [110, 96], [60, 116], [14, 96]], C.asph, 8);
    bristles(g, R, [[20, 96], [62, 112], [108, 92]], 6, C.asphLt, 0.8);
    bristles(g, R, [[56, 20], [62, 70]], 12, C.stripe, 0.9);
    for (let i = 0; i < 16; i++) blob(g, R, 18 + R() * 92, 20 + R() * 80, 1.5, 1.5, C.asphLt, 0, 0.8);
    dry(g, R, 10, 0.2);
  },
  brick(g, R) {
    shape(g, R, [[16, 34], [112, 30], [114, 96], [14, 100]], C.brick, 4);
    bristles(g, R, [[18, 40], [110, 36]], 6, '#a8644a', 0.8);
    bristles(g, R, [[18, 90], [110, 88]], 8, '#5e2c1d', 0.8);
    blob(g, R, 30, 64, 6, 5, C.conc, 0, 0.8);
    dry(g, R, 10, 0);
  },
  rebar(g, R) {
    blob(g, R, 60, 104, 26, 18, C.conc);
    blob(g, R, 70, 110, 16, 10, C.concDk);
    bristles(g, R, [[62, 100], [58, 60], [70, 30], [86, 12]], 7, C.rebar);
    bristles(g, R, [[66, 100], [76, 66], [72, 40]], 6, C.rebar, 0.9);
    dry(g, R, 6, 1.4);
  },
  rubble(g, R) {
    for (let i = 0; i < 5; i++) {
      const x = 28 + R() * 72, y = 28 + R() * 72, r = 10 + R() * 12;
      shape(g, R, [...Array(6)].map((_, k) => [x + Math.cos(k * 1.05 + R()) * r, y + Math.sin(k * 1.05 + R()) * r * 0.8]), i % 2 ? C.conc : C.concDk, 3);
    }
    dry(g, R, 6, 0.5);
  },
};

// name: [painter, metres the square cell covers on the road, class]. A bit larger than life so
// they read from the chase camera.
const PIECES = {
  skull: ['skull', 0.68, 'bone'], ribs: ['ribs', 1.08, 'bone'], pelvis: ['pelvis', 0.76, 'bone'],
  femur: ['femur', 1.05, 'bone'], shin: ['shin', 0.84, 'bone'], cap: ['cap', 0.62, 'paper'],
  jacket: ['jacket', 0.97, 'paper'], hand: ['hand', 0.46, 'bone'],
  news: ['news', 0.94, 'paper'], ball: ['ball', 0.41, 'light'], can: ['can', 0.43, 'light'],
  bag: ['bag', 0.81, 'paper'], card: ['card', 0.94, 'paper'], bottle: ['bottle', 0.54, 'light'],
  rag: ['rag', 0.81, 'paper'],
  conc: ['conc', 1.01, 'heavy'], conc2: ['conc2', 0.74, 'heavy'], asph: ['asph', 1.22, 'heavy'],
  brick: ['brick', 0.46, 'heavy'], rebar: ['rebar', 1.22, 'heavy'], rubble: ['rubble', 0.74, 'heavy'],
};
const SK = 1.6; // skeleton layout scale, to match the bones' size
const CELLS = Object.keys(PAINT);

// a courier who never made it: [piece, across, along, turn]; the hit flings each bone its own way
const SKELETON = [
  ['jacket', -0.04, 0.34, 0.1], ['ribs', 0, 0.36, 0], ['skull', 0.02, 0.86, 0.15], ['cap', 0.3, 1.1, 0.7],
  ['pelvis', 0, -0.12, 0], ['femur', -0.13, -0.5, 0.12], ['femur', 0.13, -0.5, -0.12], ['shin', -0.16, -1.0, 0.05],
  ['shin', 0.17, -0.98, -0.08], ['shin', -0.34, 0.28, 0.35], ['shin', 0.34, 0.3, -0.3], ['shin', -0.42, -0.04, 0.15],
  ['shin', 0.43, 0.0, -0.2], ['hand', -0.46, -0.24, 0.3], ['hand', 0.47, -0.2, -0.4],
];
const TRASH = ['news', 'news', 'ball', 'ball', 'can', 'can', 'bag', 'card', 'bottle', 'rag'];
const RUBBLE = ['conc', 'conc', 'conc2', 'conc2', 'asph', 'brick', 'brick', 'rebar', 'rubble', 'rubble'];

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
    g.rect(4, 4, CELL - 8, CELL - 8); // keep a clear margin so mip levels don't bleed between cells
    g.clip();
    PAINT[name](g, mulberry32(1000 + i * 77));
    g.restore();
  });
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}

export class Litter {
  constructor() {
    const mat = new THREE.MeshLambertMaterial({ map: atlasTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
    // each instance picks its own cell of the atlas
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aCell;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = aCell.xy + uv * aCell.zw;');
    };
    toonify(mat);
    mat.customProgramCacheKey = () => 'toon-litter';
    this.mat = mat;
    // a flat quad on the road; image top toward the road ahead, image right to the road's right
    this.geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI);
    this.chunks = new Set();
    this.active = new Set();
    this.F = {};
    this.M = new THREE.Matrix4();
    this.Q = new THREE.Quaternion();
    this.Q2 = new THREE.Quaternion();
    this.E = new THREE.Euler(0, 0, 0, 'YXZ');
    this.S = new THREE.Vector3();
    this.T = new THREE.Vector3();
    this.hits = [];
    this.t = 0;
  }

  /** Scatter litter over one chunk of road and add its mesh to group. */
  build(L, group, s0, s1, rng) {
    const F = this.F;
    const near = (list, pad) => list.filter((g) => g.s1 > s0 - pad && g.s0 < s1 + pad);
    const holes = [...near(L.gaps, 10), ...near(L.edges, 10)];
    const cars = L.hazards.filter((h) => h.s > s0 - 10 && h.s < s1 + 10);
    const pieces = [];
    for (let s = s0 + rng.range(3, 14); s < s1; s += rng.range(9, 22)) {
      if (s < 70 || s > L.rampDownS - 40) continue;
      frameAt(L, s, F);
      if (F.type === SEC.RAMP_UP || F.type === SEC.RAMP_DOWN) continue;
      if (holes.some((g) => s > g.s0 - 7 && s < g.s1 + 7)) continue;
      const lim = F.half - 0.9;
      const x = rng.range(-lim, lim);
      if (cars.some((h) => Math.abs(h.s - s) < 5 && Math.abs(h.x - x) < 3.2)) continue;
      const roll = rng();
      const yaw = rng.range(-Math.PI, Math.PI);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const put = (name, u, v, turn, layer) => {
        const [, size, cls] = PIECES[name];
        const w = size, l = size;
        const ps = s + u * sy + v * cy, px = x + u * cy - v * sy;
        if (Math.abs(px) > F.half - 0.35) return;
        pieces.push({ name, cell: CELLS.indexOf(PIECES[name][0]), w, l, cls: CLS[cls], r: size * 0.38,
          s: ps, x: px, h: 0, base: 0.025 + layer * 0.006, yaw: yaw + turn, tx: 0, tz: 0,
          vs: 0, vx: 0, vh: 0, wy: 0, wt: 0, wr: 0, cool: 0, seed: rng() * 6.28, tint: rng.range(0.82, 1.08), sleep: true });
      };
      if (roll < 0.14) {
        // a courier who never made it, scale ~1.8 m
        SKELETON.forEach(([n, u, v, turn], i) => put(n, u * SK, v * SK, turn + rng.range(-0.15, 0.15), i));
      } else {
        const list = roll < 0.6 ? TRASH : RUBBLE;
        const n = rng.int(4, 9);
        for (let i = 0; i < n; i++) {
          const a = rng.range(0, 6.28), d = Math.sqrt(rng()) * 2.2;
          put(rng.pick(list), Math.cos(a) * d, Math.sin(a) * d, rng.range(-3, 3), i);
        }
      }
    }
    if (!pieces.length) return;
    const im = new THREE.InstancedMesh(this.geo, this.mat, pieces.length);
    const cell = new Float32Array(pieces.length * 4);
    const col = new THREE.Color();
    pieces.forEach((p, i) => {
      const c = p.cell % COLS, r = Math.floor(p.cell / COLS);
      cell.set([c / COLS, 1 - (r + 1) / ROWS, 1 / COLS, 1 / ROWS], i * 4);
      im.setColorAt(i, col.setScalar(p.tint));
      p.i = i;
    });
    im.geometry = this.geo.clone();
    im.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 4));
    im.receiveShadow = true;
    im.frustumCulled = false; // pieces fly about; a chunk is only 80 m long
    im.userData.ownGeo = true;
    const ch = { im, pieces, L, group };
    pieces.forEach((p) => { p.ch = ch; this.place(ch, p); });
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
    this.chunks.add(ch);
  }

  place(ch, p) {
    const F = frameAt(ch.L, p.s, this.F);
    this.T.copy(F.pos).addScaledVector(F.right, p.x);
    this.T.y += p.base + p.h;
    this.E.set(p.tx, F.heading + p.yaw, p.tz);
    this.Q.setFromEuler(this.E);
    const k = p.gone ? 0 : 1;
    this.S.set(p.w * k, 1, p.l * k);
    ch.im.setMatrixAt(p.i, this.M.compose(this.T, this.Q, this.S));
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
    p.sleep = false;
    this.active.add(p);
    if (strength > 0.9) this.hits.push(p);
  }

  /** Hit-test against the bike and fly whatever was hit. Returns pieces hit hard this frame. */
  update(dt, P) {
    this.t += dt;
    this.hits.length = 0;
    const onRoad = !P.falling && (P.yAir || 0) < 0.5;
    const dirty = new Set();
    for (const ch of this.chunks) {
      let root = ch.group;
      while (root.parent) root = root.parent;
      if (!root.isScene) { this.chunks.delete(ch); for (const p of ch.pieces) this.active.delete(p); continue; }
      if (!onRoad || P.v < 2) continue;
      for (const p of ch.pieces) {
        const ds = p.s - P.s;
        if (ds < -1.1 || ds > 1.3 || p.cool > 0 || p.gone || p.h > 0.9) continue;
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
          // land flat, face up or face down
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
      const F = frameAt(p.ch.L, p.s, this.F);
      const lim = F.half - 0.2 - p.r * 0.5;
      if (Math.abs(p.x) > lim) { p.x = Math.sign(p.x) * lim; p.vx *= -0.35; }
      this.place(p.ch, p);
      dirty.add(p.ch);
    }
    for (const ch of dirty) ch.im.instanceMatrix.needsUpdate = true;
    return this.hits;
  }

  clear() {
    this.chunks.clear();
    this.active.clear();
  }
}
