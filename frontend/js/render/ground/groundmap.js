// The "worn ground" map: one small picture of the whole battlefield that tells the ground shader where people have been.
// RGBA bytes, one texel about half a metre (a quarter on high):
//   R  worn   bare, trampled earth: the cover sites, the yards, the shoulders of the roads
//   G  road   a strip of packed gravel (the road and the tracks)
//   B  lane   metres from the middle of the nearest road or track that has wheel ruts (0 .. LANE_MAX; LANE_MAX = none near).
//             A distance, not a picture of the ruts: the ruts are thinner than a texel, so the shader draws them from this.
//   A  stain  oil and soot: dark patches where vehicles wait
// Pure arithmetic (no 3D engine), so it is tested in Node. Looks only: nothing in the game reads it.
import { PADS, VEHICLE_SPAWNS, MAP_HALF_SIZE } from '../../shared/world.js';
import { createNoise, smoothstep } from '../proctex.js';
import { ROADS, ROAD_KINDS, YARDS, sampleSpline } from './layout.js';

export const MAP_MARGIN = 4; // metres of map beyond the playable sector
export const MAP_HALF = MAP_HALF_SIZE + MAP_MARGIN;
export const LANE_MAX = 2.55; // the B channel reads 1 cm per step

const smooth01 = (t) => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** The weight of a flat rectangle's soft edge: 1 on it, 0 `blend` metres away. Same formula as shared/world.js (padWeight). */
export function rectWeight(x, z, cx, cz, hx, hz, blend) {
  const dx = Math.max(0, Math.abs(x - cx) - hx);
  const dz = Math.max(0, Math.abs(z - cz) - hz);
  const d = Math.hypot(dx, dz);
  return d >= blend ? 0 : smooth01(1 - d / blend);
}

/**
 * @param size  texels per side (power of two)
 * @returns { data: Uint8Array(size*size*4), size, half } (texel (i, j) is at x = -half + (i + 0.5) * 2 * half / size, same for z with j)
 */
export function buildGroundMap({ size = 512, seed = 5 } = {}) {
  const half = MAP_HALF;
  const span = half * 2;
  const texel = span / size;
  const noise = createNoise(seed);
  const worn = new Float32Array(size * size);
  const road = new Float32Array(size * size);
  const lane = new Float32Array(size * size).fill(LANE_MAX);
  const stain = new Float32Array(size * size);

  const toIndex = (v) => (v + half) / texel - 0.5; // world -> texel coordinate
  const worldX = (i) => -half + (i + 0.5) * texel;
  const range = (lo, hi) => [Math.max(0, Math.floor(toIndex(lo))), Math.min(size - 1, Math.ceil(toIndex(hi)))];

  // --- rectangles: cover-site pads, yards -------------------------------------------------
  const rects = [
    ...PADS.map((p) => ({ x: p.x, z: p.z, hx: p.hx, hz: p.hz, blend: p.blend, wear: 1 })),
    ...YARDS
  ];
  for (const r of rects) {
    const [i0, i1] = range(r.x - r.hx - r.blend, r.x + r.hx + r.blend);
    const [j0, j1] = range(r.z - r.hz - r.blend, r.z + r.hz + r.blend);
    for (let j = j0; j <= j1; j++) {
      const z = worldX(j);
      for (let i = i0; i <= i1; i++) {
        const w = rectWeight(worldX(i), z, r.x, r.z, r.hx, r.hz, r.blend) * r.wear;
        const k = j * size + i;
        if (w > worn[k]) worn[k] = w;
      }
    }
  }

  // --- roads and tracks: distance to the nearest piece of the polyline ---------------------------
  const best = new Float32Array(size * size).fill(Infinity);
  const along = new Float32Array(size * size); // metres from the start of the road, at the nearest point
  for (const r of ROADS) {
    const kind = ROAD_KINDS[r.kind];
    const pts = sampleSpline(r.points, 0.4);
    const reach = kind.width * 1.6 + 1;
    let run = 0;
    const lens = [0];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let s = 0; s < pts.length; s++) {
      if (s > 0) {
        run += Math.hypot(pts[s][0] - pts[s - 1][0], pts[s][1] - pts[s - 1][1]);
        lens.push(run);
      }
      minX = Math.min(minX, pts[s][0]);
      maxX = Math.max(maxX, pts[s][0]);
      minZ = Math.min(minZ, pts[s][1]);
      maxZ = Math.max(maxZ, pts[s][1]);
    }
    const ends = run;
    const [bi0, bi1] = range(minX - reach, maxX + reach);
    const [bj0, bj1] = range(minZ - reach, maxZ + reach);
    for (let j = bj0; j <= bj1; j++) best.fill(Infinity, j * size + bi0, j * size + bi1 + 1);
    for (let s = 1; s < pts.length; s++) {
      const [ax, az] = pts[s - 1];
      const [bx, bz] = pts[s];
      const [i0, i1] = range(Math.min(ax, bx) - reach, Math.max(ax, bx) + reach);
      const [j0, j1] = range(Math.min(az, bz) - reach, Math.max(az, bz) + reach);
      const sx = bx - ax;
      const sz = bz - az;
      const sl = sx * sx + sz * sz || 1;
      for (let j = j0; j <= j1; j++) {
        const pz = worldX(j);
        for (let i = i0; i <= i1; i++) {
          const px = worldX(i);
          const u = Math.max(0, Math.min(1, ((px - ax) * sx + (pz - az) * sz) / sl));
          const d = Math.hypot(px - (ax + sx * u), pz - (az + sz * u));
          const k = j * size + i;
          if (d < best[k]) {
            best[k] = d;
            along[k] = lens[s - 1] + (lens[s] - lens[s - 1]) * u;
          }
        }
      }
    }
    // turn the distances into the three channels
    const hw = kind.width / 2;
    for (let j = bj0; j <= bj1; j++) {
      const z = worldX(j);
      for (let i = bi0; i <= bi1; i++) {
        const k = j * size + i;
        const d = best[k];
        if (d === Infinity || d > reach) continue;
        const x = worldX(i);
        // a ragged edge: the strip wanders by a few decimetres
        const wob = (noise.fbm(x * 0.35, z * 0.35, { octaves: 3 }) - 0.5) * 0.9 * (r.kind === 'path' ? 0.6 : 1);
        const dd = d + wob * 0.5;
        // the strip fades in and out at the ends of a road
        const taper = smooth01(Math.min(along[k], ends - along[k]) / 4);
        const core = (1 - smoothstep(hw * 0.72, hw * 1.05, dd)) * (0.3 + 0.7 * taper);
        if (core > road[k]) road[k] = core;
        const shoulder = (1 - smoothstep(hw, hw * 2.6, dd)) * kind.wear * (0.5 + 0.5 * taper);
        if (shoulder > worn[k]) worn[k] = shoulder;
        if (kind.ruts > 0 && d < lane[k]) lane[k] = d;
      }
    }
  }

  // --- oil and soot where vehicles wait --------------------------------------------------------
  for (const v of VEHICLE_SPAWNS) {
    const reach = 4;
    const [i0, i1] = range(v.x - reach, v.x + reach);
    const [j0, j1] = range(v.z - reach, v.z + reach);
    for (let j = j0; j <= j1; j++) {
      const z = worldX(j);
      for (let i = i0; i <= i1; i++) {
        const x = worldX(i);
        const d = Math.hypot(x - v.x, z - v.z);
        const lump = noise.fbm(x * 0.9 + 11, z * 0.9 + 3, { octaves: 3 });
        const s = (1 - smoothstep(0.9, 2.9, d + (lump - 0.5) * 2.4)) * (0.55 + 0.45 * lump);
        const k = j * size + i;
        if (s > stain[k]) stain[k] = s;
      }
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let k = 0; k < size * size; k++) {
    data[k * 4] = Math.round(Math.min(1, worn[k]) * 255);
    data[k * 4 + 1] = Math.round(Math.min(1, road[k]) * 255);
    data[k * 4 + 2] = Math.round(Math.min(1, lane[k] / LANE_MAX) * 255);
    data[k * 4 + 3] = Math.round(Math.min(1, stain[k]) * 255);
  }
  return { data, size, half };
}

/** The map at a world position (bilinear), as { worn, road, stain } in 0..1 and lane in metres (LANE_MAX: no road). Outside the map: worn, road, stain 0 and lane 0. */
export function sampleGroundMap(map, x, z) {
  const { data, size, half } = map;
  const texel = (half * 2) / size;
  const u = (x + half) / texel - 0.5;
  const v = (z + half) / texel - 0.5;
  if (u < -0.5 || v < -0.5 || u > size - 0.5 || v > size - 0.5) return { worn: 0, road: 0, lane: 0, stain: 0 };
  const i0 = Math.max(0, Math.min(size - 1, Math.floor(u)));
  const j0 = Math.max(0, Math.min(size - 1, Math.floor(v)));
  const i1 = Math.min(size - 1, i0 + 1);
  const j1 = Math.min(size - 1, j0 + 1);
  const fu = Math.max(0, Math.min(1, u - i0));
  const fv = Math.max(0, Math.min(1, v - j0));
  const at = (i, j, c) => data[(j * size + i) * 4 + c] / 255;
  const out = [];
  for (let c = 0; c < 4; c++) {
    const a = at(i0, j0, c) * (1 - fu) + at(i1, j0, c) * fu;
    const b = at(i0, j1, c) * (1 - fu) + at(i1, j1, c) * fu;
    out.push(a * (1 - fv) + b * fv);
  }
  return { worn: out[0], road: out[1], lane: out[2] * LANE_MAX, stain: out[3] };
}

const mapCache = new Map();
/** The map of the whole battlefield, made once per page and size and shared (the ground paints from it, the plants keep off the roads by it). */
export function cachedGroundMap(size) {
  if (!mapCache.has(size)) mapCache.set(size, buildGroundMap({ size }));
  return mapCache.get(size);
}
