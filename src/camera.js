// The camera rig: a low chase view tilted down the road, a first-person handlebar view inside
// tunnels (blended in and out), the closing shot over the off-ramp, and screen shake.
import * as THREE from 'three';
import { frameAt, SHOULDER } from './track.js';

// Low, close chase angle: tilted forward so the view runs down the highway ahead of the courier.
// Third-person defaults (metres and degrees). The in-game Camera panel overrides them (settings.cam).
export const CAM_DEFAULTS = { dist: 10.5, pull: 0.21, height: 13, swing: 0, fov: 49, ahead: 6.5, right: 0 };
export const CAM_VERSION = 4; // bump to put everyone's saved camera back to CAM_DEFAULTS
// Handlebar view framed like REF/FPV.png: the eye sits behind and above the bars, so both
// gloved hands sit on the grips in the lower corners, the phone stands in the middle and the
// road runs out to a horizon near the top. eye is in the bike's own space (+z forward).
// near clips away the rider's own back and neck right under the eye, leaving the arms and bars.
// Portrait screens tilt up (pitchTall) so the road keeps the top of a tall screen.
const FPV_ROLL = 0.8; // share of the bike's lean the first-person view rolls with
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const FPV = { eye: new THREE.Vector3(0.02, 1.72, -0.14), // x on the bike's centre line (seat, frame and bars sit at 0..0.02)
   pitch: -0.333, pitchTall: -0.173, fov: 64, near: 0.36 }; // 5° higher than first tuned (-0.42, -0.26)
const BLEND_TIME = 0.6;
const BLEND_OUT = 0.45;
const OUTRO_BLEND = 2.4; // seconds to lift into the closing shot
const OUTRO = { elev: 44, dist: 92, fov: 36 }; // lifting back out of first person after a tunnel is quicker, so the open sky is behind you sooner

// A fall: the camera closes in on the rider and follows them down, .back m behind and .up m over them, creeping in to .near of that
const FALL_CAM = { up: 2.6, back: 6, near: 0.8, t: 0.3, zoom: 0.8 }; // m, m, share, s to swing there; at the blast it holds still outside the fire and zooms in to .zoom of its angle
// ...and with the rider still down after .at s, it draws slowly back to .dist m from them, over .t s, on the clearest line
const FALL_WIDE = { at: 4, dist: 97, t: 4 };
const WIDE_VIEWS = [[180, 32], [215, 38], [145, 38], [245, 45], [115, 45], [180, 58], [225, 62], [135, 62], [265, 24], [95, 24], [235, 26], [125, 26], [285, 32], [75, 32], [200, 20], [160, 20], [320, 30], [40, 30]]; // deg round from straight ahead (left is less than 180), deg up: best liked first
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Isometric "drone" camera that follows the courier and can swoop down into the handlebar POV
 * (REF POV camera from 010_anim.blend) for tunnels and narrow sections.
 */
export class CameraRig {
  constructor(aspect) {
    this.iso = { ...CAM_DEFAULTS };
    this.cam = new THREE.PerspectiveCamera(this.iso.fov, aspect, 0.5, 1200);
    this.mode = 'iso';
    this.k = 0; // 0 = iso, 1 = fpv
    this.o = 0; // 0..1 into the closing shot over the off-ramp
    this.outro = null; // { x, y, z, heading } of the exit loop while the closing shot plays
    this.outroPos = new THREE.Vector3();
    this.outroLook = new THREE.Vector3();
    this.outroQ = new THREE.Quaternion();
    this.yaw = null;
    this.shake = 0;
    this.F = {};
    this.isoPos = new THREE.Vector3();
    this.isoQ = new THREE.Quaternion();
    this.fpvPos = new THREE.Vector3();
    this.fpvQ = new THREE.Quaternion();
    this.look = new THREE.Vector3();
    this.m = new THREE.Matrix4();
    this.up = new THREE.Vector3(0, 1, 0);
    this.flip = new THREE.Quaternion();
    this.fpv = FPV;
  }

  resize(aspect) {
    this.cam.aspect = aspect;
    // keep the iso framing readable on portrait phones
    this.distScale = aspect < 1 ? 1.25 + (1 - aspect) * 0.6 : 1;
    this.cam.updateProjectionMatrix();
  }

  setMode(mode) { this.mode = mode; }

  snap(L, P) {
    this.yaw = null;
    this.k = this.mode === 'fpv' ? 1 : 0;
    this.update(0.016, L, P, true);
  }

  /** Try one of the ways to draw back from a fallen rider (one a frame): the least hidden is kept (a direction, world). */
  tryView(L, rider) {
    const W = this.wide, view = WIDE_VIEWS[W.i];
    if (!view) return;
    const a = this.yaw + THREE.MathUtils.degToRad(view[0]), e = THREE.MathUtils.degToRad(view[1]);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    const hidden = (L.hides?.(rider, dir, FALL_WIDE.dist) ?? 0) + W.i * 0.1;
    if (hidden < W.least) { W.least = hidden; W.dir = dir; }
    W.i++;
  }

  update(dt, L, P, instant = false) {
    const falling = !!P.falling && !this.outro;
    this.fall = falling ? Math.min(1, (this.fall || 0) + dt / FALL_CAM.t) : 0; // (back on the road it cuts)
    const target = this.mode === 'fpv' && !falling ? 1 : 0; // (first person can't show the fall)
    const step = dt / (target > this.k ? BLEND_TIME : BLEND_OUT);
    this.k = instant ? target : this.k + THREE.MathUtils.clamp(target - this.k, -step, step);
    const e = ease(this.k);

    // ---- iso pose: rotate with the road (looking a bit ahead), smoothed ----
    const ahead = frameAt(L, P.s + 18 + P.v * 0.4, this.F);
    let wantYaw = ahead.heading;
    if (this.yaw === null) this.yaw = wantYaw;
    this.yaw += (wantYaw - this.yaw) * Math.min(1, dt * 1.1);
    const I = this.iso;
    const elev = THREE.MathUtils.degToRad(I.height);
    const az = this.yaw + Math.PI - THREE.MathUtils.degToRad(I.swing); // behind, swung to the left of the courier
    const dist = (I.dist + P.v * I.pull) * (this.distScale || 1);
    const off = new THREE.Vector3(Math.sin(az) * Math.cos(elev), Math.sin(elev), Math.cos(az) * Math.cos(elev)).multiplyScalar(dist);
    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    // aim ahead of the courier so more of the road shows, but keep them in the lower-middle of the frame
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    this.look.copy(P.anchor || P.root.position).addScaledVector(fwd, I.ahead + Math.min(P.v, 50) * 0.08).addScaledVector(right, I.right);
    this.look.y -= 0.3;
    this.isoPos.copy(this.look).add(off);
    if (this.fall > 0) {
      const f = ease(this.fall), at = this.fallAt || (this.fallAt = new THREE.Vector3()), rider = P.doll ? P.doll.at : P.root.position;
      const fl = P.falling, zoom = Math.max(FALL_CAM.near, 1 - fl.t * 0.15) * Math.sqrt(this.distScale || 1);
      // down a hole it comes down through the hole after them, not through the road behind it
      let back = FALL_CAM.back * zoom;
      if (fl.src?.xc !== undefined) back = Math.min(back, Math.max(2.5, P.s - fl.src.s0 - 0.8));
      const up = FALL_CAM.up * zoom + (FALL_CAM.back * zoom - back) * 0.8;
      // (and never from inside a building)
      for (let i = 0; i < 5; i++, back *= 0.65) {
        at.copy(rider).addScaledVector(fwd, -back).y += up;
        const b = L.blockAt?.(at.x, at.z, 0.8);
        if (!b || at.y > b.top + 0.8) break;
      }
      if (fl.boom === undefined || !this.boomAt) this.boomAt = (this.boomAt || new THREE.Vector3()).copy(at);
      const wide = fl.boom === undefined ? 0 : ease(THREE.MathUtils.clamp((fl.t - FALL_WIDE.at) / FALL_WIDE.t, 0, 1)); // (0 to 1, slow at both ends)
      this.isoPos.lerp(this.boomAt, f);
      if (fl.t < FALL_WIDE.at - 1) this.wide = null;
      else if (fl.boom !== undefined) {
        // (once they've come to rest)
        this.wide ||= { i: 0, least: Infinity, dir: null };
        this.tryView(L, rider);
        if (wide > 0) {
          // round onto the clear line first, close in, then straight back along it, so it doesn't cut through a deck on the way
          const k = (fl.t - FALL_WIDE.at) / FALL_WIDE.t, off = this.isoPos.clone().sub(rider), near = off.length();
          off.normalize().lerp(this.wide.dir, THREE.MathUtils.smoothstep(k, 0, 0.3)).normalize();
          this.isoPos.copy(rider).addScaledVector(off, THREE.MathUtils.lerp(near, FALL_WIDE.dist * Math.sqrt(this.distScale || 1), wide));
        }
      }
      this.fallWide = wide;
      this.look.lerp(rider, f).y -= 0.6 * f; // (a little under them, so the bike and its blast are in the picture)
    }
    this.m.lookAt(this.isoPos, this.look, this.up);
    this.isoQ.setFromRotationMatrix(this.m);

    // ---- fpv pose: over the rider's shoulders, looking past the bars ----
    // the eye rides on the bike's body, so it rises and tips back with a wheelie
    const body = P.body || P.root;
    body.updateWorldMatrix(true, false);
    this.fpvPos.copy(this.fpv.eye);
    // and swings out with the lean (about the lean pivot), rolling with it, so the bars stay in view
    const lean = P.lean ? P.lean.rotation.z * FPV_ROLL : 0;
    if (P.lean) this.fpvPos.sub(P.lean.position).applyAxisAngle(Z_AXIS, lean).add(P.lean.position);
    body.localToWorld(this.fpvPos);
    // keep the eye inside the barriers when scraping a wall
    const Fp = frameAt(L, P.s, this.Fp || (this.Fp = {}));
    const lat = (this.fpvPos.x - Fp.pos.x) * Fp.right.x + (this.fpvPos.z - Fp.pos.z) * Fp.right.z;
    const lim = Fp.half + SHOULDER - 0.35;
    if (Math.abs(lat) > lim) this.fpvPos.addScaledVector(Fp.right, Math.sign(lat) * lim - lat);
    // aim from the bike frame so the view doesn't swing with the bars; roll a little with the lean
    const bikeYaw = P.root.rotation.y;
    const roll = lean;
    const tall = THREE.MathUtils.clamp(1.5 - (this.cam.aspect || 1.6), 0, 1);
    const pitch = THREE.MathUtils.lerp(this.fpv.pitch, this.fpv.pitchTall, tall) + (P.wheelie || 0);
    this.fpvQ.setFromEuler(new THREE.Euler(pitch, bikeYaw + Math.PI, -roll, 'YXZ'));
    if (P.setHeadHidden) P.setHeadHidden(e > 0.6);

    // ---- swoop between them like a camera drone ----
    const pos = this.cam.position;
    pos.lerpVectors(this.isoPos, this.fpvPos, e);
    const arc = Math.sin(Math.PI * e);
    pos.y += arc * 3.5;
    const side = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    pos.addScaledVector(side, arc * 4);
    this.cam.quaternion.slerpQuaternions(this.isoQ, this.fpvQ, e);
    // on a portrait phone widen the vertical angle so both grips still fit across the screen
    const a = this.cam.aspect || 1.6;
    const fpvFov = a >= 1.5 ? this.fpv.fov
      : Math.min(100, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.fpv.fov) / 2) * 1.5 / a)));
    this.cam.fov = THREE.MathUtils.lerp(I.fov, fpvFov, e);
    if (!(this.fall > 0)) this.fallWide = 0;
    this.fallZoom = this.fall > 0 && P.falling.boom !== undefined ? (this.fallZoom ?? 1) + (FALL_CAM.zoom + (1 - FALL_CAM.zoom) * (this.fallWide || 0) - (this.fallZoom ?? 1)) * Math.min(1, dt * 5) : 1;
    this.cam.fov *= this.fallZoom;
    this.cam.near = THREE.MathUtils.lerp(0.5, this.fpv.near, e);

    // ---- closing shot: lift away to a high, wide view of the off-ramp loop, like REF 050's
    // ISO camera, and watch the courier ride down it ----
    const oT = this.outro ? 1 : 0;
    this.o = instant ? oT : this.o + THREE.MathUtils.clamp(oT - this.o, -dt / OUTRO_BLEND, dt / OUTRO_BLEND);
    if (this.o > 0 && this.outro) {
      const V = this.outro, eo = ease(this.o);
      const f = new THREE.Vector3(Math.sin(V.heading), 0, Math.cos(V.heading));
      const r = new THREE.Vector3(-Math.cos(V.heading), 0, Math.sin(V.heading));
      // from outside the loop, a little ahead of the split, so the freeway runs across the back of the frame
      const dir = r.multiplyScalar(0.85).addScaledVector(f, 0.3).normalize();
      const elev = THREE.MathUtils.degToRad(OUTRO.elev);
      const dist = OUTRO.dist * (this.distScale || 1);
      // keep the courier in frame: aim between the loop's middle and the bike
      this.outroLook.set(V.x, V.y, V.z).lerp(P.root.position, 0.35);
      this.outroPos.set(V.x, V.y, V.z).addScaledVector(dir, Math.cos(elev) * dist);
      this.outroPos.y += Math.sin(elev) * dist;
      this.m.lookAt(this.outroPos, this.outroLook, this.up);
      this.outroQ.setFromRotationMatrix(this.m);
      pos.lerp(this.outroPos, eo);
      this.cam.quaternion.slerp(this.outroQ, eo);
      this.cam.fov = THREE.MathUtils.lerp(this.cam.fov, OUTRO.fov, eo);
    }

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2.5);
      const a = this.shake * (0.15 + 0.5 * (1 - e));
      pos.x += (Math.random() - 0.5) * a;
      pos.y += (Math.random() - 0.5) * a;
      pos.z += (Math.random() - 0.5) * a;
    }
    this.cam.updateProjectionMatrix();
    return e;
  }
}
