// Sound effects in the PS1 manner: every sound is a short sample made in code at boot, at 22 kHz,
// put through the PS1 sound chip's 4-bit ADPCM (which gives it its grain), and played back pitched by
// its playback rate, the way the PS1 did it. Engines, tyres, the scrape, drone fans, rain and wind are
// loops whose pitch and level follow the game every frame; the rest are one-shots, some in a few
// variants. One reverb (the PS1 had one too) swells in tunnels.

import { mulberry32 } from './rng.js';
import { GEARS } from './player.js';

const SR = 22050; // Hz, the samples' rate
const PITCH = 0.75; // every sound plays this much lower than it was made (TUNE.all scales it live)
// Sounds out in the world (drones, other riders, fires, blasts, the crossed towers) are heard from the
// rider, panned by the way the camera faces: at their mix level REF_D away, louder closer (no louder
// than at NEAR_D), falling off with distance as 1/d^ROLLOFF, and gone by FAR
const REF_D = 14; // m
const NEAR_D = 8; // m: closer than this gets no louder (so up to (REF_D / NEAR_D)^ROLLOFF, 1.65x, right on top of you)
const ROLLOFF = 0.9; // 1 = plain 1/d; under 1, a long gentle fade
const FAR = 450; // m: past this, nothing
const FADE_POW = 1.5; // and it eases out to nothing by FAR as (1 - d / FAR)^FADE_POW, so there's no edge
const EAR_Y = 1.2; // m: the rider's head over the bike's root
// Doppler on every sound out in the world (drone fans, other riders' engines, fires, blasts, beeps, the
// rival's taunt, the crossed towers): one closing on the rider plays higher and one pulling away lower,
// by c / (c + its closing speed), so a drone you pass under drops in pitch as it falls behind
const SOUND_C = 343; // m/s
const DOPPLER = 3.2; // closing in, closing speeds count this many times over, so the shift is heard over the engine (1.6, then doubled)
const DOPPLER_BACK = 12; // pulling away they count far more, so what's left behind at speed drops right down (to 0.36x at 50 m/s)
const DOP_T = 0.12; // s: smoothing of each source's closing speed, and of the rider's own speed
const DOP_RANGE = [0.3, 2.2]; // the shift never goes past these
const dopK = (vr) => Math.max(DOP_RANGE[0], Math.min(DOP_RANGE[1], SOUND_C / (SOUND_C + vr * (vr > 0 ? DOPPLER_BACK : DOPPLER))));
// the crossed towers are huge and their rumble carries: their level REF_D is XT_REF, falling off gentler, heard to XT_FAR
const XT_REF = 30, XT_ROLL = 0.8, XT_FAR = 700; // m, -, m
// revving on the line before a race: the revs climb this fast (per s) to the limiter while the gas is held
const REV_RISE = 14;
// the bike's own crashes and bumps (into wrecks, other riders, debris) over MIX.bash
const HIT_LOUD = 2;
// how loud each sound sits in the mix (0..1, before the SFX slider); the desktop mixer (main.js) changes it live
// the owner's mix (the sound mixer's `sfx mix` copy), plus the crossed towers coming down (tower*): their
// groan, steel bending, beams snapping, and the crash on landing, each on its own row
export const MIX = {
  engine: 0.75, tyre: 0.59, scrape: 0.4, bash: 0.42, debris: 0.79, land: 0.78, shift: 0.9,
  drone: 0.48, rival: 0.44, beep: 0.34, crasher: 0.75, boom: 0.8, thunder: 0.87, rain: 0.75,
  wind: 0.67, rush: 0.81, spray: 0.34, thief: 0.45, ui: 0.21, boost: 1.1, flame: 0.73, fall: 1.59,
  rivalHit: 0.9, taunt: 0.63, riders: 0.29, count: 0.18, finish: 0.31, coin: 0.4, fire: 0.97,
  cave: 0.92, drip: 0.82, slam: 0.71, clock: 0.21,
  towerGroan: 1.2, towerBend: 1.2, towerSnap: 1.2, towerCrash: 1.2,
};
// each sound's pitch over PITCH, by its MIX name (1 = as made); `all` moves everything. The owner's pitches:
export const TUNE = Object.fromEntries(['all', ...Object.keys(MIX)].map((k) => [k, 1]));
Object.assign(TUNE, { engine: 0.63, tyre: 1.1, scrape: 1.25, bash: 0.73, debris: 1.6, land: 1.1, shift: 1.64, drone: 1.53, rival: 1.76, beep: 0.8, thunder: 1.75, boost: 1.51, flame: 2, fall: 1.54, rivalHit: 1.63, taunt: 0.89, riders: 0.8, slam: 2, clock: 0.8 });
export const TUNE_DEFAULT = { ...TUNE };
export const MIX_DEFAULT = { ...MIX };
const tune = (k) => TUNE.all * (TUNE[k] ?? 1);
// which MIX name each one-shot sample answers to, where it isn't its own
const KEY_OF = {
  bashHeavy: 'bash', bashLight: 'bash', hover: 'thief', latched: 'thief', tug: 'thief', stolen: 'thief', recovered: 'thief',
  shook: 'thief', lost: 'thief', countGo: 'count', deliver: 'finish', boostOn: 'boost', respawn: 'fall',
  bone: 'debris', glass: 'debris', tin: 'debris', wood: 'debris', rock: 'debris', soft: 'debris',
  click: 'ui', tick: 'ui', select: 'ui', back: 'ui', go: 'ui', groan: 'towerGroan', bend: 'towerBend', snap: 'towerSnap',
  collapse: 'towerCrash',
};
// a sample to audition each MIX name with in the mixer
export const SAMPLE_OF = {
  engine: 'engHi', tyre: 'tyre', scrape: 'scrape', bash: 'bashHeavy', debris: 'rock', land: 'land', shift: 'shift',
  drone: 'fan', rival: 'fan', beep: 'beep', crasher: 'fan', boom: 'boom', thunder: 'thunder', rain: 'rain', wind: 'wind',
  rush: 'wind', spray: 'spray', thief: 'thief', ui: 'select', boost: 'boostOn', flame: 'flame', fall: 'fall',
  rivalHit: 'rivalHit', taunt: 'taunt', riders: 'engLo', count: 'count', finish: 'finish', coin: 'coin', fire: 'fire',
  cave: 'wind', drip: 'drip', slam: 'land', clock: 'clock',
  towerGroan: 'groan', towerBend: 'bend', towerSnap: 'snap', towerCrash: 'collapse',
};
const ECHO_S = 0.19, ECHO_FB = 0.42; // s between a tunnel's echoes, and how much of each comes back
const TUNNEL_REV = 1.1; // the reverb's return under a tunnel roof (0.25 in the open)
const FIRE_R = 45; // m: burning wrecks are heard from this close
const DRIP_EVERY = [0.6, 2.2]; // s between drips in a tunnel
const TAUNT_COOL = 8; // s: the rival's taunt at most this often
const CLOCK_WARN = 10; // s left on the clock when it starts ticking (twice a second under 5)
const BIG_AIR = 0.55; // s in the air that makes a landing a slam
// engine: Hz of the firing pulses at idle and at the limiter, and the limiter's chop
const IDLE_HZ = 24, RED_HZ = 250, LIMIT_HZ = 17;
const LIMIT_LEVEL = 0.55; // the engine's level on the limiter, against the rest of its range (the rest was made louder twice, the limiter not)
const AIR_REV = 0.12; // s in the air before the engine bounces off the limiter

// ---------------- sample making ----------------

/** The PS1 SPU's ADPCM: 28-sample blocks, each with one of five predictors and a shift, 4 bits a sample. */
const FILT = [[0, 0], [60 / 64, 0], [115 / 64, -52 / 64], [98 / 64, -55 / 64], [122 / 64, -60 / 64]];
function adpcm(x) {
  const out = new Float32Array(x.length);
  let s1 = 0, s2 = 0;
  for (let b = 0; b < x.length; b += 28) {
    const n = Math.min(28, x.length - b);
    let best = Infinity, bf = 0, bsh = 0;
    for (let f = 0; f < 5; f++) {
      const [k1, k2] = FILT[f];
      let p1 = s1, p2 = s2, peak = 0;
      for (let i = 0; i < n; i++) { const v = x[b + i] * 32767; peak = Math.max(peak, Math.abs(v - k1 * p1 - k2 * p2)); p2 = p1; p1 = v; }
      let sh = 0;
      while (sh < 12 && peak / (1 << sh) > 7) sh++;
      let q1 = s1, q2 = s2, err = 0;
      for (let i = 0; i < n; i++) {
        const v = x[b + i] * 32767, pred = k1 * q1 + k2 * q2;
        const c = Math.max(-8, Math.min(7, Math.round((v - pred) / (1 << sh))));
        const y = Math.max(-32768, Math.min(32767, pred + c * (1 << sh)));
        err += (y - v) ** 2; q2 = q1; q1 = y;
      }
      if (err < best) { best = err; bf = f; bsh = sh; }
    }
    // encode again with the winner, keeping what it decodes to
    const [k1, k2] = FILT[bf];
    let q1 = s1, q2 = s2;
    for (let i = 0; i < n; i++) {
      const v = x[b + i] * 32767, pred = k1 * q1 + k2 * q2;
      const c = Math.max(-8, Math.min(7, Math.round((v - pred) / (1 << bsh))));
      const y = Math.max(-32768, Math.min(32767, pred + c * (1 << bsh)));
      q2 = q1; q1 = y;
      out[b + i] = y / 32768;
    }
    s1 = q1; s2 = q2;
  }
  return out;
}

const R = mulberry32(0x50c0);
const noise = () => R() * 2 - 1;
const TAU = Math.PI * 2;
const arr = (sec) => new Float32Array(Math.round(sec * SR));
/** One-pole low-pass, in place (cutoff in Hz, or a function of the sample index). */
function lp(x, fc, passes = 1) {
  for (let p = 0; p < passes; p++) {
    let y = 0;
    for (let i = 0; i < x.length; i++) {
      const c = typeof fc === 'function' ? fc(i) : fc;
      y += (1 - Math.exp(-TAU * c / SR)) * (x[i] - y);
      x[i] = y;
    }
  }
  return x;
}
function hp(x, fc) {
  const l = lp(Float32Array.from(x), fc);
  for (let i = 0; i < x.length; i++) x[i] -= l[i];
  return x;
}
/** Two-pole band-pass (RBJ), in place. */
function bp(x, f, q) {
  const w = TAU * f / SR, al = Math.sin(w) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}
const sat = (x, k) => { for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k); return x; };
/** Struck metal or wood: a few inharmonic partials, each dying away at its own rate. */
function partials(x, t0, f0, ratios, amps, decays, a = 1) {
  const i0 = Math.round(t0 * SR);
  for (let i = i0; i < x.length; i++) {
    const t = (i - i0) / SR;
    let v = 0;
    for (let k = 0; k < ratios.length; k++) v += amps[k] * Math.exp(-t * decays[k]) * Math.sin(TAU * f0 * ratios[k] * t + k);
    x[i] += v * a;
  }
  return x;
}
function burst(x, t0, dur, decay, a = 1) {
  const i0 = Math.round(t0 * SR), n = Math.round(dur * SR);
  for (let i = 0; i < n && i0 + i < x.length; i++) x[i0 + i] += noise() * Math.exp(-i / SR * decay) * a;
  return x;
}
function tone(x, t0, dur, f, { wave = 'sq', a = 1, f1 = f, vib = 0, vibHz = 0 } = {}) {
  const i0 = Math.round(t0 * SR), n = Math.round(dur * SR);
  let ph = 0;
  for (let i = 0; i < n && i0 + i < x.length; i++) {
    const t = i / n, fr = f * Math.pow(f1 / f, t) * (1 + vib * Math.sin(TAU * vibHz * i / SR));
    ph += fr / SR;
    const p = ph % 1;
    const v = wave === 'sq' ? (p < 0.5 ? 1 : -1) : wave === 'saw' ? 2 * p - 1 : wave === 'tri' ? 1 - 4 * Math.abs(p - 0.5) : Math.sin(TAU * p);
    const env = Math.min(1, i / (0.003 * SR), (n - i) / (0.006 * SR));
    x[i0 + i] += v * env * a;
  }
  return x;
}
/** A loop with no seam: the tail is faded into the head. */
function loopify(x, fade = 0.08) {
  const f = Math.round(fade * SR), n = x.length - f, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = x[i];
  for (let i = 0; i < f; i++) out[i] = x[i] * (i / f) + x[n + i] * (1 - i / f);
  return out;
}
function norm(x, peak = 0.9) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}

/**
 * An engine loop: `cycles` firing cycles of a V-twin (two uneven pops a cycle) at f0 Hz, each pop a
 * ringing exhaust note and a puff of noise, written round the loop so it has no seam.
 */
function engine(f0, ring, cycles = 32) {
  const P = Math.round(SR / f0), n = P * cycles, x = new Float32Array(n);
  for (let c = 0; c < cycles; c++) {
    for (const [ph, amp] of [[0, 1], [0.375, 0.8]]) {
      const a = amp * (0.85 + R() * 0.3), t0 = Math.round(c * P + ph * P);
      for (let i = 0; i < P * 0.9; i++) {
        const t = i / SR;
        x[(t0 + i) % n] += a * (Math.exp(-t * ring * 0.35) * Math.sin(TAU * ring * t) * 0.8 + noise() * Math.exp(-t * ring * 0.7) * 0.45);
      }
    }
  }
  // the low-pass runs twice round so it starts the loop already settled
  const y = new Float32Array(n * 2);
  y.set(x); y.set(x, n);
  lp(y, ring * 3.5);
  return sat(norm(y.subarray(n)), 1.6);
}

function make() {
  const S = {};
  S.engLo = engine(30, 150);
  S.engHi = engine(90, 380);

  // tyre squeal: a wavering tone over a hiss, whole cycles of every wobble in the loop
  let x = arr(1.5);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const ph = 1150 * t - 0.04 * 1150 / (TAU * 5.333) * Math.cos(TAU * 5.333 * t) - 0.02 * 1150 / (TAU * 12.667) * Math.cos(TAU * 12.667 * t);
    x[i] = Math.sin(TAU * ph) * 0.6 + Math.sin(TAU * ph * 2.01) * 0.2;
  }
  let h = bp(Float32Array.from({ length: x.length + Math.round(0.08 * SR) }, noise), 1250, 6);
  h = loopify(h);
  for (let i = 0; i < x.length; i++) x[i] = x[i] * (0.75 + 0.25 * Math.sin(TAU * 8 * i / SR / 1.5 * 1.5)) + h[i] * 1.5;
  S.tyre = norm(x);

  // metal scraping along a barrier: a rasping grind with a ring in it
  x = Float32Array.from({ length: Math.round(1.28 * SR) }, noise);
  bp(x, 2400, 1.2);
  for (let i = 0; i < x.length; i++) x[i] *= 0.55 + 0.45 * Math.sign(Math.sin(TAU * 37 * i / SR)) * (0.6 + 0.4 * Math.sin(TAU * 3 * i / SR));
  partials(x, 0, 1830, [1, 1.48, 2.21], [0.05, 0.04, 0.03], [0.3, 0.4, 0.5]);
  S.scrape = norm(loopify(x));

  // drone fan: the blades' buzz (whole periods in the loop) and a hiss
  const BP = 180; // samples per blade pass (122.5 Hz)
  x = new Float32Array(BP * 98);
  for (let i = 0; i < x.length; i++) {
    const p = (i % BP) / BP, t = i / SR;
    x[i] = ((2 * p - 1) * 0.5 + Math.sin(TAU * 2 * p) * 0.3 + Math.sin(TAU * 5 * p) * 0.12) * (0.75 + 0.25 * Math.sin(TAU * 2.5 * t));
  }
  h = loopify(hp(Float32Array.from({ length: x.length + Math.round(0.08 * SR) }, noise), 1500));
  for (let i = 0; i < x.length; i++) x[i] += h[i] * 0.25;
  S.fan = norm(lp(x, 2500));

  // rain: a hiss full of drops
  x = Float32Array.from({ length: Math.round(2.08 * SR) }, () => noise() * 0.4);
  lp(hp(x, 500), 5500);
  for (let k = 0; k < 900; k++) burst(x, R() * 2.07, 0.004, 900, (R() ** 2) * 1.6);
  S.rain = norm(loopify(x));
  // wind: a low roar that swells, with a faint whistle
  x = Float32Array.from({ length: Math.round(4.08 * SR) }, noise);
  const wh = bp(Float32Array.from(x), 700, 9);
  lp(x, 380, 2);
  for (let i = 0; i < x.length; i++) x[i] = x[i] * 3 * (0.65 + 0.35 * Math.sin(TAU * 0.5 * i / SR)) + wh[i] * 0.25;
  S.wind = norm(loopify(x));
  // tyres on a wet road
  x = Float32Array.from({ length: Math.round(1.08 * SR) }, noise);
  hp(x, 2200);
  for (let i = 0; i < x.length; i++) x[i] *= 0.7 + 0.3 * R();
  S.spray = norm(loopify(x));

  // ---- one-shots ----
  const bash = (f0, dur, heavy) => {
    const y = arr(dur);
    // the thud: a body blow that drops in pitch, and a dull whump of air under it
    let ph = 0;
    for (let i = 0; i < y.length; i++) {
      const t = i / SR;
      ph += (heavy ? 38 + 80 * Math.exp(-t * 18) : 52 + 90 * Math.exp(-t * 24)) / SR;
      y[i] += Math.sin(TAU * ph) * Math.exp(-t * (heavy ? 7 : 12)) * (heavy ? 2.2 : 1.5);
    }
    const whump = lp(Float32Array.from({ length: Math.round(0.25 * SR) }, (_, i) => noise() * Math.exp(-i / SR * 18)), 220, 2);
    for (let i = 0; i < whump.length; i++) y[i] += whump[i] * (heavy ? 9 : 6);
    burst(y, 0, 0.04, heavy ? 60 : 80, 0.5);
    partials(y, 0.002, f0, [1, 2.32, 4.25, 6.63, 9.38], [1, 0.7, 0.5, 0.35, 0.25], heavy ? [7, 9, 12, 16, 20] : [14, 17, 22, 28, 34], heavy ? 0.28 : 0.3);
    if (heavy) burst(y, 0.07 + R() * 0.05, 0.05, 60, 0.4); // a second knock as it settles
    return norm(sat(lp(y, 6000), 1.8));
  };
  S.bashHeavy = [195, 232, 268].map((f) => bash(f, 0.75, true));
  S.bashLight = [420, 505, 590].map((f) => bash(f, 0.4, false));
  x = arr(0.32);
  { let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / SR; ph += (42 + 60 * Math.exp(-t * 20)) / SR; x[i] = Math.sin(TAU * ph) * Math.exp(-t * 11) * 1.4; } }
  partials(x, 0.004, 310, [1, 2.7], [0.3, 0.15], [30, 40]);
  burst(x, 0, 0.02, 120, 0.3);
  S.land = norm(x);
  x = arr(0.14);
  burst(x, 0, 0.006, 600, 0.8);
  partials(x, 0.004, 175, [1, 2.4, 3.9], [0.7, 0.4, 0.2], [38, 50, 60]);
  burst(x, 0.05, 0.05, 50, 0.35); // the pop out of the pipe as the throttle comes back
  S.shift = norm(lp(x, 4000));

  // a drone going up: a roar closing down from bright to dull, a falling boom, crackle
  S.boom = [0, 1].map(() => {
    const y = Float32Array.from({ length: Math.round(2.2 * SR) }, (_, i) => noise() * Math.min(1, i / (0.004 * SR)) * Math.exp(-i / SR * 1.6));
    lp(y, (i) => 140 + 5200 * Math.exp(-i / SR * 2.6));
    let ph = 0;
    for (let i = 0; i < y.length; i++) { const t = i / SR; ph += (30 + 55 * Math.exp(-t * 3)) / SR; y[i] += Math.sin(TAU * ph) * Math.exp(-t * 2.2) * 1.1; }
    for (let k = 0; k < 60; k++) { const t = R() ** 1.6 * 1.4; burst(y, t, 0.01, 400, (1 - t / 1.4) * 0.8); }
    return norm(sat(y, 2.2));
  });
  // thunder: the crack of a near strike and the rumble rolling after it
  S.thunder = [0, 1].map(() => {
    const y = Float32Array.from({ length: Math.round(4.6 * SR) }, noise);
    const crack = hp(Float32Array.from(y), 1400);
    lp(y, 110, 2);
    const bumps = Array.from({ length: 5 }, () => [0.15 + R() * 3.4, 0.25 + R() * 0.6, 0.4 + R() * 0.6]);
    for (let i = 0; i < y.length; i++) {
      const t = i / SR;
      let e = 0;
      for (const [c, w, a] of bumps) e += a * Math.exp(-(((t - c) / w) ** 2));
      y[i] = y[i] * 14 * (e + 0.6 * Math.exp(-t * 1.2)) * Math.min(1, (4.6 - t) / 0.5) + crack[i] * Math.exp(-t * 10) * 0.9;
    }
    return norm(sat(y, 1.5));
  });

  // a crossed tower coming down (World.updateCrossed): its frame groaning as it shakes and tips, deep
  // creaks and pops over a low rumble, the pitch sagging as it goes
  S.groan = [0, 1].map(() => {
    const len = 3.4, y = arr(len), rum = lp(Float32Array.from(y, noise), 90, 2);
    let ph = 0;
    for (let i = 0; i < y.length; i++) {
      const t = i / SR, e = Math.min(1, t / 0.4) * Math.min(1, (len - t) / 0.6);
      ph += (52 - 16 * t / len + Math.sin(TAU * 5.5 * t) * 2) / SR;
      const saw = (ph % 1) * 2 - 1;
      y[i] = (rum[i] * 9 + saw * 0.35) * e;
    }
    // steel creaking: short ringing groans in the mids
    for (let k = 0; k < 9; k++) { const t0 = 0.2 + R() * (len - 0.8); partials(y, t0, 180 + R() * 260, [1, 1.52, 2.7], [0.5, 0.3, 0.15], [5, 7, 9], 0.6); }
    // concrete popping
    for (let k = 0; k < 22; k++) burst(y, R() * len, 0.008, 700, 0.3 + R() * 0.4);
    return norm(sat(lp(y, 2400), 1.6));
  });
  // ... and landing: a huge crash, the sub thump of it, the rumble rolling on, then the clatter of
  // everything that broke off coming down
  S.collapse = [0, 1].map(() => {
    const len = 4.8, y = Float32Array.from({ length: Math.round(len * SR) }, noise);
    const roll = lp(Float32Array.from(y), 120, 2);
    for (let i = 0; i < y.length; i++) y[i] *= Math.min(1, i / (0.003 * SR)) * Math.exp(-i / SR * 2.2);
    lp(y, (i) => 180 + 7000 * Math.exp(-i / SR * 3));
    let ph = 0;
    const bumps = Array.from({ length: 4 }, () => [0.4 + R() * 2.6, 0.3 + R() * 0.5, 0.3 + R() * 0.5]);
    for (let i = 0; i < y.length; i++) {
      const t = i / SR;
      ph += (42 * Math.exp(-t * 1.5) + 24) / SR;
      let e = 0.9 * Math.exp(-t * 0.9);
      for (const [c, w, a] of bumps) e += a * Math.exp(-(((t - c) / w) ** 2));
      y[i] += Math.sin(TAU * ph) * Math.exp(-t * 1.8) * 1.3 + roll[i] * 10 * e * Math.min(1, (len - t) / 0.8);
    }
    for (let k = 0; k < 90; k++) { const t = 0.15 + R() ** 1.4 * 2.8; burst(y, t, 0.006 + R() * 0.02, 300 + R() * 500, (1 - t / 3.2) * (0.4 + R() * 0.6)); }
    for (let k = 0; k < 14; k++) { const t = 0.2 + R() * 2; partials(y, t, 2200 + R() * 2500, [1, 1.7, 2.9], [0.3, 0.2, 0.1], [40, 50, 60], 0.35); }
    return norm(sat(y, 2));
  });

  // a steel beam bending under the load: a metal bar's ringing modes (1 : 2.76 : 5.4 : 8.9) sagging in
  // pitch, juddering as it sticks and slips, with gritty friction riding on the judder
  S.bend = [0, 1].map(() => {
    const len = 2.6, y = arr(len), grit = bp(Float32Array.from(y, noise), 1300 + R() * 500, 4);
    const f0 = 120 + R() * 50, f1 = f0 * (0.62 + R() * 0.1), modes = [1, 2.76, 5.4, 8.9], amps = [1, 0.6, 0.35, 0.18];
    const ph = modes.map(() => R());
    let jp = 0, jr = 18 + R() * 8;
    for (let i = 0; i < y.length; i++) {
      const t = i / SR, u = t / len, f = f0 * Math.pow(f1 / f0, u * u);
      jp += (jr + 9 * Math.sin(TAU * 0.7 * t) + (R() - 0.5) * 30) / SR;
      const jud = 0.25 + 0.75 * (1 - (jp % 1)) ** 3;
      const env = Math.min(1, t / 0.25) * Math.min(1, (len - t) / 0.35) * (0.6 + 0.4 * u);
      let v = 0;
      for (let k = 0; k < 4; k++) { ph[k] += f * modes[k] / SR; v += amps[k] * Math.sin(TAU * ph[k]); }
      y[i] = (v * 0.55 + grit[i] * 2.5) * jud * env;
    }
    return norm(sat(y, 1.8));
  });
  // ... and snapping: a sharp crack, the beam ringing off it, a thud under it
  S.snap = [0, 1, 2].map(() => {
    const y = arr(1);
    burst(y, 0, 0.012, 250, 1.4);
    hp(y, 900);
    const f = 520 + R() * 380;
    partials(y, 0.002, f, [1, 2.76, 5.4, 8.9], [0.9, 0.55, 0.3, 0.15], [7, 10, 14, 18], 0.8);
    partials(y, 0, 55 + R() * 20, [1, 1.5], [1, 0.4], [14, 18], 0.9);
    for (let k = 0; k < 5; k++) burst(y, 0.02 + R() * 0.25, 0.006, 600, 0.3 + R() * 0.4);
    return norm(sat(y, 2.4));
  });

  // the crasher's timer, beeping faster as it falls
  S.beep = norm(tone(arr(0.07), 0, 0.07, 1600));
  // thief drones
  S.thief = norm(tone(arr(0.5), 0, 0.5, 660, { wave: 'tri', vib: 0.06, vibHz: 12 })); // one comes for you
  x = tone(arr(0.5), 0, 0.5, 260, { wave: 'saw', f1: 620 });
  for (let i = 0; i < x.length; i++) x[i] *= 0.6 + 0.4 * Math.sign(Math.sin(TAU * 30 * i / SR));
  S.hover = norm(lp(x, 3000)); // the claw opening as it drops to the box
  x = arr(0.3);
  burst(x, 0, 0.008, 500, 1);
  partials(x, 0.01, 820, [1, 2.32, 4.25], [1, 0.6, 0.4], [18, 24, 30], 0.6);
  S.latched = norm(x); // the claw clamps on
  S.tug = norm(lp(tone(arr(0.35), 0, 0.35, 95, { wave: 'saw', vib: 0.05, vibHz: 6 }), 800)); // it strains against the bike
  S.stolen = norm(tone(arr(0.7), 0, 0.7, 900, { f1: 180, vib: 0.04, vibHz: 18 })); // away with the box
  x = arr(0.36);
  [523, 659, 784, 1047].forEach((f, k) => tone(x, k * 0.075, 0.08, f));
  S.recovered = norm(x); // the box back on the rack
  x = Float32Array.from({ length: Math.round(0.5 * SR) }, (_, i) => noise() * Math.sin(Math.PI * i / (0.5 * SR)));
  for (let k = 0; k < 4; k++) bp(x, 1800 - k * 300, 2);
  S.shook = norm(x); // shaken off
  x = arr(0.55);
  tone(x, 0, 0.25, 220, { vib: 0.03, vibHz: 9 }); tone(x, 0.27, 0.28, 165, { vib: 0.03, vibHz: 9 });
  S.lost = norm(lp(x, 2500));

  // junk under the wheels
  const knock = (fs, decay, hits, noiseA) => {
    const y = arr(0.25);
    for (let k = 0; k < hits; k++) {
      const t = k ? R() * 0.07 : 0, a = k ? 0.4 + R() * 0.4 : 1;
      partials(y, t, fs[0] * (0.9 + R() * 0.2), fs.map((f) => f / fs[0]), fs.map((_, j) => 1 / (j + 1)), fs.map((_, j) => decay * (1 + j * 0.3)), a);
      burst(y, t, 0.008, 400, noiseA * a);
    }
    return norm(y);
  };
  S.bone = [0, 1].map(() => knock([880, 1420, 2330], 45, 3, 0.5));
  S.wood = [0, 1].map(() => knock([420, 870, 1260], 32, 2, 0.6));
  S.tin = [0, 1].map(() => knock([1080, 1890, 2950, 4100], 16, 3, 0.4));
  S.glass = [0, 1].map(() => knock([2500, 3900, 5400], 14, 2, 0.3));
  S.soft = [0, 1].map(() => {
    const y = Float32Array.from({ length: Math.round(0.2 * SR) }, (_, i) => noise() * Math.exp(-i / SR * 22));
    return norm(lp(y, 900));
  });
  S.rock = [0, 1].map(() => {
    const y = arr(0.25);
    for (let k = 0; k < 7; k++) burst(y, R() * 0.12, 0.03, 90, 0.4 + R() * 0.6);
    for (let i = 0; i < y.length; i++) y[i] += Math.sin(TAU * 80 * i / SR) * Math.exp(-i / SR * 25) * 0.5;
    return norm(lp(y, 2200));
  });

  // boost: a rush that climbs as it lights, then the flame's roar
  // the boost lights like a gunshot: a crack, a punch of low body, and its report dying away
  x = arr(1.0);
  burst(x, 0, 0.015, 220, 1.8);
  { let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / SR; ph += (40 + 110 * Math.exp(-t * 30)) / SR; x[i] += Math.sin(TAU * ph) * Math.exp(-t * 12) * 1.3; } }
  let y2 = lp(Float32Array.from({ length: x.length }, (_, i) => noise() * Math.exp(-i / SR * 4.5)), 900, 2);
  for (let i = 0; i < x.length; i++) x[i] += y2[i] * 2.2 * Math.min(1, i / (0.01 * SR));
  S.boostOn = norm(sat(x, 2.6));
  x = Float32Array.from({ length: Math.round(1.18 * SR) }, noise);
  lp(x, 900, 2);
  for (let i = 0; i < x.length; i++) x[i] *= 0.65 + 0.35 * Math.sin(TAU * 23 * i / SR) * Math.sin(TAU * 3.1 * i / SR);
  S.flame = norm(loopify(x));
  // dropping through a hole: the air howling past, falling away; back on the road: a rising shimmer
  x = Float32Array.from({ length: Math.round(1.3 * SR) }, (_, i) => noise() * Math.min(1, i / (0.05 * SR)) * Math.exp(-i / SR * 1.2));
  lp(x, (i) => 2400 * Math.exp(-i / SR * 1.6) + 200, 2);
  tone(x, 0, 1.2, 620, { wave: 'saw', f1: 110, a: 0.12 });
  S.fall = norm(x);
  x = arr(0.55);
  [392, 523, 784, 1047].forEach((f, k) => tone(x, k * 0.06, 0.3 - k * 0.04, f, { wave: 'tri', a: 0.8 }));
  for (let k = 0; k < 25; k++) burst(x, R() * 0.45, 0.004, 700, 0.15);
  S.respawn = norm(x);
  // the rival: knocked aside (its motors whirr and catch) and its taunt as it gets ahead
  x = tone(arr(0.45), 0, 0.45, 190, { wave: 'saw', f1: 85 });
  for (let i = 0; i < x.length; i++) x[i] *= 0.55 + 0.45 * Math.sign(Math.sin(TAU * 40 * i / SR));
  partials(x, 0, 640, [1, 2.32, 4.25], [0.6, 0.4, 0.25], [16, 22, 30], 0.5);
  S.rivalHit = norm(lp(x, 3500));
  x = arr(0.5);
  tone(x, 0, 0.2, 784, { vib: 0.05, vibHz: 16 }); tone(x, 0.22, 0.26, 622, { vib: 0.05, vibHz: 16 });
  S.taunt = norm(lp(x, 3000));
  // RACE: the countdown, GO, and the sting at the line
  S.count = norm(tone(arr(0.2), 0, 0.18, 880));
  S.countGo = norm(tone(arr(0.5), 0, 0.48, 1760, { vib: 0.02, vibHz: 8 }));
  x = arr(1.3);
  [523, 659, 784, 1047].forEach((f, k) => tone(x, k * 0.08, 0.08, f));
  for (const f of [523, 659, 784, 1047]) tone(x, 0.34, 0.9, f, { a: 0.35, vib: 0.01, vibHz: 6 });
  for (let i = Math.round(0.34 * SR); i < x.length; i++) x[i] *= Math.exp(-(i / SR - 0.34) * 1.5);
  S.finish = norm(lp(x, 5000));
  // the delivery: a bell; the pay: coins
  x = arr(1.2);
  partials(x, 0, 1047, [1, 1.26, 2.0, 2.76, 4.07], [1, 0.8, 0.5, 0.3, 0.2], [2.5, 3, 4, 6, 8]);
  partials(x, 0.18, 1319, [1, 2.0, 2.76], [0.8, 0.4, 0.2], [2.5, 4, 6]);
  S.deliver = norm(x);
  x = arr(0.32);
  tone(x, 0, 0.05, 1568); tone(x, 0.05, 0.27, 2093);
  for (let i = Math.round(0.05 * SR); i < x.length; i++) x[i] *= Math.exp(-(i / SR - 0.05) * 9);
  S.coin = norm(x);
  // a burning wreck: a low roar full of pops
  x = Float32Array.from({ length: Math.round(2.08 * SR) }, noise);
  lp(x, 280, 2);
  for (let i = 0; i < x.length; i++) x[i] *= 4;
  for (let k = 0; k < 160; k++) burst(x, R() * 2.06, 0.006, 500, (R() ** 3) * 1.2);
  S.fire = norm(loopify(lp(x, 4000)));
  // a tunnel's drip
  x = arr(0.12);
  { let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / SR; ph += (1300 + 1100 * Math.min(1, t / 0.03)) / SR; x[i] = Math.sin(TAU * ph) * Math.exp(-t * 40); } }
  S.drip = norm(x);
  // the clock running out
  S.clock = norm(tone(arr(0.06), 0, 0.05, 1000));

  // menus
  S.click = norm(tone(arr(0.025), 0, 0.025, 1400));
  S.tick = norm(tone(arr(0.014), 0, 0.014, 2200));
  x = arr(0.1); tone(x, 0, 0.04, 880); tone(x, 0.045, 0.05, 1320); S.select = norm(x);
  x = arr(0.1); tone(x, 0, 0.04, 1320); tone(x, 0.045, 0.05, 880); S.back = norm(x);
  x = arr(0.17); [660, 880, 1320].forEach((f, k) => tone(x, k * 0.055, 0.055, f)); S.go = norm(x);
  return S;
}

// which sound each kind of junk makes (litter.js PIECES names)
const DEBRIS = {
  skull: 'bone', ribs: 'bone', pelvis: 'bone', femur: 'bone', shin: 'bone', arm: 'bone', forearm: 'bone', spine: 'bone',
  bottle: 'glass', can: 'tin', drum: 'tin', drumUp: 'tin', rebar: 'tin',
  crate: 'wood', box: 'wood', barrel: 'soft', barrelDown: 'soft',
  conc: 'rock', conc2: 'rock', asph: 'rock', brick: 'rock', rubble: 'rock',
};

// ---------------- playing ----------------

class Loop {
  constructor(ctx, buffer, out, k, filter = false) {
    this.ctx = ctx;
    this.k = k; // its MIX name, for its pitch
    this.src = ctx.createBufferSource();
    this.src.buffer = buffer;
    this.src.loop = true;
    this.g = ctx.createGain();
    this.g.gain.value = 0;
    this.p = ctx.createStereoPanner();
    let node = this.src;
    if (filter) { this.f = ctx.createBiquadFilter(); this.f.type = 'lowpass'; node = node.connect(this.f); }
    node.connect(this.g).connect(this.p).connect(out);
    this.src.start(ctx.currentTime, Math.random() * buffer.duration);
  }

  set(gain, rate = 1, pan = 0, tc = 0.05) {
    const t = this.ctx.currentTime;
    this.g.gain.setTargetAtTime(gain, t, tc);
    this.src.playbackRate.setTargetAtTime(rate * PITCH * tune(this.k), t, tc);
    this.p.pan.setTargetAtTime(pan, t, tc);
  }
}

export class Sfx {
  constructor(ctx) {
    this.ctx = ctx;
    this.volume = 0.8;
    this.ready = false;
    this.rpm = 0.1;
    this.thr = 0;
    this.airT = 0;
    this.strikes = 0;
    this.last = {};
    if (!ctx) return;
    // buses: everything > master (the SFX slider); ride sounds through a bus that falls silent off the road
    this.master = ctx.createGain();
    // a compressor at the end, so heavy hits stacked on each other punch rather than clip
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -10;
    this.comp.ratio.value = 6;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.15;
    this.master.connect(this.comp).connect(ctx.destination);
    this.ride = ctx.createGain();
    this.ride.gain.value = 0;
    this.rideOut = ctx.createGain();
    this.ride.connect(this.rideOut).connect(this.master);
    this.ui = ctx.createGain();
    this.ui.connect(this.master);
    this.rev = ctx.createConvolver();
    this.revOut = ctx.createGain();
    this.revOut.gain.value = 0.25;
    this.rev.connect(this.revOut).connect(this.ride);
    // a tunnel's slap-back: everything on the road comes back off the walls, darker each time
    this.echoIn = ctx.createGain();
    this.echoIn.gain.value = 0;
    this.echo = ctx.createDelay(1);
    this.echo.delayTime.value = ECHO_S;
    const fb = ctx.createGain(), dark = ctx.createBiquadFilter();
    fb.gain.value = ECHO_FB;
    dark.type = 'lowpass';
    dark.frequency.value = 1800;
    this.ride.connect(this.echoIn).connect(this.echo).connect(dark).connect(fb).connect(this.echo);
    dark.connect(this.master);
    // and the open-air top end is swallowed: the tunnel's boom
    this.boxy = ctx.createBiquadFilter();
    this.boxy.type = 'peaking';
    this.boxy.frequency.value = 220;
    this.boxy.Q.value = 1.2;
    this.boxy.gain.value = 0;
    this.ride.disconnect(this.rideOut);
    this.ride.connect(this.boxy).connect(this.rideOut);
    this.setVolume(this.volume);
    setTimeout(() => this.build(), 0); // made while the rest of the game loads
    this.hookUi();
  }

  build() {
    const ctx = this.ctx;
    const t0 = performance.now();
    const raw = make();
    const toBuf = (x) => {
      const d = adpcm(x);
      const b = ctx.createBuffer(1, d.length, SR);
      b.copyToChannel(d, 0);
      return b;
    };
    this.buf = {};
    for (const [k, v] of Object.entries(raw)) this.buf[k] = Array.isArray(v) ? v.map(toBuf) : toBuf(v);
    // the reverb: a second and a half of darkening noise, in stereo
    const n = Math.round(2.2 * ctx.sampleRate), ir = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let y = 0;
      for (let i = 0; i < n; i++) { y += (noise() - y) * (0.6 - 0.5 * i / n); d[i] = y * Math.exp(-i / ctx.sampleRate * 2.4); }
    }
    this.rev.buffer = ir;
    // the engine: a low loop and a high one, cross-faded with the revs, one tone control
    this.eng = this.ctx.createGain();
    this.engF = ctx.createBiquadFilter();
    this.engF.type = 'lowpass';
    this.engF.Q.value = 0.9;
    this.engF.connect(this.eng).connect(this.ride);
    this.engSend = ctx.createGain();
    this.engSend.gain.value = 0;
    this.eng.connect(this.engSend).connect(this.rev);
    this.lo = new Loop(ctx, this.buf.engLo, this.engF, 'engine');
    this.hi = new Loop(ctx, this.buf.engHi, this.engF, 'engine');
    // the rev limiter: a square wave that chops the level and bounces the pitch
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'square';
    this.lfo.frequency.value = LIMIT_HZ;
    this.limG = ctx.createGain();
    this.limG.gain.value = 0;
    this.limP = ctx.createGain();
    this.limP.gain.value = 0;
    this.lfo.connect(this.limG).connect(this.eng.gain);
    this.lfo.connect(this.limP);
    this.limP.connect(this.lo.src.playbackRate);
    this.limP.connect(this.hi.src.playbackRate);
    this.lfo.start();
    this.tyre = new Loop(ctx, this.buf.tyre, this.ride, 'tyre');
    this.scrape = new Loop(ctx, this.buf.scrape, this.ride, 'scrape');
    this.fans = [0, 1, 2].map(() => new Loop(ctx, this.buf.fan, this.ride, 'drone'));
    this.rain = new Loop(ctx, this.buf.rain, this.ride, 'rain', true);
    this.wind = new Loop(ctx, this.buf.wind, this.ride, 'wind');
    this.rush = new Loop(ctx, this.buf.wind, this.ride, 'rush');
    this.spray = new Loop(ctx, this.buf.spray, this.ride, 'spray');
    this.flame = new Loop(ctx, this.buf.flame, this.ride, 'flame');
    this.fire = new Loop(ctx, this.buf.fire, this.ride, 'fire');
    this.cave = new Loop(ctx, this.buf.wind, this.ride, 'cave', true);
    this.cave.f.frequency.value = 500;
    this.riders = [0, 1].map(() => new Loop(ctx, this.buf.engLo, this.ride, 'riders', true));
    for (const r of this.riders) r.f.frequency.value = 1400;
    this.ready = true;
    console.info(`sfx made in ${Math.round(performance.now() - t0)} ms`);
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.05);
  }

  /** The mixer's ▶: a second and a half of the sound a MIX name stands for, at its level and pitch. */
  audition(k) {
    if (!this.ready || this.ctx.state !== 'running') return;
    let b = this.buf[SAMPLE_OF[k]];
    if (Array.isArray(b)) b = b[0];
    const ctx = this.ctx, src = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime;
    src.buffer = b;
    src.playbackRate.value = PITCH * tune(k) * (k === 'engine' ? 3 : k === 'riders' ? 4 : 1); // the engine loops at mid revs
    g.gain.setValueAtTime(MIX[k] * (k === 'crasher' ? MIX.drone : 1), t);
    g.gain.setTargetAtTime(0, t + 1.3, 0.06);
    src.connect(g).connect(this.ui);
    src.start(t);
    src.stop(t + 1.7);
  }

  /** Play a one-shot (a random one of its variants) now or after `delay` s. */
  play(name, { gain = 1, rate = 1, pan = 0, send = 0.15, delay = 0, bus = this.ride, k = KEY_OF[name] || name } = {}) {
    if (!this.ready || this.ctx.state !== 'running') return;
    let b = this.buf[name];
    if (Array.isArray(b)) b = b[Math.floor(Math.random() * b.length)];
    const ctx = this.ctx, src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = b;
    src.playbackRate.value = rate * PITCH * tune(k);
    g.gain.value = gain;
    p.pan.value = pan;
    src.connect(g).connect(p).connect(bus);
    if (send > 0 && bus === this.ride) { const s = ctx.createGain(); s.gain.value = send; p.connect(s).connect(this.rev); }
    src.start(ctx.currentTime + delay);
  }

  /**
   * The crossed towers (World.updateCrossed): 'go' as they start to shake (the groan, steel bending, a
   * beam snapping), 'tip' as they start to fall (beams snapping one after another, a deep crack),
   * 'creak' now and then on the way down (a snap or a bend), 'land' when they come down.
   * Heard from far off (XT_REF, XT_FAR), building as they come closer.
   */
  towers(stage, pos) {
    const a = this.at(pos, XT_REF, XT_FAR, XT_ROLL), pan = a.pan * 0.6, k = this.dopAt(pos);
    const play = (name, o) => this.play(name, { ...o, rate: (o.rate ?? 1) * k });
    const gG = MIX.towerGroan * a.gain, gB = MIX.towerBend * a.gain, gS = MIX.towerSnap * a.gain, gC = MIX.towerCrash * a.gain;
    const r = () => 0.85 + Math.random() * 0.3;
    if (stage === 'go') {
      // the frame starts to give: steel bending and a first beam snapping as it shakes
      play('groan', { gain: gG * 0.8, pan, send: 0.4 });
      play('bend', { gain: gB * 0.9, pan, rate: r(), send: 0.45 });
      play('snap', { gain: gS * 0.7, pan, rate: r(), delay: 0.4 + Math.random() * 0.5, send: 0.5 });
    } else if (stage === 'tip') {
      // it goes: beams snapping one after another, steel bending all the way down
      play('groan', { gain: gG * 0.9, pan, rate: 0.85, send: 0.4 });
      play('thunder', { gain: gC * 0.5, pan, rate: 0.55, send: 0.3, k: 'towerCrash' });
      play('bend', { gain: gB, pan, rate: 0.8 * r(), send: 0.45 });
      for (let i = 0; i < 3; i++) play('snap', { gain: gS * (1 - i * 0.2), pan: pan + (Math.random() - 0.5) * 0.4, rate: r(), delay: i * (0.12 + Math.random() * 0.2), send: 0.5 });
    } else if (stage === 'creak') {
      // now and then while it falls
      if (Math.random() < 0.55) play('snap', { gain: gS * 0.75, pan: pan + (Math.random() - 0.5) * 0.5, rate: r(), send: 0.5 });
      else play('bend', { gain: gB * 0.7, pan, rate: 0.7 + Math.random() * 0.4, send: 0.45 });
    } else {
      play('collapse', { gain: gC, pan, send: 0.5 });
      play('boom', { gain: gC * 0.6, pan, rate: 0.6, send: 0.3, k: 'towerCrash' });
      play('snap', { gain: gS * 0.8, pan, rate: 0.7, send: 0.5 });
      for (let i = 0; i < 6; i++) play('rock', { gain: gC * 0.35, pan: pan + (Math.random() - 0.5) * 0.6, rate: 0.8 + Math.random() * 0.4, delay: 0.3 + Math.random() * 1.6, k: 'towerCrash' });
    }
  }

  /**
   * Level, pan and distance of a sound at world position pos, heard from the rider (ear; the camera
   * before the first ride frame), panned by the camera's facing. ref: how far off it plays at its mix
   * level; far: past this, silent; roll: how fast it falls off.
   */
  at(pos, ref = REF_D, far = FAR, roll = ROLLOFF) {
    const c = this.cam, o = this.ear || c?.position;
    if (!c || !pos) return { gain: 1, pan: 0, d: 0 };
    const dx = pos.x - o.x, dy = pos.y - o.y, dz = pos.z - o.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > far) return { gain: 0, pan: 0, d };
    // the camera's right: from its world matrix; right on top of you it's in both ears
    const e = c.matrixWorld.elements, near = ref * NEAR_D / REF_D;
    const pan = Math.max(-1, Math.min(1, (dx * e[0] + dy * e[1] + dz * e[2]) / Math.max(d, 1) * 1.3)) * Math.min(1, d / near);
    return { gain: (ref / Math.max(d, near)) ** roll * (1 - d / far) ** FADE_POW, pan, d };
  }

  /** Doppler: the pitch factor for source key (any object) at distance d from the rider now. */
  dop(key, d, dt) {
    const m = this.dists || (this.dists = new WeakMap()), t = this.ctx.currentTime;
    const o = m.get(key);
    const raw = o ? (d - o.d) / Math.max(dt, 1e-3) : 0;
    // new, unheard for a while, or jumped (a respawn, a teleport): start again from still
    if (!o || t - o.t > 0.25 || Math.abs(raw) > 200) { m.set(key, { d, v: 0, t }); return 1; }
    o.v += (raw - o.v) * Math.min(1, dt / DOP_T);
    o.d = d;
    o.t = t;
    return dopK(o.v);
  }

  /** Doppler for a one-shot at pos (moving at vel, if it is): from the rider's own motion and its. */
  dopAt(pos, vel) {
    const e = this.ear, w = this.earV;
    if (!e || !w || !pos) return 1;
    const dx = pos.x - e.x, dy = pos.y - e.y, dz = pos.z - e.z, d = Math.hypot(dx, dy, dz) || 1;
    // how fast the gap opens (+) or closes (-)
    return dopK((((vel?.x || 0) - w.x) * dx + ((vel?.y || 0) - w.y) * dy + ((vel?.z || 0) - w.z) * dz) / d);
  }

  /** A gameplay event (player.js, drones.js and race.js event types). */
  event(ev) {
    const v = () => 0.92 + Math.random() * 0.16;
    switch (ev.type) {
      case 'crash': case 'hit-by-drone': this.play('bashHeavy', { gain: MIX.bash * HIT_LOUD, rate: v(), send: 0.3 }); break;
      case 'bump': this.play('bashLight', { gain: MIX.bash * 0.75 * HIT_LOUD, rate: v() }); break;
      case 'bash': this.play(ev.hard ? 'bashHeavy' : 'bashLight', { gain: MIX.bash * (ev.hard ? 0.9 : 0.7) * HIT_LOUD, rate: v() * 1.1 }); break;
      case 'rival-bump':
        this.play('bashLight', { gain: MIX.bash * 0.6, rate: v() * 0.8, pan: (ev.at || 0) * 0.5, k: 'rivalHit' });
        this.play('rivalHit', { gain: MIX.rivalHit, rate: v(), pan: (ev.at || 0) * 0.5 });
        break;
      case 'land':
        // (the air time is read before this frame's landing: it may have just been cleared)
        if (Math.max(this.airT, this.airLast || 0) > BIG_AIR) { this.play('land', { gain: MIX.slam, rate: 0.72, k: 'slam' }); this.play('bashHeavy', { gain: MIX.slam * 0.35, rate: 0.55, send: 0.3, k: 'slam' }); }
        else this.play('land', { gain: MIX.land, rate: v() });
        this.airLast = 0;
        break;
      case 'fall': this.play('fall', { gain: MIX.fall, send: 0.3 }); break;
      case 'respawn': this.play('respawn', { gain: MIX.fall * 0.8, send: 0.2 }); break;
      case 'shift': this.play('shift', { gain: MIX.shift, rate: v(), send: 0 }); break;
      case 'downshift': this.play('shift', { gain: MIX.shift * 1.2, rate: 0.8 * v(), send: 0 }); break;
      case 'thief': this.play('thief', { gain: MIX.thief }); break;
      case 'thief-hover': this.play('hover', { gain: MIX.thief * 0.8 }); break;
      case 'latched': this.play('latched', { gain: MIX.thief }); break;
      case 'tug': this.play('tug', { gain: MIX.thief * 0.7, rate: v() }); break;
      case 'stolen': this.play('stolen', { gain: MIX.thief }); break;
      case 'recovered': this.play('recovered', { gain: MIX.thief, send: 0 }); break;
      case 'shook': this.play('shook', { gain: MIX.thief * 0.8 }); break;
      case 'lost': this.play('lost', { gain: MIX.thief }); break;
      case 'beep': { const a = this.at(ev.pos); this.play('beep', { gain: MIX.beep * Math.max(0.2, a.gain), pan: a.pan, rate: (1 + 0.5 * (ev.k || 0)) * this.dopAt(ev.pos), send: 0 }); break; }
      case 'impact': { const a = this.at(ev.pos); this.play('boom', { gain: MIX.boom * a.gain, pan: a.pan, rate: v() * this.dopAt(ev.pos), send: 0.35 }); break; }
    }
  }

  /** A moment in the game outside the ride's events: the RACE countdown and finish, the delivery, the pay. */
  cue(name) {
    const ui = { bus: this.ui, send: 0 };
    switch (name) {
      case 'count': this.play('count', { gain: MIX.count, ...ui }); break;
      case 'go': this.play('countGo', { gain: MIX.count, ...ui }); break;
      case 'finish': this.play('finish', { gain: MIX.finish, ...ui }); break;
      case 'deliver': this.play('deliver', { gain: MIX.finish, ...ui }); break;
      case 'payout': for (let k = 0; k < 5; k++) this.play('coin', { gain: MIX.coin, rate: 1 + k * 0.06, delay: 0.25 + k * 0.11, ...ui }); break;
    }
  }

  /** The bike ran over a piece of junk (a litter.js piece). */
  debris(p) {
    const kind = DEBRIS[p.name] || 'soft';
    const now = this.ctx?.currentTime || 0;
    if (now - (this.last[kind] || 0) < 0.04) return;
    this.last[kind] = now;
    this.play(kind, { gain: MIX.debris * (kind === 'soft' ? 0.8 : 1), rate: 0.9 + Math.random() * 0.2, pan: (Math.random() - 0.5) * 0.4, send: 0.05 });
  }

  /**
   * Every frame. riding: the ride is on screen and running (not paused, not a menu). o: { player,
   * cam, drones, weather, tunnel (0..1), dt }.
   */
  update(riding, o) {
    if (!this.ready || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime, dt = o.dt || 0.016;
    this.ride.gain.setTargetAtTime(riding ? 1 : 0, t, riding ? 0.08 : 0.15);
    if (!riding || !o.player) return;
    const P = o.player, tun = o.tunnel || 0;
    this.cam = o.cam;
    // sounds out in the world are heard from the rider's head
    if (P.root) {
      this.ear = (this.ear || P.root.position.clone()).copy(P.root.position);
      this.ear.y += EAR_Y;
      // the rider's own velocity, smoothed, for the doppler on one-shots (a jump past 200 m/s is a respawn)
      const w = this.earV || (this.earV = { x: 0, y: 0, z: 0 }), q = this.earP;
      if (q) {
        const vx = (this.ear.x - q.x) / dt, vy = (this.ear.y - q.y) / dt, vz = (this.ear.z - q.z) / dt, k = Math.min(1, dt / DOP_T);
        if (Math.hypot(vx, vy, vz) < 200) { w.x += (vx - w.x) * k; w.y += (vy - w.y) * k; w.z += (vz - w.z) * k; }
      }
      this.earP = (q || this.ear.clone()).copy(this.ear);
    }
    const roofK = o.roof || 0;
    this.revOut.gain.setTargetAtTime(0.25 + (TUNNEL_REV - 0.25) * roofK + 0.2 * tun, t, 0.2);
    this.echoIn.gain.setTargetAtTime(0.38 * roofK, t, 0.15);
    this.boxy.gain.setTargetAtTime(5 * roofK, t, 0.2);

    // ---- engine ----
    const air = P.yAir > 0.3 || !!P.hop;
    if (!air && this.airT > 0) this.airLast = this.airT;
    this.airT = air ? this.airT + dt : 0;
    const rev = P.rev > 0; // revving on the line: the gas held with the bike standing
    this.thr += ((rev ? 1 : P.throttle || 0) - this.thr) * Math.min(1, dt * 10);
    let want = Math.max(0.1, P.rpm || 0);
    if (P.v < 4 && P.throttle) want = Math.max(want, 0.5); // revving at a standstill
    if (this.airT > AIR_REV || rev) want = 1.02; // the back wheel spins free in the air; on the line it's revved to the limiter
    // off the limiter (boost let go, wheels back on the road) the revs drop at once
    const fall = P.shiftT > 0 ? 16 : this.limit && P.v > 4 ? 30 : 6;
    this.rpm += (want - this.rpm) * Math.min(1, dt * (want > this.rpm ? (rev ? REV_RISE : 9) : fall));
    const limit = this.limit = this.airT > AIR_REV || ((P.boosting || rev) && this.rpm > 0.99);
    const hz = IDLE_HZ + (RED_HZ - IDLE_HZ) * Math.min(1, this.rpm);
    const x = Math.min(1, Math.max(0, (hz - 55) / 55));
    const lvl = MIX.engine * (0.45 + 0.35 * this.thr + 0.2 * this.rpm) * (P.falling ? 0.5 : 1) * (limit ? LIMIT_LEVEL : 1);
    this.lo.set(1 - x * x, hz / 30, 0, 0.03);
    this.hi.set(1 - (1 - x) * (1 - x), hz / 90, 0, 0.03);
    this.eng.gain.setTargetAtTime(lvl, t, limit ? 0.04 : 0.02);
    this.engF.frequency.setTargetAtTime(700 + 2600 * this.thr + 1800 * this.rpm, t, 0.05);
    this.limG.gain.setTargetAtTime(limit ? lvl * 0.55 : 0, t, 0.01);
    this.limP.gain.setTargetAtTime(limit ? 0.05 * hz / 60 * PITCH * tune('engine') : 0, t, 0.01);
    this.engSend.gain.setTargetAtTime(0.06 + 0.25 * tun + 0.45 * (o.roof || 0), t, 0.2);

    // ---- tyres and the barrier ----
    const sk = Math.max(P.skid?.rear || 0, (P.skid?.front || 0) * 0.8);
    const wet = o.weather?.wet || 0;
    this.tyre.set(P.v > 5 && sk > 0.15 ? MIX.tyre * sk * (1 - 0.6 * wet) : 0, 0.9 + Math.min(0.25, P.v / 200), 0, 0.04);
    this.scrape.set(P.scrape ? MIX.scrape * Math.min(1, P.v / 20 + 0.3) : 0, 0.8 + Math.min(0.5, P.v / 60), P.scrape * 0.4, 0.03);

    // ---- the three nearest drones' fans ----
    const ds = [];
    for (const d of o.drones?.list || []) {
      if (d.state === 'gone' || !d.g?.visible) continue;
      const a = this.at(d.g.position);
      a.k = this.dop(d, a.d, dt); // every drone in earshot, so each one's closing speed stays current
      if (a.gain > 0.01) ds.push({ d, a });
    }
    ds.sort((p, q) => q.a.gain - p.a.gain);
    this.fans.forEach((f, i) => {
      const e = ds[i];
      if (!e) return f.set(0);
      const { d, a } = e;
      f.k = d.kind === 'rival' ? 'rival' : d.kind === 'crasher' ? 'crasher' : 'drone';
      const rate = 1 + i * 0.04 + (d.kind === 'crasher' ? 0.5 * Math.min(1, d.t / d.dur) : 0) + (d.kind === 'thief' && d.state === 'escape' ? 0.25 : 0);
      f.set((d.kind === 'rival' ? MIX.rival : MIX.drone) * (d.kind === 'crasher' ? MIX.crasher : 1) * a.gain, rate * a.k, a.pan, 0.08);
    });

    // ---- weather and the air ----
    const W = o.weather;
    const rain = W?.rain || 0;
    this.rain.set(MIX.rain * rain * (1 - 0.8 * tun), 1, 0, 0.3);
    this.rain.f.frequency.setTargetAtTime(tun > 0.5 ? 900 : 9000, t, 0.3); // under a roof it's a dull roar
    this.wind.set(MIX.wind * Math.min(1, (W?.windNow || 0) / 30) * (1 - 0.7 * tun), 0.9 + 0.2 * Math.min(1, (W?.gust || 1) - 0.5), 0, 0.4);
    this.rush.set(MIX.rush * Math.min(1, P.v / 50) * (air ? 1.3 : 1), 1.4 + Math.min(1, P.v / 40), 0, 0.2); // the air going past
    this.spray.set(MIX.spray * wet * Math.min(1, P.v / 20) * (air ? 0 : 1), 0.9 + Math.min(0.3, P.v / 80), 0, 0.15);
    // ---- the boost ----
    if (P.boosting && !this.boosting) this.play('boostOn', { gain: MIX.boost, rate: 0.95 + Math.random() * 0.1, send: 0.2 });
    this.boosting = P.boosting;
    this.flame.set(P.boosting ? MIX.flame : 0, 0.9 + Math.min(0.4, P.v / 120), 0, P.boosting ? 0.05 : 0.2);

    // ---- the rival gets ahead ----
    const rv = o.drones?.rival;
    if (rv && !rv.won) {
      const ahead = rv.s > P.s + 2;
      this.tauntT = (this.tauntT || 0) - dt;
      if (ahead && this.rivalBehind && this.tauntT <= 0) { const a = this.at(rv.g?.position); const ov = this.dists?.get(rv); this.play('taunt', { gain: MIX.taunt * Math.max(0.3, a.gain), pan: a.pan, rate: ov ? dopK(ov.v) : this.dopAt(rv.g?.position) }); this.tauntT = TAUNT_COOL; }
      this.rivalBehind = rv.s < P.s - 2 ? true : ahead ? false : this.rivalBehind;
    }

    // ---- the nearest burning wreck ----
    let fireG = 0, fireP = 0, fireK = 1;
    const heat = (pos, key) => {
      const a = this.at(pos), k = this.dop(key, a.d, dt);
      const d = Math.hypot(pos.x - this.ear.x, pos.z - this.ear.z);
      if (d < FIRE_R && a.gain * (1 - d / FIRE_R) > fireG) { fireG = a.gain * (1 - d / FIRE_R); fireP = a.pan; fireK = k; }
    };
    if (this.cam && this.ear) {
      for (const f of o.fires?.live || []) heat(f.obj.getWorldPosition(this.tmp || (this.tmp = f.obj.position.clone())), f);
      for (const h of o.drones?.debris || []) if (h.burn > 0 && h.obj) heat(h.obj.position, h);
    }
    this.fire.set(MIX.fire * Math.min(1, fireG * 1.5), fireK, fireP, 0.15);

    // ---- in a tunnel: the hollow draught and drips ----
    const roof = o.roof || 0;
    this.cave.set(MIX.cave * roof, 0.55, 0, 0.3);
    if (roof > 0.6 && (this.dripT = (this.dripT ?? 1) - dt) <= 0) {
      this.dripT = DRIP_EVERY[0] + Math.random() * (DRIP_EVERY[1] - DRIP_EVERY[0]);
      this.play('drip', { gain: MIX.drip * (0.5 + Math.random() * 0.5), rate: 0.8 + Math.random() * 0.5, pan: Math.random() * 1.6 - 0.8, send: 0.9 });
    }

    // ---- RACE: the two nearest other riders' engines ----
    const rs = [];
    for (const b of o.riders || []) {
      const a = this.at(b.root.position);
      a.k = this.dop(b, a.d, dt);
      // its revs: from its speed and gear, or up to the limiter while it revs on the line
      const top = b.vmax || 30;
      let g = 0;
      while (g < GEARS.length - 1 && b.v > GEARS[g] * top * 0.97) g++;
      const want = b.rev ? 1.02 : Math.max(0.1, Math.min(1, b.v / (GEARS[g] * top)));
      b.sndRpm = (b.sndRpm ?? want) + (want - (b.sndRpm ?? want)) * Math.min(1, dt * (want > (b.sndRpm ?? want) ? (b.rev ? REV_RISE : 9) : 6));
      if (a.gain > 0.01) rs.push({ b, a });
    }
    rs.sort((p, q) => q.a.gain - p.a.gain);
    this.riders.forEach((voice, i) => {
      const e = rs[i];
      if (!e) return voice.set(0);
      const rpm = Math.min(1, e.b.sndRpm), lim = e.b.rev && e.b.sndRpm > 0.99;
      // on the limiter it stutters (a frame can't chop at the engine's 17 Hz, so it flutters instead)
      const flutter = lim ? 1 + (Math.random() - 0.5) * 0.08 : 1;
      voice.set(MIX.riders * e.a.gain * (e.b.rev ? 1.4 : 1) * (lim ? 0.7 + Math.random() * 0.3 : 1), (IDLE_HZ + (RED_HZ - IDLE_HZ) * rpm) / 30 * e.a.k * flutter, e.a.pan, 0.04);
    });

    // ---- the clock running out ----
    const left = o.timeLeft;
    if (left !== undefined && left !== null && left > 0 && left < CLOCK_WARN) {
      const step = left < 5 ? 0.5 : 1;
      const k = Math.ceil(left / step);
      if (k !== this.clockK) { this.clockK = k; this.play('clock', { gain: MIX.clock, rate: left < 5 ? 1.3 : 1, bus: this.ui, send: 0 }); }
    } else this.clockK = null;

    if (W && (W.strikes || 0) !== this.strikes) {
      if (W.strikes > this.strikes) this.play('thunder', { gain: MIX.thunder * (1 - 0.6 * tun), rate: 0.85 + Math.random() * 0.25, delay: 0.05 + Math.random() * 0.3, send: 0.4 });
      this.strikes = W.strikes || 0;
    }
  }

  /** Menu clicks and beeps, for every button, slider and box in the game's screens. */
  hookUi() {
    const ui = (name, rate = 1) => this.play(name, { gain: MIX.ui, rate, bus: this.ui, send: 0 });
    addEventListener('click', (e) => {
      const b = e.target.closest?.('button');
      if (!b || b.disabled || b.closest('[data-quiet]')) return; // the mixer's own buttons stay out of what it's mixing
      if (b.classList.contains('back')) ui('back');
      else if (b.classList.contains('go') || /btn-(start|route-go|race-go)/.test(b.id)) ui('go');
      else ui('select');
    }, true);
    let lastTick = 0;
    addEventListener('input', (e) => {
      const el = e.target;
      if (el.type !== 'range' || el.closest('[data-quiet]') || performance.now() - lastTick < 45) return;
      lastTick = performance.now();
      const k = (el.value - el.min) / ((el.max - el.min) || 1);
      ui('tick', 0.75 + 0.7 * k);
    }, true);
    addEventListener('change', (e) => { if (e.target.type === 'checkbox') ui('click', e.target.checked ? 1.2 : 0.9); }, true);
  }
}
