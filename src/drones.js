import * as THREE from 'three';
import { frameAt, SEC, sectionAt } from './track.js';
import { mulberry32 } from './rng.js';

const FPS = 24;
const SCALE = 0.72;

function blobTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.strokeStyle = '#ff5a36';
  g.lineWidth = 9;
  g.setLineDash([16, 10]);
  g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
  g.setLineDash([]);
  g.lineWidth = 6;
  g.beginPath(); g.moveTo(64, 30); g.lineTo(64, 98); g.moveTo(30, 64); g.lineTo(98, 64); g.stroke();
  return new THREE.CanvasTexture(c);
}

/** 0-MEGA drones: the rival delivery drone, thieves and kamikaze crashers. */
export class Drones {
  constructor(scene, gltf) {
    this.scene = scene;
    this.src = gltf.scene;
    const clip = gltf.animations[0];
    this.spinClip = new THREE.AnimationClip('spin', -1, clip.tracks.filter((t) => t.name.startsWith('prop_')));
    const claw = new THREE.AnimationClip('claw', -1, clip.tracks.filter((t) => /^(Ropeup|rail)/.test(t.name)));
    this.clawClip = THREE.AnimationUtils.subclip(claw, 'claw', 22, 45, FPS);
    this.blobMat = new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, fog: false });
    this.ringMat = new THREE.MeshBasicMaterial({ map: ringTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.blobGeo = new THREE.PlaneGeometry(2.6, 2.6);
    this.list = [];
    this.debris = [];
    this.F = {};
  }

  makeDrone(withPackage) {
    const g = new THREE.Group();
    const m = this.src.clone(true);
    m.scale.setScalar(SCALE);
    g.add(m);
    const mixer = new THREE.AnimationMixer(m);
    const spin = mixer.clipAction(this.spinClip);
    spin.timeScale = 2.2;
    spin.play();
    const claw = mixer.clipAction(this.clawClip);
    claw.setLoop(THREE.LoopOnce);
    claw.clampWhenFinished = true;
    const pkg = m.getObjectByName('drone_package');
    if (pkg) pkg.visible = withPackage;
    const blob = new THREE.Mesh(this.blobGeo, this.blobMat);
    blob.rotation.x = -Math.PI / 2;
    blob.renderOrder = 2;
    this.scene.add(g, blob);
    return { g, m, mixer, claw, pkg, blob };
  }

  setLevel(L, seed) {
    this.clear();
    this.L = L;
    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.nextSpawn = 8;
    this.rival = { ...this.makeDrone(true), kind: 'rival', s: 0, x: 0, alt: 11 };
    this.list.push(this.rival);
    this.chase = null;
    this.stolen = false;
  }

  clear() {
    for (const d of this.list) { this.scene.remove(d.g, d.blob); if (d.ring) this.scene.remove(d.ring); }
    for (const d of this.debris) this.scene.remove(d.obj);
    this.list = [];
    this.debris = [];
  }

  get debrisHazards() { return this.debris; }

  update(dt, t, P, events) {
    const L = this.L;
    if (!L) return;
    // ---- rival drone: constant pace along the route ----
    const r = this.rival;
    r.s = Math.min(L.exitS, L.rivalSpeed * Math.max(0, t - 1.5));
    r.x = Math.sin(t * 0.4) * 3;

    // ---- spawn saboteurs ----
    const sec = sectionAt(L, P.s);
    const sheltered = sec && (sec.type === SEC.TUNNEL || sec.type === SEC.NARROW);
    const upcoming = sectionAt(L, P.s + 90);
    this.nextSpawn -= dt;
    const active = this.list.filter((d) => d.kind !== 'rival' && d.state !== 'gone').length;
    if (this.nextSpawn <= 0 && !this.stolen && P.s > 200 && P.s < L.rampDownS - 160 && !sheltered && active < 2 && P.v > 8) {
      this.nextSpawn = L.D.droneEvery * this.rng.range(0.7, 1.3);
      const haveThief = this.list.some((d) => d.kind === 'thief' && d.state !== 'gone');
      if (!haveThief && P.hasPackage && this.rng.chance(L.D.thiefShare)) this.spawnThief(P, events);
      else if (!(upcoming && upcoming.type !== SEC.ROAD)) this.spawnCrasher(P, events);
    }

    for (const d of this.list) {
      if (d.kind === 'thief') this.updateThief(d, dt, P, events, sheltered);
      else if (d.kind === 'crasher') this.updateCrasher(d, dt, P, events);
      this.place(d, dt, P);
    }
    // forget drones that are done
    this.list = this.list.filter((d) => {
      if (d.state === 'gone') { this.scene.remove(d.g, d.blob); if (d.ring) this.scene.remove(d.ring); return false; }
      return true;
    });
    this.debris = this.debris.filter((h) => {
      if (h.s < P.s - 80) { this.scene.remove(h.obj); return false; }
      return true;
    });
  }

  place(d, dt, P) {
    const F = frameAt(this.L, d.s, this.F);
    const target = F.pos.clone().addScaledVector(F.right, d.x);
    d.g.position.copy(target);
    d.g.position.y += d.alt;
    d.g.rotation.set(d.pitch || 0, F.heading + (d.yaw || 0), d.roll || 0);
    d.blob.position.copy(target).y += 0.05;
    const near = Math.abs(d.s - P.s) < 160;
    d.g.visible = near;
    d.blob.visible = near && d.alt < 16;
    d.blob.material.opacity = 1;
    d.blob.scale.setScalar(0.6 + d.alt * 0.05);
    d.mixer.update(dt);
  }

  spawnThief(P, events) {
    const d = { ...this.makeDrone(false), kind: 'thief', state: 'approach', s: P.s - 45, x: P.x + this.rng.range(-6, 6), alt: 14, grab: 0, t: 0 };
    this.list.push(d);
    events.push({ type: 'thief' });
  }

  spawnCrasher(P, events) {
    const lead = P.v * 2.4 + 22;
    const d = { ...this.makeDrone(true), kind: 'crasher', state: 'dive', s: P.s + lead + 60, x: P.x, alt: 22, t: 0, dur: 2.6 };
    d.impactS = P.s + lead + P.v * 0.2;
    d.impactX = THREE.MathUtils.clamp(P.x + this.rng.range(-1, 1), -frameAt(this.L, d.impactS, this.F).half + 1, this.F.half - 1);
    d.s0 = d.s; d.x0 = d.x;
    d.ring = new THREE.Mesh(this.blobGeo, this.ringMat);
    d.ring.rotation.x = -Math.PI / 2;
    d.ring.renderOrder = 3;
    const F = frameAt(this.L, d.impactS, this.F);
    d.ring.position.copy(F.pos).addScaledVector(F.right, d.impactX).y += 0.08;
    d.ring.scale.setScalar(1.6);
    this.scene.add(d.ring);
    this.list.push(d);
    events.push({ type: 'crasher' });
  }

  updateThief(d, dt, P, events, sheltered) {
    d.t += dt;
    if (d.state === 'approach') {
      const dz = P.s + 0.4 - d.s;
      d.s += (P.v + THREE.MathUtils.clamp(dz * 1.6, -6, 22)) * dt;
      d.x += THREE.MathUtils.clamp(P.x - d.x, -1, 1) * 7 * dt;
      d.alt += (4.2 - d.alt) * Math.min(1, dt * 1.2);
      d.pitch = 0.18;
      if (Math.abs(dz) < 3 && d.alt < 6) { d.state = 'hover'; d.t = 0; d.claw.reset().play(); events.push({ type: 'thief-hover' }); }
      if (sheltered || d.t > 14) this.leave(d);
    } else if (d.state === 'hover') {
      // hold position over the courier; lateral speed is limited so a hard swerve shakes it off
      d.s += (P.v + THREE.MathUtils.clamp((P.s + 0.3 - d.s) * 3, -5, 5)) * dt;
      d.x += THREE.MathUtils.clamp(P.x - d.x, -1, 1) * 5.2 * dt;
      d.alt += (3.6 - d.alt) * Math.min(1, dt * 2);
      d.pitch = 0;
      const dist = Math.hypot(P.s - d.s, P.x - d.x);
      d.grab = THREE.MathUtils.clamp(d.grab + (dist < 1.7 && P.yAir < 0.5 ? dt : -dt * 1.5), 0, 2);
      d.grabK = d.grab / 1.15;
      if (d.grab >= 1.15 && P.hasPackage) {
        P.detachPackage();
        if (d.pkg) d.pkg.visible = true;
        d.state = 'escape';
        d.t = 0;
        this.stolen = true;
        this.chase = { d, timer: 13 };
        events.push({ type: 'stolen' });
      } else if (d.t > 6.5 || sheltered) {
        this.leave(d);
        events.push({ type: 'shook' });
      }
    } else if (d.state === 'escape') {
      // pull ahead, then flee low over the road so the courier can chase it down
      // phase 1: dart 28 m ahead; phase 2: flee at a steady speed a flat-out courier can beat
      if (!d.fleeing && d.s > P.s + 28) d.fleeing = true;
      const spd = d.fleeing ? Math.max(this.L.D.vmax * 0.84, 20) : P.v + 10;
      d.s += spd * dt;
      d.x = Math.sin(d.t * 0.9) * Math.max(0, frameAt(this.L, d.s, this.F).half - 2.2);
      d.alt += (2.9 - d.alt) * Math.min(1, dt * 1.5);
      d.pitch = 0.22;
      this.chase.timer -= dt;
      const ds = P.s - d.s, dx = P.x - d.x;
      // it has to get away first, or the grab would be undone on the spot
      if (d.s - P.s > 8 || d.t > 2.5) d.pulled = true;
      if (d.pulled && Math.abs(ds) < 2.8 && Math.abs(dx) < 1.8 && P.crashT <= 0) {
        P.attachPackage();
        if (d.pkg) d.pkg.visible = false;
        this.stolen = false;
        this.chase = null;
        this.leave(d);
        events.push({ type: 'recovered' });
      } else if (this.chase.timer <= 0) {
        events.push({ type: 'lost' });
        this.chase.timer = 0;
      }
    } else if (d.state === 'leave') {
      d.s += (P.v + 6) * dt;
      d.alt += 9 * dt;
      d.pitch = -0.1;
      if (d.alt > 40) d.state = 'gone';
    }
  }

  leave(d) {
    d.state = 'leave';
    d.claw.stop();
  }

  updateCrasher(d, dt, P, events) {
    if (d.state !== 'dive') return;
    d.t += dt;
    const k = Math.min(1, d.t / d.dur);
    d.s = d.s0 + (d.impactS - d.s0) * k;
    d.x = d.x0 + (d.impactX - d.x0) * k;
    d.alt = 22 * (1 - k * k);
    d.pitch = -0.6 * k;
    d.roll = Math.sin(d.t * 9) * 0.25 * k;
    if (d.ring) d.ring.material.opacity = 0.5 + 0.5 * Math.sin(d.t * 14);
    if (k >= 1) {
      d.state = 'gone';
      // leave the wreck on the road as a hazard
      const obj = new THREE.Group();
      const wreck = this.src.clone(true);
      wreck.scale.setScalar(SCALE);
      wreck.rotation.set(0.45, this.rng.range(0, 6.28), -0.3);
      wreck.position.y = 0.35;
      const pkg = wreck.getObjectByName('drone_package');
      if (pkg) { pkg.position.y += 1.4; pkg.rotation.z = 0.6; }
      obj.add(wreck);
      const F = frameAt(this.L, d.impactS, this.F);
      obj.position.copy(F.pos).addScaledVector(F.right, d.impactX);
      obj.rotation.y = F.heading;
      obj.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      this.scene.add(obj);
      const h = { type: 'debris', s: d.impactS, x: d.impactX, hl: 1.5, hw: 1.5, obj };
      this.debris.push(h);
      events.push({ type: 'impact', s: d.impactS, x: d.impactX, pos: obj.position.clone() });
      if (Math.abs(P.s - d.impactS) < 2.4 && Math.abs(P.x - d.impactX) < 2.2 && P.yAir < 1.5) events.push({ type: 'hit-by-drone' });
    }
  }
}
