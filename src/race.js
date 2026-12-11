// RACE mode: up to three couriers on one route (see net.js for the lobby). Each browser rides its
// own bike and sends where it is; the other riders are drawn as remote bikes that follow those
// reports. Riders bash each other: each browser shoves its own bike away from the others it
// touches, harder the faster the other one came at it sideways, so a deliberate swerve into a
// rider throws them off the line, into a wall, or through a gap in the barrier.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { frameAt } from './track.js';
import { Player } from './player.js';
import { toonify } from './materials.js';

export const RIDER_HEX = { yellow: '#e2cf1e', blue: '#2f6fe4', red: '#e0342a' };
// the courier's helmet and headphones are painted yellow (texture courier_paint in the REF bike);
// the other colours shift that paint's hue, keeping its brush strokes
const PAINT_HUE = { blue: 218, red: 2 };
const PAINT_DARK = { blue: 0.82, red: 0.9 }; // a pure blue or red at the yellow's brightness reads neon

const SEND_EVERY = 0.05; // s between position reports (20 a second)
const SNAP = 30; // m: a remote bike further than this from its report jumps straight there
const FOLLOW = 7; // 1/s: how fast a remote bike eases onto its predicted spot
const BASH_LEN = 2.1; // m along the road two bikes overlap in
const BASH_W = 0.95; // m across
const BASH_BASE = 1.6; // m/s sideways shove from any contact
const BASH_HIT = 1.2; // extra shove per m/s the other bike came at you sideways
const BASH_COOL = 0.35; // s before the same pair can bash again
const START_GAP = 4; // m between starting slots, along the road
const START_X = 2.4; // m between starting slots, across
export const COUNTDOWN = 3; // s of 3-2-1 at the line
// points: by finishing place, less a big penalty for crossing the line without the package (a thief
// got away with it), so a rider who kept theirs can rank above a faster one who didn't
const PLACE_PTS = [100, 70, 50];
const NO_PACKAGE = 60;

const paintCache = new Map();

/** The courier's 'man' material repainted in this colour (one per colour, shared). */
function paintMaterial(base, color) {
  if (!(color in PAINT_HUE)) return base;
  if (paintCache.has(color)) return paintCache.get(color);
  const img = base.map.image;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  const px = d.data, hue = PAINT_HUE[color] / 360, dark = PAINT_DARK[color];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), v = mx, s = mx ? (mx - mn) / mx : 0;
    if (s < 0.45 || v < 0.4) continue;
    let h = 0;
    const dd = mx - mn;
    if (mx === r) h = ((gg - b) / dd + 6) % 6; else if (mx === gg) h = (b - r) / dd + 2; else h = (r - gg) / dd + 4;
    h *= 60;
    if (h < 36 || h > 75) continue; // only the yellow paint
    const [nr, ng, nb] = hsv(hue, s, v * dark);
    px[i] = nr * 255; px[i + 1] = ng * 255; px[i + 2] = nb * 255;
  }
  g.putImageData(d, 0, 0);
  const map = base.map.clone();
  map.source = new THREE.Source(c); // a clone shares its image with the original: give it its own
  map.needsUpdate = true;
  const m = toonify(new THREE.MeshLambertMaterial({ name: base.name, map, color: base.color.clone(), side: base.side, alphaTest: base.alphaTest }), { weather: false });
  paintCache.set(color, m);
  return m;
}

function hsv(h, s, v) {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
}

/** Paint a courier model's rider in a RACE colour. */
export function paintRider(model, color) {
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.userData.baseMat) {
      const m = [].concat(o.material).find((mm) => mm.name === 'man');
      if (!m) return;
      o.userData.baseMat = m;
    }
    o.material = paintMaterial(o.userData.baseMat, color);
  });
}

/** Where slot i lines up on the freeway at the top of the on-ramp. */
export function startSpot(L, i) {
  const s = L.rampUpS + 8 - i * START_GAP;
  const half = frameAt(L, s, {}).half;
  return { s, x: THREE.MathUtils.clamp((i - 1) * START_X, -half + 1, half - 1) };
}

export class Race {
  constructor(scene, template, animations, drones) {
    this.scene = scene;
    this.template = template; // a pristine copy of the courier model, cloned for each remote bike
    this.animations = animations;
    this.drones = drones;
    this.ghosts = new Map(); // id -> remote rider
    this.order = []; // [{ id, time }] finishers so far, first first
    this.sendT = 0;
    this.onResults = null;
  }

  begin(L, net) {
    this.end();
    this.L = L;
    this.net = net;
    this.order = [];
    this.players = net.players.map((p) => ({ ...p }));
    this.players.forEach((p, i) => {
      if (p.id === net.id) return;
      const bike = new Player(this.scene, { scene: cloneSkinned(this.template), animations: this.animations }, { remote: true });
      bike.setLevel(L);
      paintRider(bike.model, p.color);
      const st = startSpot(L, i);
      bike.s = st.s; bike.x = st.x;
      this.ghosts.set(p.id, { bike, net: { ...st, y: 0, v: 0, xd: 0, sv: 0, wh: 0, cr: 0, fl: 0, rx: 0, bo: 0, at: performance.now() }, xd: 0, cool: 0 });
    });
  }

  end() {
    for (const g of this.ghosts.values()) {
      this.scene.remove(g.bike.root);
      g.bike.root.traverse((o) => o.isMesh && o.geometry?.dispose?.());
    }
    this.ghosts.clear();
  }

  nameOf(id) { return this.players?.find((p) => p.id === id)?.name || 'RIDER'; }
  colorOf(id) { return this.players?.find((p) => p.id === id)?.color || 'yellow'; }

  /** Step the remote bikes, bash against them, and report where this bike is. */
  update(dt, P, events) {
    const now = performance.now();
    for (const g of this.ghosts.values()) this.follow(g, dt, now);
    this.bash(dt, P, events);
    if (this.pending) { events.push(this.pending); this.pending = null; }
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = SEND_EVERY;
      const xd = this.lastX === undefined ? 0 : (P.x - this.lastX) / SEND_EVERY;
      this.lastX = P.x;
      const r2 = (v) => Math.round(v * 100) / 100;
      this.net.send({
        t: 'st', s: r2(P.s), x: r2(P.x), y: r2(P.yAir + (P.deckY || 0)), v: r2(P.v), xd: r2(xd), sv: r2(P.steerVis),
        wh: r2(P.wheelie), cr: r2(P.crashT), fl: P.falling ? 1 : 0, rx: r2(P.root.rotation.x), bo: P.boosting ? 1 : 0,
        pk: P.hasPackage ? 1 : 0,
      });
    }
  }

  /** Ease a remote bike onto where its last report says it is by now. */
  follow(g, dt, now) {
    const n = g.net, b = g.bike;
    const age = Math.min(0.4, (now - n.at) / 1000);
    const ps = n.s + n.v * age, px = n.x + n.xd * Math.min(age, 0.15);
    b.s += b.v * dt;
    b.v = n.v;
    const k = 1 - Math.exp(-dt * FOLLOW);
    if (Math.abs(ps - b.s) > SNAP) { b.s = ps; b.x = px; } else { b.s += (ps - b.s) * k; b.x += (px - b.x) * k; }
    b.s = THREE.MathUtils.clamp(b.s, 0, this.L.n - 2);
    b.yAir += (n.y - b.yAir) * k;
    b.deckY = 0;
    b.steerVis = n.sv;
    b.wheelie += (n.wh - b.wheelie) * k;
    b.crashT = n.cr;
    b.xdot = n.xd;
    b.vy = 0;
    b.boosting = !!n.bo;
    b.pkg.visible = n.pk !== 0; // their package, unless a thief took it
    b.falling = n.fl ? (b.falling || { t: 0 }) : null;
    b.invuln = 0;
    g.xd = n.xd;
    const F = frameAt(this.L, b.s, b.F);
    b.pose(dt, F);
    if (n.fl) b.root.rotation.x = n.rx;
    b.trackExhaust();
    b.root.visible = Math.abs(b.s - (this.localS ?? b.s)) < 220;
    if (b.boosting && b.root.visible && dt > 0) this.drones.exhaust(b.exhaustPos, F.fwd, b.v, dt, `ex${b.root.id}`);
    g.cool = Math.max(0, g.cool - dt);
  }

  /** Bikes are solid to each other: this bike can't ride through a remote one, and gets shoved off it. */
  bash(dt, P, events) {
    this.localS = P.s;
    if (P.falling || P.hop) return;
    this.P = P;
    for (const [id, g] of this.ghosts) {
      const b = g.bike;
      const ds = P.s - b.s, dx = P.x - b.x;
      const touching = !b.falling && b.root.visible && Math.abs(ds) < BASH_LEN && Math.abs(dx) < BASH_W
        && Math.abs(P.yAir + (P.deckY || 0) - b.yAir) < 1.2;
      // which side of it this bike is on, remembered from before they touched, so a hard swerve can't tunnel through
      if (!touching) { g.side = Math.sign(dx) || g.side || 1; continue; }
      const side = g.side || Math.sign(dx) || 1;
      const mine = Math.max(0, -side * (P.xdot + P.kick)); // how fast this bike swerved into it
      P.x += (b.x + side * BASH_W - P.x) * 0.5; // the other browser moves its own bike the other half
      if (P.xdot * side < 0) P.xdot = 0; // steering into it gets nowhere
      if (g.cool > 0) continue;
      // the rider who swerved in measures the hit and tells the other browser how hard it was
      // shoved: by the time that browser sees the contact, the swerve has already stopped
      P.kick = side * BASH_BASE;
      if (mine > 0.5) this.net.send({ t: 'bash', to: id, k: Math.round(-side * (BASH_BASE + mine * BASH_HIT) * 100) / 100 });
      // nose to tail: the one behind is checked, the one in front gets a nudge
      if (ds < -0.8 && P.v > b.v) P.v = Math.max(b.v - 1, P.v * 0.85);
      else if (ds > 0.8 && b.v > P.v) P.v = Math.min(P.v + (b.v - P.v) * 0.5, P.vmax + 4);
      g.cool = BASH_COOL;
      events.push({ type: 'bash', hard: mine > 3 });
    }
  }

  onMessage(m) {
    if (m.t === 'st') {
      const g = this.ghosts.get(m.from);
      if (g) g.net = { ...m, at: performance.now() };
    } else if (m.t === 'bash') {
      // another rider swerved into this bike
      if (m.to !== this.net.id || !this.P || this.P.falling) return;
      this.P.kick = m.k;
      this.P.xdot = 0;
      const g = this.ghosts.get(m.from);
      if (g) g.cool = BASH_COOL;
      this.pending = { type: 'bash', hard: Math.abs(m.k) > 6 };
    } else if (m.t === 'fin') {
      if (this.net.isHost) this.record(m.from, m.time, m.pkg !== false);
    } else if (m.t === 'res') {
      this.order = m.order;
      this.onResults?.();
    } else if (m.t === 'left') {
      const g = this.ghosts.get(m.from);
      if (g) { this.scene.remove(g.bike.root); this.ghosts.delete(m.from); }
      if (this.players) this.players = this.players.filter((p) => p.id !== m.from || this.order.some((o) => o.id === p.id));
      this.onResults?.();
    }
  }

  /** This bike crossed the line. */
  finish(time, pkg) {
    if (this.net.isHost) this.record(this.net.id, time, pkg);
    else this.net.send({ t: 'fin', time, pkg });
  }

  /** Finishers ranked by points (place points, less the no-package penalty), then by time. */
  standings() {
    return this.order
      .map((o, i) => ({ ...o, pts: PLACE_PTS[i] - (o.pkg === false ? NO_PACKAGE : 0) }))
      .sort((a, b) => b.pts - a.pts || a.time - b.time);
  }

  /** Host: a rider finished; tell everyone the order so far. */
  record(id, time, pkg = true) {
    if (this.order.some((o) => o.id === id)) return;
    this.order.push({ id, time, pkg });
    this.order.sort((a, b) => a.time - b.time);
    this.net.send({ t: 'res', order: this.order });
    this.onResults?.();
  }
}
