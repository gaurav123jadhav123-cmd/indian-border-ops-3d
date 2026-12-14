// The cloud noise texture of the sky shader, made once per page (module-level cache, never disposed: a rematch reuses it).
// The pixels come from skynoise.js (pure, tested in Node); this file only wraps them for the GPU.
import * as THREE from 'three';
import { dataTexture } from '../proctex.js';
import { cloudNoiseData } from './skynoise.js';

export { cloudNoiseData };

const cache = new Map();

/** The texture for a quality tier (0 low, 1 medium, 2 high): 128, 128 or 256 pixels square. */
export function cloudNoiseTexture(tier) {
  const size = tier >= 2 ? 256 : 128;
  if (!cache.has(size)) {
    const tex = dataTexture(THREE, cloudNoiseData(size), size, size, { srgb: false, anisotropy: 1 });
    cache.set(size, tex);
  }
  return cache.get(size);
}
