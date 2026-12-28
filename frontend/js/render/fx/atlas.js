// The picture sheet of every particle (smoke, dust, sparks, muzzle flashes, fire, rings, chips, bullet holes, scorch marks):
// 16 cells in a 4 x 4 grid, painted from noise and formulas, so nothing is downloaded and the same pixels come out on every phone.
// Plain arithmetic on typed arrays (no three.js), so it also runs in the tests.
//
// A cell is straight (not premultiplied) RGBA. The colour is NOT black where a cell is transparent, so the soft edges do not
// get a dark fringe when the sheet is shrunk (mip maps). Inside a cell, x runs right and y runs up, both -1..1.
// Streak cells (streak, jet) run along y: a streak is bright at its head (y = 1), a jet is widest at the muzzle (y = -1).
import { createNoise, mulberry32, smoothstep, clamp01 } from '../proctex.js';

export const GRID = 4;
export const CELL = Object.freeze({
  puff0: 0, puff1: 1, puff2: 2, puff3: 3, // smoke: four different clouds
  dust0: 4, dust1: 5,                     // dust and sand: lighter and grainier
  glow: 6,                                // a soft round glow (flash cores, embers, droplets)
  streak: 7,                              // tracers and sparks
  star4: 8, star5: 9,                     // muzzle flash stars
  jet: 10,                                // the flame that leaves a muzzle, seen from the side
  fire: 11,                               // a burning blob
  ring: 12,                               // a shock wave
  chip: 13,                               // a splinter of dirt, stone, concrete or brass
  hole: 14,                               // a bullet hole
  scorch: 15                              // the burnt ground of an explosion
});

/** The side of the sheet in pixels for a quality tier (0 low, 1 medium, 2 high). */
export const ATLAS_SIZE = Object.freeze([256, 512, 512]);

const TAU = Math.PI * 2;
const O2 = { octaves: 2 };
const O3 = { octaves: 3 };
const O4 = { octaves: 4 };

/**
 * Paints the sheet. Returns { data: Uint8ClampedArray (size * size * 4), size, cell }.
 * `seed` changes the shapes (nothing else), `fast` samples the noise on a coarser grid.
 */
export function paintAtlas(size = 512, seed = 11) {
  const cell = size / GRID;
  const data = new Uint8ClampedArray(size * size * 4);
  const noise = createNoise(seed);
  const rnd = mulberry32(seed * 977 + 5);
  const painters = makePainters(noise, rnd);
  const g = cell >= 128 ? 56 : 32; // how many noise samples across a soft cell (the rest is interpolated)

  for (const [name, spec] of Object.entries(painters)) {
    const index = CELL[name];
    if (spec.sampled) paintSampled(data, size, index, cell, Math.min(g, cell), spec.fn);
    else paintExact(data, size, index, cell, spec.fn);
  }
  return { data, size, cell };
}

function writePixel(data, o, px) {
  data[o] = clamp01(px[0]) * 255 + 0.5;
  data[o + 1] = clamp01(px[1]) * 255 + 0.5;
  data[o + 2] = clamp01(px[2]) * 255 + 0.5;
  data[o + 3] = clamp01(px[3]) * 255 + 0.5;
}

/** Every pixel from its own formula. */
function paintExact(data, size, index, cell, fn) {
  const x0 = (index % GRID) * cell;
  const y0 = Math.floor(index / GRID) * cell;
  const px = [0, 0, 0, 0];
  for (let j = 0; j < cell; j++) {
    const y = ((j + 0.5) / cell) * 2 - 1;
    for (let i = 0; i < cell; i++) {
      fn(((i + 0.5) / cell) * 2 - 1, y, px);
      writePixel(data, ((y0 + j) * size + x0 + i) * 4, px);
    }
  }
}

/** A soft cell: the formula is evaluated on a g x g grid and smoothly interpolated up (noise is the expensive part). */
function paintSampled(data, size, index, cell, g, fn) {
  const grid = new Float32Array(g * g * 4);
  const px = [0, 0, 0, 0];
  for (let j = 0; j < g; j++) {
    const y = ((j + 0.5) / g) * 2 - 1;
    for (let i = 0; i < g; i++) {
      fn(((i + 0.5) / g) * 2 - 1, y, px);
      const o = (j * g + i) * 4;
      grid[o] = px[0]; grid[o + 1] = px[1]; grid[o + 2] = px[2]; grid[o + 3] = px[3];
    }
  }
  const x0 = (index % GRID) * cell;
  const y0 = Math.floor(index / GRID) * cell;
  const out = [0, 0, 0, 0];
  for (let j = 0; j < cell; j++) {
    const fy = Math.min(g - 1.001, Math.max(0, ((j + 0.5) / cell) * g - 0.5));
    const j0 = Math.floor(fy);
    const ty = fy - j0;
    const wy = ty * ty * (3 - 2 * ty);
    for (let i = 0; i < cell; i++) {
      const fx = Math.min(g - 1.001, Math.max(0, ((i + 0.5) / cell) * g - 0.5));
      const i0 = Math.floor(fx);
      const tx = fx - i0;
      const wx = tx * tx * (3 - 2 * tx);
      const a = (j0 * g + i0) * 4;
      const b = a + 4;
      const c = a + g * 4;
      const d = c + 4;
      for (let k = 0; k < 4; k++) {
        const top = grid[a + k] + (grid[b + k] - grid[a + k]) * wx;
        const bottom = grid[c + k] + (grid[d + k] - grid[c + k]) * wx;
        out[k] = top + (bottom - top) * wy;
      }
      writePixel(data, ((y0 + j) * size + x0 + i) * 4, out);
    }
  }
}

function makePainters(noise, rnd) {
  const fbm = (x, y, o) => noise.fbm(x, y, o);

  /** Smoke: billowing, lit from the upper left (the shading is painted in; the particle colour tints it). */
  const smoke = (ox, oy, freq, edge, dense) => ({
    sampled: true,
    fn(x, y, o) {
      const r = Math.hypot(x, y);
      if (r >= 1) { o[0] = o[1] = o[2] = 0.78; o[3] = 0; return; }
      const wx = fbm(x * 1.4 + ox, y * 1.4 + oy, O2) - 0.5;
      const wy = fbm(x * 1.4 + ox + 9.1, y * 1.4 + oy + 4.7, O2) - 0.5;
      const d = fbm((x + wx * 0.8) * freq + ox, (y + wy * 0.8) * freq + oy, O4);
      const body = (1 - r) * (0.9 + dense) + (d - 0.5) * 1.2;
      const a = smoothstep(edge, edge + 0.6, body) * smoothstep(1.0, 0.7, r);
      const shade = clamp01(0.78 + 0.34 * (-0.45 * x + 0.55 * y) + 0.3 * (d - 0.5));
      o[0] = shade; o[1] = shade * 0.99; o[2] = shade * 0.98; o[3] = a;
    }
  });

  /** Dust and sand: thinner, with grain. */
  const dust = (ox, oy, freq) => ({
    sampled: true,
    fn(x, y, o) {
      const r = Math.hypot(x, y);
      if (r >= 1) { o[0] = o[1] = o[2] = 0.9; o[3] = 0; return; }
      const d = fbm(x * freq + ox, y * freq + oy, O4);
      const grain = fbm(x * freq * 3.1 + oy, y * freq * 3.1 + ox, O2);
      const body = (1 - r) * 1.05 + (d - 0.5) * 1.1 + (grain - 0.5) * 0.16;
      const a = smoothstep(-0.05, 0.6, body) * 0.8 * smoothstep(1.0, 0.7, r);
      const k = clamp01(0.86 + 0.16 * (y * 0.5 - x * 0.3) + 0.12 * (grain - 0.5));
      o[0] = k; o[1] = k; o[2] = k; o[3] = a;
    }
  });

  /** A flash star: a hot centre and a few uneven rays (white-hot in the middle, orange at the tips). */
  const star = (spikes) => {
    const rays = Array.from({ length: spikes }, (_, k) => ({
      a: (k / spikes) * TAU + (rnd() - 0.5) * 0.55,
      len: 0.62 + rnd() * 0.38,
      w: 0.07 + rnd() * 0.07
    }));
    return {
      fn(x, y, o) {
        const r = Math.hypot(x, y);
        const ang = Math.atan2(y, x);
        let a = Math.exp(-r * r * 14);
        for (const s of rays) {
          const d = Math.abs((((ang - s.a + Math.PI) % TAU) + TAU) % TAU - Math.PI);
          if (d >= Math.PI / 2) continue;
          const along = r * Math.cos(d);
          const across = r * Math.sin(d);
          const taper = clamp01(1 - along / s.len);
          const w = s.w * (0.25 + 0.75 * taper);
          a += Math.exp(-(across * across) / (w * w + 1e-5)) * taper * taper;
        }
        a = clamp01(a) * smoothstep(1.0, 0.78, r);
        const heat = clamp01(a * 1.25);
        o[0] = 1; o[1] = 0.58 + 0.42 * heat; o[2] = 0.2 + 0.8 * heat * heat; o[3] = a;
      }
    };
  };

  return {
    puff0: smoke(1.7, 3.1, 2.2, 0.10, 0.25),
    puff1: smoke(8.3, 0.4, 2.7, 0.14, 0.15),
    puff2: smoke(4.9, 7.7, 1.9, 0.08, 0.35),
    puff3: smoke(12.2, 5.5, 3.3, 0.18, 0.10),
    dust0: dust(2.4, 6.2, 3.0),
    dust1: dust(9.7, 1.3, 3.8),

    glow: {
      fn(x, y, o) {
        const r = Math.hypot(x, y);
        const a = Math.pow(clamp01(1 - r), 2.1);
        const core = Math.exp(-r * r * 22);
        o[0] = 1; o[1] = 0.86 + 0.14 * core; o[2] = 0.62 + 0.38 * core; o[3] = a;
      }
    },

    streak: { // x across, y along: the tail (y = -1) is faint, the head (y = +1) is bright and rounded
      fn(x, y, o) {
        const t = (y + 1) / 2;
        const half = 0.3 + 0.5 * smoothstep(0, 1, t);
        let a = Math.exp(-((x * x) / (half * half)) * 1.5) * Math.pow(t, 0.9);
        a *= smoothstep(1.0, 0.86, t); // the head is rounded off (it ends in nothing, not in a hard edge)
        const core = Math.exp(-((x * x) / (half * half)) * 6) * Math.pow(t, 1.5);
        o[0] = 1; o[1] = 0.9 + 0.1 * core; o[2] = 0.7 + 0.3 * core; o[3] = clamp01(a * 1.25) * smoothstep(1.0, 0.9, Math.abs(x));
      }
    },

    star4: star(4),
    star5: star(5),

    jet: { // x across, y along: widest and hottest at the muzzle (y = -1), a flame that thins to a point (y = +1)
      sampled: true,
      fn(x, y, o) {
        const t = (y + 1) / 2;
        const half = 0.72 * Math.pow(1 - t, 0.75) + 0.03;
        const n = fbm(x * 2.4 + 3.3, y * 2.4 + 5.1, O3);
        const edge = Math.abs(x) / half + (n - 0.5) * 0.55;
        let a = smoothstep(1.0, 0.2, edge) * Math.pow(1 - t, 0.5) * smoothstep(0, 0.05, t);
        a = clamp01(a * 1.1);
        const heat = clamp01(a * 1.3 * (1 - t * 0.5));
        o[0] = 1; o[1] = 0.55 + 0.45 * heat; o[2] = 0.16 + 0.84 * heat * heat; o[3] = a;
      }
    },

    fire: { // a burning blob: white-yellow in the middle, orange, then dark red at the ragged edge
      sampled: true,
      fn(x, y, o) {
        const r = Math.hypot(x, y);
        if (r >= 1) { o[0] = 0.8; o[1] = 0.2; o[2] = 0.05; o[3] = 0; return; }
        const wx = fbm(x * 1.5 + 6.1, y * 1.5 + 2.2, O2) - 0.5;
        const wy = fbm(x * 1.5 + 1.9, y * 1.5 + 8.4, O2) - 0.5;
        const d = fbm((x + wx * 0.7) * 2.6 + 4.4, (y + wy * 0.7) * 2.6 + 7.3, O4);
        const body = (1 - r) * 1.15 + (d - 0.5) * 1.0;
        const a = smoothstep(0.12, 0.7, body) * smoothstep(1.0, 0.75, r);
        const heat = clamp01(body * 1.15);
        o[0] = 1; o[1] = 0.25 + 0.75 * heat; o[2] = 0.04 + 0.96 * heat * heat * heat; o[3] = a;
      }
    },

    ring: { // a thin, slightly irregular ring with a faint filled dome inside
      sampled: true,
      fn(x, y, o) {
        const r = Math.hypot(x, y);
        const n = fbm(x * 3.2 + 2.0, y * 3.2 + 6.0, O3);
        const at = 0.84 + (n - 0.5) * 0.06;
        const ring = Math.exp(-(((r - at) / (0.055 + 0.03 * n)) ** 2));
        const dome = 0.12 * smoothstep(1.0, 0.0, r) * smoothstep(1.0, 0.8, r);
        const a = clamp01(ring * 0.95 + dome) * smoothstep(1.0, 0.9, r);
        o[0] = 1; o[1] = 0.97; o[2] = 0.92; o[3] = a;
      }
    },

    chip: { // an irregular splinter: a polygon with uneven corners, lighter on one side
      fn: (() => {
        const n = 6;
        const radius = Array.from({ length: n }, () => 0.58 + rnd() * 0.4);
        return (x, y, o) => {
          const r = Math.hypot(x, y);
          const ang = Math.atan2(y, x);
          const f = ((ang / TAU) + 1) % 1 * n;
          const k = Math.floor(f);
          const t = f - k;
          const edge = radius[k % n] * (1 - t) + radius[(k + 1) % n] * t;
          const a = smoothstep(edge + 0.04, edge - 0.04, r);
          const shade = clamp01(0.66 + 0.36 * (x * -0.5 + y * 0.6) + 0.22 * (fbm(x * 2.5 + 12, y * 2.5 + 3, O2) - 0.5));
          o[0] = shade; o[1] = shade; o[2] = shade; o[3] = a;
        };
      })()
    },

    hole: { // a bullet hole: a black core, a dark crater, a pale scar where the surface spalled, a faint smudge of dust around it
      sampled: true,
      fn(x, y, o) {
        const r = Math.hypot(x, y);
        const ang = Math.atan2(y, x);
        const n = fbm(x * 3.0 + 7.7, y * 3.0 + 1.9, O3);
        const rough = fbm(Math.cos(ang) * 2.0 + 5, Math.sin(ang) * 2.0 + 5, O2); // how far the scar reaches in each direction
        const core = smoothstep(0.2 + (n - 0.5) * 0.08, 0.1, r);
        const crater = smoothstep(0.36 + (rough - 0.5) * 0.16, 0.2, r);
        const scarR = 0.52 + (rough - 0.5) * 0.5 + (n - 0.5) * 0.1;
        const scar = smoothstep(scarR + 0.06, scarR - 0.1, r);
        const smudge = smoothstep(1.0, 0.3, r) * smoothstep(1.0, 0.8, r) * (0.5 + 0.8 * n);
        // colour: pale scar, dark crater, black core
        let k = 0.74 * scar * (1 - crater) + 0.22 * crater * (1 - core) + 0.02 * core + 0.3 * smudge * (1 - scar);
        const a = clamp01(Math.max(scar * 0.62, smudge * 0.2, crater * 0.92, core));
        k = clamp01(k / Math.max(a, 0.2));
        o[0] = k; o[1] = k * 0.98; o[2] = k * 0.95; o[3] = a;
      }
    },

    scorch: { // burnt ground: soot that is thickest in the middle, thrown outward in streaks, with a ragged edge
      sampled: true,
      fn(x, y, o) {
        const r = Math.hypot(x, y);
        if (r >= 1) { o[0] = o[1] = o[2] = 0.1; o[3] = 0; return; }
        const ang = Math.atan2(y, x);
        const streaks = fbm(Math.cos(ang) * 2.2 + 3, Math.sin(ang) * 2.2 + 3, O3);
        const lump = fbm(x * 2.8 + 9.3, y * 2.8 + 3.7, O4);
        const reach = 0.5 + 0.38 * streaks + 0.14 * (lump - 0.5);
        const a = smoothstep(reach + 0.1, reach - 0.28, r) * (0.75 + 0.25 * lump) * smoothstep(1.0, 0.85, r);
        const k = 0.06 + 0.1 * smoothstep(0, 0.8, r) + 0.05 * lump;
        o[0] = k * 1.1; o[1] = k; o[2] = k * 0.9; o[3] = a * 0.95;
      }
    }
  };
}
