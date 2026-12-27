import * as THREE from 'three';
import { megaCanvas, setMega } from './megafont.js';
import { frameAt, deckShape } from './track.js';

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
// the turn arrow: [least total turn (rad) for this level, the angle its arrow bends through]
const TURN_LEVELS = [[0, 0], [0.12, 0.35], [0.45, 0.75], [0.95, Math.PI / 2], [1.85, 2.2], [2.6, Math.PI * 0.94]];
// ...and its colour by how hard the bend is: green straight on and through a slight one, yellow, orange, bright red for a hard one (a tight one counts a level harder)
const TURN_COLORS = ['#35e04a', '#35e04a', '#d4e21c', '#ff9a1f', '#ff2418', '#ff2418'];
const ARROW_W = 240, ARROW_H = 98; // px: its panel, from the top of the phone down to the progress bar
const ARROW_LINE = 9.5; // px wide its stroke is
const ARROW_TAIL = 0.5; // how long its shaft is, bends and all, against how it was first drawn (the owner's half)
const MAP_SCALE = 5; // px per m on the GPS map (was 0.9, 1.25, then 2.5): a four-lane road is ~80 px wide
const MAP_AT = 0.8; // how far down the map the courier sits (0 top, 1 bottom), leaving the most room ahead
const MAP_AHEAD = 60, MAP_BEHIND = 15;
const MAP_STEP = 3; // m between the points the road's edges are drawn through (smooth bends up close) // m of road drawn ahead of and behind the courier
const MAP_FILL = 0.28; // the road's fill, as a share of its edges' strength
const MAP_SIDE = 0.45; // side decks and crossing roads, drawn fainter than the route
const TURN_MIN = 0.12; // rad the road must swing from where you're heading to count as a bend
const TURN_TIGHT = 0.028; // rad per m: a bend sharper than this (radius under ~35 m) gets a tight elbow
const CRT_STEP = 9; // m ridden between arrow refreshes (at 30 m/s about 3 a second)
const CRT_IDLE = 0.6; // s: it refreshes at least this often, even stopped (the clock keeps ticking)
const CRT_FADE = 0.35; // s the last frame glows on after a refresh
const CRT_ROLL = 0.14; // s the refresh's bright band takes to wipe down the screen
const CRT_GLOW = 0.4; // how much light bleeds off everything lit
const CRT_LINES = 0.3; // how dark the scanlines are
const GREY = ['#4f4f4f', '#5c5c5c', '#b9b9b9'];

/** The 0-MEGA courier phone: drawn to a canvas used both as the 2D HUD and on the 3D handlebar phone. */
export class Hud {
  constructor(assets) {
    this.canvas = document.getElementById('phone');
    this.out = this.canvas.getContext('2d');
    // the screen works like a slow CRT: each refresh is drawn into one of two frames, and the phone
    // shows the newest with the last one dying away on the phosphor (see composite)
    this.frames = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: this.canvas.width, height: this.canvas.height }));
    this.blur = Object.assign(document.createElement('canvas'), { width: this.canvas.width >> 2, height: this.canvas.height >> 2 });
    this.g = this.frames[0].getContext('2d');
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
    // the package was just stolen: sound the alarm on the phone (the thief stays on the map after, till it's caught)
    if (st.chase && !this.chased) this.alarmT = ALARM_T;
    this.chased = !!st.chase;
    if (this.alarmT > 0) this.alarmT -= dt;
    this.wrap.classList.toggle('alarm', this.chased && st.chase.timer > 0);
    this.acc += dt;
    this.crtT = (this.crtT || 0) + dt;
    // a new frame every CRT_STEP m ridden (the stolen alarm runs at its own boil rate)
    const due = st.L && st.P ? this.tickCrt(st.L, st.P, dt) : this.crtT > CRT_IDLE;
    this.alarmAcc = (this.alarmAcc || 0) + dt;
    const alarm = this.alarmT > 0 && this.alarmAcc > 1 / 30;
    if (due || alarm) {
      this.alarmAcc = 0;
      this.frames.reverse();
      this.g = this.frames[0].getContext('2d');
      this.draw(st);
      this.phosphor(this.frames[0]);
      this.crtT = this.alarmT > 0 ? CRT_ROLL : 0; // the alarm has no roll: it's redrawn too often
    }
    if (this.acc > 1 / 15) {
      this.acc = 0;
      this.composite();
      this.texture.needsUpdate = true;
    }
    this.drawSpeedLines(st);
  }

  /**
   * The next bend up the road: which way (+1 left, -1 right, 0 none), how far it turns in all (rad),
   * whether it's tight (a small radius) or an S (swings back the other way after), and how far off
   * it starts (m). Looks a few seconds ahead; the exit ramp at the end of the route counts as a right.
   */
  readTurn(L, P) {
    if (P.s > L.rampDownS - 260) return { dir: -1, ang: Math.PI / 2, tight: true, s: false, dist: L.rampDownS - P.s };
    const hd = L.hd, last = L.n - 1;
    const i0 = Math.min(last, Math.max(0, Math.floor(P.s)));
    const look = Math.min(last, i0 + Math.round(THREE.MathUtils.clamp(P.v * 4, 90, 260)));
    const h0 = hd[i0];
    let i1 = -1;
    for (let i = i0 + 4; i <= look; i += 2) if (Math.abs(hd[i] - h0) > TURN_MIN) { i1 = i; break; }
    if (i1 < 0) return { dir: 0, ang: 0, tight: false, s: false, dist: Infinity };
    const sgn = Math.sign(hd[i1] - h0);
    // follow the bend to where it stops turning
    let peak = 0, iPeak = i1;
    for (let i = i1; i <= Math.min(last, i1 + 240); i += 2) {
      const d = (hd[i] - h0) * sgn;
      if (d > peak) { peak = d; iPeak = i; } else if (i - iPeak > 24) break;
    }
    // where it began bending (just under the threshold), for its length and so its tightness
    let ib = i1;
    while (ib > i0 && Math.abs(hd[ib] - h0) > 0.03) ib--;
    const tight = peak / Math.max(8, iPeak - ib) > TURN_TIGHT;
    // an S: straight after, it swings back past where we're heading now, the other way
    let sb = false;
    for (let i = iPeak; i <= Math.min(last, iPeak + 90); i += 2) if ((hd[i] - h0) * sgn < -0.2) { sb = true; break; }
    return { dir: sgn, ang: peak, tight, s: sb, dist: ib - P.s };
  }

  /** The arrow frame the GPS should be showing for the road ahead (see TURN_LEVELS). */
  turnFrame(L, P) {
    const t = this.readTurn(L, P);
    let level = 0;
    if (t.dir) { level = 1; while (level < TURN_LEVELS.length - 1 && t.ang >= TURN_LEVELS[level + 1][0]) level++; }
    const far = !t.dir ? 3 : t.dist > 150 ? 3 : t.dist > 90 ? 2 : t.dist > 40 ? 1 : 0;
    return { dir: level ? t.dir : 0, level, tight: !!level && t.tight, s: level > 0 && level < 4 && t.s, far };
  }

  /**
   * The arrow panel works like an old low-refresh CRT: it only redraws every CRT_STEP metres ridden
   * (so it ticks over faster the faster you go), and each refresh moves the arrow one frame toward
   * the road ahead, so a sharpening bend plays through its frames instead of jumping to the end.
   */
  tickCrt(L, P, dt) {
    const moved = this.crtS === undefined ? CRT_STEP : Math.abs(P.s - this.crtS);
    this.crtIdle = (this.crtIdle || 0) + dt;
    if (moved < CRT_STEP && this.crtIdle < CRT_IDLE && this.shown) return false;
    this.crtS = P.s;
    this.crtIdle = 0;
    const want = this.turnFrame(L, P);
    const cur = this.shown || { dir: 0, level: 0, tight: false, s: false, far: 3 };
    let next;
    if (cur.level && cur.dir !== want.dir) next = { ...cur, level: cur.level - 1, s: false }; // unwind through straight
    else next = { ...want, level: cur.level + Math.sign(want.level - cur.level), dir: want.dir || (cur.level > 1 ? cur.dir : 0) };
    next.far = cur.far + Math.sign(want.far - cur.far); // the stem shortens a step at a time too
    if (!next.level) next.dir = 0;
    const key = `${next.dir}${next.level}${next.tight}${next.s}${next.far}`;
    if (key !== this.shownKey) {
      this.crt = this.paintArrow(this.crt, next, key);
      this.shown = next;
      this.shownKey = key;
    }
    return true;
  }

  /** One arrow frame, drawn once into its own little canvas: the REF ui_arrow's brush stroke, coloured by the bend (TURN_COLORS). */
  paintArrow(c, f, key) {
    c = c || document.createElement('canvas');
    c.width = ARROW_W; c.height = ARROW_H;
    c.key = key;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    // the path in arrow space: up the stem, round the bend (right; mirrored for a left), out the tail
    const pts = [[0, 0]];
    let x = 0, y = 0, a = -Math.PI / 2; // heading up the canvas
    const go = (len) => { const n = Math.max(1, Math.round(len / 3)); for (let i = 0; i < n; i++) { x += Math.cos(a) * len / n; y += Math.sin(a) * len / n; pts.push([x, y]); } };
    const arc = (turn, r) => { const n = Math.max(2, Math.round(Math.abs(turn) * r / 3)); for (let i = 0; i < n; i++) { a += turn / n; x += Math.cos(a) * Math.abs(turn) * r / n; y += Math.sin(a) * Math.abs(turn) * r / n; pts.push([x, y]); } };
    const ang = TURN_LEVELS[f.level][1];
    const r = f.tight ? 7 : (18 + 6 * f.level) * ARROW_TAIL;
    go((14 + f.far * 9) * ARROW_TAIL * (ang ? 0.6 : 1)); // (shorter under a bend, whose curve adds to it)
    if (f.s) { arc(ang, r); go(8 * ARROW_TAIL); arc(-ang, r); go(11); }
    else if (ang) { arc(ang, r); go(f.tight ? 14 : 12); } // (just past the head's own strokes)
    else go(22 * ARROW_TAIL);
    // fit it into the panel: square scale, centred, as big as fits with its stroke and glow
    const head = 15;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const barbs = [-1, 1].map((sd) => [x + Math.cos(a + Math.PI + sd * 0.72) * head, y + Math.sin(a + Math.PI + sd * 0.72) * head]); // (the head's two strokes)
    for (const [px, py] of [...pts, ...barbs]) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    const pad = ARROW_LINE + 8;
    const k = Math.min(2.2, (ARROW_W - pad) / (x1 - x0), (ARROW_H - pad) / (y1 - y0));
    const ox = c.width / 2 - ((x0 + x1) / 2) * k * (f.dir > 0 ? -1 : 1), oy = c.height / 2 - ((y0 + y1) / 2) * k;
    // a painted stroke wobbles a little (the same wobble for the same frame)
    let seed = 0;
    for (const ch of key) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const ph = (seed % 1000) / 159;
    const wob = (px, py, o) => Math.sin((px + py) * 0.11 + ph + o) * 0.9; // a slow waver, not jitter
    const P = (px, py) => [ox + px * k * (f.dir > 0 ? -1 : 1) + wob(px, py, 0), oy + py * k + wob(px, py, 2)];
    const col = TURN_COLORS[Math.min(TURN_COLORS.length - 1, f.level + (f.tight && f.level > 1 ? 1 : 0))];
    g.strokeStyle = col;
    g.lineCap = g.lineJoin = 'round';
    g.shadowColor = col;
    g.shadowBlur = 8; // phosphor glow
    g.lineWidth = ARROW_LINE;
    g.beginPath();
    pts.forEach(([px, py], i) => { const [qx, qy] = P(px, py); if (i) g.lineTo(qx, qy); else g.moveTo(qx, qy); });
    // the head: two strokes back from the tip, like the REF arrow's
    const [tx, ty] = pts[pts.length - 1];
    for (const b of barbs) {
      const [hx, hy] = P(...b);
      const [qx, qy] = P(tx, ty);
      g.moveTo(qx, qy); g.lineTo(hx, hy);
    }
    g.stroke();
    g.shadowBlur = 0;
    return c;
  }

  drawCrt(g, W) {
    if (this.crt) g.drawImage(this.crt, (W - ARROW_W) / 2, 1);
  }

  /** Bakes the tube into a fresh frame: a soft glow bleeding off everything lit, then scanlines. */
  phosphor(c) {
    const g = c.getContext('2d'), W = c.width, H = c.height;
    const b = this.blur.getContext('2d');
    b.clearRect(0, 0, this.blur.width, this.blur.height);
    b.drawImage(c, 0, 0, this.blur.width, this.blur.height); // a quarter size and back up is a cheap blur
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = CRT_GLOW;
    g.imageSmoothingEnabled = true;
    g.drawImage(this.blur, 0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = `rgba(0,0,0,${CRT_LINES})`;
    for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
    // the tube's corners fall off
    const v = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.62);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
    g.restore();
  }

  /** What the phone shows each tick: the newest frame, the last one's afterglow, the refresh roll. */
  composite() {
    const o = this.out, W = this.canvas.width, H = this.canvas.height;
    const t = this.crtT || 0;
    const [cur, prev] = this.frames;
    o.globalCompositeOperation = 'source-over';
    // a fresh frame comes up bright and a hair off; then a faint flicker
    o.globalAlpha = 1;
    o.fillStyle = '#000';
    o.fillRect(0, 0, W, H);
    o.globalAlpha = t < 0.07 ? 1 : 0.88 + 0.08 * Math.sin(performance.now() / 23);
    o.drawImage(cur, t < 0.07 ? 1.5 : 0, 0);
    if (t < CRT_FADE) {
      o.globalCompositeOperation = 'lighter';
      o.globalAlpha = 0.4 * (1 - t / CRT_FADE);
      o.drawImage(prev, 0, 0);
      o.globalCompositeOperation = 'source-over';
    }
    o.globalAlpha = 1;
    if (t < CRT_ROLL) {
      const by = (t / CRT_ROLL) * H;
      const gr = o.createLinearGradient(0, by - 40, 0, by + 4);
      gr.addColorStop(0, 'rgba(212,226,28,0)');
      gr.addColorStop(1, 'rgba(212,226,28,0.16)');
      o.fillStyle = gr;
      o.fillRect(0, by - 40, W, 44);
    }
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
    this.drawCrt(g, W);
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
    const cx = gx + gw / 2, cy = gy + gh * MAP_AT;
    const sc = MAP_SCALE; // px per meter
    const ch = Math.cos(F0.heading), sh = Math.sin(F0.heading);
    const toMap = (x, z) => {
      const dx = x - F0.pos.x, dz = z - F0.pos.z;
      // rotate so forward is up; right is right
      const fwd = dx * sh + dz * ch;
      const rgt = -dx * ch + dz * sh;
      return [cx + rgt * sc, cy - fwd * sc];
    };
    const F = {};
    const s0 = Math.max(0, P.s - MAP_BEHIND), s1 = Math.min(L.n - 1, P.s + MAP_AHEAD);
    // a strip of road as a filled band with its edges inked: L and R are [x, z] edge points, in order
    const band = (Lp, Rp, a) => {
      if (Lp.length < 2) return;
      g.globalAlpha = a * MAP_FILL;
      g.fillStyle = YELLOW;
      g.beginPath();
      Lp.forEach(([x, z], i) => { const [mx, my] = toMap(x, z); if (i) g.lineTo(mx, my); else g.moveTo(mx, my); });
      for (let i = Rp.length - 1; i >= 0; i--) { const [mx, my] = toMap(Rp[i][0], Rp[i][1]); g.lineTo(mx, my); }
      g.closePath(); g.fill();
      g.globalAlpha = a;
      g.strokeStyle = YELLOW; g.lineWidth = 3;
      for (const E of [Lp, Rp]) {
        g.beginPath();
        E.forEach(([x, z], i) => { const [mx, my] = toMap(x, z); if (i) g.lineTo(mx, my); else g.moveTo(mx, my); });
        g.stroke();
      }
      g.globalAlpha = 1;
    };
    // crossing highways: under the route first, over it last
    const cross = (over) => {
      for (const c of L.crossings) {
        if (!!c.over !== over || c.s < s0 - 150 || c.s > s1 + 150) continue;
        const Fc = frameAt(L, c.s, F);
        let x0 = Fc.pos.x, z0 = Fc.pos.z;
        if (c.off) { x0 += Fc.right.x * c.off; z0 += Fc.right.z * c.off; }
        const fx = Math.sin(c.ang), fz = Math.cos(c.ang), rx = -Math.cos(c.ang), rz = Math.sin(c.ang), hw = c.lanes * 1.8 + 0.7;
        const Lp = [], Rp = [];
        for (const t of [-c.lenL, c.lenR]) {
          Lp.push([x0 + fx * t - rx * hw, z0 + fz * t - rz * hw]);
          Rp.push([x0 + fx * t + rx * hw, z0 + fz * t + rz * hw]);
        }
        band(Lp, Rp, MAP_SIDE);
      }
    };
    // side decks and twin decks, as wide as they really are, where they really are
    const decks = (low) => {
      const D = {};
      for (const par of L.parallels || []) {
        if ((par.dy < 0) !== low || par.s1 < s0 || par.s0 > s1) continue;
        const Lp = [], Rp = [];
        for (let s = Math.max(s0, par.s0); s <= Math.min(s1, par.s1); s += MAP_STEP) {
          deckShape(L, par, s, D);
          if (D.half < 0.3) continue;
          frameAt(L, s, F);
          const ox = F.pos.x + F.right.x * D.off, oz = F.pos.z + F.right.z * D.off, w = D.half + 0.7;
          Lp.push([ox - F.right.x * w, oz - F.right.z * w]);
          Rp.push([ox + F.right.x * w, oz + F.right.z * w]);
        }
        band(Lp, Rp, MAP_SIDE);
      }
    };
    cross(false);
    decks(true);
    // the route itself, as wide as its lanes
    {
      const Lp = [], Rp = [];
      for (let s = s0; s < s1; s += MAP_STEP) {
        frameAt(L, s, F);
        const w = F.half + 0.7;
        Lp.push([F.pos.x - F.right.x * w, F.pos.z - F.right.z * w]);
        Rp.push([F.pos.x + F.right.x * w, F.pos.z + F.right.z * w]);
      }
      band(Lp, Rp, 1);
      // holes through the deck, in red: what to steer round
      g.fillStyle = RED;
      for (const gp of L.gaps || []) {
        if (gp.s1 < s0 || gp.s0 > s1) continue;
        g.beginPath();
        const pts = [];
        for (let s = gp.s0; s <= gp.s1; s += 2) { frameAt(L, s, F); pts.push([F.pos.x + F.right.x * (gp.xc - gp.hw), F.pos.z + F.right.z * (gp.xc - gp.hw)]); }
        for (let s = gp.s1; s >= gp.s0; s -= 2) { frameAt(L, s, F); pts.push([F.pos.x + F.right.x * (gp.xc + gp.hw), F.pos.z + F.right.z * (gp.xc + gp.hw)]); }
        pts.forEach(([x, z], i) => { const [mx, my] = toMap(x, z); if (i) g.lineTo(mx, my); else g.moveTo(mx, my); });
        g.closePath(); g.fill();
      }
    }
    decks(false);
    cross(true);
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
    // boost tank under it, a thinner red bar
    g.strokeStyle = RED; g.lineWidth = 2;
    g.strokeRect(W - 108, 400, 86, 8);
    g.fillStyle = RED;
    g.fillRect(W - 108, 400, 86 * THREE.MathUtils.clamp(P.nitro || 0, 0, 1), 8);
    // stolen package: the first and best chance to catch the thief drains in red
    if (chase && chase.timer > 0) {
      g.fillStyle = RED;
      g.fillRect(22, 418, (W - 44) * Math.max(0, chase.timer / 13), 8);
    }

    // ---- brand ----
    if (this.logo) g.drawImage(this.logo, W / 2 - 64, 436, 128, 36);
    g.textAlign = 'left';

    // ---- stolen ----
    if (chase && (chase.timer > 0 || this.alarmT > 0)) {
      if (this.alarmT > 0) this.drawAlarm(g, W, H, ALARM_T - this.alarmT);
      else {
        // a small chalk reticle with a ! in brackets, over the arrow
        this.boil(time);
        g.fillStyle = '#000';
        g.fillRect((W - ARROW_W) / 2, 1, ARROW_W, ARROW_H);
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
    const w = innerWidth, h = innerHeight;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } // resizing throws the canvas away: only when it changed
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
