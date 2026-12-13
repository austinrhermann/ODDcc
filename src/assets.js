// Loads the exported REF models and textures from public/assets (see tools/) and toonifies them.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toonifyScene } from './materials.js';

const BASE = import.meta.env.BASE_URL;
const A = (p) => `${BASE}assets/${p}`;

const MODELS = [
  'courier_bike', 'drone', 'palm', 'moss_tree',
  'fern_1', 'fern_2', 'fern_1_002', 'fern_2_002', 'interchange',
];
const TEXTURES = [
  'road.jpg', 'road2.jpg', 'barrier.jpg', 'concrete_side.jpg', 'ground.jpg', 'facade_a.jpg', 'facade_b.jpg',
  'facade_c.jpg', 'facade_plain.jpg', 'exit_sign.jpg', 'wood.jpg', 'tank_roof.png', 'hanging_moss.png',
];
const IMAGES = ['ui_logo.png', 'ui_arrow.png'];

export async function loadAssets(onProgress) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, done, total) => onProgress && onProgress(done / total);
  const gltfLoader = new GLTFLoader(manager);
  const texLoader = new THREE.TextureLoader(manager);
  const out = { models: {}, gltf: {}, tex: {}, img: {} };

  const tasks = [];
  for (const m of MODELS) {
    tasks.push(gltfLoader.loadAsync(A(`models/${m}.glb`)).then((g) => {
      // the courier and the drones stay clean: weathering is for the world
      toonifyScene(g.scene, { weather: !['courier_bike', 'drone'].includes(m) });
      out.gltf[m] = g;
      out.models[m] = g.scene;
    }));
  }
  for (const t of TEXTURES) {
    tasks.push(texLoader.loadAsync(A(`textures/${t}`)).then((tx) => {
      tx.colorSpace = THREE.SRGBColorSpace;
      tx.anisotropy = 4;
      out.tex[t.replace(/\.(jpg|png)$/, '')] = tx;
    }));
  }
  for (const i of IMAGES) {
    tasks.push(new Promise((res) => {
      const im = new Image();
      im.onload = () => { out.img[i.replace('.png', '')] = im; res(); };
      im.onerror = () => res();
      im.src = A(`textures/${i}`);
    }));
  }
  // the wrecked cars, packed by tools/build_cars.py
  tasks.push(Promise.all([
    fetch(A('cars/cars.json')).then((r) => r.json()),
    new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = A('cars/cars.png'); }),
  ]).then(([json, img]) => { out.cars = { json, img }; }));
  await Promise.all(tasks);
  return out;
}

export function screenUrls() {
  // Absolute URLs: a relative url() in a CSS variable resolves against the built stylesheet in /assets/.
  const r = document.documentElement.style;
  for (const k of ['loading', 'start', 'highway', 'death']) r.setProperty(`--img-${k}`, `url(${new URL(A(`screens/${k}.jpg`), document.baseURI).href})`);
}
