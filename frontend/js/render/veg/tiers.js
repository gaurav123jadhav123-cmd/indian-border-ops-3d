// How much ground cover each quality tier draws and how far out, and how a plant or a stone is tinted.
// No 3D engine in here, so the numbers are tested in Node (veg.test.js keeps them inside the triangle budget).
//
// A tier only changes how detailed the shapes are and how far they are drawn: WHERE things grow is layout.js, and a better tier only ever
// adds plants to what a lower one has (TIER_SHARE there).
//
// lod:  (grass) up to this far from the camera a tuft is the full model, beyond it a simpler one of `farBlades` blades, each `farWide` times as wide.
// fade: [start, end] in metres from the camera. From `start` a growing share of the things disappears and the rest shrinks away by `end`.
//       Plants are small, so they go first; boulders are big and seen from afar.

export const VEG_TIERS = Object.freeze([
  Object.freeze({
    name: 'low',
    grass: Object.freeze({ blades: 10, curved: 2, farBlades: 5, farWide: 2.1, lod: 11, fade: Object.freeze([26, 38]) }),
    shrub: Object.freeze({ leaves: 18, fade: Object.freeze([40, 55]) }),
    pebble: Object.freeze({ detail: 0, fade: Object.freeze([12, 20]) }),
    stone: Object.freeze({ detail: 0, fade: Object.freeze([26, 38]) }),
    boulder: Object.freeze({ detail: 1, fade: Object.freeze([110, 150]) }),
    rubble: Object.freeze({ detail: 0, fade: Object.freeze([50, 80]) }),
    castShadows: false
  }),
  Object.freeze({
    name: 'medium',
    grass: Object.freeze({ blades: 14, curved: 4, farBlades: 6, farWide: 1.9, lod: 15, fade: Object.freeze([38, 56]) }),
    shrub: Object.freeze({ leaves: 26, fade: Object.freeze([52, 70]) }),
    pebble: Object.freeze({ detail: 0, fade: Object.freeze([16, 26]) }),
    stone: Object.freeze({ detail: 1, fade: Object.freeze([30, 44]) }),
    boulder: Object.freeze({ detail: 1, fade: Object.freeze([160, 210]) }),
    rubble: Object.freeze({ detail: 0, fade: Object.freeze([80, 120]) }),
    castShadows: false
  }),
  Object.freeze({
    name: 'high',
    grass: Object.freeze({ blades: 20, curved: 6, farBlades: 8, farWide: 1.7, lod: 24, fade: Object.freeze([55, 80]) }),
    shrub: Object.freeze({ leaves: 36, fade: Object.freeze([85, 115]) }),
    pebble: Object.freeze({ detail: 0, fade: Object.freeze([22, 36]) }),
    stone: Object.freeze({ detail: 1, fade: Object.freeze([45, 65]) }),
    boulder: Object.freeze({ detail: 1, fade: Object.freeze([220, 280]) }),
    rubble: Object.freeze({ detail: 1, fade: Object.freeze([110, 160]) }),
    castShadows: true
  })
]);

/** The colour of a rock model as made (geometry.js multiplies it by the tint below). */
export const ROCK_TONE = Object.freeze({ pebble: 0x777165, stone: 0x68635a, boulder: 0x5f5a52, rubble: 0x66615a });

const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mixRgb = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

const GRASS_DRY = [1.0, 0.94, 0.82];
const GRASS_GREEN = [0.74, 1.0, 0.62];
const SHRUB_WARM = [1.08, 1.0, 0.82];
const SHRUB_COOL = [0.92, 1.0, 0.96];
const ROCK_SLATE = [0.78, 0.83, 0.93];
const ROCK_WARM = [1.02, 0.97, 0.9];
const ROCK_RUST = [1.1, 0.9, 0.74];

/**
 * The multiplier (linear RGB) an instance puts on the colours baked into its model.
 * @param kind    'grass' | 'shrub' | 'pebble' | 'stone' | 'boulder' | 'rubble'
 * @param tone    0..1 from the plan: for grass 0 = dry gold, 1 = moist green; for the rest a random pick
 * @param random  0..1, a second random number (brightness)
 */
export function instanceTint(kind, tone, random) {
  const shade = 0.9 + 0.2 * random;
  let c;
  if (kind === 'grass') c = mixRgb(GRASS_DRY, GRASS_GREEN, smooth(0.35, 0.85, tone));
  else if (kind === 'shrub') c = mixRgb(SHRUB_WARM, SHRUB_COOL, tone);
  else {
    // mostly grey stones, some slate-blue, a few rust-red ones
    const grey = tone < 0.5 ? mixRgb(ROCK_SLATE, ROCK_WARM, smooth(0, 0.5, tone)) : ROCK_WARM;
    c = mixRgb(grey, ROCK_RUST, smooth(0.72, 1, tone));
  }
  return [c[0] * shade, c[1] * shade, c[2] * shade];
}

/**
 * The share of things kept at a distance (the same numbers as the vertex shader in shader.js: keep if random <= 1 - 0.85 * fade, and the
 * last 12% of the fade shrinks what is left to nothing).
 */
export function keepShare(distance, fadeStart, fadeEnd) {
  return 1 - 0.85 * smooth(fadeStart, fadeEnd, Math.max(0, distance));
}

/** How many of the things (their random numbers sorted small to large) a chunk has to draw at the given keep share. */
export function keptCount(sortedRandoms, share) {
  let lo = 0;
  let hi = sortedRandoms.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedRandoms[mid] <= share) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * How many of a chunk's things one of its meshes draws when the camera is at (camX, camZ). The same decision the scene makes every frame
 * (index.js), here without the 3D engine so the tests can count the triangles of any view.
 *   group.randoms   the random numbers of the chunk's things, sorted small to large
 *   side            0: the only model of its kind, 1: the full model of a tuft, 2: the simple model of a tuft
 *   group.lod       (tufts) the distance where the full model gives way to the simple one
 */
export function cellShown(group, side, camX, camZ) {
  const dist = Math.hypot(group.x - camX, group.z - camZ);
  const nearest = dist - group.radius; // the closest thing the chunk can hold
  if (nearest >= group.fadeEnd) return 0;
  if (side === 1 && nearest >= group.lod) return 0; // nothing of this chunk is near enough for the full model
  if (side === 2 && dist + group.radius <= group.lod) return 0; // everything is near enough for the full model
  return keptCount(group.randoms, keepShare(nearest, group.fadeStart, group.fadeEnd));
}
