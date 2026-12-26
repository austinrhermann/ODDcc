import * as THREE from 'three';
import { glowSprite, toonUniforms } from './materials.js';

// Burning wrecks: a pixel-art flame sprite sheet (grown with the old "doom fire" cellular trick),
// a warm pool of light painted on the road and a halo that shows through the fog.
const FW = 12, FH = 20, FRAMES = 8; // one frame, in pixels
const PALETTE = [null, '#3a0d08', '#6e1a0c', '#a3290f', '#d24a14', '#ee7a1f', '#f8a531', '#ffd056', '#fff1a8'];
const ALPHA = [0, 0.5, 0.8, 1, 1, 1, 1, 1, 1];
const VARIANTS = 3; // flames animate out of step with each other
let sheet = null, poolTex = null, softTex = null;

/** Smooth gaussian falloff, 256 px with noise dithering so it doesn't band when blown up. */
function softGlowTexture() {
  if (softTex) return softTex;
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d'), img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const r = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
    const a = Math.exp(-(r * r) / (2 * 0.33 * 0.33)) * (1 - THREE.MathUtils.smoothstep(r, 0.75, 1));
    const i = (y * S + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255 + Math.random() - 0.5)));
  }
  g.putImageData(img, 0, 0);
  softTex = new THREE.CanvasTexture(c);
  softTex.colorSpace = THREE.SRGBColorSpace;
  return softTex;
}

/** A glow sprite drawn part of the way toward the camera (same place and size on screen), so
 * geometry the fog has already swallowed can't slice the glow into boxes. pull is the fraction of
 * the distance it keeps (never nearer than 9 m). */
function haloMaterial(o) {
  const m = new THREE.SpriteMaterial({
    map: o.map, color: o.color, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  if (o.pull) {
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('mvPosition.xy += rotatedPosition;',
        `mvPosition.xy += rotatedPosition;\n  mvPosition.xyz *= min(1.0, max(${o.pull.toFixed(2)}, 9.0 / length(mvPosition.xyz)));`);
    };
    // the hooks only differ by the pull baked into them, so key the shader on it
    m.customProgramCacheKey = () => `halo-pull-${o.pull}`;
  }
  m.userData = o;
  return m;
}

// the fire's glow: a wide, faint haze with a small hot core (additive) inside it.
// size in metres, op = opacity in daylight and the extra added in dark or fog, y above the roof
const HILL_HIDE = 0.6; // m over the road's height a sight line must clear (the deck and its kerb)
const GLOW = [
  { color: '#ff6a1c', size: 17, op: [0.1, 0.32], y: 0.4, pull: 0.4 },
  { color: '#ffb04a', size: 4.6, op: [0.21, 0.27], y: 0.2, pull: 0.5, add: true },
];

function flameSheet() {
  if (sheet) return sheet;
  const top = PALETTE.length - 1;
  const f = new Uint8Array(FW * FH);
  // feed the bottom row, hottest in the middle
  const feed = () => { for (let x = 0; x < FW; x++) f[(FH - 1) * FW + x] = x >= 2 && x < FW - 2 ? top : x >= 1 && x < FW - 1 ? top - 3 : 0; };
  const step = () => {
    feed();
    for (let y = 0; y < FH - 1; y++) {
      for (let x = 0; x < FW; x++) {
        const src = f[(y + 1) * FW + x];
        const r = (Math.random() * 4) | 0;
        const dx = Math.min(FW - 1, Math.max(0, x + (r === 3 ? 1 : r === 0 ? -1 : 0)));
        f[y * FW + dx] = Math.max(0, src - (r & 1) - (Math.random() < 0.12 ? 1 : 0));
      }
    }
  };
  for (let i = 0; i < 40; i++) step();
  const c = document.createElement('canvas');
  c.width = FW * FRAMES;
  c.height = FH;
  const g = c.getContext('2d');
  for (let fr = 0; fr < FRAMES; fr++) {
    step(); step();
    for (let y = 0; y < FH; y++) {
      for (let x = 0; x < FW; x++) {
        const v = f[y * FW + x];
        if (!v) continue;
        g.globalAlpha = ALPHA[v];
        g.fillStyle = PALETTE[v];
        g.fillRect(fr * FW + x, y, 1, 1);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  sheet = t;
  return t;
}

function poolTexture() {
  if (poolTex) return poolTex;
  const S = 64;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  poolTex = new THREE.CanvasTexture(c);
  return poolTex;
}

export class Fires {
  constructor() {
    const base = flameSheet();
    this.flames = [...Array(VARIANTS)].map((_, i) => {
      const map = base.clone();
      map.repeat.set(1 / FRAMES, 1);
      map.userData.phase = i * 2.7;
      return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false });
    });
    // normal (not additive) blending, so the glow still reads as orange against white fog
    this.pool = new THREE.MeshBasicMaterial({
      map: poolTexture(), color: '#ff6a1c', transparent: true, opacity: 0.4, depthWrite: false,
      toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    this.poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    // the halo ignores fog: it's what you see of a fire through the murk before the fire itself
    this.halos = GLOW.map((o) => haloMaterial({ ...o, map: softGlowTexture() }));
    this.live = new Set();
    this.heights = new Map();
  }

  /** Does this wreck burn? About 40% do, picked by position so it's the same every ride. */
  burns(hz) {
    if (hz.type !== 'car') return false;
    let h = (Math.round(hz.s * 10) * 73856093) ^ (Math.round(hz.x * 100) * 19349663);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h ^= h >>> 16;
    return (h >>> 0) % 100 < 40;
  }

  /**
   * Set a wreck alight. obj is the hazard group standing on the road; car is the model inside it,
   * turned by hz.rot (its long axis is its local z). Everything is added to obj, not the model,
   * so the model's own import scale doesn't touch the sprite sizes.
   */
  ignite(obj, car, model, hz, groundY = 0) {
    let top = this.heights.get(model);
    if (top === undefined) { top = new THREE.Box3().setFromObject(car).max.y; this.heights.set(model, top); }
    const long = hz.hl || 2.3;
    const parts = [];
    // a big flame on the cabin and a smaller one on the bonnet, out of step with each other
    for (const [z, size, y] of [[-0.15, 1.5, top - 0.15], [long * 0.55, 1.05, top * 0.62]]) {
      const s = new THREE.Sprite(this.flames[(parts.length + Math.floor(hz.s)) % VARIANTS]);
      s.center.set(0.5, 0.06);
      s.position.set(Math.sin(hz.rot || 0) * z, y, Math.cos(hz.rot || 0) * z);
      s.userData.size = size;
      s.renderOrder = 5;
      parts.push(s);
      obj.add(s);
    }
    const pool = new THREE.Mesh(this.poolGeo, this.pool);
    pool.position.y = groundY + 0.08;
    pool.scale.setScalar(long * 4.2);
    pool.renderOrder = 2;
    obj.add(pool);
    const halos = this.halos.map((m, i) => {
      const halo = glowSprite(m, m.userData.size);
      halo.renderOrder = 6 + i; // over the flames, so in thick fog they glow orange rather than fading to white
      halo.position.y = top + m.userData.y;
      obj.add(halo);
      return halo;
    });
    this.live.add({ parts, pool, halos, poolSize: long * 4.2, seed: (hz.s * 7.13) % 6.28, obj, s: hz.s, top, vis: 1 });
  }

  /**
   * Is the fire hidden from the camera behind a hill's crest? The halos are drawn pulled toward the
   * camera (haloMaterial), so the road no longer hides them: check the sight line against the route's
   * height instead. camS/camY: the camera's place along the route and height.
   */
  hidden(f, L, camS, camY) {
    if (!L || f.s < camS + 8) return false;
    const fy = f.obj.position.y + f.top;
    for (let s = camS + 4; s < f.s - 4; s += 3) {
      const k = (s - camS) / (f.s - camS);
      if (camY + (fy - camY) * k < L.py[Math.floor(s)] + HILL_HIDE) return true;
    }
    return false;
  }

  /** Animate the flames and flicker their light; dim 0..1 says how dark or foggy it is (glow reads stronger). */
  update(t, dim, L, camS, camY) {
    const dt = Math.min(0.1, t - (this.lastT ?? t));
    this.lastT = t;
    for (const m of this.flames) m.map.offset.x = (Math.floor(t * 11 + m.map.userData.phase) % FRAMES) / FRAMES;
    for (const m of this.halos) m.opacity = m.userData.op[0] + m.userData.op[1] * dim;
    this.pool.opacity = 0.15 + 0.4 * dim;
    for (const f of this.live) {
      // a wreck whose chunk was streamed out is gone from the scene
      let root = f.obj;
      while (root.parent) root = root.parent;
      if (!root.isScene) { this.live.delete(f); continue; }
      const k = 1 + Math.sin(t * 9 + f.seed) * 0.06 + Math.sin(t * 23 + f.seed * 2) * 0.04;
      for (const s of f.parts) s.scale.set(s.userData.size * k, s.userData.size * (FH / FW) * k, 1);
      f.pool.scale.setScalar(f.poolSize * (0.94 + 0.06 * k));
      // behind a crest the glow fades out, and back in as the fire comes into view
      f.vis += ((this.hidden(f, L, camS, camY) ? 0 : 1) - f.vis) * Math.min(1, dt * 6);
      for (const h of f.halos) { h.visible = f.vis > 0.02; h.scale.setScalar(h.material.userData.size * k * f.vis); }
    }
  }
}

/**
 * Boost flame: the burning wrecks' pixel flame, laid on its side and blown back out of the
 * exhaust, with a hot core glow and a warm light (a toon-shader term, see materials.js) on the
 * back of the bike, the rider and the road.
 */
const FLAME_LONG = 1; // the boost flame's length over its first tuning (doubled, then halved back)
const STREAM_W = 0.22; // m across each stream of fire fixed to the bike's tailpipe holes

export class BoostFlame {
  /** light: whether it lights the world (one flame can: the bike's); size scales the sprites. */
  constructor(scene, { light = true, size = 1 } = {}) {
    this.light = light;
    this.size = size;
    const base = flameSheet();
    // a long jet and a shorter one inside it, animating out of step
    this.jets = [0, 1].map((i) => {
      const map = base.clone();
      map.repeat.set(1 / FRAMES, 1);
      map.userData.phase = i * 3.3;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
      s.center.set(0.5, 0.05); // the base of the flame sits on the pipe tip
      s.renderOrder = 5;
      s.visible = false;
      scene.add(s);
      return s;
    });
    this.core = glowSprite(haloMaterial({ color: '#ffb04a', map: softGlowTexture(), add: true }), 1);
    this.core.renderOrder = 6;
    this.core.visible = false;
    scene.add(this.core);
    this.lightCol = new THREE.Color('#ff7424');
    this.lightPos = new THREE.Vector3();
    this.k = 0;
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
    this.up = new THREE.Vector3();
  }

  /**
   * Fix the flame to a bike instead: a stream of fire out of each tailpipe hole (`holes`, in the
   * space of `parent`, the bike's lean group), all along `dir` in that space, so they turn, lean and
   * pitch with the bike and never swing round with the camera. Each stream is two crossed planes of
   * the pixel flame, its base on the hole.
   */
  mount(parent, holes, dir) {
    for (const s of this.jets) s.parent?.remove(s);
    const base = flameSheet();
    const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); // base at the origin, up = along the jet
    const along = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    this.streams = holes.map((h, i) => {
      const map = base.clone();
      map.repeat.set(1 / FRAMES, 1);
      map.userData.phase = i * 3.3;
      const mat = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
      const g = new THREE.Group();
      g.position.copy(h);
      g.quaternion.copy(along);
      for (const turn of [0, Math.PI / 2]) {
        const m = new THREE.Mesh(geo, mat);
        m.rotation.y = turn;
        m.renderOrder = 5;
        m.castShadow = false;
        g.add(m);
      }
      g.visible = false;
      parent.add(g);
      return g;
    });
    this.jets = [];
  }

  /** Take it out of the scene (a RACE rider who left, or the race's end). */
  dispose() {
    for (const s of this.jets) s.parent?.remove(s);
    this.core.parent?.remove(this.core);
    for (const g of this.streams || []) {
      g.parent?.remove(g);
      g.children[0].material.map.dispose();
      g.children[0].material.dispose();
    }
    this.streams = null;
  }

  /** tip and dir (unit, out of the pipe) in world space; v is the bike's speed; dim 0..1 is dark/fog. */
  update(dt, t, on, tip, dir, v, cam, dim) {
    this.k = on ? Math.min(1, this.k + dt / 0.07) : Math.max(0, this.k - dt / 0.12);
    const k = this.k;
    const show = k > 0.01;
    for (const s of this.jets) s.visible = show;
    if (this.streams) for (const g of this.streams) g.visible = show;
    this.core.visible = show;
    const flick = 1 + Math.sin(t * 31) * 0.08 + Math.sin(t * 57 + 1.3) * 0.06;
    cam.updateMatrixWorld();
    if (this.light) {
      const lit = show ? (0.9 + 0.8 * dim) * k * flick : 0;
      toonUniforms.uBoostCol.value.copy(this.lightCol).multiplyScalar(lit);
      toonUniforms.uBoostPos.value.copy(this.lightPos.copy(tip).addScaledVector(dir, 0.4)).applyMatrix4(cam.matrixWorldInverse);
      toonUniforms.uBoostR.value = 4.5 + 1.5 * dim;
    }
    if (!show) return;
    if (this.streams) {
      const len = (0.85 + Math.min(1, v / 45) * 0.6) * FLAME_LONG * k * this.size;
      this.streams.forEach((g, i) => {
        const map = g.children[0].material.map;
        map.offset.x = (Math.floor(t * 18 + map.userData.phase) % FRAMES) / FRAMES;
        const f = 1 + Math.sin(t * 31 + i * 2.1) * 0.08 + Math.sin(t * 57 + 1.3 + i) * 0.06;
        g.scale.set(STREAM_W * (0.6 + 0.4 * k) * this.size, len * f * (i ? 0.85 : 1), STREAM_W * (0.6 + 0.4 * k) * this.size);
      });
    }
    // point the flames along the pipe as it reads on screen, shortened when it points at the camera
    const a = this.a.copy(tip).project(cam);
    const b = this.b.copy(tip).add(dir).project(cam);
    this.up.setFromMatrixColumn(cam.matrixWorld, 1);
    const c = this.up.add(tip).project(cam);
    const asp = cam.aspect || 1;
    const dx = (b.x - a.x) * asp, dy = b.y - a.y;
    const unit = Math.hypot((c.x - a.x) * asp, c.y - a.y) || 1;
    const fore = THREE.MathUtils.clamp(Math.hypot(dx, dy) / unit, 0.3, 1);
    const rot = Math.atan2(dy, dx) - Math.PI / 2;
    const len = (0.85 + Math.min(1, v / 45) * 0.6) * FLAME_LONG * k * flick * this.size;
    this.jets.forEach((s, i) => {
      const m = s.material;
      m.rotation = rot;
      m.map.offset.x = (Math.floor(t * 18 + m.map.userData.phase) % FRAMES) / FRAMES;
      const w = (i ? 0.26 : 0.36) * (0.6 + 0.4 * k) * this.size;
      s.scale.set(w, len * (i ? 0.65 : 1) * fore, 1);
      s.position.copy(tip).addScaledVector(dir, -0.03);
    });
    this.core.position.copy(tip).addScaledVector(dir, 0.25);
    this.core.scale.setScalar(1.3 * k * flick * this.size);
    this.core.material.opacity = 0.35 + 0.35 * dim;
  }
}
