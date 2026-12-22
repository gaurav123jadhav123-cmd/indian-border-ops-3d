// Where the ground cover grows: tufts of grass, desert shrubs, pebbles, stones and (outside the map, where nobody can walk) boulders.
// Pure arithmetic (no 3D engine), so it is tested in Node. Looks only: nothing in the game reads it, nobody collides with it.
//
// The plan is the same on every phone: every candidate spot takes its random numbers from its own cell (not from a shared sequence), so a
// better quality tier only ADDS plants to what a lower tier has (the thinning is `roll < density * tierShare`), it never rearranges them.
//
// What grows where (a Himalayan cold desert):
//   grass     tough tussocks, thickest in the river valley and in moist patches, thin on the dry slopes, none on slopes steeper than
//             about 22 degrees, on the roads, tracks and yards, under the buildings, or high up where snow lies
//   shrubs    grey-green thorny shrubs, in loose patches, a little farther from the river than the grass
//   stones    pebbles and stones everywhere, many more on steep scree slopes and high up; a few on the road shoulders
//   boulders  big rocks on the land beyond the border, more on the steep slopes
// The ground shader has the last word on snow and ice (it paints them from noise baked on the graphics chip): the plants read the same
// noise and hide themselves there (veg/shader.js), so this plan only has to rule out what can never be bare ground.
import { MAP_HALF_SIZE, SOLID_OBSTACLES, getTerrainHeight, padWeight } from '../../shared/world.js';
import { sampleGroundMap } from '../ground/groundmap.js';
import { farTerrainHeight, outsideSector } from '../ground/far.js';
import { createNoise, mulberry32, smoothstep } from '../proctex.js';

/**
 * The world is cut into square chunks, one set of draw calls each, so only what is near the camera is drawn.
 * The plants and small stones inside the playable square use small chunks (they thin out within a few dozen metres); the boulders on the
 * land around it, which are few and seen from far away, use big ones.
 */
export const GRIDS = Object.freeze({
  tuft: Object.freeze({ size: 17.5, min: -140, count: 16 }), // the grass, which is dense and fades out soonest: 16 x 16 small chunks
  near: Object.freeze({ size: 35, min: -140, count: 8 }),    // the shrubs and stones of the playable square: 8 x 8 chunks
  far: Object.freeze({ size: 140, min: -280, count: 4 })     // the land around it: 4 x 4 chunks
});

/** One planted thing is STRIDE numbers: x, y, z, yaw, sx, sy, sz, pitch, roll, steepness (rise over run), random 0..1, tone 0..1. */
export const STRIDE = 12;
export const KINDS = Object.freeze(['grass', 'shrub', 'pebble', 'stone', 'boulder', 'rubble']);
const GRID_OF = Object.freeze({ grass: 'tuft', shrub: 'near', pebble: 'near', stone: 'near', boulder: 'far', rubble: 'far' });

/** The share of every kind each quality tier (low, medium, high) plants. */
export const TIER_SHARE = Object.freeze({
  grass: Object.freeze([0.4, 0.75, 1]),
  shrub: Object.freeze([0.5, 0.8, 1]),
  stone: Object.freeze([0.6, 0.85, 1]),
  boulder: Object.freeze([0.5, 0.8, 1])
});

const TAU = Math.PI * 2;
const noise = createNoise(41);
const riverZ = (x) => Math.sin(x * 0.03) * 14;

/** Random numbers for one cell of one kind: the same whatever else is planted, in whatever order. */
function cellRandom(ix, iz, salt) {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return mulberry32(h >>> 0);
}

const chunkOf = (grid, v) => Math.max(0, Math.min(grid.count - 1, Math.floor((v - grid.min) / grid.size)));

/** Rise over run at (x, z) on the playable ground or beyond it. */
function steepness(heightAt, x, z) {
  const e = 0.7;
  const dx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const dz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
}

/** Moisture: 1 on the valley floor, falling to 0 some 80 m either side of the river. */
export const moisture = (x, z) => 1 - smoothstep(6, 80, Math.abs(z - riverZ(x)));

/**
 * @param tier  0 low, 1 medium, 2 high
 * @param map   the worn-ground map (groundmap.js), so nothing grows on roads, tracks and yards
 * @returns { chunks: [{ grid, index, cx, cz, x, z, radius, grass, shrub, pebble, stone, boulder, rubble }], counts }
 *          (x, z) is the middle of the chunk and radius the circle that holds it; every kind is a Float32Array of STRIDE numbers per
 *          plant, or null when the chunk has none
 */
export function planVegetation({ tier = 2, map }) {
  const lists = new Map(); // "grid:index" -> { kind -> number[] }
  const counts = Object.fromEntries(KINDS.map((k) => [k, 0]));

  const put = (kind, x, y, z, yaw, sx, sy, sz, pitch, roll, steep, random, tone) => {
    const gridName = GRID_OF[kind];
    const grid = GRIDS[gridName];
    const index = chunkOf(grid, z) * grid.count + chunkOf(grid, x);
    const key = `${gridName}:${index}`;
    let entry = lists.get(key);
    if (!entry) {
      entry = { grid: gridName, index, kinds: Object.fromEntries(KINDS.map((k) => [k, []])) };
      lists.set(key, entry);
    }
    entry.kinds[kind].push(x, y, z, yaw, sx, sy, sz, pitch, roll, steep, random, tone);
    counts[kind] += 1;
  };

  const solids = SOLID_OBSTACLES;
  /** Roads, tracks, yards, oil stains, the flat ground of cover sites and the footprints of buildings stay bare. */
  const blocked = (x, z, margin, roadMax = 0.12, wornMax = 0.35) => {
    if (padWeight(x, z) > 0.12) return true;
    const g = sampleGroundMap(map, x, z);
    if (g.road > roadMax || g.worn > wornMax || g.stain > 0.08) return true;
    for (const b of solids) {
      if (x > b.minX - margin && x < b.maxX + margin && z > b.minZ - margin && z < b.maxZ + margin) return true;
    }
    return false;
  };

  const half = MAP_HALF_SIZE - 1;

  // ---------------------------------------------------------------- grass
  {
    const cell = 0.9;
    const n = Math.floor((2 * half) / cell);
    const share = TIER_SHARE.grass[tier];
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const rnd = cellRandom(ix, iz, 11);
        const x = -half + (ix + rnd()) * cell;
        const z = -half + (iz + rnd()) * cell;
        const roll = rnd();
        const yaw = rnd() * TAU;
        const size = 0.7 + rnd() * 0.7;
        const tone = rnd();
        const random = rnd();
        const lean = (rnd() - 0.5) * 0.25;
        const moist = moisture(x, z);
        if (roll >= Math.min(1, 1.7 * (0.15 + 0.85 * moist)) * share) continue; // cheapest test first: most dry spots end here
        const patch = smoothstep(0.36, 0.6, noise.fbm(x * 0.045 + 3.1, z * 0.045 + 7.7, { octaves: 3 }));
        const reach = (0.15 + 0.85 * moist) * (0.25 + 0.75 * patch);
        if (roll >= Math.min(1, 1.7 * reach) * share) continue;
        const y = getTerrainHeight(x, z);
        if (y < -2.6 || y > 9.5) continue;
        const steep = steepness(getTerrainHeight, x, z);
        const p = Math.min(1, 1.7 * reach) * (1 - smoothstep(4.5, 9.0, y)) * (1 - smoothstep(0.2, 0.42, steep));
        if (roll >= p * share || blocked(x, z, 0.8)) continue;
        put('grass', x, y, z, yaw, size, size * (0.8 + 0.45 * rnd()), size, lean, lean * 0.6, steep, random, tone * 0.6 + moist * 0.4);
      }
    }
  }

  // ---------------------------------------------------------------- shrubs
  {
    const cell = 4;
    const n = Math.floor((2 * half) / cell);
    const share = TIER_SHARE.shrub[tier];
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const rnd = cellRandom(ix, iz, 23);
        const x = -half + (ix + rnd()) * cell;
        const z = -half + (iz + rnd()) * cell;
        const roll = rnd();
        const yaw = rnd() * TAU;
        const size = 0.85 + rnd() * 0.85;
        const tone = rnd();
        const random = rnd();
        const flat = 0.7 + rnd() * 0.4;
        const patch = smoothstep(0.4, 0.66, noise.fbm(x * 0.03 + 11.3, z * 0.03 + 2.9, { octaves: 3 }));
        const reach = (0.25 + 0.75 * patch) * (0.4 + 0.6 * moisture(x, z));
        if (roll >= Math.min(1, 1.2 * reach) * share) continue;
        const y = getTerrainHeight(x, z);
        if (y < -2.6 || y > 10) continue;
        const steep = steepness(getTerrainHeight, x, z);
        const p = Math.min(1, 1.2 * reach) * (1 - smoothstep(5.5, 10, y)) * (1 - smoothstep(0.25, 0.5, steep));
        if (roll >= p * share || blocked(x, z, 1.2)) continue;
        put('shrub', x, y, z, yaw, size, size * flat, size, 0, 0, steep, random, tone);
      }
    }
  }

  // ---------------------------------------------------------------- pebbles and stones (a cluster at every lucky spot)
  {
    const cell = 3.5;
    const n = Math.floor((2 * half) / cell);
    const share = TIER_SHARE.stone[tier];
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const rnd = cellRandom(ix, iz, 37);
        const cx = -half + (ix + rnd()) * cell;
        const cz = -half + (iz + rnd()) * cell;
        const roll = rnd();
        const count = rnd();
        const y0 = getTerrainHeight(cx, cz);
        const steep = steepness(getTerrainHeight, cx, cz);
        const scree = smoothstep(0.1, 0.36, steep);
        const high = smoothstep(5, 12, y0);
        const p = 0.12 + 0.45 * scree + 0.18 * high;
        if (roll >= p * share || padWeight(cx, cz) > 0.3) continue;
        const g = sampleGroundMap(map, cx, cz);
        if (g.road > 0.3 || g.worn > 0.8) continue;
        const inCluster = 1 + Math.floor(count * (1.6 + 3.2 * scree));
        for (let k = 0; k < inCluster; k++) {
          const x = cx + (rnd() - 0.5) * 1.4;
          const z = cz + (rnd() - 0.5) * 1.4;
          const radius = 0.05 * Math.exp(rnd() * Math.log(4.5)) * (1 + 0.7 * scree); // 5 cm .. 22 cm (more on scree)
          const yaw = rnd() * TAU;
          const squash = 0.6 + rnd() * 0.4;
          const sx = radius * (0.8 + rnd() * 0.5);
          const sz = radius * (0.8 + rnd() * 0.5);
          const pitch = (rnd() - 0.5) * 0.7;
          const roll2 = (rnd() - 0.5) * 0.7;
          const tone = rnd();
          const random = rnd();
          if (Math.abs(x) > half || Math.abs(z) > half || blocked(x, z, 0.3, 0.3, 0.8)) continue;
          const y = getTerrainHeight(x, z);
          put(radius < 0.16 ? 'pebble' : 'stone', x, y - radius * (0.1 + 0.9 * Math.min(steep, 0.6) * 0.5), z, yaw, sx, radius * squash, sz, pitch, roll2, steep, random, tone);
        }
      }
    }
  }

  // ---------------------------------------------------------------- boulders on the land beyond the border (and stones among them)
  {
    const cell = 10;
    const reach = 125; // metres beyond the border
    const lo = -MAP_HALF_SIZE - reach;
    const n = Math.floor((2 * (MAP_HALF_SIZE + reach)) / cell);
    const share = TIER_SHARE.boulder[tier];
    const stoneShare = TIER_SHARE.stone[tier];
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const rnd = cellRandom(ix, iz, 53);
        const x = lo + (ix + rnd()) * cell;
        const z = lo + (iz + rnd()) * cell;
        const roll = rnd();
        const d = outsideSector(x, z);
        if (d < 3.5 || d > reach) continue;
        const y = farTerrainHeight(x, z);
        const steep = steepness(farTerrainHeight, x, z);
        const p = (0.1 + 0.55 * smoothstep(0.12, 0.45, steep)) * (1 - smoothstep(50, 125, d));
        const radius = 0.7 * Math.exp(rnd() * Math.log(3.6)) * (1 + 0.3 * steep); // 0.7 m .. 2.5 m
        const yaw = rnd() * TAU;
        const squash = 0.65 + rnd() * 0.45;
        const sx = radius * (0.9 + rnd() * 0.4);
        const sz = radius * (0.9 + rnd() * 0.4);
        const pitch = (rnd() - 0.5) * 0.5;
        const roll2 = (rnd() - 0.5) * 0.5;
        const tone = rnd();
        const random = rnd();
        const satellites = 2 + Math.floor(rnd() * 4);
        const around = [];
        for (let k = 0; k < satellites; k++) around.push([rnd() * TAU, 0.8 + rnd() * 1.4, rnd(), rnd(), rnd()]);
        if (roll >= p * share || d < Math.max(sx, sz) + 1) continue; // a big rock never leans into the playable square
        put('boulder', x, y - radius * (0.16 + 0.5 * Math.min(steep, 0.7)), z, yaw, sx, radius * squash, sz, pitch, roll2, steep, random, tone);
        for (const [angle, far, sizeRoll, tilt, toneRoll] of around) {
          if (sizeRoll > stoneShare) continue;
          const sxp = x + Math.cos(angle) * radius * far;
          const szp = z + Math.sin(angle) * radius * far;
          if (outsideSector(sxp, szp) < 0.5) continue; // loose stones too stay out of the playable square
          const r = 0.12 + 0.3 * sizeRoll;
          put('rubble', sxp, farTerrainHeight(sxp, szp) - r * 0.2, szp, angle * 3, r, r * 0.7, r * 1.1, (tilt - 0.5) * 0.6, 0, steep, sizeRoll, toneRoll);
        }
      }
    }
  }

  const chunks = [];
  const order = [...lists.values()].sort((a, b) => (a.grid === b.grid ? a.index - b.index : a.grid < b.grid ? -1 : 1));
  for (const entry of order) {
    const grid = GRIDS[entry.grid];
    const cx = entry.index % grid.count;
    const cz = Math.floor(entry.index / grid.count);
    const out = {
      grid: entry.grid, index: entry.index, cx, cz,
      x: grid.min + (cx + 0.5) * grid.size, z: grid.min + (cz + 0.5) * grid.size, radius: grid.size * Math.SQRT1_2
    };
    for (const kind of KINDS) out[kind] = entry.kinds[kind].length ? Float32Array.from(entry.kinds[kind]) : null;
    chunks.push(out);
  }
  return { chunks, counts };
}
