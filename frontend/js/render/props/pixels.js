// Pixel generators for the cover props (sandbag cloth, container paint, wood, concrete).
//
// Pure arithmetic on typed arrays: no 3D engine and no canvas, so everything here runs in Node tests as well as in
// the browser, and gives the same pixels on every phone (seeded, never Math.random). `textures.js` turns the
// results into three.js textures and caches them per quality tier.
//
// Conventions (same as proctex.js): a texture is `width` x `height` RGBA bytes, row 0 is v = 0 (the bottom of a wall,
// "up" is +v), colour maps are sRGB and normal maps use the OpenGL convention that three.js expects. Texture
// coordinates in the model kit are in METRES, so every generator documents how many metres its tile covers.

import { createNoise, mulberry32 as mulberry, heightToNormal, clamp01, mix, smoothstep } from '../proctex.js';

// ---------------------------------------------------------------------------------------------------------------
// small helpers

/** A repeatable random number 0..1 for an integer pair (and a seed): no state, so tiles never depend on call order. */
export function hash2(i, j, seed = 0) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrap = (i, n) => ((i % n) + n) % n;

/** Smooth value noise 0..1 that repeats every `px` x `py` lattice cells (cheap: four hashes per sample). */
export function vnoise(x, y, px, py, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = wrap(ix, px);
  const x1 = (x0 + 1) % px;
  const y0 = wrap(iy, py);
  const y1 = (y0 + 1) % py;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Two octaves of vnoise (0..1), tiling with the given periods. */
function vfbm(x, y, px, py, seed) {
  return (vnoise(x, y, px, py, seed) * 2 + vnoise(x * 2, y * 2, px * 2, py * 2, seed + 17)) / 3;
}

const mixc = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const hexRGB = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

function put(out, o, r, g, b, a = 255) {
  out[o] = r < 0 ? 0 : r > 255 ? 255 : r + 0.5;
  out[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g + 0.5;
  out[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b + 0.5;
  out[o + 3] = a < 0 ? 0 : a > 255 ? 255 : a + 0.5;
}

// ---------------------------------------------------------------------------------------------------------------
// Sandbag cloth

/**
 * Woven sack cloth, tiling every 0.5 m (about 9 mm per thread): a plain weave whose threads really go over and under,
 * with thread-to-thread thickness and tone changes (slubs), fibre grain and a few soft folds. Returns
 * { size, height (0..1 Float32Array), albedo (RGBA, grey-warm multiplier, mean about 0.8), normal (RGBA) }.
 */
export function burlapTile(size = 256, seed = 11) {
  const threads = 56;
  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const warpAmp = new Float32Array(threads);
  const weftAmp = new Float32Array(threads);
  const warpTone = new Float32Array(threads);
  const weftTone = new Float32Array(threads);
  for (let k = 0; k < threads; k++) {
    warpAmp[k] = 0.82 + hash2(k, 1, seed) * 0.36;
    weftAmp[k] = 0.82 + hash2(k, 2, seed) * 0.36;
    warpTone[k] = 0.9 + hash2(k, 3, seed) * 0.2;
    weftTone[k] = 0.9 + hash2(k, 4, seed) * 0.2;
  }
  for (let y = 0; y < size; y++) {
    const v = (y / size) * threads;
    const j = Math.floor(v);
    const fv = v - j;
    const jj = j % threads;
    const cv = Math.sin(Math.PI * fv) ** 0.7;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * threads;
      const i = Math.floor(u);
      const fu = u - i;
      const ii = i % threads;
      const cu = Math.sin(Math.PI * fu) ** 0.7;
      // warp thread (runs along v): over the weft where (i + j) is even; the weft is over where it is odd
      const wz = 0.5 + 0.5 * Math.cos(Math.PI * (v - 0.5 - (ii & 1)));
      const wf = 0.5 + 0.5 * Math.cos(Math.PI * (u - 0.5 - 1 + (jj & 1)));
      const hw = cu * (0.35 + 0.65 * wz) * warpAmp[ii];
      const hf = cv * (0.35 + 0.65 * wf) * weftAmp[jj];
      const top = hw > hf;
      const fibre = (hash2(x, y, seed + 5) - 0.5) * 0.14;
      const folds = (vnoise((x / size) * 3, (y / size) * 3, 3, 3, seed + 9) - 0.5) * 0.35;
      const h = clamp01(Math.max(hw, hf) * 0.78 + fibre + folds + 0.12);
      height[y * size + x] = h;
      const tone = (top ? warpTone[ii] : weftTone[jj]) * (0.62 + 0.38 * Math.min(1, Math.max(hw, hf)));
      const l = 0.8 * tone * (1 + fibre * 0.5 + folds * 0.25);
      put(albedo, (y * size + x) * 4, 255 * l, 255 * l * 0.975, 255 * l * 0.93);
    }
  }
  return { size, height, albedo, normal: heightToNormal(height, size, 1.5) };
}

// Sandbag cloth colours (sRGB hex) and how often each turns up. Real walls are mostly one or two related tones that
// the sun has faded (tan jute, khaki), with the odd greener or greyer bag, so the palette leans heavily on tan.
const BAG_COLOURS = [
  [0xa8946a, 40], [0x9a8a62, 25], [0xb5a37c, 15], [0x8a8665, 10], [0x9c9484, 5], [0x78794f, 5]
];
const BAG_COLOUR_TOTAL = BAG_COLOURS.reduce((s, c) => s + c[1], 0);

/** Pick a sandbag colour (sRGB 0..255) from a random number 0..1. */
export function bagColour(r) {
  let t = r * BAG_COLOUR_TOTAL;
  for (const [hex, w] of BAG_COLOURS) {
    if (t < w) return hexRGB(hex);
    t -= w;
  }
  return hexRGB(BAG_COLOURS[0][0]);
}

/** Geometry of the running-bond pattern shared by the atlas and the 3D bags (metres). */
export const BAG = Object.freeze({
  courses: 8, courseHeight: 0.15625, atlasWidth: 4.64, atlasHeight: 1.25,
  stretcher: 0.58, header: 0.36
});

/**
 * One course of bags laid end to end: widths are random around the stretcher (long side showing) or header (tied end
 * showing) size and are scaled so that they add up to `total` exactly. Returns { edges: [0, ..., total], kinds: [0|1, ...] }
 * (kind 1 = header). `rnd` is a seeded () => 0..1.
 */
export function layoutCourse(total, rnd, pHeader) {
  const widths = [];
  const kinds = [];
  let sum = 0;
  while (sum < total - 0.22) {
    const header = rnd() < pHeader;
    const w = (header ? BAG.header : BAG.stretcher) * (0.88 + 0.24 * rnd());
    widths.push(w);
    kinds.push(header ? 1 : 0);
    sum += w;
  }
  const k = total / sum;
  const edges = [0];
  for (const w of widths) edges.push(edges[edges.length - 1] + w * k);
  edges[edges.length - 1] = total;
  return { edges, kinds };
}

/** Index of the cell that holds position p in a sorted edge list (0 <= p < last edge). */
function cellAt(edges, p) {
  let lo = 0;
  let hi = edges.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (edges[mid] <= p) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The pattern of bags on a wall face that repeats every 4.64 m: eight uneven courses (bottoms[], heights[]), each laid as
 * a ring of cells (layouts[c] = { edges, kinds }, phases[c] = where the ring starts). Both the atlas texture and the 3D
 * bags are built from it, so a wall looks the same from near and far. Returns { bottoms, heights, layouts, phases }.
 */
export function bagLayout(seed = 5) {
  const { courses, atlasWidth: awM, atlasHeight: ahM, courseHeight } = BAG;
  const rnd = mulberry(seed * 977 + 5);
  const bottoms = [0];
  const heights = [];
  let hs = 0;
  for (let c = 0; c < courses; c++) { heights.push(courseHeight * (0.9 + 0.2 * rnd())); hs += heights[c]; }
  for (let c = 0; c < courses; c++) { heights[c] *= ahM / hs; bottoms.push(bottoms[c] + heights[c]); }
  const layouts = [];
  const phases = [];
  for (let c = 0; c < courses; c++) {
    layouts.push(layoutCourse(awM, rnd, (c & 1) ? 0.82 : 0.07));
    phases.push(((c & 1) ? 0.45 : 0.08) * BAG.stretcher + (rnd() - 0.5) * 0.12);
  }
  return { bottoms, heights, layouts, phases };
}

/** The colour (sRGB 0..255, array of three) of the bag in cell i of course c: shared by the atlas and the 3D bags. */
export function bagCellColour(i, c, seed = 5) {
  const col = bagColour(hash2(i, c, seed));
  const lum = 0.93 + 0.14 * hash2(i, c, seed + 2);
  return [col[0] * lum, col[1] * lum, col[2] * lum];
}

/**
 * The look of a whole sandbag wall face, tiling every 4.64 m x 1.25 m: eight uneven courses of bags laid in running
 * bond (long sides out, with the odd tied end), every bag a soft cushion that is fatter at the bottom, gathered at the
 * ends, wrinkled, with dark creases and the lip of the bag above shadowing the one below; sun-faded tan cloth, dust and
 * splashes near the ground, bleached tops. The bulges become a normal map. Returns { width, height, albedo (sRGB RGBA),
 * normal (RGBA) }.
 */
export function bagAtlas({ width = 1024, height = 256, seed = 5 } = {}) {
  const { courses, atlasWidth: awM, atlasHeight: ahM } = BAG;
  const { bottoms, heights, layouts, phases } = bagLayout(seed);
  const albedo = new Uint8Array(width * height * 4);
  const hf = new Float32Array(width * height);
  const pxM = awM / width;
  const dust = hexRGB(0x9a8461);
  const mud = hexRGB(0x5b4a35);
  const tie = hexRGB(0x4a402f);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const ym = v * ahM;
      let c = courses - 1;
      for (let k = 1; k <= courses; k++) if (ym < bottoms[k]) { c = k - 1; break; }
      const ch = heights[c];
      const by = ym - bottoms[c];
      const layout = layouts[c];
      let p = (u * awM - phases[c]) % awM;
      if (p < 0) p += awM;
      const i = cellAt(layout.edges, p);
      const w = layout.edges[i + 1] - layout.edges[i];
      const bx = p - layout.edges[i];
      const header = layout.kinds[i] === 1;
      const r1 = hash2(i, c, seed);
      const r2 = hash2(i, c, seed + 1);
      const r3 = hash2(i, c, seed + 2);
      const r4 = hash2(i, c, seed + 3);
      // soft edge roll-off: the bag above overlaps the one below (the bottom lip is sharper), sides round off
      const sl = smoothstep(0, 0.06 + 0.02 * r4, bx);
      const sr = smoothstep(0, 0.06 + 0.02 * r2, w - bx);
      const sb = smoothstep(0, 0.034, by);
      const st = smoothstep(0, 0.055, ch - by);
      const edge = sl * sr * sb * st;
      const fx = bx / w;
      const fy = by / ch;
      const dome = Math.pow(4 * fx * (1 - fx), 0.6) * Math.pow(4 * fy * (1 - fy), 0.5);
      const sag = 1 + 0.28 * (0.5 - fy);
      const bulge = (0.62 + 0.55 * r2) * sag;
      let h = Math.pow(edge, 0.7) * (0.5 + 0.5 * dome) * bulge;
      // wrinkles: diagonal sagging folds
      const wr = vfbm(u * 46 + v * 15, v * 12, 46, 12, seed + 3) - 0.5;
      h += wr * 0.3 * edge;
      let tieMask = 0;
      if (!header) {
        // the sack is gathered at both ends: pinched, with folds fanning out from the neck
        const ex = Math.min(bx, w - bx);
        const endAmt = 1 - smoothstep(0.0, 0.12, ex);
        h *= 1 - 0.38 * endAmt;
        const dxn = ex;
        const dyn = by - ch * (0.4 + 0.2 * r3);
        const ang = Math.atan2(dyn, dxn);
        h += endAmt * 0.12 * Math.sin(ang * 5 + r1 * 6.28 + Math.hypot(dxn, dyn) * 18);
      } else {
        // a tied end seen head on: folds radiate from a string tie that is not quite in the middle
        const cx = w * (0.42 + 0.16 * r3);
        const cy = ch * (0.4 + 0.2 * r4);
        const dx = bx - cx;
        const dy = by - cy;
        const rr = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx);
        const gather = smoothstep(0.01, 0.03, rr) * (1 - smoothstep(0.045, 0.09, rr));
        h += gather * 0.16 * Math.sin(ang * (5 + (r1 * 3 | 0)) + r2 * 6.28);
        h -= (1 - smoothstep(0.006, 0.02, rr)) * 0.2;
        tieMask = (1 - smoothstep(0.004, 0.012, rr)) * 0.55;
      }
      hf[y * width + x] = h;
      // colour
      let col = bagCellColour(i, c, seed);
      const mottle = 0.93 + 0.14 * vnoise(u * 28, v * 8, 28, 8, seed + 30);
      const cavity = 0.48 + 0.52 * smoothstep(0.0, 0.75, Math.pow(edge, 0.7));
      let shade = cavity * mottle;
      shade *= 1 - 0.38 * (1 - smoothstep(0, 0.04, by));            // tucked under the bag above
      shade *= 1 - 0.1 * Math.min(1, Math.max(0, -wr * 3));       // fold shadows
      shade *= 1 + 0.07 * smoothstep(0.7, 1, fy) * edge;           // top of the cushion catches the light
      const low = clamp01(1 - v / 0.3);
      const dustAmt = low * low * (0.3 + 0.7 * vnoise(u * 60, v * 14, 60, 14, seed + 6));
      col = mixc(col, dust, dustAmt * 0.7);
      const splash = smoothstep(0.64, 0.82, vnoise(u * 90, v * 20, 90, 20, seed + 7)) * clamp01(1 - v / 0.4);
      col = mixc(col, mud, splash * 0.5);
      shade *= 1 - 0.3 * smoothstep(0.7, 0.88, vnoise(u * 18, v * 5, 18, 5, seed + 8));
      shade *= 1 + 0.08 * smoothstep(0.82, 1, v);
      const grain = 1 + (hash2(x, y, seed + 4) - 0.5) * 0.07;
      col = mixc(col, tie, tieMask);
      put(albedo, (y * width + x) * 4, col[0] * shade * grain, col[1] * shade * grain, col[2] * shade * grain);
    }
  }
  // 0.03 m of bulge per unit of height: strength = amplitude / (2 * metres per pixel), exaggerated a little
  const strength = (0.03 / (2 * pxM)) * 1.2;
  return { width, height, albedo, normal: heightToNormal(hf, width, strength, height) };
}

// ---------------------------------------------------------------------------------------------------------------
// Containers

/** Container steel: corrugation pitch in metres is 6.06 / RIBS along the tile, the tile covers 6.06 m x 2.6 m. */
export const CONTAINER_TILE = Object.freeze({ width: 6.06, height: 2.6, ribs: 60, ribDepth: 0.036 });

/** The corrugation profile along the width of a rib: 0 in the valley, 1 on the ridge, trapezoid with smooth shoulders. */
export function ribProfile(phase) {
  if (phase < 0.1) return 0;
  if (phase < 0.35) return smoothstep(0.1, 0.35, phase);
  if (phase < 0.65) return 1;
  if (phase < 0.9) return 1 - smoothstep(0.65, 0.9, phase);
  return 0;
}

/** A coarse periodic field: fn(u, v) sampled on a gw x gh lattice (node i sits at u = i / gw). */
function coarseField(gw, gh, fn) {
  const g = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) g[j * gw + i] = fn(i / gw, j / gh);
  return g;
}

/** Bilinear lookup in a coarseField at u, v in [0, 1) (wraps). */
function fieldAt(g, gw, gh, u, v) {
  const x = u * gw;
  const y = v * gh;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const i0 = i % gw;
  const i1 = (i0 + 1) % gw;
  const j0 = j % gh;
  const j1 = (j0 + 1) % gh;
  const a = g[j0 * gw + i0];
  const b = g[j0 * gw + i1];
  const c = g[j1 * gw + i0];
  const d = g[j1 * gw + i1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Weathering for painted corrugated steel, one 6.06 m x 2.6 m tile (u along the length, v up from the ground). The
 * channels are packed so that they average sensibly when the texture is minified; the paint colour itself comes from the
 * vertex colour (see materials.js):
 *   R  paint multiplier 0..1: rain streaks, dust, tone drift between panels, contact shade at the foot (the shader adds the
 *      darker rib valleys and the corrugation itself; both are exact at any distance that way)
 *   G  worn area: bare steel (1) or rust (0)
 *   B  rust tone: dark old rust (0) ... fresh orange (1)
 *   A  wear: 0 intact paint, 1 rust or bare metal
 * plus `normal`: dents and scratches (the corrugation is procedural in the shader). Everything tiles in both directions.
 * The slow noise fields are evaluated on coarse lattices and interpolated, which makes this several times cheaper than
 * evaluating per pixel.
 */
export function containerWeather({ width = 512, height = 256, seed = 3, scratches = 40 } = {}) {
  const { ribs, width: tileW, height: tileH } = CONTAINER_TILE;
  const noise = createNoise(seed);
  const n = width * height;
  const data = new Uint8Array(n * 4);
  const scratch = new Float32Array(n);
  const hFlat = new Float32Array(n);

  // scratches: thin strokes, mostly vertical (cargo scrapes the walls going up and down), a few horizontal
  for (let s = 0; s < scratches; s++) {
    const horizontal = hash2(s, 1, seed) < 0.2;
    let x = hash2(s, 2, seed) * width;
    let y = hash2(s, 3, seed) * height;
    const lenPx = (0.12 + hash2(s, 4, seed) * 0.5) * (horizontal ? width / tileW : height / tileH);
    const tilt = (hash2(s, 5, seed) - 0.5) * 0.5;
    const dx = horizontal ? 1 : tilt;
    const dy = horizontal ? tilt : 1;
    const l = Math.hypot(dx, dy);
    for (let k = 0; k < lenPx; k++) {
      const fx = wrap(Math.round(x), width);
      const fy = wrap(Math.round(y), height);
      scratch[fy * width + fx] = Math.max(scratch[fy * width + fx], 1 - (k / lenPx) * 0.5);
      x += dx / l;
      y += dy / l;
    }
  }

  // slow fields on coarse lattices (at least eight nodes per noise cycle of the finest octave)
  const BIG = [224, 96];
  const BLOT = [192, 96];
  const REG = [64, 32];
  const TONE = [48, 32];
  const big = coarseField(BIG[0], BIG[1], (u, v) => noise.fbm(u * 7, v * 3, { octaves: 3, period: 7, periodY: 3 }));
  const blot = coarseField(BLOT[0], BLOT[1], (u, v) => noise.fbm(u * 6 + 3.1, v * 3 + 1.7, { octaves: 3, period: 6, periodY: 3 }));
  const region = coarseField(REG[0], REG[1], (u, v) => noise.fbm(u * 4 + 9.3, v * 2 + 5.1, { octaves: 2, period: 4, periodY: 2 }));
  const tone = coarseField(TONE[0], TONE[1], (u, v) => noise.fbm(u * 3, v * 2, { octaves: 2, period: 3, periodY: 2 }));
  const FOOT = [160, 36];
  const KIND = [88, 32];
  const STREAK = [440, 12];
  const PIT = [240, 104];
  const footN = coarseField(FOOT[0], FOOT[1], (u, v) => vnoise(u * 40, v * 9, 40, 9, seed + 4));
  const kindN = coarseField(KIND[0], KIND[1], (u, v) => vnoise(u * 22, v * 8, 22, 8, seed + 10));
  const streakN = coarseField(STREAK[0], STREAK[1], (u, v) => vnoise(u * 110, v * 3, 110, 3, seed + 12));
  const pitN = coarseField(PIT[0], PIT[1], (u, v) => vnoise(u * 60, v * 26, 60, 26, seed + 2));

  // per column: which rib, the profile of the rib at that spot, steel colour of the rib (some ribs are bare, some not)
  const ribId = new Int32Array(width);
  const ribR = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / width;
    const rid = Math.floor(u * ribs);
    ribId[x] = rid;
    ribR[x] = ribProfile(u * ribs - rid);
  }
  const runRow = new Float32Array(ribs);

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const vm = v * tileH;
    const footGrad = smoothstep(0.42, 0.0, vm);
    const rail = smoothstep(0.12, 0.0, vm) * 0.35 + smoothstep(tileH - 0.12, tileH, vm) * 0.3;
    const dust = smoothstep(0.55, 0.0, vm) * 0.16;
    const contact = 0.78 + 0.22 * smoothstep(0.0, 0.16, vm);
    const streakAmt = 0.25 + 0.75 * smoothstep(0.35, 1.0, v);
    const lowBias = 0.7 + 0.3 * smoothstep(0.1, 0.6, 1 - v * 0.6);
    for (let k = 0; k < ribs; k++) runRow[k] = vnoise(v * 14 + k * 3.7, k * 1.9, 14, 64, seed + 6);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const idx = y * width + x;
      const r = ribR[x];
      const rid = ribId[x];

      // --- dents (metres of height): a soft undulation, some pits
      const pitV = fieldAt(pitN, PIT[0], PIT[1], u, v);
      const dent = (fieldAt(big, BIG[0], BIG[1], u, v) - 0.5) * 0.02 + (pitV - 0.5) * 0.002;
      const sc = scratch[idx];
      hFlat[idx] = dent - sc * 0.0012;

      // --- wear mask: rust creeping up from the foot, blotches, paint rubbed off the rib crests in runs, scratches
      const foot = footGrad * (0.45 + 0.55 * fieldAt(footN, FOOT[0], FOOT[1], u, v));
      const blotch = smoothstep(0.645, 0.7, fieldAt(blot, BLOT[0], BLOT[1], u, v) + (pitV - 0.5) * 0.16) * 0.9;
      // rubbed regions: inside one, many neighbouring ribs lose their paint in long runs
      const reg = fieldAt(region, REG[0], REG[1], u, v);
      const runThr = 0.92 - 0.5 * smoothstep(0.42, 0.7, reg);
      const ridgeWear = smoothstep(0.55, 0.95, r) * smoothstep(runThr, runThr + 0.14, runRow[rid]) * lowBias;
      const kindV = fieldAt(kindN, KIND[0], KIND[1], u, v);
      const mask = clamp01(foot * 0.95 + blotch + ridgeWear * 0.9 + rail * (0.4 + 0.9 * fieldAt(footN, FOOT[0], FOOT[1], u * 0.5, v)) + sc * 0.9);

      // --- what the worn area looks like: rust (tone varies) or bare steel on rubbed crests and scratches
      const bare = smoothstep(0.55, 0.9, ridgeWear + sc * 0.8) * (1 - blotch);
      const steel = bare * 0.55;

      // --- paint multiplier
      const toneV = 0.9 + (fieldAt(tone, TONE[0], TONE[1], u, v) - 0.5) * 0.16;
      const streak = clamp01((fieldAt(streakN, STREAK[0], STREAK[1], u, v) - 0.52) * 3.2) * streakAmt;
      const fine = 0.95 + 0.1 * (pitV);
      const m = Math.min(1, (0.93 * toneV * fine * (1 - 0.34 * streak) + dust) * contact);

      const o = idx * 4;
      data[o] = m * 255 + 0.5;
      data[o + 1] = steel * 255 + 0.5;
      data[o + 2] = clamp01(kindV * 1.2 - 0.1 + (pitV - 0.5) * 0.6) * 255 + 0.5;
      data[o + 3] = mask * 255 + 0.5;
    }
  }

  // heights are in metres, so the normal strength is the reciprocal of two texel widths
  const strength = 1 / (2 * (tileW / width));
  return { width, height, data, normal: heightToNormal(hFlat, width, strength * 3, height) };
}

// ---------------------------------------------------------------------------------------------------------------
// Wood (container floors, pallets, crates)

/**
 * Weathered planks, one 1 m x 1 m tile: seven boards running along u with dark gaps, grain, knots, tone
 * differences board to board and a row of screw heads at each end of the board. Returns { size, albedo, normal }.
 */
export function plankTile(size = 256, seed = 21) {
  const boards = 7;
  const albedo = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);
  const base = [hexRGB(0x7a5a3a), hexRGB(0x6a4c30), hexRGB(0x8a6a46), hexRGB(0x5c4229)];
  for (let y = 0; y < size; y++) {
    const v = (y / size) * boards;
    const b = Math.floor(v) % boards;
    const fv = v - Math.floor(v);
    const gap = 1 - smoothstep(0, 0.045, Math.min(fv, 1 - fv));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const tone = hash2(b, 1, seed);
      const col0 = base[(tone * 3.99) | 0];
      const lum = 0.85 + 0.3 * hash2(b, 2, seed);
      // grain: stretched along the board
      const grain = vnoise(u * 4 + hash2(b, 3, seed) * 4, fv * 14, 4, 14, seed + 1 + b * 7);
      const fine = vnoise(u * 14, fv * 60, 14, 60, seed + 2 + b * 5);
      // knots
      const kx = hash2(b, 4, seed);
      const ky = 0.3 + 0.4 * hash2(b, 5, seed);
      const kd = Math.hypot((u - kx) * 3.2, (fv - ky) * 1.0);
      const knot = hash2(b, 6, seed) > 0.55 ? 1 - smoothstep(0.05, 0.16, kd) : 0;
      let l = lum * (0.75 + 0.35 * grain + 0.1 * fine) * (1 - 0.45 * knot) * (1 - 0.8 * gap);
      // screw heads near both ends of each board (0.04 m and 0.96 m)
      const sx = Math.min(u, 1 - u);
      const screw = (1 - smoothstep(0.006, 0.012, Math.hypot(sx - 0.035, (fv - 0.5) * 0.14))) * 0.6;
      l *= 1 - screw * 0.4;
      put(albedo, idx * 4, col0[0] * l, col0[1] * l, col0[2] * l);
      h[idx] = clamp01(0.55 + (grain - 0.5) * 0.25 + (fine - 0.5) * 0.15 - gap * 0.5 - knot * 0.2);
    }
  }
  return { size, albedo, normal: heightToNormal(h, size, 1.6) };
}

// ---------------------------------------------------------------------------------------------------------------
// Concrete (barriers, bunkers, towers)

/**
 * Cast concrete, tiling every 2 m x 2 m: fine sand-grain, air-bubble pits, large tone clouds, hairline cracks,
 * a few chips and board-formed streaks. Returns { size, albedo (grey multiplier, mean about 0.8), normal }.
 */
export function concreteTile(size = 256, seed = 31) {
  const noise = createNoise(seed);
  const albedo = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const cloud = noise.fbm(u * 4, v * 4, { octaves: 4, period: 4 });
      const grain = vnoise(u * 160, v * 160, 160, 160, seed + 1);
      const mid = vnoise(u * 40, v * 40, 40, 40, seed + 2);
      const w = noise.worley(u * 22, v * 22, 22);
      const pit = (1 - smoothstep(0.0, 0.1, w.f1)) * smoothstep(0.7, 0.9, hash2((w.id * 255) | 0, 1, seed));
      const streak = vnoise(u * 3, v * 90, 3, 90, seed + 3);
      const crack = 1 - smoothstep(0, 0.012, Math.abs(noise.ridged(u * 5, v * 5, { octaves: 2, period: 5 }) - 0.97));
      let l = 0.62 + 0.34 * cloud + 0.1 * (grain - 0.5) + 0.06 * (mid - 0.5) + 0.05 * (streak - 0.5);
      l *= 1 - 0.55 * pit - 0.35 * crack * smoothstep(0.55, 0.7, cloud);
      put(albedo, idx * 4, 255 * l, 255 * l * 0.995, 255 * l * 0.98);
      h[idx] = clamp01(0.5 + (grain - 0.5) * 0.35 + (mid - 0.5) * 0.3 - pit * 0.6 - crack * 0.25);
    }
  }
  return { size, albedo, normal: heightToNormal(h, size, 2.2) };
}
