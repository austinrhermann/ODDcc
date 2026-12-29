// The courier's bike: speed, boost tank, steering and lean, wheelies, jumps and falls through holes,
// crashes (they cost speed, never end the run), skid marks, the headlight (a spot light plus a
// painted pool on the road) and exhaust. Moves along the route in track space (s along, x across).
import * as THREE from 'three';
import { frameAt, waterAt, SHOULDER, GROUND_Y, LANE_W, gapSpan, edgeBite, deckShape, BLOCK_LEAD, WRECK_SCALE, BARRIER_H, BARRIER_W, SEC, TUNNEL_H, sectionAt } from './track.js';
import { toonMaterial, glowMaterial, glowSprite, beamTexture, flareTexture, shaftTexture, toonUniforms, MATERIALS } from './materials.js';
import { Ragdoll } from './ragdoll.js';
import { Skids } from './skids.js';
import { LITTER_LAYER } from './litter.js';

const WHEELIE_MAX = Math.PI / 4; // 45°
const HOLE_GRACE = 1.0; // m in from either side of a hole that you still ride over it (was 0.3)
const HOLE_GRACE_K = 0.3; // ...or this share of the hole's width there, if that's more
const EDGE_GRACE = 0.75; // m past a broken-away edge the wheels can run before the bike drops (was 0.15 short of it)
const EDGE_END = 1.5; // m in from either end of the break where it still holds
// where the rear tyre touches the road, in the bike's own space: the wheelie pivot
// the REF bike's tyres reach 12-15 cm below its origin; lift it so only the rubber meets the road
const RIDE_LIFT = 0.14;
const REAR_CONTACT = new THREE.Vector3(0.07, 0.02, -0.76);
const FRONT_CONTACT = new THREE.Vector3(0.08, 0.0, 0.85);
// tip of the exhaust in lean space: the centre of the rear ring of the Metal001 muffler, and its
// axis (measured off the mesh): it sweeps up at about 40°, so from behind the flame comes off it
// up and back, not flat
const EXHAUST = new THREE.Vector3(0.244, 0.607, -0.588);
const EXHAUST_DIR = new THREE.Vector3(-0.13, 0.64, -0.76).normalize(); // out of the muffler, along its length
// the muffler's two outlet holes, stacked on its slanted end (measured off the mesh), and the way the
// boost fire streams out of them: straight back, parallel with the bike (never in toward the rider)
export const EXHAUST_HOLES = [new THREE.Vector3(0.25, 0.587, -0.598), new THREE.Vector3(0.227, 0.656, -0.532)];
export const BOOST_JET = new THREE.Vector3(0, 0, -1);
// boost: a full tank lasts this many seconds of holding the button, and refills on its own after a pause
const BOOST_TIME = 5;
const PKG_FLASH = 1.3; // s the snatched-back boxes glow and flash on the rack
const BOOST_REFILL = 10;
const BOOST_DELAY = 0.8;
const HEAD_BRIGHT = 1.43; // (1.3, then 10% brighter)
// // the headlight's pool, light and glow, over the first tuning
const HEAD_CONE = 0.42, HEAD_CONE_FPV = 0.62; // rad: the spot's half-angle, wider in the handlebar view
const BEAM_WIDE_FPV = 1.6; // the pool on the road is this much wider in the handlebar view
const BEAM_REACH = 1.2075; // (1.15, then 5% further)
// // the beam reaches this much further down the road than it first did
const HEAD_FWD = 2.1; // m further down the road the beam reaches than BEAM_REACH alone
const BEAM_DOWN = Math.atan2(1.05, 8.9 * BEAM_REACH + HEAD_FWD); // the lamp's aim below level: its pool lands about 12 m ahead
// the headlight's own light in the toon shader (materials.js uHead*): colour, strength by day and
// by night, cone half-angles (outer, inner, rad) and reach (m)
const HEAD_COL = new THREE.Color('#ffd9a0');
const HEAD_DAY = 0.99, HEAD_NIGHT = 7.7; // (10% over 0.9 and 7)
const HEAD_OUTER = 0.5, HEAD_INNER = 0.22, HEAD_RANGE = 44;
// looks to choose from: light bands (0 smooth), halo round the lamp, a light shaft in the air,
// a star flare, and how much of the painted pool on the road is kept
export const HEAD_STYLES = {
  clean: { bands: 0, halo: 0.35, shaft: 0, flare: 0, pool: 0.5 },
  halo: { bands: 0, halo: 1, shaft: 1, flare: 0, pool: 0.35 },
  retro: { bands: 4, halo: 0.6, shaft: 0, flare: 1, pool: 0 },
};

const FPS = 24;
// The frame of the REF riding animation (REF/010_anim.blend, see tools/blender/export_bike.py) the
// rider is built on. Its lean (the Tilt bone) and steering (the Fork bone) are set here instead.
const POSE = { neutral: 105 };

// ---- riding: lean, steering and the rider's body, after the REF 010_anim rig ----
// In the REF the bars move about half a second ahead of the lean (Fork keys 138/183 lead Tilt keys
// 149/195), up to ~15° each way, and the rider's pelvis slides ~10 cm forward into the hard lean.
// Here the bike leans first, from the real sideways pull (atan(a/g), like a real bike) plus the
// rider's own input; the bars flick the other way as a lean starts (counter-steer), and only turn
// properly into the bend once the lean is near its limit or the bike is slow: the hard turns.
const CUT_HARD = 0.8; // full stick: this much more sideways speed than a straight-line share of the stick
const CUT_SNAP = 6; // 1/s quicker response at full stick
const RAMP_KICK = 5; // m/s added as the bike leaves a ramp jump (the landing adds its own)
const TURN_ACC = 32.23; // m/s²: sideways pull from full stick (before CUT_HARD); a bend needs v²/R of it (13, then 40% more, then 10% more, then 10% more, then 21% more twice, each for 10% more speed)
const TURN_GRIP = 2.517; // share of CORNER_GRIP the stick can use before the tyres let go (1.15, then 40% more, then 30% more, then 10% more, then 10% more)
const PSI_MAX = 1.0; // rad: most the bike can point off the road's direction
const LEAN_GAIN = 0.55; // share of the physical lean angle in a bend, atan(v²/R / g)
const LEAN_INPUT = 0.18; // rad of lean from full stick at speed, before the bike even turns
const LEAN_MAX = 0.48; // rad (27°): more and the bars leave the first-person view
const LEAN_HZ = 9; // how quick the lean follows (spring rate, rad/s)
const LEAN_DAMP = 0.8;
const BARS_MAX = 0.55; // rad of handlebar lock
const BARS_KIN = 2.5; // the true steering angle (wheelbase × path curvature) is tiny at speed: shown this much bigger
const BARS_SHARP = 0.34; // rad the rider turns in on a hard turn
const BARS_COUNTER = 0.03; // s: the counter-steer flick, as lean rate pushed into the bars the other way
const BARS_HZ = 11;
const BARS_DAMP = 0.7;
const WHEELBASE = 1.45; // m
const HANG = 0.17; // m the hips slide to the inside at full lean
const HANG_FWD = 0.09; // m forward (REF pelvis_CTRL keys 139-149)
const BODY_IN = 0.32; // share of the bike's lean the upper body adds, into the turn
const HEAD_LEVEL = 0.62; // share of the lean the head takes back out, toward the horizon
const LOOK_IN = 0.55; // how far the head turns to look through the bend
const KNEE_OUT = 0.22; // rad the inside knee opens at full lean
const RAMP_CATCH = 1.8; // m either side of a ramp's centre that launches you: the slab's width and a little over, so an angled run at it still takes off
const RAMP_EARLY = 1.2; // m before the slab's foot that still counts as riding onto it
const RAMP_LATE = 0.3; // m past the slab's top that still takes off (was 0.6 short of it)
const KNEE_GAP = 0.04; // m the outside knee keeps out past where it sits upright, at full lean
// a five-speed box, for the engine's sound and a jolt at each change up: the share of the route's
// normal top speed (vmax) each gear revs out at. First to third are changed by the real speed, third
// carrying the bike up to top speed; fourth and fifth are very tall, each coming in after
// CRUISE_SHIFT s at top speed (the speed can't call for them) and each adding a little top speed
// (`TALL_TOP`), so fifth cruises 5% faster. The boost never changes up, and held past KICKDOWN it
// drops a gear and onto the rev limiter
export const GEARS = [0.4, 0.72, 1.12, 1.35, 1.6];
const TALL_TOP = [0, 0, 0, 0.025, 0.05]; // share of vmax each gear adds to the top speed
const CRUISE_FROM = 2; // from third, the next change waits CRUISE_SHIFT s at top speed
const CRUISE_DROP = 0.9; // share of vmax below which the tall gears change back down
const CRUISE_SHIFT = 5; // s held in each top-speed gear before the next
const KICKDOWN = 1; // s of boost before the bike drops a gear
const CORNER_SHIFT = 0.25; // s of hard cornering before it drops a gear
const CORNER_HOLD = 0.8; // s it holds the lower gear after the corner
const SHIFT_UP = 0.97; // share of a gear's top the bike changes up at
const SHIFT_DOWN = 0.8; // ...and down, as a share of the gear below's top
const SHIFT_T = 0.4; // s each change up takes: the drive cuts and the rider lurches
const SHIFT_PULL = 0.25; // share of the acceleration left while it does
const SHIFT_BACK = 0.5; // rad the rider is thrown back as the next gear bites: half the boost's throw
const SHIFT_SLIDE = 0.15; // m the hips slide back on the seat with it (half the boost's)
const SHIFT_LAG = 0.3; // s after the change that the throw comes
const BOOST_BACK = 1.0; // rad the boost throws the rider back, arms straight to hold on, head nearly over the package: most as it fires, then settling to BOOST_HOLD of it
const BOOST_SLIDE = 0.3; // m the hips slide back on the seat toward the package with it
const BOOST_HOLD = 0.4;
const THROW_WHIP = 0.6; // share of the throw back the head follows (the rest it brings back to look down the road)
const BRAKE_BACK = 0.134; // rad the rider braces back on the brakes (0.08, +20%, then +40%)
// The rider's body is sprung: knocks throw it about and it settles back (pitch forward rad, sideways
// rad, hips down m), each a spring at REACT_HZ with REACT_DAMP, so it overshoots once
// The rider moves at RIDER_PACE of the speed it first had (40% slower) and is drawn at RIDER_FPS,
// held between, like a stop-motion puppet on the smoothly moving bike (the hands still follow the bars)
const RIDER_PACE = 0.6;
const RIDER_FPS = 12;
const REACT_HZ = 11 * RIDER_PACE;
const REACT_DAMP = 0.32;
const SLAM_PITCH = 5.5 * RIDER_PACE; // rad/s the body is thrown forward by a landing, per second of air (capped at SLAM_MAX)
const SLAM_DROP = 2.0 * RIDER_PACE; // m/s the hips are slammed down by it
const SLAM_MAX = 1.4;
const SLAM_SQUAT = 0.35; // share of the hips' drop the bike's suspension takes too
const CRASH_PITCH = 7 * RIDER_PACE; // rad/s thrown forward into the bars by a crash
const BUMP_LAT = 5 * RIDER_PACE; // rad/s thrown sideways (against the shove) by a hit, at full strength
const ROOF_DUCK = 4 * RIDER_PACE; // rad/s: the helmet hits a tunnel roof and the rider ducks
// Shoved by a wreck, a rider, a bot or the rival (a jump in the sideways kick of more than HIT_MIN
// m/s): thrown away from it, the trailing arm flung off its grip and the trailing leg kicked out
// for balance, for HIT_T s; strength grows with the kick up to HIT_FULL m/s
const HIT_MIN = 1.2;
const HIT_FULL = 6;
const HIT_T = 0.45 / RIDER_PACE;
const HIT_ARM = 0.5; // share of the way to its flung-out spot the trailing hand goes (was all the way)
const SHIFT_POSE_T = SHIFT_T / RIDER_PACE; // s the rider's throw-back on a gear change lasts
// In the air: up on the pegs after STAND_AFTER s (hips up till the legs are almost straight, chest up by
// STAND_LEAN rad, feet kept on the pegs by IK); off the edge or into a hole, arms and legs flail;
// a long flight (past WINDMILL s) starts the arms going a little too
const STAND_AFTER = 0.12;
const STAND_STRAIGHT = 0.96; // share of the legs' full length from hip to peg standing up: almost straight
const STAND_LEAN = -0.22; // (negative: the chest comes up, standing tall)
const WINDMILL = 2.2; // (1.1 till they stood up over the bars: that pose holds on to them)
const WINDMILL_K = 0.3; // share of a full flail on a long flight
// ...and once the flight has lasted TALL_AFTER s they stand right up over the bars (the owner's motocross photo):
// legs all but straight, hips over the pegs, chest up, arms reaching down to the grips, eyes ahead
const TALL_AFTER = 0.4, TALL_IN = 5; // s, 1/s it eases in at
const TALL_LIFT = 0.17, TALL_BACK = -0.09, TALL_LEAN = -0.34; // m the hips go on up and (negative: forward, over the pegs and clear of the boxes) back, rad the chest comes up
const FLAIL_HZ = 1.9 * RIDER_PACE; // arm swings a second
// Off the edge or down a hole: the bike drops all the way to whatever is below, the rider limp (ragdoll.js), then blows
// up there (drones.bikeBlast throws its parts about) and flings the rider. From DEATH_T s after it began any fresh press puts them back on the road (a bot goes
// at once); till then the wreck burns on beside them
const DEATH_T = 1.25; // s (the owner's number)
const BOOM_MIN = 0.6; // s a bot lies there after its bike blows up
const FALL_MAX = 4; // s it falls at most
const FALL_OUT = 5; // m past the barrier it drifts at most, so it comes down clear of the buildings
const FALL_DRAG = 0.06; // share of its speed down the road left after a second
const THROW_UP = 16, THROW_ON = 7, THROW_OUT = 2.5; // m/s the blast throws the rider up, on down the road and outward
const SHIFT_DIP = 0.108; // rad the front kicks up
const TUCK = 0.08; // rad the rider folds down over the tank at top speed (more boosting; was 0.16)
const UPRIGHT = 0.45; // rad the rider sits up from the REF frame's crouch (~65° off upright), to about 45° at speed
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _lw = new THREE.Vector3(), _ld = new THREE.Vector3(), _lr = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const WHEEL_R = 0.37;
// Largest visible wheel turn per frame: faster spin strobes the spokes and tread into a still or backward wheel.
const WHEEL_MAX_STEP = 0.45;
const AXLE = new THREE.Vector3(1, 0, 0);
const _spin = new THREE.Quaternion();
const G = 27.6; // m/s²: the bike's pull back to earth (24, then 15% heavier so it comes down from jumps sooner)
const ROOF_CLEAR = 1.9; // m from the wheels to the top of the rider's helmet: under a tunnel roof the bike can rise to TUNNEL_H less this
const ROOF_KNOCK = 3; // m/s it's knocked back down at when the helmet hits the roof
const ROOF_SLOW = 0.9; // share of its speed it keeps
const HOP_TIME = 1.0; // s in the air on a hop between the route and a side deck, either way
// Sharp turns: the road only holds the bike round a bend up to this much sideways pull (m/s², v²/R).
// Past it the bike slides wide by CORNER_SLIDE m/s per m/s² over, so a tight bend has to be taken slower.
export const CORNER_GRIP = 21.96; // (15, then 21% more twice, each with a 10% faster top speed, since a bend at speed needs v² of it)
const CORNER_SLIDE = 0.35;
// A kicker throws the bike all the way across to a higher deck only at this share of top speed or more
const KICK_FULL = 0.75;
const LEAP_POP = 1.0; // m/s of extra sideways push as the bike leaves an open edge
const BLOCK_RAMP = { rise: 2.2, home: true }; // a fallen building's rubble heap: a ramp that throws you back over to the freeway
// coming down on a wreck from the air, the bike bounces off its roof and rides on, no speed lost
const ROOF_CATCH = 1.1; // m under the roof its wheels can be and still get up onto it (lower, it's a crash)
const ROOF_HOP = 3, ROOF_BOUNCE = 0.35; // m/s it's thrown back up at least, and share of its fall it keeps
const ROOF_MIN_V = 9; // m/s it leaves the roof with at least, so it can't end up parked on one
const LAND_MARGIN = 0.2; // m past a deck's edge that still counts as landing on it
// In the air the bike keeps the line it left on: the road bends away under it, and only a little
// of the stick still turns it (AIR_STEER of TURN_ACC). Clear the barrier on the outside of a bend
// and it flies off the level. Ramps and kickers push it up, never sideways: hit one at an angle
// and it carries on along that angle (onto a side deck if it reaches, back down where it took off
// if not, or into the gap between); hit it straight and it carries on straight.
const ROLL_V = 3; // m/s: below this the bike turns and drifts only as much as it rolls, so standing still it stays put
const AIR_STEER = 0.28; // (was 0.18)
// crests: the tyres can only hold the bike down on a hill's crown this hard (m/s²); ride over one
// faster than that and it leaves the road on the line it was climbing, and lands down the far side
const CREST_G = 14;
const CREST_MIN_V = 8; // m/s: slower than this it never lifts

/** Freeze one frame of a clip into a single-key pose clip (robust to float32 key times). */
function poseClip(clip, name, frame) {
  const t = frame / FPS;
  const tracks = clip.tracks.map((tr) => {
    const v = Array.from(tr.createInterpolant().evaluate(t));
    return new tr.constructor(tr.name, [0], v);
  });
  return new THREE.AnimationClip(name, 1 / FPS, tracks);
}

/**
 * Two-bone IK (shoulder > elbow > wrist), keeping the arm's current bend plane: bends the elbow to
 * the length the reach needs, then swings the whole arm onto the goal (world space).
 */
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _ax = new THREE.Vector3(), _ax1 = new THREE.Vector3();
const _gq = new THREE.Quaternion(), _rq = new THREE.Quaternion();
function ik2(arm, fore, hand, goal) {
  arm.getWorldPosition(_a); fore.getWorldPosition(_b); hand.getWorldPosition(_c);
  const lab = _b.distanceTo(_a), lcb = _c.distanceTo(_b);
  const lat = THREE.MathUtils.clamp(goal.distanceTo(_a), 0.01, (lab + lcb) * 0.999);
  const ang = (u, w) => Math.acos(THREE.MathUtils.clamp(u.dot(w), -1, 1));
  const ca = _c.clone().sub(_a).normalize(), ba = _b.clone().sub(_a).normalize();
  const ab = _a.clone().sub(_b).normalize(), cb = _c.clone().sub(_b).normalize();
  const ta = goal.clone().sub(_a).normalize();
  const acab0 = ang(ca, ba), babc0 = ang(ab, cb), acat0 = ang(ca, ta);
  const acab1 = Math.acos(THREE.MathUtils.clamp((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat), -1, 1));
  const babc1 = Math.acos(THREE.MathUtils.clamp((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb), -1, 1));
  _ax.crossVectors(ca, ba);
  if (_ax.lengthSq() < 1e-10) return;
  _ax.normalize();
  _ax1.crossVectors(ca, ta);
  // a rotation about a world axis, applied to a bone's local turn
  const turn = (bone, axis, a) => {
    if (!a || !isFinite(a)) return;
    bone.getWorldQuaternion(_gq).invert();
    _rq.setFromAxisAngle(axis.clone().applyQuaternion(_gq).normalize(), a);
    bone.quaternion.multiply(_rq);
    bone.updateWorldMatrix(false, true);
  };
  turn(arm, _ax, acab1 - acab0);
  turn(fore, _ax, babc1 - babc0);
  if (_ax1.lengthSq() > 1e-10) turn(arm, _ax1.normalize(), acat0);
}

/** The route's grade and its curvature at s, smoothed over a metre either side (L.py is per metre). */
function roadCurve(L, s) {
  const i = Math.max(1, Math.min(L.n - 3, Math.floor(s))), f = s - i, y = L.py;
  const g0 = (y[i + 1] - y[i - 1]) / 2, g1 = (y[i + 2] - y[i]) / 2;
  const c0 = y[i + 1] - 2 * y[i] + y[i - 1], c1 = y[i + 2] - 2 * y[i + 1] + y[i];
  return { grade: g0 + (g1 - g0) * f, curve: c0 + (c1 - c0) * f };
}

export class Player {
  /** remote: another RACE rider, posed from the network (see race.js): no spot light (a new light
   *  would recompile every shader mid-ride) and no skid marks. */
  constructor(scene, gltf, { remote = false } = {}) {
    this.remote = remote;
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    // root > wheelie pivot (at the rear tyre) > body > lean > model
    this.pivot = new THREE.Group();
    this.pivot.position.copy(REAR_CONTACT);
    this.root.add(this.pivot);
    this.body = new THREE.Group();
    this.body.position.copy(REAR_CONTACT).negate();
    this.pivot.add(this.body);
    this.lean = new THREE.Group();
    this.lean.position.y = RIDE_LIFT;
    this.body.add(this.lean);
    this.exhaustPos = new THREE.Vector3();
    this.exhaustDir = new THREE.Vector3();
    this.scene = scene;
    this.skids = remote ? null : new Skids(scene);
    this.skid = { rear: 0, front: 0 };
    this.rearPos = new THREE.Vector3();
    this.grip = 1;
    this.frontPos = new THREE.Vector3();
    this.model = gltf.scene;
    this.lean.add(this.model);
    scene.add(this.root);

    this.mixer = new THREE.AnimationMixer(this.model);
    const clip = gltf.animations[0];
    this.actions = {};
    for (const [k, f] of Object.entries(POSE)) {
      const sub = poseClip(clip, k, f);
      const a = this.mixer.clipAction(sub);
      a.setLoop(THREE.LoopRepeat);
      a.play();
      a.setEffectiveWeight(k === 'neutral' ? 1 : 0);
      this.actions[k] = a;
    }
    this.mixer.update(0);
    this.rigUp();

    this.wheels = [];
    this.model.updateMatrixWorld(true);
    for (const n of ['wheel_front', 'wheel_back']) {
      const w = this.model.getObjectByName(n);
      if (!w) continue;
      // Wheel meshes have their origin on the hub and the axle along local X (tools/blender/export_bike.py).
      // Spin about that axle, signed so the top of the tyre rolls forward (+Z in bike space).
      const axle = AXLE.clone().applyQuaternion(w.getWorldQuaternion(new THREE.Quaternion()));
      this.wheels.push({ obj: w, base: w.quaternion.clone(), dir: Math.sign(axle.x) || 1, angle: 0 });
    }
    this.pov = this.model.getObjectByName('POV_CAM');
    // collapsing the neck takes the head and helmet with it, leaving no stub in front of the eye
    this.headBone = this.model.getObjectByName('neck_DEF') || this.model.getObjectByName('head_DEF');
    this.headHidden = false;
    this.courier = this.model.getObjectByName('courier');

    // Lights: headlight glow and the pool it throws down the road, a real spot light for
    // shadowed stretches (added once, so shaders compile once), and a red tail light.
    this.headGlow = glowSprite(glowMaterial('#ffe7b8', 0.9), 0.9);
    this.headGlow.position.set(0.02, 1.03, 0.88); // on the bike's centre line, like the headlight box
    // a wide soft halo and a star flare round the lamp (glow sprites share one shader)
    this.headHalo = glowSprite(glowMaterial('#ffd29a', 0.3), 1.8);
    const fm = new THREE.SpriteMaterial({ map: flareTexture(), color: '#fff0d0', opacity: 0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
    MATERIALS.add(fm);
    this.headFlare = glowSprite(fm, 2.6);
    this.lean.add(this.headHalo, this.headFlare);
    // the beam seen in the air: a faint cone of light from the lamp, strongest in the dark
    const len = 16, cone = new THREE.ConeGeometry(Math.tan(HEAD_OUTER * 0.8) * len, len, 20, 1, true)
      .translate(0, -len / 2, 0).rotateX(-Math.PI / 2);
    const sm = new THREE.MeshBasicMaterial({ map: shaftTexture(), color: HEAD_COL, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, fog: false, toneMapped: false });
    MATERIALS.add(sm);
    this.shaft = new THREE.Mesh(cone, sm);
    this.shaft.renderOrder = 3;
    this.shaft.scale.set(1, 0.3, 1); // flattened: a low beam spreads sideways and hardly rises
    this.shaft.visible = false;
    if (!remote) this.root.add(this.shaft);
    this.headStyle = 'halo';
    this.lampW = new THREE.Vector3();
    this.lampDirW = new THREE.Vector3(0, 0, 1);
    this.lampFlat = new THREE.Vector3(0, 0, 1); // which way the lamp faces, level
    this.tailGlow = glowSprite(glowMaterial('#ff3b2a', 0.85), 0.55);
    this.tailGlow.position.set(0.12, 0.8, -1.14);
    this.lean.add(this.headGlow, this.tailGlow);
    // the headlight box rides on the fork (REF rig: it turns with the bars): where the lamp sits and
    // which way it shines, in the Fork bone's own space, so the light can follow it every frame
    this.model.updateMatrixWorld(true);
    this.lampLocal = this.rig.fork.worldToLocal(this.headGlow.getWorldPosition(new THREE.Vector3()));
    this.lampDir = new THREE.Vector3(0, 0, 1).applyQuaternion(this.lean.getWorldQuaternion(new THREE.Quaternion()))
      .applyQuaternion(this.rig.fork.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 16 * BEAM_REACH + HEAD_FWD), new THREE.MeshBasicMaterial({
      map: beamTexture(), color: '#ffe2a8', transparent: true, opacity: 0.3, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    }));
    this.beam.rotation.x = -Math.PI / 2;
    this.beam.position.set(0, 0, 8 * BEAM_REACH + HEAD_FWD / 2);
    this.beam.renderOrder = 3;
    // the pool hangs off a rig at the lamp so it can follow the bike's lean and wheelie
    this.beamRig = new THREE.Group();
    this.beamRig.position.set(0.16, 0.06, 0.9);
    this.beamRig.add(this.beam);
    this.root.add(this.beamRig);
    this.beamBase = 0.3;
    if (!remote) this.addSpot();
    this.setLights(0.3);


    // Phone screen on the handlebars shows the live HUD canvas
    this.phoneMats = [];
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      [].concat(o.material).forEach((m) => { if (m.name === 'UI') this.phoneMats.push(m); });
    });

    // Courier's package stack on the rear rack (cardboard colors from FinalGameLook.png)
    const body = this.model.getObjectByName('Body') || this.model;
    this.pkg = new THREE.Group();
    const boxMats = ['#7e6048', '#8b7253', '#6a543f'].map((c) => toonMaterial({ color: c }));
    const sizes = [[0.52, 0.34, 0.46, 0, 0], [0.46, 0.3, 0.4, 0.03, 0.34], [0.36, 0.26, 0.32, -0.04, 0.62]];
    sizes.forEach(([w, h, d, ox, oy], i) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), boxMats[i]);
      b.position.set(ox, oy + h / 2, 0);
      b.rotation.y = (i - 1) * 0.12;
      b.castShadow = true;
      this.pkg.add(b);
    });
    this.pkgHome = { parent: body };
    this.attachPackage();

    this.F = {};
    this.reset();
  }

  addSpot() {
    this.spot = new THREE.SpotLight('#ffe2b0', 20, 45 * BEAM_REACH, 0.42, 0.7, 1.3);
    // the lamp rides the wheelie pivot; place() carries it round with the lean and swings its aim
    // exactly like the pool on the road, so the bright centre and the pool turn together
    this.spot.position.set(0.16, RIDE_LIFT + 1.05, 0.9);
    this.spot.target.position.set(0.16, RIDE_LIFT, 14 * BEAM_REACH + HEAD_FWD);
    this.body.add(this.spot, this.spot.target);
    // the headlight throws shadows of the road litter only (a cheap pass: one small batched mesh)
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(512, 512);
    this.spot.shadow.camera.near = 0.4;
    this.spot.shadow.camera.far = 40;
    this.spot.shadow.bias = -0.0006;
    this.spot.shadow.normalBias = 0.03;
    this.spot.shadow.camera.layers.set(LITTER_LAYER);
  }

  attachPackage() {
    // the first time (at build, in the neutral pose): place it in world space above the rear rack,
    // then parent it to the body bone so it leans with the bike. Later (snatched back from a thief)
    // reuse that spot: worked out again mid-lean or mid-wheelie it would sit crooked off the rack
    const parent = this.pkgHome.parent;
    if (!this.pkgHome.local) {
      this.root.updateMatrixWorld(true);
      const world = this.root.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.98, -0.72));
      parent.updateMatrixWorld(true);
      this.pkgHome.local = parent.matrixWorld.clone().invert().multiply(world);
    }
    this.pkgHome.local.decompose(this.pkg.position, this.pkg.quaternion, this.pkg.scale);
    parent.add(this.pkg);
    this.hasPackage = true;
    this.pkg.visible = true;
  }

  /** Snatched back: the boxes pop on the rack with a bright flashing glow. */
  flashPackage() {
    if (!this.pkgGlow) {
      this.pkgGlow = glowSprite(glowMaterial('#fff2a8', 0), 2.4);
      this.scene.add(this.pkgGlow);
    }
    this.pkgFlash = PKG_FLASH;
  }

  tickPackageFlash(dt) {
    if (!(this.pkgFlash > 0)) return;
    this.pkgFlash -= dt;
    const k = Math.max(0, this.pkgFlash / PKG_FLASH); // 1 → 0
    const t = 1 - k;
    // a quick pop that settles, and a glow that strobes as it fades
    const pop = 1 + 0.45 * Math.exp(-t * 9) * Math.cos(t * 30);
    this.pkgHome.local.decompose(this.pkg.position, this.pkg.quaternion, this.pkg.scale);
    this.pkg.scale.multiplyScalar(pop);
    this.pkg.getWorldPosition(this.pkgGlow.position);
    this.pkgGlow.material.opacity = k * (Math.floor(t * 12) % 2 ? 0.45 : 1);
    this.pkgGlow.scale.setScalar(1.4 + 2.2 * Math.exp(-t * 5));
    this.pkgGlow.visible = this.pkgFlash > 0;
  }

  detachPackage() {
    this.pkg.visible = false;
    this.hasPackage = false;
  }

  reset() {
    this.endLimp();
    this.s = 8;
    this.x = 0;
    this.v = 0;
    this.xdot = 0;
    this.steerVis = 0;
    this.steerIn = 0;
    this.roll = 0; // lean, rad (positive leans right)
    this.rollV = 0;
    this.bars = 0; // handlebar turn, rad (positive turns right)
    this.barsV = 0;
    this.latA = 0; // sideways pull of the turn the bike is making, m/s² (positive pulls right), smoothed
    this.turnA = 0; // and unsmoothed, from the physics
    this.yawPrev = null;
    this.yAir = 0;
    this.vy = 0;
    this.crest = false;
    this.boost = 0; // brief top-speed bump after landing a jump
    this.nitro = 1; // boost tank, 0..1
    this.tank = 1; // tank size, as a share of BOOST_TIME (RACE bots get a smaller one)
    this.refill = 1; // time to fill the tank, as a share of BOOST_REFILL (bots refill slower)
    this.nitroWait = 0;
    this.boosting = false;
    this.gear = 0;
    this.gearT = 0; // s in this gear
    this.cornerT = this.boostT = this.holdT = 0;
    this.cornerDown = this.kicked = false;
    this.rpm = 0; // 0 stopped .. 1 at the top of the gear (the rev limiter)
    this.shiftT = 0;
    this.throttle = 0;
    this.rev = 0; // revving on the line before a race (main.js, race.js): only the engine's sound follows it
    this.invuln = 0;
    this.crashT = 0;
    this.wheelie = 0; // front-wheel lift, radians
    this.wheelieV = 0;
    if (this.skids) this.skids.clear();
    this.kick = 0; // sideways shove from bouncing off a car, decays fast
    this.bumpCool = 0;
    this.trouble = 0; // recent-crash meter; thief drones only come for a courier who keeps hitting things
    this.hazardIdx = 0;
    this.scrape = 0;
    this.falling = null;
    this.wreckBike(false);
    this.deck = null; // the shortcut deck being ridden, or null on the freeway
    this.deckY = 0; // its height above the freeway
    this.hop = null; // the jump across to it
    this.events = [];
    this.root.visible = true;
    this.pkg.visible = true;
    this.hasPackage = true;
  }

  setLevel(L) {
    this.L = L;
    this.reset();
    this.vmax = L.D.vmax;
    this.boostTop = L.D.boostTop || L.D.vmax * 1.7;
  }

  emit(type, data) { this.events.push({ type, ...data }); this.react(type, data); }

  /** Knocks to the rider's sprung body: a crash throws them forward, a glancing hit sideways, a tunnel roof ducks them. */
  react(type, data) {
    const R = this.rx;
    if (!R) return;
    // (a shove sideways is picked up from the kick itself in sprung(), whoever gave it)
    if (type === 'crash') R.pitchV += CRASH_PITCH;
    else if (type === 'roof') { R.pitchV += SLAM_PITCH * 0.35; R.dropV -= SLAM_DROP * 0.6; }
    else if (type === 'bump' && !data?.hazard) { R.pitchV += ROOF_DUCK; R.dropV -= SLAM_DROP * 0.5; }
  }

  update(dt, input, extraHazards) {
    const L = this.L;
    const F = frameAt(L, this.s, this.F);
    this.tickPackageFlash(dt);
    if (this.falling) { this.updateFall(dt, F, input); return; }
    const s0 = this.s, x0 = this.x;
    // on a hop yAir can be below zero (climbing toward a higher deck) and still be in the air
    const air = this.yAir > 0 || !!this.hop;
    const sh = this.deck ? deckShape(L, this.deck, this.s, this.sh || (this.sh = {})) : null;
    this.deckY = sh ? sh.dy : 0;

    // ---- boost: pushes the bike up to its real top speed while the tank lasts ----
    this.boosting = !!input.boost && this.nitro > 0 && this.crashT <= 0;
    if (this.boosting) {
      this.nitro = Math.max(0, this.nitro - dt / (BOOST_TIME * this.tank));
      this.nitroWait = BOOST_DELAY;
    } else if ((this.nitroWait -= dt) <= 0) this.nitro = Math.min(1, this.nitro + dt / (BOOST_REFILL * this.refill));
    const throttle = input.gas || this.boosting;
    // the rider hangs on as the boost shoves the bike out from under them
    this.boostT = this.boosting ? (this.boostT || 0) + dt : 0;
    const pull = this.boosting ? BOOST_BACK * (BOOST_HOLD + (1 - BOOST_HOLD) * Math.exp(-3 * RIDER_PACE * this.boostT)) : 0;
    this.boostLean = (this.boostLean || 0) + (pull - (this.boostLean || 0)) * Math.min(1, dt * (this.boosting ? 14 : 4 * RIDER_PACE)); // (thrown back hard as it fires, easing forward slowly)

    // ---- longitudinal ----
    const vmax = (this.boosting ? this.boostTop : this.vmax * (1 + TALL_TOP[this.gear])) + this.boost;
    let acc = 0;
    if (this.boosting) acc += 22 * (1 - this.v / vmax) + 4;
    else if (this.v > vmax + 0.5) acc -= 4 + (this.v - vmax) * 0.3; // easing back down once the boost is spent
    else if (input.gas) acc += (15 * (1 - this.v / vmax) + 1.5) * 1.2;
    else acc -= 3 + this.v * 0.02;
    if (input.brake) acc -= 26;
    if (this.crashT > 0) acc = Math.min(acc, 0);
    // a change up: the drive cuts for a moment
    if (this.shiftT > 0) { this.shiftT = Math.max(0, this.shiftT - dt); if (acc > 0) acc *= SHIFT_PULL; }
    if (air) acc *= 0.2;
    acc -= F.slope * 9.8 * 0.6;
    this.v = Math.max(0, Math.min(this.v + acc * dt, Math.max(vmax + 2, this.v)));

    // ---- wheelies: hard acceleration lifts the front wheel, up to 45° (less in first person) ----
    const cap = this.headHidden ? 0.26 : WHEELIE_MAX;
    let want = 0;
    if (throttle && !air && this.crashT <= 0) want = THREE.MathUtils.clamp((acc - 6) / 10, 0, 1) * cap * (1 - 0.5 * Math.abs(input.steer));
    // boosting always stands the bike up on its back wheel
    if (this.boosting && !air) want = Math.max(want, cap * (0.72 + 0.06 * Math.sin(this.s * 0.15)) * (1 - 0.35 * Math.abs(input.steer)));
    this.wheelieV += ((want - this.wheelie) * 38 - this.wheelieV * 7.5) * dt;
    this.wheelie += this.wheelieV * dt;
    // the front tyre slaps back down with a little bounce
    if (this.wheelie < 0) { this.wheelie = 0; this.wheelieV = Math.abs(this.wheelieV) * 0.25; }
    if (this.wheelie > cap) { this.wheelie = cap; this.wheelieV = 0; }
    this.launch = throttle ? acc : 0;
    this.throttle = throttle ? 1 : 0;
    // ---- gears ----
    const top = this.vmax;
    // a hard corner drops a gear (held through the bend), and so does a boost held past KICKDOWN
    const hard = !air && this.v > 14 && (this.slide !== 0 || Math.abs(this.turnA) > 0.75 * CORNER_GRIP * this.grip * TURN_GRIP);
    this.cornerT = hard ? this.cornerT + dt : 0;
    if (!hard) this.cornerDown = false;
    this.boostT = this.boosting ? this.boostT + dt : 0;
    if (!this.boosting) this.kicked = false;
    this.holdT = hard && this.cornerDown ? CORNER_HOLD : Math.max(0, this.holdT - dt);
    const down = () => { this.gear--; this.gearT = 0; this.emit('downshift', { gear: this.gear }); };
    if (this.gear > 0 && this.cornerT > CORNER_SHIFT && !this.cornerDown) { this.cornerDown = true; this.holdT = CORNER_HOLD; down(); }
    else if (this.gear > 0 && this.boostT > KICKDOWN && !this.kicked) { this.kicked = true; down(); }
    else if (this.gear < GEARS.length - 1 && !air && !this.boosting && this.holdT <= 0 &&
      (this.v > GEARS[this.gear] * top * SHIFT_UP ||
        (this.gear >= CRUISE_FROM && throttle && this.gearT >= CRUISE_SHIFT && this.v > top * SHIFT_UP))) {
      this.gear++;
      // (a sudden jump in speed, a respawn or a skipped opening, runs up through the gears unheard)
      if (throttle && this.gearT > 0.3) { this.shiftT = SHIFT_T; this.shiftWait = SHIFT_LAG; this.emit('shift', { gear: this.gear }); }
      this.gearT = 0;
    } else if (this.gear > 0 && this.v < (this.gear > CRUISE_FROM ? CRUISE_DROP * top : GEARS[this.gear - 1] * top * SHIFT_DOWN)) { this.gear--; this.gearT = 0; }
    this.gearT += dt;
    // revs: the road speed over the gear's top (past 1: the limiter)
    let rpm = this.v / (GEARS[this.gear] * top);
    // only the boost and the air take it onto the limiter
    if (!this.boosting) rpm = Math.min(rpm, this.holdT > 0 ? 0.96 : 1);
    this.rpm = Math.max(0, Math.min(1.05, rpm));
    this.braking = input.brake && this.v > 5;
    this.boost = Math.max(0, this.boost - dt * 2.2);

    // ---- lateral ----
    const steer = this.crashT > 0 ? 0 : input.steer;
    this.free = !(input.auto || input.assist); // the rider's own bike, not the autopilot or a bot
    const latMax = (3.5 + Math.min(this.v, 45) * 0.17) * 1.2;
    // full stick cuts hard: the last of the stick's travel is worth much more than the first
    const cut = 1 + CUT_HARD * Math.abs(steer) ** 3;
    // the road's bend here, as heading change per metre (heading increases to the left)
    const curv = (L.hd[Math.min(L.n - 1, Math.floor(this.s) + 1)] - L.hd[Math.floor(this.s)]) || 0;
    if (input.auto || input.assist) {
      // the ramp autopilot and the bots: carried round the bends, the stick sets the sideways speed
      const target = steer * latMax * cut * (air ? 0.45 : 1);
      this.xdot += (target * Math.min(1, this.v / ROLL_V) - this.xdot) * Math.min(1, dt * (10.8 + CUT_SNAP * Math.abs(steer)));
      const over = Math.abs(curv) * this.v * this.v - CORNER_GRIP * this.grip;
      this.slide = !input.auto && !air && over > 0 ? Math.sign(curv) * over * CORNER_SLIDE : 0;
      this.x += (this.xdot + curv * this.v * this.v * 0.035 + this.slide) * dt;
      this.turnA = air ? 0 : -curv * this.v * this.v;
    } else {
      // the rider's bike: it holds its own heading, so a bend curves away under it and only the
      // stick turns it, as hard as the tyres grip (less on a wet road; past that it runs wide)
      const v = this.v, vk = Math.max(v, ROLL_V), rolls = v / vk;
      // heading off the road's, right positive. Kept as an angle, not worked back from the sideways
      // speed, so a change of speed (a ramp's kick, a landing, the boost) never swings the bike's line;
      // only when something else set the sideways speed (a wall, a crash) is it read from that
      let psi = this.xdot === this.xdotOut ? this.psi : Math.asin(THREE.MathUtils.clamp(this.xdot / vk, -0.95, 0.95));
      const want = steer * rolls * TURN_ACC * cut * (air ? AIR_STEER : 1);
      const grip = CORNER_GRIP * this.grip * TURN_GRIP;
      const a = air ? want : THREE.MathUtils.clamp(want, -grip, grip);
      this.slide = !air && Math.abs(want) > grip ? -Math.sign(want) * (Math.abs(want) - grip) * CORNER_SLIDE : 0;
      psi = THREE.MathUtils.clamp(psi + (curv * v + a / vk) * dt, -PSI_MAX, PSI_MAX);
      this.psi = psi;
      this.xdot = this.xdotOut = v * Math.sin(psi);
      this.x += this.xdot * dt;
      this.turnA = a;
    }
    this.x += this.kick * dt;
    this.kick *= Math.exp(-dt * 4.5);

    const lim = F.half + SHOULDER - 0.45;
    this.scrape = 0;
    if (this.hop) {
      // carried across the gap, onto a side deck or back to the route; steering only nudges
      const hp = this.hop;
      hp.t += dt;
      if (hp.vx !== undefined) {
        // a real leap: carried by the sideways speed it left with, steering only nudges; short of the far side, it falls
        // (the rider's bike adds its own sideways speed, bend and air steering included, to the push)
        this.x = hp.xp + (hp.vx + this.xdot * (hp.free ? 1 : 0.25)) * dt;
        hp.xp = this.x;
      } else {
        const k = THREE.MathUtils.smoothstep(hp.t / (hp.T || HOP_TIME), 0, 1);
        hp.x0 += this.xdot * dt * 0.5;
        const to = hp.back ? hp.tx : sh.off;
        this.x = hp.x0 + (to - hp.x0) * k;
        if (hp.t >= (hp.T || HOP_TIME)) this.hop = null;
      }
      if (!hp.back) this.deckOff = sh.off;
    } else if (sh) {
      // on a side deck: its own barriers, until it opens into the freeway at the merge
      // the deck bends and closes in on the freeway: ride along with it
      if (this.deckOff !== undefined && !sh.joined) this.x += sh.off - this.deckOff;
      this.deckOff = sh.off;
      const par = this.deck, side = par.side;
      const edge = side * (sh.off * side - sh.half - SHOULDER + sh.bite); // a broken inner edge
      const gap = this.linkAt(par, 'off', 'gap');
      const ramp = this.offRamp(par);
      if ((sh.broken || gap) && side * (this.x - edge) < 0.15) this.hopBack(F, false, null, (this.x - x0) / Math.max(dt, 1e-3) - side * LEAP_POP);
      // a kicker on a lower deck: back up and over onto the freeway
      else if (ramp) this.hopBack(F, true, ramp);
      // the deck runs out at its crumbled tip, or rubble from a fallen building throws you back
      else if (par.exit === 'drop' && this.s > par.s1 - 7) this.hopBack(F, false);
      else if (par.exit === 'block' && this.s > par.s1 - BLOCK_LEAD) this.hopBack(F, true, BLOCK_RAMP); // its rubble heap is a ramp home
    }
    if (!this.hop && sh && this.deck) {
      const side = this.deck.side, w = sh.half + SHOULDER - 0.45;
      const inner = side * (sh.off * side - w);
      // the lane runs out: the outer barrier closes in to the freeway's
      const outer = side * (lim + ((sh.off * side + w) - lim) * sh.phK);
      // where its lane runs out the deck funnels you into the freeway rather than scraping you along
      if (side * (this.x - outer) > 0) {
        if (sh.joined) this.x += (outer - this.x) * Math.min(1, dt * 5);
        else this.wall(outer, dt);
      }
      else if (!sh.joined && !sh.broken && !this.linkAt(this.deck, 'off', 'gap') && side * (this.x - inner) < 0) this.wall(inner, dt);
      if ((sh.joined && side * this.x < lim) || this.s >= this.deck.s1) { this.deck = null; this.deckY = 0; this.deckOff = undefined; }
    } else if (!this.hop && !this.deck) {
      // where the edge has broken away there is no barrier to stop you riding off
      const open = this.brokenSide(this.x);
      // no barrier beside a lower side deck: ride off the edge and drop onto the deck
      const below = Math.abs(this.x) > lim ? this.dropTo(Math.sign(this.x)) : null;
      if (below) this.hopOn(below, (this.x - x0) / Math.max(dt, 1e-3) + Math.sign(this.x) * LEAP_POP);
      else if (Math.abs(this.x) > lim && !open) {
        const side = Math.sign(this.x);
        // past the barrier's far face
        const beyond = Math.abs(this.x) > F.half + SHOULDER + BARRIER_W + 0.45;
        if (this.free && (beyond || this.yAir > this.barrierH())) {
          // flying over it (or already past it): a lower side deck there catches you, if you reach it; otherwise off the level
          const deck = this.yAir > 0 ? this.deckBelow(side) : null;
          if (deck) this.hopOn(deck, side * LEAP_POP);
          else if (beyond && this.yAir < BARRIER_H) { this.fall({ s0: this.s, side }, side); this.falling.vx = this.xdot * 0.5; return; }
        } else this.wall(side * lim, dt);
      }
    }
    this.steerVis += (steer * Math.min(1, this.v / 8) - this.steerVis) * Math.min(1, dt * 6);
    this.barIn = air ? 0 : steer; // the bars answer the stick even standing still
    this.steerIn = air ? 0 : steer * Math.min(1, this.v / 8);

    // ---- vertical (jumps) ----
    // the road under the bike: its grade (vy is the bike's own climb; yAir is over the road, which rises and falls under it)
    const rc = roadCurve(L, this.s);
    const roadVy = Math.max(0, this.v) * rc.grade;
    if (!air && !this.deck && !this.falling && this.v > CREST_MIN_V && -rc.curve * this.v * this.v > CREST_G) {
      // over a crest too fast for the tyres to hold: it leaves the road climbing as the road was
      this.vy = roadVy;
      this.yAir = 0.02;
      this.crest = true;
    }
    if (this.yAir > 0 || this.vy > 0 || this.hop) {
      // (vy is world-vertical off a crest; a ramp or a hop throws it relative to the road as before)
      if (this.crest) this.yAir += (this.vy - roadVy) * dt;
      this.vy -= G * dt;
      if (!this.crest) this.yAir += this.vy * dt;
      // a tunnel's roof: rise into it and it knocks the bike back down to the road
      if (!this.deck && this.yAir > TUNNEL_H - ROOF_CLEAR && (sectionAt(L, this.s)?.type === SEC.TUNNEL || sectionAt(L, this.s + 1.5)?.type === SEC.TUNNEL)) { // (flying in high, it hits the portal)
        this.yAir = TUNNEL_H - ROOF_CLEAR;
        this.vy = (this.crest ? Math.min(this.vy, roadVy) : Math.min(this.vy, 0)) - ROOF_KNOCK;
        if (!this.jumped) this.v *= ROOF_SLOW;
        this.emit('bump', {});
      }
      // (the rider's own leap judges its landing itself: below the deck it aimed for is still the air over the freeway)
      if (this.hop?.free && this.freeLanding(F)) return;
      // (off a crest it lands as soon as the road comes up to meet it, even climbing: the far side may be a rise)
      if (!this.hop?.free && this.yAir <= 0 && (this.vy <= 0 || this.crest)) {
        if (this.hop && this.hop.vx !== undefined && !this.hopLands(F)) { this.gapFall(); return; }
        this.hop = null;
        this.yAir = 0;
        this.vy = 0;
        // a ramp jump's landing gives a kick; coming down off a crest doesn't
        if (!this.crest) { this.boost = 7; this.v = Math.max(this.v, Math.min(this.v + 5, this.vmax + 7)); }
        this.crest = this.jumped = false;
        this.emit('land');
      }
    }

    // a shortcut on the inside of a bend is shorter than the freeway: the same speed covers more of the route
    if (sh) {
      const i = Math.floor(this.s);
      const curv = (L.hd[Math.min(L.n - 1, i + 1)] - L.hd[i]) || 0;
      // and a deck that bends away and back is longer than the route beside it
      const bend = this.deckOff !== undefined && this.deck ? deckShape(L, this.deck, this.s + 1, this.sh2 || (this.sh2 = {})).off - sh.off : 0;
      this.s += (this.v * dt) / THREE.MathUtils.clamp(Math.hypot(1 + this.x * curv, bend), 0.6, 1.6);
    } else this.s += this.v * dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.crashT = Math.max(0, this.crashT - dt);
    this.bumpCool = Math.max(0, this.bumpCool - dt);
    this.trouble = Math.max(0, this.trouble - dt * 0.04);

    this.collide(extraHazards, s0, x0);
    this.checkFall(F);
    this.pose(dt, F);
    this.updateSkids(F);
    this.trackExhaust();
  }

  /** Where the exhaust tip is now and which way it points (for the boost flame and smoke). */
  trackExhaust() {
    this.lean.updateWorldMatrix(true, false);
    this.lean.localToWorld(this.exhaustPos.copy(EXHAUST));
    this.exhaustDir.copy(EXHAUST_DIR).transformDirection(this.lean.matrixWorld);
  }

  /**
   * Back to the route from a side deck: off its broken edge or crumbled end (a drop, or a small
   * hop down), or thrown up and over by the rubble of a building fallen across it.
   */
  hopBack(F, rubble, ramp = null, vx) {
    const side = this.deck.side, par = this.deck;
    this.jumped = true;
    if (ramp) { this.yAir += ramp.rise * 0.6; this.rampKick(); }
    this.yAir += this.deckY;
    this.deck = null;
    this.deckY = 0;
    this.deckOff = undefined;
    this.hop = { t: 0, x0: this.x, back: true, tx: side * (F.half - LANE_W * 0.55), T: HOP_TIME };
    // off a higher deck's open edge: a free leap that has to clear the gap back to the freeway
    if (vx !== undefined && this.yAir > 0.5) Object.assign(this.hop, { vx, xp: this.x, side });
    const T = !rubble && this.yAir > 1.5 ? (1.5 + Math.sqrt(1.5 * 1.5 + 2 * G * this.yAir)) / G : HOP_TIME;
    // the rider's bike keeps its own line: off an edge with a small pop, thrown back by rubble or a
    // kicker toward where it would have been carried, and it lands only if that reaches the freeway
    // (off a kicker: only its own line, so straight on lands back on the deck)
    if (this.free) Object.assign(this.hop, { vx: vx !== undefined ? -side * LEAP_POP : ramp && !ramp.home ? 0 : (this.hop.tx - this.x) / T, xp: this.x, side, free: true, par });
    if (!rubble && this.yAir > 1.5) {
      // off a higher deck's edge: a little pop over the lip, then the drop, however long it takes
      this.vy = 1.5;
      this.hop.T = (this.vy + Math.sqrt(this.vy * this.vy + 2 * G * this.yAir)) / G;
    } else this.vy = (G * HOP_TIME * HOP_TIME / 2 - this.yAir) / HOP_TIME;
    this.emit(rubble && !ramp ? 'bump' : 'jump', {});
  }

  /** A ramp jump throws the bike forward: a burst of speed over the top speed, easing off after. */
  rampKick() {
    this.boost = Math.max(this.boost, RAMP_KICK * 1.6); // lifts the speed cap for a moment
    this.v = Math.min(this.v + RAMP_KICK, Math.max(this.v, this.vmax + RAMP_KICK * 1.5));
  }

  /** The link of this kind and direction on a side deck that the bike is beside now, if any. */
  linkAt(par, dir, kind) {
    for (const l of par.links || []) if (l.dir === dir && l.kind === kind && this.s >= l.s && this.s <= l.s + l.len) return l;
    return null;
  }

  /** A lower side deck on this side with no freeway barrier between here. */
  dropTo(side) {
    for (const par of this.L.parallels) if (par.side === side && this.linkAt(par, 'on', 'gap')) return par;
    return null;
  }

  /** Off the freeway's open edge, down onto a lower side deck. */
  hopOn(par, vx) {
    const sh = deckShape(this.L, par, this.s, this.sh || (this.sh = {}));
    this.deck = par;
    this.deckY = sh.dy;
    this.deckOff = undefined;
    if (this.yAir <= 0.05) this.vy = 1.2; // off the edge; a flight over the barrier keeps its own
    this.yAir = Math.max(0, this.yAir) - sh.dy;
    // a free leap: ride off the edge with enough sideways speed to clear the gap, or fall into it
    this.hop = { t: 0, x0: this.x, vx: this.free ? par.side * LEAP_POP : vx, xp: this.x, side: par.side, free: this.free, par };
    this.emit('jump');
  }

  /**
   * The rider's own leap between the freeway and a side deck: it comes down on whichever is under it
   * (the deck it left, if it didn't go far enough sideways), or into the gap between them. Heights
   * are tracked from the route, so a leap aimed at a deck that falls short drops on to the freeway.
   * True when it fell.
   */
  freeLanding(F) {
    const hp = this.hop, par = hp.par;
    const H = this.yAir + this.deckY; // height over the route
    let on = null, sy = 0;
    if (par) {
      const sh = deckShape(this.L, par, this.s, this.sh2 || (this.sh2 = {}));
      if (par.side * this.x > Math.abs(sh.off) - sh.half - SHOULDER + sh.bite - LAND_MARGIN && this.s < par.s1) { on = par; sy = sh.dy; }
    }
    // (the freeway only out to where the bike rides along its barrier: past that, at an open edge, is the leap off it)
    if (!on && Math.abs(this.x) < F.half + SHOULDER - 0.45) { on = 'road'; sy = 0; }
    // into the side of a higher deck, or down past both into the gap
    if ((on === par && on && H < sy - 0.8) || (!on && H < Math.min(0, par ? deckShape(this.L, par, this.s, this.sh2).dy : 0) - 0.5)) {
      hp.vx += this.xdot; // gapFall throws it on with its whole sideways speed
      hp.free = false;
      this.gapFall();
      return true;
    }
    if (!on || this.vy > 0 || H > sy) return false;
    // touch down: the surface under it becomes the one the bike rides
    this.deck = on === 'road' ? null : on;
    this.deckY = sy;
    this.deckOff = on === 'road' ? undefined : deckShape(this.L, on, this.s, this.sh || (this.sh = {})).off;
    this.hop = null; // the landing just after (in update) finishes it
    this.yAir = 0;
    this.vy = 0;
    this.crest = false;
    return false;
  }

  /** At the end of a leap: is the bike over the deck it was jumping for (the freeway, on the way back)? */
  hopLands(F) {
    const hp = this.hop;
    if (hp.back) return Math.abs(this.x) < F.half + SHOULDER + LAND_MARGIN;
    const sh = deckShape(this.L, this.deck, this.s, this.sh || (this.sh = {}));
    const inner = Math.abs(sh.off) - sh.half - SHOULDER + sh.bite;
    return hp.side * this.x > inner - LAND_MARGIN;
  }

  /** Came up short on a leap: drop into the gap between the decks. */
  gapFall() {
    const hp = this.hop;
    this.yAir += this.deckY;
    this.deck = this.hop = null;
    this.deckY = 0;
    this.deckOff = undefined;
    this.fall({ s0: this.s, side: hp.side }, hp.side);
    this.falling.vx = (hp.vx + (hp.free ? this.xdot : 0)) * 0.4;
  }

  /**
   * On a lower side deck: the kicker the bike is riding up now (null if none).
   */
  offRamp(par) {
    for (const l of par.links || []) {
      if (l.dir !== 'off' || l.kind !== 'ramp' || l.back === undefined || l.used) continue;
      const ds = this.s - l.s, dx = this.x - l.x;
      if (Math.abs(dx) < 1.45 && ds > l.back - 0.4 && ds < l.slabTop + 0.4) { l.used = true; return l; }
    }
    return null;
  }

  /** Scrape along a barrier at x = at. */
  wall(at, dt) {
    this.scrape = Math.sign(this.x - at) || Math.sign(this.x);
    this.x = at;
    this.xdot *= -0.2;
    if (!(this.jumped && this.yAir > 0)) this.v *= Math.pow(0.55, dt); // (free on a jump)
  }

  /** How high the freeway's side wall is here: tunnels and chutes can't be jumped out of. */
  barrierH() {
    const t = this.L.type[Math.floor(this.s)];
    return t === SEC.TUNNEL || t === SEC.NARROW ? Infinity : BARRIER_H;
  }

  /** A lower side deck beside the freeway on this side here, to land on after flying the barrier. */
  deckBelow(side) {
    for (const par of this.L.parallels) {
      if (par.side !== side || this.s < par.s0 + par.peel || this.s > par.s1 - 10) continue;
      if (deckShape(this.L, par, this.s, this.sh || (this.sh = {})).dy < 0) return par;
    }
    return null;
  }

  /** Is the barrier missing on the side of x here (a broken-off edge)? */
  brokenSide(x) {
    const side = Math.sign(x);
    for (const e of this.L.edges) {
      if (e.s0 - 0.6 > this.s) break;
      if (e.side === side && this.s <= e.s1 + 0.6) return true;
    }
    return false;
  }

  /** Rode into a hole in the deck or off a broken edge: drop, then pick up a bit before it. */
  checkFall(F) {
    if (this.yAir > 0.05 || this.falling || this.deck || this.hop) return;
    const L = this.L;
    for (const g of L.gaps) {
      if (g.s0 > this.s) break;
      const sp = gapSpan(g, this.s);
      // only the middle of a hole takes you down: clipping its edge is a near miss, not a fall
      // (a narrow one keeps a 0.7 m core, so a caved-in chute side still drops you)
      const m = sp && Math.min(Math.max(HOLE_GRACE, (sp[1] - sp[0]) * HOLE_GRACE_K), (sp[1] - sp[0]) / 2 - 0.35);
      if (sp && this.x > sp[0] + m && this.x < sp[1] - m) return this.fall(g, 0);
    }
    const w = F.half + SHOULDER;
    for (const e of L.edges) {
      // a near miss isn't a fall: only well over the drop, and not in the break's crumbled ends
      if (e.s0 + EDGE_END > this.s) break;
      if (this.s > e.s1 - EDGE_END) continue;
      if (e.side * this.x > w - edgeBite(e, this.s) + EDGE_GRACE) return this.fall(e, e.side);
    }
  }

  fall(src, side) {
    this.falling = { t: 0, src, side };
    this.boosting = false;
    this.wheelie = this.wheelieV = 0;
    this.skid.rear = this.skid.front = 0;
    this.vy = 0;
    this.emit('fall');
  }

  updateFall(dt, F, input) {
    const f = this.falling, L = this.L, s0 = this.s, x0 = this.x;
    f.t += dt;
    if (this.remote ? f.boom > BOOM_MIN : f.t > DEATH_T && input?.tap) { this.respawn(); return; }
    if (f.boom === undefined) {
      this.v *= Math.pow(FALL_DRAG, dt);
      // (down a hole it stays inside it, or it would end up under the road)
      if (f.src.s1 !== undefined && f.src.xc !== undefined) this.v = Math.min(this.v, Math.max(0, (f.src.s1 - 1.5 - this.s) * 5));
    }
    this.s += this.v * dt;
    this.x += (f.vx ?? f.side * 2.5) * dt;
    if (f.side) {
      const out = F.half + SHOULDER + BARRIER_W + FALL_OUT, lim = Math.max(out, f.out ?? (f.out = Math.abs(this.x))); // (already further out: no further)
      this.x = THREE.MathUtils.clamp(this.x, -lim, lim);
    }
    this.vy -= G * dt;
    this.yAir += this.vy * dt;
    let fr = frameAt(L, this.s, this.F);
    // up against a building: down its wall instead of through it (its roof is floorBelow's)
    const block = L.blockAt?.(fr.pos.x + fr.right.x * this.x, fr.pos.z + fr.right.z * this.x);
    if (block && fr.pos.y + this.yAir < block.top - 1) {
      this.s = s0; this.x = x0 - (f.walled ? Math.sign(x0) * 12 * dt : 0); // (already inside it: back out toward the road)
      this.v = f.vx = 0;
      f.walled = true;
      fr = frameAt(L, this.s, this.F);
    } else f.walled = false;
    const floor = this.floorBelow(fr) - fr.pos.y;
    if (f.boom === undefined) {
      if (this.yAir <= floor || f.t > FALL_MAX) {
        this.yAir = Math.max(this.yAir, floor);
        this.pose(0, fr);
        this.root.updateMatrixWorld(true);
        this.emit('explode', { pos: this.root.position.clone(), floor: fr.pos.y + floor }); // (the bike is still whole here: its parts are taken from where they are)
        f.boom = 0;
        this.vy = THROW_UP;
        this.v = THROW_ON;
        f.vx = f.side * THROW_OUT;
        this.wreckBike(true);
        this.limp(0, fr, true);
      }
    } else {
      f.boom += dt;
      if (this.yAir < floor && this.vy < 0) {
        // down again: a bounce, then they slide to a stop
        this.yAir = floor;
        this.vy *= -0.3;
        this.v *= 0.5; f.vx *= 0.5;
      }
    }
    this.pose(dt, fr);
    this.root.rotation.x = Math.min(1.2, f.t * 1.6);
    this.limp(dt, fr);
  }

  /** The height of what's under the bike in a fall: the ground, the water, a roof, or a road or rail line passing below. */
  floorBelow(fr) {
    const L = this.L, px = fr.pos.x + fr.right.x * this.x, pz = fr.pos.z + fr.right.z * this.x, y = fr.pos.y + this.yAir;
    const block = L.blockAt?.(px, pz);
    let floor = Math.max(GROUND_Y + 0.3, waterAt(L, this.s) ?? -1e9, block && block.top < y + 1.5 ? block.top : -1e9);
    for (const c of L.crossings) {
      if (c.over || Math.abs(c.s - this.s) > 60) continue;
      const C = frameAt(L, c.s, this.Fc || (this.Fc = {})), sn = Math.sin(c.ang), cs = Math.cos(c.ang), off = c.off || 0;
      const dx = px - C.pos.x - C.right.x * off, dz = pz - C.pos.z - C.right.z * off;
      if (Math.abs(dz * sn - dx * cs) < c.lanes * LANE_W / 2 + SHOULDER && C.pos.y + c.dy < y + 1.5) floor = Math.max(floor, C.pos.y + c.dy);
    }
    return floor;
  }

  /** The rider's ragdoll for this frame of a fall (made on its first), as the bike is now. blast: it has just gone up under them. */
  limp(dt, fr, blast = false) {
    if (!this.rigOk) return;
    if (!this.doll && this.headHidden) { this.setHeadHidden(false); this.held = null; this.pose(0, fr); } // (from first person: the whole body unfolded first)
    this.root.updateMatrixWorld(true);
    const right = fr.right, out = (this.falling?.vx ?? (this.falling?.side || 0) * 2.5);
    if (!this.doll) this.doll = new Ragdoll(this.rig, this.courier, _v.copy(fr.fwd).multiplyScalar(this.v).addScaledVector(right, out).setY(this.vy).clone(), right);
    if (blast) this.doll.blast(_v.copy(fr.fwd).multiplyScalar(THROW_ON).addScaledVector(right, Math.sign(out) * THROW_OUT).setY(THROW_UP).clone());
    this.doll.update(dt, fr.pos.x + right.x * this.x, fr.pos.z + right.z * this.x, this.floorBelow(fr), G);
  }

  /** Back in the saddle. */
  endLimp() { if (this.doll) { this.doll.end(); this.doll = null; } }

  /** The bike's own parts (and the boxes on it), in place: what the blast throws about. */
  bikeParts() {
    const out = [];
    this.model.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) out.push(o); });
    return out;
  }

  /** Blown up (the rider flies on without it), or whole again. */
  wreckBike(gone) {
    if (!!this.bikeGone === gone) return;
    this.bikeGone = gone;
    for (const o of this.bikeParts()) if (o.parent !== this.pkg) o.visible = !gone;
    this.pkg.visible = !gone && this.hasPackage;
    this.tailGlow.visible = !gone;
    this.headGlow.visible = !gone;
  }

  respawn() {
    const L = this.L;
    if (this.rx) this.rx.flail = 0;
    this.endLimp(); // back on the bike, hands on the grips
    const src = this.falling.src;
    this.falling = null;
    this.wreckBike(false);
    this.deck = this.hop = null;
    this.deckOff = undefined;
    this.deckY = 0;
    this.s = Math.max(10, src.s0 - 16);
    const F = frameAt(L, this.s, this.F);
    if (src.xc !== undefined) {
      // back on the side of the hole with more road
      const left = (src.xc - src.hw) + F.half, right = F.half - (src.xc + src.hw);
      this.x = left > right ? -F.half + left / 2 : F.half - right / 2;
    } else {
      this.x = -src.side * F.half * 0.35;
    }
    this.v = 6;
    this.xdot = 0;
    this.yAir = 0;
    this.vy = 0;
    this.crest = this.jumped = false;
    this.invuln = 1.6;
    this.trouble += 1;
    this.root.rotation.x = 0;
    // ramps behind the drop can be used again
    this.hazardIdx = 0;
    for (const h of L.hazards) if (h.type === 'ramp' && h.s > this.s) h.used = false;
    for (const par of L.parallels) for (const l of par.links || []) if (l.s > this.s) l.used = false;
    this.emit('respawn');
  }

  /** Where the camera should look: the courier, held at deck height while they fall. */
  get anchor() {
    if (!this.falling) return this.root.position;
    this._anchor = (this._anchor || new THREE.Vector3()).copy(this.root.position);
    this._anchor.y -= this.yAir;
    return this._anchor;
  }

  collide(extra, s0 = this.s, x0 = this.x) {
    const L = this.L;
    const hz = L.hazards;
    while (this.hazardIdx < hz.length && hz[this.hazardIdx].s < s0 - 12) this.hazardIdx++;
    const check = (h) => {
      const ds = this.s - h.s;
      const dx = this.x - h.x;
      if (Math.abs(ds) > h.hl + 7) return false;
      if ((ghost || this.hop) && h.type !== 'ramp' && (h.type !== 'car' || this.yAir <= 0)) return false;
      if (this.hop && h.type === 'ramp') return false;
      if (h.type === 'ramp') {
        // the slab runs from h.back to h.slabTop (metres along the road from the wreck's centre)
        const back = h.back ?? -5.8, top = h.slabTop ?? 0.4;
        // (still airborne off a crest, as a boost often is, it takes off from the slab as long as it's
        // low enough to have hit the wreck; above that it clears the wreck anyway)
        if (!h.used && !this.deck && Math.abs(dx) < RAMP_CATCH && ds > back - RAMP_EARLY && ds < top + RAMP_LATE && this.yAir < (h.rise || 1.3) + 0.3) {
          h.used = true;
          this.crest = false;
          this.jumped = true;
          const up = THREE.MathUtils.clamp((ds - back) / (top - back), 0, 1);
          const y0 = 0.01 + (h.rise || 1.3) * up;
          if (h.alt) {
            // kicker: across and onto the shortcut deck, landing on it after HOP_TIME
            this.deck = h.alt;
            this.deckY = deckShape(this.L, h.alt, this.s, this.sh || (this.sh = {})).dy;
            // how far across it carries depends on the speed it was hit at: too slow and it falls short into the gap
            const sh = deckShape(this.L, h.alt, this.s, this.sh || (this.sh = {}));
            const reach = Math.min(1.1, this.v / (this.vmax * KICK_FULL));
            this.hop = { t: 0, x0: this.x, xp: this.x, side: h.alt.side, vx: this.free ? 0 : ((sh.off - this.x) * reach) / HOP_TIME, free: this.free, par: h.alt };
            this.yAir = Math.max(this.yAir, y0) - this.deckY;
            this.vy = (G * HOP_TIME * HOP_TIME / 2 - this.yAir) / HOP_TIME;
          } else {
            this.vy = 5.2 + Math.min(this.v, 45) * 0.11 + (h.rise || 1.3) * 1.2;
            this.yAir = Math.max(this.yAir, y0);
          }
          this.rampKick();
          this.emit('jump');
          return false;
        }
        return false; // (its heap never knocks the bike: miss the slab and you ride on through)
      }
      const height = h.top || (h.model === 'truck' ? 2.9 : h.type === 'debris' ? 1.2 : 1.6);
      if (this.yAir >= height) return false;
      // nothing hit on a jump off a ramp costs anything: a wreck, however low it's met, is a bounce, and a downed drone is flown through
      const jump = this.jumped && this.yAir > 0;
      if (jump && h.type !== 'car') return false;
      if (h.type === 'car' && this.yAir > 0 && (jump || this.yAir > height - ROOF_CATCH) && this.overCar(h)) return this.roofHop(height);
      if (ghost || this.hop) return false;
      if (h.type === 'car' && h.rot !== undefined) return this.hitCar(h);
      if (Math.abs(ds) < h.hl + 0.9 && Math.abs(dx) < h.hw + 0.4) return this.crash(h, dx);
      return false;
    };
    // still flashing from a knock, it passes through wrecks, but a ramp still throws it (skipping
    // ramps too left it inside the wreck as the flashing ended, and it crashed)
    if (this.deck && this.hop) return; // (on the way over to a side deck)
    const ghost = this.invuln > 0 || this.bumpCool > 0;
    // at top speed the bike covers several metres a frame: test the path in short steps so it can't
    // skip over a hazard; a hit leaves the bike where it happened
    const s1 = this.s, x1 = this.x;
    const n = Math.max(1, Math.ceil((s1 - s0) / 1.2));
    for (let k = 1; k <= n; k++) {
      this.s = s0 + ((s1 - s0) * k) / n;
      this.x = x0 + ((x1 - x0) * k) / n;
      for (let i = this.hazardIdx; i < hz.length && hz[i].s < this.s + 12; i++) if (check(hz[i])) return;
      if (extra) for (const h of extra) if (check(h)) return;
    }
    this.s = s1;
    this.x = x1;
  }

  /** Is any of the bike over the car's own outline? */
  overCar(h) {
    const c = Math.cos(h.rot || 0), sn = Math.sin(h.rot || 0), halfW = (h.model === 'truck' ? 1.3 : 1.0) * WRECK_SCALE + 0.38;
    return [0.9, 0, -0.8].some((off) => {
      const dx = this.x - h.x, ds = this.s + off - h.s;
      return Math.abs(-dx * sn + ds * c) < h.hl + 0.38 && Math.abs(dx * c + ds * sn) < halfW;
    });
  }

  /** Down onto a wreck's roof: thrown back up off it, over the hood and on, at the speed it had. */
  roofHop(top) {
    const roadVy = this.crest ? Math.max(0, this.v) * roadCurve(this.L, this.s).grade : 0; // (off a crest vy is the world's, else the road's)
    const fall = Math.max(0, roadVy - this.vy);
    this.yAir = top;
    this.vy = Math.max(this.vy, roadVy + Math.max(ROOF_HOP, fall * ROOF_BOUNCE));
    this.v = Math.max(this.v, ROOF_MIN_V);
    this.emit('roof');
    return false;
  }

  /**
   * Test the bike (front wheel, seat, back wheel) against the car's own rotated outline, not a
   * road-aligned box around it, so a car parked at an angle only counts where it really is.
   * Side swipes and glancing hits bounce you off with your speed; only ploughing square into
   * the back of a car is a crash.
   */
  hitCar(h) {
    const c = Math.cos(h.rot), sn = Math.sin(h.rot);
    const halfL = h.hl, halfW = (h.model === 'truck' ? 1.3 : 1.0) * WRECK_SCALE, R = 0.38;
    let hit = null;
    for (const off of [0.9, 0, -0.8]) {
      const dx = this.x - h.x, ds = this.s + off - h.s;
      const u = -dx * sn + ds * c; // along the car
      const w = dx * c + ds * sn; // across the car
      const pu = halfL + R - Math.abs(u), pw = halfW + R - Math.abs(w);
      if (pu <= 0 || pw <= 0) continue;
      // outward normal of the face we came through, in road terms (x, s). A shallow overlap
      // across the car (clipping a corner or a flank) is always a side hit, at any speed.
      const n = pw < pu || pw < 0.55
        ? { x: Math.sign(w) * c, s: Math.sign(w) * sn, pen: pw }
        : { x: -Math.sign(u) * sn, s: Math.sign(u) * c, pen: pu };
      if (!hit || n.pen > hit.pen) hit = n;
    }
    if (!hit) return false;
    const intoIt = Math.max(0, -hit.s); // 1 = straight into the back of it, 0 = along its side
    if (intoIt > 0.82) return this.crash(h, this.x - h.x);
    // bounce: step out of the car, shove sideways, keep almost all the speed
    const side = Math.sign(hit.x) || Math.sign(this.x - h.x) || 1;
    this.x += side * Math.min(1.2, hit.pen / Math.max(0.35, Math.abs(hit.x)) + 0.05);
    this.kick = side * (3.4 + this.v * 0.1);
    this.xdot = 0;
    this.v *= 1 - 0.3 * intoIt;
    this.bumpCool = 0.3;
    this.trouble += 0.25;
    this.emit('bump', { hazard: h });
    return true;
  }

  // Hitting something square-on costs speed and a moment of control, never the run.
  crash(h, dx) {
    this.invuln = 1.4;
    this.crashT = 0.5;
    this.v *= 0.4;
    // glance off to the side you hit on, so you're not left parked behind it
    this.kick = (Math.sign(dx) || 1) * 3.5;
    this.trouble += 1;
    this.emit('crash', { hazard: h });
    return true;
  }

  /** The bones the riding pose moves, and the bars' and arms' rest, from the neutral REF frame. */
  rigUp() {
    const m = this.model, n = (k) => m.getObjectByName(k);
    this.rig = {
      tilt: n('Tilt'), fork: n('Fork'),
      pelvis: n('Pelvis_DEF'), spine: n('spine_DEF'), ribcage: n('ribcage_DEF'), neck: n('neck_DEF'), head: n('head_DEF'),
      thighL: n('thigh_DEF_L'), thighR: n('thigh_DEF_R'),
      arms: ['L', 'R'].map((k) => ({ arm: n(`arm_DEF_${k}`), fore: n(`forearm_DEF_${k}`), hand: n(`hand_DEF_${k}`), target: n(`${k === 'L' ? 'Left' : 'Right'}_hand_target`) })),
    };
    const r = this.rig;
    this.rigOk = Object.values(r).every(Boolean) && r.arms.every((a) => a.arm && a.fore && a.hand && a.target);
    if (!this.rigOk) return;
    r.forkRest = r.fork.quaternion.clone();
    r.pelvisRest = r.pelvis.position.clone();
    // the REF frame's turn of every bone the ride moves: put back each frame before the ride's own
    // turns go on (the mixer only rewrites a bone when its value changes, and a held pose never does)
    // first person: everything but the arms folds away (the pelvis bone shrunk to nothing takes the
    // legs, belly, chest, collar and shoulders with it); the joints down to the upper arms are pushed
    // back out by the same amount so the arms stay whole and where they were
    r.clav = r.ribcage.children.filter((c) => /clavical/.test(c.name)).map((c) => [c, c.position.clone()]);
    r.upper = r.arms.map((a) => [a.arm, a.arm.position.clone(), a.arm.scale.clone()]);
    r.pelvisScale = r.pelvis.scale.clone();
    r.spinePos = r.spine.position.clone();
    r.ribPos = r.ribcage.position.clone();
    r.legs = ['L', 'R'].map((k) => ({ thigh: n(`thigh_DEF_${k}`), shin: n(`shin_DEF_${k}`), foot: n(`foot_DEF_${k}`), side: k === 'L' ? 1 : -1 }));
    const legsOk = r.legs.every((g) => g.thigh && g.shin && g.foot);
    if (!legsOk) r.legs = [];
    r.base = [r.spine, r.ribcage, r.neck, r.head, r.thighL, r.thighR, ...r.legs.map((g) => g.shin), ...r.arms.flatMap((a) => [a.arm, a.fore, a.hand])]
      .map((b) => [b, b.quaternion.clone()]);
    // where each hand holds its grip in the REF pose, in the grip's own space, so it can follow the bars
    r.tilt.quaternion.identity();
    this.model.updateMatrixWorld(true);
    for (const a of r.arms) {
      a.off = a.target.worldToLocal(a.hand.getWorldPosition(new THREE.Vector3()));
      a.rot = a.target.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(a.hand.getWorldQuaternion(new THREE.Quaternion()));
    }
    // the pegs and shoulders, in the bike's own space (x left), for standing up and flailing
    this.lean.updateWorldMatrix(true, false);
    r.arms.forEach((a, i) => { a.side = i === 0 ? 1 : -1; a.shoulder = this.lean.worldToLocal(a.arm.getWorldPosition(new THREE.Vector3())); });
    for (const g of r.legs) g.rest = this.lean.worldToLocal(g.foot.getWorldPosition(new THREE.Vector3()));
    // how far the hips rise standing on the pegs: until hip to peg is STAND_STRAIGHT of the leg's length
    r.standLift = 0.15;
    for (const g of r.legs) {
      const hip = this.lean.worldToLocal(g.thigh.getWorldPosition(new THREE.Vector3()));
      const knee = this.lean.worldToLocal(g.shin.getWorldPosition(new THREE.Vector3()));
      const len = hip.distanceTo(knee) + knee.distanceTo(g.rest);
      const dx = hip.x - g.rest.x, dz = hip.z - 0.05 - g.rest.z, reach = (STAND_STRAIGHT * len) ** 2 - dx * dx - dz * dz;
      if (reach > 0) r.standLift = Math.min(r.standLift === 0.15 ? Infinity : r.standLift, Math.sqrt(reach) - (hip.y - g.rest.y));
    }
    r.standLift = THREE.MathUtils.clamp(r.standLift, 0.06, 0.45);
  }

  /**
   * The ride, frame by frame: lean from the sideways pull and the rider's input, bars that
   * counter-steer into a lean and turn in on the hard turns, and the rider moving with it all:
   * hips to the inside, upper body into the turn, head level and looking through the bend, the
   * inside knee open, folded down at speed, and the hands kept on the grips (two-bone IK).
   */
  pose(dt, F) {
    // (the rider's pose is the one REF frame the mixer set up at build; ride() moves it from there)
    // in first person the camera sits in the rider's head: collapse it so it doesn't block the view
    if (this.headBone) {
      if (!this.headScale) this.headScale = this.headBone.scale.clone();
      if (this.headHidden) this.headBone.scale.setScalar(0.001);
      else if (this.headBone.scale.x < 0.01) this.headBone.scale.copy(this.headScale);
    }

    // sideways pull from how fast the bike is actually turning (yaw rate × speed)
    const yaw = this.root.rotation.y;
    let dy = this.yawPrev === null ? 0 : yaw - this.yawPrev;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yawPrev = yaw;
    const om = dt > 1e-4 ? dy / dt : 0;
    const air = this.yAir > 0.05 || !!this.hop || !!this.falling;
    // the pull of the turn the bike is really making: from the physics for this browser's bikes,
    // from how fast the model turns for the other riders, who only send where they are
    const pull = air ? 0 : this.remote ? -this.v * om : (this.turnA || 0);
    this.latA += (pull - this.latA) * Math.min(1, dt * 8);
    const road = this.latA;
    const speedK = THREE.MathUtils.smoothstep(this.v, 2, 14);
    const input = this.remote ? this.steerVis : this.steerIn;
    let want = Math.atan(road / 9.81) * LEAN_GAIN + input * LEAN_INPUT * speedK;
    want = THREE.MathUtils.clamp(want, -LEAN_MAX, LEAN_MAX) * speedK;
    if (air) want *= 0.35;
    const k = LEAN_HZ;
    if (dt > 0) {
      this.rollV += ((want - this.roll) * k * k - 2 * LEAN_DAMP * k * this.rollV) * dt;
      this.roll += this.rollV * dt;
    }

    // bars: the true steering angle for the path (small at speed), the counter-steer flick as a
    // lean starts, the turn-in on a hard bend (near the grip, or slow with full lock), and opposite
    // lock when the back steps out past the grip
    // (a swerve at speed is all lean, the bars barely move; slow, the bars do the turning)
    const kappa = -road / Math.max(this.v * this.v, 9);
    const barIn = this.remote ? input : this.barIn || 0;
    let bt = -Math.atan(WHEELBASE * kappa) * BARS_KIN;
    const sharp = Math.max(THREE.MathUtils.smoothstep(Math.abs(road) / CORNER_GRIP, 0.55, 1),
      (1 - THREE.MathUtils.smoothstep(this.v, 5, 16)) * Math.abs(barIn));
    bt += Math.sign(this.v < 5 ? barIn : road || barIn) * sharp * BARS_SHARP;
    bt -= this.rollV * BARS_COUNTER;
    if (this.slide) bt += THREE.MathUtils.clamp(this.slide * 0.12, -0.3, 0.3);
    if (air) bt *= 0.3;
    bt = THREE.MathUtils.clamp(bt, -BARS_MAX, BARS_MAX);
    if (dt > 0) {
      const kb = BARS_HZ;
      this.barsV += ((bt - this.bars) * kb * kb - 2 * BARS_DAMP * kb * this.barsV) * dt;
      this.bars += this.barsV * dt;
    }

    // the whole bike rolls about the tyres; a crash shakes it
    let roll = this.roll;
    if (this.crashT > 0) roll += Math.sin(this.crashT * 30) * 0.35 * this.crashT; // (0.25, +40%)
    this.lean.rotation.z = roll;
    const jolt = this.shiftT > 0 ? Math.sin(Math.PI * this.shiftT / SHIFT_T) : 0; // a gear change
    this.pivot.rotation.x = -this.wheelie - jolt * SHIFT_DIP; // the front kicks up as the gear bites (a dip would sink the front wheel into the road)
    this.sprung(dt, air);
    if (this.rigOk && !this.doll) this.ride(roll, dt);

    const step = Math.min((this.v * dt) / WHEEL_R, WHEEL_MAX_STEP);
    for (const w of this.wheels) {
      w.angle = (w.angle + step) % (Math.PI * 2);
      w.obj.quaternion.copy(w.base).multiply(_spin.setFromAxisAngle(AXLE, w.angle * w.dir));
    }
    this.place(F);
    // flash while invulnerable
    this.model.visible = this.invuln > 0 ? Math.floor(this.invuln * 12) % 2 === 0 : true;
  }

  /**
   * The rider's reactions: up on the pegs in the air, slammed down and forward on landing (harder
   * the longer the flight), flailing off an edge, and the springs the knocks in react() set going.
   */
  sprung(dt, air) {
    const R = this.rx || (this.rx = { pitch: 0, pitchV: 0, lat: 0, latV: 0, drop: 0, dropV: 0, stand: 0, tall: 0, flail: 0, airT: 0, clock: 0, wasAir: false, hit: 0, hitSide: 1, hitK: 0, kick: 0, brace: 0 });
    if (!(dt > 0)) return;
    // shoved sideways (by anything: a wreck, another bike, the rival): the kick jumps
    const kick = this.kick || 0;
    const jump = Math.abs(kick) - (Math.sign(kick) === Math.sign(R.kick) ? Math.abs(R.kick) : 0);
    if (jump > HIT_MIN) {
      const k = Math.min(1, jump / HIT_FULL + 0.25);
      R.hit = 1; R.hitSide = Math.sign(kick); R.hitK = Math.max(k, R.hit > 0.5 ? R.hitK : 0);
      R.latV -= Math.sign(kick) * BUMP_LAT * k;
    }
    R.kick = kick;
    R.hit = Math.max(0, R.hit - dt / HIT_T);
    this.shiftPose = Math.max(0, (this.shiftPose || 0) - dt);
    if (this.shiftWait > 0 && (this.shiftWait -= dt) <= 0) this.shiftPose = SHIFT_POSE_T; // the throw lands SHIFT_LAG after the change
    // the brakes: braced back, eased in and out
    R.brace += ((this.braking ? 1 : 0) - R.brace) * Math.min(1, dt * 8 * RIDER_PACE);
    const flying = air && !this.falling;
    if (R.wasAir && !air && !R.wasFall) {
      // touchdown: the longer the flight, the harder the slam
      const k = Math.min(SLAM_MAX, 0.3 + R.airT);
      R.pitchV += SLAM_PITCH * k;
      R.dropV -= SLAM_DROP * k;
    }
    R.airT = flying ? R.airT + dt : 0;
    R.wasAir = air;
    R.wasFall = !!this.falling;
    const standTo = flying && R.airT > STAND_AFTER ? 1 : 0;
    R.stand += (standTo - R.stand) * Math.min(1, dt * (standTo ? 9 : 14) * RIDER_PACE);
    const tallTo = flying && R.airT > TALL_AFTER ? 1 : 0;
    R.tall += (tallTo - R.tall) * Math.min(1, dt * (tallTo ? TALL_IN : 14 * RIDER_PACE));
    const flailTo = flying && R.airT > WINDMILL ? WINDMILL_K : 0;
    R.flail += (flailTo - R.flail) * Math.min(1, dt * (flailTo > R.flail ? 8 : 5 * RIDER_PACE));
    R.clock += dt;
    // the springs (in small steps, so a slow frame can't blow them up)
    const k = REACT_HZ, c = 2 * REACT_DAMP * k;
    for (let t = dt; t > 0; t -= 1 / 120) {
      const h = Math.min(t, 1 / 120);
      R.pitchV += (-k * k * R.pitch - c * R.pitchV) * h; R.pitch += R.pitchV * h;
      R.latV += (-k * k * R.lat - c * R.latV) * h; R.lat += R.latV * h;
      R.dropV += (-k * k * R.drop - c * R.dropV) * h; R.drop += R.dropV * h;
    }
    R.pitch = THREE.MathUtils.clamp(R.pitch, -0.5, 0.6);
    R.lat = THREE.MathUtils.clamp(R.lat, -0.45, 0.45);
    R.drop = THREE.MathUtils.clamp(R.drop, -0.16, 0.1);
  }

  /** Pose the bike's bars and the rider's body for this lean (rad) and the bars (this.bars). */
  ride(roll, dt) {
    const R = this.rx;
    const r = this.rig;
    for (const [b, q] of r.base) b.quaternion.copy(q);
    const fold = this.headHidden ? 0.001 : 1;
    r.pelvis.scale.copy(r.pelvisScale).multiplyScalar(fold);
    r.spine.position.copy(r.spinePos).divideScalar(fold);
    r.ribcage.position.copy(r.ribPos).divideScalar(fold);
    // the shoulders (clavicle bones) fold too, so the vest and collar on them never swing into view
    // as the rider hangs off in a turn; the arms below are pushed back out to full size
    for (const [c, pos] of r.clav) c.position.copy(pos).divideScalar(fold);
    for (const [a, pos, sc] of r.upper) { a.position.copy(pos).divideScalar(fold); a.scale.copy(sc).divideScalar(fold); }
    // the bike: upright on its Tilt bone (the lean is the whole model's), bars turned on the Fork
    r.tilt.quaternion.identity();
    r.fork.quaternion.copy(r.forkRest).multiply(_q.setFromAxisAngle(Y_AXIS, this.bars)); // +Y on the Fork bone turns the bars right

    // in first person the eye rides on the bike, so the body stays square over it: hanging off and
    // folding down would swing the shoulders and upper arms up into the bottom of the view
    const own = this.headHidden ? 0 : 1;
    // the rider's pose is worked out RIDER_FPS times a second and held between (stop motion); the
    // hands still follow the bars every frame, so they never leave the grips
    this.poseClock = (this.poseClock ?? 1) + (dt || 0);
    let H = this.held;
    if (!H || this.poseClock >= 1 / RIDER_FPS || H.own !== own) {
      this.poseClock %= 1 / RIDER_FPS;
      const L = THREE.MathUtils.clamp(roll / LEAN_MAX, -1, 1) * own; // lean share, right positive
      const speedK = Math.min(1, this.v / 30);
      // upper body: into the turn, folded down at speed, braced back on the brakes, and thrown back by
      // the drive as a gear bites and as the boost fires (the hands stay on the grips, so the arms stretch)
      const shift = this.shiftPose > 0 ? Math.sin(Math.PI * this.shiftPose / SHIFT_POSE_T) : 0;
      const throwBack = shift * SHIFT_BACK + (this.boostLean || 0);
      const tuck = (TUCK * speedK - R.brace * BRAKE_BACK - throwBack
        + R.stand * STAND_LEAN + R.tall * TALL_LEAN + R.pitch - R.flail * 0.35) * own;
      const body = (roll * BODY_IN + R.lat) * own;
      // a shove: an envelope that rises and falls over HIT_T, on the side the rider trails
      const hitE = R.hit > 0 ? Math.sin(Math.PI * (1 - R.hit)) * R.hitK * own : 0;
      H = this.held = {
        own, L, aL: Math.abs(L), tuck, body,
        // ...up off the seat in the air, down hard on a landing
        lift: (R.stand * (r.standLift || 0.15) + R.tall * TALL_LIFT + R.drop) * own,
        slide: (shift * SHIFT_SLIDE + (this.boostLean || 0) / BOOST_BACK * BOOST_SLIDE) * own, whip: throwBack * THROW_WHIP * own,
        back: (R.stand * 0.05 + R.tall * TALL_BACK) * own, brace: R.brace,
        level: -(roll + body) * HEAD_LEVEL, look: -(roll * LOOK_IN + this.bars * 0.6),
        fl: R.flail * own, w: R.clock * FLAIL_HZ * Math.PI * 2,
        hitE, hitSide: R.hitSide,
      };
    }
    const { L, aL, tuck, body, lift, fl, w, hitE, hitSide } = H;
    // hips to the inside, a little down and forward
    _v.set(-L * HANG, -aL * 0.05 + lift, aL * HANG_FWD + H.brace * 0.03 - H.back - H.slide);
    r.pelvis.position.copy(r.pelvisRest);
    r.pelvis.updateWorldMatrix(true, false);
    // where each knee sits upright, before the hips move (the thighs are back at their base pose)
    const kneeL = aL > 0 ? this.kneeX(r.thighL) : 0, kneeR = aL > 0 ? this.kneeX(r.thighR) : 0;
    const pw = r.pelvis.getWorldPosition(_v2).add(this.dirOut(_v));
    r.pelvis.position.copy(r.pelvis.parent.worldToLocal(pw));
    this.turnBone(r.spine, Z_AXIS, body * 0.45);
    this.turnBone(r.spine, X_AXIS, tuck * 0.5 - UPRIGHT * own * 0.5);
    this.turnBone(r.ribcage, Z_AXIS, body * 0.55);
    this.turnBone(r.ribcage, X_AXIS, tuck * 0.5 - UPRIGHT * own * 0.5);
    // head: back toward level, and turned to look through the bend (snapped round toward a shove)
    const level = H.level, look = H.look + hitSide * hitE * 0.5;
    this.turnBone(r.neck, Z_AXIS, level * 0.4);
    this.turnBone(r.neck, Y_AXIS, look * 0.4);
    this.turnBone(r.head, Z_AXIS, level * 0.6);
    this.turnBone(r.head, Y_AXIS, look * 0.6);
    this.turnBone(r.head, X_AXIS, -(tuck + H.whip) * 0.7 + UPRIGHT * own * 0.6); // eyes stay on the road, folded down or sat up (a throw back snaps the head back with it)
    // the inside knee opens toward the road; the outside one is dragged in with the hips, so it swings
    // back out to where it sat, clear of the tank and frame
    if (L > 0) { this.turnBone(r.thighR, Y_AXIS, -aL * KNEE_OUT); this.clearKnee(r.thighL, 1, kneeL + KNEE_GAP * aL); }
    else if (L < 0) { this.turnBone(r.thighL, Y_AXIS, aL * KNEE_OUT); this.clearKnee(r.thighR, -1, kneeR - KNEE_GAP * aL); }
    // feet back on the pegs when the hips rise or drop, kicking about in a flail, or the trailing
    // leg swung out for balance after a shove (a shove to the right leaves the rider's left side, x+, trailing)
    this.model.updateMatrixWorld(true);
    if (own && (Math.abs(lift) > 0.003 || fl > 0.01 || hitE > 0.01)) {
      r.legs.forEach((g, i) => {
        const ph = w * 1.3 + i * Math.PI;
        _v.copy(g.rest).add(_v2.set(g.side * 0.12 * fl, (0.12 + 0.1 * Math.sin(ph)) * fl, (0.08 * Math.cos(ph) - 0.1) * fl));
        if (g.side === hitSide) _v.add(_v2.set(g.side * 0.3 * hitE, 0.12 * hitE, -0.1 * hitE));
        ik2(g.thigh, g.shin, g.foot, this.lean.localToWorld(_v));
      });
      this.model.updateMatrixWorld(true);
    }
    // hands back on the grips wherever the bars and shoulders went (or off them: windmilling in a
    // fall, or the trailing hand flung out after a shove)
    r.arms.forEach((a, i) => {
      const goal = a.target.localToWorld(_v.copy(a.off));
      const off = Math.max(fl, a.side === hitSide ? hitE * HIT_ARM : 0);
      if (off > 0.01) {
        const ph = w + i * Math.PI;
        if (fl >= hitE || a.side !== hitSide) _lr.set(a.side * 0.32, 0.38 + 0.24 * Math.sin(ph), 0.05 + 0.3 * Math.cos(ph));
        else _lr.set(a.side * 0.55, 0.22, -0.12); // out to the side and back, palm open
        _v2.copy(a.shoulder).add(_lr);
        goal.lerp(this.lean.localToWorld(_v2), off);
      }
      ik2(a.arm, a.fore, a.hand, goal);
      const want = a.target.getWorldQuaternion(_q).multiply(a.rot);
      a.fore.getWorldQuaternion(_q2).invert();
      _q2.multiply(want);
      a.hand.quaternion.slerp(_q2, 1 - off);
    });
  }

  /** A direction in the bike's own space (x left, y up, z forward) as a world-space vector. */
  dirOut(v) { return v.applyQuaternion(this.lean.getWorldQuaternion(_q)); }

  /** The knee (the thigh's end) across the bike, m in its own space (x to the left). */
  kneeX(thigh) {
    const knee = thigh.children.find((c) => c.isBone);
    if (!knee) return 0;
    thigh.updateWorldMatrix(true, true);
    return this.lean.worldToLocal(knee.getWorldPosition(_lw)).x;
  }

  /** Swing a thigh about the bike's upright axis until its knee is at least out to `x` on its side (1 left, -1 right). */
  clearKnee(thigh, side, x) {
    const knee = thigh.children.find((c) => c.isBone);
    if (!knee) return;
    for (let i = 0; i < 2; i++) { // a second pass takes up what the small-angle step left
      thigh.updateWorldMatrix(true, true);
      const k = this.lean.worldToLocal(knee.getWorldPosition(_lw));
      const need = side * (x - k.x);
      if (need <= 0.002) return;
      const h = this.lean.worldToLocal(thigh.getWorldPosition(_ld));
      // the knee sits ahead of the hip, so a turn about the upright axis carries it sideways
      this.turnBone(thigh, Y_AXIS, side * need / Math.max(0.12, k.z - h.z));
    }
  }

  /** Turn a bone by `angle` about an axis given in the bike's own space. */
  turnBone(bone, axis, angle) {
    if (!angle) return;
    bone.parent.updateWorldMatrix(true, false);
    // the axis in the parent's space: undo the parent's world turn, apply the bike's
    bone.parent.getWorldQuaternion(_q2).invert().multiply(this.lean.getWorldQuaternion(_q));
    _v2.copy(axis).applyQuaternion(_q2).normalize();
    bone.quaternion.premultiply(_q.setFromAxisAngle(_v2, angle));
    bone.updateWorldMatrix(false, true);
  }

  /**
   * Rubber on the road: hard turns at speed, wheelspin on a hard launch, braking (both tyres),
   * and scrubbing sideways off a crash or a bump. Skid strengths also drive the tyre smoke.
   */
  updateSkids(F) {
    const sk = this.skid;
    sk.rear = sk.front = 0;
    // (bots and remote bikes have no marks: this.skids is null)
    if (this.yAir > 0.02 || this.falling || this.hop) { this.skids?.lift(0); this.skids?.lift(1); return; }
    const speedK = THREE.MathUtils.clamp((this.v - 12) / 18, 0, 1);
    const turn = THREE.MathUtils.smoothstep(Math.abs(this.steerVis) * speedK, 0.5, 0.95);
    const spin = THREE.MathUtils.clamp((this.launch - 10) / 8, 0, 1);
    const brake = this.braking ? 0.9 : 0;
    const scrub = Math.max(this.crashT > 0 && this.v > 4 ? 1 : 0, THREE.MathUtils.clamp((Math.abs(this.kick) - 1.5) / 3, 0, 1));
    sk.rear = Math.max(turn, spin, brake, scrub);
    sk.front = Math.max(this.braking ? 0.6 : 0, turn * 0.5);
    if (this.wheelie > 0.05) sk.front = 0;
    // tyre contact points on the road surface
    this.rearPos.copy(REAR_CONTACT);
    this.root.localToWorld(this.rearPos).y = F.pos.y + this.deckY + 0.03;
    this.frontPos.copy(FRONT_CONTACT);
    this.root.localToWorld(this.frontPos).y = F.pos.y + this.deckY + 0.03;
    if (!this.skids) return; // a bot or remote bike leaves no marks
    if (sk.rear > 0.15) this.skids.add(0, this.rearPos, sk.rear); else this.skids.lift(0);
    if (sk.front > 0.15) this.skids.add(1, this.frontPos, sk.front); else this.skids.lift(1);
  }

  setHeadHidden(h) { h = h && !this.falling; this.headHidden = h; this.headGlow.visible = !h && !this.bikeGone; }

  /** dark: 0 in daylight, 1 at night or deep in a tunnel. Lights read stronger the darker it is. */
  setLights(dark) {
    this.dark = dark;
    this.beamBase = (0.16 + 0.5 * dark) * HEAD_BRIGHT * (HEAD_STYLES[this.headStyle]?.pool ?? 0.5);
    if (this.spot) this.spot.intensity = (12 + 60 * dark) * HEAD_BRIGHT;
    this.headGlow.material.opacity = Math.min(1, (0.65 + 0.35 * dark) * HEAD_BRIGHT);
  }

  place(F) {
    this.root.position.copy(F.pos).addScaledVector(F.right, this.x);
    this.root.position.y += this.yAir + (this.deckY || 0) + Math.min(0, this.rx?.drop || 0) * SLAM_SQUAT; // the suspension squats on a hard landing
    // The light pool stays on the road under a jump and goes out with a fall. The lamp is the
    // headlight box on the fork, so it turns with the bars and tips with the lean, and its pool swings
    // where the box points. A wheelie lifts the beam off the road, sliding the pool up the road and
    // putting it out once the lamp points at the horizon.
    const R = this.beamRig;
    // (rolling to a stop the rider's bike keeps pointing where it was)
    const off = this.free && !this.remote && this.v < 4 ? -Math.atan(Math.sin(this.psi || 0)) : Math.atan2(-this.xdot, Math.max(this.v, 4));
    const yawRel0 = off * 0.8;
    this.root.rotation.y = F.heading + yawRel0;
    if (this.lampLocal) {
      this.root.updateMatrixWorld(true);
      const lw = this.rig.fork.localToWorld(_lw.copy(this.lampLocal));
      const dw = _ld.copy(this.lampDir).applyQuaternion(this.rig.fork.getWorldQuaternion(_q)).setY(0).normalize();
      // the pool, in the root's space: under the lamp, turned the way the box faces
      const lr = this.root.worldToLocal(_lr.copy(lw));
      const dr = _v.copy(dw).applyQuaternion(this.root.getWorldQuaternion(_q2).invert());
      R.position.set(lr.x, 0.06 - Math.max(0, this.yAir), lr.z);
      R.rotation.y = Math.atan2(dr.x, dr.z);
      this.lean.worldToLocal(this.headGlow.position.copy(lw));
      this.headHalo.position.copy(this.headGlow.position);
      this.headFlare.position.copy(this.headGlow.position);
      this.lampW.copy(lw);
      this.lampFlat.copy(dw);
      if (this.spot) {
        // the light itself: at the lamp, aimed where its pool lands down the road
        this.body.worldToLocal(this.spot.position.copy(lw));
        const tw = _v2.copy(lw).addScaledVector(dw, 13.1 * BEAM_REACH + HEAD_FWD);
        tw.y -= 1.05;
        this.body.worldToLocal(this.spot.target.position.copy(tw));
      }
    } else {
      const roll = this.lean.rotation.z;
      R.position.set(0.16 * Math.cos(roll), 0.06 - Math.max(0, this.yAir), 0.9);
      R.rotation.y = 0;
    }
    const aim = BEAM_DOWN - this.wheelie; // how far the lamp points below level
    const reach = Math.min(3, Math.tan(BEAM_DOWN) / Math.tan(Math.max(aim, 0.02)));
    // from the handlebars the beam spreads wider, so the road either side is lit too
    R.scale.set(this.headHidden ? BEAM_WIDE_FPV : 1, 1, reach);
    if (this.spot) this.spot.angle = this.headHidden ? HEAD_CONE_FPV : HEAD_CONE;
    this.beam.material.opacity = this.beamBase * THREE.MathUtils.smoothstep(aim, BEAM_DOWN * 0.25, BEAM_DOWN * 0.85);
    this.beam.visible = !this.falling;
    // (in the air the bike points exactly where it's going, so a straight flight over a bend reads as one)
    const yawRel = off * (this.yAir > 0.05 || this.hop ? 1 : 0.8);
    this.root.rotation.y = F.heading + yawRel;
    const pitch = this.crest ? -Math.atan2(this.vy, Math.max(this.v, 5)) : this.yAir > 0 || this.hop ? -Math.atan2(this.vy, Math.max(this.v, 5)) * 0.5 : -Math.atan(F.slope);
    this.root.rotation.x += (pitch - this.root.rotation.x) * 0.25;
  }

  /**
   * The headlight's light for this frame, into the toon shader (view space, so it needs the camera),
   * and its glows: brighter in the dark, out in a fall, swung up off the road in a wheelie.
   */
  updateHead(cam) {
    if (this.remote) return;
    const st = HEAD_STYLES[this.headStyle] || HEAD_STYLES.halo, dark = this.dark ?? 0.3;
    const aim = BEAM_DOWN - this.wheelie;
    const dw = this.lampFlat;
    const dir = _v.copy(dw).multiplyScalar(Math.cos(aim)).setY(-Math.sin(aim)).normalize();
    this.lampDirW.copy(dir);
    const U = toonUniforms;
    const on = this.falling ? 0 : 1;
    U.uHeadCol.value.copy(HEAD_COL).multiplyScalar((HEAD_DAY + (HEAD_NIGHT - HEAD_DAY) * dark) * on);
    U.uHeadPos.value.copy(this.lampW).applyMatrix4(cam.matrixWorldInverse);
    U.uHeadDir.value.copy(dir).transformDirection(cam.matrixWorldInverse);
    U.uHeadUp.value.set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
    const wide = this.headHidden ? 1.35 : 1;
    U.uHeadCone.value.set(Math.cos(HEAD_OUTER * wide), Math.cos(HEAD_INNER * wide));
    U.uHeadRange.value = HEAD_RANGE;
    U.uHeadBands.value = st.bands;
    // the glows: the halo is a soft bloom round the lamp; the flare shows most when the lamp faces the camera
    const toCam = _v2.copy(cam.position).sub(this.lampW).normalize();
    const along = toCam.dot(dir), facing = Math.max(0, along);
    this.headHalo.material.opacity = st.halo * (0.12 + 0.3 * dark) * on;
    this.headHalo.visible = !this.headHidden && st.halo > 0;
    this.headFlare.material.opacity = st.flare * (0.25 + 0.75 * dark) * (0.3 + 0.7 * facing ** 2) * on;
    this.headFlare.visible = !this.headHidden && st.flare > 0;
    this.headFlare.material.rotation = 0;
    // the shaft: from the lamp along the beam, faint by day
    this.shaft.visible = st.shaft > 0 && on > 0;
    if (this.shaft.visible) {
      // seen from behind (the chase view) the cone is a disc in the air: show it mostly from the side
      const side = 1 - along * along;
      this.root.worldToLocal(this.shaft.position.copy(this.lampW));
      this.shaft.lookAt(_v2.copy(this.lampW).add(dir));
      this.shaft.material.opacity = st.shaft * (0.03 + 0.13 * dark) * (0.25 + 0.75 * side) * (this.headHidden ? 0.4 : 1);
    }
  }

  get speedKmh() { return this.v * 3.6; }
}
