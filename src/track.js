// Route generation: a seeded freeway with turns, ramps, tunnels, narrow chutes, holes, broken
// edges, wrecks, twin decks, crossings and districts, sampled every metre so anything can ask
// frameAt(L, s) for the position, heading and width of the road at distance s.
import * as THREE from 'three';
import { mulberry32 } from './rng.js';
import { planVariant, crossingFits, deckFits, IX_KINDS, IX_REACH, CUT_DIP, CUT_SLOPE, CUT_WATER } from './interchange.js';

export const LANE_W = 3.6;
export const SHOULDER = 0.7;
const DECK_Y = 0;
export const GROUND_Y = -14;
// the off-ramp loop drops to this level, low enough to pass under the freeway it just left
const EXIT_Y = -8.5;
const EXIT_LOOP = 120; // metres of the ~270° loop
export const BARRIER_H = 0.95;
export const WRECK_SCALE = 1.1427075; // every wrecked vehicle is built this much over real size (1.35, then 5%, 10% and 10% smaller, then 10% bigger)
const CROSS_EVERY = 110; // m of district per crossing highway, at most
const CROSS_WIDE = 0.3; // share of crossing highways that are wide: CROSS_WIDE_ADD more lanes than the usual 2-4 (5-8 in all)
const CROSS_WIDE_ADD = [3, 4];
// how much wider than its 2-4 lanes a crossing highway is: now and then a massive one (a whole stack of
// carriageways side by side), more often a wide one
const CROSS_HUGE = 0.18, CROSS_HUGE_ADD = [8, 13];
const crossAdd = (r) => { const k = r(); return k < CROSS_HUGE ? r.int(...CROSS_HUGE_ADD) : k < CROSS_HUGE + CROSS_WIDE ? r.int(...CROSS_WIDE_ADD) : 0; };
// How many of everything a route has, [A, B, C]: the owner's numbers (his cheat sheet's 1 to 18, the trains since cut by a quarter to make the tunnels longer). A route is as
// long as it takes to fit them, so turning a big one (the first seven) up makes the ride longer.
const SPAWN = {
  loops: [2, 3, 4], braid: [2, 3, 4], trench: [2, 3, 4], classic: [1, 2, 3], // interchanges, by kind (interchange.js)
  yardOver: [1, 1, 2], yardUnder: [1, 2, 3], tunnel: [1, 2, 3],
  tower: [1, 2, 3], // pairs of falling skyscrapers
  flood: [2, 3, 4], // flooded stretches
  over: [3, 4, 5], under: [2, 3, 4], foot: [1, 2, 3], rail: [2, 3, 3], // lone crossings: roads over and under, footbridges, freight bridges
  deck: [2, 3, 4], // side decks
  jump: [3, 5, 6], wreck: [35, 70, 85], hole: [2, 4, 6], edge: [3, 5, 6], // rubble ramps, wrecks, holes, broken edges
};
const EXTRA_TURNS = [7, 5, 0]; // tight turns laid between interchanges, on top of the one after every other piece (routes A, B, C)
const IX_LAP = 180, IX_LAP_CUT = 80; // m two interchanges back to back run into each other (their outer ramps cross); less where one is a sunk freeway
const IX_BEND = [0.2, 0.45]; // rad: the whole interchange sweeps round this much, so it needs no turn after it
const LINK_LEN = [15, 25]; // m of plain straight before a set piece that isn't an interchange
const DECK_IN_IX = [250, 310]; // m, a side deck run through an interchange
// Sizes: every big piece comes short, medium or long ([S, M, L] below; IX_REACH for the interchanges), dealt out by the
// route's seed: a few pieces a route are long (LONG, routes A, B, C), and enough others short to keep the route's length
const LONG = [[1, 2], [2, 3], [3, 4]];
const OPEN_LEN = [265, 300, 430]; // m: the plain straight a side deck runs beside
const TOWER_LEN = 100; // m: the plain straight a pair of falling skyscrapers stands on
const YARD_LEAD = 25; // m of straight before a trainyard's first line and past its last
const DECK_LEAD = [80, 48]; // m kept clear at a side deck's start and end, where it swings in and finds its way back
const FLOOD_LEN = [[110, 170], [170, 300], [380, 540]]; // m
const IX_PAD = 5; // m of plain straight past each end
// the weave through an interchange (and the straight beside a side deck): the tightest its curves get, in 1/m, on routes
// A, B, C; a sunk freeway's walls and banks can't bend tighter than CUT_CURVE, a side deck's straight than DECK_CURVE
const WEAVE = [1 / 150, 1 / 120, 1 / 92], CUT_CURVE = 1 / 160, DECK_CURVE = 1 / 170;
const TUNNEL_MAX = 792; // m (the owner's 2,600 feet)
const TUNNEL_BENDS = [[3, 4], [4, 5], [6, 7]], TUNNEL_BEND = [15, 24]; // bends in a tunnel, and degrees each swings off its line
const IX_HILL = 0.55; // the hills' height under an interchange, against the open road's
const IX_EASE = 60; // m over which they ease down to that, or level out before a sunk freeway
// the long straight through an interchange drew 2.3x the wrecks, holes and broken edges of the rest of the
// route (wide open lanes get strewn traffic): only this share of them is kept there, so it rides clean
const IX_KEEP = 0.35;
const RAMP_SHARE = 0.55; // jump ramps on the freeway, against the first tuning (about 40% fewer, once their spots are cleared)
const OPEN_GAP = 0.85; // spacing between hazards on open road, against the first tuning (more wrecks)
const ROW_W = 8; // weight of a stalled jam among the hazard kinds (was a 15-weight straight queue)
const SHOULDER_CAR = 0.5; // chance of a wreck pulled onto the hard shoulder after each hazard
const TUNNEL_CAR_SKIP = 0.5; // share of tunnel wreck spots left empty
const MIN_HOLE_HW = 1.6; // m: a hole narrower than twice this (squeezed onto a narrow road) is left out, not dug as a slot
const MIN_STEP = 14; // m from one hazard spot to the next, at least
const PAIR_STAGGER = [6, 14]; // m a pair's second wreck sits ahead of or behind the first, never side by side
// every wreck leaves a clear line at least CLEAR_W wide past it and anything within PASS_M of it
// (nose to tail); one that wouldn't is moved on up to SLIDE_TRIES times by SLIDE m, or left out
const CLEAR_W = 3.0, PASS_M = 12, SLIDE = [9, 16], SLIDE_TRIES = 3;
// The wrecks are dealt out evenly along the whole route: each gets the same share of it, a narrow or
// winding stretch counting for less road, so they thin out where there's little room instead of bunching up
const WRECK_ROOM = { 1: 0, 2: 0.4, 3: 0.8, 4: 1.1, 5: 1.2, 6: 1.3 }; // by lanes
const WRECK_WIND = 0.7, WRECK_TUNNEL = 0.6; // of that, on a bend and in a tunnel
const WRECK_JITTER = 0.2; // how far each strays from its even spot, in spacings
// [m of clear road past it, m to the next wreck, m to a hole, broken edge or rubble ramp]: the first that fits, near its even spot
const WRECK_FIT = [[4.4, 45, 30], [3.8, 32, 18], [3.2, 22, 8]];
const WRECK_SHOULDER = 0.2; // share of them left on the hard shoulder
export const TUNNEL_H = 6.2; // m: a tunnel's roof over the road (world.js builds it, player.js bumps into it)
export const KICK_HW = 1.75; // m from an up-ramp's centre to the barrier it's pushed against
export const BARRIER_W = 0.45;
// some overpasses are footbridges or a rail bridge instead (roadside.js builds them), after the owner's Lodge Fwy and Southfield photos
export const FOOT_DY = 7.2, RAIL_DY = 7.8; // m from the route up to the walkway, the rails
// Trainyards: rail lines across the route in groups, YARD_GAP m apart with wider spaces between the groups, trains stalled on most of them: overhead
// on their own bridges, or on an embankment below the route. They clear the ordinary crossings out of their way.
const YARD_N = [[3, 3], [4, 6], [8, 10]]; // lines in one
const YARD_GROUP = [1, 4]; // lines side by side before a space
const YARD_SPACE = { over: [2, 2], under: [3, 4] }; // the space, in YARD_GAPs from the last line of one group to the first of the next
const YARD_GAP = { over: 36, under: 12 }; // m between lines in a group: a third of the 36 m between the route's bents, so none meets a pillar
const YARD_DROP = 9.7; // m from the route down to the rails of a yard below it: the trains' roofs just clear the deck
export const FOOT_W = 4.6, RAIL_W = 9; // m wide
const FOOT_REACH = 40; // m a footbridge runs on past the route's edge, out over any side deck beside it
// Side decks: other freeways you jump onto from a kicker ramp, and which lead back to the route.
const ALT_PEEL = 50; // m over which a side deck swings in from the ground beside the route
const ALT_KICK_LEAD = 12; // m of flat side deck already beside the route at the kicker
// m over which a side deck finds its way back: merging in (level out, close in, its lane runs out),
// closing in to a broken edge you drop off, or closing in to a building fallen across it
const ALT_EXIT = { merge: 100, drop: 70, block: 60 };
export const BLOCK_LEAD = 20; // m before its end where a fallen building's rubble throws you back

// Crossed towers (the owner's pick of the set-piece sketches): two skyscrapers that fell from opposite
// sides of the freeway into each other, an X high over the road, each resting on a building across it.
// Scenery, ridden under in the chase view; world.js builds them (buildCrossed, landmarks.js).
export const XT_CLEAR = 8; // m: the lowest a tower's underside passes over the road, barrier included
const XT_REST = [[22, 28], [30, 38]]; // m over the deck where each tower's top rests (the lower, the higher)
const XT_REST_OUT = [6, 9]; // m past the road's edge to the building each rests on
const XT_W = [12, 15]; // m: a tower's width and thickness

export const SEC = { ROAD: 0, TUNNEL: 1, NARROW: 2, RAMP_UP: 3, RAMP_DOWN: 4 };
export const WATER_Y = GROUND_Y + 1.4; // the flood's lowest level
const FLOOD_HIGH = 0.35; // share of flooded districts where the water stands almost up to the deck
const FLOOD_GAP = 2.6; // m kept between the high water and the lowest road over it (the deck is 1.9 deep)
const KICK_KEEP = 0.4; // share of the side decks' kicker ramps kept (60% fewer than at first)

const SPEED = 1.3915; // scales every top speed (was 1.2; cut 20%, then 10% more, then 10% back up, then 10% more, then 10% more, then 10% more, then 10% more)
const BOOST_TOP = 1.7; // boost top speed over cruising top speed (was 2; cut 15%)
// Hills: the freeway rises and dips in long, gentle waves, more on later routes and harder tiers.
// HILL_A m of rise per level step from HILL_A0 (and HILL_TIER more per tier), up to HILL_MAX;
// tiers count from HILL_TIER0, so route A has what C first had and B and C go on up from there;
// dips go only HILL_DIP as deep as the crests are high, and ease off toward HILL_DEEP m at most, so
// crossings under the route keep their clearance (and stay out of the water); the grade (rise per metre) never passes HILL_GRADE, plus HILL_GRADE_K per level step
// and HILL_GRADE_T per tier, up to HILL_GRADE_MAX. Flat for HILL_EASE m off each ramp.
const HILL_A0 = 0.8, HILL_A = 0.5, HILL_TIER = 0.25, HILL_TIER0 = 2, HILL_MAX = 12; // m
const HILL_WAVE = [320, 760]; // m, wavelengths of the waves added together
const HILL_DIP = 0.4, HILL_DEEP = 2.5;
const HILL_GRADE = 0.025, HILL_GRADE_K = 0.005, HILL_GRADE_T = 0.008, HILL_GRADE_MAX = 0.7;
const HILL_EASE = 180; // m
// every route climbs HILL_GRADE_START steep from level 1; routes B and C start from big hills: HILL_START m high on level 1 (0 keeps the formula above),
// going on up by the same HILL_A steps, and climb HILL_GRADE_START steep from the start (their waves
// are shortened until they reach it, so the hills keep their height)
const HILL_START = [8, 8, 8], HILL_GRADE_START = [0.4, 0.425, 0.45], HILL_TOP = 16; // m, m, grade, m (the owner likes C's jumps: A and B get them too, a little less often)
const HILL_OLD = { start: 0, grade: 0.1 }; // the title's route, which stays as it was picked
const HILL_LONG = 0.5; // share longer each harder tier's waves run, so its hills grow taller as well as steeper
const ROUTE_LEN = 0.7; // scales how many turns and tunnels a route has, so its length (cut 30%)
// and per tier (A, B, C): B and C run 30% longer (1.33 turns and tunnels: the fixed on- and off-ramp dilute it)

/**
 * How the three routes on the route pick (A, B, C = tier 0, 1, 2) differ beyond their level:
 * harder ones turn tighter and further, add quick S-bends, run narrower and pack the wrecks closer.
 * A is the gentlest: wrecks further apart, half the holes and broken edges, and fewer clusters of
 * cars (jams, pairs, scattered traffic). `holes` and `crowd` scale those weights; `slack` lowers the
 * average speed the time limit expects, for the twistier routes.
 */
const TIERS = [
  { ang: [22, 62], radius: [95, 210], sBend: 0, lanes: { 2: 3, 3: 4, 4: 3, 5: 2, 6: 1.5 }, spacing: 1.7, holes: 0.5, crowd: 0.35, slack: 0, len: 1 },
  { ang: [22, 62], radius: [95, 210], sBend: 0, lanes: { 2: 3, 3: 4, 4: 3, 5: 2, 6: 1.5 }, spacing: 1, slack: 0, len: 1.33 },
  { ang: [35, 85], radius: [55, 120], sBend: 0.3, lanes: { 2: 4, 3: 4, 4: 2, 5: 1 }, spacing: 0.952, slack: 0.05, len: 1.33 }, // (0.85; now 5% more hazards than B, 1 / 1.05)
];

function difficulty(level, len = 1) {
  const k = level - 1;
  return {
    // routes are twice as long as they first were: twice the turns and twice the tunnels/chutes
    // (+1 on the first routes, whose fixed on-ramp and exit make up more of the distance)
    turns: Math.max(3, Math.round((Math.min(3 + level, 12) * 2 + (level < 3 ? 1 : 0)) * ROUTE_LEN * len)),
    // top speed (everything else, the rival, the thieves and the delivery window, follows it)
    vmax: Math.min(30 + k * 2.6, 48) * SPEED,
    // the boost button takes the bike up to BOOST_TOP times its cruising top speed
    boostTop: Math.min(30 + k * 2.6, 48) * SPEED * BOOST_TOP,
    spacing: Math.max(15, 50 - k * 4.5),
    droneEvery: Math.max(6, 19 - k * 2),
    specials: Math.max(1, Math.round(Math.min(1 + Math.floor(level / 2), 4) * 2 * ROUTE_LEN * len)),
    thiefShare: Math.min(0.35 + k * 0.05, 0.6),
  };
}

const shuffle = (r, a) => { for (let i = a.length - 1; i > 0; i--) { const j = r.int(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** The set pieces a route is made of, in order: the shuffle, of many, with the shortest runs of interchanges and none first or last. */
function planPieces(r, want, tier) {
  // ?ix=loops (or classic, braid, trench) makes every interchange that kind, for looking at it
  const forced = new URLSearchParams(globalThis.location?.search || '').get('ix');
  const of = (kinds) => kinds.flatMap((kind) => Array.from({ length: want(kind) }, () => ({ kind })));
  const ixs = of(IX_KINDS).map(({ kind }) => { const k = IX_KINDS.includes(forced) ? forced : kind; return { kind: k, ix: true }; });
  // an overhead trainyard and one below cross on the same straight; one left over shares a side deck's straight, the
  // deck running over it. The other side decks run low past the ramps of an interchange, on no road of their own (6)
  const yard = (over, dual, size) => { const at = yardLines(r, over ? 'over' : 'under', dual, size); return { over, dual, at, span: at[at.length - 1].slot * YARD_GAP[over ? 'over' : 'under'] }; };
  const overs = want('yardOver'), unders = want('yardUnder'), duals = Math.min(overs, unders), own = Math.min(want('deck'), Math.max(1, unders - duals));
  const yards = Array.from({ length: duals }, () => [[true, true], [false, true]]);
  for (let i = duals; i < overs; i++) yards.push([[true, false]]);
  const decks = Array.from({ length: own }, (_, i) => ({ kind: 'deck', lay: i < unders - duals ? [[false, false]] : [] }));
  for (let i = duals + own; i < unders; i++) yards.push([[false, false]]);
  const all = [...ixs, ...of(['tunnel']), ...decks, ...yards.map((lay) => ({ kind: 'yard', lay }))];
  dealSizes(r, all, LONG[tier] || LONG[0]);
  for (const p of all) {
    if (p.ix) p.reach = IX_REACH[p.kind][p.size];
    if (p.lay) p.yards = p.lay.map(([over, dual]) => yard(over, dual, p.size));
  }
  let best = null, low = Infinity;
  for (let k = 0; k < 400; k++) {
    const a = shuffle(r, [...all]);
    let cost = (a[0].kind === 'deck' ? 0 : a[0].ix ? 20 : 8) + (a[a.length - 1].ix ? 12 : 0), run = 0;
    for (let i = 0; i < a.length; i++) {
      run = a[i].ix ? run + 1 : 0;
      cost += Math.max(0, run - 3) ** 2 * 3;
      if (i && a[i].ix && a[i - 1].ix) cost -= a[i].kind === 'trench' || a[i - 1].kind === 'trench' ? 0.4 : 1; // back to back, they overlap
      if (i && a[i].size === 2 && a[i - 1].size === 2) cost += 3;
      if (i && a[i].kind === a[i - 1].kind) cost += 8; else if (i > 1 && a[i].kind === a[i - 2].kind) cost += 1.5;
    }
    if (cost < low) { low = cost; best = a; }
  }
  // a tight turn after everything but the interchanges, which sweep round by themselves, and after a few of those
  for (const p of best) p.turn = !p.ix;
  for (const p of shuffle(r, best.filter((q) => q.ix)).slice(0, EXTRA_TURNS[tier] ?? 0)) p.turn = true;
  best.forEach((p, i) => { const q = best[i - 1]; if (p.ix && q?.ix && !q.turn) p.lap = p.kind === 'trench' || q.kind === 'trench' ? IX_LAP_CUT : Math.min(IX_LAP, p.reach, q.reach); });
  // the falling skyscrapers stand on past some of the others, spread along the route
  const spots = best.filter((p) => !p.ix), n = want('tower');
  for (let i = 0; i < n; i++) spots[Math.floor((i + 0.5) / n * spots.length)].tower = true;
  return best;
}

/** How far (rad) a stretch len m long weaves off its heading, n times over, for its curves to come close to curve (1/m) at their tightest. */
const weave = (r, curve, len, n) => curve * r.range(0.8, 1) * len / (6.2832 * n) * (r() < 0.5 ? -1 : 1);

// m a piece grows or shrinks by, short and long, against its medium size (roughly; the interchanges' are in IX_REACH)
const GROWS = { tunnel: [-80, 240], yard: [-60, 210], deck: [-35, 130] };
const grows = (p, size) => (size === 1 ? 0 : p.ix ? 2 * (IX_REACH[p.kind][size] - IX_REACH[p.kind][1]) : GROWS[p.kind][size ? 1 : 0]);

/** Give each piece its size: a few long ones, each of a different kind, then short ones until the route is back to its length; the rest medium. */
function dealSizes(r, all, long) {
  // (a sunk freeway starts out short: at the owner's 1,500 feet it's already longer than the rest, which make up for it)
  let over = 0;
  for (const p of all) { p.size = p.kind === 'trench' && !r.chance(0.35) ? 0 : 1; if (p.kind === 'trench') over += (IX_REACH.trench[p.size] - 205) * 2; }
  // the sorts of piece first, so a route's one tunnel is as likely to be its long one as any of its many interchanges
  const sorts = shuffle(r, [...new Set(all.map((p) => p.kind))]);
  for (const kind of sorts.slice(0, r.int(...long))) {
    const p = r.pick(all.filter((q) => q.kind === kind));
    over += grows(p, 2) - grows(p, p.size); p.size = 2;
  }
  for (const p of shuffle(r, all.filter((q) => q.size === 1))) {
    if (over < 40) break;
    p.size = 0; over += grows(p, 0);
  }
}

/** A trainyard's lines, scattered in groups (2 together, a space, then 4...), never two groups of a size in a row. */
function yardLines(r, kind, dual, size) {
  const lines = r.int(...YARD_N[size]), at = [];
  // under an overhead yard they lie in pairs, one of its lines (and the columns it stands on) over the space between each two
  if (dual && kind === 'under') {
    for (let i = 0, slot = 0; i < Math.ceil(lines / 2); i++, slot += r.chance(0.35) ? 6 : 3) at.push({ slot, first: true, last: false }, { slot: slot + 1, first: false, last: true });
    return at;
  }
  for (let left = lines, slot = 0, was = 0; left > 0;) {
    let g = Math.min(left, r.int(...YARD_GROUP));
    if (g === was || g === lines) g = g > 1 ? g - 1 : Math.min(left, 2);
    for (let i = 0; i < g; i++) at.push({ slot: slot + i, first: i === 0, last: i === g - 1 });
    slot += g - 1 + r.int(...YARD_SPACE[kind]); left -= g; was = g;
  }
  return at;
}

/**
 * A level is a dense list of samples (1 m apart) along the freeway centerline plus hazard specs.
 * Heading h: forward = (sin h, 0, cos h); right = (-cos h, 0, sin h).
 */
export function generateLevel(level, seed, tier = 0, { extras = true } = {}) {
  const rng = mulberry32(seed);
  const T = TIERS[tier] || TIERS[0];
  const D = difficulty(level, T.len);
  D.spacing *= T.spacing * (extras ? [0.6, 0.68, 0.82][tier] : 1); // (a little closer than wanted, so no route comes up short of its wrecks)

  // the set pieces, one to a turn, shuffled so interchanges are spread out among the rest (own rng)
  const prng = mulberry32((seed * 2246822519 + 77 + tier) >>> 0);
  const want = (k) => SPAWN[k][tier] ?? SPAWN[k][0];
  const plan = extras ? planPieces(prng, want, tier) : [];
  if (extras) D.turns = plan.length;

  // ---- 1) segment plan ----
  const segs = [];
  const push = (type, len, angle, lanes, extra = {}) => segs.push({ type, len: Math.round(len), angle, lanes, ...extra });

  let heading = 0;
  // on-ramp: the off-ramp (below) run in mirror. A low road comes in under the freeway, loops
  // ~270° to the right as it climbs, and joins from the right beside the freeway coming up from
  // behind. The ride up it is the opening shot.
  push(SEC.RAMP_UP, 90, 0, 1, { tail: true });
  push(SEC.RAMP_UP, EXIT_LOOP, -Math.PI * 1.5, 1);
  push(SEC.RAMP_UP, 24, 0, 1);
  push(SEC.ROAD, 60, 0, 1, { approach: true });
  push(SEC.ROAD, 140, 0, 2);

  // which straights get a special section
  const specialSlots = new Set();
  if (extras) plan.forEach((p, i) => { if (p.kind === 'tunnel') specialSlots.add(i); });
  else while (specialSlots.size < Math.min(D.specials, D.turns - 1)) specialSlots.add(rng.int(1, D.turns - 1));

  // (drawn from their own rng, so the title's view stays as it was picked: it has none of the set pieces, extras false)
  const xrng = mulberry32((seed * 9301 + 49297) >>> 0);
  for (let i = 0; i < D.turns; i++) {
    const lanes = rng.weighted(T.lanes) | 0;
    const piece = plan[i] || {};
    // an interchange needs a long straight with room past its ramps' ends
    if (piece.ix) {
      let ang = xrng.range(...IX_BEND) * (xrng() < 0.5 ? -1 : 1);
      if (Math.abs(heading + ang) > 1.1) ang = -ang;
      heading += ang;
      const len = piece.reach * 2 + IX_PAD * 2 - (piece.lap || 0), swayN = len < 260 ? 1 : 2;
      push(SEC.ROAD, len, ang, 3, {
        ix: true, kind: piece.kind, size: piece.size, reach: piece.reach, // and through it the route weaves and swells a little (the whole interchange follows it, over the hills too)
        sway: weave(xrng, piece.kind === 'trench' ? Math.min(CUT_CURVE, WEAVE[tier]) : WEAVE[tier], len, swayN), swayN,
      });
    } else push(SEC.ROAD, extras ? rng.range(...LINK_LEN) : rng.range(95, 190), 0, lanes);
    if (piece.kind === 'deck') push(SEC.ROAD, Math.max(OPEN_LEN[piece.size], piece.yards[0] ? piece.yards[0].span + 36 + DECK_LEAD[0] + DECK_LEAD[1] : 0), 0, lanes, { open: true, yards: piece.yards, lead: DECK_LEAD[0], ...(piece.yards[0] ? {} : { sway: weave(xrng, DECK_CURVE, OPEN_LEN[piece.size], 1), swayN: 1 }) });
    if (piece.kind === 'yard') push(SEC.ROAD, Math.max(...piece.yards.map((y) => y.span)) + YARD_LEAD * 2 + 48, 0, lanes, { yards: piece.yards, lead: YARD_LEAD });
    if (specialSlots.has(i)) {
      // every special is a roofed, snaking tunnel ridden in first person (no open-topped chutes)
      const sl = rng.int(2, 3);
      push(SEC.ROAD, 50, 0, sl, { approach: true });
      // a long tunnel that snakes left and right so the far end stays out of sight.
      // Bends go +a, -(a+b), +(b+c), ... -c: they alternate and cancel, so the
      // freeway leaves on the heading it came in on.
      const bends = extras ? rng.int(...TUNNEL_BENDS[piece.size]) : rng.int(3, 5);
      const amp = [...Array(bends - 1)].map(() => THREE.MathUtils.degToRad(extras ? rng.range(...TUNNEL_BEND) : rng.range(13, 21)));
      const sign = rng.chance(0.5) ? 1 : -1;
      const first = segs.length;
      push(SEC.TUNNEL, rng.range(30, 45), 0, sl);
      for (let b = 0; b < bends; b++) {
        const a = ((amp[b - 1] || 0) + (amp[b] || 0)) * (b % 2 ? -sign : sign);
        push(SEC.TUNNEL, Math.max(30, Math.abs(a) * rng.range(90, 130)), a, sl);
        if (b < bends - 1) push(SEC.TUNNEL, rng.range(14, 34), 0, sl);
      }
      push(SEC.TUNNEL, rng.range(25, 40), 0, sl);
      // (drawn in, never past TUNNEL_MAX)
      const tl0 = segs.slice(first), long = tl0.reduce((a, sg) => a + sg.len, 0);
      if (extras && long > TUNNEL_MAX) for (const sg of tl0) sg.len = Math.floor(sg.len * TUNNEL_MAX / long);
      push(SEC.ROAD, 40, 0, sl);
    }
    if (piece.tower) push(SEC.ROAD, TOWER_LEN, 0, lanes, { tower: true });
    if (extras && !piece.turn) continue;
    // turn: keep overall heading roughly forward so the freeway never loops into itself
    let ang = THREE.MathUtils.degToRad(rng.range(...T.ang));
    let dir = rng.chance(0.5) ? 1 : -1;
    if (Math.abs(heading + dir * ang) > 1.25) dir = -dir;
    if (Math.abs(heading + dir * ang) > 1.25) ang = Math.max(0.35, 1.25 - dir * heading);
    heading += dir * ang;
    const radius = rng.range(...T.radius);
    const tl = segs[segs.length - 1].lanes;
    push(SEC.ROAD, ang * radius, dir * ang, tl, { turn: i + 1, dir });
    // harder routes: a quick S-bend straight after, flicking back the other way and returning
    if (rng.chance(T.sBend * (extras ? 0.3 : 1))) {
      const a2 = THREE.MathUtils.degToRad(rng.range(25, 45)), r2 = rng.range(...T.radius) * 0.8;
      push(SEC.ROAD, rng.range(12, 25), 0, tl);
      push(SEC.ROAD, a2 * r2, -dir * a2, tl);
      push(SEC.ROAD, rng.range(10, 20), 0, tl);
      push(SEC.ROAD, a2 * r2, dir * a2, tl);
    }
  }
  push(SEC.ROAD, 140, 0, 2);
  push(SEC.ROAD, 60, 0, 1, { approach: true });
  // off-ramp after REF 050_anim.blend: peel off, then a ~270° loop to the right that drops
  // and runs back under the freeway it left. The delivery counts at the start of the ramp;
  // the ride down it is the closing shot.
  push(SEC.RAMP_DOWN, 24, 0, 1, { exit: true });
  push(SEC.RAMP_DOWN, EXIT_LOOP, -Math.PI * 1.5, 1, { exit: true });
  push(SEC.RAMP_DOWN, 90, 0, 1, { tail: true });

  // ---- 2) sample the centerline ----
  const total = segs.reduce((a, s) => a + s.len, 0);
  const n = total + 1;
  const px = new Float32Array(n), pz = new Float32Array(n), py = new Float32Array(n);
  const hd = new Float32Array(n), lanes = new Float32Array(n), type = new Uint8Array(n), turnIdx = new Uint8Array(n);
  const segIdx = new Uint16Array(n);
  let x = 0, z = 0, h = Math.PI * 1.5, s = 0, prevLanes = 1, turnsDone = 0; // the freeway runs from heading 0 after the on-ramp loop
  const sections = [];
  const turns = [];
  segs.forEach((sg, si) => {
    sg.s0 = s;
    sg.s1 = s + sg.len;
    if (sg.type !== SEC.ROAD) {
      // back-to-back pieces of one tunnel are one section (one pair of portals, one FPV stretch)
      const last = sections[sections.length - 1];
      if (last && last.type === sg.type && last.s1 === sg.s0) last.s1 = sg.s1;
      else sections.push({ type: sg.type, s0: sg.s0, s1: sg.s1 });
    }
    if (sg.turn) turns.push({ s0: sg.s0, s1: sg.s1, dir: sg.dir, index: sg.turn });
    const taper = Math.min(40, sg.len * 0.6);
    for (let i = 0; i < sg.len; i++, s++) {
      const t = i / sg.len;
      let k = sg.angle ? (sg.angle / sg.len) * (Math.PI / 2) * Math.sin(Math.PI * (t + 0.5 / sg.len)) : 0;
      // a weave: heading off by sway·sin(2π·swayN·t), so it leaves on the heading it came in on
      if (sg.sway) k += sg.sway * (Math.sin(6.2832 * sg.swayN * (i + 1) / sg.len) - Math.sin(6.2832 * sg.swayN * i / sg.len));
      px[s] = x; pz[s] = z; hd[s] = h; type[s] = sg.type; segIdx[s] = si; turnIdx[s] = turnsDone;
      const lt = Math.min(1, i / taper);
      lanes[s] = prevLanes + (sg.lanes - prevLanes) * (lt * lt * (3 - 2 * lt));
      h += k;
      x += Math.sin(h);
      z += Math.cos(h);
    }
    if (sg.turn) turnsDone = sg.turn;
    prevLanes = sg.lanes;
  });
  px[s] = x; pz[s] = z; hd[s] = h; lanes[s] = prevLanes; type[s] = SEC.RAMP_DOWN; turnIdx[s] = turnsDone; segIdx[s] = segs.length - 1;

  // elevation: on-ramp climbs, off-ramp descends
  for (let i = 0; i < n; i++) {
    const sg = segs[segIdx[i]];
    let y = DECK_Y;
    if (sg.type === SEC.RAMP_UP) {
      const e0 = segs[1].s0, e1 = segs[2].s1;
      y = sg.tail ? EXIT_Y : EXIT_Y + (DECK_Y - EXIT_Y) * smooth((i - e0) / (e1 - e0));
    } else if (sg.type === SEC.RAMP_DOWN) {
      const e0 = segs[segs.length - 3].s0, e1 = segs[segs.length - 2].s1;
      y = sg.tail ? EXIT_Y : DECK_Y + (EXIT_Y - DECK_Y) * smooth((i - e0) / (e1 - e0));
    }
    py[i] = y;
  }
  const ixSegs = segs.filter((sg) => sg.ix), ixKind = (i) => ixSegs[i].kind;
  {
    // hills along the freeway between the ramps (the ramp joins stay level)
    const ht = tier + HILL_TIER0;
    const start = extras ? HILL_START[tier] : HILL_OLD.start, climb = extras ? HILL_GRADE_START[tier] : HILL_OLD.grade;
    const a = start
      ? Math.min(HILL_TOP, start + HILL_A * (level - 1) * (1 + HILL_TIER * ht))
      : Math.min(HILL_MAX, (HILL_A0 + HILL_A * (level - 1)) * (1 + HILL_TIER * ht));
    const waves = [0, 1, 2].map((k) => ({ len: rng.range(...HILL_WAVE) / (1 + 0.12 * HILL_TIER0) * (1 + HILL_LONG * tier) / (1 + k * 0.6), ph: rng.range(0, 6.283), w: 1 / (1 + k) }));
    const wsum = waves.reduce((t, w) => t + w.w, 0);
    const s0 = segs[2].s1 + 60, s1 = segs[segs.length - 3].s0 - 60;
    const hill = new Float32Array(n);
    // gentler under an interchange (IX_HILL), level through a sunk freeway, which has a dip of its own (below), easing back into the hills either side
    const ixFlat = new Float32Array(n).fill(1);
    for (const sg of ixSegs) for (let i = Math.max(0, sg.s0 - IX_EASE), low = sg.kind === 'trench' ? 0 : IX_HILL; i < Math.min(n, sg.s1 + IX_EASE); i++) {
      ixFlat[i] = Math.min(ixFlat[i], low + (1 - low) * smooth(Math.max(sg.s0 - i, i - sg.s1, 0) / IX_EASE));
    }
    const build = (f) => { // f: how much shorter the waves run
      for (let i = s0; i <= s1; i++) {
        let u = 0;
        for (const w of waves) u += w.w * Math.sin((i - s0) / w.len * f * 6.283 + w.ph);
        u /= wsum;
        const ease = smooth(Math.min(i - s0, s1 - i) / HILL_EASE);
        hill[i] = (u < 0 ? -HILL_DEEP * Math.tanh(-a * u * HILL_DIP / HILL_DEEP) : a * u) * ease * ixFlat[i];
      }
      let g = 0;
      for (let i = s0; i < s1; i++) g = Math.max(g, Math.abs(hill[i + 1] - hill[i]));
      return g;
    };
    const cap = Math.min(HILL_GRADE_MAX, Math.max(HILL_GRADE + HILL_GRADE_T * ht, climb || 0) + HILL_GRADE_K * (level - 1));
    let grade = build(1);
    // B and C: shorten the waves until the climbs are as steep as the cap (a few passes, as the ease and dips bend it)
    for (let f = 1, it = 0; climb && grade < cap * 0.98 && it < 4; it++) { f *= cap / grade; grade = build(f); }
    const k = grade > cap ? cap / grade : 1;
    for (let i = s0; i <= s1; i++) py[i] += hill[i] * k;
    // a sunk freeway drops from the freeway's height down into its cut and climbs back out
    for (const sg of ixSegs) if (sg.kind === 'trench') {
      const c = sg.s1 - sg.reach - IX_PAD;
      for (let i = c - sg.reach; i <= c + sg.reach; i++) py[i] -= CUT_DIP * (1 - smooth((Math.abs(i - c) - sg.reach + CUT_SLOPE) / CUT_SLOPE));
    }
  }

  // the delivery point is where the off-ramp leaves the freeway; endS is the bottom of the closing ride
  const rampDownS = segs[segs.length - 3].s0;
  const exitS = rampDownS;
  const endS = segs[segs.length - 1].s0 + 45;
  // closing shot: high and wide like REF 050's ISO camera, looking down on the loop
  const loop = segs[segs.length - 2];
  let cx = 0, cz = 0;
  for (let i = loop.s0; i < loop.s1; i++) { cx += px[i]; cz += pz[i]; }
  cx /= loop.len; cz /= loop.len;
  const exitView = { x: cx, y: (DECK_Y + EXIT_Y) / 2, z: cz, heading: hd[rampDownS] };
  // the on-ramp's mirror of it: where it joins the freeway, and the opening shot over its loop
  const rampUpS = segs[2].s1;
  let ux = 0, uz = 0;
  for (let i = segs[1].s0; i < segs[1].s1; i++) { ux += px[i]; uz += pz[i]; }
  const entryView = { x: ux / segs[1].len, y: (DECK_Y + EXIT_Y) / 2, z: uz / segs[1].len, heading: hd[rampUpS] + Math.PI, start: true };

  // ---- 3) hazards ----
  const hazards = [];
  const nearSection = (ss, pad) => sections.some((sc) => (sc.type === SEC.TUNNEL || sc.type === SEC.NARROW) && ss > sc.s0 - pad && ss < sc.s0 + pad);
  const stableLanes = (ss) => {
    const a = lanes[Math.max(0, ss - 14)], b = lanes[Math.min(n - 1, ss + 14)];
    return Math.abs(a - b) < 0.01 && Math.abs(a - Math.round(a)) < 0.01 ? Math.round(a) : 0;
  };
  const laneX = (ln, i) => -ln * LANE_W / 2 + (i + 0.5) * LANE_W;
  // how hard the road bends around ss (radians over 50 m)
  const bendAt = (ss) => Math.abs(hd[Math.min(n - 1, ss + 25)] - hd[Math.max(0, ss - 25)]);
  // the less room to ride, the fewer hazards: spacing grows on narrow and winding stretches
  const ROOM = { 1: 1.9, 2: 1.45, 3: 1.0, 4: 0.75, 5: 0.62, 6: 0.55 };

  const gaps = [], edges = [];
  const HOLES = extras ? 2 : T.holes ?? 1, // (more holes, edges and ramps than wanted, then cut to SPAWN at the end)
    CROWD = T.crowd ?? 1;
  let hs = rampUpS + 200; // once the on-ramp's approach has widened to the freeway
  while (hs < rampDownS - 70) {
    hs = Math.round(hs); // typed-array lookups need integer indices
    const L = stableLanes(hs);
    const sec = type[hs];
    if (!L || nearSection(hs, 28)) { hs += 8; continue; }
    const half = L * LANE_W / 2;
    if (sec === SEC.NARROW) {
      // the chute's deck has caved in along one side: squeeze past or drop through
      const side = rng.chance(0.5) ? -1 : 1;
      gaps.push(makeGap(rng, hs, rng.range(6, 8), side * 1.05, 0.85));
      hs += Math.round(D.spacing * 1.7 * rng.range(0.9, 1.4));
      continue;
    }
    const winding = sec === SEC.TUNNEL || bendAt(hs) > 0.18;
    const open = L >= 4 && !winding;
    // no holes inside tunnels: round a blind bend into one and there is no way to react.
    // Narrow or winding roads get single cars; wide open freeway gets strewn abandoned traffic.
    let kind = rng.weighted({
      gap: (L >= 2 && sec !== SEC.TUNNEL ? 15 : 0) * HOLES, edge: (sec === SEC.ROAD ? 12 : 0) * HOLES, car: 26,
      truck: L >= 3 && !winding ? 9 : 0, row: (L >= 3 && !winding ? ROW_W : 0) * CROWD, ramp: 14 * (extras ? 1.4 : RAMP_SHARE),
      pair: (L >= 3 && !winding ? 12 : 0) * CROWD, scatter: (open ? 36 : L >= 2 && !winding ? 16 : 0) * CROWD,
    });
    if (sec === SEC.TUNNEL && (kind === 'row' || kind === 'ramp')) kind = 'car';
    // half the wrecks in tunnels: in the dark there is less room to see them coming
    if (sec === SEC.TUNNEL && rng.chance(TUNNEL_CAR_SKIP)) { hs += Math.round(D.spacing * ROOM[L] * 1.4 * rng.range(0.75, 1.35)); continue; }
    const lane = rng.int(0, L - 1);
    const lx = laneX(L, lane);
    if (kind === 'gap') {
      // a collapsed slab you can see the ground through, leaving at least a lane to ride past
      const hw = Math.min(rng.range(0.65, 1.15) * LANE_W, half - LANE_W * 0.7);
      if (hw < MIN_HOLE_HW) { hs += MIN_STEP; continue; }
      const side = rng.chance(0.5) ? -1 : 1;
      const xc = THREE.MathUtils.clamp(side * rng.range(0, half), -half + hw, half - hw);
      const len = rng.range(10, 17);
      gaps.push(makeGap(rng, hs, len, xc, hw));
      // sometimes a wreck has been shoved up as a ramp just before it: jump the hole
      if (rng.chance(0.3 * RAMP_SHARE)) hazards.push({ type: 'ramp', model: rng.chance(0.5) ? 'car_sedan' : 'car_suv', s: hs - 9, x: xc, hl: 2.3 * WRECK_SCALE, hw: 1.05 * WRECK_SCALE, rot: 0 });
      hs += len;
    } else if (kind === 'edge') {
      // the outer edge and its barrier have broken away
      const len = rng.range(16, 32);
      const depth = Math.min(rng.range(1.4, 3.4), SHOULDER + LANE_W * (L - 0.8));
      edges.push({ s0: hs, s1: hs + len, side: rng.chance(0.5) ? -1 : 1, depth, seed: rng.int(1, 1e6) });
      hs += len;
    } else if (kind === 'car' || kind === 'pair') {
      const lanesUsed = kind === 'pair' ? pickDistinct(rng, L, 2) : [lane];
      const ahead = rng.range(...PAIR_STAGGER) * (rng.chance(0.5) ? 1 : -1);
      for (const [k, li] of lanesUsed.entries()) {
        const yaw = rng.range(-0.45, 0.45);
        hazards.push({ type: 'car', model: rng.chance(0.5) ? 'car_sedan' : 'car_suv', s: hs + (k ? ahead : 0) + rng.range(-1.5, 1.5), x: laneX(L, li) + rng.range(-0.4, 0.4), hl: 2.3 * WRECK_SCALE, hw: (0.95 + Math.abs(Math.sin(yaw)) * 1.3) * WRECK_SCALE, rot: yaw });
      }
    } else if (kind === 'truck') {
      const yaw = rng.range(-0.2, 0.2);
      hazards.push({ type: 'car', model: 'truck', s: hs, x: lx, hl: 2.75 * WRECK_SCALE, hw: (1.25 + Math.abs(Math.sin(yaw)) * 1.5) * WRECK_SCALE, rot: yaw }); // the truck class is the step van
    } else if (kind === 'row') {
      // a stalled jam: a few cars nose to tail in one or two lanes, ragged, with gaps, never a tidy line
      const len = rng.range(20, 34 + level * 3);
      for (const li of pickDistinct(rng, L, rng.chance(0.4) && L >= 4 ? 2 : 1)) {
        for (let z = rng.range(0, 6); z < len; z += rng.range(7, 15) * WRECK_SCALE) {
          if (rng.chance(0.25)) continue; // someone pulled out of the queue
          const yaw = rng.range(-0.3, 0.3);
          hazards.push({ type: 'car', model: rng.chance(0.6) ? 'car_sedan' : 'car_suv', s: hs + z, x: laneX(L, li) + rng.range(-0.6, 0.6), hl: 2.3 * WRECK_SCALE, hw: (1.0 + Math.abs(Math.sin(yaw)) * 1.3) * WRECK_SCALE, rot: yaw, row: true });
        }
      }
      hs += len;
    } else if (kind === 'ramp') {
      hazards.push({ type: 'ramp', model: rng.chance(0.5) ? 'car_sedan' : 'car_suv', s: hs, x: lx, hl: 2.3 * WRECK_SCALE, hw: 1.05 * WRECK_SCALE, rot: 0 });
    } else if (kind === 'scatter') {
      // abandoned traffic left at odd angles across a wide freeway, always leaving a lane through
      const len = rng.range(18, 36);
      for (const li of pickDistinct(rng, L, rng.int(2, L - 1))) {
        const truck = rng.chance(0.12);
        const yaw = truck ? rng.range(-0.25, 0.25) : rng.range(-0.8, 0.8);
        hazards.push(truck
          ? { type: 'car', model: 'truck', s: hs + rng.range(0, len), x: laneX(L, li), hl: 2.75 * WRECK_SCALE, hw: (1.25 + Math.abs(Math.sin(yaw)) * 1.5) * WRECK_SCALE, rot: yaw }
          : { type: 'car', model: rng.chance(0.5) ? 'car_sedan' : 'car_suv', s: hs + rng.range(0, len), x: laneX(L, li) + rng.range(-0.5, 0.5), hl: 2.3 * WRECK_SCALE, hw: (0.95 + Math.abs(Math.sin(yaw)) * 1.3) * WRECK_SCALE, rot: yaw });
      }
      hs += len;
    }
    // now and then a car left on the hard shoulder, out of the way, nose in or skewed at the barrier
    if (!winding && sec === SEC.ROAD && rng.chance(SHOULDER_CAR)) {
      const side = rng.chance(0.5) ? -1 : 1, yaw = rng.chance(0.7) ? rng.range(-0.25, 0.25) : side * rng.range(0.4, 0.9);
      const hw = (0.95 + Math.abs(Math.sin(yaw)) * 1.3) * WRECK_SCALE;
      hazards.push({ type: 'car', model: rng.chance(0.65) ? 'car_sedan' : 'car_suv', s: hs + rng.range(4, 14), x: side * (half + SHOULDER - hw - 0.15), hl: 2.3 * WRECK_SCALE, hw, rot: yaw });
    }
    hs += Math.max(MIN_STEP, Math.round(D.spacing * ROOM[L] * (winding ? 1.4 : OPEN_GAP) * rng.range(0.6, 1.4)));
  }
  hazards.sort((a, b) => a.s - b.s);
  // never a wall: wrecks thrown down by neighbouring spots (a jam, a pair, a shoulder car, the next
  // spot's scatter) can line up across every lane. Keep a clear line past each one, moving it on
  // down the road (staggering it) when it would close the last gap, or leaving it out
  {
    const kept = [];
    const widest = (s, h) => {
      const si = Math.max(0, Math.min(n - 1, Math.round(s)));
      const half = lanes[si] * LANE_W / 2 + SHOULDER;
      const iv = [[h.x - h.hw, h.x + h.hw]];
      for (let j = kept.length - 1; j >= 0 && kept[j].s > s - 40; j--) {
        const o = kept[j];
        if (Math.abs(o.s - s) < o.hl + PASS_M) iv.push([o.x - o.hw, o.x + o.hw]);
      }
      for (const g of gaps) { const sp = gapSpan(g, s); if (sp) iv.push(sp); }
      iv.sort((a, b) => a[0] - b[0]);
      let x = -half, best = 0;
      for (const [a, b] of iv) { best = Math.max(best, a - x); x = Math.max(x, b); }
      return Math.max(best, half - x);
    };
    const clear = (h) => {
      for (let s = h.s - h.hl - PASS_M; s <= h.s + h.hl + PASS_M; s += 2) if (widest(s, h) < CLEAR_W) return false;
      return true;
    };
    const queue = hazards.splice(0);
    while (queue.length) {
      const h = queue.shift();
      if (h.type !== 'car' || h.alt) { hazards.push(h); continue; }
      let ok = clear(h);
      for (let t = 0; !ok && t < SLIDE_TRIES; t++) {
        const s2 = Math.round(h.s + rng.range(...SLIDE));
        if (s2 > rampDownS - 70 || stableLanes(s2) !== stableLanes(Math.round(h.s)) || nearSection(s2, 20)) break;
        h.s = s2;
        ok = clear(h);
      }
      if (!ok) continue;
      // keep \`kept\` in road order: a moved wreck can land past ones not yet checked
      let i = kept.length;
      while (i > 0 && kept[i - 1].s > h.s) i--;
      kept.splice(i, 0, h);
      hazards.push(h);
    }
    hazards.sort((a, b) => a.s - b.s);
  }
  // wrecks thrown down from different kinds can land on each other: keep the first of any two that overlap
  for (let i = hazards.length - 1; i > 0; i--) {
    const h = hazards[i];
    if (h.type !== 'car') continue;
    for (let j = i - 1; j >= 0 && hazards[j].s > h.s - 12; j--) {
      const o = hazards[j];
      if (Math.abs(o.x - h.x) < o.hw + h.hw - 0.3 && Math.abs(o.s - h.s) < o.hl + h.hl - 0.3) { hazards.splice(i, 1); break; }
    }
  }
  // a ramp's slab runs up to ~9 m back from its wreck: drop any ramp whose run-up or wreck
  // would sit inside another wreck
  for (let i = hazards.length - 1; i >= 0; i--) {
    const r = hazards[i];
    if (r.type !== 'ramp') continue;
    const hit = hazards.some((h) => h !== r && Math.abs(h.x - r.x) < h.hw + r.hw + 0.5 && h.s + h.hl > r.s - 9.5 && h.s - h.hl < r.s + r.hl + 1.5);
    if (hit) hazards.splice(i, 1);
  }
  gaps.sort((a, b) => a.s0 - b.s0);
  edges.sort((a, b) => a.s0 - b.s0);

  // ---- 4) districts: the city around the freeway changes every few hundred metres ----
  // canyon: towers crowd the deck (REF 010_anim.blend); stack: highways crossing above and below;
  // flooded: drowned streets and sunken cars; jungle: palms and overgrowth swallowing low ruins.
  const districts = [];
  const weights = { canyon: 4, stack: 2.2 + level * 0.3, flooded: 3, jungle: 2.4 };
  let prevKind = null;
  for (let ds = 0; ds < n;) {
    let kind = rng.weighted(weights);
    if (kind === prevKind) kind = rng.weighted(weights);
    const len = Math.round(rng.range(200, 340));
    const wetOdds = { flooded: 1, canyon: 0.5, stack: 0.45, jungle: 0.25 }[kind];
    districts.push({ kind, s0: ds, s1: Math.min(n, ds + len), wet: rng.chance(wetOdds) });
    prevKind = kind;
    ds += len;
  }

  // ---- 4b) interchanges (interchange.js) sit on the long straights laid out for them, out of the flood ----
  const interchanges = ixSegs.map((sg) => planVariant(xrng, sg.s1 - sg.reach - IX_PAD));
  interchanges.forEach((ic, i) => {
    ic.kind = ixKind(i); ic.reach = ixSegs[i].reach; ic.size = ixSegs[i].size;
    if (ic.kind === 'trench') ic.water = CUT_WATER; // its cut is flooded
  });
  const nearIx = (a, b, pad = 40) => interchanges.some((ic) => b > ic.s - ic.reach - pad && a < ic.s + ic.reach + pad);
  const spare = []; // the wrecks left out there, in case the route comes up short (8b)
  // thin out the wrecks through each interchange (IX_KEEP), with its own rng so the rest of the route is as before
  {
    const irng = mulberry32((seed * 1597334677 + 41) >>> 0);
    const onIx = (s0, s1 = s0) => interchanges.some((ic) => s1 > ic.s - ic.reach && s0 < ic.s + ic.reach);
    const keep = (a, b) => !onIx(a, b) || irng() < IX_KEEP;
    // a sunk freeway has a floor under it: no holes or broken edges there
    const inCut = (a, b) => interchanges.some((ic) => ic.kind === 'trench' && b > ic.s - ic.reach && a < ic.s + ic.reach);
    for (let i = hazards.length - 1; i >= 0; i--) if (hazards[i].type === 'car' && !keep(hazards[i].s - hazards[i].hl, hazards[i].s + hazards[i].hl)) spare.push(...hazards.splice(i, 1));
    for (let i = gaps.length - 1; i >= 0; i--) if (inCut(gaps[i].s0, gaps[i].s1)) gaps.splice(i, 1);
    for (let i = edges.length - 1; i >= 0; i--) if (inCut(edges[i].s0, edges[i].s1)) edges.splice(i, 1);
  }

  // ---- 5) crossing highways, perpendicular, over and under the route ----
  const crossings = [];
  if (!extras) for (const d of districts) {
    // how many cross each district (about twice what it was), over and under in turn
    let want = { stack: rng.int(4, 5), canyon: rng.int(2, 3), flooded: rng.int(1, 2), jungle: rng.int(1, 2) }[d.kind];
    want = Math.min(want, Math.floor((d.s1 - d.s0) / CROSS_EVERY));
    let flip = rng.chance(0.5);
    for (let tries = 0; tries < 60 && want > 0; tries++) {
      // halfway between the route's pillar bents (every 36 m) so the decks never meet a pillar
      const cs = Math.round((rng.range(d.s0 + 25, d.s1 - 25) - 18) / 36) * 36 + 18;
      if (cs < rampUpS + 250 || cs > rampDownS - 140 || cs + 30 >= n) continue;
      if (sections.some((sc) => cs > sc.s0 - 45 && cs < sc.s1 + 45)) continue;
      if (Math.abs(hd[cs + 30] - hd[cs - 30]) > 0.1) continue;
      if (crossings.some((x) => Math.abs(x.s - cs) < 60)) continue;
      if (nearIx(cs - 60, cs + 60)) continue;
      const over = (flip = !flip);
      const short = () => (rng.chance(0.22) ? rng.range(30, 70) : 170);
      crossings.push({
        s: cs, over, dy: over ? rng.range(8.5, 11) : -rng.range(8, 9),
        ang: hd[cs] + Math.PI / 2 + rng.range(-0.22, 0.22), lanes: rng.int(2, 4),
        lenL: short(), lenR: short(), seed: rng.int(1, 1e9), wet: d.wet, kind: d.kind,
      });
      want--;
    }
  }
  // trainyards, each on the straight laid for it
  const yards = [];
  const yrng = mulberry32((seed * 1103515245 + 12345 + tier) >>> 0);
  for (const sg of segs) for (const { over, at, span, dual } of sg.yards || []) {
    const kind = over ? 'over' : 'under', gap = YARD_GAP[kind], phase = over ? 18 : dual ? 30 : 6, step = dual ? 36 : gap;
    // on the ground they lie at 6, 18 and 30 m past a bent of the route's (every 36 m), clear of its columns; overhead, halfway between two
    const s0 = Math.ceil((sg.s0 + sg.lead - phase) / step) * step + phase, s1 = s0 + span;
    const ang = hd[Math.round((sg.s0 + sg.s1) / 2)] + Math.PI / 2 + (over && !dual ? yrng.range(-0.1, 0.1) : 0);
    const ys = at.map((l) => py[s0 + l.slot * gap]), top = Math.max(...ys), low = Math.max(GROUND_Y + 0.35, Math.min(...ys) - YARD_DROP);
    at.forEach((l, i) => {
      const cs = s0 + l.slot * gap;
      crossings.push({
        // overhead every line is level with the rest, over the highest bit of road beneath them; below they lie level on an embankment
        s: cs, over, dy: over ? top + RAIL_DY - py[cs] : low - py[cs],
        ang, lanes: 2, lenL: 170, lenR: 170, seed: yrng.int(1, 1e9), wet: false, kind: districts.find((d) => cs < d.s1).kind, style: 'rail', yard: { i, n: at.length, dual, first: l.first, last: l.last },
      });
    });
    yards.push({ s0, s1, kind });
  }
  // flooded stretches, clear of the interchanges and of the yards on the ground (own rng)
  if (extras) {
    const frng = mulberry32((seed * 69069 + 12345 + tier) >>> 0), floods = [], first = frng.int(1, 2);
    for (const d of districts) d.wet = false;
    for (let tries = 0; floods.length < want('flood') && tries < 3000; tries++) {
      // one of them long on about half the routes, if there's room, and the rest of all sizes
      const size = tries > 800 ? 0 : !floods.length ? first : tries < 300 ? frng.int(0, 1) : 0;
      const len = Math.round(frng.range(...FLOOD_LEN[size])), a = Math.round(frng.range(rampUpS + 260, rampDownS - 260 - len)), b = a + len;
      if (nearIx(a, b, 15) || yards.some((y) => y.kind === 'under' && b > y.s0 - 90 && a < y.s1 + 90)) continue;
      if (floods.some((f) => b > f.s0 - (tries < 400 ? 600 : 120) && a < f.s1 + (tries < 400 ? 600 : 120))) continue;
      floods.push({ kind: 'flooded', s0: a, s1: b, wet: true });
    }
    for (const f of floods) {
      const dry = districts.splice(0);
      for (const d of dry) {
        if (d.s1 <= f.s0 || d.s0 >= f.s1) { districts.push(d); continue; }
        if (d.s0 < f.s0) districts.push({ ...d, s1: f.s0 });
        if (d.s1 > f.s1) districts.push({ ...d, s0: f.s1 });
      }
      districts.push(f);
      districts.sort((p, q) => p.s0 - q.s0);
    }
  }

  // the freeway carries straight on past the off-ramp, beside the courier's lane; the exit loop
  // drops and runs back under it (REF 050). Built like an overpass, offset to the left.
  crossings.push({
    s: rampDownS, over: true, dy: 0, off: -13, ang: hd[rampDownS], lanes: 3, lenL: 96, lenR: 260,
    seed: (seed * 7 + 13) >>> 0, wet: false, kind: 'canyon', keep: true,
  });
  // and the freeway the on-ramp joins, coming up from behind on the left; the ramp's low road
  // runs in under it
  crossings.push({
    s: rampUpS, over: true, dy: 0, off: -13, ang: hd[rampUpS], lanes: 3, lenL: 260, lenR: 96,
    seed: (seed * 7 + 29) >>> 0, wet: false, kind: 'canyon', entry: true,
  });
  crossings.sort((a, b) => a.s - b.s);

  // ---- 6) side decks: other freeways beside the route, higher or lower, that you jump onto from a
  // kicker ramp. On the inside of a bend they are a real shortcut; on a straight they may swing out
  // and back. Each finds its way back to the route one of three ways: it merges in, it ends in a
  // broken edge you drop off, or a collapsed building blocks it and its rubble throws you back. ----
  const parallels = [];
  // a deck on the inside of a bend tighter than this would fold over itself (it runs ~20 m out)
  const DECK_MIN_R = 34;
  const tooTight = (a, b, side) => {
    for (let s = Math.max(1, Math.floor(a)); s < Math.min(n - 1, b); s++) {
      const c = hd[s] - hd[s - 1];
      if (Math.sign(c) === -side && Math.abs(c) > 1 / DECK_MIN_R) return true;
    }
    return false;
  };
  const wantAlts = Math.min(5 + level * 2, 16);
  const cands = [];
  if (extras) {
    // one by each straight laid for it: now and then round the inside of the bend after it, where there's room, or else along the straight
    for (const sg of segs) if (sg.open) {
      const t = turns.find((q) => q.s0 >= sg.s1);
      if (t && !sg.yards[0] && rng.chance(0.6)) cands.push({ turn: t, sg });
      cands.push({ kick: sg.s0 + 66, sg });
    }
  } else {
    for (const t of turns) cands.push({ turn: t, w: rng() });
    for (let i = 0; i < 160; i++) cands.push({ kick: Math.round(rng.range(rampUpS + 300, rampDownS - 400)), w: rng() * 1.3 });
    cands.sort((a, b) => a.w - b.w);
  }
  for (const c of cands) {
    if (!extras && parallels.length >= wantAlts) break;
    if (extras && parallels.some((q) => q.sg === c.sg)) continue;
    const t = c.turn;
    const kick = t ? Math.round(t.s0 - rng.range(15, 35)) : c.kick;
    const yard = c.sg?.yards[0]; // a yard across the deck's straight says which way it runs: under an overhead one, over one below
    const side = t ? -t.dir : yard && !yard.over || rng.chance(0.7) ? 1 : -1; // a bend's side deck runs on its inside
    // higher only on the right: on the camera side a raised deck would hide the road
    const high = yard ? !yard.over : side > 0 && rng.chance(0.6);
    let dy = high ? rng.range(3.2, 7) : -rng.range(3.4, 7);
    const exit = rng.weighted({ merge: 4, drop: high ? 4 : 0, block: 3 });
    const exitLen = ALT_EXIT[exit];
    const s0 = kick - ALT_PEEL - ALT_KICK_LEAD;
    // find the way back before a tunnel comes
    const nextSec = Math.min(...sections.filter((sc) => sc.s1 > kick).map((sc) => sc.s0), rampDownS - 190);
    const until = t ? t.s1 + rng.range(10, 40) + exitLen : kick + rng.range(200, 380);
    const s1 = Math.round(Math.min(yard ? Infinity : until, yard ? Infinity : kick + 420, nextSec - 40, extras && !t ? c.sg.s1 - 5 : Infinity));
    if (s0 < rampUpS + (extras ? 205 : 230) || s1 - kick < exitLen + 55) continue;
    if (!stableLanes(kick) || !stableLanes(kick + 25)) continue;
    if (sections.some((sc) => sc.s1 > s0 - 40 && sc.s0 < s1 + 40)) continue;
    if (tooTight(s0, s1 + 30, side)) continue;
    // one deck per side at a time; the other side may have its own
    if (parallels.some((q) => q.side === side && s1 > q.s0 - 30 && s0 < q.s1 + 30)) continue;
    // crossings may pass over or under a side deck at a modest height, never where it swings down
    // to the ground or where a building has fallen across it
    if (crossings.some((c) => (c.s > s0 - 25 && c.s < s0 + ALT_PEEL + 20) || (c.s > s1 - 40 && c.s < s1 + 30))) continue;
    if (nearIx(s0, s1, 20) || segs.some((sg) => sg !== c.sg && ((sg.yards || []).length || sg.tower) && s1 > sg.s0 && s0 < sg.s1)) continue;
    if (crossings.some((c) => c.s > s0 && c.s < s1)) dy = Math.sign(dy) * Math.min(Math.abs(dy), 4.2);
    const par = { s0, s1, side, dy, gap: rng.range(2.5, 5), lanes: 2, peel: ALT_PEEL, merge: exitLen, exit, alt: true, kick, seed: rng.int(1, 1e9) };
    // it may bend away from the route and back (swing), but only a little: the low side stays open
    // all along, and an edge that close is what you drop off
    const swA = kick + 40, swB = s1 - exitLen - 10;
    if (swB - swA > 90 && rng.chance(0.3)) Object.assign(par, { swing: rng.range(1.2, 2.4), swA, swB });
    if (extras) par.sg = c.sg;
    parallels.push(par);
  }

  // the rest of them run low beside the route through an interchange, wherever one fits in under its ramps
  if (extras) {
    const drng = mulberry32((seed * 1664525 + 1013904223 + tier) >>> 0), frame = { n, px, py, pz, hd, lanes, type, interchanges, crossings };
    const spots = shuffle(drng, interchanges.filter((ic) => ic.kind !== 'trench'));
    for (let tries = 0; parallels.length < want('deck') && spots.length && tries < 1500; tries++) {
      const ic = spots[tries % spots.length], len = drng.int(...DECK_IN_IX);
      if (tries < 900 && parallels.some((q) => Math.abs((q.s0 + q.s1) / 2 - ic.s) < 600)) continue; // spread along the route
      const s0 = Math.round(ic.s + drng.range(-ic.reach - 40, ic.reach + 40 - len)), s1 = s0 + len, side = drng.chance(0.6) ? 1 : -1, kick = s0 + ALT_PEEL + ALT_KICK_LEAD;
      if (s0 < rampUpS + 205 || s1 > rampDownS - 190 || !stableLanes(kick) || !stableLanes(kick + 25)) continue;
      if (sections.some((sc) => sc.s1 > s0 - 40 && sc.s0 < s1 + 40) || tooTight(s0, s1 + 30, side)) continue;
      if (parallels.some((q) => s1 > q.s0 - 30 && s0 < q.s1 + 30) || crossings.some((c) => c.s > s0 - 30 && c.s < s1 + 30)) continue;
      if (segs.some((sg) => (sg.tower || sg.kind === 'trench') && s1 > sg.s0 && s0 < sg.s1)) continue;
      const par = { s0, s1, side, dy: -drng.range(3.4, 4.2), gap: drng.range(2.5, 4.5), lanes: 2, peel: ALT_PEEL, merge: ALT_EXIT.merge, exit: 'merge', alt: true, kick, seed: drng.int(1, 1e9) };
      if (!deckFits(frame, par, deckShape)) continue;
      parallels.push(par);
    }
  }

  // ---- 7) twin decks: a second freeway running beside the route at another height, its ends
  // peeling away as ramps (REF 050_anim.blend interchange) ----
  if (!extras) for (const d of districts) {
    for (let k = 0, n2 = rng.int(2, 3); k < n2; k++) for (let tries = 0; tries < 16; tries++) {
      const len = Math.round(rng.range(220, 340));
      const p0 = Math.round(rng.range(d.s0 - 60, d.s1 - 100));
      const p1 = Math.min(p0 + len, rampDownS - 190); // clear of the freeway that runs on past the exit
      if (p0 < rampUpS + 190 || p1 - p0 < 200) continue;
      if (sections.some((sc) => p1 > sc.s0 - 40 && p0 < sc.s1 + 40)) continue;
      const side = rng.chance(0.72) ? 1 : -1;
      if (parallels.some((q) => q.side === side && p1 > q.s0 - 30 && p0 < q.s1 + 30)) continue;
      if (tooTight(p0, p1 + 30, side)) continue;
      // the peeling ramp ends must not run into a crossing deck
      if (crossings.some((c) => (c.s > p0 - 20 && c.s < p0 + 80) || (c.s > p1 - 80 && c.s < p1 + 20))) continue;
      if (nearIx(p0, p1)) continue;
      // on the right it can ride higher or lower; on the camera side only lower, so it never hides the road
      const dy = side > 0 ? rng.pick([-4, -3, 3.5, 4]) : rng.range(-4.8, -4);
      // rideable like the side decks: it swings in from the ground and finds its way back to the route
      const exit = rng.weighted({ merge: 4, drop: dy > 0 ? 4 : 0, block: 3 });
      parallels.push({ s0: p0, s1: p1, side, dy, gap: rng.range(1.2, 4.5), lanes: rng.int(2, 3), peel: 64, merge: ALT_EXIT[exit], exit, alt: true, seed: rng.int(1, 1e9) });
      break;
    }
  }
  parallels.sort((a, b) => a.s0 - b.s0);
  for (const p of parallels) delete p.sg;

  // ---- 7b) the lone crossings, dealt out over what road is left: roads over and under, footbridges, freight bridges (own rng) ----
  if (extras) {
    const crng = mulberry32((seed * 69069 + 54321) >>> 0);
    const list = ['over', 'under', 'foot', 'rail'].flatMap((k) => Array(want(k)).fill(k));
    shuffle(crng, list);
    const towers = segs.filter((sg) => sg.tower);
    // most cross in among an interchange's own decks, where they clear them all, so they take up no road of their own
    const frame = { n, px, py, pz, hd, lanes, type, interchanges, crossings };
    for (const [li, kind] of list.entries()) for (let tries = 0, overlap = li % 4 > 0; tries < 2000; tries++) {
      const room = tries < 300 ? 110 : tries < 700 ? 60 : 36;
      // halfway between the route's pillar bents (every 36 m) so the decks never meet a pillar
      const cs = Math.round((crng.range(rampUpS + 250, rampDownS - 140) - 18) / 36) * 36 + 18;
      if (cs < rampUpS + 250 || cs > rampDownS - 140) continue;
      if (sections.some((sc) => sc.type !== SEC.ROAD && cs > sc.s0 - 45 && cs < sc.s1 + 45)) continue;
      if (Math.abs(hd[cs + 30] - hd[cs - 30]) > (tries < 700 ? 0.1 : 0.2)) continue;
      if (crossings.some((x) => Math.abs(x.s - cs) < room) || nearIx(cs, cs, 8) !== (overlap && tries < 1000)) continue;
      if (towers.some((sg) => Math.abs(cs - (sg.s0 + sg.s1) / 2) < 75)) continue;
      // never where a side deck swings down to the ground, or a building has fallen across it
      if (parallels.some((p) => (cs > p.s0 - 25 && cs < p.s0 + p.peel + 20) || (cs > p.s1 - 40 && cs < p.s1 + 30))) continue;
      const over = kind !== 'under', d = districts.find((q) => cs < q.s1), reach = lanes[cs] * LANE_W / 2 + SHOULDER + BARRIER_W + FOOT_REACH;
      const short = () => (crng.chance(0.22) ? crng.range(30, 70) : 170);
      const c = {
        s: cs, over, dy: over ? crng.range(8.5, 11) : -crng.range(8, 9), ang: hd[cs] + Math.PI / 2 + crng.range(-0.22, 0.22),
        lanes: crng.int(2, 4) + crossAdd(crng), lenL: short(), lenR: short(), seed: crng.int(1, 1e9), wet: d.wet, kind: d.kind,
      };
      if (kind === 'foot') Object.assign(c, { style: 'foot', dy: FOOT_DY, lanes: 1, lenL: reach, lenR: reach });
      if (kind === 'rail') Object.assign(c, { style: 'rail', dy: RAIL_DY, lanes: 2, lenL: 170, lenR: 170 });
      if (overlap && !crossingFits(frame, c)) continue;
      crossings.push(c);
      // a side deck it passes over or under runs close enough to the route's height to clear it
      for (const p of parallels) if (cs > p.s0 && cs < p.s1) p.dy = Math.sign(p.dy) * Math.min(Math.abs(p.dy), 4.2);
      break;
    }
    crossings.sort((a, b) => a.s - b.s);
  }

  // ---- 8) ways on and off every side deck along its length. Up to a higher deck: a kicker ramp
  // (a wreck with a slab on it). Down to a lower one: the barrier is gone, drop off anywhere.
  // So the freeway gets ramps to higher decks and an open edge beside lower ones, and each deck an
  // open edge down to the freeway if it runs higher, or ramps back up if it runs lower. ----
  const krng = mulberry32((seed * 2654435761 + 97) >>> 0);
  const keepOff = []; // where a kicker's run-up or a landing has to stay clear of wrecks (8d)
  for (const par of parallels) {
    const { side, s1 } = par;
    const links = (par.links = []);
    const high = par.dy > 0;
    const start = par.kick ?? par.s0 + par.peel + rng.range(10, 30);
    // Down is open the whole way: the barrier on the low side has fallen away along the full run
    // beside the deck (split where it swings away), so you can drop off whenever you like
    const gapEnd = s1 - par.merge * (par.exit === 'merge' ? 0.55 : 0.6);
    // (closed only where it has swung more than a few metres away)
    const close = (s) => !par.swing || par.swing * Math.sin(Math.PI * Math.min(1, Math.max(0, (s - par.swA) / (par.swB - par.swA)))) ** 2 < 2.5;
    let from = null;
    for (let s = start; s <= gapEnd; s += 2) {
      const ok = close(s) && s < gapEnd;
      if (ok && from === null) from = s;
      if (!ok && from !== null) {
        if (s - from > 20) links.push({ s: Math.round(from), len: Math.round(s - from), dir: high ? 'off' : 'on', kind: 'gap' });
        from = null;
      }
    }
    if (from !== null && gapEnd - from > 20) links.push({ s: Math.round(from), len: Math.round(gapEnd - from), dir: high ? 'off' : 'on', kind: 'gap' });
    // up takes a ramp, every 40-65 m along the run
    const end = s1 - par.merge - 8;
    let first = true;
    for (let s = high ? start : start + rng.range(30, 50); s < end; s += rng.range(38, 65)) {
      if (!close(s) || !close(s + 40)) continue; // only where it runs close alongside
      // (fewer of them, from their own rng so the rest of the route is as before; the first always stays)
      if (!first && krng() > KICK_KEEP) continue;
      first = false;
      links.push({ s: Math.round(s), len: 0, dir: high ? 'on' : 'off', kind: 'ramp' });
    }
    const clearHz = (test) => { keepOff.push(test); for (let i = hazards.length - 1; i >= 0; i--) if (!hazards[i].alt && test(hazards[i])) hazards.splice(i, 1); };
    const clearGaps = (a, b) => { const keep = gaps.filter((g) => g.s1 < a || g.s0 > b); gaps.length = 0; gaps.push(...keep); };
    for (const l of links) {
      if (l.dir === 'on' && l.kind === 'ramp') {
        // a kicker in the freeway's lane nearest the deck, turned toward it: keep its run-up clear
        // flush against the barrier and square to the road, so there's no slipping past it on the
        // outside: you either take the ramp or ride round it on the inside
        const kx = side * (lanes[l.s] * LANE_W / 2 + SHOULDER - KICK_HW);
        clearHz((h) => h.s > l.s - 22 && h.s < l.s + 12 && Math.abs(h.x - kx) < 4.5);
        clearGaps(l.s - 30, l.s + 20);
        hazards.push({ type: 'ramp', model: 'car_sedan', s: l.s, x: kx, hl: 2.3 * WRECK_SCALE, hw: 1.3, rot: 0, alt: par });
      } else if (l.kind === 'ramp') {
        // coming back up onto the freeway: a clear lane to land in
        clearHz((h) => h.s > l.s - 5 && h.s < l.s + 50 && side * h.x > -LANE_W);
        clearGaps(l.s - 5, l.s + 50);
      }
    }
    // the way home at the end, and no broken edge on that side: the barrier is what you jump or drop through
    const backS = s1 - par.merge * (par.exit === 'merge' ? 0.35 : 0.65);
    clearHz((h) => h.s > backS && h.s < s1 + 25 && side * h.x > -LANE_W);
    clearGaps(backS - 10, s1 + 25);
    const keepE = edges.filter((e) => e.side !== side || e.s1 < par.s0 || e.s0 > s1 + 25);
    edges.length = 0;
    edges.push(...keepE);
  }
  hazards.sort((a, b) => a.s - b.s);

  // ---- 8b) just as many wrecks, rubble ramps, holes and broken edges as asked for (SPAWN), spread along the route (own rng) ----
  if (extras) {
    const hrng = mulberry32((seed * 1597334677 + 97) >>> 0);
    const thin = (list, k) => (list.length <= k ? list : Array.from({ length: k }, (_, i) => list[Math.floor((i + hrng() * 0.98) / k * list.length)]));
    const cars = hazards.filter((h) => h.type === 'car'), jumps = hazards.filter((h) => h.type === 'ramp' && !h.alt);
    if (cars.length < want('wreck')) { cars.push(...thin(spare, want('wreck') - cars.length)); cars.sort((a, b) => a.s - b.s); }
    const kept = [...hazards.filter((h) => h.alt), ...thin(cars, want('wreck')), ...thin(jumps, want('jump'))].sort((a, b) => a.s - b.s);
    hazards.length = 0; hazards.push(...kept);
    for (const [list, k] of [[gaps, 'hole'], [edges, 'edge']]) { const q = thin([...list], want(k)); list.length = 0; list.push(...q); }
  }

  // ---- 8d) the wrecks themselves, spread evenly along the route (own rng) ----
  if (extras) spreadWrecks();
  function spreadWrecks() {
    const r = mulberry32((seed * 3266489917 + 131) >>> 0), rr = (a, b) => a + r() * (b - a);
    const cars = hazards.filter((h) => h.type === 'car'), others = hazards.filter((h) => h.type !== 'car');
    const a = rampUpS + 200, b = rampDownS - 70, N = want('wreck'), room = new Float32Array(b - a + 1);
    for (let s = a; s < b; s++) {
      const wind = type[s] === SEC.TUNNEL ? WRECK_TUNNEL : bendAt(s) > 0.18 ? WRECK_WIND : 1;
      room[s - a + 1] = room[s - a] + (type[s] === SEC.NARROW || nearSection(s, 28) ? 0 : (WRECK_ROOM[stableLanes(s)] || 0) * wind);
    }
    const spot = (u) => { let lo = 0, hi = b - a; while (lo < hi) { const m = (lo + hi) >> 1; if (room[m] < u * room[b - a]) lo = m + 1; else hi = m; } return a + lo; };
    const out = [];
    const fits = (h, [clear, apart, off]) => {
      const s = h.s, L = stableLanes(s);
      if (s < a || s > b || !L || type[s] === SEC.NARROW || nearSection(s, 28) || keepOff.some((t) => t(h))) return false;
      if (out.some((o) => Math.abs(o.s - s) < apart)) return false;
      if (others.some((o) => Math.abs(o.s - s) < off + 6)) return false;
      if ([...gaps, ...edges].some((g) => s > g.s0 - off && s < g.s1 + off)) return false;
      const half = L * LANE_W / 2 + SHOULDER;
      return Math.max(h.x - h.hw + half, half - h.x - h.hw) >= clear;
    };
    const place = (h, at, reach) => {
      for (const fit of WRECK_FIT) for (let d = 0; d <= reach; d += 4) for (const e of d ? [1, -1] : [1]) {
        const s = Math.round(at + d * e), L = stableLanes(s);
        if (!L) continue;
        const half = L * LANE_W / 2, truck = h.model === 'truck', aside = L <= 2 || r() < WRECK_SHOULDER;
        const yaw = rr(-1, 1) * (truck || aside ? 0.2 : 0.6), hw = truck ? (1.25 + Math.abs(Math.sin(yaw)) * 1.5) * WRECK_SCALE : (0.95 + Math.abs(Math.sin(yaw)) * 1.3) * WRECK_SCALE;
        const x = aside ? (r() < 0.5 ? -1 : 1) * (half + SHOULDER - hw - 0.15) : laneX(L, Math.floor(r() * L)) + rr(-0.4, 0.4);
        const t = { ...h, s, x, hw, rot: yaw, row: false };
        if (fits(t, fit)) { out.push(t); return true; }
      }
      return false;
    };
    const late = [];
    for (let i = 0; i < N; i++) {
      const h = cars.length ? cars[Math.floor(i / N * cars.length)] : { type: 'car', model: 'car_sedan', hl: 2.3 * WRECK_SCALE };
      if (!place(h, spot((i + 0.5 + rr(-1, 1) * WRECK_JITTER) / N), 40)) late.push(h);
    }
    // one with no room near its own spot goes into the emptiest stretch that has some
    for (const h of late) {
      out.sort((p, q) => p.s - q.s);
      const holes = [a, ...out.map((o) => o.s), b].map((s, i, all) => [all[i + 1] - s, (s + all[i + 1]) / 2]).filter((g) => g[0] > 40).sort((p, q) => q[0] - p[0]);
      for (const [len, mid] of holes) if (place(h, mid, len / 2 - 20)) break;
    }
    hazards.length = 0;
    hazards.push(...[...others, ...out].sort((p, q) => p.s - q.s));
  }

  // ---- 8c) crossed towers, a pair on each straight laid for them (own rng) ----
  const xtowers = [];
  const trng = mulberry32((seed * 2246822519 + level * 31 + tier * 7 + 3) >>> 0);
  const tr = (lo, hi) => lo + trng() * (hi - lo);
  for (const sg of segs) if (sg.tower) {
    const xs = Math.round((sg.s0 + sg.s1) / 2);
    // the lower one first; which side each falls from is a coin toss
    const sd = trng() < 0.5 ? 1 : -1;
    const pair = [0, 1].map((k) => ({ side: k ? -sd : sd, restH: tr(...XT_REST[k]), rest: tr(...XT_REST_OUT), w: tr(...XT_W), d: tr(...XT_W) }));
    // side by side along the road, just touching, so they cross in an X without running through each other
    pair[0].z = -pair[0].w / 2 - 0.3;
    pair[1].z = pair[1].w / 2 + 0.3;
    xtowers.push({ s: xs, pair, seed: trng() * 1e9 | 0 });
  }
  xtowers.sort((p, q) => p.s - q.s);

  // scenery seed per chunk is derived from the level seed
  const avgSpeed = D.vmax * 0.66 * (1 - T.slack); // a little slack for the twistier routes
  const timeLimit = Math.ceil(exitS / avgSpeed + 14);
  // the 0-MEGA drone is twice as quick as it used to be: beating it is a bonus, not the goal
  const rivalTime = (timeLimit * 0.8) / 1.2; // the 0-MEGA drone gets there in two-thirds of the delivery window

  // ---- flood levels: low in most flooded districts, and now and then almost up to the freeway, kept
  // under the lowest road the courier can ride there (the route or a lower side deck) ----
  const wrng = mulberry32((seed * 40503 + 7919) >>> 0);
  for (const d of districts) {
    d.waterY = WATER_Y;
    if (!d.wet || d.s0 < rampUpS + 250 || d.s1 > rampDownS - 250) { wrng(); continue; }
    let low = Infinity;
    for (let s = Math.max(0, d.s0 - 20); s < Math.min(n, d.s1 + 20); s += 2) low = Math.min(low, py[s]);
    for (const par of parallels) {
      if (par.s1 < d.s0 - 20 || par.s0 > d.s1 + 20 || par.dy >= 0) continue;
      for (let s = Math.max(par.s0, d.s0 - 20); s < Math.min(par.s1, d.s1 + 20, n); s += 4) low = Math.min(low, py[s] + par.dy - 1);
    }
    // (a crossing road under the route may go under too: a drowned highway)
    const top = Math.max(WATER_Y, low - FLOOD_GAP);
    const r = wrng();
    d.waterY = r < FLOOD_HIGH ? top - (r / FLOOD_HIGH) * 1.2 : WATER_Y + (top - WATER_Y) * 0.3 * wrng();
  }

  return {
    level, seed, tier, D, n, total, px, pz, py, hd, lanes, type, turnIdx, segs, sections, turns, hazards,
    districts, crossings, interchanges, parallels, gaps, edges, xtowers, exitS, rampDownS, rampUpS, endS, exitView, entryView, timeLimit, rivalSpeed: exitS / rivalTime, turnCount: D.turns, extras,
  };
}

/**
 * Shape of a twin or shortcut deck at route position s, in track space: off = its centre's offset
 * right of the route centreline, dy = its height above the route, half = its half lane width.
 * Twin decks peel away to the ground at both ends; a shortcut peels in at its start and merges
 * back at its end (level out, close the gap, then its lane runs out into the freeway's).
 * open: its inner barrier and the freeway's are gone; joined: the decks meet and can be crossed.
 */
export function deckShape(L, par, s, out = {}) {
  const sc = Math.min(Math.max(s, 0), L.n - 1.001);
  const i = Math.floor(sc), f = sc - i;
  const half = (L.lanes[i] + (L.lanes[i + 1] - L.lanes[i]) * f) * LANE_W / 2;
  const routeY = L.py[i] + (L.py[i + 1] - L.py[i]) * f;
  const ph = par.lanes * LANE_W / 2;
  const u0 = smooth((par.s0 + par.peel - s) / par.peel);
  let ground = u0, dyK = 1, gapK = 1, phK = 1, swing = 0;
  out.broken = false;
  out.bite = 0;
  out.tip = 0;
  if (par.alt) {
    const m = Math.min(1, Math.max(0, (s - (par.s1 - par.merge)) / par.merge));
    if (par.exit === 'merge' || !par.exit) {
      dyK = 1 - smooth(m / 0.5);
      gapK = 1 - smooth((m - 0.4) / 0.4);
      phK = 1 - smooth((m - 0.8) / 0.2);
    } else {
      // stays at its height and closes in beside the route, its inner edge broken away
      gapK = 1 - 0.85 * smooth(m / 0.6);
      const from = par.exit === 'drop' ? 0.3 : 0.45;
      out.broken = m > from;
      out.bite = out.broken ? 0.9 * jag(par.seed, s) * smooth((m - from) / 0.08) : 0;
      // the deck's end has crumbled to a point
      out.tip = smooth((s - (par.s1 - 9)) / 9);
    }
    if (par.swing) swing = par.swing * Math.sin(Math.PI * Math.min(1, Math.max(0, (s - par.swA) / (par.swB - par.swA)))) ** 2;
  } else ground = Math.max(u0, smooth((s - (par.s1 - par.peel)) / par.peel));
  out.half = Math.max(0.05, ph * phK);
  out.phK = phK;
  out.off = par.side * (half + SHOULDER + out.half + SHOULDER + (2 * BARRIER_W + par.gap) * gapK + swing + 34 * ground * ground);
  const dy = par.dy * dyK;
  out.dy = dy + (GROUND_Y - routeY - dy) * smooth(ground * 1.12);
  out.open = !!par.alt && (par.exit === 'merge' || !par.exit ? gapK < 0.35 : out.broken);
  out.joined = !!par.alt && (par.exit === 'merge' || !par.exit) && gapK < 0.04;
  out.routeHalf = half;
  return out;
}

function smooth(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

function pickDistinct(rng, L, k) {
  const a = [...Array(L).keys()];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, k);
}

/** Interpolated frame at distance s. Writes into out {pos, fwd, right, heading, lanes, half, y, type}. */
export function frameAt(L, s, out = {}) {
  const sc = Math.min(Math.max(s, 0), L.n - 1.001);
  const i = Math.floor(sc), f = sc - i;
  const j = Math.min(i + 1, L.n - 1);
  const h = L.hd[i] + (L.hd[j] - L.hd[i]) * f;
  out.heading = h;
  out.pos = out.pos || new THREE.Vector3();
  out.pos.set(L.px[i] + (L.px[j] - L.px[i]) * f, L.py[i] + (L.py[j] - L.py[i]) * f, L.pz[i] + (L.pz[j] - L.pz[i]) * f);
  out.fwd = out.fwd || new THREE.Vector3();
  out.fwd.set(Math.sin(h), 0, Math.cos(h));
  out.right = out.right || new THREE.Vector3();
  out.right.set(-Math.cos(h), 0, Math.sin(h));
  out.lanes = L.lanes[i] + (L.lanes[j] - L.lanes[i]) * f;
  out.half = out.lanes * LANE_W / 2;
  out.type = L.type[i];
  out.slope = L.py[j] - L.py[i];
  return out;
}

function makeGap(rng, s0, len, xc, hw) {
  return { s0, s1: s0 + len, xc, hw, seed: rng.int(1, 1e6) };
}

// jagged broken-concrete outline: a few incommensurate sines, deterministic per hole
const jag = (seed, s) => 1 + 0.13 * Math.sin(s * 1.9 + seed) + 0.08 * Math.sin(s * 4.3 + seed * 0.37) + 0.05 * Math.sin(s * 9.1 + seed * 1.3);

/** Lateral span [x0, x1] of a deck hole at s, or null. The same outline drives the mesh and the fall check. */
export function gapSpan(g, s) {
  if (s <= g.s0 || s >= g.s1) return null;
  const u = (s - g.s0) / (g.s1 - g.s0) * 2 - 1;
  const env = Math.pow(Math.max(0, 1 - u * u), 0.45);
  const a = g.hw * env * jag(g.seed, s), b = g.hw * env * jag(g.seed + 17, s);
  return [g.xc - a, g.xc + b];
}

/** How far (m) a broken edge has bitten into the deck at s (0 outside it). */
export function edgeBite(e, s) {
  if (s <= e.s0 || s >= e.s1) return 0;
  const u = (s - e.s0) / (e.s1 - e.s0);
  return e.depth * Math.pow(Math.sin(Math.PI * u), 0.35) * jag(e.seed, s);
}

/** The flood water's height at s (a sunk freeway's cut is flooded too), or null where it's dry. */
export function waterAt(L, s) {
  const d = districtAt(L, s);
  if (!d.wet) for (const ic of L.interchanges) if (ic.kind === 'trench' && Math.abs(s - ic.s) < ic.reach - CUT_SLOPE + 10) return ic.water;
  return d.wet ? d.waterY ?? WATER_Y : null;
}

export function districtAt(L, s) {
  for (const d of L.districts) if (s >= d.s0 && s < d.s1) return d;
  return L.districts[L.districts.length - 1];
}

export function sectionAt(L, s) {
  for (const sc of L.sections) if (s >= sc.s0 && s < sc.s1) return sc;
  return null;
}
