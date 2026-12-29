# ODDCC — notes for agents

A browser motorcycle-courier racer: Three.js 0.187 + Vite 8, plain ES modules, no framework. The
only other runtime dependency is PeerJS, for RACE multiplayer (the user chose it); it loads on demand. You deliver a package down a procedurally generated, overgrown,
abandoned freeway before the timer and before the 0-MEGA rival drone.

- Live: https://oddcc.vercel.app (Vercel deploys `main` automatically on every push).
- The owner plays it on a phone, so mobile performance and touch controls come first.

## Ground rules

- **REF/ is the art source of truth and stays out of git** (it's in .gitignore). It holds the
  original Blender files, paintings and reference photos. Match it and don't invent art. When
  something is built in code (wrecks, litter, weathering), it's painted after a REF image, and the
  comment says which one.
- **Miles and feet for the owner:** anything shown on screen, and anything you tell him, is in miles, feet and mph. The code itself stays in metres.
- **Keep on-screen text minimal.** Don't add pop-ups or toasts during a ride. The phone HUD is
  mostly symbols and bars.
- **All text is drawn in the 0-MEGA hand** (`megafont.js`). Text in a `.screen` is converted at boot
  (`megaize`); text set later goes through `setMega(el, text)`, never `textContent`; on a canvas use
  `megaCanvas`. Mark an element `data-raw` to leave it alone.
- **No auto-steer:** the rider's bike holds its own heading, so with no input it runs straight on
  and a bend curves away under it; only the stick turns it (`TURN_ACC`), as hard as the tyres grip
  (`CORNER_GRIP` × `TURN_GRIP`, less when wet). Standing still it stays put: below `ROLL_V` it turns only as much as it rolls, though the rider still turns the bars (`barIn`). Past that grip it runs wide (`player.slide`), so tight
  turns have to be taken slower. The ramp autopilot (`input.auto`) and the bots (`input.assist`) are
  carried round the bends instead. In the air the rider's bike keeps the line it left on (only `AIR_STEER` of the
  stick turns it), so a jump into a bend can clear the outside barrier and fly off the level; a hill's crest taken faster than the tyres can hold (`CREST_G`) throws it into the air on the line it was climbing (`roadCurve`; no landing kick, unlike a ramp); in a tunnel the roof (`TUNNEL_H` in track.js, less `ROOF_CLEAR`) knocks a bike that rises into it back down; ramps and
  kickers (a wide slab, caught `RAMP_CATCH` either side and `RAMP_EARLY` before its foot, so an angled run still takes off; it also throws a bike still flashing from a knock, or a little airborne off a crest, `RAMP_LATE`) only throw it up, never sideways (a side deck is reached by hitting the kicker angled toward it,
  `freeLanding`), and the steering angle is kept through speed changes (`psi`).
- **Crashes only cost speed;** they never end a run. Coming down on a wreck from the air costs nothing: the bike bounces off its roof and rides on (`roofHop`, `ROOF_*` in player.js). Ramps and kickers never knock the bike, and nothing hit on a jump off one costs speed (`player.jumped`: wrecks bounce it however low they're met, barriers and tunnel roofs don't slow it). Off the edge or down a hole, the bike falls all the way to whatever is below (`floorBelow`: ground, water, a roof, a road or rail line; it slides down a building's wall, `L.blockAt`), the rider limp beside it (`limp`, ragdoll.js), and blows up there: its own parts fly (`drones.bikeBlast`, a small quick fireball so the rider shows), the rider is flung out (`wreckBike`, `THROW_*`), and from `DEATH_T` (1.25) s after it began, the owner's number, any fresh press (`input.tap`; one still held doesn't count) puts them back behind the hole. Until then the scene plays on: the bike burns on (`updateBikeFires` in drones.js; the owner wants just the one explosion), the clock and the rival still running; bots get up at once. The camera closes in and follows them down, then holds at the blast and zooms, and draws a long way back out after 4 s down, on the line the road and buildings block least (`FALL_CAM`, `FALL_WIDE`, `tryView` in camera.js, `World.hides`; the fog thins for it).
  A run ends on a timeout or at the delivery; a thief never leaves the road with the package (it rides ahead until it's caught or the ride ends); finishing without it only costs points.
- **No test suite.** Check changes in the running game (see Debugging). Game-feel tuning such as
  the rival's pace is checked with small Node sims that import the real code; see the rival note
  below.
- Commits go straight to `main`, then the deploy is checked:
  1. Build locally and note the bundle name, `dist/assets/index-<hash>.js`.
  2. Wait until `curl -s https://oddcc.vercel.app/` serves the same file.
  3. Grep that live file for the new code.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173. `npm run build` puts the static site in `dist/`, with a relative base.

URL parameters:
- `?level=N` picks the route number (route A on the route screen; B is the same route number on a harder tier, C 2 harder).
- `?seed=N` makes the route reproducible.
- `?fpv` forces the handlebar view.
- `?ix=loops` (or `classic`, `braid`, `trench`) makes every interchange that kind.

## Code map (src/)

| File | What it owns |
|---|---|
| `main.js` | Renderer, screen flow (start, over the live view in vista.js > DELIVERY, the one lobby screen > ride; the old route pick screen is still behind "Take another route"), the frame loop, the settings and camera panels (Day / Night, an Advanced drop-down of light sliders, Weather systems, the quality slider: `setQuality`, `settings.quality` 2, the middle stop and the default, is the PS1 look at `PSX.internalHeight` lines, going in equal ratios down to `PSX.lowest` of them at 0 and up toward the screen's own at 3, `QUALITY_MAX` the full picture without it, see `resize`; see-through over the title or the paused ride; the delivered and failed screens wear the same style, `.gps-panel.end`; the frame-rate cap, `settings.fps`, 12 up to `FPS_MAX` = none), the menus' CRT snow and glitches (`menuStatic`, `GLITCH_*`), shader warm-up, and the `window.oddcc` debug handle |
| `vista.js` | The start screen's live view: a still long-lens camera low on the shoulder of a fixed route (`ROUTE`, `CAM`, `LOOK`, `FOV`) looking down the freeway into the city, the storms passing `STORM_PACE` times faster, drones on slow patrols (`PATROLS`), and the yellow courier passing now and then (`RIDER_*`, real `Player` physics on remote bikes). It uses the saved light and weather settings, so the settings opened from the title (see-through over it, `.live`) preview them. `enter()` sets the world up for it (at boot and back from a ride), `exit()` hands it to a ride (`prepareLevel`); `menuView()` in main.js decides when it draws |
| `score.js` | Points and the one shared leaderboard. A run's points: `PER_SECOND` for each second left on the route's clock, plus `RIVAL_BONUS` (a delivery that beats the drone) or `PLACE_BONUS` (a race), less `LOST_FINE` for a race finished without the package (a delivery without it loses `LOST_SHARE` of its points), all times `ROUTE_MULT` (route A, B, C); never below 0. `deliveryScore`, `raceScore` (race.js ranks the podium by it). The done and podium screens hold the run in `pendingScore` until it's sent from the SCORES screen (`openBoard` in main.js) under the typed name (shared with the RACE name). `fetchBoard`/`submitScore` talk to `api/scores.js`: a Vercel function over one Upstash Redis sorted set (`oddcc:board`, top 200 kept, 20 shown), its keys set by the Upstash integration in Vercel's Storage tab (`KV_REST_API_URL`/`_TOKEN`). `npm run dev` has no /api, so the board shows NO SIGNAL there |
| `track.js` | `generateLevel(level, seed, tier)` builds the route `L` (`tier` 0–2 is route A–C: A has fewer wrecks, holes and car clusters; B and C 30% longer (`len`), tighter turns, S-bends, fewer lanes, closer wrecks; see `TIERS`; long hills between the ramps, higher and steeper with the level and tier (all start from 8 m crests, `HILL_START`; A, B and C climb at 40%, 42.5% and 45% from level 1, `HILL_GRADE_START`, so crests throw the bike about 3.6, 4.4 and 5 times a mile at top speed: the owner loves C's jumps and wanted A and B nearly as many; the title's route keeps its old low hills, `HILL_OLD`; their waves shortened to reach it; RACE routes too; wrecks and kickers are tipped to the grade in world.js), `HILL_*`; no hole narrower than `MIN_HOLE_HW` × 2; how many of everything a route has is one table, `SPAWN` ([A, B, C] for interchanges by kind, trainyards, tunnels, falling skyscrapers, floods, crossings, side decks, rubble jumps, wrecks, holes, broken edges: the owner's own numbers, met exactly); the owner wants routes of about 3.3, 4.4 and 4.8 miles, so pieces overlap (`planPieces`): interchanges sweep round by themselves (`IX_BEND`), weave as tightly as `WEAVE` lets them (the owner wants plenty of curves) and run into the next (`IX_LAP`), an overhead trainyard and one below cross on the same straight (a yard left over shares a side deck's), most side decks run low through an interchange under its ramps (`deckFits`, `DECK_IN_IX`), and most lone crossings pass in among an interchange's decks (`crossingFits`); turning a big one up still makes the ride longer; every big piece comes short, medium or long (`dealSizes`, own seed: `LONG` pieces a route are long, each a different kind, and enough others short to keep the route's length; `IX_REACH`, `TUNNEL_BENDS`, `YARD_N`, `OPEN_LEN`, `FLOOD_LEN` are [S, M, L]; the owner's limits: overpasses at most 2,200 ft, a sunk freeway at least 1,500, a tunnel at most 2,600, `TUNNEL_MAX`), since the owner didn't want the same section over and over; crossing highways are wide (5–8 lanes) `CROSS_WIDE` of the time and massive (10–17 lanes, a row of columns under them) `CROSS_HUGE` of it (`crossAdd`); some are footbridges or a rail bridge (`style`; `FOOT_DY`, `RAIL_DY`); trainyards are 4–6 parallel rail lines (`YARD_N`) across the route, scattered in groups of `YARD_GROUP` lines `YARD_GAP` m apart (three times as far overhead as below) with `YARD_SPACE` gaps between the groups, each its own crossing (`c.yard`), overhead or on an embankment `YARD_DROP` below it; `extras: false` lays the route the old way, by chance and with none of these (the title's view, which must stay as it was picked); every wreck leaves a clear line past it, moved on down the road or left out if it would close the last gap: `CLEAR_W`, `PASS_M`; the wrecks are then dealt out again evenly along the whole route, fewer where it's narrow, winding or in a tunnel, clear of holes, ramps and each other: `spreadWrecks`, `WRECK_*`); `frameAt(L, s)` gives the road's position, heading and width at distance `s` |
| `interchange.js` | Interchanges, after the owner's photos and OSM export of the M-39 x I-96 interchange in Detroit (`PLAN`, metres from its middle; the route is I-96's middle carriageway): M-39 and service drives on the ground, the other I-96 carriageways beside the route, two flyovers crossing in an X over it (`hx`), more flyovers repeated along its length at three heights, some in stacked pairs, from 1 to 16 lanes wide (`runFlyovers`, `RUN_*`, `RUN_LANES`, from the interchange's own seed; the X flyovers' widths `X_LANES`; wide decks stand on a row of piers), corner ramps up from M-39, stalled traffic on all of it (`traffic`, `TRAFFIC_*`, `trafficBatch` in carshells.js), with blue-painted girders, round piers under hammerhead caps, sign gantries, street lights (cobra-head, twin, bent, snapped) and a clearance sign (on the girder's face toward the courier, out past its edge however wide it is). track.js lays a stretch for each (`SPAWN`, `IX_REACH` of its kind and size either side of its middle, where its decks are cut off; one back to back with the last clears its decks too, or is broken off where it can't; the route weaves there, `WEAVE` (a deck far out to the side follows its averaged line, `lineAt`, or it would fold over itself), over hills `IX_HILL` as high as the open road's, and the whole interchange follows it, its decks lifted clear of the crests; the owner wants the dips and climbs of B and C kept; only `IX_KEEP` of the wrecks laid on its straight are kept, with their own rng, since its wide open lanes drew 2.3x the rest of the route's) and draws its variation (`planVariant`: mirrored, skewed, stretched, which corner ramps, flyover heights, lanes) from its own rng (`xrng`), so the rest of the route is as before. `layoutInterchange` lifts or drops any deck that would pass within `IX_CLEAR` of another (`ROUTE_CLEAR` over the route itself; both tight, so the stack feels compact), and piers only stand where the column reaches the ground clear of everything below; world.js streams it in a piece a frame (`pieces`, `ixObjs`), and `inCrossing` keeps the city, plants and the route's pillars off it (`onInterchange`). That's the `classic` kind; three more (`IX_KINDS`, `KINDS`, varied by `kindDecks`: which ramps, how wide, high and drawn out, a second mirrored set on a long one, and the trench's streets, footbridges and ramps dealt in a new order each time) come from the owner's Google Earth captures: `loops` (hairpin ramps swinging out over the route either side of an 8-lane overpass), `braid` (ramps that fork, `FAM`: the branches' inner barriers start where they part, with crash barrels at the nose, and braid over the route) and `trench` (the freeway sunk in a flooded cut: the route and one more carriageway standing in level water, `ic.water`, `CUT_WATER`, the road drops `CUT_DIP` from its usual height down nearly to the ground, runs level through the middle and climbs (`CUT_SLOPE`) back out, and the banks rise out of the ground beside it as it comes down, so nothing floats at the ends; the water runs out on a shore; `cutWalls`, `CUT`, `CUT_H`, `CUT_RISE`, with streets, a footbridge and ramps over it; no holes or broken edges there, since it has a floor). The new kinds also get high-mast lights (`kit`, `MAST_H`). The owner turned down the yellow RAMP 25 sign. Scenery only |
| `ruin.js` | Ruin for every road the courier can't ride (the interchanges' decks, the lone crossings; the owner wants them far gone against his own road): `ruin(rows, seed, canFall)` breaks a deck into settled segments, holes, lost barriers with the edge bitten away, and whole lengths fallen where nothing stands beneath, smashed up (the owner didn't want long single slabs): stubs hanging off both ends in strips (`STUB`, `STRIPS`), loose slabs every way on the ground (`CHUNK*`); its `at(d, x)` tells the stalled traffic where there's still road; `debris` (rebar, rubble) and `overgrow` (moss mats, weeds, vines: `verge` in vehicles.js, `World.growOver`). `World.ruinMeshes` builds it. Its materials are `DECAY` mossier (`decay` in toonify, `mats.old` for the rail lines, trains and footbridges); the dressing is drawn only within `DRESS_FAR`. The trains are wrecked in `trainWreck` (snapped in two, jackknifed, on their sides, hanging off the bridge: `WRECKED`, `NEAR_*`) and `carAt` and the overhead lines broken in `yardLine` (`YARD_BREAK`), roadside.js |
| `roadside.js` | Roadside furniture after the owner's Detroit freeway photos, laid out once a level (`planRoadside`, its own rng; none on the title's route) and built per chunk (`buildRoadside`): truss sign gantries and cantilever sign arms over the route, big green signs on every tunnel's portal face (`portal`), post signs on the barrier (speed limit, merge, EXIT 7B, the North Lodge shield, chevrons round bends tighter than `CHEVRON_R`), monopole billboards out beside the freeway (made-up copy, no real brands or faces; their footprint keeps the city off), and the crossings' extras (`crossingPieces`): caged footbridges, the rail bridge (pale blue plate girders over the route with a freight train of autoracks stalled on it, one shoved off its bogies, after the owner's Allen Park photo), and rusted stringers (with a clearance sign now and then) under ordinary overpasses. A trainyard's lines are `yardLine`: plainer, open ties over the route so the trains show from below, autoracks, boxcars and containers (`CAR_KINDS`). Footbridges are `FOOT_W` wide and run `FOOT_REACH` past the route's edge; their bents and stair towers step out until they stand clear of the route and any side deck (`clear`, world.clearOfRoute). Weathered: hanging, missing, knocked-over and tagged signs, torn vinyl. All boxes UV'd into one painted canvas atlas (`CELLS`), one material (`world.mats.roadside`), one mesh a chunk. Spacings `*_EVERY` |
| `landmarks.js` | Landmark buildings mixed in among the city's blocks (`landmarkKind`: `LANDMARK_TOWER` of the tower rows, `LANDMARK_BLOCK` of the rest, own rng so the city is laid out as before; `oddcc.world.marks` lists them): an art-deco stepped tower with a gold crown and spire, an open parking garage with low-poly wrecks parked on its decks, a tower leaning away from the road, an unfinished steel frame with a tower crane, a drowned tower with a shanty town on its roof, a block with giant letters on its roof (MOTOR HOTEL, TIRE CITY: `sign0`/`sign1` cells, cut out by the roadside material's alphaTest). Walls go into world.js's facade buckets (`addBoxM`, which can lean), steel, gold, tin and letters are roadside-atlas boxes (`Boxes`), one mesh a chunk. Also `buildCrossed`: crossed towers, `SPAWN.tower` a route (`L.xtowers`, each on a straight of its own, `TOWER_LEN`): two skyscrapers fallen from opposite sides into each other, an X high over the road, ridden under in the chase view. Each one's foot lies in a crater of rubble out past the barrier, as far out as it takes for its underside to clear the road by `XT_CLEAR` (worked out from how high its top rests, `XT_REST`), its top rests on a building across the road; they stand side by side along the road, just touching, so neither runs through the other. They stand upright on their feet until the courier comes within `XT_TRIGGER`, then shake and fall, timed from the courier's speed to land a little before they pass under (`XT_PACE` of the time it takes them to get there, within `XT_TIME`; `XT_SHAKE`), drawn at `XT_FPS` (12) like the rider: each tower is its own mesh posed by `World.updateCrossed` (`pose`), which also throws the dust, flung concrete (`drones.rubble`), camera shake, the litter blast on landing and the sound (`crossFx` in main.js, `XT_DUST`; the dust kept thin, `XT_HAZE`, so the road shows through). Scenery only; what broke off them lies on the road as litter rubble (`XT_*` in litter.js) |
| `world.js` | Streams the route in 80 m chunks: deck, barriers, holes, tunnels, pillars, twin decks, crossings (stalled traffic in their lanes, `TRAFFIC_*`, as picture shells, carshells.js; a deck row every `CROSS_ROW` m), city (rows packed tighter than REF 050's, `CITY_FILL`, `CITY_ALLEY`, with a back row of taller blocks on the left), water, vegetation, wrecks and set pieces |
| `player.js` | The bike: speed, boost tank, a five-speed box (`GEARS`, as shares of `vmax`): first to third changed by the real speed up to top speed, then two very tall gears, each after `CRUISE_SHIFT` s there and each adding a little top speed (`TALL_TOP`, 5% in fifth); `gear` and `rpm` drive the engine sound; each change up cuts the drive, throws the rider back (`SHIFT_BACK`; the boost pulls them back too, `BOOST_BACK`), kicks the front up and jolts the camera for `SHIFT_T`; a hard corner drops a gear and holds it, `CORNER_*`; the boost never changes up, so it runs into the limiter, and kicks down after `KICKDOWN` s; only the boost and the air reach the limiter), wheelies, jumps and falls, crashes, headlight (its own warm light in the toon shader, `uHead*` in materials.js, set each frame by `updateHead`; a low beam with a halo and a faint light shaft, `HEAD_*`, look `halo` of `HEAD_STYLES`), skids and exhaust. Riding pose after REF 010_anim (`pose`, `ride`): lean from the road's bend (atan(v²/R / g)) plus swerves and input, bars that counter-steer and turn in only on hard bends or when slow (Fork bone), hips hanging off, upper body in, head level and looking through the bend, inside knee out, tuck at speed, hands kept on the grips by two-bone IK (`ik2`). Tune with the `LEAN_*`, `BARS_*` constants. The body is sprung (`sprung`, `react`, `REACT_*`): drawn at `RIDER_FPS` (12, held between like stop motion, hands still following the bars) and paced at `RIDER_PACE`; thrown back by gear changes, the boost and the brakes, forward by a crash; shoved by anything (a jump in `kick`), it's thrown away with the trailing arm flung off its grip and that leg kicked out (`HIT_*`); up on the pegs in the air, legs almost straight (`STAND_*`, feet held on the pegs by IK; past `TALL_AFTER` s standing right up over the bars, after the owner's motocross photo, `TALL_*`), slammed down on landing harder the longer the flight (`SLAM_*`, the suspension squats too), arms and legs flailing a little on a long flight (`WINDMILL`) |
| `drones.js` | The rival (`paceRival`, `steerRival`), package thieves (with the box it stays ahead for the rest of the ride, teasing close, then running at most `ESCAPE_FAR` m ahead, in turns, so there's always a chance to snatch it back; the phone's alarm lasts only the first round, its map target till it's caught; only a RACE bot's thief flies off; at most `THIEF_MAX` per rider a ride: 1, 2, 3 on routes A, B, C; their coming, searching and leaving sped up by `THIEF_QUICK`), crashers (in a RACE they come down on any rider or bot near the courier, `crashTarget`; some hunt their target: `CRASH_HUNT`, evaded by a boost, swerve, brake or jump before they commit), bombers, and the puff, flash and debris effects |
| `camera.js` | Chase view, the first-person tunnel view and the blends between them, the closing shot, shake |
| `materials.js` | The toon shader (a port of the REF Blender "Illustration_Sunset" group), world-space moss and grime, the see-through cutout, glow sprites |
| `lighting.js` | Day and night (`PRESETS`: slider defaults, and colours at three stops of the Cool / warm slider, cool, grey and warm, which tint the light, shadows, sky, fog, storm clouds (`CLOUD_CAST`) and the sun or moon itself); each remembers its own sliders (`settings.looks`, `pickLook`); the fog slider also clouds the sky over (`cloudy`, `CLOUDY`: soft shadows, cloud shadows, no sun or moon); the sun and moon sprite (`orb`, `ORB_*`, drawn lower than the light really is so the view down the road sees it, put out by cloud, storms and tunnels; `placeOrb` each frame); saved settings |
| `sunshadow.js` | The sun's shadows (`RoadSun`, on three's two-stage `SunLight`, its shader patched): a small sharp map round the courier with next to no bias, so the bike's shadow meets its tyres, and a long wide one (`FAR_BOX`), each fading out at its rim and with distance so nothing pops (`NEAR_FADE`, `FAR_FADE`, `RIM`); turned in steps and slid in whole texels so shadows don't crawl; a phone draws the long one every other frame (`FAR_EVERY`). World.update keeps chunks `CAST_AHEAD` further on layer 1, which only the shadow maps see, and plants cast to `VEG_SHADOW` |
| `vehicles.js` | Abandoned wrecks: GGBot's PSX Style Cars (packed by `tools/build_cars.py` into `public/assets/cars`, the 1930s car left out), each skin aged in code (`weatherSkin`: dirt, rust, moss, faded paint) under the shader's moss; `TYPES` and `CLASSES` say which car fills each hazard size class (the truck class is the step van; the box van was dropped). One atlas, one material, overgrowth included |
| `carshells.js` | The stalled traffic nobody can ride up to (interchanges, crossings, parking garages): about 20 triangles a car, flat panels wearing pictures of the real wrecks taken once at boot (`bakeShells`), cut at the hood line with the glass leaning back to the roof (`outline`, `cut`; the owner's pick over plain boxes). `trafficBatch` merges a lot into one mesh |
| `litter.js` | Bones, trash (orange traffic drums among it, `barrel`) and rubble heaps (heaped under the crossed towers, `XT_*`; the owner's picks grown `GROW` 1.3×: `GROWN`; big overlapping bone heaps, `BONE_HEAP_N`, `BONE_PILE_N`; the big bone and trash heaps settle on a height field as a drift against the barrier or a spill down the road, `pile`, `DRIFT_*`, `SPILL_*`, `PILE_*`): one BatchedMesh, stacked up to 4 high, scatter when hit (by the courier, bots and other RACE riders: `sweep`; a low drone's downwash: `wash`; a crashing drone: `blast`), never slow the bike |
| `weather.js` | Storms: the settings' Weather systems box (`settings.storms`, `systems(on)`; ticking it brings the next storm straight in) runs random passes, a squall, thunderstorm or monsoon in any order with dry stretches between, dealt from the route's seed (`deal`, `PASS`, `PASS_W`); `w` (0 clear..1 worst) can also be held from the console; `wet`, which gathers slowly in the rain and dries soon after. Lightning often comes as a double strike (`DOUBLE`). The wind veers slowly and swings with each gust (`WIND_VEER`, `WIND_SWING`), slanting the rain; in a strong wind leaves, paper and grit blow along the road (`DEBRIS_*`, one draw of points). PS1-style screen-space rain streaks, pixel splashes on the road, pixel splats on the wrecks and the courier (`BIKE_SPOTS`, carried on the bike), wheel spray, a jagged two-tone lightning bolt and flash. Puddles (round and oval pools, `PUD_*` in materials.js), ripples and cloud shadows are in the toon shader (`uWet`, `uRain`, `uCloud`), plant sway in the foliage shader (`uWind`); `Lighting.setWeather` darkens the preset; a soaked road costs grip (`WET_GRIP` in main.js) |
| `psx.js` | The PS1 look (after the owner's PSX_STYLE_SPEC.md): the `PSX` config, `PsxPass` (the scene draws into a 374-line half-float target, then one pass upscales it in hard pixels through 15-bit colour and the PS1 4x4 dither), `psxUniforms` shared by every toon material (vertex snap, affine textures) and the water, the same at every quality (waves, scrolling texture and caustics, foam rings round pillars and sunk wrecks fed by `World.updateFoam`), `waveHeight`, and `psxTexture` (nearest, no mipmaps, capped at `maxTextureSize`). The handlebar phone's screen is drawn again over the picture at full resolution in the handlebar view (`setOverlay`, `overlayOn`), so it stays readable. The ` key or Max on the quality slider switches it all off. Kept on purpose: shadows, the REF fog and the toon ramp |
| `music.js` | The soundtrack: the owner's two tracks (`public/assets/music`: REFOCC and Race Line Break, both 174 BPM), cut on their bar lines into loops, low to high energy (`TRACKS`), taking turns ride by ride. The menus loop REFOCC's first, a ride moves up through them with its share of the route done (`AT`), switching only where a loop ends; leaving a ride plays the song's ending. Volume is the Music slider in the settings (`settings.music`). Web Audio, unlocked by the first tap or key |
| `sfx.js` | Sound effects, PS1 style: every sample is made in code at boot (`make`), at 22 kHz through the PS1's 4-bit ADPCM (`adpcm`), and pitched by playback rate (all of it down by `PITCH`). Loops follow the game each frame (`update`): the engine (two loops cross-faded with the revs, the rev limiter a 17 Hz chop, in the air too), tyre squeal from `player.skid`, the barrier scrape, the three nearest drones' fans, rain, wind, the rush of air, wet-road spray, the boost flame, the nearest burning wreck, a tunnel's draught (and drips), the two nearest RACE riders' engines. On the line before a race the gas revs the engine up to the limiter (`player.rev`, set in main.js's `step` while held; `REV_RISE`), and the bots blip theirs (`botRev` in race.js, `BOT_REV`, `BOT_REST`); each report carries it (`rv`), so every screen hears the others rev. It also plays the crossed towers coming down (`towers`: the `groan`, steel beams bending (`bend`) and snapping (`snap`) as they shake, tip and fall (`XT_CREAK` in world.js), the `collapse` crash, a boom and falling rocks on landing; each on its own mixer row, MIX `towerGroan`, `towerBend`, `towerSnap`, `towerCrash`; heard from far off and building as they come closer, `XT_REF`, `XT_ROLL`, `XT_FAR`), the rival's taunt as it gets ahead, the clock's last `CLOCK_WARN` s, and a slam on landings after `BIG_AIR` s; `cue` covers the RACE countdown and finish, the delivery and the pay. Sounds out in the world (drones, other riders, fires, blasts, the towers) are heard from the rider's head (`at`, `ear`), panned by the camera's facing: their mix level at `REF_D`, louder closer (up to `NEAR_D`), falling off gently as 1/d^`ROLLOFF` and easing out to nothing by `FAR` (`FADE_POW`), so far things are heard faintly from a long way off; the drone fans and other riders' engines also get a doppler shift from each one's smoothed closing speed (`dop`, `SOUND_C`, exaggerated by `DOPPLER`, within `DOP_RANGE`), so a drone you pass under drops in pitch. One-shots come from the gameplay events (`event`), junk under the wheels (`debris`, by piece name), thunder after each strike, and every menu button and slider (`hookUi`). One reverb; under a tunnel roof it swells and a slap-back echo (`ECHO_S`, `ECHO_FB`) and a boomy low-mid come in. Levels are `MIX`, pitches `TUNE` (per MIX name, `all` for everything; both hold the owner's last copied mix as the defaults, `MIX_DEFAULT`, `TUNE_DEFAULT`), both changed live by the desktop-only sound mixer (M, or Sound mixer in the settings; `buildMixerUI` in main.js), which keeps changes in `localStorage` `oddcc-mix` and copies the mix as `sfx mix {json}` to be made the defaults; the SFX slider is `settings.sfx`. Headless Chrome and the Browser pane have no audio output, so hear changes by rendering through an `OfflineAudioContext` with `oddcc.sfx.buf` |
| `fires.js` | Burning wrecks (pixel flame sprites, light pool, halo; the halo is drawn pulled toward the camera, so it fades out when a hill's crest hides the fire, `hidden`) and the boost flame: on the courier's bike and every RACE rider's, two streams of fire fixed to the tailpipe's two holes (`mount`, `EXHAUST_HOLES` and `BOOST_JET` in player.js), on the rival a screen-facing jet |
| `megafont.js` | The 0-MEGA lettering as a stroke font after the REF logo: inline SVG for HTML (`megaize`, `setMega`, `megaSvg`, `data-mega`) and `megaCanvas` for the HUD |
| `hud.js` | The 0-MEGA phone, drawn on a canvas used both as the 2D HUD and on the 3D handlebar phone. Its turn arrow is painted in code after REF ui_arrow (`paintArrow`: graded bends, tight elbows, S-bends, a stem that shortens as the bend nears; filling its panel, `ARROW_*`; green straight on and through slight bends, yellow, orange, then red for a hard one, `TURN_COLORS`) and the whole screen refreshes like a slow CRT, every `CRT_STEP` m ridden (`phosphor` bakes glow and scanlines into each frame, `composite` adds the afterglow and roll), the arrow one frame per refresh. Its map draws the road ahead as wide as it really is (`MAP_*`), with the side decks, crossing roads and holes. Twice the size on a desktop screen (`#phone-wrap` in style.css) |
| `input.js` | Keyboard and touch: on the left the first version's floating joystick (a thumb anywhere low on the left grabs it there; up for gas, down to brake, left and right to steer, analog); on the right the owner's painted red boost arrow (`public/assets/ui`), shown when the tank is full and fading as it drains (`updateBoostButton` in main.js); a thumb anywhere on the right half boosts |
| `assets.js` | Loads `public/assets` and toonifies the models |
| `net.js` | RACE lobbies over WebRTC (PeerJS): the host's browser is the hub and relays every guest's messages; invite links are `?race=CODE` |
| `race.js` | RACE riding: other riders as remote bikes that follow their reports, bashing, rider colours (`paintRider`), start slots, finish order |
| `lod.js` | Light versions of meshes: `clusterLod` (coarse copies), and `addLight` for the bikes, riders and drones: a coarse run of triangles on the end of the mesh's own index, drawn for its shadow and past `LIGHT_FAR` (hooks on `Mesh.prototype`, so clones get it too) |
| `ragdoll.js` | The rider gone limp in a fall: joints as points in the world held by stiff links (Verlet, `STEP`), started from the riding pose and the bike's speed, leashed level to where the fall is so walls and holes hold them too; the limbs' pose is held at `FPS` (12) like all the rider's moves; it turns the courier's own bones, and RACE riders' too (their reports only say they're falling) |
| `skids.js`, `rng.js` | Tyre marks; seeded RNG (`mulberry32`), so routes are reproducible |

## Concepts that span files

- **Track space.** Everything on the route lives at `s` (metres along the centreline) and `x`
  (metres right of it). `L` is sampled every metre.
  - Main fields: `hazards`, `gaps` (holes), `edges` (broken deck edges), `sections` (tunnels,
    narrow chutes and ramps, typed by `SEC`), `parallels` (twin decks, plus shortcut decks marked
    `alt: true`), `crossings`, `districts`,
    `exitS` (the delivery point), `timeLimit`, `D.vmax`, `D.boostTop`. Every speed in the game
    follows `D.vmax`, which `SPEED` in track.js scales.
  - Hazards are `{type:'car'|'ramp', model:'car_sedan'|'car_suv'|'truck', s, x, hl, hw, rot, row?}`.
    `model` is a size class; `pickVehicle` turns it into a wreck type. Wrecks are built ~15% over real size
    (`WRECK_SCALE` in track.js); hazard `hl`/`hw` and car spacing are scaled with it. A ramp is drawn as broken hunks of road with blocky notched edges and loose crumbs (wide cracks, held together by rebar), leaned on a heap of rough rubble (`rubbleRamp` in world.js), sized to
    the wreck it was (`rampFit`, which sets `back`, `slabTop` and `rise` for the jump check); the wreck itself isn't drawn.
  - **Side decks** (`parallels` with `alt: true`) run higher or lower beside the route: on the
    inside of a bend, where they are a real shortcut, or on a straight, where they may swing out
    and back (`swing`). Every twin deck is one too. Along each deck, `par.links` alternate ways
    on and off. Going up takes a kicker ramp, every 40–65 m with only `KICK_KEEP` of them kept (own rng; the first always stays) (on the freeway, a hazard with `alt`
    set; on a lower deck, built by `deckRamp`). Going down is open along the whole run: the low
    side's barrier is gone (gap links with a `len`), so you can drop off anywhere. Each deck
    has an `exit`: `merge` (joins the freeway), `drop` (a broken inner edge and crumbled end you
    fall off, higher decks only) or `block` (a building fallen across it; its rubble heap is a ramp, `BLOCK_RAMP` in player.js, that throws you
    back to the freeway). `deckShape(L, par, s)` in track.js is the one source for the deck's offset, height,
    width and broken edge; the world mesh and the player both use it. Every hop between the route and a deck is a real leap
    (`hop.vx`): off an open edge it carries the sideways speed you left with, off a kicker it reaches
    the deck only near top speed (`KICK_FULL`); land short and you fall into the gap. On a deck,
    `player.deck` is set, and `s` advances by the deck's true path length.
- **On- and off-ramps.** The route starts with an on-ramp that mirrors the off-ramp: a low road
  passes under the freeway, loops ~270° as it climbs and joins at `rampUpS`. The ride up it is the
  opening shot (`L.entryView`, autopilot, skipped by a tap or key); the clock, the phone and the
  controls start at the top, where the rival waits. The off-ramp starts at `exitS`/`rampDownS` and
  its ride down is the closing shot (`L.exitView`). `buildRampBlocks` packs city blocks around both
  loops after REF 050_anim.blend; the route-side city rows stay out of the ramps.
- **Flood water.** Each flooded district has its own level (`waterY`, `waterAt(L, s)` in track.js): mostly low,
  but `FLOOD_HIGH` of them stand almost up to the deck, `FLOOD_GAP` under the lowest road the courier can ride there
  (crossings under the route may drown). world.js builds the water, sunk wrecks and foam at it; a fall lands on it. Where a flood ends, its surface runs on and slopes down under the ground in a wavy line (`SHORE_*` in world.js), with surf foaming along it (`aShore` in the water shader).
- **Chunks.** `World.update(s)` keeps chunks from s−70 to s+300 and builds at most one chunk or
  crossing per frame, so streaming doesn't hitch. Chunk builds take about 2–12 ms.
- **Materials.**
  - Make lit materials with `toonMaterial(params, opts)`, or call `toonify(mat)` on an existing one.
    Never use a raw Lambert or Standard material for anything in the world.
  - `toonUniforms` hold global tints and effects, so lighting changes apply live without
    recompiling shaders.
  - Fog is three's, plus a distance haze (`HAZE_GLSL`, `uHazeNear`/`uHazeFar`): far things fade into the sky colour, not the fog colour, so what streams in at the far end of the world comes out of the sky instead of popping in.
  - Weathering (moss and drips) is on by default. It's off for foliage, water, the bike, drones and
    litter.
  - `enableCutout` makes a material see-through just round the front of the bike: a small cone (`CUT_AHEAD`, `uCutR`/`uCutR2` in `updateCutout`), thinned by a 4x4 Bayer dither, all but open in the middle and fading out to its rim (`CUT_GLSL`); `CUTOUT` in main.js switches it.
  - `toonify(mat, { still: true })` leaves out the PS1 vertex snap and texture warp: the buildings use it, since their walls are single big panels the warp swam across.
  - Every toon material registers in `MATERIALS` so it can be compiled up front (see Performance).
- **Rival pacing** lives in `drones.js` (`RIVAL_*` constants, `paceRival`).
  - It's tuned with a scratch Node sim: extract `paceRival` plus the constants from the source and
    run them against rider styles (never boosts, boosts every tank, crashes every N m, starts late).
  - Current behaviour: a rider who never boosts loses by ~200 m, clean boosting wins, and a crash
    every ~800 m makes it close.
  - It is solid: riding into it knocks it aside and slows it (`bumpRival`), and it misjudges
    `RIVAL_SLIP` of the wrecks and drone wrecks ahead and clips them (`rivalHits`).

- **RACE (multiplayer).** There's no RACE button any more: DELIVERY on the title opens the lobby (name, rider colour, invite link, bots,
  route A/B/C picked by the host); up to 3 riders (`MAX_RIDERS`). RIDE with nobody else in it (no bots, no guests, or no connection: `soloRoute`) is the classic delivery against the drone and the clock; with bots or guests it's a race. Each browser simulates only its own
  bike and sends its state 20 times a second; other riders are `Player`s built with `{ remote: true }`
  (no spot light, so no shader recompile) and posed from those reports. Every route is rebuilt from
  `(level, seed, pick)` on each browser, so the worlds match. Races have no rival drone and no time
  limit (`drones.setLevel(L, seed, true)`). Thieves and crashers come for each rider on their own
  screen; a thief stays ahead with the box until it's caught. A crasher's wreck is sent to the others
  (`addWreck`). Rider colours are yellow, blue and orange. Bikes are solid to each other and push by
  weight (`heft`: speed adds to it, a boost most): riding alongside and steering in carries the other
  bike sideways (`lean`), a swerve knocks it (`impact`); the rider who swerves in tells the other browser how
  hard it was shoved (`bash` message), since that browser sees the contact late. Each report carries the rider's sideways shove (`kk`), so other screens play their shoved reaction too. The host keeps the
  finish order; the podium ranks by points (`raceScore` in score.js: time left, place, less `LOST_FINE` for finishing
  without the package), then by time.
  - **Bots.** BOTS in the lobby (host only) fills the empty slots with bot riders (`net.toggleBots`); a
    guest who joins takes a bot's place. The host rides them with the real `Player` physics and an
    AI input (`Race.botInput`: clearest line past wrecks, holes and broken edges, slows for bends,
    boosts on straights) and sends their reports with `net.sendAs`, so guests see them as riders.
    They keep riding during the host's podium (`tickBots`). Thieves come for bots too (`drones.bots`; each
    bot's theft is kept on `bike.robber`, the courier's on `drones.chase`). Solo testing still needs the PeerJS server.
  - Test with two Browser pane tabs: one clicks RACE, the other opens `?race=CODE`. A background tab
    is throttled, so feed a ghost's `net` state by hand to check how it looks.

## Performance

These are already in place; keep them working.

- **Phones.** They render at 1.25× pixel ratio with two 1024×1536 shadow maps (`settings.hq` is off on
  touch screens below Max quality), so they're limited by triangles and draw calls more than by pixels.
- **Vegetation.** It's instanced per chunk.
  - Meshes that share a material are merged (`prepare` in world.js).
  - Palms and moss trees are light models already (`tools/lighten.mjs`), casting shadows
    out to `VEG_SHADOW`. Ferns grow in clumps of crowns (`fernCrown`, `fernClump`, `CLUMP`, `CROWN`, `FERN_SPAWN`; never over a hole, crack or fallen edge: `deckStands`, ruin's `at`; a quarter of the REF frond's triangles), drawn to `FERN_FAR` with shadows only in the chunk you're in, and a chunk's vegetation
    isn't drawn at all beyond `VEG_FAR` (200 m, well into the haze). Switching happens per chunk in `World.update`.
  - Background traffic (crossings, interchanges) is about 20 triangles a car, no shadows
    (carshells.js); interchange decks are sampled every `STEP` (6) m.
- **Drones.** `slimDrone` merges the model's static parts per material (34 → 15 meshes) and swaps
  an 18k-triangle rope coil for a small knot. Animated nodes (the props, `rail`, `rail002`,
  `Ropeup`) and `drone_package` must stay separate objects.
- **Shaders.**
  - All shaders compile on the loading screen (`warmShaders` in main.js), so nothing compiles
    mid-ride. A new material created after boot should go through `toonify` or be added to
    `MATERIALS`.
  - The warm-up also stands in batched meshes (litter, wrecks, tinted and plain), the RACE riders in
    every paint, and uploads the effect textures. Set a material's `side` before boot, never when a
    chunk builds: changing it recompiles the shader mid-ride. A bot race start should compile 0 new
    programs (`renderer.info.programs.length` before and after `#btn-race-go`).
  - With the PS1 look the scene draws into a linear target, a separate shader variant: `warmShaders` compiles both (screen and target), so switching it never compiles mid-ride. Anything that sizes itself in screen pixels (the cut-out, rain streaks, point sprites) asks `renderer.psxPass.bufferSize` for the size the scene is drawn at.
  - Shadows use `PCFShadowMap`. three r187 removed `PCFSoftShadowMap` and swaps it at the first
    shadow render, which recompiles every shader.
- **Litter slots.** Litter is one BatchedMesh, and three re-sends every slot's matrix each time one piece moves,
  so it only has `SLOTS` (768) of them, handed to the pieces from 30 m behind to 170 m ahead of the bike
  (`cull`, `DRAW_AHEAD` in litter.js; further on the title). Never size it for the whole level.
- **See-through sheets.** Set `forceSinglePass: true` on any transparent double-sided material: three
  otherwise draws it twice and looks its shader up again each time.
- **Canvas smoothing.** The canvas is made without antialiasing when the PS1 look is on (nothing but one flat picture goes to it).
- **Typical cost.** Level 6, seed 1234, solo route with `Math.random` seeded, phone settings: median ~350 draw calls
  and ~150k triangles, worst ~465 and ~250k (shadow pass included).
- **Measuring.** Wrap `oddcc.lighting.renderer.render` with an `EXT_disjoint_timer_query_webgl2`
  query for GPU time, and read `renderer.info.render` for calls and triangles. Use a fixed `?seed`
  to compare before and after. The built-in browser pane caps at 30 fps, so look at GPU and CPU
  milliseconds, not frame rate.

## Debugging in the browser

- `window.oddcc` gives `{ L, player, drones, world, scene, rig, settings, lighting, hud, race, net, toonUniforms }`.
  The renderer is `oddcc.lighting.renderer`.
- **Start a ride** by clicking `#btn-start` (DELIVERY on the start screen), then `#btn-race-go` (RIDE)
  on the lobby screen (alone, that's a solo delivery).
- **Teleport.** Set `oddcc.player.s` and `oddcc.player.x`; `player.invuln = 99` rides through
  anything.
- **Quiet the drones** with `oddcc.drones.nextSpawn = 999`.
- **PS1 look:** the ` key toggles it; tune live through the `PSX` object in psx.js, then `applyPsx()`.
- **Weather:** `oddcc.weather.set('thunder', 'monsoon')` (state, style); set `.w` and `.wet` to jump; `.strike(oddcc.player, oddcc.rig.cam, oddcc.rig.look)` throws a bolt.
- **Change the light** with `oddcc.settings.preset = 'night'` (or `day`) and `oddcc.settings.warm` (0 cool, 0.5 grey, 1 warm),
  then `oddcc.lighting.apply(oddcc.settings)`.
- **Free camera.** Replace `oddcc.rig.update` with a no-op, then place `oddcc.rig.cam` yourself.
- Vite hot reload reloads the whole page, so re-run your console setup after each edit.

## Assets

- `public/assets` holds what the game loads (models, textures, screens), exported from REF.
- The bike and rider, palms and moss trees are baked light (`tools/lighten.mjs`, run by `npm run assets` after
  Blender; the owner's pick C, about a quarter of the triangles): the wheels' spokes keep half, and the parts in front
  of the eye in the handlebar view (`FULL`) keep everything. It leaves a file that's already light alone, so
  to retune it start from a fresh Blender export (or the full models in git, commit 98cc83d).
- `npm run assets` rebuilds them (`tools/build_assets.sh`). It needs:
  - Blender, plus the local REF folder.
  - The Desktop `050_highway_v2.blend` that `REF/050_anim.blend` links to.
  - Plain `python3` with Pillow and numpy (not `python3 -I`).
- `REF/Overpass_v04.c4d` can only be exported by hand from Cinema 4D.
- The wrecked cars come from GGBot's PSX Style Cars pack, not REF: `python3 tools/build_cars.py <unzipped pack>` repacks them.
- The music is the owner's own tracks, not REF; music.js says where each was cut. The sound effects are all made in code (sfx.js); there are no sound files.

## Style

- Comments say why, in plain words, and name the REF source when there is one.
- Tunable constants sit at the top of each file, with units.
- Keep new code in the module that owns the thing; there are no new frameworks or build steps.
