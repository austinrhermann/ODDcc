// Sun, sky light and fog from the REF paintings' presets (dusk, sunset, overcast, night), the
// shadow map that follows the courier, tunnel darkening, and the saved settings.
import * as THREE from 'three';
import { toonUniforms } from './materials.js';

// Presets are pulled from the REF paintings.
export const PRESETS = {
  dusk: {
    label: 'Dusk (highway_ref)',
    az: 230, el: 20, int: 1.0, warm: 0.55, shadow: 0.78, fog: 0.45,
    warmTint: [1.0, 0.86, 0.66], coolTint: [0.86, 0.88, 0.92],
    shadowTint: [0.3, 0.28, 0.32], sky: '#b3a68a', fogColor: '#857a66',
  },
  sunset: {
    label: 'Sunset (FinalGameLook)',
    az: 265, el: 9, int: 1.25, warm: 0.95, shadow: 0.74, fog: 0.42,
    warmTint: [1.0, 0.72, 0.42], coolTint: [0.95, 0.85, 0.7],
    shadowTint: [0.26, 0.2, 0.28], sky: '#d7a659', fogColor: '#8c6c45',
  },
  overcast: {
    label: 'Overcast (worldREF)',
    az: 160, el: 62, int: 0.75, warm: 0.1, shadow: 0.55, fog: 0.55,
    warmTint: [0.96, 0.95, 0.92], coolTint: [0.9, 0.91, 0.94],
    shadowTint: [0.34, 0.34, 0.37], sky: '#d9d8dc', fogColor: '#a9a8aa',
  },
  night: {
    label: 'Night (loading screen)',
    az: 120, el: 38, int: 0.6, warm: 0.0, shadow: 1, fog: 0.5,
    warmTint: [0.72, 0.8, 0.86], coolTint: [0.45, 0.6, 0.8],
    shadowTint: [0.06, 0.08, 0.13], sky: '#1d3049', fogColor: '#16263a',
  },
};

const KEY = 'oddcc.settings.v2';
const OLD_KEY = 'oddcc.settings.v1'; // its shadow depth meant something softer: dropped on the way in
// shadow depth: 0 = soft (the lit colour, dimmed), SHADOW_KNEE = the preset's painted shadow tint,
// 1 = pure black, so at night nothing reads in the shadows
const SHADOW_KNEE = 0.6;
// the sun's shadow box, in m: either side of the courier, behind and ahead of them (one map: on a
// phone, 1024 texels across 100 m by 200 m)
const SHADOW_SIDE = 50, SHADOW_BACK = 30, SHADOW_AHEAD = 170;
const SHADOW_TURN = 0.05; // rad steps the box turns in with the road
const SUN_DIST = 300; // m from the courier the shadow is cast from (clear of the tallest towers)
const TUNNEL_FOG_CUT = 0.5; // share of the fog taken away inside a tunnel
const TUNNEL_DARK = new THREE.Color(0.05, 0.05, 0.06);
const TUNNEL_LIGHT = new THREE.Color(0.75, 0.68, 0.55);

export function loadSettings() {
  const base = { preset: 'dusk', ...PRESETS.dusk, weather: 'cycle', storm: 'thunder', shadows: true, music: 0.7, sfx: 0.8, fps: 61, hq: !matchMedia('(pointer: coarse)').matches };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s) return { ...base, ...s };
    const old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null');
    if (old) {
      delete old.shadow;
      return { ...base, ...old, shadow: (PRESETS[old.preset] || PRESETS.dusk).shadow };
    }
  } catch (e) { /* ignore */ }
  return base;
}

export function saveSettings(s) {
  const { preset, az, el, int, warm, shadow, fog, shadows, hq, cam, weather, storm, psx, music, sfx, camV } = s;
  localStorage.setItem(KEY, JSON.stringify({ preset, az, el, int, warm, shadow, fog, shadows, hq, cam, weather, storm, psx, music, sfx, camV }));
}

export class Lighting {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    // a long box down the road ahead (see follow): far buildings and tunnel mouths get their shadows
    // well before you reach them, instead of standing in full sun until the last 45 m
    c.left = -SHADOW_SIDE; c.right = SHADOW_SIDE; c.top = SHADOW_AHEAD; c.bottom = -SHADOW_BACK; c.near = 1; c.far = SUN_DIST * 2;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0x777777, 0.006);
    this.dir = new THREE.Vector3();
    this.tunnelDim = 0; // 0 outside, 1 inside a tunnel
    // the weather's take on the preset (setWeather), which the tunnel then darkens
    this.wx = { light: new THREE.Color(), shadow: new THREE.Color(), fog: new THREE.Color(), sky: new THREE.Color(), density: 0 };
    this.darkNow = 0.3;
    this.storm = 0;
    this._c = new THREE.Color();
    this._t = new THREE.Color();
  }

  apply(s) {
    const p = PRESETS[s.preset] || PRESETS.dusk;
    const az = THREE.MathUtils.degToRad(s.az);
    const el = THREE.MathUtils.degToRad(s.el);
    this.dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();

    const warm = new THREE.Color().setRGB(...p.warmTint);
    const cool = new THREE.Color().setRGB(...p.coolTint);
    const light = cool.clone().lerp(warm, s.warm).multiplyScalar(0.8 + 0.25 * s.int);
    const shadow = new THREE.Color().setRGB(...p.shadowTint);
    const soft = light.clone().multiplyScalar(0.62);
    if (s.shadow <= SHADOW_KNEE) shadow.lerp(soft, 1 - s.shadow / SHADOW_KNEE);
    else shadow.lerp(new THREE.Color(0, 0, 0), (s.shadow - SHADOW_KNEE) / (1 - SHADOW_KNEE));
    this.baseLight = light;
    this.baseShadow = shadow;
    toonUniforms.uLightTint.value.copy(light);
    toonUniforms.uShadowTint.value.copy(shadow);

    this.sun.intensity = Math.PI * 0.95 * s.int;
    this.sun.color.copy(new THREE.Color(1, 1, 1).lerp(warm, 0.25));
    this.hemi.intensity = Math.PI * 0.2;
    this.hemi.color.set(p.sky);
    this.hemi.groundColor.set(p.fogColor);

    // how dark the scene reads, for the bike's lights (0 daylight .. 1 night)
    this.dark = { dusk: 0.35, sunset: 0.25, overcast: 0.15, night: 1 }[s.preset] ?? 0.3;
    // fog slider: 0 = clear air, about 0.45 = the painted haze, 1 = total white-out
    const f = THREE.MathUtils.clamp(s.fog, 0, 1);
    this.fogColor = new THREE.Color(p.fogColor).lerp(new THREE.Color('#f1eee6'), THREE.MathUtils.smoothstep(f, 0.55, 1));
    this.skyColor = new THREE.Color(p.sky).lerp(this.fogColor, THREE.MathUtils.smoothstep(f, 0.35, 0.9));
    this.scene.fog.color.copy(this.fogColor);
    this.baseFog = 0.1 * Math.pow(f, 2.5);
    this.scene.fog.density = this.baseFog;
    this.scene.background = this.skyColor.clone();

    this.sun.castShadow = !!s.shadows;
    this.renderer.shadowMap.enabled = !!s.shadows;
    this.sun.shadow.mapSize.set(s.hq ? 2048 : 1024, s.hq ? 2048 : 1024);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    this.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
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
    g(this.fogColor); tint(st ? st.fog : null, 0.6);
    w.fog.copy(this.fogColor).lerp(this._c, k);
    g(this.skyColor); tint(st ? st.sky : null, 0.5);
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

  /**
   * Put the shadow box on the courier, its long side pointing `ahead` (a direction on the ground,
   * the way the camera looks). The box is turned in steps of SHADOW_TURN and slid in whole shadow-map
   * texels, so shadows hold still on the ground instead of crawling and shimmering as it moves.
   */
  follow(target, ahead) {
    const w = this.dir, cam = this.sun.shadow.camera, up = cam.up;
    if (ahead && (ahead.x || ahead.z)) {
      const yaw = Math.round(Math.atan2(ahead.x, ahead.z) / SHADOW_TURN) * SHADOW_TURN;
      up.set(Math.sin(yaw), 0, Math.cos(yaw));
    } else if (!up.x && !up.z) up.set(0, 0, 1);
    // the box's 'up' is the road ahead, squared off against the sun's direction
    up.addScaledVector(w, -up.dot(w));
    if (up.lengthSq() < 1e-6) up.set(1, 0, 0).addScaledVector(w, -w.x);
    up.normalize();
    const r = this._r || (this._r = new THREE.Vector3());
    r.crossVectors(up, w).normalize();
    const size = this.sun.shadow.mapSize;
    const tr = (cam.right - cam.left) / size.x, tu = (cam.top - cam.bottom) / size.y;
    const p = this._p || (this._p = new THREE.Vector3());
    p.copy(target);
    const a = p.dot(r), b = p.dot(up);
    p.addScaledVector(r, Math.round(a / tr) * tr - a).addScaledVector(up, Math.round(b / tu) * tu - b);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(w, SUN_DIST);
    this.sun.target.updateMatrixWorld();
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
