// The rider gone limp: a small ragdoll that takes over the courier's skeleton for a fall. Joints are points in the
// world joined by stiff links (Verlet), started from the pose and speed they had on the bike; each frame the bones are
// turned to follow them. Player.updateFall runs it, and gives the bones back to the riding pose after.
import * as THREE from 'three';

const STEP = 1 / 120; // s
const PASSES = 8; // times the links are pulled tight each step
const DRAG_BODY = 0.15, DRAG_LIMB = 1.5; // 1/s of speed lost to the air: the light ends trail behind the falling body
const LEASH = 1.7, LEASH_PULL = 0.12; // m the hips may stray level from where the fall is (so walls and holes hold them too), share pulled back a step
const SKIN = 0.12; // m the joints stop above the ground
const GRIP = 0.12, BOUNCE = 0.3; // share of its slide a joint loses each step on the ground, and of its fall it keeps
const START_UP = 0.7, START_SPIN = 3.2; // m/s up off the seat, rad/s head over heels as they part from the bike
const BLAST_SPIN = 8, BLAST_LOOSE = 3.5; // rad/s and m/s (each joint its own way) the explosion adds

const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), m1 = new THREE.Matrix4(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();

/** The turn of a body part, from which way its left and its up point. */
function facing(left, up, out) {
  const x = v1.copy(left).normalize(), z = v2.crossVectors(x, up).normalize(), y = v3.crossVectors(z, x);
  return out.setFromRotationMatrix(m1.makeBasis(x, y, z));
}

const FPS = 12; // the limbs' pose is taken this many times a second and held between, like all the rider's moves (RIDER_FPS); the fall itself runs smooth

export class Ragdoll {
  /** r: Player.rig, already posed (world matrices up to date). vel: the bike's speed (m/s, world). side: the way they roll. */
  constructor(r, courier, vel, right) {
    this.r = r;
    this.courier = courier;
    courier.frustumCulled = false; // (its bounds stay with the bike)
    this.pelvisQ = r.pelvis.quaternion.clone();
    this.right = right.clone();
    const L = r.legs[0].side > 0 ? 0 : 1, A = r.arms[0].side > 0 ? 0 : 1;
    this.legs = [r.legs[L], r.legs[1 - L]]; this.arms = [r.arms[A], r.arms[1 - A]]; // left first
    const at = (b) => b.getWorldPosition(new THREE.Vector3());
    const P = (p, drag) => ({ p, o: p.clone(), drag });
    const head = at(r.head).addScaledVector(v1.copy(at(r.head)).sub(at(r.neck)).normalize(), 0.14);
    const p = this.p = {
      waist: P(at(r.ribcage), DRAG_BODY), neck: P(at(r.neck), DRAG_BODY), head: P(head, DRAG_BODY),
      hip0: P(at(this.legs[0].thigh), DRAG_BODY), hip1: P(at(this.legs[1].thigh), DRAG_BODY), sho0: P(at(this.arms[0].arm), DRAG_BODY), sho1: P(at(this.arms[1].arm), DRAG_BODY),
    };
    for (const i of [0, 1]) {
      p[`knee${i}`] = P(at(this.legs[i].shin), DRAG_LIMB * 0.5); p[`foot${i}`] = P(at(this.legs[i].foot), DRAG_LIMB);
      p[`elb${i}`] = P(at(this.arms[i].fore), DRAG_LIMB * 0.5); p[`hand${i}`] = P(at(this.arms[i].hand), DRAG_LIMB);
    }
    this.all = Object.values(p);
    // links: [a, b, length, stiffness, 'min' when they only push apart]
    const K = this.links = [];
    const link = (a, b, k = 1) => K.push([p[a], p[b], p[a].p.distanceTo(p[b].p), k, false]);
    const apart = (a, b, d) => K.push([p[a], p[b], d, 0.6, true]);
    for (const [a, b] of [['hip0', 'hip1'], ['hip0', 'waist'], ['hip1', 'waist'], ['waist', 'neck'], ['waist', 'sho0'], ['waist', 'sho1'], ['sho0', 'sho1'], ['neck', 'sho0'], ['neck', 'sho1'], ['neck', 'head']]) link(a, b);
    const len = (a, b) => p[a].p.distanceTo(p[b].p);
    apart('head', 'waist', len('neck', 'waist') + len('neck', 'head') * 0.55); // the neck only nods so far
    for (const i of [0, 1]) {
      link(`hip${i}`, `knee${i}`); link(`knee${i}`, `foot${i}`); link(`sho${i}`, `elb${i}`); link(`elb${i}`, `hand${i}`);
      const leg = len(`hip${i}`, `knee${i}`) + len(`knee${i}`, `foot${i}`), arm = len(`sho${i}`, `elb${i}`) + len(`elb${i}`, `hand${i}`), back = len('waist', `hip${i}`) + len('waist', `sho${i}`);
      apart(`hip${i}`, `foot${i}`, leg * 0.5); apart(`sho${i}`, `hand${i}`, arm * 0.45); // knees and elbows don't fold flat
      apart(`hip${i}`, `sho${i}`, back * 0.72); apart(`hip${i}`, `sho${1 - i}`, back * 0.78); // nor does the back, or twist right round
      apart(`knee${i}`, 'waist', 0.32); apart(`hand${i}`, 'waist', 0.25); apart(`elb${i}`, 'waist', 0.25);
    }
    apart('knee0', 'knee1', 0.2); apart('foot0', 'foot1', 0.18);
    // the bones as they start, to turn from
    const w = (b) => b.getWorldQuaternion(new THREE.Quaternion());
    this.q0 = { pelvis: w(r.pelvis), chest: w(r.ribcage), hipsF: this.hips(new THREE.Quaternion()).invert(), chestF: this.chest(new THREE.Quaternion()).invert() };
    this.limbs = [];
    const limb = (bone, a, b, under) => { const l = { bone, a: p[a], b: p[b], q: w(bone), dir: p[b].p.clone().sub(p[a].p).normalize(), under, d: new THREE.Quaternion() }; this.limbs.push(l); return l; };
    limb(r.neck, 'neck', 'head', 'chest');
    for (const i of [0, 1]) {
      limb(this.legs[i].shin, `knee${i}`, `foot${i}`, limb(this.legs[i].thigh, `hip${i}`, `knee${i}`, 'hips'));
      limb(this.arms[i].fore, `elb${i}`, `hand${i}`, limb(this.arms[i].arm, `sho${i}`, `elb${i}`, 'chest'));
    }
    this.hipMid = p.hip0.p.clone().add(p.hip1.p).multiplyScalar(0.5);
    this.pelvisOff = at(r.pelvis).sub(this.hipMid);
    this.dh = new THREE.Quaternion(); this.dc = new THREE.Quaternion();
    this.kick(v1.copy(vel).addScaledVector(UP, START_UP).clone(), START_SPIN, 0.8, true);
  }

  hips(q) { const p = this.p; return facing(p.hip0.p.clone().sub(p.hip1.p), p.waist.p.clone().multiplyScalar(2).sub(p.hip0.p).sub(p.hip1.p), q); }
  chest(q) { const p = this.p; return facing(p.sho0.p.clone().sub(p.sho1.p), p.neck.p.clone().sub(p.waist.p), q); }

  /** The rider's middle: what the camera watches. */
  get at() { return this.p.waist.p; }

  /** Throw them: vel (m/s) all over, spin head over heels about their middle, loose (m/s) each joint its own way. fresh: whatever speed they had is gone. */
  kick(vel, spin, loose, fresh = false) {
    const mid = this.at.clone(), axis = this.right.clone().multiplyScalar(-spin).addScaledVector(UP, (Math.random() - 0.5) * spin);
    for (const a of this.all) {
      const v = axis.clone().cross(a.p.clone().sub(mid)).add(vel);
      v.x += (Math.random() - 0.5) * 2 * loose; v.y += (Math.random() - 0.5) * 2 * loose; v.z += (Math.random() - 0.5) * 2 * loose;
      if (fresh) a.o.copy(a.p);
      a.o.addScaledVector(v, -STEP);
    }
  }

  blast(vel) { this.kick(vel, BLAST_SPIN, BLAST_LOOSE, true); this.held = 1; }

  /** x, z: where the fall is; floor: the ground under it (m); g: m/s². */
  update(dt, x, z, floor, g) {
    this.acc = Math.min(0.1, (this.acc || 0) + dt);
    for (; this.acc >= STEP; this.acc -= STEP) {
      const mid = this.at, dx = x - mid.x, dz = z - mid.z, d = Math.hypot(dx, dz), pull = d > LEASH ? (d - LEASH) / d * LEASH_PULL : 0;
      for (const a of this.all) {
        const { p, o } = a, k = 1 - a.drag * STEP;
        const vx = (p.x - o.x) * k, vy = (p.y - o.y) * k, vz = (p.z - o.z) * k;
        o.copy(p);
        p.x += vx; p.y += vy - g * STEP * STEP; p.z += vz;
        // (carried back whole, speed and all, so the leash doesn't fling them)
        p.x += dx * pull; p.z += dz * pull; o.x += dx * pull * 0.7; o.z += dz * pull * 0.7;
      }
      for (let n = 0; n < PASSES; n++) for (const [a, b, len, k, min] of this.links) {
        const ex = b.p.x - a.p.x, ey = b.p.y - a.p.y, ez = b.p.z - a.p.z, e = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1e-6;
        if (min && e >= len) continue;
        const c = (e - len) / e * 0.5 * k;
        a.p.x += ex * c; a.p.y += ey * c; a.p.z += ez * c;
        b.p.x -= ex * c; b.p.y -= ey * c; b.p.z -= ez * c;
      }
      for (const { p, o } of this.all) if (p.y < floor + SKIN) {
        const vy = p.y - o.y;
        p.y = floor + SKIN;
        o.y = p.y + Math.min(0, vy) * BOUNCE;
        o.x += (p.x - o.x) * GRIP; o.z += (p.z - o.z) * GRIP;
      }
    }
    this.held = (this.held ?? 1) + dt;
    if (this.held >= 1 / FPS) { this.held %= 1 / FPS; this.take(); }
    this.pose();
  }

  /** Set a bone's turn in the world. */
  turn(bone, q) {
    bone.parent.updateWorldMatrix(true, false);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(q2).invert().multiply(q));
    bone.updateWorldMatrix(false, false);
  }

  /** Hold the turn of every part as the joints are now: hips, then chest, then each limb swung from where the part above carried it. */
  take() {
    this.hips(this.dh).multiply(this.q0.hipsF);
    this.chest(this.dc).multiply(this.q0.chestF);
    for (const l of this.limbs) {
      const base = l.under === 'hips' ? this.dh : l.under === 'chest' ? this.dc : l.under.d;
      const was = v1.copy(l.dir).applyQuaternion(base), now = v2.copy(l.b.p).sub(l.a.p).normalize();
      l.d.setFromUnitVectors(was, now).multiply(base);
    }
  }

  /** The held pose onto the bones, at where the hips have got to. */
  pose() {
    const r = this.r, p = this.p;
    const at = p.hip0.p.clone().add(p.hip1.p).multiplyScalar(0.5).add(this.pelvisOff.clone().applyQuaternion(this.dh));
    r.pelvis.parent.updateWorldMatrix(true, false);
    r.pelvis.position.copy(r.pelvis.parent.worldToLocal(at));
    this.turn(r.pelvis, q1.copy(this.dh).multiply(this.q0.pelvis));
    this.turn(r.ribcage, q1.copy(this.dc).multiply(this.q0.chest));
    for (const l of this.limbs) this.turn(l.bone, q1.copy(l.d).multiply(l.q));
    r.pelvis.updateWorldMatrix(false, true);
  }

  /** Give the skeleton back (Player.ride sets every other bone itself). */
  end() {
    this.r.pelvis.quaternion.copy(this.pelvisQ);
    this.courier.frustumCulled = true;
  }
}
