// The land beyond the border: foothills and mountains that fill the horizon, with the river valley running on to the east and west.
// Looks only (nobody can walk there; the server clamps everybody to the map), so it lives in the frontend and costs the server nothing.
//
// Inside the playable square the height is exactly shared/world.js getTerrainHeight, the same function the server walks on. Outside, the
// regular rolling hills of the playable ground melt into natural, irregular ones, the mountains rise gradually (the "rise" starts flat, so
// there is no crease at the border), kept low along the river valley so the valley stays open, and everything sinks again toward the outer
// rim of the drawn land, which disappears in the haze.
// Pure arithmetic (no 3D engine), so it is tested in Node.
import { MAP_HALF_SIZE, getTerrainHeight } from '../../shared/world.js';
import { createNoise, mix, smoothstep } from '../proctex.js';
import { outerLines } from './lattice.js';

/** The drawn land reaches this far from the middle of the map, on every side (metres). */
export const FAR_HALF = 900;

/** The far land's mesh reaches this many metres in under the playable square's edge, so no seam can open between the two. */
export const RING_OVERLAP = 2;

/**
 * The lines (the same for x and z) of the far land's mesh: fine cells next to the border, each cell `growth` times wider than the one
 * before it, out to FAR_HALF. The cells keep about the same angular size seen from the map, so the outline of the mountains stays smooth.
 */
export function farLines({ firstStep, growth }) {
  return outerLines({ inner: MAP_HALF_SIZE, outer: FAR_HALF, firstStep, growth, overlap: RING_OVERLAP });
}

const noise = createNoise(23);

/** Where the river runs (same curve as shared/world.js): the valley the mountains leave open. */
const riverZ = (x) => Math.sin(x * 0.03) * 14;

/** Metres from (x, z) to the playable square: 0 inside it. */
export function outsideSector(x, z) {
  return Math.hypot(Math.max(0, Math.abs(x) - MAP_HALF_SIZE), Math.max(0, Math.abs(z) - MAP_HALF_SIZE));
}

/**
 * The same river valley and the same slope up toward the north and south ridges as shared/world.js, but with irregular low hills instead of
 * its regular ones (the regular ones, repeated for kilometres, would look like corrugated iron). Only used away from the border.
 */
function wildBase(x, z) {
  const valleyDip = Math.max(0, 1 - Math.abs(z - riverZ(x)) / 26) * -3.2;
  const ridges = Math.max(0, (Math.abs(z) - 35) * 0.14);
  // (the riverbed itself stays smooth, so the frozen river keeps running on)
  const rolling = (noise.fbm(x * 0.006 + 8.3, z * 0.006 + 1.9, { octaves: 3 }) - 0.5) * 11 * smoothstep(8, 70, Math.abs(z - riverZ(x)));
  return valleyDip + ridges + rolling;
}

/**
 * How much the mountains add at (x, z), in metres. Zero near the river valley, tallest on the north and south walls where the
 * big ridged noise is high; a few low ridges close the far ends of the valley. (Not yet faded in with the distance from the border:
 * farTerrainHeight does that.)
 */
export function mountainRise(x, z) {
  const wall = smoothstep(110, 430, Math.abs(z - riverZ(x))); // the valley floor stays open
  const massif = 0.3 + 0.7 * smoothstep(0.32, 0.68, noise.fbm(x * 0.0017 + 4.1, z * 0.0017 + 9.7, { octaves: 3 })); // where the range is tall
  const crest = noise.ridged(x * 0.0043 + 31.7, z * 0.0043 + 12.3, { octaves: 4, gain: 0.55 }); // sharp crests, 0..1
  const foothill = noise.fbm(x * 0.011 + 2.2, z * 0.011 + 6.6, { octaves: 3 }); // low rolling hills everywhere, 0..1
  const ends = noise.ridged(x * 0.006 + 17.1, z * 0.006 + 41.9, { octaves: 3, gain: 0.5 });
  return 190 * wall * massif * (0.18 + 0.82 * crest)
    + 30 * foothill * smoothstep(0, 200, Math.abs(z - riverZ(x)) + 60)
    + 70 * smoothstep(330, 700, Math.abs(x)) * (0.25 + 0.75 * ends) * (1 - 0.55 * wall);
}

/**
 * The height of the land at (x, z). Equal to getTerrainHeight inside the playable square and (continuously, without a crease) just
 * outside it; mountains from a few hundred metres out; back down to nothing at the rim (the square of half-width FAR_HALF).
 */
export function farTerrainHeight(x, z) {
  const near = getTerrainHeight(x, z);
  const d = outsideSector(x, z);
  if (d <= 0) return near;
  const base = mix(near, wildBase(x, z), smoothstep(30, 260, d));
  const grow = smoothstep(90, 520, d);
  const rim = 1 - smoothstep(0.66 * FAR_HALF, FAR_HALF, Math.max(Math.abs(x), Math.abs(z)));
  return (base + grow * mountainRise(x, z)) * rim;
}
