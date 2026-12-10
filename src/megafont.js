// The 0-MEGA lettering as a stroke font, drawn after the REF UI logo (public/assets/textures/ui_logo.png,
// cut from the REF phone screen): thin, round-capped, square-cornered strokes, a slashed zero,
// wide letter spacing and a slightly unsteady hand. REF only has the logo's letters, so the rest
// of the alphabet follows the same rules. Glyphs sit on a grid 4 wide and 6 tall (y down);
// each is a list of polylines.

const W = 4, H = 6;
const TRACK = 2; // grid units between letters (the logo is spaced wide)
const SPACE = 3; // grid units for a space
const JITTER = 0.14; // grid units of hand wobble

const G = {
  A: [[[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]], [[0, 3.4], [4, 3.4]]],
  B: [[[0, 0], [0, 6], [3.4, 6], [4, 5.2], [4, 3.8], [3.2, 3], [0, 3]], [[0, 0], [3, 0], [3.7, 0.7], [3.7, 2.3], [3.2, 3]]],
  C: [[[4, 0], [0, 0], [0, 6], [4, 6]]],
  D: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 1], [3, 0], [0, 0]]],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3.2, 3]]],
  F: [[[4, 0], [0, 0], [0, 6]], [[0, 3], [3.2, 3]]],
  G: [[[4, 0], [0, 0], [0, 6], [4, 6], [4, 3.2], [2.2, 3.2]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[2, 0], [2, 6]], [[0.8, 0], [3.2, 0]], [[0.8, 6], [3.2, 6]]],
  J: [[[4, 0], [4, 6], [0, 6], [0, 4.4]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 3.4]], [[1.4, 2.6], [4, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  M: [[[0, 6], [0, 0], [4, 0], [4, 6]], [[2, 0], [2, 4]]],
  N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
  O: [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]]],
  P: [[[0, 6], [0, 0], [4, 0], [4, 3], [0, 3]]],
  Q: [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[2.6, 4.4], [4.4, 6.6]]],
  R: [[[0, 6], [0, 0], [4, 0], [4, 3], [0, 3]], [[1.8, 3], [4, 6]]],
  S: [[[4, 0], [0, 0], [0, 3], [4, 3], [4, 6], [0, 6]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  U: [[[0, 0], [0, 6], [4, 6], [4, 0]]],
  V: [[[0, 0], [2, 6], [4, 0]]],
  W: [[[0, 0], [0, 6], [4, 6], [4, 0]], [[2, 6], [2, 2]]],
  X: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]],
  Y: [[[0, 0], [0, 3], [4, 3]], [[4, 0], [4, 6]], [[4, 6], [0.6, 6]]],
  Z: [[[0, 0], [4, 0], [0, 6], [4, 6]]],
  0: [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[0, 6], [4, 0]]],
  1: [[[1, 1], [2.4, 0], [2.4, 6]], [[1, 6], [3.8, 6]]],
  2: [[[0, 0], [4, 0], [4, 3], [0, 3], [0, 6], [4, 6]]],
  3: [[[0, 0], [4, 0], [4, 6], [0, 6]], [[1, 3], [4, 3]]],
  4: [[[0, 0], [0, 3.6], [4, 3.6]], [[3, 1.8], [3, 6]]],
  5: [[[4, 0], [0, 0], [0, 3], [4, 3], [4, 6], [0, 6]]],
  6: [[[4, 0], [0, 0], [0, 6], [4, 6], [4, 3], [0, 3]]],
  7: [[[0, 0], [4, 0], [1.6, 6]]],
  8: [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[0, 3], [4, 3]]],
  9: [[[4, 3], [0, 3], [0, 0], [4, 0], [4, 6], [0, 6]]],
  '-': [[[0.6, 3], [3.4, 3]]],
  '.': [[[1.8, 5.8], [2.2, 6]]],
  ':': [[[2, 1.6], [2.1, 1.8]], [[2, 4.6], [2.1, 4.8]]],
  '/': [[[0.4, 6], [3.6, 0]]],
  '+': [[[0.6, 3], [3.4, 3]], [[2, 1.6], [2, 4.4]]],
  '<': [[[3.4, 0.8], [0.6, 3], [3.4, 5.2]]],
  '>': [[[0.6, 0.8], [3.4, 3], [0.6, 5.2]]],
  '?': [[[0, 1], [0, 0], [4, 0], [4, 3], [2, 3], [2, 4.4]], [[2, 5.8], [2.1, 6]]],
  "'": [[[2, 0], [2, 1.6]]],
};

/** Seeded wobble so the same text always comes out with the same hand. */
function wobble(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (((h ^= h >>> 16) >>> 0) / 4294967296 - 0.5) * 2 * JITTER;
  };
}

/** Width of a string in grid units. */
function measure(str) {
  let w = 0;
  for (const ch of str) w += (ch === ' ' ? SPACE : W) + TRACK;
  return Math.max(0, w - TRACK);
}

/**
 * The text as an inline SVG: strokes in currentColor, so CSS colours it. `weight` is the stroke
 * width in grid units; the SVG's height is set by CSS (it is 1em tall by default).
 */
export function megaSvg(text, { weight = 0.62, cls = '' } = {}) {
  const str = String(text).toUpperCase();
  const rnd = wobble(str);
  const pad = weight;
  let x = 0, d = '';
  for (const ch of str) {
    if (ch === ' ') { x += SPACE + TRACK; continue; }
    for (const line of G[ch] || G['?']) {
      d += line.map(([gx, gy], i) => `${i ? 'L' : 'M'}${(x + gx + rnd()).toFixed(2)} ${(gy + rnd()).toFixed(2)}`).join('');
    }
    x += W + TRACK;
  }
  const w = measure(str);
  return `<svg class="mega ${cls}" viewBox="${-pad} ${-pad} ${w + pad * 2} ${H + pad * 2}" style="aspect-ratio:${(w + pad * 2) / (H + pad * 2)}" aria-label="${str}" role="img">` +
    `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/** Fill every element marked data-mega="TEXT" with that text in the 0-MEGA hand. */
export function megaFill(root = document) {
  for (const el of root.querySelectorAll('[data-mega]')) el.innerHTML = megaSvg(el.dataset.mega);
}
