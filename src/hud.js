import * as THREE from 'three';
import { megaCanvas, setMega } from './megafont.js';
import { frameAt } from './track.js';

// Colors sampled from the REF phone UI (UI.png packed in 010_anim.blend)
const BLUE = '#1a5fd0';
const YELLOW = '#d4e21c';
const RED = '#ff5a36';
const ALARM_T = 2.6; // s the whole phone flashes red with a big ! when the package is stolen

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
      g.fillStyle = RED;
      const [mx, my] = toMap(d.g.position.x, d.g.position.z);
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

    // ---- stolen: a red screen with a big ! (flashing at first), then a red ! over the arrow ----
    if (chase) {
      const loud = this.alarmT > 0;
      const on = !loud || Math.floor(this.alarmT * 6) % 2 === 0;
      if (loud) {
        g.fillStyle = on ? '#d8160c' : '#3a0400';
        g.fillRect(0, 0, W, H);
        this.bang(g, W / 2, H * 0.44, H * 0.5, on ? '#fff3d0' : RED);
      } else {
        g.fillStyle = Math.floor(time * 4) % 2 ? RED : '#000';
        g.fillRect(W / 2 - 34, 10, 68, 76);
        this.bang(g, W / 2, 48, 64, Math.floor(time * 4) % 2 ? '#000' : RED);
      }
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
