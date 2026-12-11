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
  '"': [[[1.2, 0], [1.2, 1.6]], [[2.8, 0], [2.8, 1.6]]],
  ',': [[[2.2, 5.6], [1.6, 7]]],
  '!': [[[2, 0], [2, 4.2]], [[2, 5.8], [2.1, 6]]],
  ';': [[[2, 1.6], [2.1, 1.8]], [[2.2, 4.8], [1.6, 6.4]]],
  '(': [[[3, 0], [1.4, 1.4], [1.4, 4.6], [3, 6]]],
  ')': [[[1, 0], [2.6, 1.4], [2.6, 4.6], [1, 6]]],
  '_': [[[0, 6.4], [4, 6.4]]],
  '%': [[[0.4, 6], [3.6, 0]], [[0.2, 0.4], [1.2, 0.4], [1.2, 1.6], [0.2, 1.6], [0.2, 0.4]], [[2.8, 4.4], [3.8, 4.4], [3.8, 5.6], [2.8, 5.6], [2.8, 4.4]]],
  '°': [[[1.2, 0], [2.8, 0], [2.8, 1.6], [1.2, 1.6], [1.2, 0]]],
  '&': [[[4, 6], [0.8, 1.8], [1.4, 0], [2.6, 0], [3, 1.2], [0, 4.2], [0, 6], [2.6, 6], [4, 4.2]]],
  '#': [[[1.4, 0], [1, 6]], [[3, 0], [2.6, 6]], [[0.2, 2], [3.8, 2]], [[0.2, 4], [3.8, 4]]],
  '=': [[[0.6, 2.2], [3.4, 2.2]], [[0.6, 3.8], [3.4, 3.8]]],
  '↑': [[[2, 6], [2, 0]], [[0.6, 1.6], [2, 0], [3.4, 1.6]]],
  '↓': [[[2, 0], [2, 6]], [[0.6, 4.4], [2, 6], [3.4, 4.4]]],
  '←': [[[4, 3], [0, 3]], [[1.6, 1.4], [0, 3], [1.6, 4.6]]],
  '→': [[[0, 3], [4, 3]], [[2.4, 1.4], [4, 3], [2.4, 4.6]]],
  '▼': [[[0.4, 1.4], [3.6, 1.4], [2, 4.6], [0.4, 1.4]]],
  '▲': [[[0.4, 4.6], [3.6, 4.6], [2, 1.4], [0.4, 4.6]]],
};
// typographic marks folded into ones the hand has
const FOLD = { '—': '-', '–': '-', '…': '...', '·': '.', '“': '"', '”': '"', '‘': "'", '’': "'", '×': 'X' };
const norm = (s) => String(s).toUpperCase().replace(/[—–…·“”‘’×]/g, (c) => FOLD[c]);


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

/** The strokes of a string as polylines in grid units, with the hand's wobble. */
function strokes(str, track = TRACK) {
  const rnd = wobble(str);
  const out = [];
  let x = 0;
  for (const ch of str) {
    if (ch === ' ') { x += SPACE + track; continue; }
    for (const line of G[ch] || G['?']) out.push(line.map(([gx, gy]) => [x + gx + rnd(), gy + rnd()]));
    x += W + track;
  }
  return { lines: out, width: Math.max(0, x - track) };
}

/**
 * One run of text as an inline SVG: strokes in currentColor, so CSS colours it, and 1em tall
 * (the caps fill most of it), so CSS font-size sizes it. `weight` is the stroke in grid units.
 */
export function megaSvg(text, { weight = 0.62, track = TRACK, cls = '' } = {}) {
  const str = norm(text);
  const { lines, width } = strokes(str, track);
  const pad = weight, top = -pad - 0.4, h = H + pad * 2 + 1.4; // room for commas below the line
  const d = lines.map((l) => l.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('')).join('');
  return `<svg class="mega ${cls}" viewBox="${-pad} ${top} ${width + pad * 2} ${h}" style="aspect-ratio:${(width + pad * 2) / h}" aria-hidden="true">` +
    `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/** Text as one SVG per word, so it wraps like ordinary text. */
export function megaWords(text) {
  return String(text).split(/\s+/).filter(Boolean).map((w) => megaSvg(w, { track: 1.6 })).join(' ');
}

/** Put text into an element in the 0-MEGA hand (the plain text stays readable to screen readers). */
export function setMega(el, text) {
  el.dataset.text = text;
  el.setAttribute('aria-label', text);
  el.innerHTML = `<span class="mega-run" aria-hidden="true">${megaWords(text)}</span>`;
}

/**
 * Turn every text node under root into the 0-MEGA hand. Elements marked data-mega get their
 * attribute's text as one wide-spaced run (titles); data-raw elements are left as they are.
 */
export function megaize(root = document.body) {
  for (const el of root.querySelectorAll('[data-mega]')) {
    el.setAttribute('aria-label', el.dataset.mega);
    el.innerHTML = megaSvg(el.dataset.mega, { weight: +el.dataset.megaWeight || undefined });
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (!n.nodeValue.trim() || n.parentElement.closest('svg, script, style, [data-raw], [data-mega], .mega-run')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const span = document.createElement('span');
    span.className = 'mega-run';
    span.setAttribute('role', 'text');
    span.setAttribute('aria-label', n.nodeValue.trim());
    // keep the spaces either side, so a word next to a bold run doesn't run into it
    span.innerHTML = (/^\s/.test(n.nodeValue) ? ' ' : '') + megaWords(n.nodeValue) + (/\s$/.test(n.nodeValue) ? ' ' : '');
    n.replaceWith(span);
  }
}

/** Draw text on a 2D canvas in the 0-MEGA hand: (x, y) is the top left, h the cap height in px. */
export function megaCanvas(g, text, x, y, h, { weight = 0.7, align = 'left' } = {}) {
  const str = norm(text);
  const { lines, width } = strokes(str);
  const k = h / H;
  const x0 = align === 'right' ? x - width * k : align === 'center' ? x - (width * k) / 2 : x;
  g.save();
  g.lineWidth = weight * k;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  for (const l of lines) l.forEach(([lx, ly], i) => (i ? g.lineTo : g.moveTo).call(g, x0 + lx * k, y + ly * k));
  g.stroke();
  g.restore();
  return width * k;
}
