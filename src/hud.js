import * as THREE from 'three';
import { frameAt } from './track.js';

// Colors sampled from the REF phone UI (UI.png packed in 010_anim.blend)
const BLUE = '#1a5fd0';
const YELLOW = '#d4e21c';
const RED = '#ff5a36';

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
    this.toastEl.textContent = text;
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
    this.acc += dt;
    if (this.acc > 1 / 15) {
      this.acc = 0;
      this.draw(st);
      this.texture.needsUpdate = true;
    }
    this.drawSpeedLines(st);
  }

  draw(st) {
    const { L, P, time, rivalS, chase, drones } = st;
    const g = this.g;
    const W = this.canvas.width, H = this.canvas.height;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // ---- next turn arrow ----
    const next = L.turns.find((t) => t.s1 > P.s);
    const ramp = P.s > L.rampDownS - 260;
    const dirLeft = ramp ? false : next ? next.dir > 0 : false;
    const dist = ramp ? L.rampDownS - P.s : next ? next.s0 - P.s : 0;
    g.save();
    g.translate(W / 2, 46);
    if (this.arrow && (next || ramp) && dist < 380) {
      if (dirLeft) g.scale(-1, 1);
      g.drawImage(this.arrow, -32, -34, 64, 74);
    } else {
      g.strokeStyle = YELLOW; g.lineWidth = 6;
      g.beginPath(); g.moveTo(0, 30); g.lineTo(0, -26); g.moveTo(-16, -10); g.lineTo(0, -28); g.lineTo(16, -10); g.stroke();
    }
    g.restore();
    g.fillStyle = YELLOW;
    g.font = '700 15px "Avenir Next Condensed", "Trebuchet MS", sans-serif';
    g.textAlign = 'right';
    if (dist > 0 && dist < 900) g.fillText(ramp ? `EXIT ${Math.max(0, dist | 0)}m` : `${dist | 0}m`, W - 18, 40);
    g.textAlign = 'left';
    g.fillText(`TURN ${Math.min(L.turnCount, (next ? next.index : L.turnCount))}/${L.turnCount}`, 18, 40);

    // ---- route progress bar ----
    const prog = Math.min(1, P.s / L.exitS);
    g.fillStyle = BLUE;
    g.font = '600 13px "Avenir Next Condensed", "Trebuchet MS", sans-serif';
    g.fillText('0', 22, 96);
    g.textAlign = 'right';
    g.fillText(`${(L.exitS / 1000).toFixed(1)}km`, W - 22, 96);
    g.textAlign = 'left';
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
    g.restore();
    g.fillStyle = YELLOW;
    g.beginPath(); g.arc(cx + P.x * sc, cy, 9, 0, Math.PI * 2); g.fill();

    // ---- rival scale (the ▼ marker) ----
    const sy = 360;
    g.strokeStyle = BLUE; g.lineWidth = 2;
    g.beginPath(); g.moveTo(22, sy); g.lineTo(W - 22, sy); g.stroke();
    for (const t of [0, 0.5, 0.75, 0.86, 0.93, 1]) {
      const x = 22 + (W - 44) * t;
      g.beginPath(); g.moveTo(x, sy); g.lineTo(x, sy - (t === 0 || t === 1 ? 14 : 9)); g.stroke();
    }
    const rx = 22 + (W - 44) * Math.min(1, rivalS / L.exitS);
    g.fillStyle = BLUE;
    g.beginPath(); g.moveTo(rx - 9, sy - 26); g.lineTo(rx + 9, sy - 26); g.lineTo(rx, sy - 12); g.closePath(); g.fill();
    const px = 22 + (W - 44) * prog;
    g.fillStyle = YELLOW;
    g.fillRect(px - 2, sy - 22, 4, 18);

    // ---- delivery window + package ----
    const tl = Math.max(0, L.timeLimit - time);
    const mm = Math.floor(tl / 60), ss = Math.floor(tl % 60);
    g.fillStyle = tl < 10 && Math.floor(time * 3) % 2 ? RED : YELLOW;
    g.font = '700 34px "Avenir Next Condensed", "Trebuchet MS", sans-serif';
    g.textAlign = 'left';
    g.fillText(`${mm}:${String(ss).padStart(2, '0')}`, 22, 404);
    g.font = '600 15px "Avenir Next Condensed", "Trebuchet MS", sans-serif';
    g.textAlign = 'right';
    g.fillStyle = YELLOW;
    g.fillText(`${P.speedKmh | 0} km/h`, W - 22, 396);
    // package condition: 3 boxes
    for (let i = 0; i < 3; i++) {
      const ok = i >= P.damage;
      g.strokeStyle = ok ? YELLOW : RED;
      g.fillStyle = ok ? YELLOW : 'transparent';
      g.lineWidth = 2;
      const bx = W - 22 - 18 * (3 - i), by = 404;
      g.strokeRect(bx, by, 14, 12);
      if (ok) g.fillRect(bx + 3, by + 3, 8, 6);
    }
    if (chase) {
      g.fillStyle = RED;
      g.font = '700 15px "Avenir Next Condensed", "Trebuchet MS", sans-serif';
      g.textAlign = 'center';
      g.fillText(`RECOVER PACKAGE ${chase.timer.toFixed(1)}s`, W / 2, 426);
    }

    // ---- brand ----
    if (this.logo) g.drawImage(this.logo, W / 2 - 64, 436, 128, 36);
    g.textAlign = 'left';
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
