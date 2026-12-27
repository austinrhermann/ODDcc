// The drones: the 0-MEGA rival racing the courier to the drop (paceRival / steerRival), package
// thieves that swoop for the box and can be ridden down to snatch it back, bombers that tumble
// into the road and explode, and the shared puff/flash/debris effects. All share the REF drone
// model, slimmed for drawing many (slimDrone).
import { addLight } from './lod.js';
import * as THREE from 'three';
import { frameAt, SEC, sectionAt } from './track.js';
import { mulberry32 } from './rng.js';
import { toonMaterial, glowMaterial, glowSprite, glowTexture } from './materials.js';
import { BoostFlame } from './fires.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FPS = 24;
const DRONE_SIZE = 0.7; // every drone is drawn this much of its old size (0.72 model scale), lights, shadow and wreck too
const SCALE = 0.72 * DRONE_SIZE;
// a share of crashing drones overshoot and come down well up the road, a wreck to steer round
// A crashing drone comes head-on, from down the road the courier rides: it shows far ahead with its
// red strobe, flies back toward them losing height, and tumbles onto the road in front of them
const WRECK_HIT = 1.0; // m (× DRONE_SIZE) from a crashed drone's middle that you hit it: a third under the first 1.5
const CRASH_DUR = 4.2; // s from appearing to hitting the road
const CRASH_FLY = 14; // m/s it flies back toward the courier
const CRASH_HIT = [32, 55]; // m ahead of the courier where it lands (judged at their speed when it shows)
const CRASH_MIN_AHEAD = 16; // m: if they speed up it lands further on, never on top of them
const CRASH_ALT = 9; // m up when it shows
const CRASH_IN_LANE = 0.55; // chance it comes down in the courier's lane
// some crashers hunt: they aim to come down on the courier, re-aiming as they fall, but only so
// fast, and they commit for the last moment. A boost outruns the aim, a swerve, a brake or a jump
// in that last moment slips it; riding on steady takes the hit.
const CRASH_HUNT = 0.3; // chance a crasher hunts
const CRASH_AIM_S = 8; // m/s it can move its aim along the road
const CRASH_AIM_X = 4; // m/s ...and across it
const CRASH_COMMIT = 0.7; // s before the impact its aim locks
const GRAB_T = 0.85; // s under the claw to take the package (was 1.23)
const THIEF_TOP = 0.78; // its top speed as a share of the bike's: riding faster than this shakes it
const THIEF_SWOOP = 1.3; // it dives in this much faster than its top speed, then has to hold on at that speed
const THIEF_AHEAD = 50; // m up the road where a thief appears, turned to face the courier
// how much quicker than first tuned a thief comes in, searches over the rider and leaves (the
// steal and the chase with the package keep their pace)
const THIEF_QUICK = 0.8 / 0.6; // (40% quicker, then 20% slower again)
// it rides along just under the courier's pace, so they close on each other slowly and see it coming
const THIEF_CLOSE = [5, 12]; // m/s the gap closes at: the most when far, the least when lining up
const THIEF_REACH = 3.0; // m: how close the claw has to be (was 2.7)
// over the rider it holds on at up to this share of the bike's top speed, so riding flat out in a
// straight line doesn't shake it: it takes a boost or a weave
const THIEF_HOLD_TOP = 1.04;
// after a grab the thief hangs just out of reach this long, so the courier can ride it down and
// snatch the box back; then it makes a run for it that only a boost can catch
const THIEF_TEASE = 11;
// before it grabs, the thief circles the rider; then it settles over them and reaches down. Its
// sideways speed is limited, so a hard weave slips the claw, and it can't keep up with a boost.
const ORBIT_T = 2.4 / THIEF_QUICK; // s it circles before it reaches down
const ORBIT_R = 2.4; // m from the rider
const ORBIT_SPIN = 2.6 * THIEF_QUICK; // rad/s round the rider
const HOVER_SIDE = 7.5; // m/s: the fastest it moves sideways over the road (was 6; a hard weave is about 10)
const HOVER_ACC = 10; // m/s²: how quickly it changes sideways direction; a zig-zag outruns that, a straight line never does
const HOVER_GIVEUP = 9 / THIEF_QUICK; // s over the rider before it gives up
// with the package it always stays ahead: it weaves, its lead swings in and out so the rider gets
// chances to snatch the box back, and it dashes ahead again if the rider ever gets past it
const ESCAPE_LEAD = [2, 14]; // m ahead, at its closest and furthest
const ESCAPE_SWING = 1.1; // rad/s of the lead's swing: close in about 3 s and 9 s after the grab
const ESCAPE_TOP = 1.05; // its top speed while teasing, as a share of the bike's: a boost catches it
const THIEF_RUN = 5; // s it runs for after the tease, before it drops back to tease again
const ESCAPE_FAR = 40; // m ahead at most on that run: it never leaves the road with the courier's box, so there's always a chance to get it back
// the steal itself: it drops onto the back of the bike, clamps its jaws round the boxes, tugs a
// few times, and rips them off the rack
const LATCH_ALT = 1.5; // m over the road: the claw closed round the boxes on the rack
const LATCH_BACK = 0.72; // m behind the bike's centre: the rack
const LATCH_DROP = 0.35; // s to pounce onto the rack
const LATCH_TUGS = 3; // tugs before it rips
const LATCH_T = 1.15; // s from the pounce to the rip
const LATCH_DRAG = 0.35; // share of the bike's speed the tugging drags off each second
// the timed attacks: mostly crashing drones, now and then a thief
const THIEF_SHARE = 0.084; // chance a timed attack is a thief (was 0.5, then 0.2, then 0.14)
const THIEF_MAX = [1, 2, 3]; // most thieves that come for one rider in a ride, on route A, B, C
const CRASH_TARGET_NEAR = 220; // m: in a RACE a crasher can pick any rider or bot within this of the courier
const THIEF_RATE = 0.42; // every other way a thief comes (after a crash streak, for a bot) happens this much as often as first tuned
const HIT_LIFE = 3; // how much longer hit sparks and dashes stay up than the thief's grab dashes
const BOT_THIEF_FIRST = [95, 190]; // s into a race before a bot's first thief
const BOT_THIEF_EVERY = [167, 283]; // s between thieves after a bot's
const ATTACK_GAP = 0.75; // the route's droneEvery is scaled by this: attacks come more often
const MAX_FX = 320;
const BIKE_BLAST = 0.4; // a bike's fireball against a drone's: small enough to see the rider thrown out of it
const BIKE_FLASH = 0.62; // ...and how many flames it has, how long they last and how high they climb, against it
const POP_EVERY = [1.1, 2], POP = 0.24, POP_UP = 7; // s between the burning bike's later pops, their fireball's size, m/s they toss the rider
const SPARK_MAX = 1200; // sparks in the air at once (one draw call for all of them)
const SPARK_SIZE = 0.035; // m across, a hit's spark (a scrape's is the same)
const SPARK_FPV = 0.55; // seen first-person they burst 1.7 m from the eye: this share of SPARK_SIZE
// the claw and package ride this far (model units) up from where the model hangs them, tucked
// in under the body; the claw's reel-in animation starts from here
const CLAW_UP = 1.9;
// a thief snaps its claw open and shut the whole time it's after you, and strobes yellow
// the claw's two jaws (Cube.004 and Cube.005 under Ropeup in the REF drone; the model never
// animates them) swing out from their tops and snap shut
const JAWS = ['Cube004', 'Cube005'];
const CLAP_RATE = 2.2; // claps a second
const CLAP_OPEN = 0.55; // rad the jaws swing out
const THIEF_FLASH = 3.2; // yellow flashes a second
// the rival races the courier (see paceRival)
const RIVAL_BACK = 10; // m behind the courier while it waits on their tail at the start
const RIVAL_PACE = 0.96; // its cruising speed, as a share of the bike's top speed
const RIVAL_MAX_LEAD = 200; // m: the furthest ahead it gets before the last stretch
const RIVAL_SPRINT = 320; // m from the exit where it boosts whenever the race is close
// a smaller tank than the bike's (5 s), so a courier who boosts well can pull away from it
const RIVAL_BOOST_TIME = 1.5, RIVAL_BOOST_REFILL = 20; // s a full tank lasts, s to refill it (halved and doubled from 3 and 10)
const RIVAL_CHASE = 100; // m: how far ahead the courier gets before it starts chasing harder
// Explosion palette from REF "crasehd drone.png": navy wreckage, acid-yellow and rust-red bits, plus flame.
const FX = {
  flash: '#f6e7b0', yellow: '#ecc94a', orange: '#d9762f', acid: '#c9d43a',
  smoke: '#16181e', smoke2: '#3d3a34', navy: '#2b3140', rust: '#8a3b2a', metal: '#6b6f73',
};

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

/** Painted blob for smoke and fire: overlapping dabs with dry-brush streaks, white so it can be tinted. */
function brushTexture(seed, stretch) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const rnd = mulberry32(seed);
  g.fillStyle = '#fff';
  for (let i = 0; i < 30; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * 24;
    const rad = 10 + rnd() * 20;
    g.globalAlpha = 0.5 + rnd() * 0.5;
    g.beginPath();
    g.ellipse(64 + Math.cos(a) * r, 64 + Math.sin(a) * r * stretch, rad, rad * (0.6 + rnd() * 0.4), rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 0.35;
  g.lineWidth = 2;
  g.strokeStyle = '#fff';
  for (let i = 0; i < 14; i++) {
    const y = 30 + rnd() * 68, x = 18 + rnd() * 30;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + 30 + rnd() * 50, y + (rnd() - 0.5) * 8); g.stroke();
  }
  return new THREE.CanvasTexture(c);
}

function shockTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.strokeStyle = '#fff';
  g.lineWidth = 7;
  g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.stroke();
  return new THREE.CanvasTexture(c);
}

const RIVAL_ALT = 1.9; // metres over the deck: low enough for the courier to ride into it (was 3.4)
// the rival is solid: ride into it and it's knocked aside and slowed. It also misjudges a wreck now
// and then (RIVAL_SLIP of them) and clips it, or a drone wreck, and loses speed the same way
const RIVAL_HIT_LEN = 1.7; // m along the road the bike and the rival overlap in
const RIVAL_HIT_W = 1.3; // m across
const RIVAL_STUN = 1.3; // s it wobbles and slows after a hit
const RIVAL_HIT_KEEP = 0.5; // share of its speed it keeps from a bump at a crawl; a harder hit takes more
const RIVAL_HEFT = 1.4; // its weight against the bike's (1, up to 1.6 at full speed, 2.8 boosting)
const RIVAL_SLIP = 0.15; // chance it misjudges a wreck ahead: it holds a line straight into it
const WRECK_TOP = { car_sedan: 1.6, car_suv: 2.05, truck: 3.5 };

/** A cartoon speed dash: a short white stroke with round ends, drawn lying flat (rotate the sprite). */
function dashTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 16;
  const g = c.getContext('2d');
  g.strokeStyle = '#fff';
  g.lineCap = 'round';
  g.lineWidth = 9;
  g.beginPath(); g.moveTo(8, 8); g.lineTo(56, 8); g.stroke();
  return new THREE.CanvasTexture(c);
}

/** A plain square for pixel-art sparks: tiny, hard-edged and unfiltered. */
function pixelTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 4, 4);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

/** A cartoon dash as pixel art (like the boost flame): a hard-edged bar with stepped ends, unfiltered. */
function pixelDashTexture() {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 4;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(2, 0, 12, 4);
  g.fillRect(0, 1, 16, 2);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

// a spark's colour as it cools, in hard steps (pixel art, no blending): white-hot to ember red
const SPARK_RAMP = ['#fffbe0', '#ffe14a', '#ffa82a', '#e8561c', '#9c2a14'].map((c) => new THREE.Color(c));

/**
 * Sparks: every spark in the game as one point cloud, one draw call. Each is a square of whole
 * screen pixels (no smoothing), so they read as pixel art like the boost flame, however many fly.
 */
class Sparks {
  constructor(scene, n = SPARK_MAX) {
    this.n = n;
    this.next = 0;
    this.pos = new Float32Array(n * 3).fill(-1e4);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n); // m; 0 = dead
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.live = 0;
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('pcol', this.aCol);
    geo.setAttribute('psize', this.aSize);
    const mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 500 } },
      vertexShader: `uniform float scale; attribute float psize; attribute vec3 pcol; varying vec3 vc;
        void main() { vc = pcol; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = psize > 0.0 ? max(1.0, floor(psize * scale / -mv.z)) : 0.0;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vc; void main() { gl_FragColor = vec4(vc, 1.0); }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    const v2 = new THREE.Vector2();
    // pixels per metre at 1 m away, so a spark's size is in metres like everything else
    this.points.onBeforeRender = (renderer, sc, cam) => {
      mat.uniforms.scale.value = (renderer.psxPass ? renderer.psxPass.bufferSize(v2) : renderer.getDrawingBufferSize(v2)).y / 2 / Math.tan((cam.fov || 60) * Math.PI / 360);
    };
    scene.add(this.points);
  }

  add(p, v, size, max, grav) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.size[i] = size;
    this.life[i] = 0;
    this.max[i] = max;
    this.grav[i] = grav;
    this.live = this.n; // something's flying: step them all until they're out
  }

  update(dt) {
    if (!this.live) return;
    let live = 0;
    const { pos, vel, col, size, life, max, grav } = this;
    for (let i = 0; i < this.n; i++) {
      if (!size[i]) continue;
      life[i] += dt;
      const k = life[i] / max[i];
      if (k >= 1) { size[i] = 0; pos[i * 3 + 1] = -1e4; continue; }
      live++;
      vel[i * 3 + 1] -= grav[i] * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      SPARK_RAMP[Math.min(SPARK_RAMP.length - 1, Math.floor(k * SPARK_RAMP.length))].toArray(col, i * 3);
    }
    this.live = live;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = true;
  }
}

/** 0-MEGA drones: the rival delivery drone, thieves and kamikaze crashers. */
/**
 * Lighten the REF drone, which is drawn many times over: the static parts under each node are merged
 * per material (34 meshes down to 15), and the coil of rope on the claw, 18k triangles for a few
 * pixels on screen, becomes a 480-triangle knot of the same size. Animated nodes (the props, the
 * rails and the claw's Ropeup) and the package, which is shown and hidden, stay as they are.
 */
function slimDrone(src, animated) {
  const rope = src.getObjectByName('rope');
  if (rope && rope.isMesh) {
    const box = (g) => { g.computeBoundingBox(); return g.boundingBox; };
    const knot = new THREE.TorusKnotGeometry(1, 0.4, 48, 5);
    const was = box(rope.geometry), now = box(knot);
    const size = was.getSize(new THREE.Vector3()).divide(now.getSize(new THREE.Vector3()));
    const c0 = now.getCenter(new THREE.Vector3()), c1 = was.getCenter(new THREE.Vector3());
    rope.geometry = knot.translate(-c0.x, -c0.y, -c0.z).scale(size.x, size.y, size.z).translate(c1.x, c1.y, c1.z);
  }
  const parents = new Set();
  src.traverse((o) => { if (o.isMesh) parents.add(o.parent); });
  for (const p of parents) {
    const byMat = new Map();
    for (const o of p.children) {
      if (!o.isMesh || o.children.length || animated.has(o.name) || o.name === 'drone_package' || Array.isArray(o.material)) continue;
      (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push(o);
    }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      const geo = mergeGeometries(list.map((o) => { o.updateMatrix(); return o.geometry.clone().applyMatrix4(o.matrix); }), false);
      if (!geo) continue;
      const m = new THREE.Mesh(geo, mat);
      m.name = `${p.name}_${mat.name}`;
      m.castShadow = list[0].castShadow;
      m.receiveShadow = list[0].receiveShadow;
      for (const o of list) p.remove(o);
      p.add(m);
    }
  }
}

export class Drones {
  constructor(scene, gltf) {
    this.scene = scene;
    this.src = gltf.scene;
    const clip = gltf.animations[0];
    slimDrone(this.src, new Set([...clip.tracks.map((t) => t.name.split('.')[0]), ...JAWS]));
    addLight(this.src);
    // hang each jaw from a hinge at its top, turned so a positive angle swings its foot outward
    const ropeNode = this.src.getObjectByName('Ropeup');
    for (const name of JAWS) {
      const jaw = this.src.getObjectByName(name);
      if (!jaw || !ropeNode) continue;
      jaw.updateMatrix();
      jaw.geometry.computeBoundingBox();
      const top = jaw.geometry.boundingBox.clone().applyMatrix4(jaw.matrix).max.y;
      const hinge = new THREE.Group();
      hinge.name = `${name}_hinge`;
      hinge.position.set(jaw.position.x, top, jaw.position.z);
      const out = new THREE.Vector3(jaw.position.x, 0, jaw.position.z).normalize();
      hinge.userData.axis = out.cross(new THREE.Vector3(0, 1, 0)).toArray();
      ropeNode.add(hinge);
      jaw.position.sub(hinge.position);
      hinge.add(jaw);
    }
    this.spinClip = new THREE.AnimationClip('spin', -1, clip.tracks.filter((t) => t.name.startsWith('prop_')));
    const claw = new THREE.AnimationClip('claw', -1, clip.tracks.filter((t) => /^(Ropeup|rail)/.test(t.name)));
    this.clawClip = THREE.AnimationUtils.subclip(claw, 'claw', 22, 45, FPS);
    // the reel-in only: the clip also folds the landing skids (rail, rail002), which read as flapping
    this.clawClip.tracks = this.clawClip.tracks.filter((t) => t.name.startsWith('Ropeup'));
    // hang the claw and package closer to the body: lift the rope's rest pose and squeeze the reel-in
    // animation so it starts there and still ends tucked up under the drone
    const rope = this.src.getObjectByName('Ropeup');
    if (rope) rope.position.y = CLAW_UP;
    for (const tr of this.clawClip.tracks) {
      if (!/^Ropeup\.position$/.test(tr.name)) continue;
      const v = tr.values;
      let top = 0;
      for (let i = 1; i < v.length; i += 3) top = Math.max(top, v[i]);
      if (top > CLAW_UP) for (let i = 1; i < v.length; i += 3) v[i] = CLAW_UP + (v[i] * (top - CLAW_UP)) / top;
    }
    this.blobMat = new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, fog: false });
    this.blobGeo = new THREE.PlaneGeometry(2.6 * DRONE_SIZE, 2.6 * DRONE_SIZE);
    // drone lights: nav lights blink together on every drone; a belly lamp lights the road below
    this.lightMats = { red: glowMaterial('#ff3826'), green: glowMaterial('#62ff7e'), belly: glowMaterial('#fff1cf', 0.9) };
    this.poolMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#ffe9c0', transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
    this.blink = 0;
    // the stolen and delivered packages are the courier's own cardboard boxes
    this.src.getObjectByName('drone_package')?.traverse((o) => {
      if (o.isMesh) [].concat(o.material).forEach((m) => m.color.set('#8b7253'));
    });
    this.tex = { puff: brushTexture(3, 0.85), flame: brushTexture(11, 1.35), shock: shockTexture(), pixel: pixelTexture(), dash: dashTexture(), pixdash: pixelDashTexture() };
    this.sparks = new Sparks(scene);
    this.debrisGeo = new THREE.BoxGeometry(1, 1, 1);
    this.debrisMats = [FX.navy, FX.navy, FX.rust, FX.acid, FX.metal].map((c) => toonMaterial({ color: c }));
    // concrete, for the crossed towers' landing (World.updateCrossed)
    this.rubbleMats = [0xb8b1a2, 0x8f897c, 0x6b6359, 0x8a4a34].map((c) => toonMaterial({ color: c }));
    this.list = [];
    this.debris = [];
    this.fx = [];
    this.bikeFires = []; // (updateBikeFires)
    this.F = {};
    this.v3 = new THREE.Vector3();
    this.v3b = new THREE.Vector3();
    this.flame = new BoostFlame(scene, { light: false, size: 1.35 });
    this.flameTip = new THREE.Vector3();
    this.flameDir = new THREE.Vector3();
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
    const navR = glowSprite(this.lightMats.red, DRONE_SIZE), navG = glowSprite(this.lightMats.green, DRONE_SIZE), belly = glowSprite(this.lightMats.belly, 1.4 * DRONE_SIZE);
    navR.position.set(1.35 * DRONE_SIZE, 0.2 * DRONE_SIZE, 0);
    navG.position.set(-1.35 * DRONE_SIZE, 0.2 * DRONE_SIZE, 0);
    belly.position.set(0, -0.2 * DRONE_SIZE, 0);
    g.add(navR, navG, belly);
    const pool = new THREE.Mesh(this.blobGeo, this.poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.renderOrder = 3;
    this.scene.add(g, blob, pool);
    const jaws = JAWS.map((n) => m.getObjectByName(`${n}_hinge`)).filter(Boolean)
      .map((h) => ({ h, axis: new THREE.Vector3().fromArray(h.userData.axis) }));
    return { g, m, mixer, claw, jaws, pkg, blob, pool, spin, lamps: [navR, navG, belly] };
  }

  /** race: a RACE (multiplayer) ride: no rival drone and no thieves, only crashing drones. */
  setLevel(L, seed, race = false) {
    this.race = race;
    this.clear();
    this.L = L;
    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.nextSpawn = 8;
    this.thiefCooldown = 0;
    this.thieves = 0; // thieves that have come for the courier this ride
    this.thiefMax = THIEF_MAX[L.tier ?? 0] ?? THIEF_MAX[0];
    this.rival = race ? null : {
      ...this.makeDrone(true), kind: 'rival', s: L.rampUpS - 12, x: 0, vx: 0, alt: RIVAL_ALT,
      v: 0, mode: 'trail', modeT: 0, trailT: 0, trailFor: this.rng.range(4, 8), passTo: 20, nitro: 1, burst: false, nitroWait: 0, boosting: false, done: false, won: false,
    };
    if (this.rival) this.list.push(this.rival);
    this.chase = null;
    this.stolen = false;
    this.bots = []; // RACE: bot bikes ridden here, for thieves to come after
    this.riders = []; // RACE: every other rider's bike (bots and the other players), for crashers to hunt
  }

  clear() {
    for (const d of this.list) this.scene.remove(d.g, d.blob, d.pool);
    for (const d of this.debris) this.scene.remove(d.obj);
    for (const p of this.fx) this.dropFx(p);
    this.list = [];
    this.debris = [];
    this.fx = [];
    this.bikeFires = []; // (updateBikeFires)
  }

  get debrisHazards() { return this.debris; }

  update(dt, t, P, events) {
    const L = this.L;
    this.local = P; // the courier ridden on this browser (effects for it can be drawn first-person)
    if (!L) return;
    // ---- rival drone: races the courier ----
    const r = this.rival;
    if (r) {
      this.paceRival(r, dt, t, P);
      this.steerRival(r, dt, t, P);
      this.bumpRival(r, P, events);
    }

    const sec = sectionAt(L, P.s);
    const sheltered = sec && (sec.type === SEC.TUNNEL || sec.type === SEC.NARROW);
    const onRoute = P.s > L.rampUpS + 150 && P.s < L.rampDownS - 160;
    // one thief in the air at a time, whoever it's after: several at once is too much to follow (and to draw)
    const haveThief = this.list.some((d) => d.kind === 'thief' && d.state !== 'gone');

    // ---- thieves also come for a courier who keeps crashing and slows down ----
    this.thiefCooldown -= dt;
    const canThief = !haveThief && !this.stolen && P.hasPackage && onRoute && !sheltered && this.thiefCooldown <= 0 && this.thieves < this.thiefMax;
    if (canThief && P.trouble >= 2 && P.v < this.thiefTop * 0.9) {
      this.thiefCooldown = 25;
      if (this.rng.chance(THIEF_RATE)) { this.thieves++; this.spawnThief(P, events); }
    }

    // ---- one attack on a timer: a crashing drone or a thief, a coin toss which ----
    // (crashers only where the whole fall happens over open road)
    this.nextSpawn -= dt;
    const active = this.list.filter((d) => d.kind === 'crasher' && d.state !== 'gone').length;
    if (this.nextSpawn <= 0 && onRoute && !sheltered && active < 1 && P.v > 8) {
      this.nextSpawn = L.D.droneEvery * ATTACK_GAP * this.rng.range(0.7, 1.3);
      const reach = (P.v + CRASH_FLY) * CRASH_DUR + CRASH_HIT[1] + 10;
      let clear = P.s + reach < L.rampDownS - 60;
      for (let a = 20; a < reach; a += 15) { const sc = sectionAt(L, P.s + a); if (sc && sc.type !== SEC.ROAD) clear = false; }
      // never under an overpass: the fall would pass through its deck
      if (L.crossings.some((c) => c.over && c.s > P.s - 15 && c.s < P.s + reach)) clear = false;
      const thief = canThief && this.rng.chance(THIEF_SHARE);
      if (thief) { this.thieves++; this.thiefCooldown = 20; this.spawnThief(P, events); }
      else if (clear) this.spawnCrasher(this.crashTarget(P), events);
      else this.nextSpawn = 2; // no room for a crash here: try again a little further on
    }

    // ---- RACE bots (ridden on this browser) get robbed too, on their own timer ----
    for (const b of this.bots) {
      const H = (b.robber ||= { stolen: false, chase: null });
      b.thiefT = (b.thiefT ?? this.rng.range(...BOT_THIEF_FIRST)) - dt;
      if (b.thiefT > 0 || H.stolen || !b.hasPackage || b.falling || b.hop || b.v < 8 || (H.count || 0) >= this.thiefMax) continue;
      if (b.s < L.rampUpS + 150 || b.s > L.rampDownS - 160 || this.shelteredAt(b.s)) continue;
      if (haveThief || this.list.some((d) => d.kind === 'thief' && d.state !== 'gone')) continue;
      b.thiefT = this.rng.range(...BOT_THIEF_EVERY);
      H.count = (H.count || 0) + 1;
      this.spawnThief(b, []);
      const d = this.list[this.list.length - 1];
      d.victim = b;
      d.holder = H;
    }

    // nav lights: steady, with a double flash every second or so
    this.blink = (this.blink + dt) % 1.2;
    const flash = this.blink < 0.07 || (this.blink > 0.16 && this.blink < 0.23);
    this.lightMats.red.opacity = this.lightMats.green.opacity = flash ? 1 : 0.5;

    for (const d of this.list) {
      if (d.kind === 'thief') {
        if (d.victim) this.updateThief(d, dt, d.victim, [], this.shelteredAt(d.victim.s));
        else this.updateThief(d, dt, P, events, sheltered);
      }
      else if (d.kind === 'crasher') this.updateCrasher(d, dt, P, events);
      this.place(d, dt, P);
    }
    // forget drones that are done
    this.list = this.list.filter((d) => {
      if (d.state === 'gone') { this.scene.remove(d.g, d.blob, d.pool); d.strobeMat?.dispose(); return false; }
      return true;
    });
    this.debris = this.debris.filter((h) => {
      if (h.s < P.s - 80) { this.scene.remove(h.obj); return false; }
      // the wreck keeps burning so it reads as a hazard from far off
      if (h.burn > 0 && h.s > P.s - 20) {
        h.burn -= dt;
        h.emit = (h.emit || 0) - dt;
        if (h.emit <= 0) {
          h.emit = 0.09;
          const p = this.v3.copy(h.obj.position).add(new THREE.Vector3(this.rng.range(-0.5, 0.5), 0.8, this.rng.range(-0.5, 0.5)));
          this.sprite(p, { tex: 'flame', color: this.rng.pick([FX.yellow, FX.orange]), size: [1.4, 0.4], max: 0.4, vel: [0, 2.5, 0] });
          if (this.rng.chance(0.5)) this.sprite(p, { tex: 'puff', color: FX.smoke, size: [1.5, 5.5], max: 2.6, vel: [this.rng.range(-0.6, 0.6), 3.2, this.rng.range(-0.6, 0.6)], drag: 0.3, opacity: 0.75, fadeIn: 0.15 });
        }
      }
      return true;
    });
    this.updateBikeFires(dt, events);
    this.updateFx(dt);
  }

  /**
   * Who a crasher comes down on: the courier, or in a RACE any rider or bot near them (on open road,
   * with room ahead for the fall), picked at random.
   */
  crashTarget(P) {
    const L = this.L;
    const near = this.riders.filter((b) => !b.falling && !b.hop && b.v > 8 && Math.abs(b.s - P.s) < CRASH_TARGET_NEAR &&
      b.s > L.rampUpS + 150 && b.s + (b.v + CRASH_FLY) * CRASH_DUR + CRASH_HIT[1] + 10 < L.rampDownS - 60 && !this.shelteredAt(b.s) &&
      !L.crossings.some((c) => c.over && c.s > b.s - 15 && c.s < b.s + (b.v + CRASH_FLY) * CRASH_DUR + 30));
    const all = [P, ...near];
    return this.rng.pick(all);
  }

  /** In a tunnel or narrow chute, where no thief can follow. */
  shelteredAt(s) {
    const sec = sectionAt(this.L, s);
    return !!sec && (sec.type === SEC.TUNNEL || sec.type === SEC.NARROW);
  }

  get thiefTop() { return this.L.D.vmax * THIEF_TOP; }

  /**
   * The rival's speed along the route. It lifts off on the courier's tail and sits there a few
   * seconds, then boosts past and from then on races at its own pace: a touch under the bike's top
   * speed, with a 3 s boost (the bike gets 5) fired whenever its tank is full. So a courier who
   * crashes or never boosts sees it pull away, up to RIVAL_MAX_LEAD ahead, where it holds the gap for
   * them to boost back into; one who rides clean and boosts well gets ahead, until past RIVAL_CHASE
   * it chases harder the further it's dropped. Over the last stretch it boosts whenever it's close.
   */
  paceRival(r, dt, t, P) {
    const L = this.L, V = L.D.vmax, top = L.D.boostTop || V * 1.7;
    // it waits at the top of the on-ramp and lifts off with the courier as they join the freeway
    if (r.done || (r.v === 0 && (P.v < 0.5 || P.s < L.rampUpS - 25))) {
      r.v = 0;
      r.boosting = false;
      return;
    }
    const gap = r.s - P.s; // + when the rival is ahead
    const vp = Math.max(0, P.v);
    const sprint = r.s > L.exitS - RIVAL_SPRINT || P.s > L.exitS - RIVAL_SPRINT;
    const clamp = THREE.MathUtils.clamp;
    r.modeT += dt;
    let want, boost = false, cap = V * RIVAL_PACE;
    if (r.mode === 'trail' && !sprint) {
      const back = RIVAL_BACK + Math.sin(t * 0.5) * 3;
      want = vp + clamp((-back - gap) * 0.9, -10, 10);
      cap = V * 1.1;
      if (vp > V * 0.35 && gap > -25) r.trailT += dt;
      if ((r.trailT > r.trailFor && r.nitro > 0.5) || gap < -RIVAL_CHASE) { r.mode = 'pass'; r.modeT = 0; r.passTo = this.rng.range(16, 28); }
    } else if (r.mode === 'pass' && !sprint) {
      boost = true;
      want = Math.max(vp + 14, V * 1.15);
      if (gap > r.passTo || r.nitro <= 0 || r.modeT > 8) { r.mode = 'race'; r.modeT = 0; }
    } else {
      // its own race pace, wandering a little; dropped, the further back it is the harder it chases
      cap = V * (RIVAL_PACE + Math.sin(t * 0.13 + 1) * 0.03 + (sprint ? 0 : 0.32 * clamp((-gap - RIVAL_CHASE) / 120, 0, 1)));
      want = cap;
      // a boost whenever the tank is full (on its own rhythm, not in answer to the courier's), unless
      // that would carry it past its furthest lead;
      // over the last stretch, whenever the race is close
      if (r.nitro >= 0.999 && (sprint || gap + 3 * (top * 0.75 - V) < RIVAL_MAX_LEAD)) r.burst = true;
      if (sprint && gap < 40 && gap > -80 && r.nitro > 0.15) r.burst = true;
      if (r.burst) {
        boost = true;
        want = top;
        if (r.nitro <= 0) r.burst = false;
      }
      // far enough ahead it eases off and holds the gap, so a courier who boosts can reel it in
      if (!sprint) {
        const room = gap > RIVAL_MAX_LEAD ? vp * 0.96 : vp + Math.sqrt(2 * 12 * (RIVAL_MAX_LEAD - gap));
        if (want > room) {
          want = room;
          if (gap > RIVAL_MAX_LEAD) boost = r.burst = false;
        }
      }
    }
    // knocked about: no boost, and it sheds speed until it rights itself
    if (r.stun > 0) {
      r.stun -= dt;
      boost = r.burst = false;
      want = Math.min(want, r.v); // holds the speed it was knocked down to
    }
    boost = boost && r.nitro > 0;
    if (boost) {
      r.nitro = Math.max(0, r.nitro - dt / RIVAL_BOOST_TIME);
      r.nitroWait = 0.8;
    } else if ((r.nitroWait -= dt) <= 0) r.nitro = Math.min(1, r.nitro + dt / RIVAL_BOOST_REFILL);
    want = clamp(want, 0, boost ? top : cap);
    // a boost builds and fades like the bike's; slowing on purpose is quicker
    let acc;
    if (want > r.v) acc = boost ? 22 * (1 - r.v / top) + 4 : 16;
    else acc = -Math.max(4 + (r.v - want) * 0.3, want < cap - 1 ? 24 : 0);
    r.v = want > r.v ? Math.min(want, r.v + acc * dt) : Math.max(want, r.v + acc * dt);
    r.boosting = boost;
    r.s = Math.min(L.exitS, r.s + r.v * dt);
    if (r.s >= L.exitS) {
      r.done = true;
      r.won = P.s < L.exitS; // it got there before the courier
    }
    // nose down into the speed, harder on the boost
    r.pitch = (r.pitch || 0) + ((boost ? 0.24 : 0.1 * Math.min(1, r.v / V)) - (r.pitch || 0)) * Math.min(1, dt * 4);
  }

  /** The rival's boost flame out of its tail; call after the drones are placed, with the render camera. */
  updateFlame(dt, t, cam, dim) {
    this.cam = cam; // for effects drawn in the plane of the screen
    const r = this.rival;
    const on = !!(r && r.boosting && r.g.visible);
    if (r) {
      r.g.updateMatrixWorld();
      this.flameTip.set(0, 0.15, -1.05).applyMatrix4(r.g.matrixWorld);
      this.flameDir.set(0, -0.2, -1).transformDirection(r.g.matrixWorld);
      if (on && dt > 0) this.exhaust(this.flameTip, this.flameDir.clone().negate(), r.v, dt, 'rivalExT');
    }
    this.flame.update(dt, t, on, this.flameTip, this.flameDir, r ? r.v : 0, cam, dim);
  }

  /**
   * The rival flies low over the deck (under the overpasses, inside the tunnels) and weaves round
   * the wrecks ahead, picking the clearest line; it only climbs over one it can't get round.
   */
  steerRival(r, dt, t, P) {
    const L = this.L;
    const F = frameAt(L, r.s, this.F);
    const lim = Math.max(0, F.half - 1.3);
    const sp = Math.max(12, r.v);
    const look = Math.max(25, sp * 0.9);
    // wrecks from just behind to about a second ahead (hazards are sorted by s)
    const near = [], blind = [], seen = (r.seen ||= new WeakSet()), slip = (r.slip ||= new WeakSet());
    const consider = (h) => {
      if (!seen.has(h)) { seen.add(h); if (this.rng.chance(RIVAL_SLIP)) slip.add(h); }
      if (!slip.has(h)) near.push(h); // a misjudged wreck isn't steered round or climbed over
      else if (h.s > r.s - 2 && !(r.hits && r.hits.has(h))) blind.push(h);
    };
    for (const h of L.hazards) {
      if (h.s < r.s - 8) continue;
      if (h.s > r.s + look) break;
      consider(h);
    }
    for (const h of this.debris) if (h.s > r.s - 8 && h.s < r.s + look) consider(h);
    const wander = Math.sin(t * 0.4) * Math.min(3, lim);
    let best = r.x, bestCost = Infinity;
    for (let x = -lim; x <= lim + 0.01; x += 0.5) {
      let cost = 0.02 * (x - wander) ** 2 + 0.06 * Math.abs(x - r.x);
      for (const h of near) {
        const ds = h.s - r.s;
        const w = ds < 0 ? (ds > -h.hl - 2 ? 1 : 0) : 1 - (ds / look) * 0.7;
        const clear = h.hw + 1.5, gap = Math.abs(x - h.x);
        if (gap < clear) cost += 40 * w * (1.3 - gap / clear);
        // don't cut across a wreck to reach a line beyond it before there's room to get past
        const lo = Math.min(x, r.x), hi = Math.max(x, r.x);
        if (ds > -h.hl && h.x + clear > lo && h.x - clear < hi && ds < h.hl + (sp * (hi - lo)) / 9) cost += 30 * w;
      }
      // the misjudged wreck: it has fixed on a line that runs straight into it
      for (const h of blind) cost += 0.25 * Math.max(0, Math.abs(x - h.x) - h.hw * 0.5);
      // don't buzz straight over the courier's head
      if (Math.abs(P.s - r.s) < 10 && Math.abs(x - P.x) < 2) cost += 4;
      if (cost < bestCost) { bestCost = cost; best = x; }
    }
    const want = THREE.MathUtils.clamp((best - r.x) * 3, -10, 10);
    r.vx += (want - r.vx) * Math.min(1, dt * 6);
    r.x = THREE.MathUtils.clamp(r.x + r.vx * dt, -lim, lim);
    r.roll = -r.vx * 0.045;
    r.yaw = Math.atan2(r.vx, sp) * -1;
    // climb only over a wreck it can't weave round, starting about half a second out; stay under
    // a tunnel's roof
    let alt = RIVAL_ALT + Math.sin(t * 1.3) * 0.25;
    const ahead = sp * 0.45;
    for (const h of near) {
      const ds = h.s - r.s;
      if (ds < -h.hl - 2 || ds > h.hl + 3 + ahead) continue;
      if (Math.min(Math.abs(r.x - h.x), Math.abs(best - h.x)) < h.hw + 1.1) alt = Math.max(alt, (h.top || WRECK_TOP[h.model] || 2) + 1.4);
    }
    if (F.type === SEC.TUNNEL) alt = Math.min(alt, 4.6);
    // duck under the Exit 26 gantry sign (its bottom edge hangs at about 3.6 m)
    const gd = r.s - (L.rampDownS - 45);
    if (gd > -14 && gd < 4) alt = Math.min(alt, 2.6);
    r.alt += (alt - r.alt) * Math.min(1, dt * 6);
    // wobbling after a hit
    if (r.stun > 0) {
      r.roll += Math.sin(r.stun * 26) * 0.45 * r.stun;
      r.pitch = (r.pitch || 0) - 0.25 * r.stun;
    }
    this.rivalHits(r, L);
  }

  /** Did the rival fly into a wreck or a drone wreck? (Steered right, it never does; misjudged, it can.) */
  rivalHits(r, L) {
    const hitSet = (r.hits ||= new WeakSet());
    const test = (h) => {
      if (hitSet.has(h) || Math.abs(h.s - r.s) > h.hl + 0.6 || Math.abs(h.x - r.x) > h.hw + 0.7) return;
      const top = h.type === 'debris' ? 1.2 : h.top || WRECK_TOP[h.model] || 2;
      if (r.alt - 0.6 > top) return;
      hitSet.add(h);
      this.knockRival(r, Math.sign(r.x - h.x) || 1);
    };
    for (const h of L.hazards) {
      if (h.s < r.s - 8) continue;
      if (h.s > r.s + 8) break;
      test(h);
    }
    for (const h of this.debris) test(h);
  }

  knockRival(r, side, m = 1) {
    if (r.stun > 0.4) return;
    // m: the weight of what hit it, relative to its own; boosting into it hits hardest
    r.v *= Math.max(0.25, RIVAL_HIT_KEEP - 0.12 * (m - 1));
    r.stun = RIVAL_STUN;
    r.vx = side * (4 + 4 * m);
    const p = r.g.position;
    for (let i = 0; i < 6; i++) this.sprite(p, { tex: 'puff', color: FX.smoke, size: [0.8, 2.6], max: 0.9, vel: [this.rng.range(-2, 2), this.rng.range(0.5, 2), this.rng.range(-2, 2)], drag: 0.8, opacity: 0.8 });
  }

  /** The courier rides into the rival: it's knocked aside and slowed, and the bike glances off. */
  bumpRival(r, P, events) {
    if (!r || r.done || P.falling || P.hop || r.stun > 0.4) return;
    const ds = P.s - r.s, dx = P.x - r.x;
    if (Math.abs(ds) > RIVAL_HIT_LEN || Math.abs(dx) > RIVAL_HIT_W) return;
    if (r.alt - (P.yAir + (P.deckY || 0)) > 2.3 || r.alt < P.yAir + (P.deckY || 0) - 0.5) return;
    const side = Math.sign(dx) || 1;
    const m = 1 + 0.6 * Math.min(1.2, P.v / this.L.D.vmax) + (P.boosting ? 1.2 : 0);
    this.knockRival(r, -side, m / RIVAL_HEFT * 1.4);
    // the bike glances off: less the heavier it hit
    P.kick = side * (2 + 4 * RIVAL_HEFT / (m + RIVAL_HEFT));
    P.v *= P.boosting ? 0.97 : 0.92;
    events.push({ type: 'rival-bump', at: -side, hard: m > 2 });
  }

  place(d, dt, P) {
    const F = frameAt(this.L, d.s, this.F);
    const target = F.pos.clone().addScaledVector(F.right, d.x);
    d.g.position.copy(target);
    d.g.position.y += d.alt;
    d.g.rotation.set(d.pitch || 0, F.heading + (d.yaw || 0), d.roll || 0);
    d.blob.position.copy(target).y += 0.05;
    d.pool.position.copy(target).y += 0.08;
    d.pool.scale.setScalar(1.1 + d.alt * 0.09);
    const near = Math.abs(d.s - P.s) < 160;
    d.g.visible = near;
    d.blob.visible = near && d.alt < 16;
    d.pool.visible = near && d.alt < 18 && !d.dark; // the belly lamp's pool on the road
    d.blob.material.opacity = 1;
    d.blob.scale.setScalar(0.6 + d.alt * 0.05);
    d.mixer.update(dt);
  }

  spawnThief(P, events) {
    // it comes from the front, down the road toward the courier, unless something overhead
    // (a tunnel, chute or overpass) is in the way; then it drops in from behind
    const L = this.L;
    let front = P.s + THIEF_AHEAD < L.rampDownS - 60;
    for (let a = 10; front && a <= THIEF_AHEAD; a += 10) { const sc = sectionAt(L, P.s + a); if (sc && sc.type !== SEC.ROAD) front = false; }
    if (L.crossings.some((c) => c.over && c.s > P.s && c.s < P.s + THIEF_AHEAD + 10)) front = false;
    const half = frameAt(L, P.s, this.F).half;
    const d = {
      ...this.makeDrone(false), kind: 'thief', state: 'approach', s: front ? P.s + THIEF_AHEAD : P.s - 25,
      x: front ? this.rng.range(-half + 2, half - 2) : P.x + this.rng.range(-5, 5), alt: 12, grab: 0, t: 0,
      v: P.v, yaw: front ? Math.PI : 0,
    };
    d.clapping = true;
    // its only lights are the yellow strobe
    for (const l of d.lamps) l.visible = false;
    d.dark = true;
    d.strobeMat = glowMaterial('#ffd21a', 1);
    d.strobe = glowSprite(d.strobeMat, 3.8 * DRONE_SIZE);
    d.strobe.position.set(0, 0.3 * DRONE_SIZE, 0);
    d.strobe.renderOrder = 7;
    d.g.add(d.strobe);
    this.list.push(d);
    events.push({ type: 'thief' });
  }

  /** A failing drone comes head-on from down the road, smoking, and crashes onto the road ahead of the courier. */
  spawnCrasher(P, events) {
    const R = this.rng;
    const v = Math.max(P.v, 10);
    const hunt = R.chance(CRASH_HUNT);
    // where on the road it comes down: ahead of the courier, or for a hunter where they'll be
    const hit = P.s + v * CRASH_DUR + (hunt ? 0 : R.range(...CRASH_HIT));
    const half = frameAt(this.L, hit, this.F).half;
    const edge = Math.max(0.5, half - 1.1);
    const d = {
      ...this.makeDrone(false), kind: 'crasher', state: 'fall', t: 0, dur: CRASH_DUR,
      s0: hit + CRASH_FLY * CRASH_DUR, x0: R.range(-half, half) * 0.8, alt0: CRASH_ALT, hitS: hit,
      impactX: THREE.MathUtils.clamp(hunt ? P.x : R.chance(CRASH_IN_LANE) ? P.x + R.range(-1, 1) : R.range(-edge, edge), -edge, edge),
      hunt, edge,
    };
    d.target = P; // whose bike it comes down on (the courier, or another RACE rider or bot)
    d.s = d.s0; d.x = d.x0; d.alt = d.alt0;
    // its only lights are the red strobe
    for (const l of d.lamps) l.visible = false;
    d.dark = true;
    d.spin.timeScale = 0.9;
    // a red warning strobe, quickening as it comes down
    d.strobeMat = glowMaterial('#ff3020', 1);
    d.strobe = glowSprite(d.strobeMat, 3.2 * DRONE_SIZE);
    d.strobe.position.set(0, 0.3 * DRONE_SIZE, 0);
    d.strobe.renderOrder = 7;
    d.g.add(d.strobe);
    d.tumble = [R.range(2.2, 3.4) * (R.chance(0.5) ? 1 : -1), R.range(3.2, 4.6) * (R.chance(0.5) ? 1 : -1), R.range(1.2, 2.4)];
    this.list.push(d);
    events.push({ type: 'crasher' });
  }

  updateThief(d, dt, P, events, sheltered) {
    const H = d.holder || this; // whose package it is after: the courier here, or a bot
    d.t += dt;
    d.flash = (d.flash || 0) + dt;
    d.strobe.visible = (d.flash * THIEF_FLASH) % 1 < 0.5 && d.state !== 'leave';
    // snapping open and shut while it hunts; clamped on the package once it has it
    const jaw = d.jaw != null ? d.jaw : d.clapping ? CLAP_OPEN * (0.5 - 0.5 * Math.cos(d.flash * CLAP_RATE * Math.PI * 2)) : -0.06;
    for (const j of d.jaws) j.h.quaternion.setFromAxisAngle(j.axis, jaw);
    const top = this.thiefTop;
    if (d.state === 'approach') {
      // ahead: faces the courier and drifts back toward them, riding just under their pace so the
      // gap closes slowly while it lines up over their lane and sinks to claw height.
      // behind (it came from behind, or the courier rode past it): swoops in fast.
      // Either way it only holds a courier below its top speed
      const dz = P.s + 0.4 - d.s;
      const ahead = dz < -3;
      const Q = THIEF_QUICK;
      const want = ahead ? P.v - THREE.MathUtils.clamp(-dz * 0.25 * Q, THIEF_CLOSE[0] * Q, THIEF_CLOSE[1] * Q) : P.v + THREE.MathUtils.clamp(dz * 1.2 * Q, -4 * Q, 14 * Q);
      d.v += (THREE.MathUtils.clamp(want, 0, top * THIEF_SWOOP * Q) - d.v) * Math.min(1, dt * 2.5 * Q);
      d.s += d.v * dt;
      d.x += THREE.MathUtils.clamp(P.x - d.x, -1, 1) * (ahead ? 2.5 : 7.5) * Q * dt;
      d.alt += ((dz < -25 ? 7 : 4.2) - d.alt) * Math.min(1, dt * 1.2 * Q);
      // nose toward the courier while it waits for them, round to face the way they ride for the grab
      d.yaw += ((ahead ? Math.PI : 0) - d.yaw) * Math.min(1, dt * 2.5 * Q);
      d.pitch = ahead ? -0.08 : 0.14;
      if (Math.abs(dz) < 3 && d.alt < 6 && d.v > P.v * 0.7) { d.state = 'hover'; d.t = 0; d.claw.reset().play(); events.push({ type: 'thief-hover' }); }
      else if (dz > 60) { this.leave(d); events.push({ type: 'shook' }); }
      else if (sheltered || d.t > 30 / THIEF_QUICK) this.leave(d);
    } else if (d.state === 'hover') {
      // circle the rider for a moment, then settle over them; it never flies faster than its top
      // speed or slides sideways faster than HOVER_SIDE, so a boost or a hard weave slips it
      const orbit = d.t < ORBIT_T;
      const a = d.t * ORBIT_SPIN + (d.orbitA ?? (d.orbitA = Math.atan2(d.x - P.x, d.s - P.s)));
      const r = orbit ? ORBIT_R * Math.min(1, d.t * 2 * THIEF_QUICK) : 0;
      const ts = P.s + 0.3 + Math.cos(a) * r, tx = P.x + Math.sin(a) * r;
      const hold = Math.max(top, this.L.D.vmax * THIEF_HOLD_TOP);
      d.s += Math.min(P.v + THREE.MathUtils.clamp((ts - d.s) * 3 * THIEF_QUICK, -6 * THIEF_QUICK, 8 * THIEF_QUICK), hold) * dt;
      const vxWant = THREE.MathUtils.clamp((tx - d.x) * 5, -HOVER_SIDE, HOVER_SIDE);
      d.vx = (d.vx || 0) + THREE.MathUtils.clamp(vxWant - (d.vx || 0), -HOVER_ACC * dt, HOVER_ACC * dt);
      d.x += d.vx * dt;
      d.alt += ((orbit ? 4.4 : 3.6) - d.alt) * Math.min(1, dt * 2 * THIEF_QUICK);
      d.pitch = 0;
      d.yaw *= 1 - Math.min(1, dt * 3);
      d.roll = orbit ? -Math.sin(a) * 0.25 : 0;
      const dist = Math.hypot(P.s - d.s, P.x - d.x);
      // wide reach, quick claw, and slow to let go of progress
      const reaching = !orbit && dist < THIEF_REACH && P.yAir < 0.5 && P.v < hold;
      d.grab = THREE.MathUtils.clamp(d.grab + (reaching ? dt : -dt * 0.6), 0, GRAB_T + 0.5);
      d.grabK = d.grab / GRAB_T;
      if (d.grab >= GRAB_T && P.hasPackage) {
        d.state = 'latch';
        d.t = 0;
        d.from = { s: d.s - P.s, x: d.x - P.x, alt: d.alt };
        d.clapping = false;
      } else if (d.t > ORBIT_T + HOVER_GIVEUP || sheltered || P.s - d.s > 10) {
        this.leave(d);
        events.push({ type: 'shook' });
      }
    } else if (d.state === 'latch') {
      this.updateLatch(d, dt, P, events);
    } else if (d.state === 'escape') {
      // Teasing: it holds a lead that swings from ESCAPE_LEAD[0] to [1] m, matching the courier's
      // speed so it never drops behind; at the near end of the swing (or with a boost) they can
      // get under it. If they ever get past, it dashes ahead again. Then it runs.
      const vmax = this.L.D.vmax;
      // (a RACE bot's thief still flies off with it after one run: it can't ride it down for ever)
      const teasing = d.t % (THIEF_TEASE + THIEF_RUN) < THIEF_TEASE;
      const behind = d.s < P.s + 1;
      const cap = behind ? Math.max(P.v, vmax) + 12 : teasing ? vmax * ESCAPE_TOP : vmax * 1.15;
      const lead = ESCAPE_LEAD[0] + (ESCAPE_LEAD[1] - ESCAPE_LEAD[0]) * (0.5 + 0.5 * Math.cos(d.t * ESCAPE_SWING));
      const far = !d.victim && d.s > P.s + ESCAPE_FAR;
      const want = far ? P.v - 4 : teasing || behind ? P.v + THREE.MathUtils.clamp((P.s + lead - d.s) * 1.5, -6, 14) : cap;
      d.s += THREE.MathUtils.clamp(want, 0, cap) * dt;
      if (!d.victim) d.s = Math.max(Math.min(d.s, this.L.rampDownS - 4), Math.min(P.s, this.L.rampDownS)); // it waits at the delivery point, no further
      d.roll = 0;
      d.x = Math.sin(d.t * 0.9) * Math.max(0, frameAt(this.L, d.s, this.F).half - 2.2) * (d.sway = (d.sway ?? 0.6) + ((teasing ? 0.6 : 1) - (d.sway ?? 0.6)) * Math.min(1, dt * 1.5));
      d.alt += (2.9 - d.alt) * Math.min(1, dt * 1.5);
      d.pitch = 0.22;
      H.chase.timer = Math.max(0, H.chase.timer - dt);
      const ds = P.s - d.s, dx = P.x - d.x;
      // it has to get away first, or the grab would be undone on the spot
      if (d.s - P.s > 8 || d.t > 2.5) d.pulled = true;
      if (d.pulled && Math.abs(ds) < 2.8 && Math.abs(dx) < 1.8 && P.crashT <= 0) {
        P.attachPackage();
        if (d.pkg) d.pkg.visible = false;
        P.root.updateMatrixWorld(true);
        this.dashes(P.pkg.getWorldPosition(new THREE.Vector3()), 10, 0.7, P, '#fff2a8');
        H.stolen = false;
        H.chase = null;
        this.leave(d);
        events.push({ type: 'recovered' });
        if (d.victim) P.flashPackage(); // a bot's: no event reaches the game for it
      } else if (d.victim && H.chase.timer <= 0) { H.chase = null; this.leave(d); }
    } else if (d.state === 'leave') {
      d.s += (P.v + 6 * THIEF_QUICK) * dt;
      d.alt += 9 * THIEF_QUICK * dt;
      d.pitch = -0.1;
      if (d.alt > 40) d.state = 'gone';
    }
  }

  /** The steal: pounce onto the rack, clamp, tug, rip. The courier can't shake it off by now. */
  updateLatch(d, dt, P, events) {
    const H = d.holder || this;
    // the courier went off the edge (or the hop to a side deck): it misses
    if (P.falling || P.hop || !P.hasPackage) { d.jaw = null; d.clamped = false; this.leave(d); return; }
    const k = Math.min(1, d.t / LATCH_DROP);
    const e = k * k * (3 - 2 * k);
    const f = d.from;
    // the tugs: sharp yanks up and back, each one a little harder
    const tk = Math.max(0, d.t - LATCH_DROP) / (LATCH_T - LATCH_DROP);
    const ph = (tk * LATCH_TUGS) % 1;
    const tug = d.t > LATCH_DROP ? Math.pow(Math.sin(ph * Math.PI), 3) * (0.5 + tk) : 0;
    d.s = P.s + f.s + (-LATCH_BACK - f.s) * e - tug * 0.35;
    d.x = P.x + f.x * (1 - e);
    d.v = P.v;
    d.alt = f.alt + (LATCH_ALT - f.alt) * e + tug * 0.3;
    d.pitch = -tug * 0.35; // leans back against the pull
    d.yaw = 0;
    d.roll = Math.sin(d.t * 40) * 0.05 * tug;
    // jaws: flung wide on the way down, slammed shut on the boxes
    d.jaw = d.t < LATCH_DROP ? CLAP_OPEN * 1.4 * e : -0.06;
    const p = d.g.position;
    if (d.t >= LATCH_DROP && !d.clamped) {
      d.clamped = true;
      d.lastTug = -1;
      this.dashes(p, 6, 0.6, P, '#ffffff');
      events.push({ type: 'latched' });
    }
    if (d.clamped) {
      P.v -= P.v * LATCH_DRAG * dt;
      const n = Math.floor(tk * LATCH_TUGS);
      if (n !== d.lastTug && ph > 0.4) {
        d.lastTug = n;
        P.kick = (n % 2 ? 1 : -1) * 1.4; // the bike twitches with each yank
        this.dashes(p, 5, 0.75, P, '#fff3d0');
        events.push({ type: 'tug' });
      }
    }
    if (d.t >= LATCH_T) {
      P.detachPackage();
      if (d.pkg) d.pkg.visible = true;
      d.state = 'escape';
      d.t = 0;
      d.jaw = null;
      d.clamped = false;
      d.alt += 0.6; // the rip throws it up and away
      this.dashes(p, 12, 1.1, P, '#ffffff');
      for (let i = 0; i < 5; i++) this.sprite(p, { tex: 'puff', color: FX.smoke, size: [0.5, 1.8], max: 0.7, vel: [this.rng.range(-2, 2), this.rng.range(0, 2), this.rng.range(-2, 2)], drag: 1.5, opacity: 0.7 });
      H.stolen = true;
      H.chase = { d, timer: THIEF_TEASE + THIEF_RUN };
      events.push({ type: 'stolen' });
    }
  }

  /**
   * A hit: a spray of sparks and a burst of cartoon dashes where `bike` was struck, on its `side`
   * (-1 left, +1 right; 0 dead ahead), k from 0 (a scrape) to 1 (a slam). For the courier seen from
   * the handlebars it's drawn just in front of the camera instead, so it's seen in first person too.
   */
  impactFx(bike, side, k = 0.5) {
    const cam = this.cam;
    const F = bike.F || frameAt(this.L, bike.s, {});
    let p, near = false;
    if (bike === this.local && this.fpv > 0.5 && cam) {
      near = true;
      const fwd = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      p = cam.position.clone().addScaledVector(fwd, 1.7).addScaledVector(right, side * 0.6);
      p.y -= 0.2;
    } else {
      p = bike.root.position.clone().addScaledVector(F.right, side * 0.5);
      p.y += 0.85;
      if (!side) p.addScaledVector(F.fwd, 1);
    }
    const sc = near ? 0.35 : 1;
    const ride = F.fwd.clone().multiplyScalar(bike.v * 0.95);
    const n = Math.round(30 + 70 * k);
    const q = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      // out to the struck side, up, and a little fore and aft, in the bike's own frame
      const m = sc * (1 + 1.5 * k) * this.rng.range(0.4, 1.2);
      const v = F.right.clone().multiplyScalar((this.rng.range(-1, 1) + side * this.rng.range(1, 3)) * m)
        .addScaledVector(F.fwd, this.rng.range(-1.5, 1.5) * m);
      v.y += this.rng.range(1, 4) * m;
      v.add(ride);
      q.copy(p).addScaledVector(v.clone().sub(ride), this.rng.range(0, 0.03));
      this.sparks.add(q, v, SPARK_SIZE * (near ? SPARK_FPV : 1) * this.rng.range(0.7, 1.3), this.rng.range(0.2, 0.45) * HIT_LIFE, 10 * sc);
    }
    // thin dashes fanning out in a half ring on the side that was hit (straight up for a hit from ahead or behind)
    const arc = side > 0.1 ? 0 : side < -0.1 ? Math.PI : Math.PI / 2;
    if (k > 0.15) this.dashes(p, Math.round(4 + 4 * k), (0.35 + 0.35 * k) * sc, bike, '#ffffff', sc, arc, 0.15, HIT_LIFE, 'pixdash');
  }

  /**
   * Cartoon speed dashes bursting out round a point, in the plane of the screen and carried along
   * with the courier so they stay round the bike.
   */
  dashes(p, n, r, P, color, sc = 1, arc = null, thin = 1, life = 1, tex = 'dash') {
    const cam = this.cam;
    if (!cam) return;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const F0 = frameAt(this.L, P.s, {}), F1 = frameAt(this.L, P.s + 1, {});
    const ride = F1.pos.clone().sub(F0.pos).normalize().multiplyScalar(P.v);
    for (let i = 0; i < n; i++) {
      // a whole ring, or with `arc` (screen angle, 0 = right, PI/2 = up) a half ring facing that way
      const a = arc === null ? (i / n) * Math.PI * 2 + this.rng.range(-0.3, 0.3)
        : arc + ((i + 0.5) / n - 0.5) * Math.PI + this.rng.range(-0.15, 0.15);
      const dir = right.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      const q = p.clone().addScaledVector(dir, r);
      const v = dir.multiplyScalar(this.rng.range(5, 8) * sc).add(ride);
      this.sprite(q, { tex, color, size: [0.55 * sc * thin, 0.3 * sc * thin], aspect: 4, rot: a, max: 0.28 * life, vel: v.toArray(), opacity: 1 });
    }
  }

  leave(d) {
    d.state = 'leave';
    d.claw.stop();
    d.clapping = false;
  }

  updateCrasher(d, dt, P, events) {
    if (d.state !== 'fall') return;
    const T = d.target && !d.target.falling ? d.target : P; // aims at its own target; the courier still judges the hit below
    d.t += dt;
    const k = Math.min(1, d.t / d.dur);
    const e = k * k * (3 - 2 * k);
    // flies back down the road toward the courier, but always comes down in front of them: if they
    // speed up, where it lands slides on ahead
    // (a hunter re-aims at where they'll be, at its own pace, until it commits)
    const left = d.dur - d.t;
    if (!d.hunt) d.hitS = Math.max(d.hitS, T.s + CRASH_MIN_AHEAD + Math.max(0, T.v) * left);
    else if (left > CRASH_COMMIT) {
      d.hitS += THREE.MathUtils.clamp(T.s + Math.max(0, T.v) * left - d.hitS, -CRASH_AIM_S * dt, CRASH_AIM_S * dt);
      d.impactX = THREE.MathUtils.clamp(d.impactX + THREE.MathUtils.clamp(T.x - d.impactX, -CRASH_AIM_X * dt, CRASH_AIM_X * dt), -d.edge, d.edge);
    }
    d.s = d.s0 + (d.hitS - d.s0) * k;
    d.x = d.x0 + (d.impactX - d.x0) * e;
    d.alt = d.alt0 * (1 - Math.pow(k, 1.8)) + Math.sin(d.t * 3.1) * 0.7 * (1 - k);
    // out of control: it tumbles end over end and rolls, faster as it drops
    const spinT = d.t * (0.35 + 0.65 * k);
    d.pitch = -0.2 + spinT * d.tumble[0];
    d.roll = Math.sin(d.t * 2.4) * 0.45 + spinT * d.tumble[1];
    d.yaw = Math.PI + d.t * d.tumble[2]; // nose toward the courier, slewing as it spins
    const hz = 3 + 9 * k; // flashes per second
    const ph = (d.t * hz) % 1;
    if (ph < (d.ph ?? 1)) events.push({ type: 'beep', k, pos: d.g.position }); // its timer beeps with each flash
    d.ph = ph;
    d.strobe.visible = ph < 0.45;
    d.strobe.scale.setScalar((2.4 + 1.6 * k) * DRONE_SIZE);
    // smoke trail and sputtering flame
    d.emit = (d.emit || 0) - dt;
    if (d.emit <= 0) {
      d.emit = 0.045;
      const p = d.g.position;
      this.sprite(p, { tex: 'puff', color: this.rng.chance(0.7) ? FX.smoke : FX.smoke2, size: [1.2, 4.2], max: 1.6, vel: [0, 1.2, 0], drag: 0.6, opacity: 0.85, fadeIn: 0.08 });
      if (this.rng.chance(0.6)) this.sprite(p, { tex: 'flame', color: this.rng.pick([FX.yellow, FX.orange, FX.acid]), size: [1.3, 0.3], max: 0.28 });
    }
    if (k >= 1) {
      d.state = 'gone';
      this.addWreck(d.s, d.impactX, P, events);
    }
  }

  /** A crashed drone's burning wreck on the road at (s, x), with its explosion (also for another RACE rider's crasher). */
  addWreck(impactS, impactX, P, events, remote = false) {
    this.litter?.blast(impactS, impactX); // the impact throws the junk round it
    // leave the wreck on the road as a hazard
    const obj = new THREE.Group();
    const wreck = this.src.clone(true);
    wreck.scale.setScalar(SCALE);
    wreck.rotation.set(0.45, this.rng.range(0, 6.28), -0.3);
    wreck.position.y = 0.35 * DRONE_SIZE;
    const pkg = wreck.getObjectByName('drone_package');
    if (pkg) pkg.visible = false;
    obj.add(wreck);
    const F = frameAt(this.L, impactS, this.F);
    obj.position.copy(F.pos).addScaledVector(F.right, impactX);
    obj.rotation.y = F.heading;
    obj.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(obj);
    this.debris.push({ type: 'debris', s: impactS, x: impactX, hl: WRECK_HIT * DRONE_SIZE, hw: WRECK_HIT * DRONE_SIZE, obj, burn: 9 });
    this.explode(obj.position, F.pos.y);
    events.push({ type: 'impact', s: impactS, x: impactX, pos: obj.position.clone(), remote });
    if (Math.abs(P.s - impactS) < 2.4 && Math.abs(P.x - impactX) < 2.2 && P.yAir < 1.5) events.push({ type: 'hit-by-drone' });
  }

  // ---------------- explosion + particles ----------------
  /** k: how big the fireball is (the wreckage flies as far). */
  explode(pos, floorY, k = 1) {
    const R = this.rng, q = k < 1 ? BIKE_FLASH : 1; // (a small one burns off fast and low)
    const at = (dx, dy, dz) => new THREE.Vector3(pos.x + dx, pos.y + dy, pos.z + dz);
    this.sprite(at(0, 1.6, 0), { tex: 'puff', color: FX.flash, size: [3 * k, 15 * k], max: 0.38 });
    for (let i = 0; i < 18 * q; i++) {
      this.sprite(at(R.range(-1.8, 1.8), R.range(0.6, 3.2), R.range(-1.8, 1.8)), {
        tex: 'flame', color: R.pick([FX.yellow, FX.orange, FX.orange, FX.acid]), size: [2.4 * k, R.range(7, 12) * k], max: R.range(0.9, 1.6) * q,
        vel: [R.range(-5, 5), R.range(3, 9) * q, R.range(-5, 5)], drag: 2.2,
      });
    }
    for (let i = 0; i < 16 * k; i++) {
      this.sprite(at(R.range(-2.2, 2.2), R.range(1, 3.2), R.range(-2.2, 2.2)), {
        tex: 'puff', color: R.chance(0.65) ? FX.smoke : FX.smoke2, size: [3 * k, R.range(9, 14) * k], max: R.range(2.4, 3.8) * q,
        vel: [R.range(-3, 3), R.range(2, 6), R.range(-3, 3)], drag: 0.7, opacity: 0.9 * Math.sqrt(k), fadeIn: 0.12,
      });
    }
    // shockwave across the deck
    const ring = new THREE.Mesh(this.blobGeo, new THREE.MeshBasicMaterial({ map: this.tex.shock, color: FX.flash, transparent: true, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, floorY + 0.1, pos.z);
    this.addFx({ obj: ring, size: [1, 7], max: 0.55, mesh: true });
    // wreckage flung across the road
    for (let i = 0; i < 20; i++) {
      const m = new THREE.Mesh(this.debrisGeo, R.pick(this.debrisMats));
      m.scale.set(R.range(0.15, 0.7), R.range(0.08, 0.3), R.range(0.15, 0.8));
      m.position.copy(at(R.range(-0.6, 0.6), 1, R.range(-0.6, 0.6)));
      m.castShadow = true;
      const a = R.range(0, Math.PI * 2), sp = R.range(5, 14);
      this.addFx({ obj: m, vel: new THREE.Vector3(Math.cos(a) * sp, R.range(5, 14), Math.sin(a) * sp), gravity: 26, floor: floorY + 0.08, spin: R.range(4, 12), max: R.range(5, 7), shrink: true });
    }
  }

  /** A rider's bike blown up at the bottom of a fall: the crashing drone's explosion, with the bike's own parts flung about. */
  bikeBlast(P, floorY) {
    const R = this.rng, c = P.root.position.clone();
    c.y += 0.4;
    this.explode(c, floorY, BIKE_BLAST);
    this.bikeFires.push({ P, pos: c.clone().setY(floorY), floorY, t: 0, emit: 0, pop: R.range(...POP_EVERY) + 0.6 });
    for (const o of P.bikeParts()) {
      if (!o.visible && !P.bikeGone) continue; // (a box a thief took)
      if (o.parent === P.pkg && !P.hasPackage) continue;
      const g = o.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      // each part turns about its own middle
      const mid = g.boundingBox.getCenter(new THREE.Vector3()), part = new THREE.Group(), m = o.clone(false);
      m.visible = true;
      o.matrixWorld.decompose(part.position, part.quaternion, part.scale);
      part.position.copy(mid).applyMatrix4(o.matrixWorld);
      m.position.copy(mid).negate(); m.quaternion.identity(); m.scale.setScalar(1);
      part.add(m);
      const a = R.range(0, Math.PI * 2), sp = R.range(3, 11);
      this.addFx({ obj: part, vel: new THREE.Vector3(Math.cos(a) * sp, R.range(8, 19), Math.sin(a) * sp), gravity: 26, floor: floorY + 0.25, spin: R.range(5, 14), max: R.range(3.5, 5), shrink: true, hold: P });
    }
  }

  /** A blown-up bike burns, and now and then something else in it goes off, for as long as its rider is down. */
  updateBikeFires(dt, events) {
    const R = this.rng;
    this.bikeFires = this.bikeFires.filter((f) => {
      if (!f.P.falling) return false;
      f.t += dt;
      if ((f.emit -= dt) <= 0) {
        f.emit = 0.07;
        const p = f.pos.clone().add(new THREE.Vector3(R.range(-0.8, 0.8), 0.4, R.range(-0.8, 0.8)));
        this.sprite(p, { tex: 'flame', color: R.pick([FX.yellow, FX.orange, FX.orange]), size: [R.range(1.4, 2), 0.4], max: 0.5, vel: [0, 2.8, 0] });
        if (R.chance(0.12)) this.sprite(p, { tex: 'puff', color: FX.smoke, size: [0.8, 2.4], max: 1.4, vel: [R.range(-0.6, 0.6), 3.4, R.range(-0.6, 0.6)], drag: 0.3, opacity: 0.4, fadeIn: 0.15 });
      }
      if ((f.pop -= dt) <= 0) {
        f.pop = R.range(...POP_EVERY);
        const at = f.pos.clone().add(new THREE.Vector3(R.range(-1, 1), 0.4, R.range(-1, 1)));
        this.explode(at, f.floorY, POP);
        f.P.doll?.kick(new THREE.Vector3(R.range(-1, 1), POP_UP * R.range(0.7, 1.1), R.range(-1, 1)), R.range(3, 7) * (R.chance(0.5) ? 1 : -1), 2);
        if (!f.P.remote) events.push({ type: 'pop', pos: at });
      }
      return true;
    });
  }

  /** Chunks of concrete flung out from p, falling to floorY: a crossed tower landing. */
  rubble(p, n, floorY) {
    const R = this.rng;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.debrisGeo, R.pick(this.rubbleMats));
      const sz = R.range(0.3, 1.4);
      m.scale.set(sz * R.range(0.6, 1.4), sz * R.range(0.4, 0.9), sz * R.range(0.6, 1.4));
      m.position.set(p.x + R.range(-3, 3), p.y + R.range(-1, 2), p.z + R.range(-3, 3));
      m.castShadow = true;
      const a = R.range(0, Math.PI * 2), sp = R.range(3, 11);
      this.addFx({ obj: m, vel: new THREE.Vector3(Math.cos(a) * sp, R.range(2, 9), Math.sin(a) * sp), gravity: 26, floor: floorY + 0.1, spin: R.range(2, 8), max: R.range(4, 6), shrink: true });
    }
  }

  /** A puff of grit where the bike smashes through rubble or bones. p is a litter piece. */
  dust(p, v) {
    const F = frameAt(p.L, p.s, this.F);
    const at = this.v3.copy(F.pos).addScaledVector(F.right, p.x);
    at.y += 0.3;
    const R = this.rng;
    for (let i = 0; i < 2; i++) {
      this.sprite(at, {
        tex: 'puff', color: R.chance(0.6) ? '#d9d3c6' : '#bdb6a8', size: [0.5, R.range(1.6, 2.6)], max: R.range(0.5, 0.9),
        vel: [F.fwd.x * v * 0.3 + R.range(-1, 1), R.range(0.6, 1.6), F.fwd.z * v * 0.3 + R.range(-1, 1)], drag: 2.5, opacity: 0.55, fadeIn: 0.04,
      });
    }
  }

  /** Boost: flame licks and dark smoke blown back out of the exhaust. fwd is the bike's heading. */
  exhaust(p, fwd, v, dt, timer = 'exT') {
    this[timer] = (this[timer] || 0) - dt;
    if (this[timer] > 0) return;
    this[timer] = 0.018;
    const R = this.rng;
    const vel = (k) => [fwd.x * v * k + R.range(-0.3, 0.3), R.range(0.1, 0.6), fwd.z * v * k + R.range(-0.3, 0.3)];
    // start behind the pipe tip by `back` metres, less the step the FX update will carry it before
    // it's first drawn, so the flame grows out of the tip instead of floating over the bike
    const at = (back, k) => this.v3.copy(p).addScaledVector(fwd, -back - v * k * dt);
    // the flame itself is BoostFlame (fires.js); here hot pixel embers spat out of it, and a spray of
    // sparks off the pipe that fall away behind
    for (let i = 0, n = R.int(1, 3); i < n; i++) {
      const sv = this.v3b.set(fwd.x * v * 0.85 + R.range(-1.5, 1.5), R.range(0.5, 2.5), fwd.z * v * 0.85 + R.range(-1.5, 1.5));
      this.sparks.add(at(0.35, 0.85), sv, SPARK_SIZE * R.range(0.6, 1.1), R.range(0.25, 0.5), 9);
    }
    if (R.chance(0.6)) {
      this.sprite(at(0.5, 0.75), {
        tex: 'pixel', color: R.pick(['#fff1a8', '#ffd056', '#f8a531', '#ee7a1f']), size: [R.range(0.06, 0.1), 0.03], max: R.range(0.18, 0.32),
        vel: [fwd.x * v * 0.75 + R.range(-0.8, 0.8), R.range(0.3, 1.6), fwd.z * v * 0.75 + R.range(-0.8, 0.8)],
      });
    }
    if (R.chance(0.7)) {
      this.sprite(at(0.55, 0.7), {
        tex: 'puff', color: R.chance(0.6) ? FX.smoke : FX.smoke2, size: [0.5, R.range(2.4, 3.6)], max: R.range(0.7, 1.1),
        vel: vel(0.7), drag: 1.6, opacity: 0.6, fadeIn: 0.05,
      });
    }
  }

  /** Pale tyre smoke left hanging where the bike skids; k is skid strength (0..1). */
  tireSmoke(p, k, dt) {
    this.smokeT = (this.smokeT || 0) - dt;
    if (this.smokeT > 0) return;
    this.smokeT = 0.05 / (0.4 + k);
    const R = this.rng;
    this.sprite(this.v3.copy(p).add(new THREE.Vector3(R.range(-0.25, 0.25), 0.25, R.range(-0.25, 0.25))), {
      tex: 'puff', color: R.chance(0.6) ? '#d9d3c6' : '#bdb6a8', size: [0.5, R.range(2.2, 3.4)], max: R.range(0.9, 1.5),
      vel: [R.range(-0.5, 0.5), R.range(0.6, 1.3), R.range(-0.5, 0.5)], drag: 0.8, opacity: 0.35 + 0.35 * k, fadeIn: 0.1,
    });
  }

  sprite(p, o) {
    const mat = new THREE.SpriteMaterial({ map: this.tex[o.tex], color: o.color, transparent: true, depthWrite: false, opacity: o.opacity ?? 1 });
    const s = new THREE.Sprite(mat);
    s.position.copy(p);
    mat.rotation = o.rot ?? this.rng.range(0, Math.PI * 2);
    s.renderOrder = 4;
    this.addFx({ obj: s, vel: o.vel ? new THREE.Vector3(...o.vel) : null, drag: o.drag || 0, gravity: o.gravity || 0, size: o.size, aspect: o.aspect, max: o.max, opacity: o.opacity ?? 1, fadeIn: o.fadeIn || 0 });
  }

  addFx(p) {
    if (this.fx.length >= MAX_FX) this.dropFx(this.fx.shift());
    p.life = 0;
    this.scene.add(p.obj);
    this.fx.push(p);
  }

  dropFx(p) {
    this.scene.remove(p.obj);
    if (p.obj.isSprite || (p.mesh && p.obj.material)) p.obj.material.dispose();
  }

  updateFx(dt) {
    this.sparks.update(dt);
    this.fx = this.fx.filter((p) => {
      p.life += dt;
      if (p.hold?.falling) p.life = Math.min(p.life, p.max * 0.75); // a bike's parts lie there till its rider is up
      const k = p.life / p.max;
      if (k >= 1) { this.dropFx(p); return false; }
      const o = p.obj;
      if (p.vel) {
        p.vel.y -= (p.gravity || 0) * dt;
        if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
        o.position.addScaledVector(p.vel, dt);
        if (p.floor !== undefined && o.position.y < p.floor) {
          o.position.y = p.floor;
          p.vel.set(p.vel.x * 0.45, Math.abs(p.vel.y) * 0.25, p.vel.z * 0.45);
          p.spin *= 0.5;
        }
      }
      if (p.spin) { o.rotation.x += p.spin * dt; o.rotation.z += p.spin * 0.6 * dt; }
      if (p.size) {
        const sz = p.size[0] + (p.size[1] - p.size[0]) * (1 - (1 - k) * (1 - k));
        if (o.isSprite) o.scale.set(sz * (p.aspect || 1), sz, 1); else o.scale.setScalar(sz);
      }
      if (p.shrink && k > 0.8) o.scale.multiplyScalar(1 - (k - 0.8) * 0.5);
      if (o.isSprite || p.mesh) {
        const fin = p.fadeIn ? Math.min(1, k / p.fadeIn) : 1;
        o.material.opacity = (p.opacity ?? 1) * fin * (1 - k * k);
      }
      return true;
    });
  }
}
