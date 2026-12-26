// Lighter versions of meshes: coarse copies for the distance, and for shadows.
import * as THREE from 'three';

const SHADOW_CELL = 0.05; // m: the light version's detail (the sun's shadow map is 10-20 cm a texel)
const LOD_MIN = 600; // triangles: anything smaller isn't worth a light version
// the bikes, riders and drones also draw light once they're this far off in the ride's view (m; further
// through a longer lens), where SHADOW_CELL is about half a pixel of the PS1 picture
const LIGHT_FAR = 30, RIDE_FOV = 49;
const FAR_K = LIGHT_FAR * Math.tan(THREE.MathUtils.degToRad(RIDE_FOV / 2));

/**
 * A coarse copy of a solid mesh for the distance: vertices snapped together within `cell` metres
 * (each cluster keeps its first vertex), and the triangles that collapse dropped. Shares the
 * original vertices. Returns null when that saves little.
 */
export function clusterLod(geo, cell) {
  const pos = geo.attributes.position, n = pos.count;
  const I = geo.index ? geo.index.array : Array.from({ length: n }, (_, i) => i);
  const rep = new Int32Array(n), cells = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos.getX(i) / cell)},${Math.round(pos.getY(i) / cell)},${Math.round(pos.getZ(i) / cell)}`;
    if (!cells.has(k)) cells.set(k, i);
    rep[i] = cells.get(k);
  }
  const out = [], seen = new Set();
  for (let i = 0; i < I.length; i += 3) {
    const a = rep[I[i]], b = rep[I[i + 1]], c = rep[I[i + 2]];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a, b, c);
  }
  if (out.length > I.length * 0.6) return null;
  const lo = new THREE.BufferGeometry();
  for (const k in geo.attributes) lo.setAttribute(k, geo.attributes[k]);
  lo.setIndex(out);
  return lo;
}

/**
 * Give every big mesh under root a light version for its shadow and for far off. Its triangles go on the
 * end of the mesh's own index, so there's no second object, skeleton or vertex buffer: the hooks below
 * only pick which run of the index is drawn. Clones share the geometry, so they get it too.
 */
export function addLight(root) {
  root.updateWorldMatrix(true, true);
  const size = new THREE.Vector3();
  root.traverse((o) => {
    const geo = o.geometry;
    if (!o.isMesh || !geo || geo.userData.light || Array.isArray(o.material) || o.material.alphaTest > 0) return;
    const pos = geo.attributes.position, n = geo.index ? geo.index.count : pos.count;
    if (n < LOD_MIN * 3) return;
    // the cell in the mesh's own units: a skinned mesh is posed by its bones, so go by its skeleton's scale
    const m = o.isSkinnedMesh ? new THREE.Matrix4().multiplyMatrices(o.skeleton.bones[0].matrixWorld, o.skeleton.boneInverses[0]).multiply(o.bindMatrix) : o.matrixWorld;
    const lo = clusterLod(geo, SHADOW_CELL / Math.max(1e-6, size.setFromMatrixScale(m).x));
    if (!lo) return;
    const full = geo.index ? geo.index.array : Uint32Array.from({ length: n }, (_, i) => i);
    const all = new (pos.count > 65535 ? Uint32Array : Uint16Array)(n + lo.index.count);
    all.set(full);
    all.set(lo.index.array, n);
    geo.setIndex(new THREE.BufferAttribute(all, 1));
    geo.setDrawRange(0, n);
    geo.userData.light = { n, count: lo.index.count };
  });
}

// three calls these round every draw of a mesh (BatchedMesh has its own)
const light = (geo) => { const l = geo.userData.light; if (l) geo.setDrawRange(l.n, l.count); };
const full = (geo) => { const l = geo.userData.light; if (l) geo.setDrawRange(0, l.n); };
THREE.Mesh.prototype.onBeforeShadow = function (r, o, cam, shadowCam, geo) { light(geo); };
THREE.Mesh.prototype.onAfterShadow = function (r, o, cam, shadowCam, geo) { full(geo); };
THREE.Mesh.prototype.onBeforeRender = function (r, scene, cam, geo) {
  if (!geo.userData.light) return;
  const a = this.matrixWorld.elements, b = cam.matrixWorld.elements;
  const d = Math.hypot(a[12] - b[12], a[13] - b[13], a[14] - b[14]);
  if (d > FAR_K * cam.projectionMatrix.elements[5]) light(geo);
};
THREE.Mesh.prototype.onAfterRender = function (r, scene, cam, geo) { full(geo); };
