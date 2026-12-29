// Day and night: the sun or moon, sky light and fog in the REF paintings' colours, the
// shadows that follow the courier (sunshadow.js), tunnel darkening, and the saved settings.
import * as THREE from 'three';
import { toonUniforms } from './materials.js';
import { RoadSun } from './sunshadow.js';

// Day and night. Each has its slider defaults (az, el, int, warm, shadow, fog; the owner's own settings) and its colours at
// three stops of the Cool / warm slider: cool, grey (a cloudy day), warm. The sky, the fog, the storm
// clouds, the light, the shadows and the sun or moon itself all take their colour from it. Pulled from
// the REF paintings: day's grey is worldREF's overcast, its warm end FinalGameLook's sunset (pushed
// warmer), night's cool end the loading screen.
export const PRESETS = {
  day: {
    az: 2, el: 28, int: 2, warm: 0.82, shadow: 0.89, fog: 0.23,
    light: [[0.84, 0.92, 1.04], [0.93, 0.93, 0.93], [1.0, 0.7, 0.38]],
    shade: [[0.24, 0.29, 0.4], [0.34, 0.34, 0.37], [0.27, 0.18, 0.26]],
    sky: ['#93aecb', '#c9c9cc', '#ec9a40'], fogColor: ['#647a92', '#a0a0a2', '#92623a'],
    orb: ['#f4f9ff', '#f6f5f1', '#fff0b4'], dark: [0.2, 0.15, 0.28],
  },
  night: {
    az: 20, el: 16, int: 1.45, warm: 0.08, shadow: 0.89, fog: 0.22,
    light: [[0.45, 0.6, 0.8], [0.58, 0.6, 0.62], [0.82, 0.58, 0.36]],
    shade: [[0.06, 0.08, 0.13], [0.08, 0.08, 0.09], [0.11, 0.07, 0.06]],
    sky: ['#1d3049', '#2f3034', '#432c1a'], fogColor: ['#16263a', '#242528', '#302014'],
    orb: ['#dbe8ff', '#e4e4e0', '#ffd49a'], dark: [1, 1, 1],
  },
};
const LOOK = ['az', 'el', 'int', 'warm', 'shadow', 'fog']; // the sliders day and night each remember
const CLOUD_CAST = 0.4; // share of the sky's own colour the storm clouds and their fog keep (0 = plain grey)
const CLOUDY = [0.5, 0.85]; // fog slider: from clear to fully clouded over (soft shadows, no sun or moon to see)
// the sun and moon in the sky: distance m (inside the camera's far plane), radius in degrees (bigger
// than life, like a painted one), and how much of the light's height they're drawn at, so they hang
// low over the city where the view down the road can see them
const ORB_DIST = 1000, ORB_SIZE = { day: 3.2, night: 1.92 }, ORB_LOW = 0.42;
const ORB_PX = 96; // the picture's size, its disc a quarter of it across
/** a three-stop ramp: k 0 the first colour, 0.5 the middle, 1 the last */
const ramp = (stops, k) => {
  const c = stops.map((v) => (Array.isArray(v) ? new THREE.Color(...v) : new THREE.Color(v)));
  return k < 0.5 ? c[0].lerp(c[1], k * 2) : c[1].lerp(c[2], k * 2 - 1);
};

export const QUALITY_MAX = 4; // the quality slider's top stop: no PS1 look
const QUALITY_V = 3; // the stops' meaning, saved with them
const KEY = 'oddcc.settings.v2';
const OLD_KEY = 'oddcc.settings.v1'; // its shadow depth meant something softer: dropped on the way in
// shadow depth: 0 = soft (the lit colour, dimmed), SHADOW_KNEE = the preset's painted shadow tint,
// 1 = pure black, so at night nothing reads in the shadows
const SHADOW_KNEE = 0.6;
const TUNNEL_FOG_CUT = 0.5; // share of the fog taken away inside a tunnel
const TUNNEL_DARK = new THREE.Color(0.05, 0.05, 0.06);
const TUNNEL_LIGHT = new THREE.Color(0.75, 0.68, 0.55);

export function loadSettings() {
  const slim = matchMedia('(pointer: coarse)').matches;
  const looks = Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, lookOf(p)]));
  const base = { preset: 'day', ...looks.day, looks, storms: true, quality: 2, qualityV: QUALITY_V, shadows: true, music: 0.7, sfx: 0.8, fps: 61, hq: !slim };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY) || 'null');
    if (!s) return base;
    // (saved when the stops meant something else: the nearest picture to what they had)
    if (s.looks && s.qualityV !== QUALITY_V) { s.quality = (s.qualityV === 2 ? [0, 2, 3, 3, 4] : [2, 3, 3, 3, 4])[s.quality || 0]; s.qualityV = QUALITY_V; }
    if (s.looks) return { ...base, ...s, looks: { ...looks, ...s.looks } };
    // saved before Day / Night: keep what still means the same, and start the light fresh
    const { shadows = true, music = 0.7, sfx = 0.8, cam, camV } = s;
    const preset = s.preset === 'night' ? 'night' : 'day';
    return { ...base, preset, ...looks[preset], shadows, music, sfx, cam, camV,
      storms: !['clear', 'clouds'].includes(s.weather), quality: s.psx === false ? QUALITY_MAX : 2 };
  } catch (e) { /* ignore */ }
  return base;
}
function lookOf(s) { return Object.fromEntries(LOOK.map((k) => [k, s[k]])); }

/** Day or night: put away the sliders as they are, and bring back the other's. */
export function pickLook(s, key) {
  s.looks[s.preset] = lookOf(s);
  s.preset = key;
  Object.assign(s, s.looks[key]);
}

export function saveSettings(s) {
  s.looks[s.preset] = lookOf(s);
  const { preset, az, el, int, warm, shadow, fog, looks, storms, quality, qualityV, shadows, cam, music, sfx, camV } = s;
  localStorage.setItem(KEY, JSON.stringify({ preset, az, el, int, warm, shadow, fog, looks, storms, quality, qualityV, shadows, cam, music, sfx, camV }));
}

/** The sun's or the moon's picture, in hard pixels: a flat disc in a stepped halo (the moon's fainter). */
function orbTexture(moon) {
  const c = document.createElement('canvas');
  c.width = c.height = ORB_PX;
  const g = c.getContext('2d'), m = ORB_PX / 2, R = ORB_PX / 8, d = g.createImageData(ORB_PX, ORB_PX);
  const halo = moon ? 0.26 : 0.5;
  for (let y = 0; y < ORB_PX; y++) for (let x = 0; x < ORB_PX; x++) {
    const u = (x + 0.5 - m) / R, v = (y + 0.5 - m) / R, r = Math.hypot(u, v), i = (y * ORB_PX + x) * 4;
    let a = 1;
    if (r > 1) a = halo * Math.pow(Math.max(0, 1 - (r - 1) / 2.9), 2.2);
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
    d.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(d, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

export class Lighting {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.sun = new RoadSun();
    scene.add(this.sun);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0x777777, 0.006);
    this.dir = new THREE.Vector3();
    this.orbTex = { day: orbTexture(false), night: orbTexture(true) };
    this.orb = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.orbTex.day, fog: false, toneMapped: false, transparent: true, depthWrite: false }));
    this.orb.renderOrder = -10; // behind every other see-through thing
    this.orb.frustumCulled = false;
    this.orbDir = new THREE.Vector3();
    scene.add(this.orb);
    this.tunnelDim = 0; // 0 outside, 1 inside a tunnel
    // the weather's take on the preset (setWeather), which the tunnel then darkens
    this.wx = { light: new THREE.Color(), shadow: new THREE.Color(), fog: new THREE.Color(), sky: new THREE.Color(), density: 0 };
    this.darkNow = 0.3;
    this.storm = 0;
    this._c = new THREE.Color();
    this._t = new THREE.Color();
  }

  apply(s) {
    const p = PRESETS[s.preset] || PRESETS.day, k = THREE.MathUtils.clamp(s.warm, 0, 1);
    const az = THREE.MathUtils.degToRad(s.az);
    const el = THREE.MathUtils.degToRad(s.el);
    this.dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    const low = el * ORB_LOW;
    this.orbDir.set(Math.cos(low) * Math.sin(az), Math.sin(low), Math.cos(low) * Math.cos(az));
    this.orb.material.map = this.orbTex[s.preset] || this.orbTex.day;
    this.orb.scale.setScalar(ORB_DIST * Math.tan(THREE.MathUtils.degToRad(ORB_SIZE[s.preset] || ORB_SIZE.day)) * 8); // the disc is a quarter of the picture
    this.orb.material.color.copy(ramp(p.orb, k));

    const tint = ramp(p.light, k);
    const light = tint.clone().multiplyScalar(0.8 + 0.25 * s.int);
    const shadow = ramp(p.shade, k);
    // the fog slider also clouds the sky over: 0 clear .. 1 fully
    this.cloudy = THREE.MathUtils.smoothstep(s.fog, CLOUDY[0], CLOUDY[1]);
    const soft = light.clone().multiplyScalar(0.62);
    if (s.shadow <= SHADOW_KNEE) shadow.lerp(soft, 1 - s.shadow / SHADOW_KNEE);
    else shadow.lerp(new THREE.Color(0, 0, 0), (s.shadow - SHADOW_KNEE) / (1 - SHADOW_KNEE));
    shadow.lerp(soft, 0.75 * this.cloudy); // under cloud, no hard shadows
    this.baseLight = light;
    this.baseShadow = shadow;
    toonUniforms.uLightTint.value.copy(light);
    toonUniforms.uShadowTint.value.copy(shadow);

    this.sun.intensity = Math.PI * 0.95 * s.int;
    this.sun.color.copy(new THREE.Color(1, 1, 1).lerp(tint, 0.25));
    this.hemi.intensity = Math.PI * 0.2;
    this.skyColor = ramp(p.sky, k);
    this.fogColor = ramp(p.fogColor, k);
    this.hemi.color.copy(this.skyColor);
    this.hemi.groundColor.copy(this.fogColor);

    // how dark the scene reads, for the bike's lights (0 daylight .. 1 night)
    this.dark = k < 0.5 ? THREE.MathUtils.lerp(p.dark[0], p.dark[1], k * 2) : THREE.MathUtils.lerp(p.dark[1], p.dark[2], k * 2 - 1);
    // fog slider: 0 = clear air, about 0.45 = the painted haze, 1 = total white-out
    const f = THREE.MathUtils.clamp(s.fog, 0, 1);
    // the white-out is the sky's own colour, paler, so thick fog and cloud stay warm or cool
    const white = this.skyColor.clone().lerp(new THREE.Color(1, 1, 1), s.preset === 'night' ? 0.06 : 0.45);
    this.fogColor.lerp(white, THREE.MathUtils.smoothstep(f, 0.55, 1));
    this.skyColor.lerp(this.fogColor, THREE.MathUtils.smoothstep(f, 0.35, 0.9));
    this.scene.fog.color.copy(this.fogColor);
    this.baseFog = 0.1 * Math.pow(f, 2.5);
    this.scene.fog.density = this.baseFog;
    this.scene.background = this.skyColor.clone();

    this.sun.castShadow = !!s.shadows;
    this.renderer.shadowMap.enabled = !!s.shadows;
    this.sun.shadow.mapSize.set(s.hq ? 2048 : 1024, s.hq ? 2048 : 1536); // each of the two maps (three resizes the texture)
    if (this.shadowsWere !== !!s.shadows) this.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
    this.shadowsWere = !!s.shadows;
    this.baseSun = this.sun.intensity;
    this.setWeather(this.storm, 0, this.stormStyle);
    this.setTunnel(this.tunnelDim, true);
  }

  /**
   * Storm over the preset: k 0..1 how far the storm has come in, flash 0..1 lightning, st the
   * storm style (weather.js STORMS). Storm colours multiply the preset's own, so a storm at night
   * stays night. The flash is a bluish white that washes out every shadow for an instant.
   */
  setWeather(k, flash = 0, st = null) {
    this.storm = k;
    this.stormStyle = st;
    if (!this.baseLight) return;
    const w = this.wx, g = (c) => { const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11; return this._c.setRGB(l, l, l); };
    const tint = (a, f) => (st ? this._c.multiply(this._t.setRGB(a[0], a[1], a[2])) : this._c.multiplyScalar(f));
    w.light.copy(this.baseLight);
    if (k > 0) { this._c.copy(this.baseLight); tint(st ? st.light : null, 0.65); w.light.lerp(this._c, k); }
    w.shadow.copy(this.baseShadow).lerp(this._c.copy(w.light).multiplyScalar(0.62), 0.8 * k); // overcast: no hard shadows
    g(this.fogColor).lerp(this.fogColor, CLOUD_CAST); tint(st ? st.fog : null, 0.6);
    w.fog.copy(this.fogColor).lerp(this._c, k);
    g(this.skyColor).lerp(this.skyColor, CLOUD_CAST); tint(st ? st.sky : null, 0.5);
    w.sky.copy(this.skyColor).lerp(this._c, k);
    w.density = this.baseFog * (1 - 0.3 * k) + k * (st ? st.fog_ : 0.01);
    if (flash > 0) {
      const f = this._c.setRGB(1.25, 1.32, 1.55);
      w.light.lerp(f, flash * 0.7);
      w.shadow.lerp(w.light, flash * 0.8);
      w.sky.lerp(f.setRGB(0.82, 0.86, 1), flash * 0.75);
      w.fog.lerp(f, flash * 0.5);
    }
    this.sun.intensity = (this.baseSun ?? this.sun.intensity) * (1 - 0.7 * k);
    this.darkNow = Math.max(this.dark ?? 0.3, k * (st ? st.dark : 0.5));
  }

  /** Put the shadows on the courier, reaching out the way the camera looks (sunshadow.js). */
  follow(target, ahead) { this.sun.follow(target, ahead, this.dir); }

  /** Hang the sun or moon in the sky ahead of this camera (call last, once the camera is placed). */
  placeOrb(cam) {
    this.orb.position.copy(cam.position).addScaledVector(this.orbDir, ORB_DIST);
    // cloud, a storm and a tunnel's roof all put it out
    const o = (1 - (this.cloudy || 0)) * (1 - THREE.MathUtils.smoothstep(this.storm, 0.15, 0.7)) * (1 - this.tunnelDim);
    this.orb.material.opacity = o;
    this.orb.visible = o > 0.01;
  }

  /** Darken toward a tunnel interior (k: 0..1), from the weathered preset. Call setWeather first. */
  setTunnel(k) {
    this.tunnelDim = k;
    const dark = TUNNEL_DARK, w = this.wx;
    toonUniforms.uLightTint.value.copy(w.light).lerp(TUNNEL_LIGHT, k * 0.5);
    toonUniforms.uShadowTint.value.copy(w.shadow).lerp(dark, k * 0.6);
    this.scene.fog.color.copy(w.fog).lerp(dark, k);
    // inside, half the fog it had, so the tunnel's far end still shows
    this.fogNow = (w.density + k * 0.02) * (1 - TUNNEL_FOG_CUT * k);
    this.scene.fog.density = this.fogNow;
    this.scene.background.copy(w.sky).lerp(dark, k);
    toonUniforms.uSkyCol.value.copy(this.scene.background);
    toonUniforms.uHazeCol.value.copy(this.scene.background);
  }
}
