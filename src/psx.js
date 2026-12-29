import * as THREE from 'three';

/**
 * PlayStation 1 look (after PSX_STYLE_SPEC.md, rebuilt from Soundy777's "PSX Water Shader" feature
 * list and the PS1's own rendering traits): the scene draws into a ~240-line target with no
 * filtering, then one pass upscales it in hard pixels through 15-bit colour and the PS1's 4x4
 * ordered dither. Every toon material snaps its vertices to that pixel grid and maps its texture
 * affinely (materials.js), and textures are sampled without filtering or mipmaps. All of it is
 * tuned here and switched off as a whole by `enabled` (the ` key, or PS1 in the settings).
 *
 * Kept from the game's own look, on purpose: the shadow map and the REF paintings' fog (a PS1 draw
 * distance of 45 m is far too short at 30 m/s), and the toon ramp.
 */
export const PSX = {
  enabled: true,
  // render height in px (the PS1's 240, 30% sharper, then 20% more; a desktop screen gets
  // 480 lines, since it's seen bigger); width follows the screen's aspect
  internalHeight: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 374 : 480,
  lowest: 0.64, // share of those lines at the quality slider's Low (about 240 on a phone, the real PS1's)
  vertexSnap: true, // vertex jitter
  snapScale: 1.0, // 1 = snap to the internal pixel grid; 0.5 = coarser and wobblier
  affineStrength: 1.0, // 0 = perspective-correct, 1 = full PS1 affine warping
  colorBits: 5, // 5 = PS1 15-bit colour (32 levels a channel)
  dither: true, // PS1 4x4 ordered dither
  maxTextureSize: 256, // textures bigger than this are cut down (the spec's 128 smears the wreck and road atlases)
  water: {
    tiling: [9, 9], // m per texture repeat (the spec's 4 m reads as floor tiles from the deck, 20 m up)
    scroll: [0.02, 0.01], scroll2: [-0.015, 0.02], // repeats a second
    waterIntensity: 1.0,
    causticsColor: 0xbfe8ff, causticsOpacity: 0.5, causticsIntensity: 1.0,
    waveSpeed: 1.2, waveStrength: 0.15, waveLength: 6.0, // rad/s, m, m
    pixelize: 64, // texels per repeat the UVs snap to
    bands: 6, // colour steps
    foamColor: 0xe8f4ff, foamDistance: 0.9, foamSteps: 2, // m of foam round pillars and sunk wrecks
  },
};

const FOAM_MAX = 24; // foam rings drawn at once: the pillars and wrecks nearest the bike

/** Shared by every toon material (vertex snap, affine mapping) and the water. */
export const psxUniforms = {
  uSnapRes: { value: new THREE.Vector2(213, 120) },
  uSnapOn: { value: 1 },
  uAffine: { value: 1 },
  uWaterTex: { value: null },
  uCausticTex: { value: null },
  uWTiling: { value: new THREE.Vector2(4, 4) },
  uWScroll: { value: new THREE.Vector2() },
  uWScroll2: { value: new THREE.Vector2() },
  uWInt: { value: 1 },
  uCausticCol: { value: new THREE.Color() },
  uWaveSpeed: { value: 1.2 },
  uWaveStrength: { value: 0.15 },
  uWaveLength: { value: 6 },
  uWPix: { value: 64 },
  uWBands: { value: 6 },
  uFoamCol: { value: new THREE.Color() },
  uFoamDist: { value: 0.9 },
  uFoamSteps: { value: 2 },
  uFoam: { value: Array.from({ length: FOAM_MAX }, () => new THREE.Vector3(0, 0, -1)) },
  uPsxWater: { value: 1 },
};
export { FOAM_MAX };

/** The wave height at world (x, z), time t: the same sum the water shader uses. */
export const waveHeight = (x, z, t, w = PSX.water) => {
  const k = (Math.PI * 2) / w.waveLength;
  return w.waveStrength * 0.5 * (Math.sin(x * k + t * w.waveSpeed) + Math.sin(z * k * 0.8 + t * w.waveSpeed * 1.3));
};

/** GLSL twin of waveHeight, for the water's vertices. */
export const WAVE_GLSL = /* glsl */ `
  float psxWave(vec2 p, float t) {
    float k = 6.28318 / uWaveLength;
    return uWaveStrength * 0.5 * (sin(p.x * k + t * uWaveSpeed) + sin(p.y * k * 0.8 + t * uWaveSpeed * 1.3));
  }
`;

/** Push the live PSX settings into the shared uniforms (cheap: call after any change). */
export function applyPsx() {
  const U = psxUniforms, W = PSX.water;
  U.uSnapOn.value = PSX.enabled && PSX.vertexSnap ? 1 : 0;
  U.uAffine.value = PSX.enabled ? PSX.affineStrength : 0;
  U.uPsxWater.value = PSX.enabled ? 1 : 0;
  U.uWTiling.value.set(W.tiling[0], W.tiling[1]);
  U.uWScroll.value.set(W.scroll[0], W.scroll[1]);
  U.uWScroll2.value.set(W.scroll2[0], W.scroll2[1]);
  U.uWInt.value = W.waterIntensity;
  U.uCausticCol.value.set(W.causticsColor).multiplyScalar(W.causticsIntensity * W.causticsOpacity);
  U.uWaveSpeed.value = W.waveSpeed;
  U.uWaveStrength.value = W.waveStrength;
  U.uWaveLength.value = W.waveLength;
  U.uWPix.value = W.pixelize;
  U.uWBands.value = W.bands;
  U.uFoamCol.value.set(W.foamColor);
  U.uFoamDist.value = W.foamDistance;
  U.uFoamSteps.value = W.foamSteps;
}

// ---------------- default water textures (64x64, hard-edged, nearest) ----------------
function canvasTex(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}
function hash(x, y, s) {
  const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
function tileNoise(x, y, cell, s) {
  // value noise that tiles over 64 px
  const n = 64 / cell, gx = x / cell, gy = y / cell, ix = Math.floor(gx), iy = Math.floor(gy);
  let fx = gx - ix, fy = gy - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const v = (a, b) => hash(((a % n) + n) % n, ((b % n) + n) % n, s);
  return (v(ix, iy) * (1 - fx) + v(ix + 1, iy) * fx) * (1 - fy) + (v(ix, iy + 1) * (1 - fx) + v(ix + 1, iy + 1) * fx) * fy;
}
/** Water: blotchy value noise in four shades, no gradients. Grey, so it shades the REF water colour. */
function waterTexture() {
  return canvasTex((g) => {
    const img = g.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const n = tileNoise(x, y, 16, 1) * 0.65 + tileNoise(x, y, 8, 2) * 0.35;
      const lv = [0.8, 0.92, 1.04, 1.18][Math.max(0, Math.min(3, Math.floor(n * 4.4 - 0.4)))];
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(lv / 1.22 * 255);
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
}
/** Caustics: a sparse net of thin bright cell edges (Voronoi) on black, added on top. */
function causticTexture() {
  return canvasTex((g) => {
    const pts = [];
    for (let i = 0; i < 6; i++) pts.push([hash(i, 3, 9) * 64, hash(i, 7, 9) * 64]);
    const img = g.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      let d1 = 1e9, d2 = 1e9;
      for (const [px, py] of pts) for (let ox = -64; ox <= 64; ox += 64) for (let oy = -64; oy <= 64; oy += 64) {
        const d = Math.hypot(x - px - ox, y - py - oy);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      // thin, and broken up, so it reads as light on the water rather than a grid of tiles
      const v = d2 - d1 < 1.1 && hash(Math.floor(x / 6), Math.floor(y / 6), 5) > 0.35 ? 255 : 0;
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
}
psxUniforms.uWaterTex.value = waterTexture();
psxUniforms.uCausticTex.value = causticTexture();
applyPsx();

// ---------------- textures: no filtering, no mipmaps, nothing over maxTextureSize ----------------
const done = new WeakSet();
/** Give a texture the PS1 treatment (or put it back when PSX is off). Safe to call repeatedly. */
export function psxTexture(t) {
  if (!t || !t.isTexture || t.isRenderTargetTexture || t.isDataTexture || t.isCompressedTexture) return;
  const u = t.userData;
  if (!done.has(t)) {
    done.add(t);
    u.psxOrig = { min: t.minFilter, mag: t.magFilter, mips: t.generateMipmaps, aniso: t.anisotropy, image: t.image };
  }
  const o = u.psxOrig;
  const on = PSX.enabled;
  let image = o.image;
  const w = image && (image.naturalWidth || image.width), h = image && (image.naturalHeight || image.height);
  if (on && w && h && Math.max(w, h) > PSX.maxTextureSize) {
    if (!u.psxSmall) {
      const k = PSX.maxTextureSize / Math.max(w, h);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(image, 0, 0, c.width, c.height);
      u.psxSmall = c;
    }
    image = u.psxSmall;
  }
  const min = on ? THREE.NearestFilter : o.min, mag = on ? THREE.NearestFilter : o.mag, mips = on ? false : o.mips;
  if (t.image === image && t.minFilter === min && t.magFilter === mag && t.generateMipmaps === mips) return;
  t.image = image;
  t.minFilter = min;
  t.magFilter = mag;
  t.generateMipmaps = mips;
  t.anisotropy = on ? 1 : o.aniso;
  t.needsUpdate = true;
}
const MAP_KEYS = ['map', 'alphaMap', 'emissiveMap', 'lightMap', 'aoMap', 'bumpMap', 'normalMap', 'specularMap'];
/** Every texture a material uses. */
export function psxMaterialTextures(m) {
  for (const k of MAP_KEYS) if (m[k]) psxTexture(m[k]);
}

// ---------------- the low-res target and the dither pass ----------------
const POST_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform vec2 uInternalRes;
  uniform float uBits;
  uniform float uDither;
  varying vec2 vUv;
  // the PS1 GPU's own dither table, added in 0..255 before the colour is truncated
  const float D[16] = float[16](-4., 0., -3., 1., 2., -2., 3., -1., -3., 1., -4., 0., 3., -1., 2., -2.);
  void main() {
    vec2 px = floor(vUv * uInternalRes);
    vec3 c = texture2D(tScene, (px + 0.5) / uInternalRes).rgb;
    // the target holds linear colour: encode sRGB here, then quantize (the output is not converted again)
    c = clamp(c, 0.0, 1.0);
    c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    int i = int(mod(px.x, 4.)) + int(mod(px.y, 4.)) * 4;
    c = c * 255. + D[i] * uDither;
    float levels = exp2(uBits);
    c = floor(clamp(c, 0., 255.) / 256. * levels) / (levels - 1.);
    gl_FragColor = vec4(c, 1.);
  }
`;

export class PsxPass {
  constructor(renderer) {
    this.renderer = renderer;
    // half float, so linear colour keeps its dark steps until the dither pass quantizes it
    this.rt = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      generateMipmaps: false, depthBuffer: true,
    });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.rt.texture },
        uInternalRes: { value: new THREE.Vector2(4, 4) },
        uBits: { value: PSX.colorBits },
        uDither: { value: 1 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: POST_FRAG,
      depthTest: false, depthWrite: false,
    });
    // one triangle over the whole screen
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(g, this.mat);
    this.quad.frustumCulled = false;
    this.qscene = new THREE.Scene();
    this.qscene.add(this.quad);
    this.qcam = new THREE.OrthographicCamera();
    this.size = new THREE.Vector2(4, 4);
  }

  /** Size the target to `lines` at the canvas's aspect. */
  resize(w, h, lines = PSX.internalHeight) {
    const H = Math.round(lines), W = Math.max(1, Math.round(H * w / Math.max(h, 1)));
    this.size.set(W, H);
    this.rt.setSize(W, H);
    this.mat.uniforms.uInternalRes.value.set(W, H);
    psxUniforms.uSnapRes.value.set(W, H).multiplyScalar(0.5 * PSX.snapScale);
  }

  /** The size the scene is drawn at: the target's with PSX on, the canvas's without. */
  bufferSize(v) {
    return PSX.enabled ? v.copy(this.size) : this.renderer.getDrawingBufferSize(v);
  }

  /**
   * Meshes drawn a second time over the finished picture at full resolution, when `overlayOn`: the
   * handlebar phone's screen, which is unreadable at 374 lines. Stand-ins share the meshes' geometry
   * and material and copy their place each frame.
   */
  setOverlay(meshes) {
    this.over = new THREE.Scene();
    this.overSrc = meshes;
    this.overMesh = meshes.map((m) => {
      const o = new THREE.Mesh(m.geometry, m.material);
      o.matrixAutoUpdate = false;
      o.frustumCulled = false;
      this.over.add(o);
      return o;
    });
    this.overlayOn = false;
  }

  render(scene, cam) {
    const r = this.renderer;
    if (!PSX.enabled) { r.render(scene, cam); return; }
    this.mat.uniforms.uBits.value = PSX.colorBits;
    this.mat.uniforms.uDither.value = PSX.dither ? 1 : 0;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt);
    r.render(scene, cam);
    r.setRenderTarget(prev);
    r.render(this.qscene, this.qcam);
    if (this.over && this.overlayOn) this.renderOverlay(cam);
  }

  renderOverlay(cam) {
    const r = this.renderer;
    // the stand-ins sit at the scene root, so their own matrix is the phone's world one
    this.overSrc.forEach((m, i) => { this.overMesh[i].matrix.copy(m.matrixWorld); this.overMesh[i].visible = m.visible; });
    const ac = r.autoClear;
    r.autoClear = false;
    r.clearDepth(); // nothing sits between the eye and the phone in the handlebar view
    r.render(this.over, cam);
    r.autoClear = ac;
  }
}
