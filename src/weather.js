// Weather: storms that roll in over a ride and blow away again, or one state held for the whole ride.
// Drawn the PS1 way: rain is hard 1-pixel streaks, splashes and wheel spray are fat square pixels,
// lightning is one jagged flat polygon, and the ground's puddles and cloud shadows are painted in
// the toon shader (materials.js) from the same low-res brush texture as the moss.
// One number, `w` (0 clear .. 1 the worst of it), drives everything; `wet` lags behind it, so the
// puddles gather while it rains and dry off after the sun is back.
import * as THREE from 'three';
import { toonUniforms } from './materials.js';
import { frameAt, SHOULDER } from './track.js';
import { mulberry32 } from './rng.js';

// the settings only use clear and cycle (Weather systems off and on); the rest hold one storm
// strength (`w`), for checking things from the console
export const WEATHER = {
  clear: { w: 0 },
  clouds: { w: 0.32 },
  rain: { w: 0.62 },
  downpour: { w: 0.84 },
  thunder: { w: 1 },
  cycle: { w: null }, // storms passing at random (PASS)
};

// storm styles: how a storm looks and how it moves through a ride
//   light/fog/sky: what the storm multiplies the preset's colours by (linear light: 0.5 only looks about a quarter darker)
//   wind m/s across the rain; fall m/s; rain = how many streaks; fog = extra fog density;
//   bolts = lightning strikes per second at the peak; wetRate = how fast the puddles gather
export const STORMS = {
  squall: {
    light: [0.38, 0.43, 0.52], fog: [0.42, 0.48, 0.56], sky: [0.32, 0.37, 0.46],
    wind: 28, fall: 24, rain: 0.8, fog_: 0.008, bolts: 0.12, wetRate: 0.018, gust: 0.5, len: 2.6, dark: 0.5,
  },
  thunder: {
    light: [0.2, 0.23, 0.32], fog: [0.18, 0.2, 0.28], sky: [0.12, 0.13, 0.2],
    wind: 20, fall: 26, rain: 1, fog_: 0.012, bolts: 0.45, wetRate: 0.016, gust: 0.4, len: 2.2, dark: 0.75,
  },
  monsoon: {
    light: [0.42, 0.45, 0.36], fog: [0.55, 0.58, 0.48], sky: [0.45, 0.48, 0.38],
    wind: 14, fall: 20, rain: 1, fog_: 0.024, bolts: 0.1, wetRate: 0.025, gust: 0.35, len: 3.2, dark: 0.55,
  },
};

// Weather systems: storms pass at random over the ride, any style in any order (never the same twice
// running), with dry stretches between. Each is dealt from these ranges, in seconds, by the route's seed.
const PASS = { first: [6, 20], gap: [22, 45], build: [18, 26], peak: [18, 34], fade: [14, 22] };
const PASS_W = { squall: [0.76, 0.86], thunder: [0.95, 1], monsoon: [0.95, 1] }; // strength at the peak
const PASS_N = 12; // storms dealt before they come round again
const TURN_ON = 0.4; // most the storm can change a second (so ticking the box brings one in, not a jump)
const RAIN_MAX = 7000; // streaks at full rain (phones draw half)
const RAIN_BOX = [36, 24, 44]; // m: the block of rain kept around the view
const RAIN_AHEAD = 14; // m: the furthest ahead of the camera the block's middle sits
const RAIN_FAR = 45; // m from the camera where streaks have faded out
const RAIN_OPACITY = 0.6; // share of the old streak strength: rain you see through, not a curtain
const WIND_VEER = 0.9, WIND_SWING = 0.45; // rad: the wind's slow veer, and how far a gust swings it
const RAIN_NEAR = 4; // m: streaks are strongest here and thin out evenly toward RAIN_FAR
const SPLASH_MAX = 900;
const SPLAT_MAX = 200; // splats on the wrecks
const SPLAT_LIFE = 0.28; // s
const SPLAT_BRIGHT = 1.9; // splashes and splats drawn this much brighter than the rain
const SPLASH_LIFE = 0.32; // s
const SPRAY_MAX = 1500;
// Water kicked up where each tyre meets a wet road, packed tight round the contact patch: drops a
// second from each tyre on a soaked road at speed, how far round the patch they start (m), how fast
// they fly out and up (m/s), the share of the bike's speed they keep so they stay with the wheel,
// their size (m) and life (s), and the chance each one also leaves a ring on the road
const TYRE = { rate: 1200, r0: 0.16, out: 0.45, up: 1.8, carry: 0.99, size: 0.045, life: 0.24, rings: 0.3 };
const DRY_RATE = 0.06; // wetness lost per second once it stops (soaked to dry in about 15 s)
const BOLT_H = 90; // m from cloud to ground
const DOUBLE = 0.5; // share of strikes that flash twice
const BOLT_EDGE = [0.55, 0.42, 1.0];
const BOLT_CORE = [1, 1, 1];
// Debris blown along the road by the storm: leaves, scraps of paper and grit, as hard-edged pixel
// sprites that tumble (they flatten and widen as they turn) and skim low over the deck.
const DEBRIS_MAX = 900; // pieces at full wind (phones draw half)
const DEBRIS_BOX = [60, 7, 70]; // m: the block they're kept in round the view (low: they skim the road)
const DEBRIS_CARRY = 0.7; // share of the wind's speed they travel at
const DEBRIS_WIND = [5, 22]; // m/s: more of them blow from the first, all of them by the second
const DEBRIS_CALM = 0.3; // share of them out even on a still day
const DEBRIS_BREEZE = 3; // m/s they drift at with no storm
const DEBRIS_OPACITY = 0.6; // see-through, like the rain
const DEBRIS_SIZE = [0.25, 0.65]; // m
const RAIN_TINT = new THREE.Color(0.55, 0.72, 1.0); // rain, splashes and spray lean blue
const EASE = 0.3; // how fast a newly picked state settles in, per second

// where rain lands on the courier, in the bike's lean space (x left, y up, z forward; metres):
// [x, y, z, spread] for the helmet, shoulders, back, thighs, the tank and the front mudguard
const BIKE_SPOTS = [[0.1, 1.75, -0.1, 0.25], [0.1, 1.5, -0.2, 0.5], [0.1, 1.35, -0.45, 0.35], [0.1, 1.0, 0.0, 0.5],
  [0.12, 1.0, 0.45, 0.3], [0.14, 0.75, 1.05, 0.25], [0.1, 1.55, -0.75, 0.5]];

const C = (a) => new THREE.Color(a[0], a[1], a[2]);

export class Weather {
  constructor(scene, { phone = false } = {}) {
    this.scene = scene;
    this.mode = 'clear';
    this.style = STORMS.thunder;
    this.w = 0; // storm strength now, 0..1
    this.rain = 0; // 0..1 of the streaks falling
    this.wet = 0; // 0..1 puddles and soaked ground
    this.flash = 0; // lightning, 0..1
    this.clock = 0; // s ridden, for the storm cycle
    this.time = 0; // s, for the rain's fall
    this.windDir = new THREE.Vector2(1, 0);
    this.gust = 0;
    this.nextBolt = 3;
    this.again = 0;
    this.boltT = 0;
    this.cloudy = 0; // the fog slider's cloud cover, 0..1 (lighting.cloudy)
    this.deal(mulberry32(1));
    this.cloudOff = new THREE.Vector2();
    this.rainN = phone ? RAIN_MAX / 2 : RAIN_MAX;
    this.f = {};
    this.v = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.R = mulberry32(1);
    this.buildRain(scene);
    this.debrisN = phone ? DEBRIS_MAX / 2 : DEBRIS_MAX;
    this.buildDebris(scene);
    this.splash = new PixelDrops(scene, SPLASH_MAX, 'splash');
    this.splat = new PixelDrops(scene, SPLAT_MAX, 'splat');
    this.onBike = new PixelDrops(scene, 90, 'splat'); // moves to the courier's bike once there is one, so its splats ride along
    this.mixed = { light: [0, 0, 0], fog: [0, 0, 0], sky: [0, 0, 0] };
    this.spray = new PixelDrops(scene, SPRAY_MAX, 'spray');
    this.buildBolt(scene);
  }

  /** A fresh ride: the storm's clock starts over (seeded, so a route's storm is the same each time). */
  setLevel(L, seed = 1) {
    this.L = L;
    const R = mulberry32((seed * 7919) >>> 0);
    const a = R() * Math.PI * 2;
    this.windDir.set(Math.cos(a), Math.sin(a));
    this.windBase = a;
    this.clock = 0;
    this.deal(R);
    this.R = R;
    this.splash.clear();
    this.spray.clear();
    this.splat.clear();
    this.onBike.clear();
    // a held state is already in place when the ride starts, puddles and all
    const st = WEATHER[this.mode];
    if (st && st.w !== null) { this.w = st.w; this.wet = this.rainOf(st.w); }
    else { this.w = 0; this.wet = 0; this.cycleAt(0); }
  }

  set(mode, style) {
    if (WEATHER[mode]) this.mode = mode;
    if (STORMS[style]) this.held = STORMS[style];
    this.style = this.held || this.style;
  }

  /** Deal the ride's storms: [s, style, strength from, to, whether the peak comes in waves] a stretch. */
  deal(R) {
    const pick = ([a, b]) => a + R() * (b - a), keys = Object.keys(PASS_W);
    this.passes = [];
    let last = null;
    for (let i = 0; i < PASS_N; i++) {
      const left = keys.filter((k) => k !== last), key = left[Math.floor(R() * left.length)], w = pick(PASS_W[key]);
      this.passes.push([pick(i ? PASS.gap : PASS.first), last || key, 0, 0], [pick(PASS.build), key, 0, w],
        [pick(PASS.peak), key, w, w, true], [pick(PASS.fade), key, w, 0]);
      last = key;
    }
    this.passT = this.passes.reduce((a, r) => a + r[0], 0);
  }

  /** Weather systems on or off from the settings; turned on, the next storm comes straight in. */
  systems(on) {
    this.mode = on ? 'cycle' : 'clear';
    if (!on) return;
    let t = 0;
    const now = this.clock % this.passT;
    for (const r of this.passes) { if (r[4] && t + r[0] > now) break; t += r[0]; }
    this.clock = Math.max(now, t % this.passT);
  }

  rainOf(w) { return THREE.MathUtils.smoothstep(w, 0.4, 0.9); }

  /** Storm strength along the cycle at `t` s into the ride; sets `style` to the storm of the moment. */
  cycleAt(t) {
    let u = t % this.passT, i = 0;
    while (u >= this.passes[i][0]) u -= this.passes[i++][0];
    const [len, key, w0, w1, waves] = this.passes[i];
    const k = THREE.MathUtils.smootherstep(u / len, 0, 1);
    // in the lull after a storm the sky turns toward the next one's
    const next = this.passes[(i + 1) % this.passes.length][1];
    this.blendStyle(STORMS[key], STORMS[next], next !== key ? k : 0);
    if (waves) return w0 * (0.92 + 0.08 * Math.sin(u * 0.7) * Math.sin(u * 0.23)); // the peak comes in waves
    return w0 + (w1 - w0) * k;
  }

  /** The cycle's style between two storms: numbers and colours mixed, the rest from the first. */
  blendStyle(a, b, k) {
    const m = this.mixed;
    for (const key in a) {
      const x = a[key], y = b[key];
      if (typeof x === 'number') m[key] = x + (y - x) * k;
      else if (Array.isArray(x)) m[key] = x.map((v, j) => v + (y[j] - v) * k);
      else m[key] = x;
    }
    this.style = m;
  }

  /**
   * dt: real seconds (rain keeps falling under the pause menu, so settings can be previewed);
   * ride: whether the storm's clock runs. o: { cam, look, player, tunnel }.
   */
  update(dt, ride, o) {
    if (ride) this.clock += dt;
    const held = WEATHER[this.mode].w;
    if (held !== null && this.held) this.style = this.held;
    const target = held !== null ? held : this.cycleAt(this.clock);
    const st = this.style;
    // the passes are smooth already; a new pick eases in
    const by = (target - this.w) * (held !== null ? Math.min(1, dt * EASE * 3) : 1);
    this.w += held !== null ? by : THREE.MathUtils.clamp(by, -dt * TURN_ON, dt * TURN_ON);
    if (Math.abs(target - this.w) < 0.002) this.w = target;
    this.rain = this.rainOf(this.w) * st.rain;
    // puddles gather while it rains, and dry slowly once it stops
    if (ride || held !== null) {
      if (this.rain > 0.05) this.wet = Math.min(1, this.wet + dt * st.wetRate * this.rain * (held !== null ? 2 : 1));
      else this.wet = Math.max(0, this.wet - dt * DRY_RATE);
    }
    this.time = (this.time + dt) % 600;
    this.dt = dt;

    // wind: steady with gusts, stronger as the storm builds
    this.gust = 1 + st.gust * (Math.sin(this.time * 0.9) * 0.6 + Math.sin(this.time * 2.3 + 1) * 0.4);
    // and it swings round: a slow veer over a minute or two, and each gust pushes it further
    this.windT = (this.windT || 0) + dt;
    const veer = WIND_VEER * Math.sin(this.windT * 0.07) + WIND_SWING * Math.sin(this.windT * 0.31 + 1.3) * this.gust;
    const wa = (this.windBase || 0) + veer;
    this.windDir.set(Math.cos(wa), Math.sin(wa));
    const wind = st.wind * THREE.MathUtils.smoothstep(this.w, 0.2, 0.9) * this.gust;
    this.windNow = wind; // for the wind's sound
    this.cloudOff.x += this.windDir.x * dt * (0.004 + wind * 0.0012);
    this.cloudOff.y += this.windDir.y * dt * (0.004 + wind * 0.0012);

    // lightning near the peak
    this.boltT -= dt;
    const storming = THREE.MathUtils.smoothstep(this.w, 0.82, 0.97);
    if (storming > 0 && (this.nextBolt -= dt * storming) <= 0) {
      this.nextBolt = (0.4 + this.R() * 1.6) / Math.max(0.01, st.bolts);
      if (o.player) this.strike(o.player, o.cam, o.look);
      // about half the strikes come back for a second one on top of the first
      if (this.R() < DOUBLE) this.again = 0.25 + this.R() * 0.35;
    }
    if (this.again > 0 && (this.again -= dt) <= 0 && o.player) this.strike(o.player, o.cam, o.look);
    const k = 0.45 - this.boltT; // s since the strike
    this.flash = this.boltT > 0 ? (k < 0.06 ? 1 : k < 0.13 ? 0.15 : k < 0.2 ? 0.8 : Math.max(0, 0.8 * (0.45 - k) / 0.25)) : 0;
    this.flash *= 1 - (o.tunnel || 0);
    this.bolt.visible = this.boltT > 0.2 && (o.tunnel || 0) < 0.5;

    // the shader side: puddles, ripples, cloud shadows, swaying plants
    const U = toonUniforms;
    U.uWet.value = this.wet;
    U.uRain.value = this.rain;
    U.uCloud.value = Math.max(this.cloudy, THREE.MathUtils.smoothstep(this.w, 0.04, 0.3)) * (1 - 0.55 * THREE.MathUtils.smoothstep(this.w, 0.6, 1));
    U.uCloudOff.value.copy(this.cloudOff);
    U.uWind.value = 0.15 + wind * 0.055; // plants sway about as they did before the wind was doubled
    U.uWindDir.value.copy(this.windDir);

    this.updateRain(o, wind);
    this.updateDebris(o, wind);
    this.updateDrops(dt, o);
  }

  // ---- debris: one draw of points, moved and wrapped in the vertex shader like the rain ----
  buildDebris(scene) {
    const n = this.debrisN, R = mulberry32(77);
    const seed = new Float32Array(n * 4), pos = new Float32Array(n * 3);
    for (let i = 0; i < n * 4; i++) seed[i] = R();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    this.debrisMat = new THREE.ShaderMaterial({
      uniforms: {
        uCenter: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(...DEBRIS_BOX) },
        uDrift: { value: new THREE.Vector3() }, uTime: { value: 0 }, uScale: { value: 500 },
        uAmount: { value: 0 }, uLight: { value: new THREE.Color(1, 1, 1) }, uFar: { value: RAIN_FAR * 1.3 },
      },
      vertexShader: /* glsl */ `
        uniform vec3 uCenter; uniform vec3 uSize; uniform vec3 uDrift; uniform float uTime; uniform float uScale;
        uniform float uAmount; uniform float uFar;
        attribute vec4 seed;
        varying vec4 vSeed; varying float vA; varying float vTurn;
        void main() {
          vSeed = seed;
          float k = 0.7 + 0.6 * seed.w; // light scraps fly faster than heavy ones
          vec3 p = seed.xyz * uSize + uDrift * k;
          p.xz = mod(p.xz - uCenter.xz + uSize.xz * 0.5, uSize.xz) + uCenter.xz - uSize.xz * 0.5;
          // they skim low, lifted by the gusts and dropping back, fluttering side to side
          float t = uTime * (1.5 + 2.0 * seed.w) + seed.x * 40.0;
          p.y = uCenter.y + 0.15 + pow(seed.y, 2.2) * uSize.y + 0.5 * sin(t * 0.7) * seed.y;
          p.x += 0.4 * sin(t * 1.3 + seed.z * 9.0);
          p.z += 0.4 * cos(t * 1.1 + seed.x * 7.0);
          vTurn = sin(t * 2.6); // tumbling
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          float g = 1.0 - clamp((d - ${RAIN_NEAR.toFixed(1)}) / (uFar - ${RAIN_NEAR.toFixed(1)}), 0.0, 1.0);
          // the windier, the more of them are out
          vA = step(seed.w, uAmount) * g * smoothstep(1.0, 3.0, d);
          float size = mix(${DEBRIS_SIZE[0]}, ${DEBRIS_SIZE[1]}, fract(seed.x * 13.7));
          gl_PointSize = vA > 0.0 ? max(2.0, floor(size * uScale / max(d, 0.1))) : 0.0;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight; varying vec4 vSeed; varying float vA; varying float vTurn;
        void main() {
          // 6x6 pixel art, squashed across as it turns edge-on
          vec2 q = (floor(gl_PointCoord * 6.0) + 0.5) / 6.0 - 0.5;
          float w = max(0.17, abs(vTurn));
          q.x /= w;
          float kind = fract(vSeed.z * 7.3);
          float m;
          vec3 c;
          if (kind < 0.55) { // a leaf: a diamond in moss green to dead brown
            m = step(abs(q.x) + abs(q.y), 0.42);
            c = mix(vec3(0.34, 0.36, 0.14), vec3(0.42, 0.28, 0.14), fract(vSeed.y * 5.1));
          } else if (kind < 0.8) { // a scrap of paper or plastic
            m = step(max(abs(q.x), abs(q.y)), 0.36);
            c = mix(vec3(0.78, 0.76, 0.68), vec3(0.6, 0.64, 0.66), fract(vSeed.x * 3.7));
            if (q.x + q.y > 0.3) c *= 0.75; // a folded corner
          } else { // grit and grime
            m = step(max(abs(q.x), abs(q.y)), 0.2);
            c = vec3(0.3, 0.29, 0.26);
          }
          if (m < 0.5 || vA <= 0.0) discard;
          gl_FragColor = vec4(c * uLight, min(1.0, vA * 1.4) * ${DEBRIS_OPACITY.toFixed(2)});
        }`,
      transparent: true, depthWrite: false,
    });
    this.debris = new THREE.Points(geo, this.debrisMat);
    this.debris.frustumCulled = false;
    this.debris.renderOrder = 4;
    const v2 = new THREE.Vector2();
    this.debris.onBeforeRender = (renderer, sc, cam) => {
      const b = renderer.psxPass ? renderer.psxPass.bufferSize(v2) : renderer.getDrawingBufferSize(v2);
      this.debrisMat.uniforms.uScale.value = b.y / 2 / Math.tan((cam.fov || 60) * Math.PI / 360);
    };
    scene.add(this.debris);
  }

  updateDebris(o, wind) {
    const u = this.debrisMat.uniforms, dt = this.dt || 0;
    // a few always about, the gusts bring the rest
    const amount = (DEBRIS_CALM + (1 - DEBRIS_CALM) * THREE.MathUtils.smoothstep(wind, DEBRIS_WIND[0], DEBRIS_WIND[1])) * (1 - (o.tunnel || 0));
    wind = Math.max(wind, DEBRIS_BREEZE);
    u.uAmount.value = amount;
    // stays visible, so its shader is compiled on the loading screen: with no wind every point is 0 px
    if (amount < 0.01 || !o.cam) return;
    u.uTime.value = this.time;
    u.uDrift.value.x += this.windDir.x * wind * DEBRIS_CARRY * dt;
    u.uDrift.value.z += this.windDir.y * wind * DEBRIS_CARRY * dt;
    // the block sits on the road between the camera and where it looks
    u.uCenter.value.copy(o.cam.position).lerp(o.look, 0.6);
    u.uCenter.value.y = o.look.y - 0.5;
    u.uLight.value.copy(toonUniforms.uLightTint.value).multiplyScalar(1.2);
  }

  // ---- rain: one draw of 1-pixel streaks, each falling and wrapping inside a box kept around the view ----
  buildRain(scene) {
    // each streak is a quad two pixels wide whatever its distance, built in the vertex shader from
    // its two ends: hard-edged and unfiltered, like the PS1's
    const n = this.rainN;
    const R = mulberry32(99);
    const seed = new Float32Array(n * 6 * 4);
    const corner = new Float32Array(n * 6 * 2);
    const CORNERS = [[0, -1], [0, 1], [1, 1], [0, -1], [1, 1], [1, -1]];
    for (let i = 0; i < n; i++) {
      const s4 = [R(), R(), R(), R()];
      for (let k = 0; k < 6; k++) { seed.set(s4, (i * 6 + k) * 4); corner.set(CORNERS[k], (i * 6 + k) * 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6 * 3), 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    geo.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: {
        uCenter: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(...RAIN_BOX) },
        uTime: { value: 0 }, uDrift: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3(0, -24, 0) }, uLen: { value: 2 },
        uCol: { value: new THREE.Color(0.8, 0.86, 0.94) }, uAlpha: { value: 0.5 }, uFar: { value: RAIN_FAR },
        uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 2 },
      },
      vertexShader: /* glsl */ `
        #define RAIN_NEAR ${RAIN_NEAR.toFixed(1)}
        uniform vec3 uCenter; uniform vec3 uSize; uniform float uTime; uniform vec3 uDrift; uniform vec3 uVel; uniform float uLen;
        uniform float uAlpha; uniform float uFar; uniform vec2 uRes; uniform float uWidth;
        attribute vec4 seed; attribute vec2 corner;
        varying float vA;
        void main() {
          vec3 p = seed.xyz * uSize + uDrift * (0.85 + 0.3 * seed.w);
          p = mod(p - uCenter + uSize * 0.5, uSize) + uCenter - uSize * 0.5;
          vec3 q = p - normalize(uVel) * uLen * (0.5 + seed.w);
          vec4 a = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          vec4 b = projectionMatrix * modelViewMatrix * vec4(q, 1.0);
          vec2 sa = a.xy / max(a.w, 0.01) * uRes, sb = b.xy / max(b.w, 0.01) * uRes;
          vec2 dir = sb - sa;
          vec2 perp = normalize(vec2(-dir.y, dir.x) + 1e-5);
          vec4 c = corner.x > 0.5 ? b : a;
          c.xy += perp * corner.y * uWidth / uRes * c.w;
          float d = a.w;
          // fades the further down the road it falls, so the distance reads through it
          float g = 1.0 - clamp((d - RAIN_NEAR) / (uFar - RAIN_NEAR), 0.0, 1.0);
          vA = uAlpha * (0.5 + 0.5 * seed.w) * g * g * smoothstep(1.5, RAIN_NEAR + 1.0, d) * (a.w > 0.0 && b.w > 0.0 ? 1.0 : 0.0);
          gl_Position = c;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCol; varying float vA;
        void main() { gl_FragColor = vec4(uCol, vA); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, // a quad's winding flips with the streak's slant on screen
    });
    this.rainLines = new THREE.Mesh(geo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.renderOrder = 5;
    const v2 = new THREE.Vector2();
    this.rainLines.onBeforeRender = (renderer) => {
      const psx = renderer.psxPass && renderer.getRenderTarget() === renderer.psxPass.rt;
      (renderer.psxPass ? renderer.psxPass.bufferSize(v2) : renderer.getDrawingBufferSize(v2));
      this.rainMat.uniforms.uRes.value.set(v2.x / 2, v2.y / 2);
      // half width, px: one target pixel at the PS1's 240 lines
      this.rainMat.uniforms.uWidth.value = psx ? 0.5 : Math.max(0.5, renderer.getPixelRatio() * 0.75);
    };
    geo.setDrawRange(0, 0);
    scene.add(this.rainLines);
  }

  updateRain(o, wind) {
    const st = this.style, u = this.rainMat.uniforms;
    const n = Math.floor(this.rainN * this.rain * (1 - (o.tunnel || 0)));
    this.rainLines.geometry.setDrawRange(0, n * 6);
    // streaks catch the light there is: dim grey in a dark storm, white in a lightning flash
    u.uCol.value.copy(toonUniforms.uLightTint.value).multiplyScalar(1.15).multiply(RAIN_TINT).lerp(RAIN_TINT, 0.2);
    this.spray.mat.uniforms.uCol.value.copy(u.uCol.value);
    // the bursts catch the light brighter than the thin streaks, or they vanish on a dark wet road
    for (const pd of [this.splash, this.splat, this.onBike]) pd.mat.uniforms.uCol.value.copy(u.uCol.value).multiplyScalar(SPLAT_BRIGHT);
    if (!n || !o.cam) return;
    // the box sits between the camera and the road it looks at, so both ends of the view are in it
    // (kept near the camera: the title looks 200 yards off, which put its rain too far away to see)
    const c = u.uCenter.value.subVectors(o.look, o.cam.position);
    c.setLength(Math.min(c.length() * 0.55, RAIN_AHEAD)).add(o.cam.position);
    u.uTime.value = this.time;
    u.uVel.value.set(this.windDir.x * wind, -st.fall, this.windDir.y * wind);
    u.uDrift.value.addScaledVector(u.uVel.value, this.dt || 0);
    u.uLen.value = st.len;
    u.uAlpha.value = ((0.3 + 0.25 * this.rain) * (1 - 0.5 * this.flash) + this.flash * 0.4) * RAIN_OPACITY;
  }

  // ---- splashes on the road ahead, and spray thrown up by the back wheel ----
  updateDrops(dt, o) {
    const P = o.player, L = this.L;
    if (P && L && this.rain > 0.02 && !(o.tunnel > 0.5)) {
      // keep about `want` splashes going, scattered on the road just behind to well ahead of the bike
      const want = SPLASH_MAX * this.rain;
      let born = want / SPLASH_LIFE * dt;
      while (born > 0 && (born >= 1 || this.R() < born)) {
        born -= 1;
        const s = P.s - 8 + Math.pow(this.R(), 1.6) * 62; // thicker near the bike, where they show
        const F = frameAt(L, s, this.f);
        const x = (this.R() * 2 - 1) * (F.half + SHOULDER - 0.2); // short of the barriers' faces
        if (L.gaps.some((g) => s > g.s0 && s < g.s1 && Math.abs(x - g.xc) < g.hw)) continue;
        this.v.copy(F.pos).addScaledVector(F.right, x);
        this.v.y += 0.04;
        if (P.deck && Math.abs(s - P.s) < 18) { this.v.copy(P.root.position); this.v.x += (this.R() - 0.5) * 8; this.v.z += (this.R() - 0.5) * 8; }
        this.splash.add(this.v, 0, 0, 0, 0.24 + this.R() * 0.16, SPLASH_LIFE * (0.7 + this.R() * 0.6), 0);
      }
    }
    // drops bursting on everything else: the barrier tops, the wrecks, the bike and the rider
    if (P && L && this.rain > 0.02 && !(o.tunnel > 0.5)) {
      let born = SPLAT_MAX * this.rain / SPLAT_LIFE * dt;
      const near = this.nearWrecks(P);
      while (born > 0 && (born >= 1 || this.R() < born)) {
        born -= 1;
        // (none on the barrier tops: so narrow, the splats there lined up into a white rule)
        if (near.length) { // on a wreck's roof, bonnet or boot: the up-facing skin worked out when it was built
          const h = near[Math.floor(this.R() * near.length)];
          const k = Math.floor(this.R() * (h.wet.length / 3)) * 3;
          this.v.fromArray(h.wet, k).applyMatrix4(h.obj.matrixWorld);
        } else continue;
        this.splat.add(this.v, 0, 0, 0, 0.14 + this.R() * 0.1, SPLAT_LIFE * (0.7 + this.R() * 0.6), 0);
      }
      // on the courier: the drops ride along with the bike, so they live in its own space
      if (P.lean && this.onBike.points.parent !== P.lean) P.lean.add(this.onBike.points);
      let nb = 70 * this.rain * dt / SPLAT_LIFE;
      while (nb > 0 && (nb >= 1 || this.R() < nb)) {
        nb -= 1;
        const spot = BIKE_SPOTS[Math.floor(this.R() * BIKE_SPOTS.length)];
        this.v.set(spot[0] + (this.R() - 0.5) * spot[3], spot[1] + (this.R() - 0.5) * spot[3] * 0.5, spot[2] + (this.R() - 0.5) * spot[3]);
        this.onBike.add(this.v, 0, 0, 0, 0.09 + this.R() * 0.06, SPLAT_LIFE * (0.6 + this.R() * 0.5), 0);
      }
    }
    // where each tyre meets the wet road: little puddles kicked up all round the contact patch,
    // more the faster and wetter it is (TYRE_STYLE picks the look)
    if (P && P.frontPos && this.wet > 0.08 && P.v > 3 && (P.yAir || 0) < 0.05 && !P.hop && !(o.tunnel > 0.5)) this.tyreSplash(P, dt);
    // the back wheel throws up a rooster tail on wet ground
    if (P && this.wet > 0.12 && P.v > 7 && (P.yAir || 0) < 0.05 && !(o.tunnel > 0.5)) {
      let n = P.v * this.wet * dt * 4;
      const F = P.F;
      while (n > 0 && (n >= 1 || this.R() < n)) {
        n -= 1;
        const back = -(2 + P.v * 0.18) * (0.6 + this.R() * 0.6);
        const side = (this.R() - 0.5) * 3.5;
        this.spray.add(P.rearPos,
          F.fwd.x * back + F.right.x * side, 1.5 + this.R() * 3, F.fwd.z * back + F.right.z * side,
          0.05 + this.R() * 0.05, 0.35 + this.R() * 0.3, 12);
      }
    }
    this.splash.update(dt);
    this.spray.update(dt);
    this.splat.update(dt);
    this.onBike.update(dt);
  }

  /** Wrecks from just behind to ahead of the bike (the route's hazards are in order along it). */
  nearWrecks(P) {
    const hz = this.L.hazards, out = this.near || (this.near = []);
    out.length = 0;
    for (const h of hz) {
      if (h.s < P.s - 8) continue;
      if (h.s > P.s + 50) break;
      if (h.wet && h.wet.length && h.obj && h.obj.parent) out.push(h); // built, and in the world now
    }
    return out;
  }

  // ---- lightning: one jagged flat bolt, somewhere ahead and off to a side ----
  buildBolt(scene) {
    const geo = new THREE.BufferGeometry();
    this.boltPos = new Float32Array(128 * 6 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.boltPos, 3).setUsage(THREE.DynamicDrawUsage));
    // vertex colours: a violet outer stroke round a white core, so it reads against the flash too
    this.boltCol = new Float32Array(128 * 6 * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(this.boltCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.bolt = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide, toneMapped: false, depthWrite: false }));
    this.bolt.frustumCulled = false;
    this.bolt.renderOrder = 3;
    this.bolt.visible = true; // drawn once at boot so its shader compiles with the rest; hidden after
    geo.setDrawRange(0, 0);
    scene.add(this.bolt);
  }

  /** Puddle water kicked up round each tyre. Drops get most of the bike's own speed, so they stay
   *  round the wheel for a moment instead of falling straight behind it. */
  tyreSplash(P, dt) {
    const F = P.F, R = this.R, T = TYRE;
    const k = this.wet * Math.min(1, P.v / 22);
    // right under each wheel's hub, on the road (the skid contact points sit off the tyres)
    const hubs = P.wheels && P.wheels.length === 2 ? P.wheels : null;
    for (let w = 0; w < 2; w++) {
      const at = this.v2;
      if (hubs) { hubs[w].obj.getWorldPosition(at); at.y = (w ? P.rearPos : P.frontPos).y; } else at.copy(w ? P.rearPos : P.frontPos);
      let n = T.rate * k * dt;
      while (n > 0 && (n >= 1 || R() < n)) {
        n -= 1;
        // a point round the contact patch, longer along the tyre than across it
        const ang = R() * Math.PI * 2, ox = Math.sin(ang), oz = Math.cos(ang), r0 = T.r0 * Math.sqrt(R());
        this.v.copy(at).addScaledVector(F.right, ox * r0).addScaledVector(F.fwd, oz * r0 * 1.3);
        const out = T.out * (0.4 + R() * 0.8), carry = P.v * (T.carry + (R() - 0.5) * 0.04);
        // the drops are stepped once this frame after they spawn: start them a step back so they
        // first show at the tyre, not a frame's travel ahead of it
        this.v.addScaledVector(F.fwd, -carry * dt);
        this.spray.add(this.v, F.right.x * ox * out + F.fwd.x * (oz * out + carry), T.up * (0.6 + R() * 0.7),
          F.right.z * ox * out + F.fwd.z * (oz * out + carry), T.size * (0.7 + R() * 0.6), T.life * (0.7 + R() * 0.6), 12);
        if (R() < T.rings) {
          this.v.copy(at).addScaledVector(F.right, (R() - 0.5) * 0.3).addScaledVector(F.fwd, (R() - 0.5) * 0.4);
          this.splash.add(this.v, 0, 0, 0, 0.16 + R() * 0.1, 0.16 + R() * 0.08, 0);
        }
      }
    }
  }

  strike(P, cam, look) {
    this.boltT = 0.45;
    this.strikes = (this.strikes || 0) + 1; // the thunder follows each one
    const L = this.L;
    if (!L || !cam) return;
    const R = this.R;
    // in the chase view (which looks down, so a strike has to land on the ground in front of it): past the road the camera looks at
    const at = look || P.root.position;
    const fwd = at.clone().sub(cam.position).setY(0).normalize();
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const base = at.clone().addScaledVector(fwd, 6 + R() * 22).addScaledVector(side, (R() * 2 - 1) * 12);
    const pts = [];
    let p = base.clone().setY(base.y + BOLT_H);
    const main = [];
    for (let i = 0; i <= 12; i++) {
      main.push(p.clone());
      p = p.clone().add(new THREE.Vector3((R() - 0.5) * 12, -BOLT_H / 12, (R() - 0.5) * 12));
    }
    main[12].copy(base);
    const cols = [];
    const ribbon = (line, w0, col) => {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i], b = line[i + 1];
        const wa = w0 * (1 - i / line.length * 0.5), wb = w0 * (1 - (i + 1) / line.length * 0.5);
        const q = [a.clone().addScaledVector(side, -wa), a.clone().addScaledVector(side, wa), b.clone().addScaledVector(side, wb), b.clone().addScaledVector(side, -wb)];
        for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) { pts.push(v.x, v.y, v.z); cols.push(...col); }
      }
    };
    const forks = [];
    for (let f = 0; f < 2; f++) {
      const i0 = 2 + Math.floor(R() * 6);
      const fork = [main[i0].clone()];
      const dir = new THREE.Vector3((R() - 0.5) * 2, -1, (R() - 0.5) * 2).normalize();
      for (let i = 0; i < 4; i++) fork.push(fork[i].clone().addScaledVector(dir, 8 + R() * 8).add(new THREE.Vector3((R() - 0.5) * 6, 0, (R() - 0.5) * 6)));
      forks.push(fork);
    }
    // outer strokes first, the white cores drawn over them
    ribbon(main, 1.05, BOLT_EDGE);
    for (const f of forks) ribbon(f, 0.48, BOLT_EDGE);
    ribbon(main, 0.36, BOLT_CORE);
    for (const f of forks) ribbon(f, 0.16, BOLT_CORE);
    // where it lands: a ring of splashes and a burst of spray
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, r = 1 + R() * 4;
      this.v.set(base.x + Math.cos(a) * r, base.y + 0.05, base.z + Math.sin(a) * r);
      this.splash.add(this.v, 0, 0, 0, 0.5 + R() * 0.4, 0.4 + R() * 0.3, 0);
      this.spray.add(base, Math.cos(a) * (3 + R() * 5), 4 + R() * 6, Math.sin(a) * (3 + R() * 5), 0.12, 0.6 + R() * 0.4, 12);
    }
    this.boltPos.fill(0);
    this.boltPos.set(pts.slice(0, this.boltPos.length));
    this.boltCol.set(cols.slice(0, this.boltCol.length));
    const g = this.bolt.geometry;
    g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
    g.setDrawRange(0, Math.min(pts.length, this.boltPos.length) / 3);
  }

  /** Under the pause menu and on the title screen, nothing new is born, so it all clears away. */
  idle(dt) { this.splash.update(dt); this.spray.update(dt); this.splat.update(dt); this.onBike.update(dt); }
}

/**
 * Fat square pixels on the ground or in the air: splashes (a pixel ring that opens out, with a
 * drop kicked up in the middle) and spray (single drops). Sizes in metres, like the sparks.
 */
class PixelDrops {
  constructor(scene, n, kind) {
    this.n = n;
    this.next = 0;
    this.live = 0;
    this.kind = kind;
    this.pos = new Float32Array(n * 3).fill(-1e4);
    this.vel = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.age = new Float32Array(n); // 0..1 through its life
    this.max = new Float32Array(n);
    this.grav = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAge = new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('psize', this.aSize);
    geo.setAttribute('age', this.aAge);
    const splash = kind === 'splash';
    const mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 500 }, uCol: { value: new THREE.Color(0.82, 0.87, 0.94) } },
      vertexShader: /* glsl */ `uniform float scale; attribute float psize; attribute float age; varying float vAge; varying float vFade;
        void main() { vAge = age; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // like the falling streaks: strongest close by, thinning out evenly down the road
          float g = 1.0 - clamp((-mv.z - ${RAIN_NEAR.toFixed(1)}) / ${(RAIN_FAR - RAIN_NEAR).toFixed(1)}, 0.0, 1.0);
          vFade = g * g;
          gl_PointSize = psize > 0.0 ? max(1.0, floor(psize * scale / -mv.z)) : 0.0;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: kind === 'splat' ? /* glsl */ `uniform vec3 uCol; varying float vAge;
        void main() {
          // 8x8 pixel art: a drop bursting, a blob in the middle and droplets thrown out round it
          vec2 q = (floor(gl_PointCoord * 8.0) + 0.5) / 8.0 - 0.5;
          float r = length(q), a = atan(q.y, q.x);
          float blob = step(r, 0.16 - 0.1 * vAge);
          float out_ = 0.12 + 0.3 * vAge;
          float drops = step(abs(r - out_), 0.07) * step(0.6, cos(a * 5.0 + 1.3));
          if (max(blob, drops) < 0.5) discard;
          gl_FragColor = vec4(uCol * 1.1, 0.8 * (1.0 - vAge * 0.7));
        }` : splash ? /* glsl */ `uniform vec3 uCol; varying float vAge; varying float vFade;
        void main() {
          // 8x8 pixel art: a squashed ring opening out, and a drop thrown up from the middle
          vec2 q = (floor(gl_PointCoord * 8.0) + 0.5) / 8.0 - 0.5;
          vec2 e = vec2(q.x, (q.y - 0.18) * 2.4);
          float r = length(e), R = 0.08 + 0.36 * vAge;
          float ring = step(abs(r - R), 0.07);
          float drop = step(abs(q.x), 0.07) * step(abs(q.y + 0.05 + 0.25 * sin(vAge * 3.1)), 0.07) * step(vAge, 0.7);
          float a = max(ring * (1.0 - vAge), drop);
          if (a < 0.5) discard;
          gl_FragColor = vec4(uCol, 0.75 * (1.0 - vAge * 0.6) * vFade * ${RAIN_OPACITY.toFixed(2)});
        }` : /* glsl */ `uniform vec3 uCol; varying float vAge;
        void main() { gl_FragColor = vec4(uCol * 0.92, 0.7 * (1.0 - vAge)); }`,
      transparent: true, depthWrite: false,
    });
    this.mat = mat;
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    const v2 = new THREE.Vector2();
    this.points.onBeforeRender = (renderer, sc, cam) => {
      mat.uniforms.scale.value = (renderer.psxPass ? renderer.psxPass.bufferSize(v2) : renderer.getDrawingBufferSize(v2)).y / 2 / Math.tan((cam.fov || 60) * Math.PI / 360);
    };
    scene.add(this.points);
  }

  add(p, vx, vy, vz, size, max, grav) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.size[i] = size;
    this.age[i] = 0;
    this.max[i] = max;
    this.grav[i] = grav;
    this.live = this.n;
  }

  clear() {
    this.size.fill(0);
    this.pos.fill(-1e4);
    this.live = 1;
    this.update(0);
  }

  update(dt) {
    if (!this.live) return;
    let live = 0;
    const { pos, vel, size, age, max, grav } = this;
    for (let i = 0; i < this.n; i++) {
      if (!size[i]) continue;
      age[i] += dt / max[i];
      if (age[i] >= 1) { size[i] = 0; pos[i * 3 + 1] = -1e4; continue; }
      live++;
      vel[i * 3 + 1] -= grav[i] * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
    }
    this.live = live;
    this.aPos.needsUpdate = this.aSize.needsUpdate = this.aAge.needsUpdate = true;
  }
}
