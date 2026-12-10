import * as THREE from 'three';
import { glowTexture, glowSprite } from './materials.js';

// Burning wrecks: a pixel-art flame sprite sheet (grown with the old "doom fire" cellular trick),
// a warm pool of light painted on the road and a halo that shows through the fog.
const FW = 12, FH = 20, FRAMES = 8; // one frame, in pixels
const PALETTE = [null, '#3a0d08', '#6e1a0c', '#a3290f', '#d24a14', '#ee7a1f', '#f8a531', '#ffd056', '#fff1a8'];
const ALPHA = [0, 0.5, 0.8, 1, 1, 1, 1, 1, 1];
const VARIANTS = 3; // flames animate out of step with each other
const HALO = 9; // metres across

// Glow looks to choose between (?glow=soft|bloom|pixel; default is the original):
//  now   - original 64 px halo, flat billboard that slices into the road and car
//  soft  - smooth, dithered gaussian haze, drawn nearer the camera so fogged-out buildings,
//          overpasses and road crests behind that point can't cut boxy holes in it
//  bloom - small hot additive core plus a wide faint haze
//  pixel - dithered pixel-art rings in the flame palette, to match the pixel flames
const GLOW = new URLSearchParams(location.search).get('glow') || 'now';

let sheet = null, poolTex = null, softTex = null, pixelTex = null;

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

/** Pixel-art glow: three rings of the flame palette, ordered-dithered into each other. */
function pixelGlowTexture() {
  if (pixelTex) return pixelTex;
  const S = 64, c = document.createElement('canvas'); // ~0.15 m a pixel, near the flames' own
  c.width = c.height = S;
  const g = c.getContext('2d');
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const rings = [['#ffd056', 0.85], ['#ee7a1f', 0.6], ['#a3290f', 0.35]]; // inner to outer
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const r = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
    const v = Math.max(0, 1 - r) * 3; // 3 = centre, 0 = edge
    const th = (BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
    const band = Math.min(3, Math.floor(v + th)); // 0 = nothing, 3 = inner ring
    if (!band) continue;
    const [col, al] = rings[3 - band];
    g.globalAlpha = al;
    g.fillStyle = col;
    g.fillRect(x, y, 1, 1);
  }
  pixelTex = new THREE.CanvasTexture(c);
  pixelTex.magFilter = pixelTex.minFilter = THREE.NearestFilter;
  pixelTex.generateMipmaps = false;
  pixelTex.colorSpace = THREE.SRGBColorSpace;
  return pixelTex;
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
  }
  m.userData = o;
  return m;
}

const GLOW_STYLES = {
  now: () => [{ map: glowTexture(), color: '#ff7a26', size: HALO, op: [0.22, 0.5], y: 1.1 }],
  soft: () => [{ map: softGlowTexture(), color: '#ff7a26', size: 13, op: [0.2, 0.45], y: 0.6, pull: 0.4 }],
  bloom: () => [
    { map: softGlowTexture(), color: '#ff6a1c', size: 17, op: [0.1, 0.32], y: 0.4, pull: 0.4 },
    { map: softGlowTexture(), color: '#ffb04a', size: 4.6, op: [0.35, 0.45], y: 0.2, pull: 0.5, add: true },
  ],
  pixel: () => [{ map: pixelGlowTexture(), color: '#ffffff', size: 10, op: [0.2, 0.35], y: 0.5, pull: 0.4 }],
};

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
    this.halos = (GLOW_STYLES[GLOW] || GLOW_STYLES.now)().map(haloMaterial);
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
    this.live.add({ parts, pool, halos, poolSize: long * 4.2, seed: (hz.s * 7.13) % 6.28, obj });
  }

  /** Animate the flames and flicker their light; dim 0..1 says how dark or foggy it is (glow reads stronger). */
  update(t, dim) {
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
      for (const h of f.halos) h.scale.setScalar(h.material.userData.size * k);
    }
  }
}
