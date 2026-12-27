// Bakes the light models the game loads (the owner's pick C of the side-by-side sheets): the bike and its
// rider, the palms and the moss trees, right in public/assets/models. tools/build_assets.sh runs it after
// the Blender exports; a file that's already light is left alone.
//   node tools/lighten.mjs
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { clusterLod } from '../src/lod.js';

const KEEP = 0.25; // share of the triangles kept
const KEEP_SPOKES = 0.5; // the wheels' metal: any fewer and the spokes collapse
const FULL = /^(Accessories|handle bars|Fork|brake cables)$/; // right in front of the eye in the handlebar view: the gauges and headlight stay round
const MIN_TRIS = 200; // parts smaller than this are left as they are
const TRUNK_CELL = 0.3; // m: trunks are clustered this coarsely first
const FROND_SEGS = 3, MOSS_SEGS = 1; // segments kept along each strip (palm frond, moss strand)

/**
 * The same mesh with every strip (a ribbon of quads, as moss strands and palm fronds are made) cut
 * down to at most `segs` quads, sharing the original vertices. Pieces that aren't strips are kept.
 * Returns null when that saves little.
 */
function stripLod(geo, segs) {
  const I = geo.index && geo.index.array, uv = geo.attributes.uv;
  if (!I || !uv) return null;
  const n = geo.attributes.position.count;
  const par = new Int32Array(n).map((_, i) => i);
  const find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  for (let i = 0; i < I.length; i += 3) { const r = find(I[i]); par[find(I[i + 1])] = r; par[find(I[i + 2])] = r; }
  const pieces = new Map();
  for (let i = 0; i < I.length; i += 3) {
    const r = find(I[i]);
    let p = pieces.get(r);
    if (!p) pieces.set(r, (p = { v: new Set(), t: [] }));
    p.t.push(i);
    p.v.add(I[i]).add(I[i + 1]).add(I[i + 2]);
  }
  // a strip's vertices pair up along one texture axis: two per column, one on each edge
  const columns = (verts) => {
    for (const a of [0, 1]) {
      const vs = [...verts].sort((p, q) => uv.getComponent(p, a) - uv.getComponent(q, a));
      if (vs.length < 6 || vs.length % 2) continue;
      const cols = [];
      let ok = true, within = 0, gap = Infinity;
      for (let k = 0; k < vs.length; k += 2) {
        within = Math.max(within, uv.getComponent(vs[k + 1], a) - uv.getComponent(vs[k], a));
        if (k) gap = Math.min(gap, uv.getComponent(vs[k], a) - uv.getComponent(vs[k - 1], a));
        const [p, q] = [vs[k], vs[k + 1]].sort((x, y) => uv.getComponent(x, 1 - a) - uv.getComponent(y, 1 - a));
        if (uv.getComponent(q, 1 - a) - uv.getComponent(p, 1 - a) < 1e-4) ok = false;
        cols.push([p, q]);
      }
      if (ok && within < gap * 0.3) return cols;
    }
    return null;
  };
  const out = [];
  for (const p of pieces.values()) {
    const cols = columns(p.v);
    if (!cols || p.t.length !== 2 * (cols.length - 1) || cols.length - 1 <= segs) {
      for (const i of p.t) out.push(I[i], I[i + 1], I[i + 2]);
      continue;
    }
    const last = cols.length - 1;
    for (let k = 0; k < segs; k++) {
      const [a0, b0] = cols[Math.round((k * last) / segs)], [a1, b1] = cols[Math.round(((k + 1) * last) / segs)];
      out.push(a0, b0, a1, b0, b1, a1);
    }
  }
  if (out.length > I.length * 0.85) return null;
  const lo = new THREE.BufferGeometry();
  for (const k in geo.attributes) lo.setAttribute(k, geo.attributes[k]);
  lo.setIndex(out);
  return lo;
}

/** Fewer triangles over the same vertices, keeping the shading and the texture's seams in place. */
function simplify(idx, geo, keep) {
  if (idx.length <= MIN_TRIS * 3) return idx;
  const p = geo.attributes.position, nn = geo.attributes.normal, uv = geo.attributes.uv, N = p.count;
  const pos = new Float32Array(N * 3), at = new Float32Array(N * 5);
  for (let v = 0; v < N; v++) {
    pos.set([p.getX(v), p.getY(v), p.getZ(v)], v * 3);
    at.set([nn.getX(v), nn.getY(v), nn.getZ(v), uv.getX(v), uv.getY(v)], v * 5);
  }
  return MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, at, 5, [0.3, 0.3, 0.3, 1, 1], null, Math.floor(idx.length * keep / 3) * 3, 1, [])[0];
}

let z = 5;
/** Drop whole moss strands (a quad each) at random, the same ones every time. */
function thin(idx) {
  const out = [];
  for (let t = 0; t + 5 < idx.length; t += 6) {
    z = (z * 16807) % 2147483647;
    if (z / 2147483647 < KEEP) for (let u = 0; u < 6; u++) out.push(idx[t + u]);
  }
  return Uint32Array.from(out);
}

const lighter = {
  courier_bike: (idx, geo, mat, node) => (FULL.test(node) ? idx : simplify(idx, geo, /^wheel/.test(node) && mat === 'Metal' ? KEEP_SPOKES : KEEP)),
  palm: (idx, geo, mat) => simplify(low(mat === 'Trunk' ? clusterLod(geo, TRUNK_CELL) : stripLod(geo, FROND_SEGS), idx), geo, KEEP),
  moss_tree: (idx, geo, mat) => (mat === 'Trunk' ? simplify(low(clusterLod(geo, TRUNK_CELL), idx), geo, KEEP) : thin(low(stripLod(geo, MOSS_SEGS), idx))),
};
const low = (lo, idx) => (lo ? Uint32Array.from(lo.index.array) : idx);

/** Give a primitive its new triangles and only the vertices they use. */
function rebuild(doc, prim, idx) {
  const map = new Map(), order = [];
  const out = idx.map((v) => { if (!map.has(v)) { map.set(v, order.length); order.push(v); } return map.get(v); });
  const buffer = doc.getRoot().listBuffers()[0], old = [prim.getIndices()];
  for (const sem of prim.listSemantics()) {
    const a = prim.getAttribute(sem), n = a.getElementSize(), src = a.getArray(), dst = new src.constructor(order.length * n);
    order.forEach((v, i) => dst.set(src.subarray(v * n, v * n + n), i * n));
    prim.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(dst).setNormalized(a.getNormalized()).setBuffer(buffer));
    old.push(a);
  }
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(order.length > 65535 ? Uint32Array.from(out) : Uint16Array.from(out)).setBuffer(buffer));
  for (const a of old) if (a && a.listParents().every((p) => p === doc.getRoot())) a.dispose();
}

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const [name, light] of Object.entries(lighter)) {
  const file = new URL(`../public/assets/models/${name}.glb`, import.meta.url).pathname;
  const doc = await io.read(file), root = doc.getRoot();
  if (root.getExtras().light) { console.log(name, 'is light already'); continue; }
  let was = 0, now = 0;
  for (const node of root.listNodes()) for (const prim of node.getMesh()?.listPrimitives() || []) {
    const geo = new THREE.BufferGeometry();
    for (const [k, sem] of [['position', 'POSITION'], ['normal', 'NORMAL'], ['uv', 'TEXCOORD_0']]) {
      const a = prim.getAttribute(sem);
      geo.setAttribute(k, new THREE.BufferAttribute(a.getArray(), a.getElementSize(), a.getNormalized()));
    }
    const idx = Uint32Array.from(prim.getIndices().getArray());
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const out = light(idx, geo, prim.getMaterial()?.getName(), node.getName());
    rebuild(doc, prim, out);
    was += idx.length / 3;
    now += out.length / 3;
  }
  root.setExtras({ ...root.getExtras(), light: true });
  await io.write(file, doc);
  console.log(name, was, '->', now, 'triangles');
}
