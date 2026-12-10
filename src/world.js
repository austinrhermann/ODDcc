import * as THREE from 'three';
import { frameAt, LANE_W, SHOULDER, BARRIER_H, GROUND_Y, SEC } from './track.js';
import { toonMaterial } from './materials.js';
import { mulberry32 } from './rng.js';

const CHUNK = 80;
const ROW = 2;
const DECK_T = 1.9; // deck thickness (fascia height)
const BW = 0.45; // barrier width
const TUNNEL_H = 6.2;
const NARROW_H = 2.5;

/** Builds and streams the freeway around the player in 80 m chunks. */
export class World {
  constructor(scene, assets, settings) {
    this.scene = scene;
    this.assets = assets;
    this.settings = settings;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.chunks = new Map();
    this.mats = this.makeMaterials();
    this.tmp = {};
    this.tmp2 = {};
    this.makeGround();
  }

  makeMaterials() {
    const T = this.assets.tex;
    const rep = (t, x, y) => { t = t.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(x, y); t.needsUpdate = true; return t; };
    const road = toonMaterial({ map: rep(T.road, 1, 1) }, { road: true });
    const road2 = toonMaterial({ map: rep(T.road2, 1, 1) }, { road: true });
    return {
      road, road2,
      barrier: toonMaterial({ map: rep(T.barrier, 1, 1) }),
      side: toonMaterial({ map: rep(T.concrete_side, 1, 1) }),
      under: toonMaterial({ color: 0x55524c }),
      tunnel: toonMaterial({ map: rep(T.concrete_side, 1, 1), color: 0xb9b2a4, side: THREE.DoubleSide }),
      roof: toonMaterial({ map: rep(T.ground, 1, 1) }),
      pillar: toonMaterial({ map: rep(T.concrete_side, 1, 1), color: 0xcfc8b8 }),
      lamp: new THREE.MeshBasicMaterial({ color: 0xffe7a8, fog: true }),
      hole: toonMaterial({ map: T.hole, transparent: true, alphaTest: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      facades: ['facade_a', 'facade_b', 'facade_c'].map((k) => toonMaterial({ map: rep(T[k], 1, 1) })),
      plain: toonMaterial({ map: rep(T.facade_plain, 1, 1), color: 0xc9c0ad }),
      roofTop: toonMaterial({ color: 0x4a4740 }),
      wood: toonMaterial({ map: rep(T.wood, 1, 1) }),
      tankRoof: toonMaterial({ map: T.tank_roof }),
      sign: toonMaterial({ map: T.exit_sign }),
      metal: toonMaterial({ color: 0x5d625f }),
      slab: toonMaterial({ map: rep(T.barrier, 1, 1), color: 0xd8d2c4 }),
    };
  }

  makeGround() {
    const t = this.assets.tex.ground.clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(24, 24);
    t.needsUpdate = true;
    this.groundTex = t;
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(960, 960), toonMaterial({ map: t, color: 0xc2bca8 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = GROUND_Y;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
  }

  setLevel(L) {
    this.clear();
    this.L = L;
    this.roadMat = L.level % 2 ? this.mats.road : this.mats.road2;
    this.hazardObjs = [];
  }

  clear() {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
  }

  disposeChunk(c) {
    this.root.remove(c.group);
    c.group.traverse((o) => {
      if (o.isMesh && o.userData.ownGeo) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
  }

  /** Stream chunks around s. Builds at most one chunk per call to avoid frame spikes. */
  update(s, playerPos) {
    const L = this.L;
    if (!L) return;
    const first = Math.max(0, Math.floor((s - 70) / CHUNK));
    const last = Math.min(Math.floor((L.n - 2) / CHUNK), Math.floor((s + 300) / CHUNK));
    for (const [k, c] of this.chunks) if (k < first || k > last) { this.disposeChunk(c); this.chunks.delete(k); }
    for (let k = first; k <= last; k++) {
      if (!this.chunks.has(k)) { this.chunks.set(k, this.buildChunk(k)); break; }
    }
    // ground follows the player on a texture-aligned grid so it doesn't swim
    const g = 960 / 24;
    this.ground.position.x = Math.round(playerPos.x / g) * g;
    this.ground.position.z = Math.round(playerPos.z / g) * g;
  }

  prewarm(s) {
    for (let i = 0; i < 6; i++) this.update(s, this.frame(s).pos);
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

  buildChunk(k) {
    const L = this.L;
    const s0 = k * CHUNK;
    const s1 = Math.min(L.n - 1, s0 + CHUNK);
    const group = new THREE.Group();
    group.name = 'chunk' + k;
    const rng = mulberry32((L.seed * 7919 + k * 104729) >>> 0);

    group.add(this.buildRoad(s0, s1));
    this.buildTunnels(group, s0, s1);
    this.buildPillars(group, s0, s1);
    this.buildHazards(group, s0, s1);
    this.buildScenery(group, s0, s1, rng);
    this.buildSetPieces(group, s0, s1);
    this.root.add(group);
    return { group, s0, s1 };
  }

  // ---------------- road deck, barriers, fascia ----------------
  buildRoad(s0, s1) {
    const pos = [], nor = [], uv = [], road = [], idx = [];
    const bPos = [], bNor = [], bUv = [], bIdx = [];
    const fPos = [], fNor = [], fUv = [], fIdx = [];
    const uPos = [], uNor = [], uIdx = [];
    const F = this.tmp;
    const rows = [];
    for (let s = s0; s <= s1 + 0.001; s += ROW) rows.push(Math.min(s, s1));
    if (rows[rows.length - 1] < s1) rows.push(s1);
    const quad = (I, a) => { I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); };

    rows.forEach((s, r) => {
      frameAt(this.L, s, F);
      const w = F.half + SHOULDER;
      const y = F.pos.y;
      const P = (x, dy) => [F.pos.x + F.right.x * x, y + dy, F.pos.z + F.right.z * x];
      // deck top
      pos.push(...P(-w, 0), ...P(w, 0));
      nor.push(0, 1, 0, 0, 1, 0);
      uv.push(0, 0, 1, 0);
      road.push(-SHOULDER, F.lanes, s, 2 * F.half + SHOULDER, F.lanes, s);
      // barriers: inner face, top (texture barrier) per side; outer fascia (concrete side)
      const H = this.barrierHeight(s);
      for (const side of [-1, 1]) {
        const xi = side * w, xo = side * (w + BW);
        const n = [-side * F.right.x, 0, -side * F.right.z];
        const v = s / 6;
        bPos.push(...P(xi, 0), ...P(xi, H)); bNor.push(...n, ...n); bUv.push(0, v, 0.55, v);
        bPos.push(...P(xi, H), ...P(xo, H)); bNor.push(0, 1, 0, 0, 1, 0); bUv.push(0.55, v, 0.75, v);
        const no = [side * F.right.x, 0, side * F.right.z];
        fPos.push(...P(xo, H), ...P(xo, -DECK_T)); fNor.push(...no, ...no); fUv.push(0, v, 1, v);
      }
      uPos.push(...P(-w - BW, -DECK_T), ...P(w + BW, -DECK_T)); uNor.push(0, -1, 0, 0, -1, 0);
      if (r > 0) {
        quad(idx, (r - 1) * 2);
        // 4 strips (left inner, left top, right inner, right top) each 2 verts per row
        for (let st = 0; st < 4; st++) {
          const a = (r - 1) * 8 + st * 2, b = r * 8 + st * 2;
          bIdx.push(a, b, a + 1, a + 1, b, b + 1);
        }
        for (let st = 0; st < 2; st++) {
          const a = (r - 1) * 4 + st * 2, b = r * 4 + st * 2;
          fIdx.push(a, b, a + 1, a + 1, b, b + 1);
        }
        uIdx.push((r - 1) * 2, (r - 1) * 2 + 1, r * 2, r * 2, (r - 1) * 2 + 1, r * 2 + 1);
      }
    });

    const g = new THREE.Group();
    const mk = (P, N, U, I, mat, extra) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      if (U) geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      if (extra) geo.setAttribute('aRoad', new THREE.Float32BufferAttribute(extra, 3));
      geo.setIndex(I);
      // the index order above produces consistent winding per strip; render both sides for safety
      const m = new THREE.Mesh(geo, mat);
      m.userData.ownGeo = true;
      m.receiveShadow = true;
      m.castShadow = mat !== this.roadMat;
      g.add(m);
      return m;
    };
    mk(pos, nor, uv, idx, this.roadMat, road);
    mk(bPos, bNor, bUv, bIdx, this.mats.barrier);
    mk(fPos, fNor, fUv, fIdx, this.mats.side);
    mk(uPos, uNor, null, uIdx, this.mats.under);
    // Strip winding differs per side; double-side the vertical pieces.
    this.mats.barrier.side = THREE.DoubleSide;
    this.mats.side.side = THREE.DoubleSide;
    this.mats.under.side = THREE.DoubleSide;
    this.roadMat.side = THREE.DoubleSide;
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
        const w = F.half + SHOULDER + BW;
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
      roof.material.side = THREE.DoubleSide;
      roof.userData.ownGeo = true;
      roof.castShadow = true;
      roof.receiveShadow = true;
      group.add(roof);
      // portal faces at the tunnel mouths
      for (const edge of [sc.s0, sc.s1]) {
        if (edge < s0 || edge > s1) continue;
        frameAt(this.L, edge, F);
        const w = F.half + SHOULDER + BW + 0.6;
        const portal = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, TUNNEL_H + 0.7 - TUNNEL_H + 1.4), this.mats.pillar);
        portal.userData.ownGeo = true;
        portal.position.copy(F.pos).addScaledVector(new THREE.Vector3(0, 1, 0), TUNNEL_H + 0.35 - 0.7);
        portal.rotation.y = F.heading;
        portal.material.side = THREE.DoubleSide;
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
      const xs = F.half > 6 ? [-F.half * 0.55, F.half * 0.55] : [0];
      for (const x of xs) list.push({ x: F.pos.x + F.right.x * x, z: F.pos.z + F.right.z * x, h, yaw: F.heading, top: F.pos.y - DECK_T });
      // cross beam
      list.push({ x: F.pos.x, z: F.pos.z, h: 1.1, yaw: F.heading, top: F.pos.y - DECK_T, beam: F.half * 2 + 1 });
    }
    if (!list.length) return;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const im = new THREE.InstancedMesh(geo, this.mats.pillar, list.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), T = new THREE.Vector3();
    list.forEach((p, i) => {
      Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
      if (p.beam) { S.set(p.beam, p.h, 1.6); T.set(p.x, p.top - p.h / 2, p.z); }
      else { S.set(2.2, p.h, 1.7); T.set(p.x, p.top - p.h / 2, p.z); }
      im.setMatrixAt(i, M.compose(T, Q, S));
    });
    im.castShadow = true;
    im.receiveShadow = true;
    group.add(im);
  }

  // ---------------- hazards ----------------
  buildHazards(group, s0, s1) {
    const A = this.assets.models;
    const F = this.tmp;
    for (const hz of this.L.hazards) {
      if (hz.s < s0 || hz.s >= s1) continue;
      frameAt(this.L, hz.s, F);
      const p = F.pos.clone().addScaledVector(F.right, hz.x);
      let obj;
      if (hz.type === 'hole') {
        obj = new THREE.Mesh(this.holeGeo || (this.holeGeo = new THREE.PlaneGeometry(3.4, 2.8)), this.mats.hole);
        obj.rotation.set(-Math.PI / 2, 0, F.heading + hz.rot);
        obj.position.copy(p).y += 0.03;
        obj.receiveShadow = true;
      } else {
        obj = new THREE.Group();
        const car = A[hz.model].clone(true);
        car.rotation.y = hz.rot;
        obj.add(car);
        if (hz.type === 'ramp') {
          // broken highway slab leaned onto the wreck = jump
          const slab = new THREE.Mesh(this.slabGeo || (this.slabGeo = new THREE.BoxGeometry(2.3, 0.28, 6.4)), this.mats.slab);
          const rise = hz.model === 'car_suv' ? 1.75 : 1.25;
          const ang = Math.atan2(rise, 5.6);
          slab.rotation.x = -ang;
          slab.position.set(0, rise / 2 + 0.05, -2.6);
          slab.castShadow = slab.receiveShadow = true;
          obj.add(slab);
          hz.rise = rise;
        }
        obj.position.copy(p);
        obj.rotation.y = F.heading;
      }
      obj.userData.hazard = hz;
      hz.obj = obj;
      group.add(obj);
    }
  }

  // ---------------- scenery ----------------
  buildScenery(group, s0, s1, rng) {
    const A = this.assets.models;
    const F = this.tmp;
    const palms = [], trees = [], ferns = [[], [], [], []], deckFerns = [[], [], [], []], blds = [];
    const up = new THREE.Vector3(0, 1, 0);
    const M = (x, y, z, yaw, s) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, yaw), new THREE.Vector3(s, s, s));
    const inTunnel = (s) => this.L.sections.some((sc) => sc.type === SEC.TUNNEL && s > sc.s0 - 4 && s < sc.s1 + 4);

    for (let s = s0; s < s1; s += 4) {
      frameAt(this.L, s, F);
      const elevated = F.pos.y > GROUND_Y + 3;
      for (const side of [-1, 1]) {
        // ground-level jungle under and beside the freeway
        if (rng.chance(0.34)) {
          const d = F.half + rng.range(6, 55);
          const p = F.pos.clone().addScaledVector(F.right, side * d);
          if (!elevated && d < F.half + 8) continue;
          palms.push(M(p.x, GROUND_Y, p.z, rng.range(0, 6.28), rng.range(1.1, 1.6)));
        }
        if (rng.chance(0.12)) {
          const p = F.pos.clone().addScaledVector(F.right, side * (F.half + rng.range(10, 50)));
          trees.push(M(p.x, GROUND_Y, p.z, rng.range(0, 6.28), rng.range(1.6, 2.6)));
        }
        if (rng.chance(0.4)) {
          const p = F.pos.clone().addScaledVector(F.right, side * (F.half + rng.range(3, 40)));
          ferns[rng.int(0, 3)].push(M(p.x, GROUND_Y, p.z, rng.range(0, 6.28), rng.range(2, 4)));
        }
        // overgrowth creeping over the deck edge
        if (!inTunnel(s) && rng.chance(0.3)) {
          const p = F.pos.clone().addScaledVector(F.right, side * (F.half + SHOULDER * 0.4 + rng.range(-0.2, 0.15)));
          deckFerns[rng.int(0, 3)].push(M(p.x, F.pos.y, p.z, rng.range(0, 6.28), rng.range(0.9, 1.6)));
        }
      }
      // buildings: tall ones on the right (away from the camera), low ones on the left
      if (s % 20 === 0 && rng.chance(0.5)) {
        const side = rng.chance(0.65) ? 1 : -1;
        const w = rng.range(14, 30), dpt = rng.range(12, 26);
        const d = F.half + 14 + w / 2 + rng.range(0, 40);
        const maxH = side > 0 ? rng.range(14, 44) : rng.range(6, 13);
        const p = F.pos.clone().addScaledVector(F.right, side * d);
        blds.push({ p, w, d: dpt, h: maxH, yaw: F.heading + rng.range(-0.3, 0.3), mat: rng.int(0, 3), tank: rng.chance(0.35) });
      }
    }

    const addInst = (src, mats) => { if (mats.length) group.add(instanceScene(src, mats)); };
    addInst(A.palm, palms);
    addInst(A.moss_tree, trees);
    const fernKeys = ['fern_1', 'fern_2', 'fern_1_002', 'fern_2_002'];
    fernKeys.forEach((k, i) => { addInst(A[k], ferns[i]); addInst(A[k], deckFerns[i]); });
    for (const b of blds) group.add(this.building(b, rng));
  }

  building(b, rng) {
    const g = new THREE.Group();
    const mat = b.mat < 3 ? this.mats.facades[b.mat] : this.mats.plain;
    const geo = new THREE.BoxGeometry(b.w, b.h, b.d);
    // scale facade UVs to real size so windows keep their proportions (~12 m per texture repeat)
    const uv = geo.attributes.uv;
    const nrm = geo.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(nrm.getX(i)) > 0.5 ? b.d : b.w;
      const isTop = Math.abs(nrm.getY(i)) > 0.5;
      uv.setXY(i, uv.getX(i) * (isTop ? 1 : ax / 12), uv.getY(i) * (isTop ? 1 : b.h / 15));
    }
    const box = new THREE.Mesh(geo, [mat, mat, this.mats.roofTop, this.mats.roofTop, mat, mat]);
    box.userData.ownGeo = true;
    box.position.set(0, b.h / 2, 0);
    box.castShadow = box.receiveShadow = true;
    g.add(box);
    if (b.tank) {
      // REF water tower: wood barrel on legs with the painted roof
      const t = new THREE.Group();
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 3.6, 14, 1, true), this.mats.wood);
      barrel.position.y = 3.8;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.5, 1.6, 14), this.mats.tankRoof);
      roof.position.y = 6.4;
      t.add(barrel, roof);
      for (let i = 0; i < 4; i++) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2, 0.2), this.mats.metal);
        leg.position.set(Math.cos(i * 1.57 + 0.78) * 1.6, 1, Math.sin(i * 1.57 + 0.78) * 1.6);
        t.add(leg);
      }
      t.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.userData.ownGeo = true; } });
      t.position.set(rng.range(-b.w / 4, b.w / 4), b.h, rng.range(-b.d / 4, b.d / 4));
      g.add(t);
    }
    g.position.set(b.p.x, GROUND_Y, b.p.z);
    g.rotation.y = b.yaw;
    return g;
  }

  buildSetPieces(group, s0, s1) {
    const L = this.L;
    const F = this.tmp;
    // Exit 26 gantry over the off-ramp split
    const gs = L.rampDownS - 45;
    if (gs >= s0 && gs < s1) {
      frameAt(L, gs, F);
      const g = new THREE.Group();
      const w = F.half + SHOULDER + BW;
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
    // REF interchange loop beside the street-level end of the off-ramp
    const es = L.exitS;
    if (es >= s0 && es < s1 && this.assets.models.interchange) {
      frameAt(L, es, F);
      const ic = this.assets.models.interchange.clone(true);
      ic.position.copy(F.pos).addScaledVector(F.right, 48);
      ic.position.y = GROUND_Y - 0.4;
      ic.rotation.y = F.heading + Math.PI / 2;
      group.add(ic);
    }
  }
}

function smooth01(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

/** Turn every mesh in a glTF scene into an InstancedMesh placed at the given matrices. */
export function instanceScene(src, matrices) {
  const g = new THREE.Group();
  src.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  src.traverse((o) => {
    if (!o.isMesh) return;
    const local = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const im = new THREE.InstancedMesh(o.geometry, o.material, matrices.length);
    const M = new THREE.Matrix4();
    matrices.forEach((m, i) => im.setMatrixAt(i, M.multiplyMatrices(m, local)));
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    g.add(im);
  });
  return g;
}
