import * as THREE from 'three';

const MAX = 1800; // segments kept on the road before the oldest are reused
const HALF_W = 0.14; // half the mark width, metres (wider than a real tyre so it reads from the chase camera)
const STEP = 0.3; // metres between points along a mark

/** Rubber left on the road: one dark ribbon per tyre, fading with how hard it slid. */
export class Skids {
  constructor(scene) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(MAX * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(MAX * 4 * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const idx = new Uint32Array(MAX * 6);
    for (let i = 0; i < MAX; i++) {
      const v = i * 4;
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    this.geo = g;
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.tracks = [{ last: null, a: 0 }, { last: null, a: 0 }];
    this.next = 0;
    this.count = 0;
    this.side = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
  }

  clear() {
    this.next = 0;
    this.count = 0;
    this.geo.setDrawRange(0, 0);
    for (const t of this.tracks) t.last = null;
  }

  /** Lift a tyre off the road (jump, fall): the next mark starts fresh. */
  lift(i) { this.tracks[i].last = null; }

  /** Tyre i is sliding at p with strength k (0..1). */
  add(i, p, k) {
    const t = this.tracks[i];
    const a = Math.min(0.85, 0.25 + 0.6 * k);
    if (!t.last) { t.last = p.clone(); t.a = a; return; }
    const d = t.last.distanceTo(p);
    if (d < STEP) return;
    if (d > 4) { t.last.copy(p); t.a = a; return; } // teleport or respawn: don't streak across
    this.side.subVectors(p, t.last).cross(this.up).normalize().multiplyScalar(HALF_W);
    const s = this.next, P = this.pos.array, C = this.col.array;
    const put = (v, q, sign, alpha) => {
      P[v * 3] = q.x + this.side.x * sign; P[v * 3 + 1] = q.y; P[v * 3 + 2] = q.z + this.side.z * sign;
      C[v * 4] = 0.006; C[v * 4 + 1] = 0.0055; C[v * 4 + 2] = 0.005; C[v * 4 + 3] = alpha; // linear: near-black rubber
    };
    put(s * 4, t.last, -1, t.a);
    put(s * 4 + 1, t.last, 1, t.a);
    put(s * 4 + 2, p, -1, a);
    put(s * 4 + 3, p, 1, a);
    this.pos.addUpdateRange(s * 12, 12);
    this.col.addUpdateRange(s * 16, 16);
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
    this.next = (s + 1) % MAX;
    this.count = Math.min(MAX, this.count + 1);
    this.geo.setDrawRange(0, this.count * 6);
    t.last.copy(p);
    t.a = a;
  }
}
