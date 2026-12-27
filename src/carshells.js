// The stalled traffic on every road the courier can't ride, and in the parking garages: each car a simple shell of a
// dozen flat panels wearing flat pictures of the real wreck (the owner's pick B, after plain boxes looked rough). The
// pictures, both sides, front, back and top, are taken of every model in every paint once at boot; each panel shows
// the part of them that stands where it does, so the hood, glass and roof land in the right places.
import * as THREE from 'three';
import { toonify } from './materials.js';
import { vehicleGeometry, vehicleMaterial, allCars } from './vehicles.js';

const PIC_W = 128, PIC_H = 64, PICS = 5; // px, a picture; how many each car has
const COLS = 16; // pictures across the sheet
const SLICES = 40; // the car is measured in this many slices along its length
const ROOF_H = 0.97, BODY_W = 0.985; // of its height and width: just inside the pictures' edges
const NO_HOOD = 0.74; // a nose taller than this share of the car has no hood (vans): its glass starts at the bumper, NOSE_H up
const NOSE_H = 0.56;

let material = null;
const shells = new Map(); // 'type:paint' -> { pos, nor, uv }, ready to place

/** Take every car's pictures and cut its shell (once, at boot, before anything builds or the shaders warm up). */
export function bakeShells(renderer) {
  const cars = allCars(), W = COLS * PIC_W, H = Math.ceil(cars.length * PICS / COLS) * PIC_H;
  const rt = new THREE.WebGLRenderTarget(W, H, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
  const sun = new THREE.DirectionalLight(0xfff2dd, 0.5); sun.position.set(2, 5, 3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b2a8, 3.1), sun); // near flat: the game's own light falls on the shells
  const paint = new THREE.MeshLambertMaterial({ map: vehicleMaterial().map, alphaTest: 0.5, side: THREE.DoubleSide });
  // (a render target is written in linear light: encoded here, so 8 bits are enough)
  paint.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.rgb = pow(clamp(gl_FragColor.rgb, 0.0, 1.0), vec3(1.0 / 2.2));'); };
  const mesh = new THREE.Mesh(vehicleGeometry(...cars[0]), paint); scene.add(mesh);
  const old = { t: renderer.getRenderTarget(), c: renderer.getClearColor(new THREE.Color()), a: renderer.getClearAlpha(), auto: renderer.autoClear };
  renderer.setClearColor(0, 0); renderer.autoClear = false;
  rt.scissorTest = false; renderer.setRenderTarget(rt); renderer.clear();
  let k = 0;
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), mid = new THREE.Vector3();
  const shoot = (dir, sign, up, hw, hh) => {
    const x = (k % COLS) * PIC_W, y = Math.floor(k / COLS) * PIC_H; k++;
    cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh; cam.updateProjectionMatrix();
    cam.position.copy(mid).addScaledVector(dir, 20 * sign); cam.up.copy(up); cam.lookAt(mid);
    rt.viewport.set(x, y, PIC_W, PIC_H); rt.scissor.set(x, y, PIC_W, PIC_H); rt.scissorTest = true;
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
    return [(x + 0.5) / W, (y + 0.5) / H, (PIC_W - 1) / W, (PIC_H - 1) / H];
  };
  for (const [type, p] of cars) {
    const g = mesh.geometry = vehicleGeometry(type, p), b = g.boundingBox, L = b.max.z - b.min.z, Wd = b.max.x - b.min.x, Ht = b.max.y - b.min.y;
    b.getCenter(mid);
    const pics = { right: shoot(X, 1, Y, L / 2, Ht / 2), left: shoot(X, -1, Y, L / 2, Ht / 2), front: shoot(Z, 1, Y, Wd / 2, Ht / 2), back: shoot(Z, -1, Y, Wd / 2, Ht / 2), top: shoot(Y, 1, X, L / 2, Wd / 2) };
    shells.set(`${type}:${p}`, cut(outline(g), pics, b));
  }
  const px = new Uint8Array(W * H * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
  renderer.setRenderTarget(old.t); renderer.setClearColor(old.c, old.a); renderer.autoClear = old.auto;
  rt.dispose(); paint.dispose();
  // kept as an ordinary texture, so it comes back if the phone drops the page's graphics
  const map = new THREE.DataTexture(px, W, H);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = map.minFilter = THREE.NearestFilter;
  map.needsUpdate = true;
  material = toonify(new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide }), { still: true });
}

/** A car's outline from the side: how high its hood and trunk are, where the glass starts at each end and where the roof runs. */
function outline(g) {
  const a = g.attributes.position, b = g.boundingBox, L = b.max.z - b.min.z, W = b.max.x - b.min.x, H = b.max.y - b.min.y, n = SLICES, cx = (b.min.x + b.max.x) / 2;
  const top = new Float32Array(n), bot = new Float32Array(n).fill(9), v = [0, 1, 2].map(() => new THREE.Vector3()), p = new THREE.Vector3();
  for (let i = 0; i < a.count; i += 3) {
    v.forEach((q, k) => q.fromBufferAttribute(a, i + k));
    for (let u = 0; u <= 8; u++) for (let w = 0; w <= 8 - u; w++) {
      p.set(0, 0, 0).addScaledVector(v[0], u / 8).addScaledVector(v[1], w / 8).addScaledVector(v[2], (8 - u - w) / 8);
      const off = Math.abs(p.x - cx), k = Math.min(n - 1, Math.floor((p.z - b.min.z) / L * n));
      if (off < W * 0.3) top[k] = Math.max(top[k], p.y - b.min.y);
      if (off < W * 0.25) bot[k] = Math.min(bot[k], p.y - b.min.y); // (between the wheels)
    }
  }
  const z = (k) => b.min.z + (k / n) * L;
  const end = (dir) => {
    const at = (i) => (dir > 0 ? n - 1 - i : i), low = Math.max(top[at(3)], top[at(5)]);
    const sill = Math.min(bot[at(0)], bot[at(1)], H * 0.3); // under the bumper
    let roof = 0;
    while (roof < n && top[at(roof)] < H * 0.93) roof++;
    if (low > H * NO_HOOD) return { h: H * NOSE_H, base: 0, roof: Math.max(0.4, Math.min(roof, 5)), sill };
    let base = roof, h = 0;
    while (base > 3 && top[at(base - 1)] > low + H * 0.07) base--; // down the glass to the hood
    for (let q = 4; q < base; q++) h = Math.max(h, top[at(q)]);
    return { h: Math.min(h || low, H * 0.72), base, roof, sill };
  };
  const F = end(1), K = end(-1);
  let roofW = 0, bodyW = 0; // half widths; the body's leaves the mirrors out
  for (let i = 0; i < a.count; i++) {
    const y = a.getY(i) - b.min.y, x = Math.abs(a.getX(i) - cx);
    if (y > H * 0.9) roofW = Math.max(roofW, x);
    if (y > H * 0.2 && y < H * 0.5) bodyW = Math.max(bodyW, x);
  }
  return { F: { sill: F.sill, h: F.h, glass: z(n - F.base), roof: z(n - F.roof), lid: F.base > 2 }, K: { sill: K.sill, h: K.h, glass: z(K.base), roof: z(K.roof), lid: K.base > 2 }, roofW, bodyW };
}

/** The shell itself: lower sides, leaning upper sides, nose and tail, both screens, hood, trunk and roof, each corner taking its place in the pictures from where it stands. */
function cut({ F, K, roofW: r, bodyW }, pics, b) {
  const L = b.max.z - b.min.z, w = (b.max.x - b.min.x) / 2, H = b.max.y - b.min.y, cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
  const z0 = b.min.z, z1 = b.max.z, t = H * ROOF_H, k = bodyW * BODY_W;
  const pos = [], nor = [], uv = [], A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const panel = (c) => {
    A.set(...c[0]); B.set(...c[1]).sub(A); C.set(...c[2]).sub(A); B.cross(C).normalize();
    if (B.y < -0.01 || (Math.abs(B.y) < 0.01 && B.x * c[0][0] + B.z * (c[0][2] - cz) < 0)) B.negate(); // facing out
    for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(cx + c[i][0], b.min.y + c[i][1], c[i][2]); nor.push(B.x, B.y, B.z); uv.push(...c[i].uv); }
  };
  const at = (x, y, z, R, u, v) => Object.assign([x, y, z], { uv: [R[0] + u * R[2], R[1] + v * R[3]] });
  const side = (e, y, z, x) => at(e * x, y, z, e > 0 ? pics.right : pics.left, e > 0 ? (z1 - z) / L : (z - z0) / L, y / H);
  const face = (x, y, z, R) => at(x, y, z, R, (R === pics.front ? x + w : w - x) / (2 * w), y / H);
  const lid = (x, y, z) => at(x, y, z, pics.top, (z - z0) / L, (x + w) / (2 * w));
  const belt = (z) => K.h + (F.h - K.h) * (z - z0) / L - 0.03; // (a little under the lower side's top edge, so no light shows between)
  for (const e of [1, -1]) {
    panel([side(e, 0, z0, k), side(e, 0, z1, k), side(e, F.h, z1, k), side(e, K.h, z0, k)]);
    panel([side(e, belt(K.glass), K.glass, k), side(e, belt(F.glass), F.glass, k), side(e, t, F.roof, r), side(e, t, K.roof, r)]);
  }
  for (const [E, z, R] of [[F, z1 - L * 0.012, pics.front], [K, z0 + L * 0.012, pics.back]]) {
    panel([face(-k, E.sill, z, R), face(k, E.sill, z, R), face(k, E.h, z, R), face(-k, E.h, z, R)]);
    panel([face(-k, E.h, E.glass, R), face(k, E.h, E.glass, R), face(r, t, E.roof, R), face(-r, t, E.roof, R)]);
    if (E.lid) panel([lid(-k, E.h, z), lid(k, E.h, z), lid(k, E.h, E.glass), lid(-k, E.h, E.glass)]);
  }
  panel([lid(-r, t, F.roof), lid(r, t, F.roof), lid(r, t, K.roof), lid(-r, t, K.roof)]);
  return { pos, nor, uv };
}

/** A lot of stalled cars as one mesh, without shadows. list: [type, paint, Matrix4]. */
export function trafficBatch(list) {
  if (!list.length) return null;
  const parts = list.map(([t, p, M]) => [shells.get(`${t}:${p}`), M]), n = parts.reduce((a, [s]) => a + s.pos.length, 0);
  const P = new Float32Array(n), N = new Float32Array(n), U = new Float32Array(n / 3 * 2), v = new THREE.Vector3();
  let i = 0, j = 0;
  for (const [s, M] of parts) {
    for (let q = 0; q < s.pos.length; q += 3, i += 3) {
      v.fromArray(s.pos, q).applyMatrix4(M).toArray(P, i);
      v.fromArray(s.nor, q).transformDirection(M).toArray(N, i);
    }
    U.set(s.uv, j); j += s.uv.length;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  const m = new THREE.Mesh(geo, material);
  m.receiveShadow = true;
  m.userData.ownGeo = true;
  return m;
}
