// RACE mode: up to three couriers on one route (see net.js for the lobby). Each browser rides its
// own bike and sends where it is; the other riders are drawn as remote bikes that follow those
// reports. Riders bash each other: each browser shoves its own bike away from the others it
// touches, harder the faster the other one came at it sideways, so a deliberate swerve into a
// rider throws them off the line, into a wall, or through a gap in the barrier.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { frameAt, gapSpan, edgeBite } from './track.js';
import { Player, CORNER_GRIP } from './player.js';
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
// bots: riders the host's browser drives, so one person can race two others. Each has a skill
// (how sharp its line and how well it times its boosts) and rides the real bike physics
export const BOT_NAMES = ['VEX', 'ZIG', 'NOVA', 'RUST', 'KITE', 'JUNO'];
const BOT_SKILL = [0.82, 0.97]; // lowest and highest
const BOT_LOOK = 42; // m ahead it plans its line over
const BOT_GRIP = 0.92; // share of the corner grip it dares to use (past CORNER_GRIP the bike slides)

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
    this.clock = 0;
    this.players.forEach((p, i) => {
      if (p.id === net.id) return;
      const bike = new Player(this.scene, { scene: cloneSkinned(this.template), animations: this.animations }, { remote: true });
      bike.setLevel(L);
      paintRider(bike.model, p.color);
      const st = startSpot(L, i);
      bike.s = st.s; bike.x = st.x;
      const g = { bike, net: { ...st, y: 0, v: 0, xd: 0, sv: 0, wh: 0, cr: 0, fl: 0, rx: 0, bo: 0, at: performance.now() }, xd: 0, cool: 0 };
      // a bot is ridden here on the host; everyone else sees it through the host's reports
      if (p.bot && net.isHost) {
        const k = (i * 0.37 + ((L.seed || 0) % 97) / 97) % 1;
        g.bot = { skill: BOT_SKILL[0] + (BOT_SKILL[1] - BOT_SKILL[0]) * k, phase: i * 2.1, boostOn: false, sendT: 0, done: false };
      }
      this.ghosts.set(p.id, g);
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
  update(dt, P, events, held = false, t = 0) {
    const now = performance.now();
    if (!held) this.clock = t;
    for (const [id, g] of this.ghosts) {
      if (g.bot) this.driveBot(id, g, dt, held);
      else this.follow(g, dt, now);
    }
    this.bash(dt, P, events);
    if (this.pending) { events.push(this.pending); this.pending = null; }
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = SEND_EVERY;
      const xd = this.lastX === undefined ? 0 : (P.x - this.lastX) / SEND_EVERY;
      this.lastX = P.x;
      this.net.send(this.report(P, xd));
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

  /** Host, on the podium: the bots still out there keep riding to the line. */
  tickBots(dt) {
    this.clock += dt;
    for (const [id, g] of this.ghosts) if (g.bot && !g.bot.done) this.driveBot(id, g, dt, false);
  }

  /** A bike's state, as sent 20 times a second. */
  report(P, xd) {
    const r2 = (v) => Math.round(v * 100) / 100;
    return {
      t: 'st', s: r2(P.s), x: r2(P.x), y: r2(P.yAir + (P.deckY || 0)), v: r2(P.v), xd: r2(xd), sv: r2(P.steerVis),
      wh: r2(P.wheelie), cr: r2(P.crashT), fl: P.falling ? 1 : 0, rx: r2(P.root.rotation.x), bo: P.boosting ? 1 : 0,
      pk: P.hasPackage ? 1 : 0,
    };
  }

  /** Host: ride a bot for a frame, with the same bike physics as a player, and report it. */
  driveBot(id, g, dt, held) {
    const b = g.bike, A = g.bot, L = this.L;
    let inp;
    if (held) inp = { steer: 0, gas: false, brake: true };
    else if (A.done) inp = { steer: THREE.MathUtils.clamp(-b.x * 0.6 - b.xdot * 0.12, -1, 1), gas: b.v < 20, brake: b.v > 26, auto: true };
    else inp = this.botInput(g, b, A, L);
    b.update(dt, inp, this.drones.debrisHazards);
    b.events.length = 0;
    b.root.visible = Math.abs(b.s - (this.localS ?? b.s)) < 220;
    if (b.boosting && b.root.visible && dt > 0) this.drones.exhaust(b.exhaustPos, b.F.fwd, b.v, dt, `ex${b.root.id}`);
    g.cool = Math.max(0, g.cool - dt);
    g.xd = b.xdot;
    this.botContacts(id, g);
    if (!A.done && b.s >= L.exitS) {
      A.done = true;
      this.record(id, this.clock, true);
    }
    A.sendT -= dt;
    if (A.sendT <= 0) {
      A.sendT = SEND_EVERY;
      this.net.sendAs(id, this.report(b, b.xdot));
    }
  }

  /** The bot's hands: pick the clearest line through what's ahead, ease off for bends, boost on the straights. */
  botInput(g, b, A, L) {
    const F = frameAt(L, b.s, {});
    const lim = Math.max(0.5, F.half - 0.9);
    const wobble = (1 - A.skill) * 6;
    A.line = Math.sin(this.clock * 0.3 + A.phase) * Math.min(2.5, lim);
    const cars = L.hazards.filter((h) => h.type === 'car' && h.s > b.s - h.hl - 1 && h.s < b.s + BOT_LOOK)
      .concat(this.drones.debrisHazards.filter((h) => h.s > b.s - 2 && h.s < b.s + BOT_LOOK));
    const holes = L.gaps.filter((q) => q.s1 > b.s && q.s0 < b.s + BOT_LOOK);
    const edges = L.edges.filter((e) => e.s1 > b.s && e.s0 < b.s + BOT_LOOK);
    let best = b.x, bestCost = Infinity;
    for (let x = -lim; x <= lim + 0.01; x += 0.5) {
      let cost = 0.015 * (x - A.line) ** 2 + 0.05 * Math.abs(x - b.x);
      for (const h of cars) {
        const ds = h.s - b.s, w = 1 - Math.max(0, ds) / BOT_LOOK * 0.6;
        if (Math.abs(x - h.x) < (h.hw || 1) + 1.1) cost += 30 * w;
      }
      for (const q of holes) {
        const sp = gapSpan(q, THREE.MathUtils.clamp(b.s + 6, q.s0 + 0.5, q.s1 - 0.5)) || [q.xc - q.hw, q.xc + q.hw];
        if (x > sp[0] - 1 && x < sp[1] + 1) cost += 40;
      }
      for (const e of edges) {
        const bite = edgeBite(e, THREE.MathUtils.clamp(b.s + 6, e.s0, e.s1));
        if (e.side * x > F.half - bite - 1.2) cost += 40;
      }
      if (cost < bestCost) { bestCost = cost; best = x; }
    }
    const steer = THREE.MathUtils.clamp((best - b.x) * 0.55 - b.xdot * 0.12 + Math.sin(this.clock * 2.3 + A.phase) * wobble * 0.05, -1, 1);
    // the sharpest bend coming up decides how fast it can go
    let vSafe = Infinity;
    for (let a = 6; a < 50; a += 4) {
      const i = Math.min(L.n - 2, Math.floor(b.s + a));
      const c = Math.abs(L.hd[i + 1] - L.hd[i]) || 0;
      if (c > 1e-4) vSafe = Math.min(vSafe, Math.sqrt((CORNER_GRIP * BOT_GRIP * A.skill) / c) + a * 0.25);
    }
    const brake = b.v > vSafe + 1;
    // boosts: when the tank is full and the road ahead lets it use the speed; a less skilled bot
    // waits longer for its moment
    if (!A.boostOn && b.nitro >= 0.999 && vSafe > b.vmax * 1.4 && Math.random() < A.skill * 0.03) A.boostOn = true;
    if (A.boostOn && (b.nitro <= 0 || brake)) A.boostOn = false;
    return { steer, gas: !brake, brake, boost: A.boostOn };
  }

  /** Bots are solid too: against the other riders seen here, the bot gives way by half and shoves back. */
  botContacts(id, g) {
    const b = g.bike;
    if (b.falling || b.hop) return;
    const others = [...this.ghosts].filter(([oid]) => oid !== id).map(([oid, o]) => [oid, o.bike, o]);
    if (this.P) others.push([this.net.id, this.P, null]);
    for (const [oid, o, og] of others) {
      if (o.falling || oid === this.net.id) continue; // the local rider's own bash() already handles this pair
      const ds = b.s - o.s, dx = b.x - o.x;
      if (Math.abs(ds) > BASH_LEN || Math.abs(dx) > BASH_W) continue;
      const side = Math.sign(dx) || 1;
      b.x += (o.x + side * BASH_W - b.x) * 0.5;
      if (g.cool > 0) continue;
      g.cool = BASH_COOL;
      b.kick = side * BASH_BASE;
      const hit = Math.max(0, -side * b.xdot);
      if (og?.bot) o.kick = -side * (BASH_BASE + hit * BASH_HIT);
      else this.net.sendAs(id, { t: 'bash', to: oid, k: Math.round(-side * (BASH_BASE + hit * BASH_HIT) * 100) / 100 });
    }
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
      if (g.bot) b.x += (P.x - side * BASH_W - b.x) * 0.5; // a bot is moved here
      P.x += (b.x + side * BASH_W - P.x) * 0.5; // the other browser moves its own bike the other half
      if (P.xdot * side < 0) P.xdot = 0; // steering into it gets nowhere
      if (g.cool > 0) continue;
      // the rider who swerved in measures the hit and tells the other browser how hard it was
      // shoved: by the time that browser sees the contact, the swerve has already stopped
      P.kick = side * BASH_BASE;
      const k = Math.round(-side * (BASH_BASE + mine * BASH_HIT) * 100) / 100;
      if (g.bot) { b.kick = mine > 0.5 ? k : -side * BASH_BASE; b.xdot = 0; } else if (mine > 0.5) this.net.send({ t: 'bash', to: id, k });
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
    } else if (m.t === 'bash' && this.ghosts.get(m.to)?.bot) {
      const b = this.ghosts.get(m.to).bike;
      b.kick = m.k;
      b.xdot = 0;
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
