// Everything about the ground cover that needs no 3D engine: the model of every kind, and the plan cut into groups (the plants of one kind
// in one chunk) ready to be turned into meshes. index.js makes the meshes; the tests count with the same groups, so "how many triangles can any
// view cost" is checked on the real numbers.
import { KINDS, STRIDE } from './layout.js';
import { grassClump, rockShape, shrubBush } from './geometry.js';
import { ROCK_TONE, VEG_TIERS } from './tiers.js';

/** The meshes of a kind: grass has two (the full tuft near the camera, a simpler one farther out), everything else one. */
export const layersOf = (kind) => (kind === 'grass' ? [{ shape: 'grass', side: 1 }, { shape: 'grassFar', side: 2 }] : [{ shape: kind, side: 0 }]);

/** The vertex arrays of one model (geometry.js) as the tier asks for it. */
export function shapeFor(shape, cfg) {
  switch (shape) {
    case 'grass': return grassClump({ blades: cfg.grass.blades, curved: cfg.grass.curved, height: 0.5, spread: 0.24, seed: 1 });
    case 'grassFar': return grassClump({ blades: cfg.grass.farBlades, curved: 0, height: 0.5, spread: 0.24, seed: 1, wide: cfg.grass.farWide });
    case 'shrub': return shrubBush({ leaves: cfg.shrub.leaves, radius: 0.5, height: 0.6, seed: 2 });
    case 'pebble': return rockShape({ detail: cfg.pebble.detail, seed: 3, rough: 0.28, flat: 0.7, tone: ROCK_TONE.pebble, facet: 0.25, grit: 0.08 });
    case 'stone': return rockShape({ detail: cfg.stone.detail, seed: 4, rough: 0.26, flat: 0.64, tone: ROCK_TONE.stone, facet: 0.4, grit: 0.06 });
    case 'boulder': return rockShape({ detail: cfg.boulder.detail, seed: 5, rough: 0.3, flat: 0.62, tone: ROCK_TONE.boulder, facet: 0.8, grit: 0.04 });
    case 'rubble': return rockShape({ detail: cfg.rubble.detail, seed: 6, rough: 0.3, flat: 0.7, tone: ROCK_TONE.rubble, facet: 0.6, grit: 0.06 });
    default: throw new Error(`veg: no model called ${shape}`);
  }
}

/** The same plants again, ordered by the random number (STRIDE slot 10) from small to large. */
export function sortedByRandom(data) {
  const n = data.length / STRIDE;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => data[a * STRIDE + 10] - data[b * STRIDE + 10]);
  const out = new Float32Array(data.length);
  for (let i = 0; i < n; i++) out.set(data.subarray(order[i] * STRIDE, (order[i] + 1) * STRIDE), i * STRIDE);
  return out;
}

/**
 * The plan cut into groups, one per kind and chunk:
 *   { kind, chunk, data (sorted by random), count, randoms, x, z, radius, fadeStart, fadeEnd, lod, layers: [{ shape, side, triangles }] }
 * Sorted by their random number, a far chunk keeps its first few things (shader.js thins by the same number), so a frame draws just those.
 */
export function buildGroups({ plan, tier }) {
  const cfg = VEG_TIERS[tier];
  const triangles = new Map();
  const trianglesOf = (shape) => {
    if (!triangles.has(shape)) triangles.set(shape, shapeFor(shape, cfg).index.length / 3);
    return triangles.get(shape);
  };
  const groups = [];
  for (const chunk of plan.chunks) {
    for (const kind of KINDS) {
      if (!chunk[kind]) continue;
      const data = sortedByRandom(chunk[kind]);
      const count = data.length / STRIDE;
      const randoms = new Float32Array(count);
      for (let i = 0; i < count; i++) randoms[i] = data[i * STRIDE + 10];
      groups.push({
        kind, chunk, data, count, randoms,
        x: chunk.x, z: chunk.z, radius: chunk.radius,
        fadeStart: cfg[kind].fade[0], fadeEnd: cfg[kind].fade[1], lod: kind === 'grass' ? cfg.grass.lod : 0,
        layers: layersOf(kind).map((l) => ({ ...l, triangles: trianglesOf(l.shape) }))
      });
    }
  }
  return groups;
}
