import * as THREE from 'three';
import { megaCanvas, setMega } from './megafont.js';
import { frameAt } from './track.js';

// Colors sampled from the REF phone UI (UI.png packed in 010_anim.blend)
const BLUE = '#1a5fd0';
const YELLOW = '#d4e21c';
const RED = '#ff5a36';
// stolen: for ALARM_T the whole phone turns into a sketchy chalk target screen (after the REF phone
// sketches: grey painted blocks, a hand-drawn grid, corner brackets, a ruler and a target reticle)
// that locks on with a big !; after that a small bracketed reticle and ! sit over the arrow
const ALARM_T = 2.6;
const BOIL = 8; // times a second the chalk lines are redrawn, wobbling like hand-drawn animation
const CHALK = '#f2efe6';
const GREY = ['#4f4f4f', '#5c5c5c', '#b9b9b9'];

/** The 0-MEGA courier phone: drawn to a canvas used both as the 2D HUD and on the 3D handlebar phone. */
export class Hud {
  constructor(assets) {
    this.canvas = document.getElementById('phone');
    this.g = this.canvas.getContext('2d');
    this.logo = assets.img.ui_logo;
    this.arrow = assets.img.ui_arrow;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false; // glTF UVs
    this.toastEl = document.getElementById('toast');
    this.wrap = document.getElementById('phone-wrap');
    this.toastT = 0;
    this.acc = 0;
    this.F = {};
    this.lines = document.getElementById('speedlines');
    this.lg = this.lines.getContext('2d');
    this.streaks = Array.from({ length: 70 }, () => ({ a: Math.random() * Math.PI * 2, r: Math.random(), w: 1 + Math.random() * 3 }));
  }

  toast(text, secs = 1.6, warn = false) {
    setMega(this.toastEl, text);
    this.toastEl.classList.toggle('warn', warn);
    this.toastEl.classList.add('show');
    this.toastT = secs;
  }

  setFpv(k) {
    this.wrap.classList.toggle('fpv', k > 0.5);
  }

  update(dt, st) {
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastEl.classList.remove('show');
    }
    // the package was just stolen: sound the alarm on the phone
    if (st.chase && !this.chased) this.alarmT = ALARM_T;
    this.chased = !!st.chase;
    if (this.alarmT > 0) this.alarmT -= dt;
    this.wrap.classList.toggle('alarm', this.chased);
    this.acc += dt;
    if (this.acc > 1 / 15 || (this.alarmT > 0 && this.acc > 1 / 30)) {
      this.acc = 0;
      this.draw(st);
      this.texture.needsUpdate = true;
    }
    this.drawSpeedLines(st);
  }

  /**
   * +1 if the road ahead bends left, -1 right, 0 if it runs straight. Looks a few seconds up the
   * road for the first place it has swung more than ~11° from where the bike is heading now; the
   * exit ramp at the end of the route counts as a right. Holds a reading for a few frames so the
   * arrow doesn't flicker at the threshold.
   */
  roadAhead(L, P) {
    let dir = 0;
    if (P.s > L.rampDownS - 260) dir = -1;
    else {
      const i0 = Math.min(L.n - 1, Math.max(0, Math.floor(P.s)));
      const look = Math.min(L.n - 1, i0 + Math.round(THREE.MathUtils.clamp(P.v * 4, 90, 260)));
      for (let i = i0 + 4; i <= look; i += 2) {
        const dh = L.hd[i] - L.hd[i0];
        if (Math.abs(dh) > 0.2) { dir = Math.sign(dh); break; }
      }
    }
    if (dir !== this.arrowDir) {
      this.arrowWait = (this.arrowWait || 0) + 1;
      if (this.arrowDir === undefined || this.arrowWait >= 3) { this.arrowDir = dir; this.arrowWait = 0; }
    } else this.arrowWait = 0;
    return this.arrowDir;
  }

  draw(st) {
    const { L, P, time, rivalS, chase, drones, racers } = st;
    const g = this.g;
    const W = this.canvas.width, H = this.canvas.height;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // ---- arrow: which way the road goes next, read from the map ahead (turns and tunnel bends) ----
    const dir = this.roadAhead(L, P);
    g.save();
    g.translate(W / 2, 46);
    if (this.arrow && dir !== 0) {
      if (dir > 0) g.scale(-1, 1); // the REF arrow points right
      g.drawImage(this.arrow, -32, -34, 64, 74);
    } else {
      g.strokeStyle = YELLOW; g.lineWidth = 6;
      g.beginPath(); g.moveTo(0, 30); g.lineTo(0, -26); g.moveTo(-16, -10); g.lineTo(0, -28); g.lineTo(16, -10); g.stroke();
    }
    g.restore();
    // ---- route progress bar ----
    const prog = Math.min(1, P.s / L.exitS);
    g.fillStyle = BLUE;
    g.strokeStyle = BLUE; g.lineWidth = 2;
    g.strokeRect(22, 102, W - 44, 16);
    g.fillRect(22, 102, (W - 44) * prog, 16);

    // ---- minimap grid ----
    const gx = 22, gy = 134, gw = W - 44, gh = 196;
    g.strokeStyle = BLUE; g.lineWidth = 2;
    g.strokeRect(gx, gy, gw, gh);
    g.lineWidth = 1.5;
    for (let i = 1; i < 6; i++) {
      g.beginPath(); g.moveTo(gx + (gw * i) / 6, gy); g.lineTo(gx + (gw * i) / 6, gy + gh); g.stroke();
      g.beginPath(); g.moveTo(gx, gy + (gh * i) / 6); g.lineTo(gx + gw, gy + (gh * i) / 6); g.stroke();
    }
    g.save();
    g.beginPath(); g.rect(gx, gy, gw, gh); g.clip();
    const F0 = frameAt(L, P.s, this.F);
    const cx = gx + gw / 2, cy = gy + gh * 0.68;
    const sc = 0.9; // px per meter
    const ch = Math.cos(F0.heading), sh = Math.sin(F0.heading);
    const toMap = (x, z) => {
      const dx = x - F0.pos.x, dz = z - F0.pos.z;
      // rotate so forward is up; right is right
      const fwd = dx * sh + dz * ch;
      const rgt = -dx * ch + dz * sh;
      return [cx + rgt * sc, cy - fwd * sc];
    };
    const F = {};
    for (const side of [-1, 1]) {
      g.strokeStyle = YELLOW; g.lineWidth = 3;
      g.beginPath();
      for (let s = Math.max(0, P.s - 70); s < Math.min(L.n - 1, P.s + 240); s += 6) {
        frameAt(L, s, F);
        const p = F.pos.clone().addScaledVector(F.right, side * (F.half + 0.7));
        const [mx, my] = toMap(p.x, p.z);
        if (s === Math.max(0, P.s - 70)) g.moveTo(mx, my); else g.lineTo(mx, my);
      }
      g.stroke();
    }
    // saboteur drones
    for (const d of drones.list) {
      if (d.kind === 'rival' || !d.g.visible) continue;
      const [mx, my] = toMap(d.g.position.x, d.g.position.z);
      if (chase && chase.d === d) {
        // the thief with your package: a chalk target
        this.boil(time);
        this.chalkCircle(g, mx, my, 11, 2);
        this.chalk(g, mx - 16, my, mx + 16, my, 1.4);
        this.chalk(g, mx, my - 16, mx, my + 16, 1.4);
        continue;
      }
      g.fillStyle = RED;
      g.beginPath(); g.arc(mx, my, 5, 0, Math.PI * 2); g.fill();
    }
    // RACE: the other riders, in their colours
    for (const o of racers || []) {
      const Fo = frameAt(L, o.s, F);
      const [mx, my] = toMap(Fo.pos.x + Fo.right.x * o.x, Fo.pos.z + Fo.right.z * o.x);
      g.fillStyle = o.hex; g.strokeStyle = '#000'; g.lineWidth = 3;
      g.beginPath(); g.arc(mx, my, 8, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    g.restore();
    // the 0-MEGA rival: a blue dot, held on the map's edge while it's out of range
    if (drones.rival && L.rivalSpeed) {
      const r = drones.rival;
      const Fr = frameAt(L, r.s, F);
      let [mx, my] = toMap(Fr.pos.x + Fr.right.x * r.x, Fr.pos.z + Fr.right.z * r.x);
      const inset = 8;
      const off = mx < gx + inset || mx > gx + gw - inset || my < gy + inset || my > gy + gh - inset;
      mx = Math.min(gx + gw - inset, Math.max(gx + inset, mx));
      my = Math.min(gy + gh - inset, Math.max(gy + inset, my));
      g.fillStyle = BLUE;
      g.strokeStyle = '#000';
      g.lineWidth = 3;
      g.beginPath(); g.arc(mx, my, off ? 6 : 8, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    g.fillStyle = st.meHex || YELLOW;
    g.beginPath(); g.arc(cx + P.x * sc, cy, 9, 0, Math.PI * 2); g.fill();

    // ---- rival scale (the ▼ marker) ----
    const sy = 360;
    g.strokeStyle = BLUE; g.lineWidth = 2;
    g.beginPath(); g.moveTo(22, sy); g.lineTo(W - 22, sy); g.stroke();
    for (const t of [0, 0.5, 0.75, 0.86, 0.93, 1]) {
      const x = 22 + (W - 44) * t;
      g.beginPath(); g.moveTo(x, sy); g.lineTo(x, sy - (t === 0 || t === 1 ? 14 : 9)); g.stroke();
    }
    // the rival's ▼, or in a RACE one per other rider
    for (const [ms, col] of racers ? racers.map((o) => [o.s, o.hex]) : [[rivalS, BLUE]]) {
      const rx = 22 + (W - 44) * Math.min(1, ms / L.exitS);
      g.fillStyle = col;
      g.beginPath(); g.moveTo(rx - 9, sy - 26); g.lineTo(rx + 9, sy - 26); g.lineTo(rx, sy - 12); g.closePath(); g.fill();
    }
    const px = 22 + (W - 44) * prog;
    g.fillStyle = YELLOW;
    g.fillRect(px - 2, sy - 22, 4, 18);

    // ---- delivery window + package ----
    // a RACE has no delivery window: the clock counts up
    const tl = racers ? time : Math.max(0, L.timeLimit - time);
    const mm = Math.floor(tl / 60), ss = Math.floor(tl % 60);
    g.fillStyle = !racers && tl < 10 && Math.floor(time * 3) % 2 ? RED : YELLOW;
    g.strokeStyle = g.fillStyle;
    megaCanvas(g, `${mm}:${String(ss).padStart(2, '0')}`, 22, 378, 26, { weight: 0.75 });
    // speed as a bar instead of a number
    const sk = Math.min(1, P.v / Math.max(1, L.D.vmax));
    g.strokeStyle = YELLOW; g.lineWidth = 2;
    g.strokeRect(W - 108, 380, 86, 14);
    g.fillStyle = YELLOW;
    g.fillRect(W - 108, 380, 86 * sk, 14);
    // stolen package: the time left to catch the thief drains in red
    if (chase) {
      g.fillStyle = RED;
      g.fillRect(22, 418, (W - 44) * Math.max(0, chase.timer / 13), 8);
    }

    // ---- brand ----
    if (this.logo) g.drawImage(this.logo, W / 2 - 64, 436, 128, 36);
    g.textAlign = 'left';

    // ---- stolen ----
    if (chase) {
      if (this.alarmT > 0) this.drawAlarm(g, W, H, ALARM_T - this.alarmT);
      else {
        // a small chalk reticle with a ! in brackets, over the arrow
        this.boil(time);
        g.fillStyle = '#000';
        g.fillRect(W / 2 - 44, 4, 88, 88);
        this.brackets(g, W / 2 - 40, 8, 80, 80, 12);
        this.chalkCircle(g, W / 2, 48, 32 + Math.sin(time * 6) * 2, 1.5);
        this.bang(g, W / 2, 48, 46, Math.floor(time * 4) % 2 ? CHALK : '#8a8a8a');
      }
    }
  }

  /** The full-phone stolen screen; t = seconds since the theft. */
  drawAlarm(g, W, H, t) {
    this.boil(t);
    const j = (n) => (this.rnd() - 0.5) * n; // a hand's wobble
    g.fillStyle = '#0b0b0b';
    g.fillRect(0, 0, W, H);
    // the painted grey blocks: a sweeping band, a tall slab and a couple of patches
    g.lineCap = 'butt';
    g.strokeStyle = GREY[1];
    for (let i = 0; i < 3; i++) {
      g.lineWidth = 46 - i * 9;
      g.beginPath();
      g.moveTo(W * 0.42 + j(4) + i * 6, H + 10);
      g.bezierCurveTo(W * 0.55 + j(4), H * 0.45, W * 0.75 + j(4), H * 0.2, W + 30, H * 0.08 + i * 10);
      g.stroke();
    }
    g.strokeStyle = GREY[0];
    g.lineWidth = 22;
    g.beginPath(); g.moveTo(W * 0.12 + j(3), H * 0.05); g.quadraticCurveTo(W * 0.02, H * 0.4, W * 0.14 + j(3), H * 0.62); g.stroke();
    g.fillStyle = GREY[2];
    g.fillRect(W * 0.62 + j(3), H * 0.6 + j(3), W * 0.24, H * 0.27);
    g.fillRect(W * 0.66 + j(3), H * 0.1 + j(3), W * 0.14, H * 0.08);
    g.fillRect(W * 0.9 + j(2), H * 0.45 + j(3), W * 0.1, H * 0.2);
    // dry-brush grain over everything painted
    g.fillStyle = '#0b0b0b';
    for (let i = 0; i < 520; i++) {
      g.globalAlpha = 0.25 + this.rnd() * 0.5;
      g.fillRect(this.rnd() * W, this.rnd() * H, 1 + this.rnd() * 3, 1 + this.rnd() * 1.5);
    }
    g.globalAlpha = 1;
    // the grid: lines run past the screen's edges, a little crooked
    const cols = 5, rows = 8;
    for (let i = 1; i < cols; i++) { const x = (W * i) / cols; this.chalk(g, x + j(3), -6, x + j(3), H + 6, 1.6); }
    for (let i = 1; i < rows; i++) { const y = (H * i) / rows; this.chalk(g, -6, y + j(3), W + 6, y + j(3), 1.4); }
    // corner brackets and a little ruler, bottom left
    this.brackets(g, 18, 16, W - 36, H - 32, 16);
    this.chalk(g, 14, H - 44, 90, H - 44, 1.4);
    for (let i = 0; i < 4; i++) {
      this.chalk(g, 14 + i * 25, H - 44, 14 + i * 25, H - 52, 1.4);
      g.fillStyle = CHALK;
      g.font = '11px monospace';
      g.fillText(String(i), 11 + i * 25, H - 56);
    }
    // the reticle: swings in large and off-centre, then locks on and holds
    const k = Math.min(1, t / 0.55);
    const e = 1 - Math.pow(1 - k, 3);
    const cx = W / 2 + (1 - e) * W * 0.35 + j(2), cy = H * 0.5 - (1 - e) * H * 0.2 + j(2);
    const R = W * 0.46 * (1.7 - 0.7 * e);
    this.chalkCircle(g, cx, cy, R, 2.2);
    this.chalkCircle(g, cx, cy, R * 0.47, 1.4);
    g.fillStyle = CHALK;
    g.beginPath(); g.arc(cx, cy, 3, 0, Math.PI * 2); g.fill();
    // locked: the ! punches in over the centre and blinks
    if (k >= 1 && Math.floor(t * 5) % 3 !== 2) this.bang(g, cx, cy, R * 0.82, CHALK);
  }

  /** Reseed the hand-drawn wobble a few times a second, so the chalk boils instead of fizzing. */
  boil(t) {
    let seed = (Math.floor(t * BOIL) * 2654435761) >>> 0;
    this.rnd = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let q = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
      return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** A chalk line: two thin, slightly different strokes with broken grain. */
  chalk(g, x1, y1, x2, y2, w) {
    g.strokeStyle = CHALK;
    g.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      g.globalAlpha = pass ? 0.45 : 0.9;
      g.lineWidth = pass ? w * 0.6 : w;
      g.setLineDash([18 + this.rnd() * 40, 1 + this.rnd() * 2.5]);
      const o = pass ? (this.rnd() - 0.5) * 1.6 : 0;
      g.beginPath(); g.moveTo(x1 + o, y1 + o); g.lineTo(x2 + o, y2 - o); g.stroke();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
  }

  chalkCircle(g, cx, cy, r, w) {
    g.strokeStyle = CHALK;
    for (let pass = 0; pass < 2; pass++) {
      g.globalAlpha = pass ? 0.45 : 0.9;
      g.lineWidth = pass ? w * 0.6 : w;
      g.setLineDash([24 + this.rnd() * 50, 1 + this.rnd() * 3]);
      const a0 = this.rnd() * 6.28, o = (this.rnd() - 0.5) * 1.6;
      g.beginPath(); g.ellipse(cx + o, cy - o, r, r * (0.99 + this.rnd() * 0.02), 0, a0, a0 + Math.PI * 2.03); g.stroke();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
  }

  /** The four corner brackets of a viewfinder. */
  brackets(g, x, y, w, h, n) {
    for (const [ax, ay, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
      this.chalk(g, ax, ay, ax + sx * n, ay, 2);
      this.chalk(g, ax, ay, ax, ay + sy * n, 2);
    }
  }

  /** A fat exclamation mark centred at (x, y), h tall: a tapering bar and a dot. */
  bang(g, x, y, h, color) {
    const top = y - h / 2, w = h * 0.24;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x - w / 2, top);
    g.lineTo(x + w / 2, top);
    g.lineTo(x + w * 0.28, top + h * 0.66);
    g.lineTo(x - w * 0.28, top + h * 0.66);
    g.closePath();
    g.fill();
    g.beginPath(); g.arc(x, top + h * 0.88, w * 0.42, 0, Math.PI * 2); g.fill();
  }

  drawSpeedLines(st) {
    const k = st.fpv * Math.min(1, Math.max(0, (st.P.v - 12) / 25));
    this.lines.style.opacity = k.toFixed(2);
    if (k <= 0.01) return;
    const c = this.lines;
    const w = (c.width = innerWidth), h = (c.height = innerHeight);
    const g = this.lg;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(20,18,16,0.55)';
    const cx = w / 2, cy = h * 0.42, R = Math.hypot(w, h) / 2;
    for (const s of this.streaks) {
      s.r += 0.02 + st.P.v * 0.0012;
      if (s.r > 1) { s.r = 0.25 + Math.random() * 0.2; s.a = Math.random() * Math.PI * 2; }
      const r0 = R * s.r, r1 = r0 + R * 0.12;
      g.lineWidth = s.w;
      g.beginPath();
      g.moveTo(cx + Math.cos(s.a) * r0, cy + Math.sin(s.a) * r0 * 0.7);
      g.lineTo(cx + Math.cos(s.a) * r1, cy + Math.sin(s.a) * r1 * 0.7);
      g.stroke();
    }
  }
}
