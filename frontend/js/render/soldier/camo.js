// Camouflage cloth, painted into a small tileable picture with plain maths (no image files). The soldiers' uniforms use it;
// everything that is not cloth (skin, boots, straps, metal) is marked with PLAIN_UV, which the renderer turns into "no camouflage"
// (vertex alpha 0) so it keeps its own colour. The same function runs in the browser and in tests (a plain array).
import { mulberry32 } from '../proctex.js';

export const CAMO_SIZE = 256;
/** The marker texture coordinate of every part that is not cloth (soldier/model.js sets it, camoAlpha() reads it). */
export const PLAIN_UV = -1000;

/** Real-world patterns as four tones, dark to light, in sRGB hex. */
export const CAMOS = Object.freeze({
  // Indian Army digital pattern ("DPM"): olive, khaki-green, brown and dark green in pixel blotches
  dpm: { tones: [0x2f3a27, 0x55643a, 0x7d7a50, 0x5d4a33], cell: 7, scale: 3.4 },
  // a dry-country brown-and-grey pattern worn by the opposing force
  arid: { tones: [0x3e362d, 0x6a5b45, 0x8d7d5e, 0x58584b], cell: 7, scale: 3.1 },
  // winter white with grey-green breaks (for snow outfits)
  snow: { tones: [0x6d7468, 0xa9b0a8, 0xd9dcd8, 0x8d958c], cell: 7, scale: 3.6 }
});

/** The average sRGB colour of a pattern (used when no picture can be drawn). */
export function camoMean(name) {
  const tones = (CAMOS[name] ?? CAMOS.dpm).tones;
  let r = 0, g = 0, b = 0;
  for (const t of tones) { r += (t >> 16) & 255; g += (t >> 8) & 255; b += t & 255; }
  const n = tones.length;
  return ((Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n)) >>> 0;
}

/** Tileable value noise: the same value at x and x + period, so the picture repeats without a seam. */
function makeNoise(seed, period) {
  const rnd = mulberry32(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  const at = (x, y) => grid[(((y % period) + period) % period) * period + (((x % period) + period) % period)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
  };
}

/**
 * RGBA bytes (size x size) of a camouflage pattern: square "digital" cells, four tones chosen from two layers of tileable noise,
 * and no seam where it repeats.
 */
export function paintCamo(name, size = CAMO_SIZE, seed = 11) {
  const spec = CAMOS[name] ?? CAMOS.dpm;
  const cells = Math.floor(size / spec.cell);
  const period = Math.max(2, Math.round(spec.scale * 3));
  const big = makeNoise(seed, period);
  const small = makeNoise(seed + 7, period * 2);
  const px = new Uint8ClampedArray(size * size * 4);
  const tones = spec.tones.map((t) => [(t >> 16) & 255, (t >> 8) & 255, t & 255]);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const x = (cx / cells) * period;
      const y = (cy / cells) * period;
      const n = big(x, y) * 0.65 + small(x * 2, y * 2) * 0.35;
      const tone = n < 0.36 ? 0 : n < 0.5 ? 1 : n < 0.64 ? 2 : 3;
      const [r, g, b] = tones[tone];
      for (let dy = 0; dy < spec.cell; dy++) {
        for (let dx = 0; dx < spec.cell; dx++) {
          const X = cx * spec.cell + dx, Y = cy * spec.cell + dy;
          if (X >= size || Y >= size) continue;
          const i = (Y * size + X) * 4;
          px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
        }
      }
    }
  }
  // the right and bottom edges that the cell grid did not reach, copied from the opposite side so the tile stays seamless
  for (let Y = 0; Y < size; Y++) {
    for (let X = cells * spec.cell; X < size; X++) {
      const i = (Y * size + X) * 4, j = (Y * size + (X - cells * spec.cell)) * 4;
      px[i] = px[j]; px[i + 1] = px[j + 1]; px[i + 2] = px[j + 2]; px[i + 3] = 255;
    }
  }
  for (let Y = cells * spec.cell; Y < size; Y++) {
    for (let X = 0; X < size; X++) {
      const i = (Y * size + X) * 4, j = ((Y - cells * spec.cell) * size + X) * 4;
      px[i] = px[j]; px[i + 1] = px[j + 1]; px[i + 2] = px[j + 2]; px[i + 3] = 255;
    }
  }
  return px;
}
