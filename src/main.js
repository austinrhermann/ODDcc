// Entry point: renderer and scene setup, the screen flow (loading > title > route pick > ride >
// death/delivered), the per-frame loop and the settings/camera panels. Owns no game rules itself:
// it steps Player, Drones and World, routes their events to the camera and HUD, and renders.
// window.oddcc exposes the live objects for debugging from the console.
import * as THREE from 'three';
import { loadAssets, screenUrls } from './assets.js';
import { Lighting, PRESETS, loadSettings, saveSettings } from './lighting.js';
import { generateLevel, SEC, frameAt } from './track.js';
import { World } from './world.js';
import { Player } from './player.js';
import { Drones } from './drones.js';
import { BoostFlame, Fires } from './fires.js';
import { CameraRig, CAM_DEFAULTS } from './camera.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { megaSvg, megaize, megaWords, setMega } from './megafont.js';
import { toonUniforms, MATERIALS } from './materials.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'title', 'route', 'how', 'settings', 'camera', 'pause', 'death', 'done'];
function show(name) {
  for (const s of SCREENS) $(`screen-${s}`).classList.toggle('hidden', s !== name);
}

screenUrls();
makeGrain();

const params = new URLSearchParams(location.search);
const settings = loadSettings();
settings.cam = { ...CAM_DEFAULTS, ...(settings.cam || {}) };
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
// PCF, not PCFSoft: three r187 dropped PCFSoft and swaps it out at the first shadow render, which
// recompiles every shader (a ~1 s freeze at the start of a route) and keeps both sets of programs
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const lighting = new Lighting(scene, renderer);
const rig = new CameraRig(innerWidth / innerHeight);
const input = new Input();

const save = JSON.parse(localStorage.getItem('oddcc.save.v1') || '{"credits":0,"best":0}');
const persist = () => localStorage.setItem('oddcc.save.v1', JSON.stringify(save));

let assets, world, player, drones, hud, boostFlame;
let state = 'loading';
let L = null;
let level = 1;
let t = 0;
let endTimer = 0;
const OUTRO_SPEED = 29.4; // m/s up the on-ramp and down the off-ramp (40% over the REF 050 animation's pace)
let pendingEnd = null;
let fpvK = 0;
const shadowFocus = new THREE.Vector3();
const cutV = new THREE.Vector3();
const cutP = new THREE.Vector3();
const cutF = {};
const CUT_AHEAD = 24; // metres up the road where the see-through cone is widest
const bufSize = new THREE.Vector2();

function resize() {
  const pr = settings.hq ? Math.min(devicePixelRatio, 2) : Math.min(devicePixelRatio, 1.25);
  renderer.setPixelRatio(pr);
  renderer.setSize(innerWidth, innerHeight, false);
  rig.resize(innerWidth / innerHeight);
}
addEventListener('resize', resize);
resize();

// ---------------- boot ----------------
(async function boot() {
  show('loading');
  assets = await loadAssets((p) => { $('load-fill').style.width = `${Math.round(p * 100)}%`; });
  world = new World(scene, assets, settings);
  player = new Player(scene, assets.gltf.courier_bike);
  drones = new Drones(scene, assets.gltf.drone);
  drones.cam = rig.cam;
  boostFlame = new BoostFlame(scene);
  hud = new Hud(assets);
  // the handlebar phone shows the live 0-MEGA HUD
  player.model.traverse((o) => {
    if (o.isMesh && [].concat(o.material).some((m) => m.name === 'UI')) {
      o.material = new THREE.MeshBasicMaterial({ map: hud.texture, toneMapped: false, fog: false });
    }
  });
  lighting.apply(settings);
  await warmShaders();
  buildSettingsUI();
  wireButtons();
  input.onPause = () => { if (state === 'play') pause(); else if (state === 'paused') resume(); };
  document.querySelectorAll('.screen').forEach((s) => megaize(s));
  if (params.has('level')) { level = Math.max(1, parseInt(params.get('level'), 10) || 1); }
  show('title');
  state = 'title';
  requestAnimationFrame(loop);
})();

// ---------------- levels ----------------
// The route pick offers three drops, A to C, each this many routes harder than where you are
const ROUTE_STEP = [0, 2, 4];
let picks = [];
let pick = 0;

/** The route pick screen: three routes generated for real, drawn like the phone's GPS map. */
let rerolls = 0; // NEW on the route screen: a fresh set of three (moves on from a fixed ?seed too)
function openRoutes(n, fresh = false) {
  level = n;
  rerolls = fresh ? rerolls + 1 : 0;
  const seed0 = params.has('seed') && !fresh ? parseInt(params.get('seed'), 10) : ((params.has('seed') ? parseInt(params.get('seed'), 10) + rerolls * 104729 : Math.random() * 2 ** 31) >>> 0);
  picks = ROUTE_STEP.map((k, i) => generateLevel(level + k, (seed0 + i * 7919) >>> 0, i));
  $('routes').innerHTML = picks.map((Lp, i) => `
    <button class="route-card" data-i="${i}" aria-label="Route ${'ABC'[i]}">
      <div class="letter">${megaSvg('ABC'[i])}</div>
      <div class="map">${routeSvg(Lp)}</div>
      <div class="tough"><i style="width:${Math.round(((i + 1) / 3) * 100)}%"></i></div>
      <div class="stat">${megaSvg(`${(Lp.exitS / 1000).toFixed(1)} KM`)}</div>
      <div class="stat">${megaSvg(fmtTime(Lp.timeLimit))}</div>
    </button>`).join('');
  $('routes').querySelectorAll('.route-card').forEach((b) => (b.onclick = () => choose(+b.dataset.i)));
  $('btn-route-go').disabled = false;
  choose(Math.min(pick, 2));
  show('route');
  state = 'route';
}

function choose(i) {
  pick = i;
  $('routes').querySelectorAll('.route-card').forEach((b) => b.classList.toggle('on', +b.dataset.i === i));
}

function rideRoute() {
  if (state !== 'route') return;
  state = 'loadingRoute';
  $('btn-route-go').disabled = true;
  // let the button grey out before the world builds (a few hundred ms on a phone)
  setTimeout(() => { prepareLevel(picks[pick]); startRide(); }, 40);
}

/** A route seen from above (the grid and frame behind it are CSS, so they fill the column), start at the top and the drop at the bottom, as in the REF sketch. */
function routeSvg(Lp) {
  const end = Math.min(Lp.n - 1, Math.round(Lp.exitS));
  const a = Math.atan2(Lp.px[end] - Lp.px[0], Lp.pz[end] - Lp.pz[0]);
  const ca = Math.cos(a), sa = Math.sin(a);
  const pts = [];
  for (let s = 0; s <= end; s += 12) {
    const x = Lp.px[s] - Lp.px[0], z = Lp.pz[s] - Lp.pz[0];
    pts.push([x * ca - z * sa, x * sa + z * ca]); // across, along
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  // the view is the route's own bounds, so a long thin route fills a tall column
  const ext = Math.max(x1 - x0, y1 - y0), pad = ext * 0.05, m = ext * 0.022;
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(0)} ${y.toFixed(0)}`).join('');
  const box = ([x, y]) => `<rect x="${(x - m).toFixed(0)}" y="${(y - m).toFixed(0)}" width="${(m * 2).toFixed(0)}" height="${(m * 2).toFixed(0)}" vector-effect="non-scaling-stroke"/>`;
  return `<svg viewBox="${(x0 - pad).toFixed(0)} ${(y0 - pad).toFixed(0)} ${(x1 - x0 + pad * 2).toFixed(0)} ${(y1 - y0 + pad * 2).toFixed(0)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <path d="${d}" fill="none" stroke="#d4e21c" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <g fill="#000" stroke="#d4e21c" stroke-width="2.5">${box(pts[0])}${box(pts[pts.length - 1])}</g>
  </svg>`;
}

function prepareLevel(Lp) {
  L = Lp;
  world.setLevel(L);
  player.setLevel(L);
  drones.setLevel(L, L.seed);
  t = 0;
  endTimer = 0;
  pendingEnd = null;
  rig.outro = null;
  rig.o = 0;
  rig.setMode('iso');
  world.prewarm(player.s);
  player.update(0.001, { steer: 0, gas: false, brake: false }, []);
  rig.snap(L, player);
  lighting.follow(player.root.position);
  renderer.compile(scene, rig.cam);
}

/**
 * Compile every shader the game can need behind the loading screen, so nothing compiles mid-ride (a
 * stutter, long on phones). Stand-ins for every material, as each kind of object that uses it: all
 * game materials plain and instanced, whatever the scene holds hidden (boost flames, the phone),
 * and the fire and smoke sprites; rendered once, casting shadows, for the shadow pass too.
 */
async function warmShaders() {
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(0.01, 0.01, 0.01);
  const seen = new Set();
  const stand = (m, kind) => {
    if (seen.has(m.uuid + kind)) return;
    seen.add(m.uuid + kind);
    g.add(kind === 'sprite' ? new THREE.Sprite(m) : kind === 'inst' ? new THREE.InstancedMesh(geo, m, 1)
      : kind === 'points' ? new THREE.Points(geo, m) : new THREE.Mesh(geo, m));
  };
  for (const m of MATERIALS) {
    if (m.isSpriteMaterial) stand(m, 'sprite');
    else { stand(m, 'mesh'); stand(m, 'inst'); }
  }
  scene.traverse((o) => {
    if (!o.material || o.isSkinnedMesh || o.isBatchedMesh) return;
    const kind = o.isSprite ? 'sprite' : o.isInstancedMesh ? 'inst' : o.isPoints ? 'points' : o.isMesh ? 'mesh' : null;
    if (kind) for (const m of [].concat(o.material)) stand(m, kind);
  });
  const fires = new Fires();
  for (const m of [...fires.flames, ...fires.halos]) stand(m, 'sprite');
  stand(fires.pool, 'mesh');
  stand(new THREE.SpriteMaterial({ map: drones.tex.puff, transparent: true, depthWrite: false }), 'sprite');
  g.traverse((o) => { o.frustumCulled = false; o.castShadow = o.receiveShadow = !o.isSprite; });
  scene.add(g);
  await renderer.compileAsync(scene, rig.cam);
  renderer.render(scene, rig.cam);
  scene.remove(g);
  g.traverse((o) => o.isInstancedMesh && o.dispose());
  geo.dispose();
}

// the opening shot: the courier rides up the on-ramp loop on their own, seen from high and wide
// like the closing shot, and the controls, the phone and the clock come in as they join the freeway
let opening = false;
const OPENING_END = 22; // m before the top of the on-ramp where the rider takes over

function startRide() {
  show(null);
  state = 'play';
  opening = true;
  rig.outro = L.entryView;
  rig.o = 1;
}

function endOpening() {
  opening = false;
  rig.outro = null; // lifts back down into the chase view
  $('hud').classList.remove('hidden');
  $('touch').classList.toggle('hidden', !input.isTouch);
  $('boost').classList.remove('hidden');
}

/** A tap or a key during the opening shot skips to the top of the on-ramp. */
function skipOpening() {
  if (!opening || state !== 'play') return;
  player.s = L.rampUpS - OPENING_END - 2;
  player.x = 0;
  player.v = OUTRO_SPEED;
  world.prewarm(player.s);
}

function endRun(kind) {
  if (pendingEnd) return;
  pendingEnd = kind;
  endTimer = kind === 'done' ? 16 : 1.3;
  if (kind === 'done') {
    // delivered: hand the bike to the autopilot and lift the camera into the closing shot
    $('touch').classList.add('hidden');
    $('boost').classList.add('hidden');
    input.releaseStick();
    rig.outro = L.exitView;
  }
}

function finishEnd() {
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  $('boost').classList.add('hidden');
  hud.toastEl.classList.remove('show');
  if (pendingEnd === 'done') {
    const remaining = Math.max(0, L.timeLimit - t);
    const rivalDone = !!drones.rival?.won;
    const base = 100 + L.level * 40;
    const timeBonus = Math.round(remaining * 4);
    const tip = rivalDone ? 0 : 150 + L.level * 25;
    const total = base + timeBonus + tip;
    save.credits += total;
    save.best = Math.max(save.best, level);
    persist();
    $('done-stats').innerHTML = [
      ['Delivery fee', base], ['Time left ' + fmtTime(remaining), timeBonus],
      [rivalDone ? 'Rival drone got there first' : 'Beat the 0-MEGA drone', tip],
    ].map(([k, v]) => `<span class="mega-run">${megaWords(k)}</span><span class="mega-run">${megaWords(`${v >= 0 ? '+' : ''}${v}`)}</span>`).join('') +
      `<span class="mega-run total">${megaWords('Paid')}</span><span class="mega-run total">${megaWords(`${total} cr`)}</span>`;
    show('done');
    state = 'done';
  } else {
    const msg = {
      time: ['Window closed', '0-MEGA reassigned the drop to a drone. Nobody will remember the courier.'],
      lost: ['Package lost', 'The thief drone got away with the delivery.'],
    }[pendingEnd] || ['Run over', ''];
    setMega($('death-title'), msg[0]);
    setMega($('death-body'), `${msg[1]} Reached route ${level}.`);
    save.best = Math.max(save.best, level - 1);
    persist();
    show('death');
    state = 'dead';
  }
}

function pause() {
  state = 'paused';
  show('pause');
}
function resume() {
  show(null);
  state = 'play';
}

// ---------------- main loop ----------------
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!L || !['play', 'paused', 'dead', 'done'].includes(state)) return;

  if (state === 'play') step(dt);
  world.update(player.s, player.root.position);
  world.fires.update(performance.now() / 1000, Math.max(lighting.dark ?? 0.3, lighting.tunnelDim || 0, THREE.MathUtils.clamp(settings.fog, 0, 1)));
  const e = rig.update(state === 'play' ? dt : 0.0001, L, player);
  boostFlame.update(state === 'play' ? dt : 0, performance.now() / 1000, state === 'play' && player.boosting,
    player.exhaustPos, player.exhaustDir, player.v, rig.cam, Math.max(lighting.dark ?? 0.3, lighting.tunnelDim || 0));
  drones.updateFlame(state === 'play' ? dt : 0, performance.now() / 1000, rig.cam, Math.max(lighting.dark ?? 0.3, lighting.tunnelDim || 0));
  // center the shadow map between the courier and the stretch of road the camera looks down
  lighting.follow(shadowFocus.lerpVectors(player.root.position, rig.look, 0.6));
  updateCutout(e);
  fpvK = e;
  hud.setFpv(e);
  hud.update(state === 'play' ? dt : 0, { L, P: player, time: t, rivalS: drones.rival ? drones.rival.s : 0, chase: drones.chase, drones, fpv: e });
  renderer.render(scene, rig.cam);
}

/** Open a see-through hole in buildings and overpasses that stand between the camera and the courier. */
function updateCutout(e) {
  const U = toonUniforms;
  // the opening and closing shots look down from high up: let the courier vanish behind things
  U.uCutOn.value = e < 0.5 && !rig.outro ? 1 : 0;
  if (!U.uCutOn.value) return;
  rig.cam.updateMatrixWorld();
  renderer.getDrawingBufferSize(bufSize);
  // project a point to the drawing buffer; returns its depth in front of the camera
  const toScreen = (p, out) => {
    cutV.copy(p).applyMatrix4(rig.cam.matrixWorldInverse);
    const depth = Math.max(0.5, -cutV.z);
    cutV.applyMatrix4(rig.cam.projectionMatrix);
    out.set((cutV.x * 0.5 + 0.5) * bufSize.x, (cutV.y * 0.5 + 0.5) * bufSize.y);
    return depth;
  };
  // apex at the rider; the cone opens up the road ahead like the headlight's beam
  U.uCutDepth.value = toScreen(cutP.copy(player.root.position).setY(player.root.position.y + 1), U.uCutPx.value);
  const ahead = frameAt(L, player.s + CUT_AHEAD, cutF);
  U.uCutDepth2.value = toScreen(cutP.copy(ahead.pos).addScaledVector(ahead.right, player.x * 0.5).setY(ahead.pos.y + 1), U.uCutAhead.value);
  const m = Math.min(bufSize.x, bufSize.y);
  U.uCutR.value = m * 0.22;
  U.uCutR2.value = m * 0.42;
}

// the boost button's ring shows what's left in the tank
let shownCharge = -1, shownState = '';
function updateBoostButton() {
  const el = $('boost');
  const c = Math.round(player.nitro * 100) / 100;
  if (c !== shownCharge) { el.style.setProperty('--charge', c); shownCharge = c; }
  const st = player.boosting ? 'on' : player.nitro <= 0.01 ? 'empty' : '';
  if (st !== shownState) { el.classList.toggle('on', st === 'on'); el.classList.toggle('empty', st === 'empty'); shownState = st; }
}

/** Autopilot for the opening ride up the on-ramp and the closing ride down the off-ramp: hold the lane centre at a steady pace. */
function outroDrive() {
  const steer = THREE.MathUtils.clamp(-player.x * 0.6 - player.xdot * 0.12, -1, 1);
  return { steer, gas: player.v < OUTRO_SPEED, brake: player.v > OUTRO_SPEED + 4, boost: false, auto: true };
}

function step(dt) {
  // after the delivery the courier rides the off-ramp on their own for the closing shot
  const auto = pendingEnd === 'done' || opening;
  const inp = auto ? outroDrive()
    : pendingEnd ? { steer: 0, gas: false, brake: true } : input.read();
  player.update(dt, inp, drones.debrisHazards);
  // the ramp shots run faster than the early routes' top speed, so the autopilot is allowed past it
  if (auto && player.v < OUTRO_SPEED) player.v = Math.min(OUTRO_SPEED, player.v + 12 * dt);
  updateBoostButton();
  if (player.skid.rear > 0.25) drones.tireSmoke(player.rearPos, player.skid.rear, dt);
  if (player.boosting) drones.exhaust(player.exhaustPos, player.F.fwd, player.v, dt);
  for (const p of world.litter.update(dt, player)) {
    if (p.cls.wake === 0 || p.name === 'ribs' || p.name === 'skull') drones.dust(p, player.v);
    // running over something solid jolts the camera (it never slows the bike)
    if (p.cls.wake === 0 || p.name === 'ribs') rig.shake = Math.max(rig.shake, 0.16);
  }
  if (opening && player.s > L.rampUpS - OPENING_END) endOpening();
  if (!pendingEnd && !opening) t += dt; // the clock starts on the freeway and stops at the delivery
  const events = [];
  drones.update(dt, t, player, events);

  for (const ev of [...player.events, ...events]) {
    switch (ev.type) {
      // the world tells the story: no pop-up text during the ride
      case 'crash': rig.shake = 1; break;
      case 'bump': rig.shake = Math.max(rig.shake, 0.35); break;
      case 'fall': rig.shake = 0.5; break;
      case 'stolen': rig.shake = 0.4; break;
      case 'lost': endRun('lost'); break;
      case 'impact': rig.shake = Math.max(rig.shake, 0.9); break;
      case 'hit-by-drone': if (player.invuln <= 0) player.crash({ type: 'debris' }, 0); break;
      default: break;
    }
  }
  player.events.length = 0;

  // camera: handlebar view only inside the roofed tunnels
  let fpv = false, tunnelK = 0;
  for (const sc of L.sections) {
    if (sc.type !== SEC.TUNNEL) continue;
    if (player.s > sc.s0 - 26 && player.s < sc.s1 + 6) fpv = true;
    const k = Math.min(THREE.MathUtils.smoothstep(player.s, sc.s0 - 2, sc.s0 + 14), 1 - THREE.MathUtils.smoothstep(player.s, sc.s1 - 14, sc.s1 + 2));
    tunnelK = Math.max(tunnelK, k);
  }
  if (params.has('fpv')) fpv = true;
  rig.setMode(fpv ? 'fpv' : 'iso');
  // whenever the view is in first person the world goes tunnel-dark, sky included, so the
  // portals and the way out never show open sky; it brightens as the camera lifts back out
  const dark = Math.max(tunnelK, fpvK);
  lighting.setTunnel(dark);
  // thin the fog for the closing shot so the whole off-ramp reads from up high
  scene.fog.density = (lighting.baseFog + dark * 0.02) * (1 - 0.7 * rig.o);
  player.setLights(Math.max(lighting.dark ?? 0.3, dark));

  if (!pendingEnd) {
    if (t >= L.timeLimit) endRun('time');
    if (player.s >= L.exitS) endRun('done');
  } else {
    endTimer -= dt;
    if (endTimer <= 0 || (pendingEnd === 'done' && player.s >= L.endS)) finishEnd();
  }
}

// ---------------- UI wiring ----------------
function wireButtons() {
  $('btn-start').onclick = () => openRoutes(params.has('level') ? level : 1);
  $('btn-route-go').onclick = rideRoute;
  $('btn-route-new').onclick = () => { if (state === 'route') openRoutes(level, true); };
  addEventListener('pointerdown', skipOpening);
  addEventListener('keydown', (e) => { if (e.key !== 'Escape') skipOpening(); });
  addEventListener('keydown', (e) => {
    if (state !== 'route') return;
    if (e.key === 'ArrowLeft' || e.key === 'a') choose(Math.max(0, pick - 1));
    else if (e.key === 'ArrowRight' || e.key === 'd') choose(Math.min(2, pick + 1));
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); rideRoute(); }
  });
  $('btn-how').onclick = () => show('how');
  $('btn-settings').onclick = () => { settingsBack = 'title'; show('settings'); };
  document.querySelectorAll('.screen .back').forEach((b) => (b.onclick = () => {
    if (settingsBack === 'pause' && !$('screen-settings').classList.contains('hidden')) { settingsBack = 'title'; show('pause'); return; }
    show('title');
  }));
  $('pause-btn').onclick = pause;
  $('btn-resume').onclick = resume;
  $('btn-pause-settings').onclick = () => { settingsBack = 'pause'; show('settings'); };
  $('btn-pause-camera').onclick = () => show('camera');
  $('cam-done').onclick = () => show('pause');
  $('btn-quit').onclick = () => { $('hud').classList.add('hidden'); $('touch').classList.add('hidden'); $('boost').classList.add('hidden'); state = 'title'; show('title'); };
  $('btn-retry').onclick = () => openRoutes(level);
  $('btn-death-title').onclick = () => { state = 'title'; show('title'); };
  $('btn-next').onclick = () => openRoutes(level + 1);
}
let settingsBack = 'title';

function buildSettingsUI() {
  const pre = $('presets');
  const fields = [['az', 'v-az', (v) => `${v}°`], ['el', 'v-el', (v) => `${v}°`], ['int', 'v-int', (v) => (+v).toFixed(2)],
    ['warm', 'v-warm', (v) => `${Math.round(v * 100)}%`], ['shadow', 'v-shadow', (v) => `${Math.round(v * 100)}%`], ['fog', 'v-fog', (v) => `${Math.round(v * 100)}%`]];
  const sync = () => {
    for (const [k, lab, f] of fields) { $(`s-${k}`).value = settings[k]; setMega($(lab), f(settings[k])); }
    $('s-shadows').checked = settings.shadows;
    $('s-hq').checked = settings.hq;
    pre.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === settings.preset));
  };
  for (const [key, p] of Object.entries(PRESETS)) {
    const b = document.createElement('button');
    setMega(b, p.label);
    b.dataset.p = key;
    b.onclick = () => { Object.assign(settings, { preset: key, az: p.az, el: p.el, int: p.int, warm: p.warm, shadow: p.shadow, fog: p.fog }); commit(); };
    pre.appendChild(b);
  }
  const commit = () => { lighting.apply(settings); saveSettings(settings); sync(); };
  for (const [k] of fields) $(`s-${k}`).oninput = (e) => { settings[k] = parseFloat(e.target.value); commit(); };
  $('s-shadows').onchange = (e) => { settings.shadows = e.target.checked; commit(); };
  $('s-hq').onchange = (e) => { settings.hq = e.target.checked; commit(); resize(); };
  sync();
  buildCameraUI();
}

/** Third-person camera sliders, live on the paused ride, with a readout to send back. */
function buildCameraUI() {
  const deg = (v) => `${Math.round(v)}°`, m = (v) => `${(+v).toFixed(1)} m`;
  const fields = { dist: m, height: deg, swing: deg, fov: deg, ahead: m, right: m, pull: (v) => (+v).toFixed(2) };
  const sync = () => {
    for (const [k, f] of Object.entries(fields)) { $(`c-${k}`).value = settings.cam[k]; setMega($(`v-c-${k}`), f(settings.cam[k])); }
    const c = settings.cam;
    $('cam-readout').textContent = `camera: dist ${c.dist} · pull ${c.pull} · height ${c.height} · swing ${c.swing} · fov ${c.fov} · ahead ${c.ahead} · side ${c.right}` +
      ` (screen x${(rig.distScale || 1).toFixed(2)})`;
  };
  const commit = () => { Object.assign(rig.iso, settings.cam); saveSettings(settings); sync(); };
  for (const k of Object.keys(fields)) $(`c-${k}`).oninput = (e) => { settings.cam[k] = parseFloat(e.target.value); commit(); };
  $('cam-reset').onclick = () => { settings.cam = { ...CAM_DEFAULTS }; commit(); };
  $('cam-copy').onclick = () => {
    const text = $('cam-readout').textContent;
    const done = () => { setMega($('cam-copy'), 'Copied'); setTimeout(() => setMega($('cam-copy'), 'Copy'), 1400); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => selectReadout());
    else selectReadout();
  };
  const selectReadout = () => { const r = document.createRange(); r.selectNodeContents($('cam-readout')); getSelection().removeAllRanges(); getSelection().addRange(r); };
  commit();
}

function fmtTime(s) {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function makeGrain() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const d = g.createImageData(256, 256);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = 200 + Math.random() * 55;
    d.data[i] = v; d.data[i + 1] = v * 0.98; d.data[i + 2] = v * 0.94; d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  document.documentElement.style.setProperty('--grain', `url(${c.toDataURL()})`);
}

// debug handle
window.oddcc = { get L() { return L; }, get player() { return player; }, get drones() { return drones; }, get world() { return world; }, toonUniforms, scene, rig, settings, lighting, get hud() { return hud; } };
