// Everything the route is made of, streamed in 80 m chunks around the courier (World.update builds
// at most one piece per frame): the elevated deck with its barriers, broken edges and holes,
// tunnels and narrow chutes, pillars, the twin decks and crossing highways, the city blocks beside
// the freeway, flood water, vegetation (instanced, with lighter far versions), wrecks
// (vehicles.js) and their fires (fires.js), plus the litter (litter.js) and set pieces.
import * as THREE from 'three';
import { psxUniforms, FOAM_MAX } from './psx.js';
import { frameAt, waterAt, LANE_W, SHOULDER, BARRIER_H, BARRIER_W, GROUND_Y, WATER_Y, SEC, districtAt, gapSpan, edgeBite, deckShape, BLOCK_LEAD, KICK_HW, WRECK_SCALE, TUNNEL_H } from './track.js';
import { toonMaterial, enableCutout, toonUniforms } from './materials.js';
import { mulberry32 } from './rng.js';
import { Fires } from './fires.js';
import { Litter, jitter } from './litter.js';
import { vehicleMesh, vehicleBatch, pickVehicle, overgrowth, vehicleGeometry, wetSpots, verge } from './vehicles.js';
import { trafficBatch } from './carshells.js';
import { ruin, debris, overgrow } from './ruin.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roadsideMaterial, planRoadside, buildRoadside, crossingPieces, Boxes } from './roadside.js';
import { landmarkKind, buildLandmark, buildCrossed, XT_TRIGGER, XT_SHAKE, XT_FPS, XT_TIME, XT_PACE } from './landmarks.js';

import { layoutInterchange, onInterchange, interchangeMaterials, pieces as interchangePieces } from './interchange.js';
const XT_DUST = 20; // dust puffs along each crossed tower when it lands, and rolling down the road
const XT_CREAK = 0.45; // s between the steel snaps and bends while a crossed tower falls
const XT_HAZE = 0.6; // the dust's opacity, a share of what it was: thin enough to see the road through

const CHUNK = 80;
const ROW = 2;
const DECK_T = 1.9; // deck thickness (fascia height)
const BW = BARRIER_W;
// Where a barrier has fallen away to let you drop off the deck, the lip is broken concrete: it
// wanders from ROUGH_IN m short of the deck's edge to out over the barrier's old footing, and
// stumps of the barrier's base stand along it (ROUGH_STUB_* m tall, at this chance per row).
const ROUGH_IN = 0.35;
const ROUGH_ROW = 0.5;
const ROUGH_STUB = 0.28;
const ROUGH_STUB_H = [0.15, 0.6];
const ROUGH_CRUMBLE = [0.15, 0.6]; // m the broken lip slumps down over its outer 0.3–0.6 m
const hash1 = (n) => { const v = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
/** How far the broken lip reaches past the deck edge at s (negative: bitten back into the deck). */
function roughLip(s, side) {
  const k = side * 17.3;
  const c = s / 0.9, i = Math.floor(c), f = c - i, u = f * f * (3 - 2 * f);
  const big = hash1(i + k) + (hash1(i + 1 + k) - hash1(i + k)) * u; // slow wander
  const chip = hash1(Math.floor(s / 0.35) * 1.7 + k); // sharp little bites
  return -ROUGH_IN + (BW + ROUGH_IN) * Math.min(1, 0.6 * big + 0.55 * chip * chip);
}
/** How far the lip has slumped at s: [drop, width] of the crumbled band along its outer edge. */
function crumble(s, side) {
  const h = hash1(Math.floor(s / 0.5) * 2.3 + side * 5.1);
  return [ROUGH_CRUMBLE[0] + (ROUGH_CRUMBLE[1] - ROUGH_CRUMBLE[0]) * h, 0.3 + 0.3 * hash1(Math.floor(s / 0.5) * 4.1 - side)];
}
const EDGE = SHOULDER + BW; // deck beyond the outer lane edge
const NARROW_H = 2.5;
const WATER_W = 115; // flood water reaches this far either side of the route
const WATER_CELL = 4;
const SHORE_MIN = 14, SHORE_PER_M = 2.2, SHORE_MAX = 48; // m the flood's surface runs on past its end, sloping under the ground (more for deep water)
const SHORE_FOAM = 16;
const DRESS_FAR = 170; // m ahead that the weeds, moss mats and rubble on the abandoned roads are drawn
const DECAY = 0.42; // how much further gone the roads and trains the courier can't ride are than his own (0 = the same)
const TRAFFIC_FILL = 0.88, TRAFFIC_MAX = 170; // share of a crossing's lanes filled with stalled cars, and the most on one crossing // m of foam in from the shore // m between the flood water's vertices (the PSX waves move them)
const FOAM_PILLAR = 1.3, FOAM_WRECK = 2.2; // m: foam rings round what stands in the flood
const MOSS_BANDS = 5; // strands in hanging_moss.png
const PALM_H = 7.8; // REF palm height at scale 1
// Vegetation further up the road than this swaps to its light far version (ferns go altogether past FERN_FAR).
// The far versions hold up even at 20 m.
const LOD_NEAR = 35; // (70 at first; cut for speed, so only the chunk you're in has the full versions)
const FERN_FAR = 110; // m ahead ferns are drawn (their shadows only in the chunk you're in)
// ferns grow in clumps: crowns of FRONDS fronds, a few to a clump, spread along the edge they grow on
const FERN_CROWNS = 3; // different crowns
const FRONDS = 8;
const CLUMP = [2, 6]; // crowns to a clump
const FERN_SPAWN = 0.6; // share of DRESS's fern chances that grow (cut 40% when they became clumps: the owner's number)
const FERN_CLEAR = 0.8; // m kept back from any hole, crack or broken-off edge, so none hangs in the air
const CLUMP_L = 2.4, CLUMP_W = 0.35; // m a clump spreads along the road and across it
const CROWN = [0.8, 1.65]; // size of a crown on a deck, over the REF frond's 4 ft
const VEG_SHADOW = 120; // m ahead plants start casting shadows
const CAST_AHEAD = 80; // m further on, a chunk is there only to throw its shadows back onto the road (a tower's reaches a long way in low sun)
const VEG_FAR = 200; // m ahead past which a chunk's vegetation isn't drawn at all
const CROSS_ROW = 12; // m between a crossing deck's rows

// How heavily each district is dressed (chances per 4-6 m of road, per side).
const DRESS = {
  canyon: { palms: 0.14, groundPalms: 0.1, trees: 0.05, ferns: 0.35, moss: 0.3 },
  stack: { palms: 0.24, groundPalms: 0.18, trees: 0.08, ferns: 0.4, moss: 0.4 },
  flooded: { palms: 0.3, groundPalms: 0.26, trees: 0.1, ferns: 0.45, moss: 0.45 },
  jungle: { palms: 0.5, groundPalms: 0.42, trees: 0.2, ferns: 0.65, moss: 0.65 },
};

// Building rows per district, after REF 050_anim.blend: mid-rise blocks packed tight against the
// decks so the camera looks down onto their roofs (water towers, TV antennas), with a few taller
// blocks behind. h is total height above the ground; the deck runs 14 m up. The camera sits behind
// and left of the courier, so every left-hand (side -1) block is kept low: the near rows stay well
// under the deck and the back rows barely clear it.
// Packed tighter than at first, closer to the blocks round the ramp loops (the owner's ask): every row
// fills more of its run with narrower alleys, and a back row of taller blocks stands on the left too
const CITY_FILL = 0.35; // added to each row's chance of a block
const CITY_ALLEY = 0.45; // alleys this share of their old width
// the blocks packed around the on- and off-ramp loops (buildRampBlocks)
const RAMP_CITY_R = 190; // m from the loop's middle
const RAMP_CITY_STEP = 21; // m between blocks on the street grid
const RAMP_SLAB_W = 3.4; // m: the orange jump slab's width (2.3 at first, widened so it's easy to hit at an angle)
const RAMP_CLEAR = 450; // m from either end of the route where buildings also keep clear of the whole ramp loop
const RAMP_PAD = 1.5; // m more room buildings leave the ramp roads

// tower rows (tower: true) stand far back on the right, slender to broad, some stepped in near the top
const TOWER_SETBACK = 0.45; // chance a tower has a narrower upper section
const ROWS = {
  canyon: [
    { side: 1, gap: [1.2, 4], w: [14, 28], d: [14, 24], h: [12, 30], alley: [1, 4], p: 0.95, mats: [1, 0, 3, 2] },
    { side: 1, gap: [26, 40], w: [16, 30], d: [16, 26], h: [26, 52], alley: [2, 8], p: 0.8, mats: [1, 3, 2] },
    { side: -1, gap: [1.5, 5], w: [12, 24], d: [12, 20], h: [5, 10], alley: [1, 5], p: 0.9, mats: [0, 2, 3] },
    { side: -1, gap: [20, 32], w: [14, 28], d: [14, 24], h: [9, 19], alley: [2, 9], p: 0.8, mats: [1, 3, 0] },
    { side: 1, gap: [48, 90], w: [9, 34], d: [9, 30], h: [42, 96], alley: [8, 34], p: 0.75, mats: [0, 1, 2, 3], tower: true },
  ],
  stack: [
    { side: 1, gap: [4, 12], w: [14, 26], d: [12, 22], h: [10, 26], alley: [4, 14], p: 0.7, mats: [0, 2, 1] },
    { side: 1, gap: [30, 46], w: [16, 28], d: [14, 24], h: [24, 46], alley: [4, 12], p: 0.6, mats: [1, 3] },
    { side: -1, gap: [3, 8], w: [10, 20], d: [10, 18], h: [4, 9], alley: [4, 12], p: 0.6, mats: [0, 2, 3] },
    { side: -1, gap: [24, 38], w: [12, 24], d: [12, 22], h: [8, 18], alley: [4, 12], p: 0.6, mats: [0, 1, 2] },
    { side: 1, gap: [48, 90], w: [9, 34], d: [9, 30], h: [42, 96], alley: [8, 34], p: 0.65, mats: [0, 1, 2, 3], tower: true },
  ],
  flooded: [
    { side: 1, gap: [5, 14], w: [12, 24], d: [10, 20], h: [10, 26], alley: [6, 20], p: 0.6, mats: [0, 1, 2, 3] },
    { side: -1, gap: [5, 14], w: [10, 18], d: [8, 16], h: [4, 8], alley: [6, 18], p: 0.5, mats: [0, 2, 3] },
    { side: -1, gap: [26, 40], w: [12, 24], d: [12, 22], h: [7, 17], alley: [6, 18], p: 0.5, mats: [1, 3] },
    { side: 1, gap: [48, 90], w: [9, 34], d: [9, 30], h: [42, 96], alley: [8, 34], p: 0.55, mats: [0, 1, 2, 3], tower: true },
  ],
  jungle: [
    { side: 1, gap: [8, 24], w: [10, 20], d: [8, 16], h: [6, 18], alley: [10, 30], p: 0.4, mats: [0, 2, 3] },
    { side: -1, gap: [6, 20], w: [8, 16], d: [8, 14], h: [3, 7], alley: [10, 30], p: 0.35, mats: [0, 2] },
    { side: -1, gap: [26, 44], w: [12, 22], d: [12, 20], h: [6, 15], alley: [10, 26], p: 0.3, mats: [1, 3] },
    { side: 1, gap: [48, 90], w: [9, 34], d: [9, 30], h: [42, 96], alley: [8, 34], p: 0.3, mats: [0, 1, 2, 3], tower: true },
  ],
};
// (and the back row of taller blocks on the left, CITY_FILL above)
for (const rows of Object.values(ROWS)) rows.push({ side: -1, gap: [42, 66], w: [14, 28], d: [14, 26], h: [20, 42], alley: [2, 8], p: 0.75, mats: [0, 1, 2, 3] });

/** Builds and streams the freeway and the drowned city around the player in 80 m chunks. */
export class World {
  constructor(scene, assets, settings) {
    this.scene = scene;
    this.assets = assets;
    this.settings = settings;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.chunks = new Map();
    this.crossObjs = new Map();
    this.ixObjs = new Map(); // interchange -> { g, todo }: built a piece a frame (interchange.js)
    this.blockObjs = new Map(); // the dense city blocks around the on- and off-ramp loops
    this.mats = this.makeMaterials();
    // these are drawn from both sides wherever they're used: set it once here, before the shaders are
    // warmed, rather than when the first chunk builds (a change of side recompiles the shader mid-ride)
    const M = this.mats;
    for (const m of [M.road, M.road2, ...M.cross.roads, M.water, M.roofTop, ...M.blds]) if (m) m.side = THREE.DoubleSide;
    this.mossGeos = this.makeMossGeos();
    this.protos = this.makeProtos();
    this.Boxes = Boxes; // for interchange.js, which can't import roadside.js itself (a load-order loop through track.js)
    this.tmp = {};
    this.tmp2 = {};
    this.litter = new Litter(scene);
    this.makeGround();
    // tall palms and moss trees crowd the deck edge; let the courier show through them too
    for (const k of ['palm', 'moss_tree']) {
      this.assets.models[k].traverse((o) => { if (o.isMesh) [].concat(o.material).forEach(enableCutout); });
    }
  }

  makeMaterials() {
    const T = this.assets.tex;
    const rep = (t, x, y) => { t = t.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(x, y); t.needsUpdate = true; return t; };
    const road = toonMaterial({ map: rep(T.road, 1, 1) }, { road: true });
    const road2 = toonMaterial({ map: rep(T.road2, 1, 1) }, { road: true });
    const dbl = { side: THREE.DoubleSide };
    // buildings hold still under the PS1 look (see toonify's still)
    const facades = ['facade_a', 'facade_b', 'facade_c'].map((k) => enableCutout(toonMaterial({ map: rep(T[k], 1, 1) }, { still: true })));
    const plain = enableCutout(toonMaterial({ map: rep(T.facade_plain, 1, 1), color: 0xc9c0ad }, { still: true }));
    const crossRoad = (t) => enableCutout(toonMaterial({ map: rep(t, 1, 1), ...dbl }, { road: true, decay: DECAY }));
    const roadside = roadsideMaterial();
    return {
      road, road2,
      barrier: toonMaterial({ map: rep(T.barrier, 1, 1), ...dbl }),
      side: toonMaterial({ map: rep(T.concrete_side, 1, 1), ...dbl }),
      under: toonMaterial({ color: 0x55524c, ...dbl }),
      // crossing highways reuse the deck look but can be seen through around the courier
      ix: interchangeMaterials(DECAY), // the interchanges' girders, piers, lights and signs (interchange.js)
      roadside, // gantries, signs, billboards (roadside.js)
      old: roadsideMaterial(roadside, DECAY), // footbridges, rail bridges and trains, rubble: the same atlas, further gone
      cross: {
        roads: [crossRoad(T.road), crossRoad(T.road2)],
        barrier: enableCutout(toonMaterial({ map: rep(T.barrier, 1, 1), ...dbl }, { decay: DECAY })),
        side: enableCutout(toonMaterial({ map: rep(T.concrete_side, 1, 1), ...dbl }, { decay: DECAY })),
        under: enableCutout(toonMaterial({ color: 0x55524c, ...dbl }, { decay: DECAY })),
        pillar: enableCutout(toonMaterial({ map: rep(T.concrete_side, 1, 1), color: 0xcfc8b8 }, { decay: DECAY })),
      },
      tunnel: toonMaterial({ map: rep(T.concrete_side, 1, 1), color: 0xb9b2a4, side: THREE.DoubleSide }),
      roof: toonMaterial({ map: rep(T.ground, 1, 1), side: THREE.DoubleSide }),
      pillar: toonMaterial({ map: rep(T.concrete_side, 1, 1), color: 0xcfc8b8 }),
      portal: toonMaterial({ map: rep(T.concrete_side, 1, 1), color: 0xcfc8b8, side: THREE.DoubleSide }),
      lamp: new THREE.MeshBasicMaterial({ color: 0xffe7a8, fog: true }),
      blds: [...facades, plain],
      roofTop: enableCutout(toonMaterial({ map: rep(T.ground, 1, 1), color: 0x8a8274 }, { still: true })),
      antenna: toonMaterial({ color: 0x1b1b1d }),
      wood: toonMaterial({ map: rep(T.wood, 1, 1) }),
      tankRoof: toonMaterial({ map: T.tank_roof }),
      sign: toonMaterial({ map: T.exit_sign }),
      metal: toonMaterial({ color: 0x5d625f }),
      slab: toonMaterial({ map: rep(T.barrier, 1, 1), color: 0xd8d2c4 }),
      water: toonMaterial({ color: 0x2f5a72 }, { water: true, still: true }), // its waves roll smoothly instead of jumping between snapped pixels
      // REF moss is black strands whose density lives in alpha: blend it so the wisps show
      moss: enableCutout(toonMaterial({ name: 'hanging moss', map: T.hanging_moss, transparent: true, depthWrite: false, alphaTest: 0.03, side: THREE.DoubleSide, forceSinglePass: true }, { foliage: true })),
    };
  }

  /** Rooftop props from REF 050: the wooden water tower and a black TV antenna. Instanced per chunk. */
  makeProtos() {
    const M = this.mats;
    const tower = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 3.6, 14), M.wood);
    barrel.position.y = 3.8;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.5, 1.6, 14), M.tankRoof);
    cap.position.y = 6.4;
    tower.add(barrel, cap);
    const leg = new THREE.BoxGeometry(0.22, 2.1, 0.22);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(leg, M.metal);
      m.position.set(Math.cos(i * 1.57 + 0.78) * 1.6, 1.05, Math.sin(i * 1.57 + 0.78) * 1.6);
      tower.add(m);
    }
    const antenna = new THREE.Group();
    const bar = (w, h, d, x, y, z, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M.antenna);
      m.position.set(x, y, z);
      m.rotation.z = rz;
      antenna.add(m);
    };
    bar(0.08, 5.2, 0.08, 0, 2.6, 0);
    bar(0.05, 0.05, 2.6, 0, 4.4, 0);
    [2.6, 2.2, 1.8, 1.4].forEach((w, i) => bar(w, 0.05, 0.05, 0, 3.4 + i * 0.5, -0.9 + i * 0.6));
    bar(0.04, 3.4, 0.04, 0.9, 1.6, 0, 0.32);
    bar(0.04, 3.4, 0.04, -0.9, 1.6, 0, -0.32);
    return { tower, antenna };
  }

  /** One plane per moss strand, anchored at its top edge, UVs on that strand's band of the texture. */
  makeMossGeos() {
    const out = [];
    for (let b = 0; b < MOSS_BANDS; b++) {
      const g = new THREE.PlaneGeometry(1, 1);
      g.translate(0, -0.5, 0);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, (b + 0.08 + uv.getX(i) * 0.84) / MOSS_BANDS);
      out.push(g);
    }
    return out;
  }

  makeGround() {
    const t = this.assets.tex.ground.clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(24, 24);
    t.needsUpdate = true;
    this.groundTex = t;
    // still: the ground is one 960 m square of two triangles, which the PS1 snap and texture warp
    // shook and swam across (worst looking down at it from the on- and off-ramps)
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(960, 960), toonMaterial({ map: t, color: 0xc2bca8 }, { still: true }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = GROUND_Y;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
  }

  setLevel(L) {
    this.clear();
    this.L = L;
    L.blockAt = (x, z) => this.blockAt(x, z); // (player.js falls ask it)
    L.hides = (p, dir, dist) => this.hides(p, dir, dist); // (and camera.js)
    this.roadMat = L.level % 2 ? this.mats.road : this.mats.road2;
    this.crossRoad = this.mats.cross.roads[L.level % 2];
    this.hazardObjs = [];
    this.fires = new Fires();
    this.litter.setLevel(L);
    // footprint polyline of each twin deck, for keeping buildings, palms and pillars off it
    const v = new THREE.Vector3();
    for (const par of L.parallels) {
      par.pts = [];
      for (let s = par.s0; s <= par.s1; s += 3) {
        this.parCenter(par, s, v);
        par.pts.push({ x: v.x, z: v.z, s, r: par.lanes * LANE_W / 2 + EDGE });
      }
      if (par.exit === 'block') {
        // keep the city clear of the building that fell across it
        const F = frameAt(L, par.s1 - 6, this.tmp);
        this.parCenter(par, par.s1 - 6, v).addScaledVector(F.right, par.side * 8);
        par.pts.push({ x: v.x, z: v.z, s: par.s1 - 6, r: 12 });
      }
    }
    // the interchanges' decks, laid out now so the city and plants keep off them as chunks build
    for (const ic of L.interchanges || []) {
      layoutInterchange(L, ic);
      const F = frameAt(L, ic.s, {});
      ic.cx = F.pos.x; ic.cz = F.pos.z;
    }
    this.roadside = planRoadside(this); // gantries, signs and billboards along the route (roadside.js)
  }

  clear() {
    for (const c of this.chunks.values()) this.disposeGroup(c.group);
    for (const g of this.crossObjs.values()) this.disposeGroup(g);
    for (const o of this.ixObjs.values()) this.disposeGroup(o.g);
    this.ixObjs.clear();
    for (const g of this.blockObjs.values()) this.disposeGroup(g);
    this.blockObjs.clear();
    this.chunks.clear();
    this.crossObjs.clear();
  }

  disposeGroup(group) {
    this.root.remove(group);
    group.traverse((o) => {
      if (o.isMesh && o.userData.ownGeo) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
  }

  /** Stream chunks and crossings around s. Builds at most one piece per call to avoid frame spikes. */
  /** Mark a foam ring on the flood water round something standing in it (psx.js water). */
  addFoam(group, x, z, r) {
    (group.userData.foam || (group.userData.foam = [])).push(x, z, r);
  }

  /** Hand the water the foam rings nearest the bike (it draws FOAM_MAX at once). */
  updateFoam(p) {
    const all = [];
    const take = (g) => {
      const f = g && g.userData.foam;
      if (f) for (let i = 0; i < f.length; i += 3) all.push([(f[i] - p.x) ** 2 + (f[i + 1] - p.z) ** 2, f[i], f[i + 1], f[i + 2]]);
    };
    for (const c of this.chunks.values()) take(c.group);
    for (const g of this.crossObjs.values()) take(g);
    for (const o of this.ixObjs.values()) take(o.g);
    all.sort((a, b) => a[0] - b[0]);
    const U = psxUniforms.uFoam.value;
    for (let i = 0; i < FOAM_MAX; i++) {
      const f = all[i];
      if (f) U[i].set(f[1], f[2], f[3]); else U[i].set(0, 0, -1);
    }
  }

  update(s, playerPos) {
    const L = this.L;
    if (!L) return;
    this.lastS = s;
    toonUniforms.uTime.value = performance.now() / 1000;
    if (playerPos && (this.foamTick = (this.foamTick || 0) + 1) % 10 === 0) this.updateFoam(playerPos);
    let first = Math.max(0, Math.floor((s - 70) / CHUNK));
    // the closing shot looks back over the whole off-ramp: keep it standing behind the courier
    if (s > L.rampDownS - 60) first = Math.min(first, Math.floor((L.rampDownS - 200) / CHUNK));
    const last = Math.min(Math.floor((L.n - 2) / CHUNK), Math.floor((s + 300 + CAST_AHEAD) / CHUNK));
    for (const [k, c] of this.chunks) if (k < first || k > last) { this.disposeGroup(c.group); this.chunks.delete(k); }
    let built = false;
    for (let k = first; k <= last; k++) {
      if (!this.chunks.has(k)) { this.chunks.set(k, this.buildChunk(k)); built = true; break; }
    }
    // near vegetation all of it, far vegetation without shadows or gone
    // (and beyond VEG_FAR none at all: the haze has it by then)
    for (const c of this.chunks.values()) {
      // (three draws layer 1 into the shadow maps only: the sun's shadow camera sees it, the view's doesn't)
      const cast = c.s0 > s + 300;
      if (cast !== !!c.castOnly) { c.castOnly = cast; c.group.traverse((o) => o.layers.set(cast ? 1 : 0)); }
      const shade = c.s0 < s + VEG_SHADOW && c.s1 > s - 80;
      if (shade !== c.shade) { c.shade = shade; for (const m of c.far) if (m.userData.far === 'light') m.castShadow = shade; }
      const fern = c.s0 < s + FERN_FAR && c.s1 > s - 80;
      if (fern !== c.fern) { c.fern = fern; for (const m of c.far) if (m.userData.far === 'hide') m.visible = fern; }
      const lvl = c.s0 < s + LOD_NEAR && c.s1 > s - 80 ? 0 : c.s0 < s + VEG_FAR ? 1 : 2;
      if (lvl === c.lvl) continue;
      c.lvl = lvl;
      for (const m of c.far) {
        // palms and moss trees out to the haze, their shadows to VEG_SHADOW; ferns' only in the chunk you're riding through
        if (m.userData.far === 'light') m.visible = lvl < 2;
        else m.castShadow = lvl === 0;
      }
    }
    for (const c of L.crossings) {
      const live = c.keep ? c.s < s + 330 : c.s > s - 130 && c.s < s + 330;
      if (live && !this.crossObjs.has(c) && !built) { this.crossObjs.set(c, this.buildCrossing(c)); built = true; }
      else if (!live && this.crossObjs.has(c)) { this.disposeGroup(this.crossObjs.get(c)); this.crossObjs.delete(c); }
    }
    // what grows and lies about on the abandoned roads is only drawn close up: further off the haze has it
    const dress = (g, on) => { for (const m of g.children) if (m.userData.near) m.visible = on; };
    for (const [c, g] of this.crossObjs) dress(g, c.s - s < DRESS_FAR);
    for (const [ic, o] of this.ixObjs) dress(o.g, ic.s - ic.reach - s < DRESS_FAR - 40);
    // interchanges: a piece a frame from well ahead, gone once well behind
    for (const ic of L.interchanges || []) {
      const live = ic.s - s < ic.reach + 300 && s - ic.s < ic.reach + 45;
      let o = this.ixObjs.get(ic);
      if (live && !built && (!o || o.todo.length)) {
        if (!o) {
          o = { g: new THREE.Group(), todo: null };
          this.root.add(o.g);
          this.ixObjs.set(ic, o);
          o.todo = interchangePieces(this, ic, o.g);
        }
        o.todo.shift()();
        built = true;
      } else if (!live && o) { this.disposeGroup(o.g); this.ixObjs.delete(ic); }
    }
    for (const zone of ['entry', 'exit']) {
      const live = zone === 'entry' ? s < L.rampUpS + 200 : s > L.rampDownS - 420;
      if (live && !this.blockObjs.has(zone) && !built) { this.blockObjs.set(zone, this.buildRampBlocks(zone)); built = true; }
      else if (!live && this.blockObjs.has(zone)) { this.disposeGroup(this.blockObjs.get(zone)); this.blockObjs.delete(zone); }
    }
    // ground follows the player on a texture-aligned grid so it doesn't swim
    const g = 960 / 24;
    this.ground.position.x = Math.round(playerPos.x / g) * g;
    this.ground.position.z = Math.round(playerPos.z / g) * g;
  }

  prewarm(s) {
    for (let i = 0; i < 10; i++) this.update(s, this.frame(s).pos);
  }

  frame(s, out = this.tmp) { return frameAt(this.L, s, out); }

  barrierHeight(s) {
    const L = this.L;
    let h = BARRIER_H;
    for (const sc of L.sections) {
      if (sc.type !== SEC.NARROW && sc.type !== SEC.TUNNEL) continue;
      const target = sc.type === SEC.NARROW ? NARROW_H : BARRIER_H;
      const k = Math.min(smooth01((s - (sc.s0 - 8)) / 8), smooth01(((sc.s1 + 8) - s) / 8));
      if (k > 0) h = Math.max(h, BARRIER_H + (target - BARRIER_H) * k);
    }
    return h;
  }

  inTunnel(s) { return this.L.sections.some((sc) => sc.type === SEC.TUNNEL && s > sc.s0 - 4 && s < sc.s1 + 4); }

  buildChunk(k) {
    const L = this.L;
    const s0 = k * CHUNK;
    const s1 = Math.min(L.n - 1, s0 + CHUNK);
    const group = new THREE.Group();
    group.name = 'chunk' + k;
    const rng = mulberry32((L.seed * 7919 + k * 104729) >>> 0);

    group.add(this.buildRoad(s0, s1));
    this.buildParallels(group, s0, s1, rng);
    this.buildTunnels(group, s0, s1);
    this.buildPillars(group, s0, s1);
    this.buildHazards(group, s0, s1);
    const foot = [];
    buildRoadside(this, group, s0, s1, foot);
    this.buildCrossed(group, s0, s1, foot);
    this.buildCity(group, s0, s1, rng, foot);
    this.buildWater(group, s0, s1);
    this.buildScenery(group, s0, s1, rng, foot);
    this.buildSetPieces(group, s0, s1);
    this.root.add(group);
    const far = [];
    group.traverse((o) => { if (o.userData.far) far.push(o); });
    return { group, s0, s1, far, near: null };
  }

  // ---------------- road deck, barriers, fascia ----------------
  buildRoad(s0, s1) {
    const L = this.L;
    const F = this.tmp;
    const near = (list) => list.filter((g) => g.s1 > s0 - 8 && g.s0 < s1 + 8);
    const gaps = near(L.gaps), edges = near(L.edges);
    const alts = L.parallels.filter((p) => p.alt && p.exit === 'merge' && p.s1 > s0 - 2 && p.s1 - p.merge < s1 + 2);
    // where the barrier beside a lower side deck has fallen away, to drop down onto it
    const drops = [];
    for (const p of L.parallels) for (const l of p.links || []) if (l.dir === 'on' && l.kind === 'gap' && l.s + l.len > s0 && l.s < s1) drops.push({ l, side: p.side });
    const sh = {};
    // finer rows where the deck is broken, so the jagged outline reads
    const fine = (s) => gaps.some((g) => s > g.s0 - 1.5 && s < g.s1 + 1.5) || edges.some((e) => s > e.s0 - 1.5 && s < e.s1 + 1.5)
      || drops.some(({ l }) => s > l.s - 1 && s < l.s + l.len + 1);
    const S = [];
    for (let s = s0; s < s1; s += fine(s) ? ROUGH_ROW : ROW) S.push(s);
    for (const g of [...gaps, ...edges]) for (const k of [g.s0, g.s1]) if (k > s0 && k < s1) S.push(k);
    for (const { l } of drops) for (const k of [l.s, l.s + l.len]) if (k > s0 && k < s1) S.push(k);
    S.push(s1);
    S.sort((a, b) => a - b);
    const rows = S.filter((s, i) => i === 0 || s - S[i - 1] > 0.05).map((s) => {
      frameAt(L, s, F);
      const row = { pos: F.pos.clone(), right: F.right.clone(), half: F.half, lanes: F.lanes, s, H: this.barrierHeight(s) };
      const g = gaps.find((q) => s >= q.s0 - 6 && s <= q.s1 + 6);
      if (g) {
        row.split = gapSpan(g, s) || [g.xc, g.xc];
        row.holeRow = s >= g.s0 && s <= g.s1;
      }
      for (const { l, side } of drops) if (s >= l.s && s <= l.s + l.len) { row[side > 0 ? 'barR' : 'barL'] = false; row[side > 0 ? 'roughR' : 'roughL'] = true; }
      for (const par of alts) {
        if (s < par.s1 - par.merge || s > par.s1 + 0.5) continue;
        if (deckShape(L, par, s, sh).open || s > par.s1 - 0.5) row[par.side > 0 ? 'barR' : 'barL'] = false;
      }
      for (const e of edges) {
        const bite = edgeBite(e, s);
        const broken = s >= e.s0 - 0.6 && s <= e.s1 + 0.6;
        if (e.side < 0) { row.biteL = (row.biteL || 0) + bite; if (broken) row.barL = false; }
        else { row.biteR = (row.biteR || 0) + bite; if (broken) row.barR = false; }
      }
      return row;
    });
    return this.deckMeshes(rows, { road: this.roadMat, barrier: this.mats.barrier, side: this.mats.side, under: this.mats.under });
  }

  /**
   * Deck top (lane-mapped road texture), barriers, outer fascia and underside along a list of rows.
   * Rows may carry a hole (`split` = [x0, x1], `holeRow`) and broken edges (`biteL/R`, `barL/R` false).
   */
  deckMeshes(rows, M) {
    const top = new Buf(), bar = new Buf(), fas = new Buf(), und = new Buf();
    const V = (R, x, dy) => [R.pos.x + R.right.x * x, R.pos.y + dy + (R.roll || 0) * x, R.pos.z + R.right.z * x];
    const UP = [0, 1, 0], DOWN = [0, -1, 0];
    const lay = rows.map((R) => {
      const w = R.half + SHOULDER;
      // a rough lip: the deck top stops short and a slumped band of broken concrete runs out to the edge
      const cL = R.roughL && R.barL === false ? crumble(R.s, -1) : null, cR = R.roughR && R.barR === false ? crumble(R.s, 1) : null;
      const xl = -w + (R.biteL || 0) - (R.roughL ? roughLip(R.s, -1) : 0) + (cL ? cL[1] : 0);
      const xr = w - (R.biteR || 0) + (R.roughR ? roughLip(R.s, 1) : 0) - (cR ? cR[1] : 0);
      const sp = R.split || [(xl + xr) / 2, (xl + xr) / 2];
      return { xl, xr, h0: sp[0], h1: sp[1], barL: R.barL !== false, barR: R.barR !== false, hole: !!R.holeRow, cL, cR };
    });
    for (let r = 1; r < rows.length; r++) {
      const A = rows[r - 1], B = rows[r], a = lay[r - 1], b = lay[r];
      const ra = (x) => [x + A.half, A.lanes, A.s], rb = (x) => [x + B.half, B.lanes, B.s];
      const strip = (buf, y, xa0, xa1, xb0, xb1, n, road) => buf.quad(V(A, xa0, y), V(A, xa1, y), V(B, xb0, y), V(B, xb1, y), n, null,
        road ? [ra(xa0), ra(xa1), rb(xb0), rb(xb1)] : null);
      const midOpen = a.hole && b.hole;
      const midW = Math.max(a.h1 - a.h0, b.h1 - b.h0);
      // deck top, split around a hole
      strip(top, 0, a.xl, a.h0, b.xl, b.h0, UP, true);
      strip(top, 0, a.h1, a.xr, b.h1, b.xr, UP, true);
      if (!midOpen && midW > 1e-3) strip(top, 0, a.h0, a.h1, b.h0, b.h1, UP, true);
      // underside
      const ul = (l) => l.xl - (l.barL ? BW : l.cL ? l.cL[1] : 0), ur = (l) => l.xr + (l.barR ? BW : l.cR ? l.cR[1] : 0);
      strip(und, -DECK_T, ul(a), a.h0, ul(b), b.h0, DOWN);
      strip(und, -DECK_T, a.h1, ur(a), b.h1, ur(b), DOWN);
      if (!midOpen && midW > 1e-3) strip(und, -DECK_T, a.h0, a.h1, b.h0, b.h1, DOWN);
      const va = A.s / 6, vb = B.s / 6;
      const WALL_UV = [[0, va], [1, va], [0, vb], [1, vb]];
      // broken slab thickness around the hole
      if (midOpen) {
        fas.quad(V(A, a.h0, 0), V(A, a.h0, -DECK_T), V(B, b.h0, 0), V(B, b.h0, -DECK_T), [A.right.x, 0, A.right.z], null, null, WALL_UV);
        fas.quad(V(A, a.h1, 0), V(A, a.h1, -DECK_T), V(B, b.h1, 0), V(B, b.h1, -DECK_T), [-A.right.x, 0, -A.right.z], null, null, WALL_UV);
      }
      for (const side of [-1, 1]) {
        const has = (l) => (side < 0 ? l.barL : l.barR);
        const xi = (l) => (side < 0 ? l.xl : l.xr);
        const xo = (l) => xi(l) + side * BW;
        const nIn = [-side * A.right.x, 0, -side * A.right.z];
        const nOut = [side * A.right.x, 0, side * A.right.z];
        if (has(a) && has(b)) {
          bar.quad(V(A, xi(a), 0), V(A, xi(a), A.H), V(B, xi(b), 0), V(B, xi(b), B.H), nIn, null, null, [[0, va], [0.55, va], [0, vb], [0.55, vb]]);
          bar.quad(V(A, xi(a), A.H), V(A, xo(a), A.H), V(B, xi(b), B.H), V(B, xo(b), B.H), UP, null, null, [[0.55, va], [0.75, va], [0.55, vb], [0.75, vb]]);
        } else if (has(a) !== has(b)) {
          // snapped-off end of the barrier
          const R = has(a) ? A : B, l = has(a) ? a : b;
          const f = has(a) ? 1 : -1;
          const n = [R.right.z * f, 0, -R.right.x * f];
          bar.quad(V(R, xi(l), 0), V(R, xo(l), 0), V(R, xi(l), R.H), V(R, xo(l), R.H), n, null, null, [[0, 0], [0.2, 0], [0, 0.3], [0.2, 0.3]]);
        }
        // stumps of the fallen barrier's base, standing along a broken lip where it reaches out far enough
        const rough = (R) => (side < 0 ? R.roughL : R.roughR);
        if (rough(A) && rough(B) && !has(a) && !has(b) && hash1(A.s * 3.1 + side) < ROUGH_STUB) {
          // on the deck top just inside the broken lip
          const w0 = xi(a) - side * BW, w1 = xi(b) - side * BW, ext = BW;
          {
            const h = ROUGH_STUB_H[0] + (ROUGH_STUB_H[1] - ROUGH_STUB_H[0]) * hash1(A.s * 7.7 - side);
            const ha = h * (0.6 + 0.4 * hash1(A.s * 5.3)), hb = h * (0.6 + 0.4 * hash1(B.s * 5.3 + 1));
            const ia = w0, ib = w1, oa = w0 + side * ext, ob = w1 + side * ext;
            const UVS = [[0, va], [0.3, va], [0, vb], [0.3, vb]];
            bar.quad(V(A, ia, 0), V(A, ia, ha), V(B, ib, 0), V(B, ib, hb), nIn, null, null, UVS);
            bar.quad(V(A, ia, ha), V(A, oa, ha * 0.8), V(B, ib, hb), V(B, ob, hb * 0.8), UP, null, null, UVS);
            bar.quad(V(A, oa, ha * 0.8), V(A, oa, 0), V(B, ob, hb * 0.8), V(B, ob, 0), nOut, null, null, UVS);
            const fw = [A.right.z, 0, -A.right.x];
            bar.quad(V(A, ia, 0), V(A, oa, 0), V(A, ia, ha), V(A, oa, ha * 0.8), fw.map((v) => -v), null, null, UVS);
            bar.quad(V(B, ib, 0), V(B, ob, 0), V(B, ib, hb), V(B, ob, hb * 0.8), fw, null, null, UVS);
          }
        }
        // a rough lip slumps: a broken band falls away from the deck top to the fascia
        const cr = (l) => (side < 0 ? l.cL : l.cR);
        const ca = cr(a), cb = cr(b);
        if (ca && cb) {
          bar.quad(V(A, xi(a), 0), V(A, xi(a) + side * ca[1], -ca[0]), V(B, xi(b), 0), V(B, xi(b) + side * cb[1], -cb[0]),
            [side * A.right.x * 0.6, 0.8, side * A.right.z * 0.6], null, null, [[0, va], [0.2, va], [0, vb], [0.2, vb]]);
        }
        // outer fascia from the barrier top (or the broken lip) down to the soffit
        const fx = (l) => (has(l) ? xo(l) : cr(l) ? xi(l) + side * cr(l)[1] : xi(l));
        const fy = (R, l) => (has(l) ? R.H : cr(l) ? -cr(l)[0] : 0);
        fas.quad(V(A, fx(a), fy(A, a)), V(A, fx(a), -DECK_T), V(B, fx(b), fy(B, b)), V(B, fx(b), -DECK_T), nOut, null, null, WALL_UV);
      }
    }
    // a broken end (ruin.js): the slab's raw thickness across it, and round the ends of a hole
    rows.forEach((R, i) => {
      const l = lay[i], next = rows[i + 1], face = (x0, x1, k) => fas.quad(V(R, x0, 0), V(R, x1, 0), V(R, x0, -DECK_T), V(R, x1, -DECK_T), [R.right.z * k, 0, -R.right.x * k], null, null, [[0, 0], [0.4, 0], [0, 0.3], [0.4, 0.3]]);
      if (R.cap) face(l.xl - (l.barL ? BW : 0), l.xr + (l.barR ? BW : 0), R.cap);
      if (next && !R.holeRow && next.holeRow) face(l.h0, l.h1, 1);
      if (next && R.holeRow && !next.holeRow) face(lay[i + 1].h0, lay[i + 1].h1, -1);
    });
    const g = new THREE.Group();
    M.road.side = THREE.DoubleSide;
    g.add(top.mesh(M.road, false), bar.mesh(M.barrier, true), fas.mesh(M.side, true), und.mesh(M.under, true));
    return g;
  }

  // ---------------- twin decks beside the route (REF 050 interchange) ----------------
  /** Centre of a twin deck at route position s: alongside in the middle, peeling away and down to the ground at both ends. */
  parCenter(par, s, out, shape = this.parShape || (this.parShape = {})) {
    const F = frameAt(this.L, s, this.tmp2);
    deckShape(this.L, par, s, shape);
    out.copy(F.pos).addScaledVector(F.right, shape.off);
    out.y = F.pos.y + shape.dy;
    return out;
  }

  buildParallels(group, s0, s1, rng) {
    const A = this.assets.models;
    const up = new THREE.Vector3(0, 1, 0);
    for (const par of this.L.parallels) {
      const a = Math.max(s0, par.s0), b = Math.min(s1, par.s1);
      if (b <= a) continue;
      const ph = par.lanes * LANE_W / 2;
      const S = [];
      // finer rows where a side deck's edge has broken away, so the jagged outline reads
      const brokeFrom = par.alt && par.exit !== 'merge' ? par.s1 - par.merge * 0.7 : Infinity;
      // where a higher deck's inner barrier has fallen away, to drop down to the freeway
      const offGaps = (par.links || []).filter((l) => l.dir === 'off' && l.kind === 'gap');
      const inGap = (s) => offGaps.some((l) => s >= l.s && s <= l.s + l.len);
      for (let s = a; s < b; s += s > brokeFrom ? 0.7 : inGap(s) || inGap(s + ROW) ? ROUGH_ROW : ROW) S.push(s);
      S.push(b);
      for (const l of offGaps) for (const k of [l.s, l.s + l.len]) if (k > a && k < b) S.push(k);
      S.sort((p, q) => p - q);
      const t0 = new THREE.Vector3(), t1 = new THREE.Vector3();
      const frame = (s) => {
        const pos = this.parCenter(par, s, new THREE.Vector3());
        this.parCenter(par, Math.min(par.s1, s + 0.5), t1).sub(this.parCenter(par, Math.max(par.s0, s - 0.5), t0));
        t1.y = 0;
        t1.normalize();
        return { pos, right: new THREE.Vector3(-t1.z, 0, t1.x), fwd: t1.clone() };
      };
      const sh = {};
      const rows = S.map((s) => {
        const f = frame(s);
        deckShape(this.L, par, s, sh);
        const row = { pos: f.pos, right: f.right, half: sh.half, lanes: par.lanes, s: s + 1000, H: BARRIER_H };
        // where a side deck meets the freeway, or its edge has broken away, its inner barrier is gone
        const inner = par.side > 0 ? 'L' : 'R', outer = par.side > 0 ? 'R' : 'L';
        if (sh.open) row['bar' + inner] = false;
        else if (inGap(s) && !sh.bite && !sh.tip) { row['bar' + inner] = false; row['rough' + inner] = true; }
        else if (inGap(s)) row['bar' + inner] = false;
        if (sh.bite || sh.tip) {
          // the broken inner edge, and at the very end both edges crumbling in to a point
          const w = sh.half + SHOULDER;
          const bi = Math.min(sh.bite + sh.tip * w, 2 * w - 0.04);
          row['bite' + inner] = bi;
          row['bite' + outer] = Math.min(sh.tip * w * 1.02, 2 * w - 0.04 - bi);
          if (sh.tip > 0.02) row['bar' + outer] = false;
        }
        return row;
      });
      // side decks are ridden on, so unlike the overpasses they never open see-through around the courier
      const X = this.mats;
      group.add(this.deckMeshes(rows, { road: this.roadMat, barrier: X.barrier, side: X.side, under: X.under }));
      if (par.exit === 'block' && par.s1 - 6 >= a && par.s1 - 6 < b) group.add(this.collapse(par));
      for (const l of par.links || []) if (l.dir === 'off' && l.kind === 'ramp' && l.s >= a && l.s < b) group.add(this.deckRamp(par, l));

      // pillars to the ground, staggered from the route's bents
      const pil = [];
      for (let s = Math.ceil((a - 12) / 36) * 36 + 12; s < b; s += 36) {
        const f = frame(s);
        const top = f.pos.y - DECK_T;
        if (top - GROUND_Y < 2 || this.inCrossing(f.pos.x, f.pos.z, 2, s)) continue;
        const yaw = Math.atan2(f.fwd.x, f.fwd.z);
        for (const x of [-ph * 0.55, ph * 0.55]) pil.push({ x: f.pos.x + f.right.x * x, z: f.pos.z + f.right.z * x, h: top - GROUND_Y, yaw, top });
        pil.push({ x: f.pos.x, z: f.pos.z, h: 1.1, yaw, top, beam: ph * 2 + 1 });
      }
      if (pil.length) group.add(this.pillarMesh(pil, X.pillar));

      // abandoned traffic on the flat middle stretch, often nose to tail like REF 050. A shortcut
      // stays clear: an empty deck is the reward for taking the jump.
      if (par.alt) continue;
      const cars = [], grown = [];
      const r = mulberry32((par.seed + Math.floor(a) * 31) >>> 0);
      for (let s = Math.max(a, par.s0 + par.peel); s < Math.min(b, par.s1 - par.peel); s += r.range(6, 11) * WRECK_SCALE) {
        if (!r.chance(0.42)) continue;
        const f = frame(s);
        const model = r.weighted({ car_sedan: 6, car_suv: 4, truck: 0.8 });
        const lane = r.int(0, par.lanes - 1);
        const x = -ph + (lane + 0.5) * LANE_W + r.range(-0.4, 0.4);
        const p = f.pos.clone().addScaledVector(f.right, x);
        const yaw = Math.atan2(f.fwd.x, f.fwd.z) + (r.chance(0.2) ? Math.PI : 0) + r.range(-0.3, 0.3);
        const v = pickVehicle(model, r);
        // tipped to the hill's grade (nose up or down as it faces)
        const grade = -Math.atan(frameAt(this.L, s, this._gradeF || (this._gradeF = {})).slope) * Math.cos(yaw - Math.atan2(f.fwd.x, f.fwd.z));
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(grade, yaw, 0, 'YXZ'));
        cars.push([v.type, v.paint, new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1))]);
        grown.push(this.grownAt(v, p, yaw));
      }
      if (cars.length) group.add(vehicleBatch(cars), overgrowth(grown, r));
    }
  }

  /**
   * A kicker on a lower side deck, in its lane nearest the freeway and turned toward it: the same
   * wreck-and-slab as the freeway's ramps, for riding back up onto the route. Sets l.back, l.slabTop
   * and l.rise for the jump, as buildHazards does for a hazard.
   */
  deckRamp(par, l) {
    const r = mulberry32((par.seed + l.s * 31) >>> 0);
    const v = pickVehicle('car_sedan', r, true);
    const geo = vehicleGeometry(v.type, v.paint);
    const sh = deckShape(this.L, par, l.s, {});
    const F = frameAt(this.L, l.s, this.tmp2);
    // flush against the inner barrier and square to the deck, so there's no slipping past it
    l.x = sh.off - par.side * (sh.half + SHOULDER - KICK_HW);
    const obj = new THREE.Group();
    obj.position.copy(F.pos).addScaledVector(F.right, l.x);
    obj.position.y += sh.dy;
    obj.rotation.set(-Math.atan(F.slope), F.heading, 0, 'YXZ'); // tipped to the hill's grade
    const car = new THREE.Group();
    const fit = rampFit(geo);
    car.add(this.rubbleRamp(fit, (l.s * 131) | 0));
    obj.add(car);
    l.rise = fit.rise + 0.28;
    l.back = fit.top - fit.run;
    l.slabTop = fit.top;
    const og = overgrowth([this.grownAt(v, obj.position.clone(), F.heading + car.rotation.y)], r);
    const g = new THREE.Group();
    g.add(obj);
    if (og) g.add(og);
    return g;
  }

  /**
   * A jump: a hunk of the road broken off and leaned up on a heap of its own rubble, sized to the
   * wreck fit it replaced (rampFit: the slab's top surface is where it was, so the jump is the same).
   */
  rubbleRamp(fit, seed) {
    const r = mulberry32(seed >>> 0);
    const g = new THREE.Group();
    const T = 0.5; // m, the road's thickness
    const ang = Math.atan2(fit.rise, fit.run);
    const Ls = Math.hypot(fit.run, fit.rise) + 0.6, W = RAMP_SLAB_W + 0.5;
    // the slab's frame: its top face where the old slab's was (the jump is unchanged)
    const SM = new THREE.Matrix4().compose(
      new THREE.Vector3(0, fit.rise / 2 + 0.29 - (T / 2) / Math.cos(ang), fit.top - fit.run / 2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-ang, 0, 0)), new THREE.Vector3(1, 1, 1));
    const conc = [], bars = [];
    const tmp = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    // the road broken into hunks along its length (some split across too), each knocked a little askew
    const n = r.int(4, 6), gap = 0.42, cut = [-Ls / 2]; // wide cracks between the hunks
    for (let i = 1; i < n; i++) cut.push(-Ls / 2 + (i / n) * Ls + r.range(-0.25, 0.25));
    // a hunk's outline, x across and z along: broken edges zigzag, the old road edges only chip
    // broken edges step in and out in square notches, like the holes' broken lips; the old road edges only chip
    const zig = (pts, ax, az, bx, bz, step, amp, nx, nz) => {
      const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
      let t = 0, o = 0;
      pts.push(new THREE.Vector2(ax, az));
      while (t < len - 0.15) {
        t = Math.min(len, t + r.range(step * 0.5, step * 1.6));
        pts.push(new THREE.Vector2(ax + ux * t + nx * o, az + uz * t + nz * o));
        if (t >= len) break;
        o = r.range(-amp, amp);
        pts.push(new THREE.Vector2(ax + ux * t + nx * o, az + uz * t + nz * o));
      }
    };
    const crumbs = [];
    const hunk = (a, b, z0, z1, crackLo, crackHi, crackL, crackR) => {
      const pts = [];
      zig(pts, a, z0, b, z0, 0.35, crackLo ? 0.32 : 0.06, 0, 1);
      zig(pts, b, z0, b, z1, 0.45, crackR ? 0.28 : 0.08, 1, 0);
      zig(pts, b, z1, a, z1, 0.35, crackHi ? 0.32 : 0.06, 0, 1);
      zig(pts, a, z1, a, z0, 0.45, crackL ? 0.28 : 0.08, 1, 0);
      // blocky crumbs knocked loose along the broken edges, sunk a little below the top
      for (const [cz, on] of [[z0, crackLo], [z1, crackHi]]) if (on) for (let j = 0; j < r.int(2, 4); j++) {
        const sz = r.range(0.18, 0.4), c = new THREE.BoxGeometry(sz * r.range(1, 1.8), sz, sz).toNonIndexed();
        c.rotateY(r.range(-0.4, 0.4)).rotateX(r.range(-0.3, 0.3)).translate(r.range(a + 0.2, b - 0.2), -sz * 0.3 + r.range(-0.15, 0.05), cz + (cz === z0 ? -1 : 1) * r.range(0.05, 0.2));
        crumbs.push(c);
      }
      const th = T * r.range(0.85, 1.15);
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: th, bevelEnabled: false });
      geo.rotateX(Math.PI / 2).translate(0, th / 2, 0); // the outline lies flat, the hunk centred on y = 0
      return jitter(geo, 0.03, r.int(1, 999), 0.05);
    };
    cut.push(Ls / 2);
    for (let i = 0; i < n; i++) {
      const z0 = cut[i] + (i ? gap / 2 : 0), z1 = cut[i + 1] - (i < n - 1 ? gap / 2 : 0);
      const xs = r() < 0.3 ? [-W / 2, W / 2] : r() < 0.6 ? [-W / 2, r.range(-0.4, 0.4), W / 2] : [-W / 2, r.range(-0.9, -0.5), r.range(0.4, 0.8), W / 2];
      for (let k = 0; k < xs.length - 1; k++) {
        const a = xs[k] + (k ? gap / 2 : 0), b = xs[k + 1] - (k < xs.length - 2 ? gap / 2 : 0);
        crumbs.length = 0;
        const box = hunk(a, b, z0, z1, i > 0, i < n - 1, k > 0, k < xs.length - 2);
        box.computeVertexNormals();
        e.set(r.range(-0.06, 0.06), r.range(-0.06, 0.06), r.range(-0.07, 0.07));
        box.translate(-(a + b) / 2, 0, -(z0 + z1) / 2); // knocked askew about its own middle
        const HM = tmp.compose(v.set((a + b) / 2, r.range(-0.1, 0.02), (z0 + z1) / 2), q.setFromEuler(e), one).clone();
        box.applyMatrix4(HM).applyMatrix4(SM);
        conc.push(box);
        for (const c of crumbs) { c.computeVertexNormals(); c.translate(-(a + b) / 2, 0, -(z0 + z1) / 2).applyMatrix4(HM).applyMatrix4(SM); conc.push(c); }
      }
      // rebar across each crack, holding the hunks together
      if (i < n - 1) for (let k = 0; k < r.int(3, 5); k++) {
        const x = r.range(-W / 2 + 0.2, W / 2 - 0.2), len = gap + r.range(0.3, 0.7);
        const bar = new THREE.BoxGeometry(0.075, 0.075, len);
        e.set(r.range(-0.25, 0.15), r.range(-0.2, 0.2), 0);
        bar.applyMatrix4(tmp.compose(v.set(x, r.range(-0.1, 0.12), cut[i + 1]), q.setFromEuler(e), one)).applyMatrix4(SM);
        bars.push(bar.toNonIndexed());
      }
    }
    // and bent bars sticking out of the broken ends
    for (const end of [-1, 1]) for (let k = 0; k < r.int(2, 5); k++) {
      const len = r.range(0.35, 1.0);
      const bar = new THREE.BoxGeometry(0.075, 0.075, len);
      e.set(r.range(-0.7, 0.5), r.range(-0.6, 0.6), 0);
      bar.applyMatrix4(tmp.compose(v.set(r.range(-W / 2 + 0.2, W / 2 - 0.2), r.range(-0.15, 0.1), end * (Ls / 2 + len / 2 - 0.1)), q.setFromEuler(e), one)).applyMatrix4(SM);
      bars.push(bar.toNonIndexed());
    }
    // the heap under it: rough chunks, the biggest under the top end, more spilt round its foot
    const zLow = fit.top - fit.run;
    const chunk = (sz, x, y, z) => {
      const c = r() < 0.5 ? new THREE.IcosahedronGeometry(sz, 0) : jitter(new THREE.BoxGeometry(sz * r.range(1.2, 2), sz * r.range(0.7, 1.2), sz * r.range(1, 1.6)), sz * 0.15, r.int(1, 999)).toNonIndexed();
      c.scale(1, r.range(0.6, 0.9), 1);
      c.computeVertexNormals();
      c.applyMatrix4(tmp.compose(v.set(x, y, z), q.setFromEuler(e.set(r.range(-0.5, 0.5), r.range(0, 3.14), r.range(-0.5, 0.5))), one));
      conc.push(c);
    };
    for (let i = 0; i < 14; i++) {
      const k = r.range(0.1, 1), z = zLow + k * fit.run, top = k * fit.rise;
      const sz = Math.max(0.3, top * r.range(0.4, 0.6));
      chunk(sz, r.range(-1, 1) * (RAMP_SLAB_W / 2 - 0.3), Math.min(sz * 0.5, top - sz * 0.4), z);
    }
    for (let i = 0; i < 12; i++) {
      const sd = r() < 0.5 ? -1 : 1, sz = r.range(0.15, 0.45);
      chunk(sz, sd * r.range(RAMP_SLAB_W / 2 - 0.2, RAMP_SLAB_W / 2 + 1.4), sz * 0.3, zLow + r.range(-1.2, fit.run + 0.6));
    }
    const geo = mergeGeometries(conc, false);
    conc.forEach((c) => c.dispose());
    const rub = new THREE.Mesh(geo, this.mats.side);
    const steel = new THREE.Mesh(mergeGeometries(bars, false), this.mats.ix.rust);
    bars.forEach((c) => c.dispose());
    for (const m of [rub, steel]) { m.userData.ownGeo = true; m.castShadow = m.receiveShadow = true; g.add(m); }
    return g;
  }

  /**
   * A building fallen across the end of a side deck: it stood beside the deck and toppled onto it,
   * its roof lying on the road and its facade a wall across both lanes, with broken slabs and
   * chunks of wall heaped in front. The facades are the city blocks' own.
   */
  collapse(par) {
    const g = new THREE.Group();
    const r = mulberry32(par.seed ^ 0x5bd1);
    const sB = par.s1 - 6;
    const c = this.parCenter(par, sB, new THREE.Vector3());
    const F = frameAt(this.L, sB, this.tmp2);
    const sh = deckShape(this.L, par, sB, {});
    const right = F.right.clone().multiplyScalar(par.side); // away from the route
    const w = r.range(14, 19), d = r.range(9, 13);
    // pivot on the ground beyond the deck's outer edge; lean the top in until it rests on the road
    const out = sh.half + EDGE + 1.5;
    const H = c.y - GROUND_Y;
    const reach = out + sh.half * 0.4;
    const h = Math.hypot(reach, H + 1.2);
    const tilt = Math.atan2(reach, H + 1.2);
    const b = newBucket(), roof = newBucket();
    addBox(b, roof, new THREE.Vector3(0, 0, 0), 0, w, h, d, 0);
    const geo = mergeGeometries([bucketGeo(b), bucketGeo(roof)], true);
    const m = new THREE.Mesh(geo, [this.mats.blds[r.int(0, this.mats.blds.length - 1)], this.mats.roofTop]);
    m.castShadow = m.receiveShadow = true;
    m.userData.ownGeo = true;
    // pivot frame: +z along the road, +x to the road's left. The box's face toward the route sits on
    // the pivot and the box topples over that base edge toward the route.
    const piv = new THREE.Group();
    piv.position.copy(c).addScaledVector(right, out).setY(GROUND_Y);
    piv.rotation.y = Math.atan2(F.fwd.x, F.fwd.z);
    const toward = par.side; // local +x points left, so toward the route is +x for a deck on the right
    m.position.x = -toward * d / 2;
    const lean = new THREE.Group();
    lean.rotation.z = -toward * tilt;
    piv.add(lean);
    lean.add(m);
    g.add(piv);
    // rubble on the deck before it: broken slabs and wall chunks, heaped higher toward the building
    const parts = [];
    for (let i = 0; i < 14; i++) {
      const k = r();
      const ss = sB - BLOCK_LEAD * (1 - k) - 2;
      const p = this.parCenter(par, ss, new THREE.Vector3());
      const sz = 0.6 + k * 1.8 + r() * 0.6;
      const box = new THREE.BoxGeometry(sz * r.range(1, 2.2), sz * r.range(0.4, 0.9), sz * r.range(0.8, 1.6));
      box.rotateX(r.range(-0.5, 0.5)).rotateZ(r.range(-0.5, 0.5)).rotateY(r.range(0, 3.14));
      box.translate(p.x + F.right.x * r.range(-1, 1) * sh.half, p.y + sz * 0.2, p.z + F.right.z * r.range(-1, 1) * sh.half);
      box.deleteAttribute('uv');
      parts.push(box);
    }
    const rub = new THREE.Mesh(mergeGeometries(parts.map((p) => p.toNonIndexed()), false), this.mats.side);
    rub.castShadow = rub.receiveShadow = true;
    rub.userData.ownGeo = true;
    g.add(rub);
    // and a broken hunk of road heaped up on it, turned toward the freeway: the ramp that throws you home
    // (player.js BLOCK_RAMP)
    const hp = this.parCenter(par, sB - BLOCK_LEAD + 6, new THREE.Vector3());
    const hunk = this.rubbleRamp({ run: 7, rise: 2.2, top: 3.5 }, par.seed);
    hunk.position.copy(hp);
    hunk.rotation.set(-Math.atan(F.slope), F.heading + par.side * 0.45, 0, 'YXZ'); // (a turn this way swings its nose toward the route)
    g.add(hunk);
    return g;
  }

  buildTunnels(group, s0, s1) {
    for (const sc of this.L.sections) {
      if (sc.type !== SEC.TUNNEL) continue;
      const a = Math.max(s0, sc.s0), b = Math.min(s1, sc.s1);
      if (b <= a) continue;
      const P = [], N = [], U = [], I = [];
      const R = [], RN = [], RU = [], RI = [];
      const F = this.tmp;
      let r = 0;
      const lamps = [];
      for (let s = a; s <= b + 0.001; s += ROW, r++) {
        const ss = Math.min(s, b);
        frameAt(this.L, ss, F);
        const w = F.half + EDGE;
        const y = F.pos.y;
        const p = (x, dy) => [F.pos.x + F.right.x * x, y + dy, F.pos.z + F.right.z * x];
        const v = ss / 6;
        // left wall, ceiling, right wall (one continuous strip of 4 verts)
        P.push(...p(-w, BARRIER_H), ...p(-w, TUNNEL_H), ...p(w, TUNNEL_H), ...p(w, BARRIER_H));
        N.push(F.right.x, 0, F.right.z, 0, -1, 0, 0, -1, 0, -F.right.x, 0, -F.right.z);
        U.push(0, v, 0.5, v, 0.5, v, 1, v);
        // roof slab top + outer walls
        const wo = w + 0.6;
        R.push(...p(-wo, -DECK_T), ...p(-wo, TUNNEL_H + 0.7), ...p(wo, TUNNEL_H + 0.7), ...p(wo, -DECK_T));
        RN.push(-F.right.x, 0, -F.right.z, 0, 1, 0, 0, 1, 0, F.right.x, 0, F.right.z);
        RU.push(0, ss / 20, 0.3, ss / 20, 0.7, ss / 20, 1, ss / 20);
        if (r > 0) {
          for (let st = 0; st < 3; st++) {
            const i0 = (r - 1) * 4 + st, i1 = r * 4 + st;
            I.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
            RI.push(i0, i0 + 1, i1, i0 + 1, i1 + 1, i1);
          }
        }
        if (Math.round(ss) % 14 === 0) lamps.push(new THREE.Vector3(...p(0, TUNNEL_H - 0.05)));
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      geo.setIndex(I);
      const m = new THREE.Mesh(geo, this.mats.tunnel);
      m.userData.ownGeo = true;
      m.receiveShadow = true;
      group.add(m);
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(R, 3));
      rg.setAttribute('normal', new THREE.Float32BufferAttribute(RN, 3));
      rg.setAttribute('uv', new THREE.Float32BufferAttribute(RU, 2));
      rg.setIndex(RI);
      const roof = new THREE.Mesh(rg, this.mats.roof);
      roof.userData.ownGeo = true;
      roof.castShadow = true;
      roof.receiveShadow = true;
      group.add(roof);
      // portal faces at the tunnel mouths
      for (const edge of [sc.s0, sc.s1]) {
        if (edge < s0 || edge > s1) continue;
        frameAt(this.L, edge, F);
        const w = F.half + EDGE + 0.6;
        const portal = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, 1.4), this.mats.portal);
        portal.userData.ownGeo = true;
        portal.position.copy(F.pos).y += TUNNEL_H + 0.35 - 0.7;
        portal.rotation.y = F.heading;
        group.add(portal);
      }
      if (lamps.length) {
        const lg = new THREE.BoxGeometry(1.6, 0.08, 0.5);
        const im = new THREE.InstancedMesh(lg, this.mats.lamp, lamps.length);
        const M = new THREE.Matrix4();
        lamps.forEach((p, i) => im.setMatrixAt(i, M.makeTranslation(p.x, p.y, p.z)));
        group.add(im);
      }
    }
  }

  buildPillars(group, s0, s1) {
    const F = this.tmp;
    const list = [];
    for (let s = Math.ceil(s0 / 36) * 36; s < s1; s += 36) {
      frameAt(this.L, s, F);
      const h = F.pos.y - DECK_T - GROUND_Y;
      if (h < 2) continue;
      // the exit loop runs back under its own ramp: no bent where it passes
      if ((s > this.L.rampDownS || s < this.L.rampUpS + 40) && this.overExitTail(F.pos.x, F.pos.z, F.pos.y)) continue;
      const xs = F.half > 6 ? [-F.half * 0.55, F.half * 0.55] : [0];
      for (const x of xs) list.push({ x: F.pos.x + F.right.x * x, z: F.pos.z + F.right.z * x, h, yaw: F.heading, top: F.pos.y - DECK_T });
      // where they stand in the flood, the PSX water foams round them
      if (districtAt(this.L, s).wet && F.pos.y - DECK_T - h < WATER_Y) for (const x of xs) this.addFoam(group, F.pos.x + F.right.x * x, F.pos.z + F.right.z * x, FOAM_PILLAR);
      list.push({ x: F.pos.x, z: F.pos.z, h: 1.1, yaw: F.heading, top: F.pos.y - DECK_T, beam: F.half * 2 + 1 });
    }
    if (list.length) group.add(this.pillarMesh(list, this.mats.pillar));
  }

  pillarMesh(list, mat) {
    const geo = this.boxGeo || (this.boxGeo = new THREE.BoxGeometry(1, 1, 1));
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), T = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    list.forEach((p, i) => {
      Q.setFromAxisAngle(Y, p.yaw);
      if (p.beam) S.set(p.beam, p.h, 1.6); else S.set(2.2, p.h, 1.7);
      T.set(p.x, p.top - p.h / 2, p.z);
      im.setMatrixAt(i, M.compose(T, Q, S));
    });
    im.castShadow = true;
    im.receiveShadow = true;
    return im;
  }

  // ---------------- crossing highways ----------------
  crossingFrame(c) {
    const F = frameAt(this.L, c.s, {});
    const fwd = new THREE.Vector3(Math.sin(c.ang), 0, Math.cos(c.ang));
    const right = new THREE.Vector3(-Math.cos(c.ang), 0, Math.sin(c.ang));
    const C = F.pos.clone();
    if (c.off) C.addScaledVector(F.right, c.off);
    C.y += c.dy;
    return { C, fwd, right, half: c.lanes * LANE_W / 2, mainHalf: F.half + EDGE };
  }

  buildCrossing(c) {
    const g = new THREE.Group();
    const rng = mulberry32(c.seed);
    const A = this.assets.models;
    const cf = this.crossingFrame(c);
    const { C, fwd, right, half, mainHalf } = cf;
    // a footbridge or the rail bridge is all roadside.js's; an ordinary overpass gets its rusted girders
    if (c.style) {
      const m = crossingPieces(c, cf, frameAt(this.L, c.s, {}), this.mats.old, (x, z, r) => this.clearOfRoute(x, z, r, c.s, c));
      if (m) { if (!c.over) m.castShadow = false; g.add(m); }
      // weeds and moss along it, and moss hanging off its sides
      const hw = c.style === 'foot' ? 1.6 : 4.2, rows = [-c.lenL, c.lenR].map((t) => ({ pos: C.clone().addScaledVector(fwd, t), right, half: hw, lanes: 1, s: 0 }));
      this.growOver(g, [{ len: c.lenL + c.lenR, half: hw, ends: [], base: (d) => ({ pos: rows[0].pos.clone().addScaledVector(fwd, d), right }), at: (d) => (c.yard && c.over && Math.abs(d - c.lenL) > mainHalf + 10 ? -0.25 : c.style === 'foot' ? 0.02 : c.over && Math.abs(d - c.lenL) < mainHalf + 4 ? null : -0.08) }], c.seed, c.yard ? 0.45 : 0.8, -0.6);
      this.root.add(g);
      return g;
    }
    const under = c.over && c.dy > 0 && crossingPieces(c, cf, frameAt(this.L, c.s, {}), this.mats.old);
    if (under) g.add(under);
    const rows = [];
    // a crossing runs dead straight, so a row every 12 m draws it as well as one every 4 did, for a third of the triangles
    const n = Math.max(2, Math.ceil((c.lenL + c.lenR) / CROSS_ROW));
    for (let k = 0; k <= n; k++) { const t = -c.lenL + ((c.lenL + c.lenR) * k) / n; rows.push({ pos: C.clone().addScaledVector(fwd, t), right, half, lanes: c.lanes, s: t + 500, H: BARRIER_H }); }
    const X = this.mats.cross;
    // broken up (ruin.js): what falls in is well out from the route, with nothing under it
    const wreck = ruin(rows, c.seed, (x, z, r) => this.clearOfRoute(x, z, r, c.s, c));
    this.ruinMeshes(g, [wreck], { road: this.crossRoad, barrier: X.barrier, side: X.side, under: X.under }, c.seed);

    // pillars down to the ground (or into the flood), clear of the route's deck
    const yaw = c.ang;
    const pil = [];
    const top = C.y - DECK_T;
    for (let t = -c.lenL + 8; t <= c.lenR - 8; t += 30) {
      if (Math.abs(t) < mainHalf + 4) continue;
      const base = C.clone().addScaledVector(fwd, t);
      if (!this.clearOfRoute(base.x, base.z, 2, c.s, c)) continue;
      // a column every 11 m or so across it, so the massive ones stand on a row of them
      const nc = half > 5 ? Math.max(2, Math.round((half * 2) / 11)) : 1;
      const xs = nc === 1 ? [0] : [...Array(nc)].map((_, i) => -half * 0.8 + (i / (nc - 1)) * half * 1.6);
      for (const x of xs) pil.push({ x: base.x + right.x * x, z: base.z + right.z * x, h: top - GROUND_Y, yaw, top });
      pil.push({ x: base.x, z: base.z, h: 1.1, yaw, top, beam: half * 2 + 1 });
    }
    if (pil.length) g.add(this.pillarMesh(pil, X.pillar));

    // collapsed ends: the deck snapped, and what's left of the last slab hangs down in strips, each its own way
    const stubs = [];
    for (const [len, dir] of [[c.lenL, -1], [c.lenR, 1]]) {
      if (len > 100) continue;
      const W = half * 2 + EDGE * 2, n = Math.max(2, Math.min(6, Math.round(W / 4.5)));
      for (let i = 0; i < n; i++) {
        const l = rng.range(2.5, 9), tip = rng.range(0.25, 0.85), geo = new THREE.BoxGeometry(W / n - 0.15, DECK_T * 0.6, l);
        geo.applyMatrix4(new THREE.Matrix4().compose(
          C.clone().addScaledVector(fwd, dir * (len - 0.4 + l / 2 * Math.cos(tip))).addScaledVector(right, ((i + 0.5) / n - 0.5) * W).add(new THREE.Vector3(0, -0.7 - l / 2 * Math.sin(tip), 0)),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(dir * tip, yaw, rng.range(-0.15, 0.15), 'YXZ')), new THREE.Vector3(1, 1, 1)));
        stubs.push(geo);
      }
    }
    if (stubs.length) {
      const slab = new THREE.Mesh(mergeGeometries(stubs, false), X.side);
      stubs.forEach((q) => q.dispose());
      slab.userData.ownGeo = true;
      slab.castShadow = slab.receiveShadow = true;
      g.add(slab);
    }

    // abandoned cars, ferns and hanging moss on the crossing
    const cars = [], grown = [], ferns = [[], [], []], moss = [...Array(MOSS_BANDS)].map(() => []);
    const up = new THREE.Vector3(0, 1, 0);
    const mat4 = (p, yw, s) => new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromAxisAngle(up, yw), new THREE.Vector3(s, s, s));
    // stalled traffic left where it stopped: lane by lane, nose to tail with gaps (its own rng, so the
    // crossing's other dressing is as before)
    const tr = mulberry32((c.seed * 7 + 3) >>> 0), traffic = [];
    for (let lane = 0; lane < c.lanes; lane++) {
      const ax = -half + LANE_W * (lane + 0.5), dir = lane < c.lanes / 2 ? 1 : -1;
      for (let t = -c.lenL + tr.range(4, 20); t < c.lenR - 6 && traffic.length < TRAFFIC_MAX; t += tr.range(6.2, 9)) {
        if (tr() > TRAFFIC_FILL) { t += tr.range(5, 22); continue; } // a gap in the queue
        if (Math.abs(t) < mainHalf + 3 && !c.over) continue; // (not under the route's own deck)
        const x = ax + tr.range(-0.5, 0.5), sag = wreck.at(t + c.lenL, x);
        if (sag === null) continue; // a hole there
        const p = C.clone().addScaledVector(fwd, t).addScaledVector(right, x);
        p.y += sag;
        const v = pickVehicle(tr() < 0.12 ? 'truck' : tr() < 0.6 ? 'car_sedan' : 'car_suv', tr);
        traffic.push([v.type, v.paint, mat4(p, yaw + (dir > 0 ? 0 : Math.PI) + tr.range(-0.25, 0.25), 1)]);
      }
    }
    for (let i = rng.int(1, 3); i > 0; i--) {
      const t = (rng.chance(0.5) ? -1 : 1) * rng.range(mainHalf + 10, 70);
      if (t < -c.lenL + 6 || t > c.lenR - 6) continue;
      const x = rng.range(-half + 1.2, half - 1.2), sag = wreck.at(t + c.lenL, x);
      if (sag === null) continue;
      const p = C.clone().addScaledVector(fwd, t).addScaledVector(right, x);
      p.y += sag;
      const v = pickVehicle(rng.chance(0.7) ? 'car_sedan' : 'car_suv', rng), yw = yaw + (rng.chance(0.5) ? 0 : Math.PI) + rng.range(-0.5, 0.5);
      cars.push([v.type, v.paint, mat4(p, yw, 1)]);
      grown.push(this.grownAt(v, p, yw));
    }
    const dr = DRESS[c.kind] || DRESS.stack;
    for (let t = -c.lenL; t < c.lenR; t += 4) {
      const p0 = C.clone().addScaledVector(fwd, t);
      for (const side of [-1, 1]) {
        if (rng.chance(dr.ferns * 0.8 * FERN_SPAWN)) {
          // (only where the slab still stands, settled as it has: ruin.js)
          this.fernClump(ferns, (a, x) => {
            const at = side * (half + SHOULDER * 0.4) + x, sag = wreck.at(t + a + c.lenL, at);
            return sag === null ? null : p0.clone().addScaledVector(fwd, a).addScaledVector(right, at).setY(C.y + sag);
          }, tr);
        }
        if (rng.chance(dr.moss)) {
          const band = rng.int(0, MOSS_BANDS - 1), m = this.mossMatrix(p0, right, side, half, BARRIER_H, rng);
          if (wreck.at(t + c.lenL, side * half) !== null) moss[band].push(m); // (nor moss where the deck has gone)
        }
      }
    }
    if (cars.length) g.add(vehicleBatch(cars), overgrowth(grown, rng));
    if (traffic.length) g.add(trafficBatch(traffic)); // (carshells.js)
    ferns.forEach((list, i) => {
      if (!list.length) return;
      const f = instanceScene(this.fernCrown(i), list);
      for (const m of f.children) { m.castShadow = false; m.userData.near = true; }
      g.add(...f.children);
    });
    this.addMoss(g, moss);
    this.root.add(g);
    return g;
  }

  /** The decks of ruin() results, one mesh a material, with their rebar and rubble, and what grows on them. */
  ruinMeshes(g, list, mats, seed) {
    const byMat = new Map(), B = new Boxes();
    list.forEach((q, i) => {
      for (const rows of q.runs) for (const m of this.deckMeshes(rows, q.mats || mats).children) (byMat.get(m.material) || (byMat.set(m.material, []), byMat.get(m.material))).push(m.geometry);
      debris(B, q, seed + i * 31);
    });
    for (const [mat, geos] of byMat) {
      const geo = mergeGeometries(geos, false);
      geos.forEach((k) => k.dispose());
      const m = new THREE.Mesh(geo, mat);
      m.userData.ownGeo = true;
      m.castShadow = mat === this.mats.cross.under; // one side of the slab is shadow enough
      m.receiveShadow = true;
      g.add(m);
    }
    const junk = B.mesh(this.mats.old);
    if (junk) { junk.castShadow = false; junk.userData.near = true; g.add(junk); }
    this.growOver(g, list, seed);
  }

  /** Moss mats, weeds and hanging moss over abandoned decks: two draws for the lot, without shadows. */
  growOver(g, list, seed, thick = 1, H = null) {
    const rng = mulberry32((seed * 7 + 1) >>> 0), mats = [], tufts = [], vines = [];
    list.forEach((q, i) => {
      const o = overgrow(q, seed + i * 17, thick);
      mats.push(...o.mats); tufts.push(...o.tufts);
      for (const w of o.vines) vines.push(this.mossMatrix(w.pos, w.right, w.side, q.half, H ?? (w.bar ? BARRIER_H : 0), rng));
    });
    const v = verge(mats, tufts, seed);
    if (v) { v.userData.near = true; g.add(v); }
    if (!vines.length) return;
    const moss = [...Array(MOSS_BANDS)].map(() => []);
    moss[rng.int(0, MOSS_BANDS - 1)] = vines; // one of the painted strands to a lot
    this.addMoss(g, moss, false);
  }

  /** Has the route's barrier on this side fallen away at s, beside a lower side deck? */
  openEdge(s, side) {
    for (const p of this.L.parallels) {
      if (p.side !== side || s < p.s0 || s > p.s1) continue;
      for (const l of p.links || []) if (l.dir === 'on' && l.kind === 'gap' && s >= l.s && s <= l.s + l.len) return true;
    }
    return false;
  }

  /** Is a footprint of radius r at (x, z) clear of the route deck, the twin decks and every crossing deck nearby? */
  /** True if the off-ramp's lower run passes under (x, z), well below height y. */
  overExitTail(x, z, y) {
    const L = this.L;
    for (let i = 0; i < L.n; i += i < L.rampUpS || i >= L.rampDownS ? 2 : L.rampDownS - i) {
      if (L.py[i] > y - 4) continue;
      const lim = L.lanes[i] * LANE_W / 2 + EDGE + 2;
      const dx = x - L.px[i], dz = z - L.pz[i];
      if (dx * dx + dz * dz < lim * lim) return true;
    }
    return false;
  }

  clearOfRoute(x, z, r, sHint, skip = null) {
    const L = this.L;
    // near the ramps a box's corners (out past the circle r stands for) must clear the loop too
    const nearRamp = sHint < L.rampUpS + RAMP_CLEAR || sHint > L.rampDownS - RAMP_CLEAR;
    const pad = nearRamp ? RAMP_PAD + r * 0.15 : 0;
    const hits = (a, b) => {
      for (let i = Math.max(0, a); i <= Math.min(L.n - 1, b); i += 3) {
        const lim = L.lanes[i] * LANE_W / 2 + EDGE + r + pad;
        const dx = x - L.px[i], dz = z - L.pz[i];
        if (dx * dx + dz * dz < lim * lim) return true;
      }
      return false;
    };
    if (hits(Math.floor(sHint - 170), Math.ceil(sHint + 170))) return false;
    // the on- and off-ramps loop back on themselves, well outside that window: near either end of
    // the route, keep clear of the whole loop (a block used to stand through the off-ramp)
    // (the blocks round a loop reach back along the freeway itself too, past that window)
    if (sHint < L.rampUpS + RAMP_CLEAR && hits(0, L.rampUpS + RAMP_CLEAR)) return false;
    if (sHint > L.rampDownS - RAMP_CLEAR && hits(L.rampDownS - RAMP_CLEAR, L.n - 1)) return false;
    return this.clearOfPar(x, z, r, sHint) && !this.inCrossing(x, z, r, sHint, skip);
  }

  clearOfPar(x, z, r, sHint) {
    for (const par of this.L.parallels) {
      if (par.s1 < sHint - 220 || par.s0 > sHint + 220) continue;
      for (const pt of par.pts) {
        const lim = pt.r + r;
        const dx = x - pt.x, dz = z - pt.z;
        if (dx * dx + dz * dz < lim * lim) return false;
      }
    }
    return true;
  }

  inCrossing(x, z, r, sHint, skip = null) {
    for (const ic of this.L.interchanges || []) {
      const dx = x - ic.cx, dz = z - ic.cz, reach = ic.reach + 190 + r;
      if (dx * dx + dz * dz < reach * reach && onInterchange(ic, x, z, r)) return true;
    }
    for (const c of this.L.crossings) {
      if (c === skip || (skip?.yard && c.yard)) continue; // (a yard's lines are laid clear of each other's columns)
      const cf = c.frame || (c.frame = this.crossingFrame(c));
      const dx = x - cf.C.x, dz = z - cf.C.z;
      // judged by real distance, not by s: a crossing road runs up to 260 m out to each side, so one
      // well down the route can still pass by here (a ramp-loop block stood through one)
      const reach = Math.max(c.lenL, c.lenR) + 40 + r;
      if (dx * dx + dz * dz > reach * reach) continue;
      const t = dx * cf.fwd.x + dz * cf.fwd.z;
      if (t < -c.lenL - 12 - r || t > c.lenR + 12 + r) continue;
      const lat = Math.abs(dx * cf.right.x + dz * cf.right.z);
      if (lat < cf.half + EDGE + r + 2) return true;
    }
    return false;
  }

  // ---------------- crossed towers fallen over the freeway (landmarks.js) ----------------
  buildCrossed(group, s0, s1, foot) {
    for (const xt of this.L.xtowers || []) {
      if (xt.s < s0 - 150 || xt.s >= s1 + 150) continue;
      const F = frameAt(this.L, xt.s, {});
      // keep the city off their feet and the buildings they rest on
      for (let x = -F.half - 60; x <= F.half + 60; x += 8) {
        const q = F.pos.clone().addScaledVector(F.right, x);
        foot.push({ x: q.x, z: q.z, r: 16 });
      }
      if (xt.s < s0 || xt.s >= s1) continue;
      const wall = newBucket(), roof = newBucket(), box = new Boxes();
      const parts = buildCrossed(xt, F, wall, roof, box, mulberry32(xt.seed));
      group.add(bucketMesh(wall, this.mats.blds[1]), bucketMesh(roof, this.mats.roofTop));
      const m = box.mesh(this.mats.roadside);
      if (m) group.add(m);
      // each tower in its own group, to be stood up and knocked down (updateCrossed); already down
      // if the courier's past it (a chunk built again behind them)
      const done = this.lastS > xt.s - 10;
      xt.anim = { parts, group, t: 0, go: done, done, acc: 0, T: 3, hit: done };
      for (const pt of parts) {
        pt.g = new THREE.Group();
        pt.g.add(bucketMesh(pt.wall, this.mats.blds[1]), bucketMesh(pt.roof, this.mats.roofTop));
        group.add(pt.g);
        pose(pt, done ? 1 : 0);
      }
    }
  }

  /**
   * The crossed towers come down as the courier rides at them: once they're within XT_TRIGGER the
   * towers shake, then tip and fall, timed (from the courier's speed) to land just as they pass under,
   * and drawn at XT_FPS, held between steps like the rider. fx: { sprite, rubble, shake, blast } from
   * main.js (the dust, flung chunks, camera shake and the litter they throw).
   */
  updateCrossed(dt, P, fx) {
    for (const xt of this.L.xtowers || []) {
      const a = xt.anim;
      if (!a || a.done || !a.group.parent) continue;
      const d = xt.s - P.s;
      if (!a.go) {
        if (d > XT_TRIGGER || d < -20) continue;
        a.go = true;
        fx.sound('go', a.parts[0].up.clone().lerp(a.parts[1].up, 0.5));
        a.T = THREE.MathUtils.clamp((XT_PACE * (d - 4)) / Math.max(P.v, 6), ...XT_TIME);
      }
      a.t += dt;
      a.acc += dt;
      if (a.acc < 1 / XT_FPS) continue;
      a.acc %= 1 / XT_FPS;
      const k = Math.min(1, a.t / a.T);
      const R = Math.random;
      if (k >= XT_SHAKE && !a.tipped) { a.tipped = true; a.creak = 0.35; fx.sound('tip', a.parts[0].up.clone().lerp(a.parts[1].up, 0.5)); }
      // steel snapping and bending on the way down, every XT_CREAK or so
      if (a.tipped && k < 0.95 && (a.creak -= 1 / XT_FPS) <= 0) {
        a.creak = XT_CREAK * (0.6 + R() * 0.8);
        const pt = a.parts[R() < 0.5 ? 0 : 1];
        fx.sound('creak', pt.g.position.clone().lerp(pt.top, 0.4));
      }
      for (const pt of a.parts) {
        if (k < XT_SHAKE) {
          // shaking on its foot, grit pouring off it
          pose(pt, 0, 0.012 * (R() - 0.5), 0.012 * (R() - 0.5));
          if (R() < 0.3) fx.sprite(pt.up.clone().add(new THREE.Vector3((R() - 0.5) * 14, R() * 4, (R() - 0.5) * 14)), { tex: 'puff', color: R() < 0.5 ? '#bdb6a8' : '#9c9487', size: [3, 9 + R() * 6], max: 2 + R(), vel: [(R() - 0.5) * 3, 1 + R() * 2, (R() - 0.5) * 3], drag: 0.6, opacity: 0.8 * XT_HAZE, fadeIn: 0.15 });
        } else {
          // falling: slow to start, faster all the way down
          const e = Math.pow((k - XT_SHAKE) / (1 - XT_SHAKE), 2);
          pose(pt, e);
          if (R() < 0.25) fx.sprite(pt.g.position.clone().add(new THREE.Vector3((R() - 0.5) * 10, R() * 10, (R() - 0.5) * 10)), { tex: 'puff', color: '#bdb6a8', size: [4, 12], max: 2.5, vel: [(R() - 0.5) * 2, 2, (R() - 0.5) * 2], drag: 0.5, opacity: 0.7 * XT_HAZE, fadeIn: 0.1 });
        }
      }
      if (k < 1) { if (k > XT_SHAKE) fx.shake(0.15); continue; }
      a.done = true;
      fx.sound('land', a.parts[0].top.clone().lerp(a.parts[1].top, 0.5));
      // the landing: dust rolling out along both of them and down onto the road, chunks flung, junk thrown
      for (const pt of a.parts) {
        for (let i = 0; i < XT_DUST; i++) {
          const f = R(), at = pt.foot.clone().lerp(pt.top, f).add(new THREE.Vector3((R() - 0.5) * 8, R() * 4, (R() - 0.5) * 8));
          fx.sprite(at, { tex: 'puff', color: R() < 0.6 ? '#c9c2b4' : '#a39a8a', size: [6, 18 + R() * 14], max: 3.5 + R() * 2.5, vel: [(R() - 0.5) * 14, R() * 5 - 1, (R() - 0.5) * 14], drag: 0.8, opacity: 0.9 * XT_HAZE, fadeIn: 0.05 });
        }
        fx.rubble(pt.top, 22, P.root ? P.root.position.y : pt.top.y - 20);
        fx.rubble(pt.foot.clone().lerp(pt.top, 0.5), 18, P.root ? P.root.position.y : pt.top.y - 20);
      }
      // and a wall of dust rolling down the road both ways from under them
      for (let i = 0; i < XT_DUST; i++) {
        const ds = (R() - 0.5) * 30, Fr = frameAt(this.L, xt.s + ds, this.tmp);
        const at = Fr.pos.clone().addScaledVector(Fr.right, (R() - 0.5) * Fr.half * 2.2);
        at.y += R() * 3;
        const go = Math.sign(ds) * (6 + R() * 10);
        fx.sprite(at, { tex: 'puff', color: R() < 0.5 ? '#c9c2b4' : '#b3ab9c', size: [4, 10 + R() * 6], max: 2.5 + R() * 2, vel: [Math.sin(Fr.heading) * go, 1 + R() * 2, Math.cos(Fr.heading) * go], drag: 0.9, opacity: 0.8 * XT_HAZE * 0.8, fadeIn: 0.05 });
      }
      fx.blast(xt.s, 0, 14);
      if (Math.abs(d) < 80) fx.shake(1);
    }
  }

  /** How many walls, decks and the like stand on the line from p along dir, up to dist m (plants and litter don't count). */
  hides(p, dir, dist) {
    const R = this.sight || (this.sight = new THREE.Raycaster());
    // looked along from both ends: most faces only show from one side
    const back = p.clone().addScaledVector(dir, dist), away = dir.clone().negate();
    R.near = 1.5; R.far = dist - 1.5;
    let n = 0;
    this.root.traverseVisible((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isBatchedMesh || o.isSkinnedMesh) return;
      R.set(p, dir); n += R.intersectObject(o, false).length;
      R.set(back, away); n += R.intersectObject(o, false).length;
    });
    return n;
  }

  /** The city block standing at (x, z), if any: what a rider falling off the freeway comes down on or against. */
  blockAt(x, z, pad = 0.6) {
    for (const c of this.chunks.values()) for (const b of c.group.userData.blocks || []) {
      const dx = x - b.x, dz = z - b.z;
      if (Math.abs(dx * b.sn + dz * b.cs) < b.w + pad && Math.abs(dz * b.sn - dx * b.cs) < b.d + pad) return b;
    }
    return null;
  }

  // ---------------- city blocks ----------------
  buildCity(group, s0, s1, rng, foot) {
    const L = this.L;
    const F = this.tmp;
    const buckets = this.mats.blds.map(() => newBucket());
    const roofB = newBucket();
    const roofs = [];
    // landmarks (landmarks.js) mixed in among the blocks, from their own rng so the city is laid out as before
    const lr = mulberry32((L.seed * 48271 + Math.floor(s0) * 7 + 12345) >>> 0);
    const marks = new Boxes(), parked = [];
    Object.keys(ROWS).forEach((kind, ki) => {
      ROWS[kind].forEach((row, ri) => {
        // each row walks the chunk; it only places buildings while inside a district of its kind
        const rr = mulberry32((L.seed * 31 + Math.floor(s0) * 13 + ri * 977 + ki * 7919) >>> 0);
        let cur = s0 + rr.range(0, 8);
        while (cur < s1) {
          const D = districtAt(L, cur);
          if (D.kind !== kind) { cur += 6; continue; }
          const w = rr.range(...row.w), d = rr.range(...row.d);
          const sc = cur + w / 2;
          cur += w + rr.range(...row.alley) * CITY_ALLEY;
          // (around the on- and off-ramps the packed blocks of buildRampBlocks stand instead)
          if (sc >= s1 || sc > L.rampDownS - 30 || sc < L.rampUpS + 30 || !rr.chance(Math.min(1, row.p + CITY_FILL))) continue;
          frameAt(L, sc, F);
          const gap = rr.range(...row.gap);
          const lat = row.side * (F.half + EDGE + gap + d / 2);
          const p = F.pos.clone().addScaledVector(F.right, lat);
          const r = Math.hypot(w, d) / 2;
          if (foot.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < (f.r + r) * 0.72)) continue;
          if (!this.clearOfRoute(p.x, p.z, r * 0.92, sc)) continue;
          const h = rr.range(...row.h);
          const yaw = F.heading + rr.range(-0.12, 0.12);
          const mat = buckets[rr.pick(row.mats)];
          (group.userData.blocks ||= []).push({ x: p.x, z: p.z, sn: Math.sin(yaw), cs: Math.cos(yaw), w: w / 2, d: d / 2, top: GROUND_Y + h }); // (for a rider falling among them)
          const mark = L.extras !== false && landmarkKind(lr, !!row.tower);
          if (mark && this.clearOfRoute(p.x, p.z, r * 1.35, sc)) {
            const out = p.clone().sub(F.pos).setY(0).normalize();
            const rm = buildLandmark({ kind: mark, p, yaw, w, d, h, out, wall: mat, roof: roofB, box: marks, cars: parked, rng: lr });
            foot.push({ x: p.x, z: p.z, r: Math.max(r, rm) });
            (this.marks ||= []).push({ kind: mark, s: sc, x: p.x, z: p.z, h }); // (for debugging: oddcc.world.marks)
            continue;
          }
          if (row.tower && rr.chance(TOWER_SETBACK)) {
            // a stepped tower: a broad base and a narrower shaft on top
            const h0 = h * rr.range(0.45, 0.7), k = rr.range(0.55, 0.8);
            addBox(mat, roofB, p, GROUND_Y, w, h0, d, yaw);
            addBox(mat, roofB, p, GROUND_Y + h0, w * k, h - h0 + rr.range(6, 22), d * k, yaw);
          } else addBox(mat, roofB, p, GROUND_Y, w, h, d, yaw);
          foot.push({ x: p.x, z: p.z, r });
          if (!row.tower) roofs.push({ p, y: GROUND_Y + h, w, d, yaw, deck: F.pos.y });
        }
      });
    });
    buckets.forEach((b, i) => { if (b.idx.length) group.add(bucketMesh(b, this.mats.blds[i])); });
    if (roofB.idx.length) group.add(bucketMesh(roofB, this.mats.roofTop));
    const mm = marks.mesh(this.mats.roadside);
    if (mm) group.add(mm);
    if (parked.length) group.add(trafficBatch(parked));

    // water towers and TV antennas on the roofs the camera looks down onto
    const towers = [], antennas = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (const b of roofs) {
      if (b.y < b.deck - 11 || b.y > b.deck + 24) continue;
      const along = new THREE.Vector3(Math.sin(b.yaw), 0, Math.cos(b.yaw)), across = new THREE.Vector3(-Math.cos(b.yaw), 0, Math.sin(b.yaw));
      const spot = () => b.p.clone().addScaledVector(along, rng.range(-0.3, 0.3) * b.w).addScaledVector(across, rng.range(-0.3, 0.3) * b.d).setY(b.y);
      if (b.w > 9 && b.d > 9 && rng.chance(0.42) && towers.length < 8) {
        const sc = rng.range(0.85, 1.25);
        towers.push(new THREE.Matrix4().compose(spot(), new THREE.Quaternion().setFromAxisAngle(up, rng.range(0, 6.28)), new THREE.Vector3(sc, sc, sc)));
      }
      if (rng.chance(0.38) && antennas.length < 10) {
        const sc = rng.range(0.8, 1.3);
        antennas.push(new THREE.Matrix4().compose(spot(), new THREE.Quaternion().setFromAxisAngle(up, rng.range(0, 6.28)), new THREE.Vector3(sc, sc, sc)));
      }
    }
    if (towers.length) group.add(instanceScene(this.protos.tower, towers));
    if (antennas.length) group.add(instanceScene(this.protos.antenna, antennas));
  }

  /**
   * The city packed in around an on- or off-ramp loop, after the REF 050_anim.blend interchange: a
   * street grid of blocks filling every gap the decks leave. Blocks between the loop and the opening
   * or closing shot's camera, and on the chase camera's side of the road, stay low so the ramp shows.
   */
  buildRampBlocks(zone) {
    const L = this.L;
    const V = zone === 'entry' ? L.entryView : L.exitView;
    const sHint = zone === 'entry' ? L.rampUpS * 0.55 : L.rampDownS + 110;
    const rng = mulberry32((L.seed * 131 + (zone === 'entry' ? 7 : 11)) >>> 0);
    const g = new THREE.Group();
    const buckets = this.mats.blds.map(() => newBucket());
    const roofB = newBucket();
    const h0 = zone === 'entry' ? L.hd[L.rampUpS] : L.hd[L.rampDownS];
    const fx = Math.sin(h0), fz = Math.cos(h0), rx = -Math.cos(h0), rz = Math.sin(h0);
    // the shot's camera direction from the loop (as in camera.js)
    const cf = new THREE.Vector3(Math.sin(V.heading), 0, Math.cos(V.heading)), cr = new THREE.Vector3(-Math.cos(V.heading), 0, Math.sin(V.heading));
    const camDir = cr.multiplyScalar(0.85).addScaledVector(cf, 0.3).normalize();
    const foot = [];
    const F = this.tmp;
    for (let a = -RAMP_CITY_R; a <= RAMP_CITY_R; a += RAMP_CITY_STEP) {
      for (let b = -RAMP_CITY_R; b <= RAMP_CITY_R; b += RAMP_CITY_STEP) {
        if (a * a + b * b > RAMP_CITY_R * RAMP_CITY_R || !rng.chance(0.9)) continue;
        // a street grid squared to the freeway, a little ragged
        const p = new THREE.Vector3(V.x + fx * a + rx * b + rng.range(-3, 3), 0, V.z + fz * a + rz * b + rng.range(-3, 3));
        const w = rng.range(10, RAMP_CITY_STEP - 3), d = rng.range(10, RAMP_CITY_STEP - 3);
        const r = Math.hypot(w, d) / 2;
        if (foot.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < (f.r + r) * 0.75)) continue;
        if (!this.clearOfRoute(p.x, p.z, r * 0.9, sHint)) continue;
        // low between the loop and the shot's camera, and on the chase camera's (left) side of the road
        const out = new THREE.Vector3(p.x - V.x, 0, p.z - V.z);
        const dist = out.length();
        const towardCam = dist > 1 && out.dot(camDir) / dist > 0.45 && dist < 130;
        let left = false, best = 1e9;
        for (let i = Math.max(0, Math.round(sHint - 200)); i < Math.min(L.n - 1, sHint + 200); i += 4) {
          const dx = p.x - L.px[i], dz = p.z - L.pz[i], dd = dx * dx + dz * dz;
          if (dd < best) { best = dd; frameAt(L, i, F); left = dx * F.right.x + dz * F.right.z < 0; }
        }
        const low = towardCam || dist < 48 || (left && best < 70 * 70); // and inside the loop itself
        const h = low ? rng.range(7, 15) : rng.range(16, 52);
        addBox(buckets[rng.int(0, buckets.length - 1)], roofB, p, GROUND_Y, w, h, d, h0 + rng.range(-0.06, 0.06));
        foot.push({ x: p.x, z: p.z, r });
      }
    }
    buckets.forEach((bk, i) => { if (bk.idx.length) g.add(bucketMesh(bk, this.mats.blds[i])); });
    if (roofB.idx.length) g.add(bucketMesh(roofB, this.mats.roofTop));
    this.root.add(g);
    return g;
  }

  // ---------------- flood water ----------------
  buildWater(group, s0, s1) {
    const L = this.L;
    const F = this.tmp;
    const P = [], N = [], I = [], SH = [];
    // a grid every WATER_CELL m (not one quad across), so the PSX waves can heave it vertex by vertex
    const cols = Math.round((2 * WATER_W) / WATER_CELL), nc = cols + 1;
    // no water where the deck runs down to street level (on-ramp, off-ramp, exit)
    const wetAt = (ss) => {
      if (ss < 0 || ss > L.n - 2 || ss > L.rampDownS - 40 || !districtAt(L, ss).wet) return null;
      const wy = waterAt(L, ss) ?? WATER_Y; // each flooded district at its own level (track.js)
      return frameAt(L, ss, this.tmp3 || (this.tmp3 = {})).pos.y > wy + 1.5 ? wy : null;
    };
    // where the flood ends it doesn't stop dead: the surface runs on and slopes down under the ground in
    // a wavy line, foaming as it goes (aShore in the water shader), so there's a shore, not a cut edge
    const shoreLen = (wy) => SHORE_MIN + (wy - GROUND_Y) * SHORE_PER_M;
    let prevOn = false, r = 0;
    for (let s = s0; s <= s1 + 0.001; s += WATER_CELL) {
      const ss = Math.min(s, s1);
      frameAt(L, ss, F);
      let wy = wetAt(ss), dist = 0, edge = 1;
      if (wy === null) {
        // dry here: the nearest flood within reach, either way
        for (let d = WATER_CELL; d <= SHORE_MAX; d += WATER_CELL) {
          const a = wetAt(ss - d) ?? wetAt(ss + d);
          if (a !== null) { if (d <= shoreLen(a)) { wy = a; dist = d; } break; }
        }
      } else {
        for (let d = WATER_CELL; d <= SHORE_FOAM; d += WATER_CELL) if (wetAt(ss - d) === null || wetAt(ss + d) === null) { edge = d / SHORE_FOAM; break; }
      }
      const on = wy !== null;
      const lvl = wy ?? WATER_Y, len = shoreLen(lvl);
      for (let c = 0; c <= cols; c++) {
        const x = -WATER_W + (c / cols) * 2 * WATER_W;
        let y = lvl, sh = on && !dist ? (1 - edge) * 0.8 : 0;
        if (dist) {
          // how far down the shore, wobbled across so the waterline wanders
          const t = THREE.MathUtils.clamp(dist / len + 0.22 * Math.sin(x * 0.045 + ss * 0.013) + 0.12 * Math.sin(x * 0.17 + 1.3), 0, 1);
          y = lvl - (lvl - GROUND_Y + 0.8) * t * t;
          sh = 1 - t * 0.5;
        }
        P.push(F.pos.x + F.right.x * x, y, F.pos.z + F.right.z * x);
        N.push(0, 1, 0);
        SH.push(sh);
      }
      if (r > 0 && on && prevOn) {
        for (let c = 0; c < cols; c++) {
          const a = (r - 1) * nc + c, b = r * nc + c;
          I.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      prevOn = on;
      r++;
    }
    if (!I.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    geo.setAttribute('aShore', new THREE.Float32BufferAttribute(SH, 1));
    geo.setIndex(I);
    const m = new THREE.Mesh(geo, this.mats.water);
    this.mats.water.side = THREE.DoubleSide;
    m.userData.ownGeo = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // ---------------- hazards ----------------
  buildHazards(group, s0, s1) {
    const F = this.tmp;
    const grown = [];
    for (const hz of this.L.hazards) {
      if (hz.s < s0 || hz.s >= s1) continue;
      frameAt(this.L, hz.s, F);
      const p = F.pos.clone().addScaledVector(F.right, hz.x);
      const obj = new THREE.Group();
      const burns = hz.type !== 'ramp' && this.fires && this.fires.burns(hz);
      if (!hz.veh) this.pickWrecks();
      const v = hz.veh, geo = vehicleGeometry(v.type, v.paint), u = geo.userData;
      // the wreck sits in a pivot that turns it across the road; the roll is inside it
      const car = new THREE.Group();
      car.rotation.y = hz.rot;
      const body = vehicleMesh(v.type, v.paint);
      if (hz.type !== 'ramp') car.add(body); // a jump is a rubble ramp now, sized to the wreck it was
      if (v.pose === 'roof') {
        body.rotation.z = Math.PI;
        body.position.y = u.height - 0.08;
      } else if (v.pose === 'side') {
        // on its flank: the width stands up, the roof faces across the road
        body.rotation.z = v.roll * Math.PI / 2;
        body.position.set(v.roll * u.height / 2, u.W / 2 - 0.05, 0);
      }
      hz.top = v.pose === 'roof' ? u.height - 0.1 : v.pose === 'side' ? u.W - 0.05 : u.height;
      // where the rain lands on it, in the wreck's own frame (weather.js splats there)
      body.updateMatrix(); car.updateMatrix();
      if (!hz.wet) hz.wet = wetSpots(geo, car.matrix.clone().multiply(body.matrix));
      obj.add(car);
      grown.push(this.grownAt(v, p, F.heading + hz.rot));
      if (hz.type === 'ramp') {
        // broken highway slab leaned onto the wreck = jump. It rests on top of the body and is laid
        // shallow enough to clear everything behind that, so nothing pokes through.
        const fit = rampFit(geo);
        car.add(this.rubbleRamp(fit, (hz.s * 131) | 0));
        hz.rise = fit.rise + 0.28;
        hz.back = fit.top - fit.run;
        hz.slabTop = fit.top;
      }
      if (burns) this.fires.ignite(obj, car, v.type, hz);
      obj.position.copy(p);
      // turned along the road and tipped to its grade, so on a steep hill it sits flat on the deck
      obj.rotation.set(-Math.atan(F.slope), F.heading, 0, 'YXZ');
      obj.userData.hazard = hz;
      hz.obj = obj;
      group.add(obj);
    }
    const og = overgrowth(grown, mulberry32((Math.floor(s0) * 7 + this.L.seed) >>> 0));
    if (og) group.add(og);
  }

  /**
   * Choose every wreck on the route once, in order: its REF vehicle and paint, and whether it lies on
   * its roof or its side as in the REF traffic layouts. Cars queued nose to tail stay on their wheels,
   * burning ones too, and two tipped-over cars never come one after the other.
   */
  pickWrecks() {
    let lastOdd = -1e9;
    for (const hz of this.L.hazards) {
      const r = mulberry32(((hz.s * 97) | 0) ^ (this.L.seed * 131));
      hz.veh = pickVehicle(hz.model, r, hz.type === 'ramp');
      hz.veh.pose = 'up';
      const roll = r();
      const free = hz.type === 'car' && hz.model !== 'truck' && !hz.row && !(this.fires && this.fires.burns(hz)) && hz.s - lastOdd > 30;
      if (free && roll < 0.1) hz.veh.pose = 'roof';
      else if (free && roll < 0.3) { hz.veh.pose = 'side'; hz.veh.roll = r() < 0.5 ? -1 : 1; }
      if (hz.veh.pose !== 'up') lastOdd = hz.s;
    }
  }

  /** Where the weeds grow round a wreck: its footprint in the world. */
  grownAt(v, pos, yaw) {
    const u = vehicleGeometry(v.type, v.paint).userData;
    return { pos, yaw, L: u.L, W: u.W };
  }

  // ---------------- palms, overgrowth, sunken cars ----------------
  buildScenery(group, s0, s1, rng, foot) {
    const L = this.L;
    const A = this.assets.models;
    const F = this.tmp;
    const palms = [], trees = [], ferns = [[], [], []];
    const fr = mulberry32((L.seed * 17 + Math.round(s0) * 5 + 9) >>> 0); // the ferns' own, so the rest is laid out as before
    const moss = [...Array(MOSS_BANDS)].map(() => []);
    const cars = [], grown = [];
    const up = new THREE.Vector3(0, 1, 0);
    const M = (x, y, z, yaw, s) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, yaw), new THREE.Vector3(s, s, s));
    const free = (p, r) => !foot.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < f.r * 0.8 + r);

    for (let s = s0; s < s1; s += 4) {
      frameAt(L, s, F);
      const D = districtAt(L, s);
      const dr = DRESS[D.kind];
      const elevated = F.pos.y > GROUND_Y + 3;
      const tunnel = this.inTunnel(s);
      for (const side of [-1, 1]) {
        // palms lining the freeway: crowns at deck height on the far side, just under it on the
        // camera side (left) so they frame the road without hiding it
        if (elevated && !tunnel && rng.chance(dr.palms * 0.67)) {
          // far enough out that the drooping crown (about 3.8 m x scale wide) stays off the lanes
          const p = F.pos.clone().addScaledVector(F.right, side * (F.half + EDGE + rng.range(3.5, 8)));
          const top = F.pos.y - GROUND_Y;
          const sc = side > 0 ? rng.range(1.75, 2.05) : Math.min(rng.range(1.3, 1.75), (top - 0.6) / PALM_H);
          if (sc > 0.6 && free(p, 2) && this.clearOfRoute(p.x, p.z, 0.6, s)) palms.push(M(p.x, GROUND_Y, p.z, rng.range(0, 6.28), sc));
        }
        // jungle under and beside the freeway
        if (rng.chance(dr.groundPalms)) {
          const d = F.half + rng.range(8, 55);
          const p = F.pos.clone().addScaledVector(F.right, side * d);
          // checked against the whole route: beside a curve this spot can sit under the deck further on
          if ((elevated || d > F.half + 10) && free(p, 2) && this.clearOfRoute(p.x, p.z, 3, s)) palms.push(M(p.x, GROUND_Y, p.z, rng.range(0, 6.28), rng.range(1.1, 1.7)));
        }
        if (rng.chance(dr.trees)) {
          const p = F.pos.clone().addScaledVector(F.right, side * (F.half + rng.range(10, 50)));
          if (free(p, 2) && this.clearOfRoute(p.x, p.z, 2.5, s)) trees.push(M(p.x, GROUND_Y, p.z, rng.range(0, 6.28), rng.range(1.4, 2)));
        }
        if (!D.wet && rng.chance(0.4 * FERN_SPAWN)) {
          const p = F.pos.clone().addScaledVector(F.right, side * (F.half + rng.range(3, 40)));
          const fwd = F.fwd.clone(), right = F.right.clone();
          if (free(p, 1)) this.fernClump(ferns, (a, x) => p.clone().addScaledVector(fwd, a).addScaledVector(right, x).setY(GROUND_Y), fr, 2);
        }
        if (tunnel) continue;
        // overgrowth creeping over the deck edge and moss hanging off it
        if (rng.chance(dr.ferns * FERN_SPAWN)) {
          this.fernClump(ferns, (a, x) => {
            const Q = frameAt(L, s + a, {}), at = side * (Q.half + SHOULDER * 0.4) + x; // on the road's own height there, up hill and down
            return this.deckStands(s + a, at, Q.half) ? Q.pos.clone().addScaledVector(Q.right, at) : null;
          }, fr);
        }
        // (hanging off the barrier: none where it has fallen away beside a lower side deck)
        if (elevated && rng.chance(dr.moss) && !this.openEdge(s, side) && this.deckStands(s, side * F.half, F.half)) moss[rng.int(0, MOSS_BANDS - 1)].push(this.mossMatrix(F.pos, F.right, side, F.half, this.barrierHeight(s), rng));
      }
    }

    // wrecks: sunk to the roof in flood water, or dumped on the ground under the freeway
    const D = districtAt(L, (s0 + s1) / 2);
    const count = D.wet ? (D.kind === 'flooded' ? rng.int(7, 11) : rng.int(3, 5)) : rng.int(2, 4);
    for (let i = 0; i < count; i++) {
      const s = rng.range(s0, s1);
      frameAt(L, s, F);
      if (F.pos.y < GROUND_Y + 6 || s > L.rampDownS - 40) continue;
      // mostly out in the open beside the freeway, where the camera can see them (left = camera side)
      const lat = (rng.chance(0.7) ? -1 : 1) * (F.half + EDGE + Math.pow(rng(), 1.3) * 34);
      const p = F.pos.clone().addScaledVector(F.right, lat);
      if (!free(p, 3) || !this.clearOfPar(p.x, p.z, 3, s)) continue;
      const model = rng.weighted({ car_sedan: 5, car_suv: 3, truck: D.wet ? 1 : 0.5 });
      const sunk = D.wet && model !== 'truck' ? rng.range(0.3, 1.2) : 0;
      const y = D.wet ? (D.waterY ?? WATER_Y) - sunk - (model === 'truck' ? 1.8 : 0) : GROUND_Y;
      if (D.wet) this.addFoam(group, p.x, p.z, FOAM_WRECK);
      const tilt = D.wet ? 0.4 : 0.12;
      const yaw = rng.range(0, 6.28);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.range(-tilt, tilt), yaw, rng.range(-tilt, tilt), 'YXZ'));
      const v = pickVehicle(model, rng);
      cars.push([v.type, v.paint, new THREE.Matrix4().compose(new THREE.Vector3(p.x, y, p.z), q, new THREE.Vector3(1, 1, 1))]);
      if (!D.wet) grown.push(this.grownAt(v, new THREE.Vector3(p.x, y, p.z), yaw));
    }

    const addInst = (src, mats, o) => { if (mats.length) group.add(instanceScene(src, mats, o)); };
    // (the models are already light: tools/lighten.mjs)
    addInst(A.palm, palms, { far: 'light' });
    addInst(A.moss_tree, trees, { far: 'light' });
    ferns.forEach((list, i) => addInst(this.fernCrown(i), list, { far: 'hide' }));
    if (cars.length) group.add(vehicleBatch(cars));
    const og = overgrowth(grown, rng);
    if (og) group.add(og);
    this.addMoss(group, moss);
  }

  /** A crown of ferns: the REF fronds fanned out all round one root, a couple standing up in the middle. */
  fernCrown(i) {
    if (!this.crowns) this.crowns = [];
    if (this.crowns[i]) return this.crowns[i];
    const A = this.assets.models, r = mulberry32(71 + i * 13), g = new THREE.Group();
    const frond = (k) => { let m; A[k].traverse((o) => { if (o.isMesh) m = o; }); return m; };
    const arch = frond('fern_1'), tall = frond('fern_2');
    const lean = (geo) => { // a quarter of the frond's triangles: every other cross-row, without the fold down its middle
      const g2 = geo.clone(), rows = [[0, 1], [7, 10], [5, 12], [2, 3]], ix = [];
      for (let k = 0; k < 3; k++) { const [a, b] = rows[k], [c, d] = rows[k + 1]; ix.push(a, b, d, a, d, c); }
      return g2.setIndex(ix);
    };
    const archG = lean(arch.geometry), tallG = lean(tall.geometry);
    for (let k = 0; k < FRONDS; k++) {
      const up = k >= FRONDS - 2, m = new THREE.Mesh(up ? tallG : archG, arch.material);
      m.rotation.set(up ? r.range(0.15, 0.4) : r.range(0.1, 0.6), ((k + r.range(-0.3, 0.3)) / (FRONDS - 2)) * Math.PI * 2, r.range(-0.15, 0.15), 'YXZ');
      m.position.y = -0.04;
      m.scale.setScalar(up ? r.range(0.65, 0.85) : r.range(0.8, 1.2));
      g.add(m);
    }
    return (this.crowns[i] = g);
  }

  /** Is there still road under x at s, FERN_CLEAR clear of the route's holes and broken-off edges? */
  deckStands(s, x, half) {
    const pad = FERN_CLEAR;
    for (const g of this.L.gaps) if (s > g.s0 - pad && s < g.s1 + pad) {
      const sp = gapSpan(g, THREE.MathUtils.clamp(s, g.s0 + 0.01, g.s1 - 0.01)) || [g.xc, g.xc];
      if (x > sp[0] - pad && x < sp[1] + pad) return false;
    }
    // (the barrier goes with the edge, so there's nothing to grow along either)
    for (const e of this.L.edges) if (e.side === Math.sign(x) && s > e.s0 - pad && s < e.s1 + pad && Math.abs(x) > half - e.depth - pad) return false;
    // (nor along the crumbled edge above a lower side deck)
    return !(Math.abs(x) > half - 1 && [-pad, 0, pad].some((d) => this.openEdge(s + d, Math.sign(x))));
  }

  /**
   * A clump of crowns, spread along the edge they grow on; `spot(along, across)` says where each one
   * stands, or null where there's nothing left to stand on. `k` scales the lot (the ground's are bigger).
   */
  fernClump(lists, spot, r, k = 1) {
    const up = new THREE.Vector3(0, 1, 0);
    for (let n = r.int(CLUMP[0], CLUMP[1]); n > 0; n--) {
      const q = spot(r.range(-CLUMP_L, CLUMP_L) * k, r.range(-CLUMP_W, CLUMP_W) * k);
      const s = r.range(CROWN[0], CROWN[1]) * k, i = r.int(0, FERN_CROWNS - 1), yaw = r.range(0, 6.28), tall = r.range(0.85, 1.15);
      if (q) lists[i].push(new THREE.Matrix4().compose(q, new THREE.Quaternion().setFromAxisAngle(up, yaw), new THREE.Vector3(s, s * tall, s)));
    }
  }

  /** A moss strand hanging from the outer edge of a deck, facing outward. */
  mossMatrix(pos, right, side, half, H, rng) {
    const p = pos.clone().addScaledVector(right, side * (half + EDGE + 0.05));
    p.y += H;
    const n = right.clone().multiplyScalar(side);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(n.x, n.z) + rng.range(-0.2, 0.2));
    return new THREE.Matrix4().compose(p, q, new THREE.Vector3(rng.range(1.6, 3.2), rng.range(3, 9), 1));
  }

  addMoss(group, bands, shadow = true) {
    bands.forEach((list, b) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(this.mossGeos[b], this.mats.moss, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = shadow;
      im.computeBoundingSphere();
      group.add(im);
    });
  }

  buildSetPieces(group, s0, s1) {
    const L = this.L;
    const F = this.tmp;
    // Exit 26 gantry over the off-ramp split
    const gs = L.rampDownS - 45;
    if (gs >= s0 && gs < s1) {
      frameAt(L, gs, F);
      const g = new THREE.Group();
      const w = F.half + EDGE;
      const postGeo = new THREE.BoxGeometry(0.35, 7, 0.35);
      for (const x of [-w - 0.3, w + 0.3]) {
        const post = new THREE.Mesh(postGeo, this.mats.metal);
        post.position.set(x, 3.5, 0);
        g.add(post);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(w * 2 + 1, 0.4, 0.4), this.mats.metal);
      beam.position.y = 6.6;
      g.add(beam);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 3.55), this.mats.sign);
      sign.position.set(-w * 0.45, 5.4, -0.25);
      sign.rotation.y = Math.PI;
      g.add(sign);
      g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.userData.ownGeo = true; } });
      g.position.copy(F.pos);
      g.rotation.y = F.heading;
      group.add(g);
    }
  }
}

function smooth01(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

/** Quad soup for the deck builders; winds each quad to face its normal. */
class Buf {
  constructor() { this.P = []; this.N = []; this.U = []; this.R = []; this.I = []; }

  quad(a, b, c, d, n, _unused, road, uv) {
    const i = this.P.length / 3;
    this.P.push(...a, ...b, ...c, ...d);
    for (let k = 0; k < 4; k++) this.N.push(...n);
    if (uv) for (const q of uv) this.U.push(q[0], q[1]);
    else this.U.push(0, 0, 0, 0, 0, 0, 0, 0);
    if (road) for (const q of road) this.R.push(q[0], q[1], q[2]);
    // quad normal from the diagonals stays valid when one edge has collapsed to a point
    const e1 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], e2 = [b[0] - c[0], b[1] - c[1], b[2] - c[2]];
    const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) this.I.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    else this.I.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  }

  mesh(mat, cast) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    if (this.R.length) geo.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.R, 3));
    geo.setIndex(this.I);
    const m = new THREE.Mesh(geo, mat);
    m.userData.ownGeo = true;
    m.receiveShadow = true;
    m.castShadow = cast;
    return m;
  }
}

function newBucket() { return { pos: [], nor: [], uv: [], idx: [] }; }

/** A crossed tower's pose, e from 0 (standing on its foot) to 1 (where it rests), with a little shake. */
const _q = new THREE.Quaternion(), _qs = new THREE.Quaternion(), _e = new THREE.Euler();
function pose(pt, e, sx = 0, sz = 0) {
  pt.g.quaternion.slerpQuaternions(pt.qUp, pt.qDown, e);
  if (sx || sz) pt.g.quaternion.premultiply(_qs.setFromEuler(_e.set(sx, 0, sz)));
  pt.g.position.lerpVectors(pt.up, pt.base, e);
  pt.g.updateMatrixWorld(true);
}

/** Append a building box (4 facade walls into `b`, flat roof into `roof`) with facade UVs in real metres. */
function addBox(b, roof, p, baseY, w, h, d, yaw) {
  const u = [Math.sin(yaw), Math.cos(yaw)]; // along the road
  const v = [-Math.cos(yaw), Math.sin(yaw)]; // across it
  const corner = (a, c, y) => [p.x + u[0] * a + v[0] * c, y, p.z + u[1] * a + v[1] * c];
  const y0 = baseY, y1 = baseY + h;
  const hw = w / 2, hd = d / 2;
  const walls = [
    [[-hw, -hd], [hw, -hd], w, [-v[0], 0, -v[1]]],
    [[hw, -hd], [hw, hd], d, [u[0], 0, u[1]]],
    [[hw, hd], [-hw, hd], w, [v[0], 0, v[1]]],
    [[-hw, hd], [-hw, -hd], d, [-u[0], 0, -u[1]]],
  ];
  for (const [a, c, len, n] of walls) {
    const i = b.pos.length / 3;
    b.pos.push(...corner(a[0], a[1], y0), ...corner(c[0], c[1], y0), ...corner(a[0], a[1], y1), ...corner(c[0], c[1], y1));
    b.nor.push(...n, ...n, ...n, ...n);
    // ~12 m of facade per texture repeat across, 15 m up, so windows keep their proportions
    b.uv.push(0, 0, len / 12, 0, 0, h / 15, len / 12, h / 15);
    b.idx.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  }
  const i = roof.pos.length / 3;
  roof.pos.push(...corner(-hw, -hd, y1), ...corner(hw, -hd, y1), ...corner(-hw, hd, y1), ...corner(hw, hd, y1));
  roof.nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
  roof.uv.push(0, 0, w / 14, 0, 0, d / 14, w / 14, d / 14);
  roof.idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
}

function bucketGeo(b) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  geo.setIndex(b.idx);
  return geo;
}

function bucketMesh(b, mat) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  geo.setIndex(b.idx);
  mat.side = THREE.DoubleSide;
  const m = new THREE.Mesh(geo, mat);
  m.userData.ownGeo = true;
  m.castShadow = m.receiveShadow = true;
  return m;
}

/**
 * A glTF scene ready for instancing: node transforms baked in and meshes that share a material merged,
 * so each material is one draw call.
 */
const PREPARED = new WeakMap();
function prepare(src) {
  let parts = PREPARED.get(src);
  if (parts) return parts;
  src.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const byMat = new Map();
  parts = [];
  src.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (Array.isArray(o.material)) { parts.push({ geo, mat: o.material }); return; }
    geo.clearGroups(); // boxes come with a group a side: they mean nothing with one material, and would split the merge
    (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push(geo);
  });
  for (const [mat, geos] of byMat) {
    const merged = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
    if (merged) parts.push({ geo: merged, mat });
    else for (const geo of geos) parts.push({ geo, mat });
  }
  PREPARED.set(src, parts);
  return parts;
}

/**
 * Turn a glTF scene into InstancedMeshes placed at the given matrices. `far`: 'light' marks parts
 * drawn as far as VEG_FAR that only cast shadows near the bike, 'hide' parts to drop in the distance;
 * World.update switches them.
 */
function instanceScene(src, matrices, { far = null } = {}) {
  const g = new THREE.Group();
  for (const { geo, mat } of prepare(src)) {
    const im = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    if (far) im.userData.far = far;
    g.add(im);
  }
  return g;
}

const RAMP_MAX_SLOPE = 0.42; // steepest slab, rise over run
const fits = new WeakMap();
/**
 * How a slab leans on a wreck (in its own space, nose at +z): where along the body its top edge
 * rests, how high that is, and how far back it reaches the road.
 */
function rampFit(geo) {
  if (fits.has(geo)) return fits.get(geo);
  const P = geo.attributes.position, n = P.count;
  const bb = geo.boundingBox;
  let best = null;
  // try resting the slab's top edge at points along the body; keep the steepest slab (up to
  // RAMP_MAX_SLOPE) that sits on top of the body there and clears everything behind
  for (let t = bb.min.z + 0.2; t <= bb.max.z - 0.4; t += 0.1) {
    let rise = 0;
    for (let i = 0; i < n; i++) if (Math.abs(P.getZ(i) - t) < 0.15) rise = Math.max(rise, P.getY(i));
    rise += 0.06;
    if (rise < 1) continue;
    let slope = RAMP_MAX_SLOPE;
    for (let i = 0; i < n; i++) {
      const dz = t - P.getZ(i);
      if (dz > 0.05) slope = Math.min(slope, (rise - P.getY(i) - 0.04) / dz);
    }
    if (!best || slope > best.slope + 0.01 || (slope > best.slope - 0.01 && rise > best.rise)) best = { top: t, rise, slope };
  }
  const slope = Math.max(best.slope, 0.12);
  const fit = { top: best.top, rise: best.rise, run: best.rise / slope };
  fits.set(geo, fit);
  return fit;
}
