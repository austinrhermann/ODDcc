// Roadside furniture after the owner's Detroit freeway photos (the Lodge, I-96, M-39 and I-75): truss
// sign gantries and cantilever sign arms over the route, post signs on the barrier (speed limit, merge,
// exit, chevrons round tight bends, the old North Lodge shield), monopole billboards out beside the
// freeway, caged footbridges and a rail bridge across it, and rusted steel girders under the crossings.
// Everything is boxes UV'd into one painted atlas, so a chunk's worth is one mesh and one material.
// The billboard copy is made up in the spirit of the photos (no real brands or faces).
import * as THREE from 'three';
import { toonMaterial, enableCutout } from './materials.js';
import { megaCanvas } from './megafont.js';
import { mulberry32 } from './rng.js';
import { frameAt, LANE_W, SHOULDER, BARRIER_H, BARRIER_W, GROUND_Y, SEC, FOOT_W, RAIL_W, TUNNEL_H } from './track.js';

const GANTRY_EVERY = [190, 310]; // m between truss sign gantries over the route
const CANTI_EVERY = [225, 400]; // m between cantilever sign arms
const POST_EVERY = [70, 150]; // m between post signs on the barrier
const BILL_EVERY = [43, 80]; // m between billboards (260–480 at first, then halved, then a third)
const CHEVRON_R = 150; // m: bends tighter than this get a run of chevrons on their outside barrier
const CHEVRON_GAP = 16; // m between chevrons
const CLEAR_S = 32; // m kept clear of crossings, tunnels, chutes and holes
const GANTRY_H = 7.4; // m from the road to the truss's top chord
const BILL_OUT = [7, 16]; // m from the deck's edge out to a billboard's pole
const BILL_W = 12.5, BILL_H = 4.3; // m, the billboard face
const BILL_LIFT = [4.5, 8]; // m from the road up to the face's bottom edge
const EDGE = SHOULDER + BARRIER_W; // deck beyond the outer lane edge

// ---------------- the atlas ----------------
const AW = 2048;
// [x, y, w, h] in atlas pixels
const CELLS = {
  steel: [0, 0, 128, 128], back: [128, 0, 128, 128], rust: [256, 0, 128, 128], conc: [384, 0, 128, 128],
  dark: [512, 0, 128, 128], red: [640, 0, 128, 128], beige: [768, 0, 128, 128], ballast: [896, 0, 128, 128],
  rail: [1024, 0, 128, 128], rustLt: [1152, 0, 128, 128], lamp: [1280, 0, 128, 128],
  // landmark buildings (landmarks.js): deco gold, roof-shack tin, brick and tarp, and the rooftop letters
  gold: [1408, 0, 128, 128], tin: [1536, 0, 128, 128], brick: [1664, 0, 128, 128], tarp: [1792, 0, 128, 128], crane: [1920, 0, 128, 128],
  sign0: [0, 1920, 1024, 128], sign1: [1024, 1920, 1024, 128],
  guide: [0, 128, 768, 576], tab: [768, 128, 384, 128], dist: [768, 256, 768, 384], lodge: [1536, 128, 384, 576],
  speed: [0, 704, 288, 384], merge: [288, 704, 288, 288], exit: [576, 704, 384, 480], chevron: [960, 704, 192, 256],
  // the freight bridge and the interchanges' extras
  blue: [288, 992, 288, 128], rack: [1152, 992, 384, 224], rackEnd: [1536, 1088, 192, 128], roof: [1728, 1088, 192, 128], crash: [1920, 1088, 128, 128], street: [288, 1120, 288, 96],
  clear: [1152, 704, 384, 96], streetA: [1152, 800, 384, 96], streetB: [1152, 896, 384, 96],
  guide2: [1536, 704, 512, 384],
  bb0: [0, 1216, 1024, 352], bb1: [1024, 1216, 1024, 352], bb2: [0, 1568, 1024, 352], bb3: [1024, 1568, 1024, 352],
};

const SIGN_TEXT = 0.8; // the green signs' lettering, against its first size
const GREEN = '#24704a', CREAM = '#e6e3d4', YEL = '#d9a521', INK = '#1b1b1a';

function paintAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = AW;
  const x = c.getContext('2d');
  const R = mulberry32(4242), rand = (a, b) => a + R() * (b - a);
  const cell = (k, fn) => { const [cx, cy, w, h] = CELLS[k]; x.save(); x.translate(cx, cy); x.beginPath(); x.rect(0, 0, w, h); x.clip(); fn(w, h); x.restore(); };
  const noise = (w, h, n, cols, a = [0.1, 0.3], sz = [2, 10]) => {
    for (let i = 0; i < n; i++) { x.globalAlpha = rand(...a); x.fillStyle = cols[i % cols.length]; x.fillRect(rand(0, w), rand(0, h), rand(...sz), rand(...sz)); }
    x.globalAlpha = 1;
  };
  const text = (t, cx, cy, h, col, weight = 0.8, align = 'center') => { x.strokeStyle = col; megaCanvas(x, t, cx, cy - h * 0.5, h, { align, weight }); };
  const border = (w, h, col, lw = 6, inset = 10, r = 14) => { x.strokeStyle = col; x.lineWidth = lw; x.beginPath(); x.roundRect(inset, inset, w - inset * 2, h - inset * 2, r); x.stroke(); };
  // weathering after the photos: sun-faded patches, rust run from the bolts, peeled film, shot holes
  const weather = (w, h, k = 1) => {
    for (let i = 0; i < 26 * k; i++) { x.fillStyle = `rgba(235,232,215,${rand(0.04, 0.14)})`; x.fillRect(rand(0, w), rand(0, h), rand(20, w / 3), rand(8, h / 4)); }
    for (let i = 0; i < 5 * k; i++) {
      const bx = rand(20, w - 20), by = rand(10, h * 0.5);
      x.fillStyle = '#6b3d22'; x.beginPath(); x.arc(bx, by, 5, 0, 6.3); x.fill();
      const g = x.createLinearGradient(0, by, 0, by + rand(30, h * 0.6));
      g.addColorStop(0, 'rgba(120,64,30,0.7)'); g.addColorStop(1, 'rgba(120,64,30,0)');
      x.fillStyle = g; x.fillRect(bx - 2, by, rand(3, 6), h);
    }
    for (let i = 0; i < 2 * k; i++) { // peeled film showing the grey sheet
      x.fillStyle = '#9a9c95'; x.beginPath();
      const px = rand(30, w - 30), py = rand(20, h - 20), r = rand(10, 28);
      for (let a = 0; a < 6.3; a += 0.7) x.lineTo(px + Math.cos(a) * r * rand(0.6, 1.2), py + Math.sin(a) * r * rand(0.5, 1));
      x.fill();
    }
    for (let i = 0; i < 4 * k; i++) { x.fillStyle = '#121212'; x.beginPath(); x.arc(rand(0, w), rand(0, h), rand(2.5, 5), 0, 6.3); x.fill(); }
  };
  // graffiti scrawl, after the tagged Lodge shield
  const tag = (cx, cy, s, col) => {
    x.strokeStyle = col; x.lineWidth = s * 0.09; x.lineCap = 'round'; x.globalAlpha = 0.85;
    x.beginPath(); x.moveTo(cx - s, cy);
    for (let i = 0; i < 9; i++) x.bezierCurveTo(cx + rand(-s, s), cy + rand(-s, s), cx + rand(-s, s), cy + rand(-s, s), cx + rand(-s, s), cy + rand(-s * 0.6, s * 0.6));
    x.stroke();
    for (let i = 0; i < 4; i++) { x.fillStyle = col; x.fillRect(cx + rand(-s, s), cy + rand(0, s * 0.6), x.lineWidth * 0.6, rand(s * 0.2, s * 0.7)); }
    x.globalAlpha = 1;
  };
  const arrow = (cx, cy, len, ang, col, wdt) => {
    x.save(); x.translate(cx, cy); x.rotate(ang); x.fillStyle = col;
    x.fillRect(-wdt / 2, -len * 0.15, wdt, len * 0.65);
    x.beginPath(); x.moveTo(-wdt * 1.6, -len * 0.1); x.lineTo(0, -len * 0.5); x.lineTo(wdt * 1.6, -len * 0.1); x.fill();
    x.restore();
  };
  const usShield = (cx, cy, s, num, top) => {
    x.fillStyle = CREAM; x.strokeStyle = INK; x.lineWidth = s * 0.05;
    x.beginPath();
    x.moveTo(cx - s, cy - s * 0.9); x.quadraticCurveTo(cx - s * 0.5, cy - s * 0.65, cx, cy - s * 0.95);
    x.quadraticCurveTo(cx + s * 0.5, cy - s * 0.65, cx + s, cy - s * 0.9);
    x.quadraticCurveTo(cx + s * 1.05, cy + s * 0.4, cx, cy + s);
    x.quadraticCurveTo(cx - s * 1.05, cy + s * 0.4, cx - s, cy - s * 0.9);
    x.fill(); x.stroke();
    if (top) { text(top, cx, cy - s * 0.5, s * 0.22, INK, 0.9); x.fillStyle = INK; x.fillRect(cx - s * 0.85, cy - s * 0.28, s * 1.7, s * 0.04); }
    text(num, cx, cy + (top ? s * 0.25 : s * 0.05), s * (top ? 0.7 : 0.75), INK, 1.3);
  };

  // plain finishes
  cell('steel', (w, h) => { x.fillStyle = '#80847f'; x.fillRect(0, 0, w, h); noise(w, h, 140, ['#a3a7a2', '#62665f', '#857e6e']); });
  cell('back', (w, h) => { x.fillStyle = '#a9aca8'; x.fillRect(0, 0, w, h); for (let y = 4; y < h; y += 10) { x.fillStyle = '#7d817e'; x.fillRect(0, y, w, 3); } for (const v of [18, 64, 110]) { x.fillStyle = '#c4c6c0'; x.fillRect(v, 0, 9, h); } noise(w, h, 60, ['#6e5a48', '#c9cbc5']); });
  cell('rust', (w, h) => { x.fillStyle = '#5e4a3e'; x.fillRect(0, 0, w, h); noise(w, h, 260, ['#8a4e2c', '#3b2f2a', '#a0683c', '#6d6a5c'], [0.2, 0.6], [2, 14]); });
  cell('rustLt', (w, h) => { x.fillStyle = '#7d7466'; x.fillRect(0, 0, w, h); noise(w, h, 200, ['#a0683c', '#8a4e2c', '#5c5246'], [0.2, 0.6], [2, 16]); });
  cell('conc', (w, h) => { x.fillStyle = '#b8b1a2'; x.fillRect(0, 0, w, h); noise(w, h, 160, ['#cfc8b8', '#8f897c', '#6f7a5a'], [0.1, 0.35], [2, 18]); });
  cell('dark', (w, h) => { x.fillStyle = '#2a2b2c'; x.fillRect(0, 0, w, h); noise(w, h, 80, ['#45403a', '#161616', '#5a4232']); });
  cell('red', (w, h) => { x.fillStyle = '#a3382f'; x.fillRect(0, 0, w, h); noise(w, h, 160, ['#c4574a', '#7a2a24', '#c9b8a2', '#6b3d22'], [0.15, 0.4], [2, 16]); });
  cell('beige', (w, h) => { x.fillStyle = '#c8bea4'; x.fillRect(0, 0, w, h); noise(w, h, 160, ['#ddd4bc', '#9c9078', '#8a5a3a'], [0.15, 0.4], [2, 16]); });
  cell('ballast', (w, h) => {
    x.fillStyle = '#6d665c'; x.fillRect(0, 0, w, h); noise(w, h, 500, ['#8c857a', '#4a4540', '#a39a8a'], [0.3, 0.7], [2, 5]);
    for (let y = 4; y < h; y += 13) { x.fillStyle = '#3b3029'; x.fillRect(8, y, w - 16, 6); }
  });
  cell('rail', (w, h) => { x.fillStyle = '#4a3a30'; x.fillRect(0, 0, w, h); x.fillStyle = '#9a9690'; x.fillRect(0, 0, w, h * 0.25); noise(w, h, 80, ['#7a4a2a']); });
  cell('blue', (w, h) => { x.fillStyle = '#86aec4'; x.fillRect(0, 0, w, h); noise(w, h, 150, ['#a5c6d4', '#6b94ae', '#b9cdd0'], [0.12, 0.4], [4, 30]); for (let i = 0; i < 16; i++) { x.fillStyle = `rgba(120,66,34,${rand(0.25, 0.6)})`; x.fillRect(rand(0, w), h - rand(4, 40), rand(2, 10), 40); } x.fillStyle = 'rgba(40,60,75,0.35)'; x.fillRect(0, h - 6, w, 6); });
  // an autorack: galvanised screens between orange posts, a white roof rib, rust and tags along the sill
  cell('rack', (w, h) => {
    x.fillStyle = '#7e8480'; x.fillRect(0, 0, w, h);
    for (let yy = 8; yy < h; yy += 7) { x.fillStyle = 'rgba(48,54,54,0.5)'; x.fillRect(0, yy, w, 2); }
    for (let xx = 0; xx < w; xx += 6) { x.fillStyle = 'rgba(60,66,66,0.3)'; x.fillRect(xx, 0, 2, h); }
    for (let xx = 40; xx < w - 40; xx += 52) for (const yy of [30, 80, 130]) { x.fillStyle = `rgba(178,186,182,${rand(0.15, 0.5)})`; x.fillRect(xx, yy, 44, 34); }
    x.fillStyle = '#c08436'; for (let k = 0; k <= 8; k++) x.fillRect(k * (w - 9) / 8, 0, 9, h); x.fillRect(0, 0, 34, h); x.fillRect(w - 34, 0, 34, h); x.fillRect(0, h - 18, w, 18); x.fillRect(0, 0, w, 7);
    noise(w, h, 130, ['#6b3d22', '#8a4e2c', '#d8a45c', '#5c5246'], [0.15, 0.45], [2, 14]);
    tag(w * 0.3, h * 0.78, 34, '#d9d6cc'); tag(w * 0.7, h * 0.76, 28, '#2b4a7a');
  });
  cell('rackEnd', (w, h) => { x.fillStyle = '#b87c32'; x.fillRect(0, 0, w, h); x.fillStyle = 'rgba(60,36,18,0.5)'; for (let xx = 10; xx < w; xx += 22) x.fillRect(xx, 0, 4, h); noise(w, h, 90, ['#6b3d22', '#d8a45c'], [0.2, 0.5], [2, 14]); });
  cell('roof', (w, h) => { x.fillStyle = '#a8aba4'; x.fillRect(0, 0, w, h); for (let xx = 0; xx < w; xx += 8) { x.fillStyle = 'rgba(60,60,58,0.35)'; x.fillRect(xx, 0, 3, h); } noise(w, h, 60, ['#7a5a3a', '#c9cbc5']); });
  cell('crash', (w, h) => { x.fillStyle = '#d9a521'; x.fillRect(0, 0, w, h); x.fillStyle = '#1b1b1a'; for (let k = -2; k < 5; k++) { x.beginPath(); x.moveTo(k * 40, 0); x.lineTo(k * 40 + 18, 0); x.lineTo(k * 40 + 60, h); x.lineTo(k * 40 + 42, h); x.fill(); } noise(w, h, 60, ['#6b3d22', '#e8d9a0']); });
  cell('street', (w, h) => { x.fillStyle = '#5c6a3c'; x.fillRect(0, 0, w, h); noise(w, h, 700, ['#7c7a44', '#46562e', '#8a8250', '#6d5c3c'], [0.25, 0.6], [2, 9]); });
  cell('lamp', (w, h) => { x.fillStyle = '#d8d2bc'; x.fillRect(0, 0, w, h); });
  cell('gold', (w, h) => { x.fillStyle = '#b88a3e'; x.fillRect(0, 0, w, h); noise(w, h, 160, ['#d8aa58', '#7a5a2a', '#5e6a4a'], [0.15, 0.45], [2, 16]); });
  cell('tin', (w, h) => { x.fillStyle = '#7d8478'; x.fillRect(0, 0, w, h); for (let i = 0; i < w; i += 8) { x.fillStyle = 'rgba(30,30,30,0.25)'; x.fillRect(i, 0, 2, h); } noise(w, h, 200, ['#8a4e2c', '#a0a59a', '#5c5246'], [0.2, 0.6], [2, 14]); });
  cell('brick', (w, h) => { x.fillStyle = '#8a4a34'; x.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 10) { x.fillStyle = 'rgba(40,24,18,0.5)'; x.fillRect(0, y, w, 2); } noise(w, h, 120, ['#a65e44', '#5e3224', '#7a7a66'], [0.15, 0.4], [2, 12]); });
  cell('tarp', (w, h) => { x.fillStyle = '#2f5d8a'; x.fillRect(0, 0, w, h); noise(w, h, 140, ['#3f74a8', '#22445f', '#6d6a5c'], [0.15, 0.45], [4, 24]); });
  cell('crane', (w, h) => { x.fillStyle = '#c2402c'; x.fillRect(0, 0, w, h); noise(w, h, 140, ['#d8603e', '#7a2a24', '#5e4a3e'], [0.15, 0.4], [2, 12]); });
  // rooftop letters on a see-through ground (the material's alphaTest cuts it out), a dark rim under the tubes
  const letters = (k, word) => cell(k, (w, h) => {
    x.clearRect(0, 0, w, h);
    text(word, w / 2, h / 2, h * 0.72, '#4a1810', 2.6);
    text(word, w / 2, h / 2, h * 0.72, '#ff5a3a', 1.2);
  });
  letters('sign0', 'MOTOR HOTEL');
  letters('sign1', 'TIRE CITY');

  // the Lodge Fwy guide sign: EXIT ONLY strip, route markers, two lines
  cell('guide', (w, h) => {
    x.fillStyle = GREEN; x.fillRect(0, 0, w, h);
    const sh = h * 0.2;
    x.fillStyle = YEL; x.fillRect(0, h - sh, w, sh);
    border(w, h - sh + 6, CREAM, 6, 10, 18);
    // a diamond state marker and a shield, after the Exit 8 sign
    x.save(); x.translate(w * 0.32, h * 0.2); x.rotate(Math.PI / 4); x.fillStyle = CREAM; x.fillRect(-48, -48, 96, 96); x.restore();
    text('10', w * 0.32, h * 0.2, 44 * SIGN_TEXT, INK, 1.2);
    usShield(w * 0.6, h * 0.2, 58, '24');
    text('LODGE FWY', w / 2, h * 0.47, 62 * SIGN_TEXT, CREAM, 0.85);
    text('TELEGRAPH RD', w / 2, h * 0.65, 62 * SIGN_TEXT, CREAM, 0.85);
    text('EXIT ONLY', w / 2, h - sh / 2, 56 * SIGN_TEXT, INK, 1);
    arrow(w * 0.12, h - sh / 2, 74, Math.PI / 4, INK, 10);
    arrow(w * 0.88, h - sh / 2, 74, Math.PI / 4, INK, 10);
    weather(w, h, 1.4);
  });
  cell('guide2', (w, h) => {
    x.fillStyle = GREEN; x.fillRect(0, 0, w, h); border(w, h, CREAM);
    usShield(w * 0.5, h * 0.22, 52, '10', 'MICHIGAN');
    text('NORTH', w / 2, h * 0.5, 46 * SIGN_TEXT, CREAM);
    text('SOUTHFIELD', w / 2, h * 0.7, 52 * SIGN_TEXT, CREAM);
    text('1/2 MILE', w / 2, h * 0.87, 38 * SIGN_TEXT, CREAM);
    weather(w, h, 1.2);
  });
  cell('tab', (w, h) => { x.fillStyle = GREEN; x.fillRect(0, 0, w, h); border(w, h, CREAM, 5, 8, 10); text('EXIT 8', w / 2, h / 2, 62 * SIGN_TEXT, CREAM); weather(w, h, 0.5); });
  // the distance sign hung off a bridge, its corner bent down
  cell('dist', (w, h) => {
    x.fillStyle = GREEN; x.fillRect(0, 0, w, h); border(w, h, CREAM, 6, 10, 22);
    [['CHICAGO BLVD', '1/4'], ['PALLISTER AVE', '1 1/4'], ['W GRAND BLVD', '1 1/2']].forEach(([a, b], i) => {
      const y = h * (0.24 + i * 0.27);
      text(a, 50, y, 62 * SIGN_TEXT, CREAM, 0.85, 'left');
      text(b, w - 50, y, 62 * SIGN_TEXT, CREAM, 0.85, 'right');
    });
    weather(w, h, 1.2);
  });
  // NORTH LODGE FWY. / the old MICHIGAN US 10 shield / KEEP LEFT, tagged and peeling
  cell('lodge', (w, h) => {
    x.fillStyle = '#2b7a50'; x.fillRect(0, 0, w, h); border(w, h, CREAM, 6, 8, 10);
    text('NORTH', w / 2, h * 0.08, 52 * SIGN_TEXT, CREAM, 0.9);
    text('LODGE', w / 2, h * 0.18, 52 * SIGN_TEXT, CREAM, 0.9);
    text('FWY.', w / 2, h * 0.28, 52 * SIGN_TEXT, CREAM, 0.9);
    usShield(w / 2, h * 0.56, 104, '10', 'MICHIGAN');
    text('KEEP LEFT', w / 2, h * 0.86, 50 * SIGN_TEXT, CREAM, 0.9);
    x.fillStyle = '#141414'; x.fillRect(w * 0.36, h * 0.92, w * 0.5, h * 0.05);
    tag(w * 0.55, h * 0.55, 70, '#8fd1c0');
    tag(w * 0.22, h * 0.93, 34, '#dfe8e4');
    weather(w, h, 1);
  });
  cell('speed', (w, h) => {
    x.fillStyle = '#e8e6dc'; x.fillRect(0, 0, w, h); border(w, h, INK, 5, 9, 12);
    text('SPEED', w / 2, h * 0.17, 48, INK, 0.9); text('LIMIT', w / 2, h * 0.36, 48, INK, 0.9); text('55', w / 2, h * 0.7, 130, INK, 1.4);
    weather(w, h, 0.8);
  });
  // a merge sign, drawn turned back 45° so it stands upright on the diamond panel
  cell('merge', (w, h) => {
    x.fillStyle = '#e2b52c'; x.fillRect(0, 0, w, h);
    x.save(); x.translate(w / 2, h / 2); x.rotate(-Math.PI / 4);
    x.strokeStyle = INK; x.lineWidth = 5; x.strokeRect(-w * 0.44, -h * 0.44, w * 0.88, h * 0.88);
    x.fillStyle = INK; x.fillRect(-9, -50, 18, 130);
    x.beginPath(); x.moveTo(-34, -40); x.lineTo(0, -95); x.lineTo(34, -40); x.fill();
    x.save(); x.translate(10, 40); x.rotate(0.6); x.fillRect(-7, -42, 14, 54); x.restore();
    x.restore();
    weather(w, h, 0.7);
  });
  // EXIT 7B and its 30 MPH plate, after the sign on the ramp pier
  cell('exit', (w, h) => {
    const gh = h * 0.76;
    x.fillStyle = GREEN; x.fillRect(0, 0, w, gh); border(w, gh, CREAM, 5, 9, 8);
    text('EXIT 7B', w / 2, gh * 0.2, 62 * SIGN_TEXT, CREAM);
    arrow(w / 2, gh * 0.62, 170, -0.45, CREAM, 26);
    x.fillStyle = YEL; x.fillRect(0, gh, w, h - gh); x.strokeStyle = INK; x.lineWidth = 4; x.strokeRect(6, gh + 4, w - 12, h - gh - 10);
    text('30 MPH', w / 2, gh + (h - gh) / 2, 66 * SIGN_TEXT, INK, 1);
    weather(w, h, 0.8);
  });
  cell('chevron', (w, h) => {
    x.fillStyle = '#e2a32a'; x.fillRect(0, 0, w, h);
    x.fillStyle = INK; x.beginPath();
    x.moveTo(w * 0.68, h * 0.12); x.lineTo(w * 0.3, h * 0.5); x.lineTo(w * 0.68, h * 0.88); x.lineTo(w * 0.86, h * 0.88); x.lineTo(w * 0.48, h * 0.5); x.lineTo(w * 0.86, h * 0.12); x.fill();
    weather(w, h, 0.4);
  });
  cell('clear', (w, h) => { x.fillStyle = YEL; x.fillRect(0, 0, w, h); x.strokeStyle = INK; x.lineWidth = 4; x.strokeRect(5, 5, w - 10, h - 10); text('14 FT 0 IN', w / 2, h / 2, 54, INK, 1.1); weather(w, h, 0.4); });
  cell('streetA', (w, h) => { x.fillStyle = GREEN; x.fillRect(0, 0, w, h); border(w, h, CREAM, 4, 6, 10); text('MONTEREY AVE', w / 2, h / 2, 46 * SIGN_TEXT, CREAM); weather(w, h, 0.3); });
  cell('streetB', (w, h) => { x.fillStyle = GREEN; x.fillRect(0, 0, w, h); border(w, h, CREAM, 4, 6, 10); text('HIGHLAND AVE', w / 2, h / 2, 46 * SIGN_TEXT, CREAM); weather(w, h, 0.3); });

  // billboards: vinyl faded, torn and flapping (the copy is made up)
  const vinylTears = (w, h) => {
    for (let i = 0; i < 5; i++) {
      x.fillStyle = 'rgba(30,28,26,0.9)'; x.beginPath();
      const tx = rand(0, w), ty = rand(0, h), r = rand(20, 70);
      x.moveTo(tx, ty); for (let a = 0; a < 6.3; a += 0.8) x.lineTo(tx + Math.cos(a) * r * rand(0.3, 1.3), ty + Math.sin(a) * r * rand(0.2, 0.9)); x.fill();
    }
    for (let i = 0; i < 30; i++) { x.fillStyle = `rgba(240,238,228,${rand(0.05, 0.18)})`; x.fillRect(rand(0, w), rand(0, h), rand(40, 260), rand(20, 90)); }
    x.fillStyle = 'rgba(90,70,50,0.35)'; for (let i = 0; i < 14; i++) x.fillRect(rand(0, w), 0, rand(4, 12), rand(h * 0.3, h));
  };
  cell('bb0', (w, h) => { // after the roadside sermon
    x.fillStyle = '#d6e0e6'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#231a2a'; x.fillRect(0, h * 0.68, w, h * 0.32);
    text('DISCOVER WHY', 60, h * 0.2, 78, '#1d2340', 1.1, 'left');
    text('YOU WERE LEFT BEHIND', 60, h * 0.47, 62, '#1d2340', 0.95, 'left');
    text('(555) FOR-TRUTH', w * 0.55, h * 0.83, 54, '#e9e6f0', 0.9);
    x.fillStyle = '#1a1622'; x.save(); x.translate(w * 0.86, h * 0.32); x.rotate(-0.25); x.fillRect(-80, -60, 160, 120); x.fillStyle = '#b9b6ad'; x.fillRect(-70, 10, 140, 18); x.restore();
    vinylTears(w, h);
  });
  cell('bb1', (w, h) => { // a watching face, as the drone company's
    const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#7a1c12'); g.addColorStop(1, '#c7472a');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#e8d9c0'; x.lineWidth = 4; x.strokeRect(24, 24, w * 0.56, h - 48);
    text('0-MEGA', w * 0.3, h * 0.3, 92, '#f1e4cc', 1.2);
    text('IS ALWAYS WATCHING', w * 0.3, h * 0.62, 42, '#f1e4cc', 0.9);
    // the drone's eye
    x.fillStyle = '#e9e1cf'; x.beginPath(); x.ellipse(w * 0.79, h * 0.47, 120, 60, 0, 0, 6.3); x.fill();
    x.fillStyle = '#20120e'; x.beginPath(); x.arc(w * 0.79, h * 0.47, 48, 0, 6.3); x.fill();
    x.fillStyle = '#e0412a'; x.beginPath(); x.arc(w * 0.79, h * 0.47, 18, 0, 6.3); x.fill();
    text('555-NO-RIGHTS', w * 0.79, h * 0.86, 34, '#f1e4cc', 0.8);
    vinylTears(w, h);
  });
  cell('bb2', (w, h) => { // a homecoming ad for a deli that is long gone
    x.fillStyle = '#ece6da'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#c44a2e'; x.fillRect(0, 0, w, 22); x.fillRect(0, h - 26, w, 26);
    x.strokeStyle = '#c44a2e'; megaCanvas(x, 'HOLTZ\'S', 60, h * 0.12, 120, { weight: 1.5 });
    text('WELCOMES YOU BACK HOME', 60, h * 0.78, 50, '#3d3a36', 0.95, 'left');
    x.fillStyle = '#a3542c'; x.beginPath(); x.roundRect(w * 0.66, h * 0.2, 150, 170, 20); x.fill();
    x.fillStyle = '#c73f2b'; x.beginPath(); x.roundRect(w * 0.84, h * 0.12, 130, 200, 16); x.fill();
    x.fillStyle = '#e8e2cf'; x.fillRect(w * 0.85, h * 0.38, 110, 50);
    vinylTears(w, h);
  });
  cell('bb3', (w, h) => { // stripped to the backing, a strip of old copy left
    x.fillStyle = '#8f8c84'; x.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 44) { x.fillStyle = 'rgba(60,58,54,0.5)'; x.fillRect(0, y, w, 3); }
    x.fillStyle = '#2f5d8a'; x.fillRect(w * 0.55, h * 0.1, w * 0.45, h * 0.5);
    text('SPACE FOR LEASE', w * 0.77, h * 0.35, 40, '#e9e6dc', 0.9);
    vinylTears(w, h);
  });

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}

/** The one material every roadside piece shares, made at boot so the warm-up compiles it. */
export function roadsideMaterial(like = null, decay = 0) {
  // (still: without the PS1 texture warp, which dragged the next swatch's paint along the rail lines' long slabs)
  // (alphaTest: the rooftop letters' cells are see-through round the letters; every other cell is opaque)
  return enableCutout(toonMaterial({ map: like ? like.map : paintAtlas(), alphaTest: 0.5 }, { decay, still: !!like }));
}

// ---------------- boxes into one geometry ----------------
const TEMPLATE = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
const uvRect = (k) => {
  const [x, y, w, h] = CELLS[k], e = (w === 128 && h === 128 ? 14 : 1.5) / AW; // (plain swatches well in from their edges: shrunk for the PS1 look, a neighbour's paint would show)
  return [x / AW + e, 1 - (y + h) / AW + e, w / AW - 2 * e, h / AW - 2 * e];
};

export class Boxes {
  constructor() { this.pos = []; this.nor = []; this.uv = []; }
  /**
   * A box of size (sx, sy, sz) at p, turned yaw about up, then pitch, then roll (as 'YXZ'). Every face
   * takes swatch `mat`, except the +z face, which takes `front` when given (a sign's face).
   */
  add(mat, p, sx, sy, sz, yaw = 0, pitch = 0, roll = 0, front = null) {
    const M = this.M || (this.M = new THREE.Matrix4()), E = this.E || (this.E = new THREE.Euler()), Q = this.Q || (this.Q = new THREE.Quaternion());
    const N = this.N || (this.N = new THREE.Matrix3()), v = this.v || (this.v = new THREE.Vector3());
    E.set(pitch, yaw, roll, 'YXZ');
    M.compose(p, Q.setFromEuler(E), v.set(sx, sy, sz));
    N.setFromMatrix4(M).invert().transpose();
    const P = TEMPLATE.attributes.position, Nn = TEMPLATE.attributes.normal, U = TEMPLATE.attributes.uv;
    const rm = uvRect(mat), rf = front ? uvRect(front) : rm;
    for (let i = 0; i < 36; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(M); this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(Nn, i).applyMatrix3(N).normalize(); this.nor.push(v.x, v.y, v.z);
      const r = Math.floor(i / 6) === 4 ? rf : rm;
      this.uv.push(r[0] + U.getX(i) * r[2], r[1] + U.getY(i) * r[3]);
    }
  }
  /** A flat panel a, b, c, d (going round it), facing n: for long ground and walls that bend with the road. */
  quad(mat, a, b, c, d, n) {
    const r = uvRect(mat), P = [a, b, c, d], U = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const e = (this.v || (this.v = new THREE.Vector3())).subVectors(b, a), f = (this.d || (this.d = new THREE.Vector3())).subVectors(c, a);
    const ord = e.cross(f).dot(n) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const i of ord) { this.pos.push(P[i].x, P[i].y, P[i].z); this.nor.push(n.x, n.y, n.z); this.uv.push(r[0] + U[i][0] * r[2], r[1] + U[i][1] * r[3]); }
  }
  /** A beam from a to b, of cross-section w × h, its h axis kept as upright as the beam allows. */
  beam(mat, a, b, w, h = w) {
    const d = this.d || (this.d = new THREE.Vector3());
    d.subVectors(b, a);
    const len = d.length();
    if (len < 1e-4) return;
    const yaw = Math.atan2(d.x, d.z), pitch = -Math.asin(THREE.MathUtils.clamp(d.y / len, -1, 1));
    this.add(mat, (this.mid || (this.mid = new THREE.Vector3())).addVectors(a, b).multiplyScalar(0.5), w, h, len, yaw, pitch, 0);
  }
  mesh(material) {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.castShadow = m.receiveShadow = true;
    m.userData.ownGeo = true;
    return m;
  }
}

// a point in a road frame F: x metres right, y up, z ahead
const at = (F, x, y, z, out = new THREE.Vector3()) => out.set(
  F.pos.x + F.right.x * x + Math.sin(F.heading) * z, F.pos.y + y, F.pos.z + F.right.z * x + Math.cos(F.heading) * z);

// ---------------- where things go (once a level) ----------------
/** Lays out the roadside along the whole route: a list of { kind, s, side, ... }, sorted by s. */
export function planRoadside(world) {
  const L = world.L;
  const R = mulberry32((L.seed * 69069 + L.level * 977 + (L.tier || 0) * 31 + 1013904223) >>> 0);
  const rand = (a, b) => a + R() * (b - a);
  const out = [];
  if (L.extras === false) return out; // the title's view keeps its look
  const s0 = L.rampUpS + 120, s1 = L.rampDownS - 160;
  const blocked = (s, pad = CLEAR_S) =>
    L.sections.some((sc) => sc.type !== SEC.ROAD && s > sc.s0 - pad && s < sc.s1 + pad) ||
    L.crossings.some((c) => Math.abs(c.s - s) < pad) ||
    L.gaps.some((q) => s > q.s0 - pad * 0.5 && s < q.s1 + pad * 0.5) ||
    (L.interchanges || []).some((ic) => Math.abs(s - ic.s) < ic.reach + 15) ||
    (L.xtowers || []).some((t) => Math.abs(s - t.s) < pad + 40);
  const barrierGone = (s, side) => world.openEdge(s, side) || L.edges.some((e) => e.side === side && s > e.s0 - 6 && s < e.s1 + 6) ||
    L.parallels.some((p) => p.side === side && s > p.s0 && s < p.s1);
  const bend = (s) => { const a = Math.max(0, s - 12), b = Math.min(L.n - 1, s + 12); return (L.hd[b] - L.hd[a]) / (b - a); };

  for (let s = s0 + rand(60, 200); s < s1; s += rand(...GANTRY_EVERY)) {
    if (blocked(s, 40) || Math.abs(bend(s)) > 1 / 300) continue;
    out.push({ kind: 'gantry', s, seed: R() * 1e9 | 0 });
  }
  for (let s = s0 + rand(200, 400); s < s1; s += rand(...CANTI_EVERY)) {
    const side = R() < 0.5 ? -1 : 1;
    if (blocked(s, 40) || barrierGone(s, side) || out.some((o) => Math.abs(o.s - s) < 60)) continue;
    out.push({ kind: 'canti', s, side, seed: R() * 1e9 | 0 });
  }
  // chevrons round the outside of tight bends
  for (let s = s0; s < s1; s += 6) {
    const k = bend(s);
    if (Math.abs(k) < 1 / CHEVRON_R) continue;
    let e = s;
    while (e < s1 && Math.abs(bend(e)) >= 1 / CHEVRON_R) e += 6;
    const side = Math.sign(k); // heading growing turns left, so the outside is on the right
    for (let u = s + 4; u < e; u += CHEVRON_GAP) if (!blocked(u, 10) && !barrierGone(u, side)) out.push({ kind: 'post', type: 'chevron', s: u, side, seed: R() * 1e9 | 0 });
    s = e + 40;
  }
  // big green signs hung over the mouth of every tunnel
  for (const sc of L.sections) if (sc.type === SEC.TUNNEL && sc.s0 > s0 - 100 && sc.s0 < s1 + 100) out.push({ kind: 'portal', s: sc.s0, seed: R() * 1e9 | 0 });
  const POSTS = ['speed', 'speed', 'merge', 'exit', 'lodge', 'lodge'];
  for (let s = s0 + rand(20, 80); s < s1; s += rand(...POST_EVERY)) {
    const side = R() < 0.5 ? -1 : 1;
    const type = POSTS[(R() * POSTS.length) | 0];
    if (blocked(s, 12) || barrierGone(s, side) || out.some((o) => Math.abs(o.s - s) < 14)) continue;
    out.push({ kind: 'post', type, s, side, seed: R() * 1e9 | 0 });
  }
  for (let s = s0 + rand(80, 250); s < s1; s += rand(...BILL_EVERY)) {
    if (blocked(s, 20)) continue;
    const F = frameAt(L, s, {});
    // try this side, then the other, near then further out, before giving the spot up
    const first = R() < 0.5 ? -1 : 1, face = (R() * 4) | 0, lift = rand(...BILL_LIFT), seed = R() * 1e9 | 0;
    const tries = [[first, rand(...BILL_OUT)], [-first, rand(...BILL_OUT)], [first, BILL_OUT[1] + 8], [-first, BILL_OUT[1] + 8]];
    for (const [side, d] of tries) {
      const off = F.half + EDGE + d;
      const x = F.pos.x + F.right.x * side * off, z = F.pos.z + F.right.z * side * off;
      if (!world.clearOfRoute(x, z, BILL_W / 2 + 1, s)) continue;
      out.push({ kind: 'bill', s, side, off, face, lift, seed });
      break;
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

// ---------------- building the pieces ----------------
/**
 * Adds the roadside pieces planned between s0 and s1 to group (one mesh), and pushes each billboard's
 * footprint to foot so the city keeps off it.
 */
export function buildRoadside(world, group, s0, s1, foot) {
  const L = world.L;
  const plan = world.roadside || (world.roadside = planRoadside(world));
  const B = new Boxes();
  const F = {};
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  for (const o of plan) {
    if (o.s < s0 || o.s >= s1) continue;
    const R = mulberry32(o.seed), rand = (a, b) => a + R() * (b - a);
    frameAt(L, o.s, F);
    const xb = F.half + SHOULDER + BARRIER_W / 2; // the barrier's middle
    if (o.kind === 'gantry') gantry(B, F, xb, R, rand, p, q);
    else if (o.kind === 'canti') cantilever(B, F, xb, o.side, R, rand, p, q);
    else if (o.kind === 'post') post(B, F, xb, o, R, rand, p);
    else if (o.kind === 'portal') portal(B, F, R, rand, p, q);
    else if (o.kind === 'bill') {
      billboard(B, F, o, R, rand, p, q);
      const c = at(F, o.side * (o.off + 1), 0, 0);
      foot.push({ x: c.x, z: c.z, r: BILL_W / 2 + 2 });
    }
  }
  const m = B.mesh(world.mats.roadside);
  if (m) group.add(m);
}

// the truss gantry, after the owner's photo on the Lodge: two braced legs on footings, a box truss
// of chords, verticals and X lacing, and the signs hung on its face (some gone, some hanging loose)
function gantry(B, F, xb, R, rand, p, q) {
  const h = F.heading, span = xb + 0.6;
  const yb = GANTRY_H - 1.3, yt = GANTRY_H, zf = -0.6, zb = 0.6;
  for (const sd of [-1, 1]) {
    const x = sd * span;
    B.add('conc', at(F, x, BARRIER_H + 0.35, 0, p), 1.1, 0.7, 2.2, h);
    for (const z of [zf, zb]) B.add('steel', at(F, x, (BARRIER_H + 0.7 + yt) / 2, z, p), 0.28, yt - BARRIER_H - 0.7, 0.28, h);
    for (let y = BARRIER_H + 0.7; y < yb - 0.5; y += 1.4) {
      B.add('steel', at(F, x, y + 1.4, 0, p), 0.1, 0.1, 1.2, h);
      B.beam('steel', at(F, x, y, zf, p), at(F, x, y + 1.4, zb, q), 0.11);
    }
  }
  // chords
  for (const y of [yb, yt]) for (const z of [zf, zb]) B.beam('steel', at(F, -span, y, z, p), at(F, span, y, z, q), 0.22);
  const bays = Math.max(4, Math.round((span * 2) / 1.5)), bw = (span * 2) / bays;
  for (let i = 0; i <= bays; i++) {
    const x = -span + i * bw;
    for (const z of [zf, zb]) B.beam('steel', at(F, x, yb, z, p), at(F, x, yt, z, q), 0.13);
    B.beam('steel', at(F, x, yt, zf, p), at(F, x, yt, zb, q), 0.08);
    B.beam('steel', at(F, x, yb, zf, p), at(F, x, yb, zb, q), 0.08);
    if (i < bays) {
      const x2 = x + bw, flip = i % 2;
      for (const z of [zf, zb]) B.beam('steel', at(F, flip ? x : x2, yb, z, p), at(F, flip ? x2 : x, yt, z, q), 0.11);
      B.beam('steel', at(F, x, yt, zf, p), at(F, x2, yt, zb, q), 0.06);
    }
  }
  // signs on the face toward the courier: one per half, some gone, one may hang by a corner
  const signs = [['guide', 4.8, 3.6], ['dist', 5.0, 2.5], ['guide2', 4.4, 3.3]];
  for (const sd of [-1, 1]) {
    const r = R();
    if (r < 0.18) continue; // gone, the truss bare
    const [k, w, hh] = signs[(R() * signs.length) | 0];
    const x = sd * span * 0.48, y = (yb + yt) / 2 + 0.3;
    if (r < 0.32) {
      // hanging off one bolt, swung down
      const roll = sd * rand(0.35, 0.6);
      B.add('back', at(F, x + sd * 0.6, y - 1.2, zf - 0.25, p), w, hh, 0.1, h + Math.PI, rand(-0.1, 0.1), roll, k);
    } else if (r < 0.42) {
      // just the ribbed back of a sign that lost its face
      B.add('back', at(F, x, y, zf - 0.2, p), w, hh, 0.1, h + Math.PI, 0, 0);
    } else {
      B.add('back', at(F, x, y, zf - 0.2, p), w, hh, 0.1, h + Math.PI, 0, rand(-0.03, 0.03), k);
      if (k === 'guide' && R() < 0.7) B.add('back', at(F, x - sd * 0 + w * 0.3, y + hh / 2 + 0.3, zf - 0.22, p), 1.8, 0.6, 0.08, h + Math.PI, 0, 0, 'tab');
    }
    for (const dx of [-w * 0.3, w * 0.3]) B.add('steel', at(F, x + dx, y, zf - 0.1, p), 0.12, hh + 0.4, 0.12, h);
  }
  // now and then a panel came down and lies on the shoulder
  if (R() < 0.25) {
    const sd = R() < 0.5 ? -1 : 1;
    B.add('back', at(F, sd * (xb - 1.6), 0.08, rand(-6, 6), p), 4.2, 0.1, 2.6, h + rand(-0.4, 0.4), 0, 0);
  }
}

// signs over a tunnel's mouth: standing on its portal face (world.js: a band just under and over the
// roof line), two panels side by side, on short posts, one now and then hanging loose
function portal(B, F, R, rand, p, q) {
  const h = F.heading, w = F.half + EDGE;
  const kinds = [['guide', 4.8, 3.6], ['dist', 5.0, 2.5], ['guide2', 4.4, 3.3]];
  for (const sd of [-1, 1]) {
    if (R() < 0.12) continue;
    const [k, w0, h0] = kinds[(R() * kinds.length) | 0];
    const sc = Math.min(1, (w * 0.9) / w0); // fits its half of the mouth
    const ww = w0 * sc, hh = h0 * sc, x = sd * w * 0.48, y = TUNNEL_H + 0.25 + hh / 2;
    const roll = R() < 0.15 ? sd * rand(0.15, 0.35) : rand(-0.02, 0.02);
    B.add('back', at(F, x, y, -0.45, p), ww, hh, 0.1, h + Math.PI, 0, roll, k);
    for (const dx of [-ww * 0.3, ww * 0.3]) B.add('steel', at(F, x + dx, (TUNNEL_H - 0.7 + y + hh * 0.3) / 2, -0.35, p), 0.12, y + hh * 0.3 - TUNNEL_H + 0.7, 0.12, h);
  }
}

// a cantilever sign: one tall pole on the barrier, two arms out over the lanes (photo off I-75)
function cantilever(B, F, xb, side, R, rand, p, q) {
  const h = F.heading, x0 = side * (xb + 0.5);
  const reach = Math.min(F.half * 2 - 1, rand(7, 10));
  B.add('conc', at(F, x0, BARRIER_H + 0.3, 0, p), 1.2, 0.6, 1.2, h);
  B.add('steel', at(F, x0, (BARRIER_H + 9) / 2, 0, p), 0.5, 9 - BARRIER_H, 0.5, h);
  B.add('steel', at(F, x0, 9.05, 0, p), 0.6, 0.1, 0.6, h);
  const droop = R() < 0.25 ? rand(0.4, 1.2) : 0; // an arm sagging off its weld
  for (const y of [6.9, 8.3]) {
    B.beam('steel', at(F, x0, y, 0, p), at(F, x0 - side * reach, y - droop, 0, q), 0.24);
    B.add('steel', at(F, x0 - side * 0.35, y, 0, p), 0.3, 0.45, 0.45, h);
  }
  const k = R() < 0.3 ? null : R() < 0.5 ? 'dist' : 'guide2';
  const [w, hh] = k === 'guide2' ? [4.0, 3.0] : [5.0, 2.5];
  const xm = x0 - side * reach * 0.6, ym = 7.6 - droop * 0.6;
  B.add('back', at(F, xm, ym, -0.35, p), w, hh, 0.1, h + Math.PI, 0, side * droop * 0.08, k);
}

// post signs, mounted on the barrier: lean a little, now and then knocked over
function post(B, F, xb, o, R, rand, p) {
  const h = F.heading, x0 = o.side * xb;
  const SZ = { speed: [0.9, 1.2, 2], merge: [0.95, 0.95, 2], exit: [1.1, 1.38, 1], chevron: [0.6, 0.8, 1], lodge: [1.05, 1.58, 1] }[o.type];
  const [w, hh, posts] = SZ;
  const lean = R() < 0.15 ? o.side * rand(0.3, 0.7) : rand(-0.06, 0.06);
  const bottom = o.type === 'chevron' ? 1.2 : 1.6, top = BARRIER_H + bottom + hh;
  const yaw = h + Math.PI + rand(-0.15, 0.15) - o.side * 0.12; // turned a touch toward the road
  if (R() < 0.08) {
    // flat on the shoulder, face up
    B.add('back', at(F, x0 - o.side * 1.1, 0.1, 0, p), w, 0.06, hh, yaw, 0, 0);
    return;
  }
  const px = (t) => x0 + Math.sin(lean) * t, py = (t) => BARRIER_H + Math.cos(lean) * t;
  const spread = posts === 2 ? [-w * 0.3, w * 0.3] : [0];
  for (const dx of spread) B.beam('steel', at(F, x0 + dx, BARRIER_H - 0.05, 0.03, p), at(F, px(top - BARRIER_H) + dx, py(top - BARRIER_H), 0.03, new THREE.Vector3()), 0.07);
  const c = bottom + hh / 2;
  const roll = o.type === 'merge' ? Math.PI / 4 : 0;
  const ww = o.type === 'merge' ? w * 0.72 : w, hh2 = o.type === 'merge' ? w * 0.72 : hh;
  B.add('back', at(F, px(c), py(c), -0.06, p), ww, hh2, 0.05, yaw, 0, roll + lean, o.type);
}

// a monopole billboard out beside the freeway, its catwalk and lamps, the vinyl faded and torn
function billboard(B, F, o, R, rand, p, q) {
  const h = F.heading;
  const x0 = o.side * o.off;
  const base = at(F, x0, 0, 0, new THREE.Vector3());
  const ground = GROUND_Y;
  const yb = o.lift, yt = yb + BILL_H;
  const yaw = h + Math.PI + o.side * rand(0.25, 0.45); // angled to face down the road
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const pt = (u, y, v, out) => out.set(base.x + rx * u + fx * v, F.pos.y + y, base.z + rz * u + fz * v);
  // the pole up from the ground, a collar under the head
  const pole = new THREE.Vector3(base.x, (ground + F.pos.y + yb - 0.6) / 2, base.z);
  B.add('dark', pole, 0.9, F.pos.y + yb - 0.6 - ground, 0.9, yaw);
  B.add('dark', pt(0, yb - 0.6, -0.4, p), 3.2, 0.5, 1.2, yaw); // (+v is toward the road)
  // head: frame behind the face, the face, a catwalk and its rail, lamp arms
  const roll = R() < 0.3 ? rand(-0.06, 0.06) : 0;
  B.add('dark', pt(0, (yb + yt) / 2, -0.2, p), BILL_W + 0.4, BILL_H + 0.4, 0.3, yaw, 0, roll);
  B.add('dark', pt(0, (yb + yt) / 2, 0, p), BILL_W, BILL_H, 0.1, yaw, 0, roll, 'bb' + o.face);
  B.add('dark', pt(0, yb - 0.35, 0.6, p), BILL_W, 0.08, 1.2, yaw);
  B.beam('dark', pt(-BILL_W / 2, yb + 0.6, 1.15, p), pt(BILL_W / 2, yb + 0.6, 1.15, q), 0.05);
  for (let u = -BILL_W / 2; u <= BILL_W / 2 + 0.01; u += BILL_W / 6) B.beam('dark', pt(u, yb - 0.3, 1.15, p), pt(u, yb + 0.6, 1.15, q), 0.05);
  const lamps = R() < 0.3 ? 2 : 4;
  for (let i = 0; i < lamps; i++) {
    const u = -BILL_W / 2 + (i + 0.5) * (BILL_W / lamps);
    if (R() < 0.25) continue; // gone
    B.beam('dark', pt(u, yb - 0.3, 0.6, p), pt(u, yb - 0.1, 1.8, q), 0.06);
    B.add('lamp', pt(u, yb - 0.05, 1.85, p), 0.5, 0.18, 0.3, yaw, 0.6);
  }
  // a strip of loose vinyl hanging off the bottom edge
  if (R() < 0.5) B.add('dark', pt(rand(-BILL_W * 0.4, BILL_W * 0.4), yb - 0.9, 0.06, p), rand(0.8, 2), 1.6, 0.03, yaw, 0, rand(-0.3, 0.3), 'bb' + o.face);
}

// ---------------- crossings: footbridges, the rail bridge, girders under the overpasses ----------------
// ---- trainyards (track.js YARDS): one line of a yard, two tracks, plainer than a lone rail bridge since several stand together ----
const YARD_FULL = 0.92; // chance a track has a train on it
const YARD_BREAK = 0.5; // chance a length of an overhead line has come down, out to either side
const CAR_L = 26, CAR_GAP = 1.5; // m
const CAR_KINDS = ['rack', 'rack', 'rack', 'rack', 'box', 'box', 'cans']; // autoracks mostly (the owner's photo), boxcars and containers on flats among them
const RUSTED = ['rust', 'rust', 'rackEnd', 'red', 'beige', 'tin', 'dark'];
/** One freight car, standing at o on the rails, turned yaw, pitch and roll: rusted, panels and doors gone, some burnt or stripped to the frame. */
function carAt(B, kind, o, yaw, pitch, roll, rand, R, part = 0) {
  const E = new THREE.Euler(pitch, yaw, roll, 'YXZ'), Q = new THREE.Quaternion().setFromEuler(E), v = new THREE.Vector3();
  // x across the car, y up, z along it, in its own frame
  const at = (x, y, z) => v.set(x, y, z).applyQuaternion(Q).add(o);
  // part: only the half in front of (1) or behind (-1) its middle, where it snapped
  const box = (mat, x, y, z, sx, sy, sz, front) => {
    let lo = z - sz / 2, hi = z + sz / 2;
    if (part > 0) lo = Math.max(lo, 0.2); else if (part < 0) hi = Math.min(hi, -0.2);
    if (hi - lo > 0.05) B.add(mat, at(x, y, (lo + hi) / 2), sx, sy, hi - lo, yaw, pitch, roll, front);
  };
  const bare = R() < 0.13; // only the frame is left
  if (kind === 'rack') {
    box('rust', 0, 1.0, 0, 2.7, 0.5, CAR_L);
    const n = 4, l = CAR_L / n;
    if (bare) { for (const z of [-12, -6, 0, 6, 12]) for (const x of [-1.4, 1.4]) if (R() > 0.15) box('rust', x, 3.6, z, 0.16, 4.8, 0.16); return; }
    // the sides in panels, some torn off; behind them the rusted inside
    box(R() < 0.25 ? 'dark' : 'rust', 0, 3.5, 0, 2.3, 4.6, CAR_L - 0.6);
    for (const sd of [-1, 1]) for (let i = 0; i < n; i++) if (R() > (part ? 0.28 : 0.18) && part * (i - 1.5) >= 0) {
      const loose = R() < 0.16 ? rand(0.12, 0.35) : 0;
      B.add('rackEnd', at(sd * (1.48 + loose * 1.2), 3.75 - loose, -CAR_L / 2 + l * (i + 0.5)), l - 0.1, 5.0, 0.07, yaw + (sd > 0 ? 1 : -1) * Math.PI / 2, loose ? loose * 0.6 : 0, 0, 'rack');
    }
    for (const h of [-1, 1]) if (R() > 0.25) box('rackEnd', 0, 3.6, h * (CAR_L / 2 - 0.05), 2.9, 5.0, 0.1);
    for (let i = 0; i < n; i++) if (R() > 0.23) box('roof', 0, 6.35 - (R() < 0.2 ? rand(0.3, 1.1) : 0), -CAR_L / 2 + l * (i + 0.5), 3.1, 0.26, l - 0.06);
  } else if (kind === 'box') {
    const col = RUSTED[Math.floor(R() * RUSTED.length)];
    if (bare) { box('rust', 0, 1.0, 0, 2.7, 0.5, 16.4); for (const z of [-8, -4, 0, 4, 8]) for (const x of [-1.35, 1.35]) box('rust', x, 2.9, z, 0.15, 3.8, 0.15); return; }
    for (const h of [-1, 1]) box(R() < 0.15 ? 'dark' : col, 0, 2.9, h * 4.1, 2.9, 4.1, 8.1);
    for (const sd of [-1, 1]) if (R() > 0.35) box(R() < 0.5 ? 'rust' : 'dark', sd * 1.46, 2.7, R() < 0.5 ? 0 : 2.2, 0.12, 3.5, 3.2); // the doors, slid open or gone
    for (const h of [-1, 1]) if (R() > 0.2) box('roof', 0, 5.05, h * 4.1, 3.0, 0.2, 8.1);
  } else {
    box('rust', 0, 1.05, 0, 2.6, 0.35, CAR_L);
    for (const h of [-1, 1]) for (const lvl of R() < 0.55 ? [0, 1] : [0]) if (R() > 0.15 && part * h >= 0) {
      const slip = lvl && R() < 0.4 ? rand(-0.8, 0.8) : 0;
      B.add(R() < 0.5 ? 'rust' : ['tarp', 'crane', 'gold', 'tin', 'red'][Math.floor(R() * 5)], at(slip, 2.55 + lvl * 2.65, h * 6.4), 2.5, 2.6, 12.2, yaw + slip * 0.1, pitch, roll);
    }
  }
}
// what became of each car: shares of [snapped in two, jackknifed off the rails, thrown on its side, hanging off the bridge]; the rest lean
// (the owner had them wilder, then 35% calmer)
const WRECKED = [0.22, 0.17, 0.11, 0.08];
const NEAR_HANG = 0.22, NEAR_SNAP = 0.32; // over the route: shares slewed out over the bridge's edge, nose down, and snapped
/**
 * One car of a stalled train, wrecked. m, a0: where along and across the line; near: over (or under) the route,
 * where it has to stay on its rails; over: the line's a bridge; floor: the ground beside it; clear: see crossingPieces.
 */
function trainWreck(B, P, m, a0, yaw, { near, over, floor, clear }, rand, R) {
  const kind = CAR_KINDS[Math.floor(R() * CAR_KINDS.length)], sd = Math.sign(a0), p = new THREE.Vector3(), q = new THREE.Vector3();
  P(m, 0, 0, p); P(m, 1, 0, q);
  const side = Math.sign((q.x - p.x) * Math.cos(yaw) - (q.z - p.z) * Math.sin(yaw)) || 1; // which way 'across the line' is in the car's own frame
  const bogie = (h, d = 0, turn = 0) => B.add('dark', P(m + h * (CAR_L / 2 - 3.2), a0 + d, 0.5, p), 2.0, 0.85, 3.0, yaw + turn);
  let r = R();
  if (near && over && (r -= NEAR_HANG) < 0) {
    // slewed off the bridge, its nose hanging out over the road
    const turn = (R() < 0.5 ? 1 : -1) * rand(0.23, 0.4), h = R() < 0.5 ? 1 : -1, tip = rand(0.06, 0.13);
    carAt(B, kind, P(m, a0 + sd * rand(1.2, 2.4), rand(0.2, 0.6), new THREE.Vector3()), yaw + turn, h * tip, rand(-0.25, 0.25), rand, R);
    for (const e of [-1, 1]) bogie(e, rand(-0.6, 0.6), rand(-0.7, 0.7));
  } else if ((r -= near ? NEAR_SNAP : WRECKED[0]) < 0) {
    // broken in the middle: buckled up like a tent, or shoved out sideways
    const up = over || !near ? rand(1.2, 3.3) : rand(0.2, 0.5), out = near ? rand(-0.5, 0.5) : sd * rand(-0.3, 2.1);
    for (const h of [-1, 1]) {
      const roll = rand(-0.14, 0.14);
      carAt(B, kind, P(m + h * 0.3, a0 + out, up, new THREE.Vector3()), yaw - h * side * Math.asin(out / 13), h * Math.asin(up / 13), roll, rand, R, h);
      bogie(h, 0, rand(-0.2, 0.2));
      for (let i = 0; i < 3; i++) B.beam('rust', P(m + h * 0.3, a0 + out + rand(-1.3, 1.3), up + rand(0.8, 5), p), P(m - h * rand(0.6, 2.2), a0 + out + rand(-1.8, 1.8), up + rand(0.2, 5.5), q), 0.1); // torn frame
    }
  } else if (!near && (r -= WRECKED[1]) < 0) {
    // jackknifed across the tracks, one end out over the edge
    const turn = (R() < 0.5 ? 1 : -1) * rand(0.23, 0.58);
    carAt(B, kind, P(m, a0 + sd * rand(0, 2), rand(-0.2, 0.3), new THREE.Vector3()), yaw + turn, rand(-0.05, 0.05), rand(-0.22, 0.22), rand, R);
    for (const h of [-1, 1]) if (R() < 0.7) bogie(h, rand(-0.8, 0.8), rand(-0.9, 0.9));
  } else if (!near && (r -= WRECKED[2]) < 0) {
    carAt(B, kind, P(m, a0 + sd * 0.6, 1.5, new THREE.Vector3()), yaw + rand(-0.12, 0.12), 0, side * sd * -1.5, rand, R);
    for (const h of [-1, 1]) if (R() < 0.6) bogie(h, rand(-1, 1), rand(-1, 1));
  } else if (!near && over && (r -= WRECKED[3]) < 0 && (P(m, sd * 11, 0, p), clear(p.x, p.z, 13))) {
    // gone over the side: its tail still up on the bridge, its nose in the ground
    P(m, sd * (RAIL_W / 2 + 0.4), 0.2, p); P(m, sd * (RAIL_W / 2 + 1.4), 0.2, q);
    const dir = Math.atan2(q.x - p.x, q.z - p.z), tilt = Math.asin(Math.min(0.96, Math.max(0.3, (p.y - floor) / CAR_L)));
    carAt(B, kind, new THREE.Vector3(p.x + Math.sin(dir) * 13 * Math.cos(tilt), p.y - 13 * Math.sin(tilt), p.z + Math.cos(dir) * 13 * Math.cos(tilt)), dir + rand(-0.15, 0.15), tilt, rand(-0.2, 0.2), rand, R);
  } else {
    // still standing, but shoved off its bogies and leaning
    carAt(B, kind, P(m, a0 + rand(-0.4, 0.4), rand(-0.35, 0), new THREE.Vector3()), yaw + rand(-0.07, 0.07), rand(-0.03, 0.03), rand(0.02, near ? 0.12 : 0.2) * (R() < 0.5 ? 1 : -1), rand, R);
    for (const h of [-1, 1]) bogie(h, 0, rand(-0.15, 0.15));
  }
}
function yardLine(c, cf, B, P, rand, R, yaw, signYaw, clear) {
  const p = new THREE.Vector3(), q = new THREE.Vector3(), { C, mainHalf } = cf, t0 = -c.lenL, t1 = c.lenR, half = RAIL_W / 2, len = t1 - t0;
  const { first, last } = c.yard; // of its group
  // far gone: out to either side a length of an overhead line has often come down, trains and all
  const brk = [-1, 1].map((s) => { if (!c.over || R() > YARD_BREAK) return null; const L = rand(15, 27), a = rand(mainHalf + 24, c.lenL - 42 - L), g = s < 0 ? [-a - L, -a] : [a, a + L]; P((g[0] + g[1]) / 2, 0, 0, p); return clear(p.x, p.z, 9) ? g : null; });
  const lost = (t, pad = 0) => brk.some((g) => g && t > g[0] - pad && t < g[1] + pad);
  /** What's left of [a, b] along the line. */
  const left = (a, b) => { let out = [[a, b]]; for (const g of brk) if (g) out = out.flatMap(([u, v]) => (g[1] <= u || g[0] >= v ? [[u, v]] : [[u, g[0]], [g[1], v]].filter(([m, n]) => n - m > 0.5))); return out; };
  const run = (mat, a, b, x, y, w, h) => { for (const [u, v] of left(a, b)) B.add(mat, P((u + v) / 2, x, y, p), w, h, v - u, yaw); };
  const floor = c.yard.dual ? C.y - 17.2 : GROUND_Y; // onto the yard below, or the ground
  for (const g of brk) if (g) {
    // the fallen span, smashed: stubs still hanging off both ends in two strips, slabs lying every way below; its rails hang on over the gap
    const L = g[1] - g[0], k = R() < 0.5 ? 1 : -1, e0 = k > 0 ? g[0] : g[1];
    for (const a of [-2.25, 2.25]) {
      for (const [f, q1] of [[g[0], 1], [g[1], -1]]) if (R() < 0.8) { const l = rand(1.5, 5), tip = rand(0.3, 1); B.add('conc', P(f + q1 * l / 2 * Math.cos(tip), a, -1 - l / 2 * Math.sin(tip), p), 4.3, 0.9, l, yaw, q1 * tip, rand(-0.1, 0.1)); }
      for (let t = g[0] + rand(0.5, 3); t < g[1] - 1;) { const l = rand(2, 4.6); if (R() > 0.15) B.add('conc', P(t + l / 2, a + rand(-1.4, 1.4), 0, p).setY(floor + rand(0.3, 1.3)), rand(2.6, 4.3), 0.9, l, yaw + rand(-0.8, 0.8), rand(-0.4, 0.4), rand(-0.4, 0.4)); t += l + rand(0.2, 1.6); }
    }
    for (const a of [-2.92, -1.48, 1.48, 2.92]) for (const [f, q1] of [[g[0], 1], [g[1], -1]]) if (R() < 0.7) B.beam('rail', P(f, a, -0.02, p), P(f + q1 * rand(3, 8), a + rand(-0.5, 0.5), -rand(0.6, 3.5), q), 0.1);
    for (let i = 0; i < 8; i++) { const z = rand(0.7, 2.2); B.add('conc', P(rand(g[0], g[1]), rand(-7, 7), 0, p).setY(floor + z * 0.25), z * 1.3, z * 0.7, z, R() * 6, rand(-0.5, 0.5), rand(-0.5, 0.5)); }
    // and a car that went with it, nose down in the gap
    if (R() < 0.5) { const a = R() < 0.5 ? -2.2 : 2.2, lean = k * rand(0.7, 1.05); carAt(B, 'rack', P(e0 + k * L * 0.45, a, 0, p).clone().setY(Math.max(floor + 9, C.y - 8)), yaw, lean, rand(-0.2, 0.2), rand, R); }
  }
  if (c.over) {
    // open over the route: bare ties on two stringers between the girders, so the trains show from below; a slab beyond
    const sp = mainHalf + 1.6;
    run('conc', -c.lenL, -sp, 0, -1.0, RAIL_W, 1.0); run('conc', sp, c.lenL, 0, -1.0, RAIL_W, 1.0);
    for (let t = -sp + 0.6; t < sp; t += 1.7) if (R() > 0.13) B.add('rust', P(t, 0, -0.3, p), RAIL_W, 0.28, 0.42, yaw + (R() < 0.12 ? rand(-0.16, 0.16) : 0)); // ties, some gone, some slewed
    for (const a of [-2.2, 2.2]) B.add('rust', P(0, a, -0.95, p), 0.5, 1.0, sp * 2, yaw);
    for (const a of [-half - 0.2, half + 0.2]) {
      const sd = Math.sign(a), n = Math.round(sp * 2 / 3);
      B.add('blue', P(0, a, -0.12, p), 0.14, 3.25, sp * 2, yaw);
      for (const y of [1.5, -1.75]) B.add('blue', P(0, a, y, p), 0.75, 0.12, sp * 2, yaw);
      for (let i = 0; i <= n; i++) B.add('blue', P(-sp + (i / n) * sp * 2, a + sd * 0.16, -0.12, p), 0.26, 3.25, 0.12, yaw);
      run('conc', -c.lenL, -sp, a, -1.0, 0.35, 1.5); run('conc', sp, c.lenL, a, -1.0, 0.35, 1.5);
      if (sd < 0 ? first : last) for (const s of [-1, 1]) for (let t = sp; t < c.lenL - 8; t += 8) { if (lost(s * (t + 4), 5) || R() < 0.3) continue; const dip = R() < 0.25 ? rand(0.2, 0.8) : 0; for (const y of [0.35, 0.95]) B.beam('back', P(s * t, a, y, p), P(s * (t + 8), a, y - dip, q), 0.09); } // the handrail, in lengths, some gone or hanging
    }
    if (first) for (const t of [-sp * 0.55, sp * 0.45]) B.add('back', P(t, -half - 0.52, -0.95, p), 2.6, 0.62, 0.06, signYaw, 0, rand(-0.03, 0.03), 'clear');
    // piers out from the route, each stepped on until it stands clear of any side deck running beneath
    const stands = (t) => [-3, 3].every((a) => { P(t, a, 0, q); return clear(q.x, q.z, 1.6); });
    for (const s of [-1, 1]) for (let t = mainHalf + 1.8; t < c.lenL - 6; t += 26) {
      while (t < c.lenL - 6 && !stands(s * t)) t += 2;
      for (const a of [-3, 3]) B.add('conc', P(s * t, a, 0, p).setY((GROUND_Y + C.y - 2.4) / 2), 1.5, C.y - 2.4 - GROUND_Y, 1.5, yaw);
      B.add('conc', P(s * t, 0, -2.0, p), RAIL_W, 1.0, 1.8, yaw); // the cap
    }
  }
  // ballast: below the route the beds meet, so a group's lines make one wide yard (each a hair off the next's height, so they don't flicker)
  const bw = c.over ? RAIL_W - 1.4 : 12.4, by = c.over ? -0.3 : -0.3 + (c.yard.i % 2) * 0.03;
  for (let t = t0; t < t1; t += 6) if ((!c.over || Math.abs(t + 3) > mainHalf + 4) && !lost(t + 3, 3.5) && (!c.over || R() > 0.1)) B.add('ballast', P(t + 3, 0, by, p), bw, 0.4, 6, yaw);
  // the embankment a yard below the route lies on, walled at its ends
  if (!c.over && C.y - GROUND_Y > 1) B.add('conc', P(0, 0, 0, p).setY((GROUND_Y + C.y - 0.5) / 2), 12.3, C.y - 0.5 - GROUND_Y, len, yaw);
  for (const a0 of [-2.2, 2.2]) {
    for (const g of [-0.72, 0.72]) run('rail', t0, t1, a0 + g, -0.02, 0.08, 0.16);
    if (R() > YARD_FULL) continue;
    // a train, now and then uncoupled with a gap, a car knocked askew, or cut short
    const end = R() < 0.25 ? rand(t0 + 80, t1 - 30) : t1 - 8;
    for (let t = t0 + rand(-4, 12); t + CAR_L < end + 6; t += CAR_L + CAR_GAP + (R() < 0.12 ? rand(8, 24) : 0)) {
      const m = t + CAR_L / 2;
      if (lost(m, CAR_L / 2 + 1)) continue;
      trainWreck(B, P, m, a0, yaw, { near: Math.abs(m) < mainHalf + 16, over: c.over, floor, clear }, rand, R);
    }
  }
}

/**
 * The mesh for a crossing of style 'foot' or 'rail', or the rusted girders and signs under an ordinary
 * overpass. cf is world.crossingFrame(c); F the route's frame at c.s; mat the roadside material.
 */
export function crossingPieces(c, cf, F, mat, clear = () => true) {
  const B = new Boxes();
  const R = mulberry32((c.seed * 31 + 7) >>> 0), rand = (a, b) => a + R() * (b - a);
  const { C, fwd, right, mainHalf } = cf;
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  // a point on the crossing: t along it, a across it (toward the route's way ahead), y up from its deck
  const P = (t, a, y, out) => out.set(C.x + fwd.x * t + right.x * a, C.y + y, C.z + fwd.z * t + right.z * a);
  const yaw = Math.atan2(fwd.x, fwd.z);
  const routeY = F.pos.y;
  // signs lie flat on the crossing's face toward the oncoming courier (its -right side), not square to the
  // route, so on a skewed crossing they don't sink into the fascia
  const signYaw = Math.atan2(-right.x, -right.z);
  if (c.style === 'foot') {
    const paint = R() < 0.5 ? 'red' : 'beige';
    const half = FOOT_W / 2, gh = 1.35;
    const t0 = -c.lenL, t1 = c.lenR;
    // walkway on two plate girders
    for (let t = t0; t < t1 - 0.1; t += (t1 - t0) / 26) if (R() > 0.16) B.add('conc', P(t + (t1 - t0) / 52, 0, -0.15, p), FOOT_W, 0.3, (t1 - t0) / 26 - 0.06, yaw, 0, R() < 0.12 ? rand(-0.12, 0.12) : 0); // its slabs, some fallen through
    for (const a of [-half, half]) B.add(paint, P((t0 + t1) / 2, a, -gh / 2 + 0.15, p), 0.28, gh, t1 - t0, yaw);
    // bents beside the route: concrete legs from the ground, steel X frames above the deck, each moved out
    // until it stands clear of the route and any side deck beside it (clear() is world.clearOfRoute)
    const place = (t, dir, lim) => {
      for (; dir * t < lim; t += dir * 2) {
        const q0 = P(t, 0, 0, new THREE.Vector3());
        if (clear(q0.x, q0.z, FOOT_W / 2 + 0.8)) return t;
      }
      return null;
    };
    const bents = [place(-(mainHalf + 1.2), -1, c.lenL - 6), place(mainHalf + 1.2, 1, c.lenR - 6)].filter((t) => t !== null);
    for (const t of bents) {
      for (const a of [-half + 0.2, half - 0.2]) {
        B.add('conc', P(t, a, 0, p).setY((GROUND_Y + routeY - 0.4) / 2), 0.9, routeY - 0.4 - GROUND_Y, 0.9, yaw);
        B.add(paint, P(t, a, 0, p).setY((routeY - 0.4 + C.y - gh) / 2), 0.4, C.y - gh - routeY + 0.4, 0.4, yaw);
      }
      const yA = routeY - 0.2 - C.y, yB = -gh - 0.1;
      B.beam(paint, P(t, -half + 0.2, yA, p), P(t, half - 0.2, yB, q), 0.3);
      B.beam(paint, P(t, half - 0.2, yA, p), P(t, -half + 0.2, yB, q), 0.3);
      B.add(paint, P(t, 0, yB, p), 0.5, 0.3, FOOT_W, yaw + Math.PI / 2);
    }
    // stair towers at the ends
    for (const [t, dir] of [[t0 + 1.7, 1], [t1 - 1.7, -1]]) {
      const tt = place(t, dir, Math.abs(t)) ?? null; // stepped in from the end until it's clear (never onto the route)
      if (tt !== null && Math.abs(tt) > mainHalf + 6) B.add('conc', P(tt, 0, 0, p).setY((GROUND_Y + C.y) / 2), FOOT_W + 0.4, C.y - GROUND_Y, 3.6, yaw);
    }
    // the cage: hooped bars every 2.4 m, rails along, a few bent or gone
    const cageH = 1.7, top = 2.4;
    for (let t = t0 + 3.6; t <= t1 - 3.6; t += 2.4) {
      if (R() < 0.24) continue;
      const bend = R() < 0.3 ? rand(-0.6, 0.6) : 0;
      for (const sd of [-1, 1]) {
        B.beam('dark', P(t, sd * half, 0, p), P(t + bend * 0.3, sd * half, cageH, q), 0.1);
        B.beam('dark', P(t + bend * 0.3, sd * half, cageH, p), P(t + bend, sd * half * 0.55, top, q), 0.1);
      }
      B.beam('dark', P(t + bend, -half * 0.55, top, p), P(t + bend, half * 0.55, top, q), 0.1);
    }
    for (const [a, y] of [[-half, 0.55], [half, 0.55], [-half, 1.1], [half, 1.1], [-half, cageH], [half, cageH], [0, top]]) for (let t = t0 + 3.6; t < t1 - 5; t += 7.2) if (R() > 0.22) B.beam('dark', P(t, a, y, p), P(Math.min(t1 - 3.6, t + 7.2), a, y - (R() < 0.15 ? rand(0.2, 0.7) : 0), q), 0.07);
    // the clearance sign and the street's name on the girder facing the courier
    const fa = -half - 0.24;
    const sp = (t, y, out) => P(t, fa, y, out);
    B.add('back', sp(rand(-2, 0), -gh * 0.5 + 0.15, p), 2.4, 0.6, 0.06, signYaw, 0, 0, 'clear');
    if (R() < 0.8) B.add('back', sp(rand(3, 5) * (R() < 0.5 ? -1 : 1), -gh * 0.5 + 0.15, p), 2.4, 0.6, 0.06, signYaw, 0, rand(-0.04, 0.04), R() < 0.5 ? 'streetA' : 'streetB');
  } else if (c.yard) {
    yardLine(c, cf, B, P, rand, R, yaw, signYaw, clear);
  } else if (c.style === 'rail') {
    const t0 = -c.lenL, t1 = c.lenR, half = RAIL_W / 2;
    // deck slab on rusted plate girders, ballast in short beds (so the ties stay the right size), two tracks
    B.add('conc', P((t0 + t1) / 2, 0, -1.0, p), RAIL_W, 1.0, t1 - t0, yaw);
    // through plate girders where it spans the route, painted pale blue, a stiffener every 1.5 m (the owner's Allen Park photo)
    const sp = mainHalf + 1.6, gTop = 1.5, gBot = -1.75, gH = gTop - gBot;
    for (const a of [-half - 0.2, half + 0.2]) {
      const sd = Math.sign(a);
      for (let t = -sp; t < sp - 0.1; t += sp / 3) B.add('blue', P(t + sp / 6, a, (gTop + gBot) / 2, p), 0.12, gH, sp / 3, yaw);
      for (const yy of [gTop, gBot]) B.add('blue', P(0, a, yy, p), 0.75, 0.12, sp * 2, yaw);
      for (let t = -sp; t <= sp + 0.01; t += sp * 2 / Math.round(sp * 2 / 1.5)) B.add('blue', P(t, a + sd * 0.16, (gTop + gBot) / 2, p), 0.26, gH, 0.1, yaw);
      for (const t of [-sp + 0.3, 0, sp - 0.3]) B.add('blue', P(t, a + sd * 0.2, (gTop + gBot) / 2, p), 0.4, gH, 0.45, yaw);
      for (const t of [-sp + 0.5, sp - 0.5]) B.add('blue', P(t, a, gBot - 0.35, p), 0.8, 0.6, 0.7, yaw);
      for (const [q0, q1] of [[t0, -sp], [sp, t1]]) B.add('conc', P((q0 + q1) / 2, a, -1.0, p), 0.35, 1.5, q1 - q0, yaw);
    }
    // the freight wrecked across it
    for (let t = t0 + rand(-4, 6); t < t1 - 10; t += CAR_L + CAR_GAP) trainWreck(B, P, t + CAR_L / 2, 2.2, yaw, { near: Math.abs(t + CAR_L / 2) < mainHalf + 16, over: true, floor: GROUND_Y, clear }, rand, R);
    // clearance signs on the girder the courier rides up to
    for (const t of [-sp * 0.55, sp * 0.45]) B.add('back', P(t, -half - 0.52, -0.95, p), 2.6, 0.62, 0.06, signYaw, 0, rand(-0.03, 0.03), 'clear');
    for (let t = t0; t < t1; t += 6) B.add('ballast', P(t + 3, 0, -0.3, p), RAIL_W - 1.4, 0.4, 6, yaw);
    for (const a of [-2.2, 2.2]) for (const g of [-0.72, 0.72]) B.add('rail', P((t0 + t1) / 2, a + g, -0.02, p), 0.08, 0.16, t1 - t0, yaw);
    for (const [q0, q1] of [[t0, -sp], [sp, t1]]) for (const a of [-half - 0.2, half + 0.2]) {
      for (const yy of [0.35, 0.95]) B.beam('back', P(q0, a, yy, p), P(q1, a, yy, q), 0.09);
      for (let t = q0; t <= q1; t += 3) B.add('back', P(t, a, 0.35, p), 0.1, 1.3, 0.1, yaw);
    }
    // abutment walls beside the route and piers on out, after the Southfield rail bridge
    for (const t of [-(mainHalf + 1.6), mainHalf + 1.6]) {
      B.add('conc', P(t, 0, 0, p).setY((GROUND_Y + C.y - 1.5) / 2), 1.6, C.y - 1.5 - GROUND_Y, RAIL_W + 1.2, yaw + Math.PI / 2);
      // wing walls splayed back
      for (const sd of [-1, 1]) B.add('conc', P(t + Math.sign(t) * 2.5, sd * (half + 1.4), 0, p).setY((GROUND_Y + C.y - 2.2) / 2), 0.9, C.y - 2.2 - GROUND_Y, 5.5, yaw + sd * Math.sign(t) * 0.5);
    }
    for (let t = t0 + 10; t < t1 - 6; t += 24) {
      if (Math.abs(t) < mainHalf + 8) continue;
      B.add('conc', P(t, 0, 0, p).setY((GROUND_Y + C.y - 1.5) / 2), RAIL_W - 1.5, C.y - 1.5 - GROUND_Y, 1.6, yaw + Math.PI / 2);
    }
  } else {
    // an ordinary overpass: rusted steel stringers and cross-frames under it where it spans the route
    const under = C.y - 1.9; // the deck's underside (world.js DECK_T)
    const half = c.lanes * LANE_W / 2 + SHOULDER;
    const span = mainHalf + 10;
    for (let a = -half + 0.8; a <= half - 0.8 + 0.01; a += 1.9) {
      B.add('rust', P(0, a, 0, p).setY(under - 0.45), 0.14, 0.9, span * 2, yaw);
      B.add('rust', P(0, a, 0, p).setY(under - 0.88), 0.5, 0.08, span * 2, yaw);
    }
    for (let t = -span + 2; t <= span - 2; t += 5.5) B.add('rustLt', P(t, 0, 0, p).setY(under - 0.4), 0.18, 0.55, half * 2 - 1.4, yaw + Math.PI / 2);
    // the clearance sign (and now and then a street's name) on the fascia facing the courier
    if (R() < 0.5) {
      const fa = -(cf.half + EDGE) - 0.3;
      B.add('back', P(rand(-2, 2), fa, 0, p).setY(C.y - 1.0), 2.6, 0.65, 0.06, signYaw, 0, 0, 'clear');
      if (R() < 0.5) B.add('back', P(rand(4, 7), fa, 0, p).setY(C.y - 1.0), 2.6, 0.65, 0.06, signYaw, 0, rand(-0.05, 0.05), R() < 0.5 ? 'streetA' : 'streetB');
    }
  }
  return B.mesh(mat);
}
