// The start screen's live view: a still camera low on the shoulder of a fixed route, looking down the
// freeway into the city (option A of the start-screen previews). Storms roll through faster than on a
// ride, drones patrol the sky, and now and then the courier blasts past. It draws with the
// player's own lighting and weather settings, so the settings panel over it is a live preview.
import * as THREE from 'three';
import { generateLevel, frameAt } from './track.js';
import { Player } from './player.js';
import { paintRider } from './race.js';
import { toonUniforms } from './materials.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

// the route the view stands on: level 4, seed 1234, route A, a long straight running into a bend
const ROUTE = { level: 4, seed: 1234, tier: 0 };
// the camera, in track space: s m along the road, x as a share of the half-width (-1 the left barrier), y m up
const LITTER_AHEAD = 330; // m of road junk drawn: the long lens sees all the world's chunks reach
const CAM = { s: 610, x: -0.8, y: 6 };
const LOOK = { s: 800, x: 0.3, y: 0 }; // a little below the camera: it tilts down onto the road
const FOV = 36; // deg, a long lens: the road stacks up toward the city
const PARK_S = 660; // m: the courier waits here, out of sight, so the world streams in around the view
const STORM_PACE = 3; // the storms pass this many times faster than on a ride

// patrolling drones: [s m, x m right of the centreline, y m up, swing m along the road, period s]
const PATROLS = [
  [690, -3, 7, 18, 23],
  [760, 10, 16, 40, 37],
  [840, -18, 26, 60, 51],
  [930, 6, 38, 80, 64],
  [1050, -30, 50, 90, 79],
];
const BOB = 1.2; // m the drones rise and fall as they fly

// riders passing: the courier (yellow) alone, every RIDER_GAP s, from just behind the camera to out of sight
const RIDER_GAP = [5, 14]; // s between packs
const RIDER_FROM = 25; // m behind the camera they start (off screen)
const RIDER_TO = 420; // m ahead of the camera where they're gone into the haze
const RIDER_PACE = [0.85, 1.05]; // their speed, as a share of the route's top speed
const RIDER_SPACING = [6, 14]; // m between riders in a pack
const RIDER_COLORS = ['yellow'];

const rand = (a, b) => a + Math.random() * (b - a);

export class Vista {
  /** deps: { scene, world, player, drones, weather, lighting, settings, rig, template, animations } */
  constructor(deps) {
    Object.assign(this, deps);
    this.L = generateLevel(ROUTE.level, ROUTE.seed, ROUTE.tier, { extras: false }); // the view as picked, before interchanges came in
    this.on = false;
    this.t = 0;
    this.camPos = new THREE.Vector3();
    this.lookPos = new THREE.Vector3();
    this.focus = new THREE.Vector3();
    this.dir = new THREE.Vector3();
    this.F = {};
    this.patrols = PATROLS.map(([s, x, y, swing, period], i) => ({
      d: this.drones.makeDrone(false), s, x, y, swing, w: (Math.PI * 2) / period, ph: i * 1.7, last: new THREE.Vector3(),
    }));
    this.riders = RIDER_COLORS.map((c) => {
      const b = new Player(this.scene, { scene: cloneSkinned(this.template), animations: this.animations }, { remote: true });
      paintRider(b.model, c);
      return { b, on: false, pace: 1, lane: 0 };
    });
    this.nextPack = 2;
    this.show(false);
  }

  show(v) {
    for (const p of this.patrols) { p.d.g.visible = v; p.d.blob.visible = false; p.d.pool.visible = false; }
    for (const r of this.riders) { r.b.root.visible = v && r.on; if (r.b.pkgGlow) r.b.pkgGlow.visible = v && r.on; }
  }

  /** Set the world up for the view (after a ride, or at boot). */
  enter() {
    const { L, world, player, drones, weather } = this;
    drones.clear();
    world.setLevel(L);
    player.setLevel(L);
    player.s = PARK_S;
    player.x = 0;
    player.update(0.001, { steer: 0, gas: false, brake: true, boost: false }, []);
    player.root.visible = false;
    if (player.pkgGlow) player.pkgGlow.visible = false;
    weather.setLevel(L, 1 + Math.floor(Math.random() * 1e6)); // other storms each time
    for (const r of this.riders) { r.b.setLevel(L); r.on = false; }
    // the camera, fixed
    const F = frameAt(L, CAM.s, this.F);
    this.camPos.copy(F.pos).addScaledVector(F.right, CAM.x * F.half).setY(F.pos.y + CAM.y);
    const G = frameAt(L, LOOK.s, this.F);
    this.lookPos.copy(G.pos).addScaledVector(G.right, LOOK.x * G.half).setY(G.pos.y + LOOK.y);
    world.prewarm(PARK_S);
    this.on = true;
    this.show(true);
  }

  /** Hand the scene back to a ride. */
  exit() {
    if (!this.on) return;
    this.on = false;
    this.show(false);
    for (const r of this.riders) r.on = false;
    this.player.root.visible = true;
  }

  /** One frame of the view: storm, light, drones, riders, and the camera. */
  update(dt) {
    const { world, player, weather, lighting, rig, scene } = this;
    this.t += dt;
    const cam = rig.cam;
    cam.position.copy(this.camPos);
    cam.lookAt(this.lookPos);
    if (cam.fov !== FOV) { cam.fov = FOV; cam.updateProjectionMatrix(); }
    rig.look.copy(this.lookPos);

    // the storm passes quicker here; a held state stays as the settings have it
    weather.clock += dt * (STORM_PACE - 1);
    weather.cloudy = lighting.cloudy;
    weather.update(dt, true, { cam, look: this.lookPos, player, tunnel: 0 });
    lighting.setWeather(THREE.MathUtils.smoothstep(weather.w, 0, 0.85), weather.flash, weather.style);
    lighting.setTunnel(0);
    lighting.placeOrb(cam);
    scene.fog.density = lighting.fogNow;
    world.update(PARK_S, player.root.position);
    world.litter.cull(CAM.s, LITTER_AHEAD);
    world.fires.update(performance.now() / 1000, Math.max(lighting.darkNow, THREE.MathUtils.clamp(this.settings.fog, 0, 1)), this.L, CAM.s, cam.position.y);
    // no courier in the shot: its headlight and the see-through cut-out are off
    toonUniforms.uHeadCol.value.setScalar(0);
    toonUniforms.uCutOn.value = 0;
    lighting.follow(this.focus.copy(this.camPos).lerp(this.lookPos, 0.25), this.dir.subVectors(this.lookPos, this.camPos));

    this.patrol(dt);
    this.ride(dt);
  }

  patrol(dt) {
    const F = this.F;
    for (const p of this.patrols) {
      const a = this.t * p.w + p.ph;
      const s = p.s + p.swing * Math.sin(a);
      const x = p.x + p.swing * 0.3 * Math.sin(a * 0.7 + 1);
      frameAt(this.L, s, F);
      const g = p.d.g;
      g.position.copy(F.pos).addScaledVector(F.right, x);
      g.position.y += p.y + BOB * Math.sin(this.t * 0.9 + p.ph);
      // face the way it's flying, banking a little into the turn
      const dx = g.position.x - p.last.x, dz = g.position.z - p.last.z;
      if (dx * dx + dz * dz > 1e-6) g.rotation.y = Math.atan2(dx, dz);
      p.last.copy(g.position);
      p.d.mixer.update(dt);
    }
  }

  ride(dt) {
    const L = this.L;
    this.nextPack -= dt;
    if (this.nextPack <= 0 && this.riders.every((r) => !r.on)) {
      this.nextPack = rand(...RIDER_GAP);
      const n = 1 + Math.floor(Math.random() * this.riders.length);
      const pack = [...this.riders].sort(() => Math.random() - 0.5).slice(0, n);
      let s = CAM.s - RIDER_FROM;
      for (const r of pack) {
        const b = r.b;
        b.setLevel(L);
        const F = frameAt(L, s, this.F);
        r.lane = rand(-0.6, 0.6) * F.half;
        r.pace = rand(...RIDER_PACE);
        b.s = s;
        b.x = r.lane;
        b.v = b.vmax * r.pace;
        r.on = true;
        b.root.visible = true;
        s -= rand(...RIDER_SPACING);
      }
    }
    for (const r of this.riders) {
      if (!r.on) continue;
      const b = r.b;
      const steer = THREE.MathUtils.clamp((r.lane - b.x) * 0.4 - b.xdot * 0.12, -1, 1);
      const want = b.vmax * r.pace;
      b.update(dt, { steer, gas: b.v < want, brake: b.v > want + 3, boost: false, assist: true }, []);
      b.events.length = 0;
      if (b.s > CAM.s + RIDER_TO) { r.on = false; b.root.visible = false; }
    }
  }
}
