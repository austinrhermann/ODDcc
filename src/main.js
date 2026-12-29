// Entry point: renderer and scene setup, the screen flow (loading > title > route pick > ride >
// death/delivered), the per-frame loop and the settings/camera panels. Owns no game rules itself:
// it steps Player, Drones and World, routes their events to the camera and HUD, and renders.
// window.oddcc exposes the live objects for debugging from the console.
import * as THREE from 'three';
import { loadAssets, screenUrls } from './assets.js';
import { Lighting, QUALITY_MAX, loadSettings, saveSettings, pickLook } from './lighting.js';
import { Weather } from './weather.js';
import { generateLevel, SEC, frameAt } from './track.js';
import { World } from './world.js';
import { Player, EXHAUST_HOLES, BOOST_JET } from './player.js';
import { vehicleMaterial, useCars } from './vehicles.js';
import { bakeShells } from './carshells.js';
import { Drones } from './drones.js';
import { BoostFlame, Fires } from './fires.js';
import { CameraRig, CAM_DEFAULTS, CAM_VERSION } from './camera.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { megaSvg, megaize, megaWords, setMega } from './megafont.js';
import { toonUniforms, MATERIALS } from './materials.js';
import { PSX, PsxPass, applyPsx, psxMaterialTextures } from './psx.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { Net, COLORS, cleanName } from './net.js';
import { Race, paintRider, startSpot, RIDER_HEX, COUNTDOWN, BOT_NAMES } from './race.js';
import { Music } from './music.js';
import { Sfx, MIX, TUNE, MIX_DEFAULT, TUNE_DEFAULT } from './sfx.js';
import { Vista } from './vista.js';
import { addLight } from './lod.js';
import { deliveryScore, fetchBoard, submitScore, BOARD_SIZE } from './score.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'title', 'route', 'race', 'podium', 'board', 'how', 'settings', 'camera', 'pause', 'death', 'done'];
function show(name) {
  for (const s of SCREENS) $(`screen-${s}`).classList.toggle('hidden', s !== name);
}

screenUrls();
makeGrain();
queueMicrotask(menuStatic); // once the module has run (its constants sit further down)

const params = new URLSearchParams(location.search);
const settings = loadSettings();
// a new default camera replaces the saved one once
if (settings.camV !== CAM_VERSION) { settings.cam = { ...CAM_DEFAULTS }; settings.camV = CAM_VERSION; }
settings.cam = { ...CAM_DEFAULTS, ...(settings.cam || {}) };
const canvas = $('gl');
// with the PS1 look only one flat picture is drawn to the canvas, so smoothing its edges at full size is
// wasted (it's set for good here: switching the look off mid-session leaves edges unsmoothed until a reload)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.quality >= QUALITY_MAX, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
// PCF, not PCFSoft: three r187 dropped PCFSoft and swaps it out at the first shadow render, which
// recompiles every shader (a ~1 s freeze at the start of a route) and keeps both sets of programs
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
// the PS1 look: the scene draws at 240 lines and comes up in hard, dithered pixels (psx.js)
const psx = new PsxPass(renderer);
renderer.psxPass = psx;
PSX.enabled = settings.quality < QUALITY_MAX;
const lighting = new Lighting(scene, renderer);
const rig = new CameraRig(innerWidth / innerHeight);
const input = new Input();
const music = new Music();
music.setVolume(settings.music);
const sfx = new Sfx(music.ctx);
sfx.setVolume(settings.sfx);

const save = JSON.parse(localStorage.getItem('oddcc.save.v1') || '{"credits":0,"best":0}');
const persist = () => localStorage.setItem('oddcc.save.v1', JSON.stringify(save));

let assets, world, player, drones, hud, boostFlame, race, weather, vista, crossFx;
let tunnelDark = 0; // 0 open sky .. 1 inside a tunnel or the handlebar view
let roofK = 0; // 0 open sky .. 1 under a tunnel's roof (for its sound)
const WET_GRIP = 0.16; // share of cornering grip lost on a soaked road
let state = 'loading';
let L = null;
let level = 1;
let t = 0;
let endTimer = 0;
const FPS_MAX = 61; // the frame-rate slider's top stop: no cap
const OUTRO_SPEED = 29.4; // m/s up the on-ramp and down the off-ramp (40% over the REF 050 animation's pace)
let pendingEnd = null;
let fpvK = 0;
const shadowFocus = new THREE.Vector3();
const cutV = new THREE.Vector3();
const cutP = new THREE.Vector3();
const cutF = {};
const CUTOUT = true; // a small, soft dithered hole just round the front of the bike (the owner's pick)
const CUT_AHEAD = 15; // metres up the road where the see-through cone is widest
const bufSize = new THREE.Vector2();

function resize() {
  // the quality slider: the middle stop is the PS1 look at its own line count; the stops go down from it
  // to Low and up to Max's lines in equal ratios either side, and Max is the picture without the look
  const q = settings.quality, low = PSX.internalHeight;
  settings.hq = q >= QUALITY_MAX || !matchMedia('(pointer: coarse)').matches; // full pixels, sharper shadows
  const top = Math.max(innerHeight * Math.min(devicePixelRatio, 2), low * 1.5);
  const mid = QUALITY_MAX / 2, off = (Math.min(q, QUALITY_MAX - 1) - mid) / mid; // -1 Low .. 0 the middle .. 1 Max
  const lines = low * (off < 0 ? Math.pow(PSX.lowest, -off) : Math.pow(top / low, off));
  const pr = Math.min(devicePixelRatio, settings.hq ? 2 : Math.max(1.25, lines / innerHeight));
  renderer.setPixelRatio(pr);
  renderer.setSize(innerWidth, innerHeight, false);
  psx.resize(innerWidth, innerHeight, lines);
  rig.resize(innerWidth / innerHeight);
}
addEventListener('resize', resize);
resize();

// ---------------- boot ----------------
(async function boot() {
  show('loading');
  assets = await loadAssets((p) => { $('load-fill').style.width = `${Math.round(p * 100)}%`; });
  useCars(assets.cars);
  bakeShells(renderer);
  world = new World(scene, assets, settings);
  // a clean copy of the courier for the other RACE riders, taken before the player's own bike is dressed
  addLight(assets.gltf.courier_bike.scene); // before it's cloned, so every rider has it
  const riderTemplate = cloneSkinned(assets.gltf.courier_bike.scene);
  player = new Player(scene, assets.gltf.courier_bike);
  drones = new Drones(scene, assets.gltf.drone);
  drones.litter = world.litter; // a crashing drone scatters the junk where it lands
  drones.cam = rig.cam;
  // what the crossed towers throw about when they come down (World.updateCrossed)
  crossFx = {
    sprite: (p, o) => drones.sprite(p, o),
    rubble: (p, n, floorY) => drones.rubble(p, n, floorY),
    shake: (k) => { rig.shake = Math.max(rig.shake, k); },
    blast: (s, x, r) => world.litter.blast(s, x, r),
    sound: (stage, p) => sfx.towers(stage, p),
  };
  boostFlame = new BoostFlame(scene);
  boostFlame.mount(player.lean, EXHAUST_HOLES, BOOST_JET); // fixed to the tailpipe, turning with the bike
  weather = new Weather(scene, { phone: input.isTouch });
  weather.set(settings.storms ? 'cycle' : 'clear');
  race = new Race(scene, riderTemplate, assets.gltf.courier_bike.animations, drones);
  race.onResults = () => { if (state === 'podium') showPodium(); };
  hud = new Hud(assets);
  // the handlebar phone shows the live 0-MEGA HUD
  const screens = [];
  player.model.traverse((o) => {
    if (o.isMesh && [].concat(o.material).some((m) => m.name === 'UI')) {
      o.material = new THREE.MeshBasicMaterial({ map: hud.texture, toneMapped: false, fog: false });
      screens.push(o);
    }
  });
  growPhone(screens[0]);
  // with the PS1 look its screen is drawn again at full resolution, so it stays readable (psx.js)
  psx.setOverlay(screens);
  lighting.apply(settings);
  for (const m of MATERIALS) psxMaterialTextures(m);
  await warmShaders();
  // the start screen's live view (vista.js), set up behind the title
  vista = new Vista({ scene, world, player, drones, weather, lighting, settings, rig, template: race.template, animations: race.animations });
  vista.enter();
  buildSettingsUI();
  wireButtons();
  input.onPause = () => { if (state === 'play') pause(); else if (state === 'paused') resume(); };
  document.querySelectorAll('.screen').forEach((s) => megaize(s));
  if (params.has('level')) { level = Math.max(1, parseInt(params.get('level'), 10) || 1); }
  show('title');
  state = 'title';
  requestAnimationFrame(loop);
  // an invite link drops straight into that lobby
  if (params.has('race')) openLobby(params.get('race'));
})();

// ---------------- levels ----------------
// The route pick offers three drops, A to C, each this many routes harder than where you are
const ROUTE_STEP = [0, 0, 2]; // A is the gentlest tier of this route; B the old A, C the old B
let picks = [];
let pick = 0;

/** The route pick screen: three routes generated for real, drawn like the phone's GPS map. */
let rerolls = 0; // NEW on the route screen: a fresh set of three (moves on from a fixed ?seed too)
function openRoutes(n, fresh = false) {
  level = n;
  rerolls = fresh ? rerolls + 1 : 0;
  const seed0 = params.has('seed') && !fresh ? parseInt(params.get('seed'), 10) : ((params.has('seed') ? parseInt(params.get('seed'), 10) + rerolls * 104729 : Math.random() * 2 ** 31) >>> 0);
  picks = makePicks(level, seed0);
  $('routes').innerHTML = routeCards(picks);
  $('routes').querySelectorAll('.route-card').forEach((b) => (b.onclick = () => choose(+b.dataset.i)));
  $('btn-route-go').disabled = false;
  choose(Math.min(pick, 2));
  show('route');
  state = 'route';
}

const makePicks = (lv, seed0) => ROUTE_STEP.map((k, i) => generateLevel(lv + k, (seed0 + i * 7919) >>> 0, i));

function routeCards(list) {
  return list.map((Lp, i) => `
    <button class="route-card" data-i="${i}" aria-label="Route ${'ABC'[i]}">
      <div class="letter">${megaSvg('ABC'[i])}</div>
      <div class="map">${routeSvg(Lp)}</div>
      <div class="tough"><i style="width:${Math.round(((i + 1) / 3) * 100)}%"></i></div>
      <div class="stat">${megaSvg(`${((Lp.exitS - Lp.rampUpS) / 1609.344).toFixed(1)} MI`)}</div>
      <div class="stat">${megaSvg(fmtTime(Lp.timeLimit))}</div>
    </button>`).join('');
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

function prepareLevel(Lp, racing = false) {
  vista.exit();
  pendingScore = null; // an unsent run is let go once the next one starts
  racePosted = false;
  L = Lp;
  raceMode = racing;
  world.setLevel(L);
  player.setLevel(L);
  drones.setLevel(L, L.seed, racing);
  weather.setLevel(L, L.seed);
  paintRider(player.model, racing ? rider.color : 'yellow');
  if (racing) {
    const st = startSpot(L, Math.max(0, net.players.findIndex((p) => p.id === net.id)));
    player.s = st.s;
    player.x = st.x;
  } else race.end();
  t = 0;
  endTimer = 0;
  pendingEnd = null;
  rig.outro = null;
  rig.o = 0;
  rig.setMode('iso');
  world.prewarm(player.s);
  player.update(0.001, { steer: 0, gas: false, brake: false }, []);
  rig.snap(L, player);
  lighting.follow(player.root.position, player.F?.fwd);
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
    if (kind === 'batch') {
      // batched meshes (litter, wrecks) compile their own shader variant
      for (const tint of [false, true]) {
        const bm = new THREE.BatchedMesh(1, geo.attributes.position.count, geo.index.count, m);
        const id = bm.addInstance(bm.addGeometry(geo));
        if (tint) bm.setColorAt(id, new THREE.Color(1, 1, 1)); // litter tints each piece: its own variant
        g.add(bm);
      }
      return;
    }
    g.add(kind === 'sprite' ? new THREE.Sprite(m) : kind === 'inst' ? new THREE.InstancedMesh(geo, m, 1)
      : kind === 'points' ? new THREE.Points(geo, m) : new THREE.Mesh(geo, m));
  };
  for (const m of MATERIALS) {
    if (m.isSpriteMaterial) stand(m, 'sprite');
    else { stand(m, 'mesh'); stand(m, 'inst'); }
  }
  // the world's own materials, some only used once a chunk with them streams in (the street lamps'
  // glow compiled 40 ms into a ride before this)
  const walk = (v) => {
    if (!v) return;
    if (v.isMaterial) { stand(v, 'mesh'); stand(v, 'inst'); return; }
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object' && !v.isTexture) Object.values(v).forEach(walk);
  };
  walk(world.mats);
  stand(vehicleMaterial(), 'batch');
  stand(vehicleMaterial(), 'mesh');
  scene.traverse((o) => {
    if (o.isBatchedMesh && o.material) { stand(o.material, 'batch'); return; }
    if (!o.material || o.isSkinnedMesh || o.isBatchedMesh) return;
    const kind = o.isSprite ? 'sprite' : o.isInstancedMesh ? 'inst' : o.isPoints ? 'points' : o.isMesh ? 'mesh' : null;
    if (kind) for (const m of [].concat(o.material)) stand(m, kind);
  });
  const fires = new Fires();
  for (const m of [...fires.flames, ...fires.halos]) stand(m, 'sprite');
  stand(fires.pool, 'mesh');
  stand(new THREE.SpriteMaterial({ map: drones.tex.puff, transparent: true, depthWrite: false }), 'sprite');
  stand(new THREE.SpriteMaterial({ map: drones.tex.dash, transparent: true, depthWrite: false }), 'sprite');
  g.traverse((o) => { o.frustumCulled = false; o.castShadow = o.receiveShadow = !o.isSprite; });
  // RACE riders: animated (skinned) models the boxes above can't stand in for, in every paint, so
  // their shaders and shadow shaders are ready before a race starts rather than compiling at the line
  const riders = COLORS.map((c) => {
    const b = new Player(scene, { scene: cloneSkinned(race.template), animations: race.animations }, { remote: true });
    paintRider(b.model, c);
    b.root.position.copy(rig.cam.position).add(new THREE.Vector3(0, -1, -4).applyQuaternion(rig.cam.quaternion));
    b.root.traverse((o) => { o.frustumCulled = false; });
    return b;
  });
  scene.add(g);
  // and every effect texture goes up to the GPU now, not the first time it's drawn
  for (const t of Object.values(drones.tex)) renderer.initTexture(t);
  // twice: for the screen, and for the PS1 look's low-res target (which takes linear colour, its own
  // shader variant), so switching it never compiles mid-ride
  await renderer.compileAsync(scene, rig.cam);
  renderer.setRenderTarget(psx.rt);
  await renderer.compileAsync(scene, rig.cam);
  renderer.render(scene, rig.cam);
  renderer.setRenderTarget(null);
  renderer.render(scene, rig.cam);
  renderer.compile(psx.qscene, psx.qcam); // and the PS1 pass
  psx.overlayOn = true; // and the full-resolution phone over it
  psx.render(scene, rig.cam);
  psx.overlayOn = false;
  scene.remove(g);
  for (const b of riders) { scene.remove(b.root); if (b.pkgGlow) scene.remove(b.pkgGlow); }
  g.traverse((o) => (o.isInstancedMesh || o.isBatchedMesh) && o.dispose());
  geo.dispose();
}

// the opening shot: the courier rides up the on-ramp loop on their own, seen from high and wide
// like the closing shot, and the controls, the phone and the clock come in as they join the freeway
let opening = false;
const OPENING_END = 22; // m before the top of the on-ramp where the rider takes over

function startRide() {
  show(null);
  state = 'play';
  music.newRide();
  opening = true;
  rig.outro = L.entryView;
  rig.o = 1;
}

function endOpening() {
  opening = false;
  rig.outro = null; // lifts back down into the chase view
  $('hud').classList.remove('hidden');
  $('touch').classList.toggle('hidden', !input.isTouch);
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
    sfx.cue(raceMode ? 'finish' : 'deliver');
    // delivered: hand the bike to the autopilot and lift the camera into the closing shot
    $('touch').classList.add('hidden');
    input.releaseStick();
    rig.outro = L.exitView;
  }
}

function finishEnd() {
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  hud.toastEl.classList.remove('show');
  if (raceMode) {
    countdownEl.classList.add('hidden');
    showPodium();
    return;
  }
  if (pendingEnd === 'done') {
    const remaining = Math.max(0, L.timeLimit - t);
    const sc = deliveryScore(L, remaining, !!drones.rival?.won, player.hasPackage);
    save.best = Math.max(save.best, level);
    persist();
    $('done-stats').innerHTML = scoreRows(sc);
    pendingScore = { score: sc.total, mode: 'D', route: 'ABC'[L.tier ?? 0] };
    show('done');
    sfx.cue('payout');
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
let last = performance.now(), due = 0;
function loop(now) {
  requestAnimationFrame(loop);
  // the frame-rate cap (settings.fps, FPS_MAX is none): skip screen refreshes until the next frame is due
  if (settings.fps < FPS_MAX) {
    const gap = 1000 / settings.fps;
    if (now < due - 2) return; // 2 ms early is close enough: refreshes don't land on the gap exactly
    due = now - due > gap ? now + gap : due + gap; // fell behind: start counting again from now
  }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  // the host's bots ride on to the line after the host has finished
  if (state === 'podium' && raceMode && net?.isHost) race.tickBots(dt);
  // the music builds over the ride, from the top of the on-ramp to the delivery; menus get the groove
  const riding = L && (state === 'play' || state === 'paused');
  sfx.update(state === 'play' && !!L, {
    player, cam: rig.cam, drones, weather, tunnel: tunnelDark, roof: roofK, dt, fires: world?.fires,
    riders: raceMode ? [...race.ghosts.values()].map((g) => g.bike) : null,
    timeLeft: L && !raceMode && !opening && !pendingEnd ? L.timeLimit - t : null,
  });
  music.update(riding ? 'ride' : 'menu', riding ? (player.s - L.rampUpS) / (L.exitS - L.rampUpS) : 0, state === 'paused');
  // the title and the settings opened from it sit over the start screen's live view
  if (menuView()) {
    if (!vista.on) vista.enter();
    vista.update(dt);
    psx.overlayOn = false;
    psx.render(scene, rig.cam);
    return;
  }
  if (!L || !['play', 'paused', 'dead', 'done'].includes(state)) return;

  if (state === 'play') step(dt);
  // weather, then the light: the storm over the preset, darkened again in tunnels
  weather.cloudy = lighting.cloudy;
  weather.update(state === 'dead' || state === 'done' ? 0 : dt, state === 'play', { cam: rig.cam, look: rig.look, player, tunnel: tunnelDark });
  lighting.setWeather(THREE.MathUtils.smoothstep(weather.w, 0, 0.85), weather.flash, weather.style);
  lighting.setTunnel(tunnelDark);
  // thin the fog for the closing shot so the whole off-ramp reads from up high
  scene.fog.density = lighting.fogNow * (1 - 0.7 * rig.o) * (1 - 0.8 * (rig.fallWide || 0));
  // (drawn far back from a fall, the air clears, or there'd be nothing to see)
  toonUniforms.uHazeNear.value = HAZE_NEAR + 60 * (rig.fallWide || 0);
  toonUniforms.uHazeFar.value = HAZE_FAR + 70 * (rig.fallWide || 0);
  player.setLights(Math.max(lighting.darkNow, tunnelDark));
  world.update(player.s, player.root.position);
  if (state === 'play') world.updateCrossed(dt, player, crossFx);
  world.fires.update(performance.now() / 1000, Math.max(lighting.darkNow, lighting.tunnelDim || 0, THREE.MathUtils.clamp(settings.fog, 0, 1)), L, player.s - 6, rig.cam.position.y);
  const e = rig.update(state === 'play' ? dt : 0.0001, L, player);
  player.updateHead(rig.cam);
  boostFlame.update(state === 'play' ? dt : 0, performance.now() / 1000, state === 'play' && player.boosting,
    player.exhaustPos, player.exhaustDir, player.v, rig.cam, Math.max(lighting.darkNow, lighting.tunnelDim || 0));
  drones.updateFlame(state === 'play' ? dt : 0, performance.now() / 1000, rig.cam, Math.max(lighting.darkNow, lighting.tunnelDim || 0));
  // the shadow box starts at the courier and runs on down the way the camera looks
  lighting.follow(player.root.position, shadowFocus.subVectors(rig.look, rig.cam.position));
  updateCutout(e);
  fpvK = e;
  drones.fpv = e;
  hud.setFpv(e);
  hud.update(state === 'play' ? dt : 0, {
    L, P: player, time: t, rivalS: drones.rival ? drones.rival.s : 0, chase: drones.chase, drones, fpv: e,
    racers: raceMode ? [...race.ghosts.entries()].map(([id, g]) => ({ s: g.bike.s, x: g.bike.x, hex: RIDER_HEX[race.colorOf(id)] })) : null,
    meHex: raceMode ? RIDER_HEX[rider.color] : null,
  });
  lighting.placeOrb(rig.cam);
  psx.overlayOn = rig.k > 0.6; // the phone sharp only when it is big in the handlebar view
  psx.render(scene, rig.cam);
}

/** Open a see-through hole in buildings and overpasses that stand between the camera and the courier. */
function updateCutout(e) {
  const U = toonUniforms;
  // the opening and closing shots look down from high up: let the courier vanish behind things
  U.uCutOn.value = CUTOUT && e < 0.5 && !rig.outro ? 1 : 0;
  if (!U.uCutOn.value) return;
  rig.cam.updateMatrixWorld();
  psx.bufferSize(bufSize); // the cut-out works in the pixels the scene is drawn at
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
  U.uCutR.value = m * 0.25;
  U.uCutR2.value = m * 0.4;
}

// the red boost arrow comes up once the tank is full, fades as it's used, and goes when it's empty
let shownCharge = -1, shownState = 'out', boostUp = false; // the arrow starts hidden (class out in index.html)
function updateBoostButton() {
  const el = $('boost');
  if (player.nitro >= 0.999) boostUp = true;
  else if (player.nitro <= 0.01) boostUp = false;
  const c = Math.round(player.nitro * 50) / 50;
  if (c !== shownCharge) { el.style.setProperty('--charge', c); shownCharge = c; }
  const st = !boostUp ? 'out' : player.boosting ? 'on' : '';
  if (st !== shownState) { el.classList.toggle('on', st === 'on'); el.classList.toggle('out', st === 'out'); shownState = st; }
}

/** Autopilot for the opening ride up the on-ramp and the closing ride down the off-ramp: hold the lane centre at a steady pace. */
function outroDrive() {
  const steer = THREE.MathUtils.clamp(-player.x * 0.6 - player.xdot * 0.12, -1, 1);
  return { steer, gas: player.v < OUTRO_SPEED, brake: player.v > OUTRO_SPEED + 4, boost: false, auto: true };
}

const HAZE_NEAR = toonUniforms.uHazeNear.value, HAZE_FAR = toonUniforms.uHazeFar.value; // m (materials.js)
let scrapeT = 0;
function step(dt) {
  // after the delivery the courier rides the off-ramp on their own for the closing shot
  const auto = pendingEnd === 'done' || opening;
  // RACE: everyone waits on the line for the 3-2-1
  const held = raceMode && countdown > 0;
  if (raceMode) tickCountdown(dt);
  const inp = auto ? outroDrive()
    : pendingEnd || held ? { steer: 0, gas: false, brake: true, assist: true } : input.read();
  // on the line the gas only revs the engine (sfx.js), it doesn't move the bike
  player.rev = held && !auto && input.read().gas ? 1 : 0;
  player.update(dt, inp, drones.debrisHazards);
  // the ramp shots run faster than the early routes' top speed, so the autopilot is allowed past it
  if (auto && player.v < OUTRO_SPEED) player.v = Math.min(OUTRO_SPEED, player.v + 12 * dt);
  updateBoostButton();
  if (player.skid.rear > 0.25) drones.tireSmoke(player.rearPos, player.skid.rear, dt);
  // grinding along a barrier throws a steady trickle of sparks
  scrapeT -= dt;
  if (player.scrape && player.v > 8 && scrapeT <= 0) { scrapeT = 0.07; drones.impactFx(player, player.scrape, 0); } // scrape is the side the barrier is on
  if (player.boosting) drones.exhaust(player.exhaustPos, player.F.fwd, player.v, dt);
  const riders = raceMode ? [...race.ghosts.values()].map((g) => g.bike) : [];
  for (const p of world.litter.update(dt, player, riders, drones.list)) {
    sfx.debris(p);
    if (p.cls.wake === 0 || p.name === 'ribs' || p.name === 'skull') drones.dust(p, player.v);
    // running over something solid jolts the camera (it never slows the bike)
    if (p.cls.wake === 0 || p.name === 'ribs') rig.shake = Math.max(rig.shake, 0.16);
  }
  if (opening && player.s > L.rampUpS - OPENING_END) endOpening();
  if (!pendingEnd && !opening && !held) t += dt; // the clock starts on the freeway and stops at the delivery
  const events = netEvents.splice(0);
  drones.update(dt, t, player, events);
  if (raceMode) race.update(dt, player, events, held, t);

  for (const ev of [...player.events, ...events]) {
    sfx.event(ev);
    switch (ev.type) {
      // the world tells the story: no pop-up text during the ride
      case 'crash': rig.shake = 1; drones.impactFx(player, -Math.sign(player.kick) * 0.5, 1); break;
      case 'shift': rig.shake = Math.max(rig.shake, 0.18); break; // the jolt of the gear going in
      case 'bump': rig.shake = Math.max(rig.shake, 0.35); drones.impactFx(player, -Math.sign(player.kick), 0.6); break;
      case 'roof': rig.shake = Math.max(rig.shake, 0.3); break; // off the top of a wreck
      case 'fall': rig.shake = 0.5; break;
      case 'explode': rig.shake = 1; drones.bikeBlast(player, ev.floor); break;
      case 'latched': rig.shake = Math.max(rig.shake, 0.35); break;
      case 'tug': rig.shake = Math.max(rig.shake, 0.25); break;
      case 'stolen': rig.shake = 0.5; break;
      case 'recovered': player.flashPackage(); rig.shake = Math.max(rig.shake, 0.2); break;
      case 'impact':
        rig.shake = Math.max(rig.shake, ev.remote ? 0.4 : 0.9);
        // the other riders get this wreck on their road too
        if (raceMode && !ev.remote) net?.send({ t: 'wreck', s: Math.round(ev.s * 10) / 10, x: Math.round(ev.x * 100) / 100 });
        break;
      case 'bash': rig.shake = Math.max(rig.shake, ev.hard ? 0.6 : 0.3); drones.impactFx(player, ev.at ?? -Math.sign(player.kick), ev.hard ? 1 : 0.55); break;
      case 'rival-bump': rig.shake = Math.max(rig.shake, 0.4); drones.impactFx(player, ev.at, ev.hard ? 1 : 0.6); break;
      case 'hit-by-drone': if (player.invuln <= 0 && !player.falling) player.crash({ type: 'debris' }, 0); break;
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
  tunnelDark = Math.max(tunnelK, fpvK); // applied with the weather in loop()
  roofK = tunnelK;
  player.grip = 1 - WET_GRIP * weather.wet;

  if (!pendingEnd) {
    if (t >= L.timeLimit && !raceMode) endRun('time');
    if (player.s >= L.exitS) { if (raceMode) race.finish(t, player.hasPackage); endRun('done'); }
  } else {
    endTimer -= dt;
    if (endTimer <= 0 || (pendingEnd === 'done' && player.s >= L.endS)) finishEnd();
  }
}


// ---------------- RACE ----------------
// Up to three couriers on one route (net.js holds the lobby, race.js the riding together).
let net = null;
let raceMode = false;
let countdown = 0; // s left of the 3-2-1 on the line
let goT = 0; // s the GO stays up after it
const countdownEl = $('countdown');
let shownCount = '';
const netEvents = []; // other riders' wrecks landing on this road, handled on the next step
const rider = { name: 'RIDER', color: 'yellow', ...JSON.parse(localStorage.getItem('oddcc.rider.v1') || '{}') };
if (!COLORS.includes(rider.color)) rider.color = rider.color === 'red' ? 'orange' : 'yellow'; // red became orange
const saveRider = () => localStorage.setItem('oddcc.rider.v1', JSON.stringify(rider));
const RACE_LEVEL = 2; // route A in the lobby is this route number; B and C are harder (ROUTE_STEP)
const newSeed = () => (Math.random() * 2 ** 31) >>> 0;
let lobbyKey = '';
let lobbyNote = ''; // an error or notice under the rider list; otherwise it shows the lobby code
let previewsDone = false;
// the route picked while no lobby is open (no connection): the screen still works for a solo delivery
let soloRoute = { level: RACE_LEVEL, seed: newSeed(), pick: 0 };
const lobbyRoute = () => net?.route || (net ? null : soloRoute);

function wireRace() {
  const name = $('race-name');
  name.value = rider.name;
  name.oninput = () => { rider.name = cleanName(name.value); saveRider(); net?.setMe(rider.name, rider.color); };
  name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); }; // typing is not riding
  $('race-colors').querySelectorAll('.rider').forEach((b) => (b.onclick = () => {
    rider.color = b.dataset.c;
    saveRider();
    net?.setMe(rider.name, rider.color);
    renderLobby();
  }));
  $('btn-race-share').onclick = shareInvite;
  $('btn-race-bots').onclick = () => { if (net?.isHost && state === 'lobby') net.toggleBots(BOT_NAMES); };
  $('btn-race-back').onclick = leaveRace;
  $('btn-race-new').onclick = () => {
    if (net?.isHost) net.setRoute({ level: RACE_LEVEL, seed: newSeed(), pick: net.route?.pick ?? 0 });
    else if (!net) { soloRoute = { ...soloRoute, seed: newSeed() }; renderLobby(); }
  };
  $('btn-race-go').onclick = () => {
    if (state !== 'lobby') return;
    const r = lobbyRoute();
    if (!r) return;
    // alone (no bots, no friends, or no connection): a delivery against the drone and the clock
    if (!net || (net.isHost && net.players.length <= 1)) {
      net?.close();
      net = null;
      picks = makePicks(r.level, r.seed);
      pick = r.pick;
      level = r.level;
      state = 'route';
      rideRoute();
      return;
    }
    if (!net.isHost || !net.route) return;
    net.setStarted(true);
    net.send({ t: 'go' });
    startRace();
  };
  $('btn-podium-again').onclick = () => { if (!net) { leaveRace(); return; } if (net.isHost) net.setStarted(false); showLobby(); };
  $('btn-podium-title').onclick = leaveRace;
}

/** Open a new lobby, or join the one with this code (from an invite link). */
async function openLobby(code) {
  if (net) { showLobby(); return; }
  net = new Net();
  const me = net;
  net.onLobby = () => { if (state === 'lobby') renderLobby(); };
  net.onMessage = onNet;
  net.onClose = () => {
    if (net !== me) return;
    // the host left: back out of the lobby, or finish the ride alone
    if (state === 'lobby' || state === 'podium') { leaveRace(); return; }
    net.close();
  };
  lobbyNote = code ? 'JOINING' : 'OPENING LOBBY';
  showLobby();
  try {
    if (code) await net.join(code, rider.name, rider.color);
    else {
      await net.host(rider.name, rider.color);
      net.setRoute({ level: RACE_LEVEL, seed: newSeed(), pick: 0 });
    }
    lobbyNote = '';
  } catch (e) {
    if (net !== me) return;
    lobbyNote = e.message === 'full' ? 'LOBBY FULL' : code && (e.type === 'peer-unavailable' || e.message === 'timeout') ? 'LOBBY NOT FOUND' : 'NO CONNECTION';
    net.close();
    net = null;
  }
  if (state === 'lobby') renderLobby();
}

function showLobby() {
  state = 'lobby';
  show('race');
  if (!previewsDone) { previewsDone = true; drawRiderPreviews(); }
  renderLobby();
}

function renderLobby() {
  if (net?.me?.color) rider.color = net.me.color; // the host may have handed us a free colour
  const players = net?.players || [];
  const taken = new Set(players.filter((p) => p.id !== net.id).map((p) => p.color));
  $('race-colors').querySelectorAll('.rider').forEach((b) => {
    b.classList.toggle('on', b.dataset.c === rider.color);
    b.disabled = taken.has(b.dataset.c);
  });
  $('race-players').innerHTML = players.map((p) =>
    `<span class="who"><i class="dot" style="background:${RIDER_HEX[p.color]}"></i><span class="mega-run">${megaWords(p.name)}</span></span>`).join('');
  const r = lobbyRoute();
  const box = $('race-routes');
  if (r) {
    const key = `${r.level}:${r.seed}`;
    if (key !== lobbyKey) {
      lobbyKey = key;
      box.innerHTML = routeCards(makePicks(r.level, r.seed));
      box.querySelectorAll('.route-card').forEach((b) => (b.onclick = () => {
        if (net?.isHost) net.setRoute({ ...net.route, pick: +b.dataset.i });
        else if (!net) { soloRoute = { ...soloRoute, pick: +b.dataset.i }; renderLobby(); }
      }));
    }
    box.querySelectorAll('.route-card').forEach((b) => { b.classList.toggle('on', +b.dataset.i === r.pick); b.disabled = !!net && !net.isHost; });
  } else { box.innerHTML = ''; lobbyKey = ''; }
  const host = !net || net.isHost; // (no lobby open: it's yours to pick and ride alone)
  $('btn-race-go').classList.toggle('hidden', !host);
  $('btn-race-new').classList.toggle('hidden', !host);
  $('btn-race-bots').classList.toggle('hidden', !host);
  $('btn-race-bots').disabled = !net?.peer;
  $('btn-race-bots').classList.toggle('on', players.some((p) => p.bot));
  $('btn-race-go').disabled = !r;
  $('btn-race-share').disabled = !net?.peer;
  setMega($('race-status'), lobbyNote || (net?.peer ? `LOBBY ${net.code}${host ? '' : ' - WAITING FOR HOST'}` : ''));
}

/** The invite: the phone's share sheet, or the link on the clipboard. */
async function shareInvite() {
  if (!net?.peer) return;
  const url = net.link;
  if (navigator.share) {
    try { await navigator.share({ title: 'ODDCC race', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); lobbyNote = 'LINK COPIED'; } catch { lobbyNote = `CODE ${net.code}`; }
  renderLobby();
  setTimeout(() => { lobbyNote = ''; if (state === 'lobby') renderLobby(); }, 2500);
}

function onNet(m) {
  if (m.t === 'go') { if (state === 'lobby' || state === 'podium') startRace(); }
  else if (m.t === 'wreck') { if (raceMode && L) drones.addWreck(m.s, m.x, player, netEvents, true); }
  else race.onMessage(m);
}

function startRace() {
  const r = net.route;
  const Lp = generateLevel(r.level + ROUTE_STEP[r.pick], (r.seed + r.pick * 7919) >>> 0, r.pick);
  state = 'loadingRoute';
  setTimeout(() => {
    if (!net) return;
    prepareLevel(Lp, true);
    race.begin(L, net);
    show(null);
    state = 'play';
    music.newRide();
    rig.outro = null;
    rig.o = 0;
    endOpening();
    countdown = COUNTDOWN;
    goT = 0.8;
    shownCount = '';
    countdownEl.classList.remove('hidden');
    rig.snap(L, player);
  }, 40);
}

function tickCountdown(dt) {
  let txt = '';
  if (countdown > 0) { countdown -= dt; txt = countdown > 0 ? String(Math.ceil(countdown)) : 'GO'; }
  else if (goT > 0) { goT -= dt; txt = goT > 0 ? 'GO' : ''; }
  if (txt === shownCount) return;
  if (txt) sfx.cue(txt === 'GO' ? 'go' : 'count');
  shownCount = txt;
  countdownEl.classList.toggle('hidden', !txt);
  if (txt) setMega(countdownEl, txt);
}

function leaveRace() {
  net?.close();
  net = null;
  race.end();
  raceMode = false;
  countdownEl.classList.add('hidden');
  for (const id of ['hud', 'touch']) $(id).classList.add('hidden');
  if (params.has('race')) {
    params.delete('race');
    history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : ''));
  }
  state = 'title';
  show('title');
}

/** A score's lines and total for the done and podium screens, in the 0-MEGA hand. */
function scoreRows(sc) {
  const row = (k, v, cls = '') => `<span class="mega-run ${cls}">${megaWords(k)}</span><span class="mega-run ${cls}${v < 0 ? ' lost' : ''}">${megaWords(`${v >= 0 ? '+' : ''}${v}`)}</span>`;
  return sc.rows.map(([k, v]) => row(k, v)).join('') +
    (sc.mult > 1 ? `<span class="mega-run">${megaWords('Route bonus')}</span><span class="mega-run">${megaWords(`x${sc.mult}`)}</span>` : '') +
    `<span class="mega-run total">${megaWords('Points')}</span><span class="mega-run total">${megaWords(String(sc.total))}</span>`;
}

// ---------------- leaderboard ----------------
// One board for everyone (api/scores.js): every delivery and race lands there under the name typed
// in, ranked by points. The last run waits in pendingScore until it's sent (once).
let pendingScore = null;
let racePosted = false; // this race's run has gone to the board
let boardBack = 'title';
async function openBoard(back) {
  boardBack = back;
  $('screen-board').classList.toggle('dim', back === 'title'); // from the title, the live view shows through
  show('board');
  const entry = $('board-entry');
  entry.classList.toggle('hidden', !pendingScore);
  if (pendingScore) {
    setMega($('board-mine'), `${pendingScore.route} ${pendingScore.mode === 'R' ? 'RACE' : 'DELIVERY'}  ${pendingScore.score}`);
    $('board-name').value = rider.name === 'RIDER' ? '' : rider.name;
    $('btn-board-send').disabled = false;
  }
  drawBoard(await fetchBoard());
}
function drawBoard(top, mine = -1) {
  const list = $('board-list');
  if (!top) { list.innerHTML = `<div class="board-row wait"><span class="mega-run">${megaWords('No signal')}</span></div>`; return; }
  if (!top.length) { list.innerHTML = `<div class="board-row wait"><span class="mega-run">${megaWords('No runs yet')}</span></div>`; return; }
  list.innerHTML = top.slice(0, BOARD_SIZE).map((q, i) => `<div class="board-row${i === mine ? ' mine' : ''}">
    <span class="rank mega-run">${megaWords(String(i + 1))}</span>
    <span class="name mega-run">${megaWords(q.name)}</span>
    <span class="kind mega-run">${megaWords(`${q.route} ${q.mode === 'R' ? 'RACE' : 'DEL'}`)}</span>
    <span class="pts mega-run">${megaWords(String(q.score))}</span>
  </div>`).join('');
}
async function sendScore() {
  if (!pendingScore) return;
  const name = cleanName($('board-name').value);
  rider.name = name;
  saveRider();
  $('btn-board-send').disabled = true;
  const rank = await submitScore({ name, ...pendingScore });
  if (rank === null) { $('btn-board-send').disabled = false; setMega($('board-mine'), 'No signal, try again'); return; }
  if (pendingScore.mode === 'R') racePosted = true;
  pendingScore = null;
  $('board-entry').classList.add('hidden');
  drawBoard(await fetchBoard(), rank - 1);
}

function showPodium() {
  state = 'podium';
  show('podium');
  const PLACE = ['1ST', '2ND', '3RD'];
  const rows = race.standings();
  const me = rows.find((q) => q.id === net?.id);
  if (me && !racePosted) pendingScore = { score: me.pts, mode: 'R', route: 'ABC'[L.tier ?? 0] };
  for (const p of race.players || []) if (!rows.some((q) => q.id === p.id)) rows.push({ id: p.id, wait: true });
  $('podium-list').innerHTML = rows.slice(0, 3).map((q, i) => `<div class="podium-row${q.wait ? ' wait' : ''}">
    <span class="place mega-run">${megaWords(q.wait ? '-' : PLACE[i])}</span>
    <i class="dot" style="background:${RIDER_HEX[race.colorOf(q.id)]}"></i>
    <span class="name mega-run">${megaWords(race.nameOf(q.id))}</span>
    <span class="time mega-run">${q.wait ? '' : megaWords(fmtTime(q.time))}</span>
    <span class="pts mega-run${q.pkg === false ? ' lost' : ''}">${q.wait ? '' : megaWords(String(q.pts))}</span>
  </div>`).join('');
}

/** A little portrait of the courier in each colour for the lobby, rendered once into its button. */
function drawRiderPreviews() {
  const S = 200;
  const pscene = new THREE.Scene();
  pscene.add(new THREE.HemisphereLight(0xfff2dd, 0x3a3428, 1.3));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(3, 5, 4);
  pscene.add(sun);
  const bike = new Player(pscene, { scene: cloneSkinned(race.template), animations: race.animations }, { remote: true });
  bike.beam.visible = false;
  bike.headGlow.visible = bike.tailGlow.visible = false;
  bike.root.rotation.y = -0.9;
  const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  cam.position.set(0, 1.7, 5.4);
  cam.lookAt(0, 0.85, 0);
  const rt = new THREE.WebGLRenderTarget(S, S, { samples: 4 });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  const buf = new Uint8Array(S * S * 4);
  for (const b of $('race-colors').querySelectorAll('.rider')) {
    paintRider(bike.model, b.dataset.c);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(pscene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, S, S, buf);
    const c = b.querySelector('canvas');
    const g = c.getContext('2d');
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) img.data.set(buf.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4); // GL rows run bottom-up
    g.putImageData(img, 0, 0);
  }
  renderer.setRenderTarget(null);
  rt.dispose();
}

// ---------------- UI wiring ----------------
function wireButtons() {
  $('btn-start').onclick = () => openLobby(); // DELIVERY: one screen for riding alone, with bots or with friends
  wireRace();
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
  // over the live view the settings are see-through, a preview of the light and weather they set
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
  $('btn-quit').onclick = () => {
    $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
    if (raceMode) { leaveRace(); return; }
    state = 'title'; show('title');
  };
  $('btn-retry').onclick = () => openRoutes(level);
  $('btn-death-title').onclick = () => { state = 'title'; show('title'); };
  $('btn-next').onclick = () => openRoutes(level + 1);
  $('btn-scores').onclick = () => openBoard('title');
  $('btn-done-board').onclick = () => openBoard('done');
  $('btn-podium-board').onclick = () => openBoard('podium');
  $('btn-board-back').onclick = () => show(boardBack);
  $('btn-board-send').onclick = sendScore;
  $('board-name').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') sendScore(); };
}
let settingsBack = 'title';

/** Whether the start screen's live view is showing: the title, or the settings and how-to opened from it. */
function menuView() {
  if (!vista || ['play', 'paused', 'dead', 'done', 'loadingRoute'].includes(state)) return false;
  const up = (n) => !$(`screen-${n}`).classList.contains('hidden');
  return up('title') || (boardBack === 'title' && up('board')) || (settingsBack === 'title' && (up('settings') || up('how')));
}

/** The quality slider: 0 the PS1 look at its lowest .. QUALITY_MAX the full picture without it. */
function setQuality(q) {
  if (q === settings.quality) return;
  if (settings.quality < QUALITY_MAX) psxQuality = settings.quality;
  settings.quality = q;
  const on = q < QUALITY_MAX;
  if (on !== PSX.enabled) {
    PSX.enabled = on;
    applyPsx();
    for (const m of MATERIALS) psxMaterialTextures(m);
  }
  resize();
  lighting.apply(settings); // the shadows' sharpness goes with it
  saveSettings(settings);
  syncSettings();
}
let psxQuality = 2; // the last stop with the PS1 look, for the ` key
let syncSettings = () => {};
// the ` key flips the PS1 look, for a before and after
addEventListener('keydown', (e) => { if (e.key === '`' && !e.repeat) setQuality(PSX.enabled ? QUALITY_MAX : psxQuality); });

function buildSettingsUI() {
  const pct = (v) => `${Math.round(v * 100)}%`;
  const fields = [['az', (v) => `${v}°`], ['el', (v) => `${v}°`], ['int', (v) => (+v).toFixed(2)],
    ['warm', (v) => (v < 0.4 ? 'Cool' : v > 0.6 ? 'Warm' : 'Grey')], ['shadow', pct], ['fog', pct],
    ['music', pct], ['sfx', pct], ['fps', (v) => (v >= FPS_MAX ? 'Max' : `${v}`)]];
  const QUALITY = ['Low', '2', '3', '4', 'Max'];
  const sync = syncSettings = () => {
    for (const [k, f] of fields) { $(`s-${k}`).value = settings[k]; setMega($(`v-${k}`), f(settings[k])); }
    $('s-quality').value = settings.quality;
    setMega($('v-quality'), QUALITY[settings.quality]);
    $('s-shadows').checked = settings.shadows;
    $('s-storms').checked = settings.storms;
    for (const k of ['day', 'night']) $(`btn-${k}`).classList.toggle('on', settings.preset === k);
    const body = settings.preset === 'night' ? 'Moon' : 'Sun'; // the same sliders move whichever is up
    for (const [k, n] of [['az', 'direction'], ['el', 'height'], ['int', 'strength']]) setMega($(`l-${k}`), `${body} ${n}`);
  };
  const commit = () => { lighting.apply(settings); music.setVolume(settings.music); sfx.setVolume(settings.sfx); saveSettings(settings); sync(); };
  for (const k of ['day', 'night']) $(`btn-${k}`).onclick = () => { if (settings.preset !== k) { pickLook(settings, k); commit(); } };
  $('btn-adv').onclick = () => { $('btn-adv').classList.toggle('open', !$('adv-box').classList.toggle('hidden')); };
  for (const [k] of fields) $(`s-${k}`).oninput = (e) => { settings[k] = parseFloat(e.target.value); commit(); };
  $('s-shadows').onchange = (e) => { settings.shadows = e.target.checked; commit(); };
  $('s-storms').onchange = (e) => { settings.storms = e.target.checked; weather.systems(settings.storms); saveSettings(settings); };
  $('s-quality').oninput = (e) => setQuality(+e.target.value);
  sync();
  buildCameraUI();
  buildMixerUI();
}

/** Third-person camera sliders, live on the paused ride, with a readout to send back. */
function buildCameraUI() {
  const FT = 3.28084, ft = (v) => +(v * FT).toFixed(1);
  const deg = (v) => `${Math.round(v)}°`, m = (v) => `${(v * FT).toFixed(1)} ft`; // (kept in metres, shown in feet)
  const fields = { dist: m, height: deg, swing: deg, fov: deg, ahead: m, right: m, pull: (v) => (+v).toFixed(2) };
  const sync = () => {
    for (const [k, f] of Object.entries(fields)) { $(`c-${k}`).value = settings.cam[k]; setMega($(`v-c-${k}`), f(settings.cam[k])); }
    const c = settings.cam;
    $('cam-readout').textContent = `camera (ft): dist ${ft(c.dist)} · pull ${c.pull} · height ${c.height} · swing ${c.swing} · fov ${c.fov} · ahead ${ft(c.ahead)} · side ${ft(c.right)}` +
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

/**
 * Desktop only: a level and a pitch slider for every sound effect (sfx.js MIX and TUNE), live over a
 * running ride (M toggles it), kept between visits, and a Copy of the whole mix to send back to be
 * made the defaults. Paste loads a copied mix.
 */
const MIX_KEY = 'oddcc-mix';
function buildMixerUI() {
  if (matchMedia('(pointer: coarse)').matches) return;
  const panel = $('mixer'), rows = $('mix-rows'), keys = Object.keys(MIX_DEFAULT);
  const apply = (o) => {
    for (const k of keys) if (typeof o?.mix?.[k] === 'number') MIX[k] = o.mix[k];
    for (const k of Object.keys(TUNE)) if (typeof o?.pitch?.[k] === 'number') TUNE[k] = o.pitch[k];
  };
  try { apply(JSON.parse(localStorage.getItem(MIX_KEY))); } catch { /* nothing saved */ }
  const text = () => {
    const pitch = Object.fromEntries(Object.entries(TUNE).filter(([, v]) => v !== 1));
    return 'sfx mix ' + JSON.stringify({ mix: { ...MIX }, pitch });
  };
  const cells = {};
  for (const h of ['sound', 'level', '', 'pitch', '', '']) { const d = document.createElement('span'); d.className = 'head'; if (h) setMega(d, h); rows.appendChild(d); }
  const slider = (min, max, v, on) => {
    const r = document.createElement('input');
    Object.assign(r, { type: 'range', min, max, step: 0.01, value: v });
    r.oninput = () => on(parseFloat(r.value));
    r.onchange = () => r.blur(); // the arrow keys go back to the bike
    return r;
  };
  for (const k of ['all', ...keys]) {
    const name = document.createElement('span');
    setMega(name, k === 'all' ? 'ALL' : k.replace(/([A-Z])/g, ' $1'));
    const lv = document.createElement('span'), pv = document.createElement('span');
    lv.className = pv.className = 'val';
    const level = k === 'all' ? document.createElement('span') : slider(0, 3, MIX[k], (v) => { MIX[k] = v; save(); });
    const pitch = slider(0.5, 2, TUNE[k], (v) => { TUNE[k] = v; save(); });
    const play = document.createElement('button');
    play.textContent = '▶';
    play.dataset.raw = '';
    if (k === 'all') play.style.visibility = 'hidden';
    else play.onclick = () => { play.blur(); sfx.audition(k); };
    rows.append(name, level, lv, pitch, pv, play);
    cells[k] = { level, lv, pitch, pv };
  }
  const sync = () => {
    for (const [k, c] of Object.entries(cells)) {
      if (k !== 'all') { c.level.value = MIX[k]; c.lv.textContent = MIX[k].toFixed(2); c.lv.classList.toggle('off', MIX[k] !== MIX_DEFAULT[k]); }
      c.pitch.value = TUNE[k]; c.pv.textContent = TUNE[k].toFixed(2); c.pv.classList.toggle('off', TUNE[k] !== TUNE_DEFAULT[k]);
    }
    const changed = keys.filter((k) => MIX[k] !== MIX_DEFAULT[k]).map((k) => `${k} ${MIX[k]}`)
      .concat(Object.entries(TUNE).filter(([k, v]) => v !== TUNE_DEFAULT[k]).map(([k, v]) => `${k} pitch ${v}`));
    $('mix-readout').textContent = changed.length ? changed.join(' · ') : 'defaults';
  };
  // only what differs from the defaults is kept, so a new default in sfx.js still reaches this browser
  const save = () => {
    const mix = Object.fromEntries(keys.filter((k) => MIX[k] !== MIX_DEFAULT[k]).map((k) => [k, MIX[k]]));
    const pitch = Object.fromEntries(Object.entries(TUNE).filter(([k, v]) => v !== TUNE_DEFAULT[k]));
    localStorage.setItem(MIX_KEY, JSON.stringify({ mix, pitch }));
    sync();
  };
  const flash = (id, word) => { setMega($(id), word); setTimeout(() => setMega($(id), id === 'mix-copy' ? 'Copy' : 'Paste'), 1400); };
  $('mix-copy').onclick = () => {
    const t = text();
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => flash('mix-copy', 'Copied'), () => prompt('Copy the mix', t));
    else prompt('Copy the mix', t);
  };
  const load = (t) => {
    if (!t) return;
    try { apply(JSON.parse(t.slice(t.indexOf('{')))); save(); flash('mix-paste', 'Loaded'); } catch { flash('mix-paste', 'Bad mix'); }
  };
  $('mix-paste').onclick = () => {
    if (navigator.clipboard?.readText) navigator.clipboard.readText().then(load, () => load(prompt('Paste a mix')));
    else load(prompt('Paste a mix'));
  };
  $('mix-reset').onclick = () => { Object.assign(MIX, MIX_DEFAULT); Object.assign(TUNE, TUNE_DEFAULT); save(); };
  const toggle = (on = panel.classList.contains('hidden')) => { panel.classList.toggle('hidden', !on); if (on) sync(); };
  $('mix-close').onclick = () => toggle(false);
  $('btn-mixer').onclick = () => toggle(true);
  for (const id of ['mix-copy', 'mix-paste', 'mix-reset', 'mix-close']) setMega($(id), $(id).textContent);
  setMega(panel.querySelector('h2'), 'Sound mixer');
  addEventListener('keydown', (e) => { if ((e.key === 'm' || e.key === 'M') && !e.repeat && e.target.tagName !== 'INPUT') toggle(); });
  sync();
}

function fmtTime(s) {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Static on the menus' CRT, refreshed like the GPS phone's screen (hud.js): a new frame of snow every
 * STATIC_STEP s, wiped down the glass by a bright band in STATIC_ROLL s over the last one, which glows
 * on as it fades. Drawn small and scaled up in hard pixels; only while a menu is up.
 */
const STATIC_W = 160, STATIC_H = 90; // px of snow (scaled up to the screen)
const STATIC_STEP = 0.16; // s between frames
const STATIC_ROLL = 0.14; // s the refresh band takes to wipe down
const STATIC_FADE = 0.12; // s the last frame glows on
// now and then the CRT glitches: the picture tears sideways, shears and splits into red and blue
const GLITCH_EVERY = [2.4, 8]; // s between glitches
const GLITCH_LEN = [0.06, 0.24]; // s a glitch lasts
const GLITCH_JUMP = 0.045; // s between its jolts
const GLITCH_SHIFT = 10; // px it tears sideways, at most
const GLITCH_SHEAR = 3; // deg
const GLITCH_SPLIT = [3, 8]; // px between the red and blue images
function menuStatic() {
  const c = document.createElement('canvas');
  c.id = 'crt-static';
  c.width = STATIC_W;
  c.height = STATIC_H;
  document.body.appendChild(c);
  const g = c.getContext('2d');
  const snow = () => {
    const f = document.createElement('canvas');
    f.width = STATIC_W; f.height = STATIC_H;
    const fg = f.getContext('2d'), d = fg.createImageData(STATIC_W, STATIC_H);
    for (let y = 0; y < STATIC_H; y++) {
      const line = Math.random() < 0.04 ? 1.6 : 1; // now and then a brighter line of interference
      for (let x = 0; x < STATIC_W; x++) {
        const i = (y * STATIC_W + x) * 4, v = Math.random() ** 2.2 * 255 * line;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.min(255, v);
        d.data[i + 3] = 255;
      }
    }
    fg.putImageData(d, 0, 0);
    return f;
  };
  // a few frames made up front, shown in a shuffled order
  const frames = Array.from({ length: 8 }, snow);
  let cur = frames[0], prev = frames[1], t = 0, last = performance.now();
  const tick = (now) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const scr = document.querySelector('.screen:not(.hidden)');
    const up = !!scr;
    c.style.display = up ? 'block' : 'none';
    if (glitchOn && glitchOn !== scr) { glitchOn.classList.remove('glitch'); glitchOn.style.removeProperty('--ca'); c.style.opacity = ''; glitchOn = null; gLeft = 0; }
    if (!up) return;
    glitch(scr, dt);
    t += dt;
    if (t >= STATIC_STEP) { t = 0; prev = cur; cur = frames[(Math.random() * frames.length) | 0]; }
    const k = Math.min(1, t / STATIC_ROLL), y = Math.round(k * STATIC_H);
    g.globalAlpha = 1;
    g.drawImage(cur, 0, 0, STATIC_W, y, 0, 0, STATIC_W, y);
    // below the band, the last frame still glowing on
    if (y < STATIC_H) {
      g.fillStyle = '#000';
      g.fillRect(0, y, STATIC_W, STATIC_H - y);
      g.globalAlpha = Math.max(0, 1 - t / STATIC_FADE) * 0.8;
      g.drawImage(prev, 0, y, STATIC_W, STATIC_H - y, 0, y, STATIC_W, STATIC_H - y);
      g.globalAlpha = 0.5;
      g.fillStyle = '#cfe3ff';
      g.fillRect(0, Math.max(0, y - 2), STATIC_W, 2); // the refresh band
    }
  };
  let glitchOn = null, gWait = 1, gLeft = 0, gJump = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const glitch = (scr, dt) => {
    if (gLeft > 0) {
      gLeft -= dt;
      gJump -= dt;
      if (gLeft <= 0) {
        scr.classList.remove('glitch');
        scr.style.removeProperty('--ca');
        c.style.opacity = '';
        glitchOn = null;
        gWait = rnd(...GLITCH_EVERY);
      } else if (gJump <= 0) { // a new jolt
        gJump = GLITCH_JUMP;
        scr.style.setProperty('--gx', `${rnd(-1, 1) * GLITCH_SHIFT}px`);
        scr.style.setProperty('--gs', `${rnd(-1, 1) * GLITCH_SHEAR}deg`);
        scr.style.setProperty('--gy', `${rnd(0.97, 1.03)}`);
        scr.style.setProperty('--ca', `${rnd(...GLITCH_SPLIT)}px`);
        c.style.opacity = `${rnd(0.12, 0.2)}`;
      }
      return;
    }
    if ((gWait -= dt) > 0) return;
    gLeft = rnd(...GLITCH_LEN);
    gJump = 0;
    scr.classList.add('glitch');
    glitchOn = scr;
  };
  requestAnimationFrame(tick);
}

/** The handlebar phone (screen and case, REF courier_bike Cube004) a little larger, about its own middle. */
const PHONE_GROW = 1.15;
function growPhone(screen) {
  if (!screen) return;
  const parts = screen.parent.children.filter((o) => o.isMesh && o.name.startsWith('Cube004'));
  const box = new THREE.Box3();
  for (const o of parts) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrix)); }
  const p = box.getCenter(new THREE.Vector3());
  for (const o of parts) {
    o.position.sub(p).multiplyScalar(PHONE_GROW).add(p);
    o.scale.multiplyScalar(PHONE_GROW);
  }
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
window.oddcc = { get L() { return L; }, get player() { return player; }, get drones() { return drones; }, get world() { return world; }, toonUniforms, scene, rig, settings, lighting, music, sfx, get weather() { return weather; }, get hud() { return hud; }, get race() { return race; }, get net() { return net; }, get vista() { return vista; } };
