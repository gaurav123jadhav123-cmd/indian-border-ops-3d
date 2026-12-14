// The cloud noise of the sky shader as raw bytes. Plain arithmetic: no 3D engine here, so Node tests can run it.
// RGBA bytes, tiles in both directions:
//   R  cumulus: broad soft shapes            G  the same at a finer scale (frays the edges)
//   B  cirrus: soft streaks, stretched along x     A  unused (255)
import { createNoise, makeField, normalizeField } from '../proctex.js';

/** `size` x `size` RGBA bytes; the same seed always gives the same pixels. */
export function cloudNoiseData(size = 128, seed = 17) {
  const noise = createNoise(seed);
  const r = normalizeField(makeField(size, (u, v) => noise.fbm(u * 4, v * 4, { octaves: 5, period: 4 })));
  const g = normalizeField(makeField(size, (u, v) => noise.fbm(u * 9 + 3, v * 9 + 7, { octaves: 4, period: 9 })));
  const b = normalizeField(makeField(size, (u, v) => noise.fbm(u * 3, v * 10, { octaves: 4, period: 3, periodY: 10 })));
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = Math.round(r[i] * 255);
    out[i * 4 + 1] = Math.round(g[i] * 255);
    out[i * 4 + 2] = Math.round(b[i] * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}
