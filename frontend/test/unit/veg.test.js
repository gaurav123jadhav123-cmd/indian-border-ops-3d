// Ground cover: tufts of grass, shrubs, pebbles, stones and boulders. Plain arithmetic (no 3D engine), so it runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { grassClump, rockShape, shrubBush } from '../../js/render/veg/geometry.js';
import { GRIDS, KINDS, STRIDE, TIER_SHARE, moisture, planVegetation } from '../../js/render/veg/layout.js';
import { ROCK_TONE, VEG_TIERS, cellShown, instanceTint, keepShare, keptCount } from '../../js/render/veg/tiers.js';
import { buildGroups, layersOf, shapeFor, sortedByRandom } from '../../js/render/veg/build.js';
import * as VEG_SHADER from '../../js/render/veg/shader.js';
import * as GROUND_SHADER from '../../js/render/ground/shader.js';
import { buildGroundMap, sampleGroundMap } from '../../js/render/ground/groundmap.js';
import { farTerrainHeight, outsideSector } from '../../js/render/ground/far.js';
import { MAP_HALF_SIZE, SOLID_OBSTACLES, getTerrainHeight, padWeight } from '../../js/shared/world.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const riverZ = (x) => Math.sin(x * 0.03) * 14;
const unitLength = (a, i) => Math.hypot(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);

// ---------------------------------------------------------------------------------------------------------------- shapes
function checkShape(shape, label) {
  const n = shape.vertexCount;
  assert.ok(n > 0 && n <= 65535, `${label}: ${n} vertices`);
  assert.equal(shape.position.length, n * 3);
  assert.equal(shape.normal.length, n * 3);
  assert.equal(shape.color.length, n * 3);
  assert.ok(shape.index instanceof Uint16Array);
  assert.equal(shape.index.length % 3, 0);
  for (const i of shape.index) assert.ok(i < n, `${label}: index ${i} out of range`);
  for (const v of [...shape.position, ...shape.normal, ...shape.color]) assert.ok(Number.isFinite(v), `${label}: not a number`);
  for (let i = 0; i < n; i++) assert.ok(Math.abs(unitLength(shape.normal, i) - 1) < 1e-4, `${label}: normal ${i} is not a unit vector`);
  for (const c of shape.color) assert.ok(c >= 0 && c < 1.2, `${label}: colour ${c}`);
}

const bounds = (shape) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < shape.vertexCount; i++) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], shape.position[i * 3 + a]);
      hi[a] = Math.max(hi[a], shape.position[i * 3 + a]);
    }
  }
  return { lo, hi };
};

test('a grass tuft: the right number of triangles, standing on the ground, deterministic', () => {
  for (const [blades, curved] of [[12, 2], [16, 4], [20, 6], [7, 0], [1, 0], [3, 3]]) {
    const g = grassClump({ blades, curved });
    checkShape(g, `grass ${blades}/${curved}`);
    assert.equal(g.index.length / 3, curved * 3 + (blades - curved), `triangles of ${blades}/${curved}`);
    const { lo, hi } = bounds(g);
    assert.ok(Math.abs(lo[1]) < 1e-9, 'the feet of the blades are on the ground');
    assert.ok(hi[1] > 0.2 && hi[1] < 0.75, `a tuft stands ${hi[1]} m tall at scale 1`);
    assert.ok(Math.max(Math.abs(lo[0]), Math.abs(hi[0]), Math.abs(lo[2]), Math.abs(hi[2])) < 0.9, 'a tuft is no wider than a metre or so');
  }
  const a = grassClump({ blades: 16, curved: 4, seed: 3 });
  const b = grassClump({ blades: 16, curved: 4, seed: 3 });
  assert.deepEqual(a.position, b.position);
  assert.deepEqual(a.color, b.color);
  assert.notDeepEqual(a.position, grassClump({ blades: 16, curved: 4, seed: 4 }).position);
  // the simple far version is wider per blade
  const thin = bounds(grassClump({ blades: 6, curved: 0, wide: 1 }));
  const wide = bounds(grassClump({ blades: 6, curved: 0, wide: 1.6 }));
  assert.ok(wide.hi[0] - wide.lo[0] >= thin.hi[0] - thin.lo[0] - 1e-9);
});

test('grass colour runs from a dark foot to a pale tip, and the normals point mostly up (a blade is lit from either side)', () => {
  const g = grassClump({ blades: 16, curved: 4 });
  let footLum = 0;
  let footN = 0;
  let tipLum = 0;
  let tipN = 0;
  for (let i = 0; i < g.vertexCount; i++) {
    const lum = g.color[i * 3] + g.color[i * 3 + 1] + g.color[i * 3 + 2];
    if (g.position[i * 3 + 1] < 0.01) { footLum += lum; footN += 1; }
    if (g.position[i * 3 + 1] > 0.3) { tipLum += lum; tipN += 1; }
    assert.ok(g.normal[i * 3 + 1] > 0.9, 'grass normals point up');
  }
  assert.ok(footN > 0 && tipN > 0);
  assert.ok(tipLum / tipN > (footLum / footN) * 1.5, 'the tips are much lighter than the feet');
});

test('a shrub: two triangles a leaf, a low mound', () => {
  for (const leaves of [14, 20, 28]) {
    const s = shrubBush({ leaves });
    checkShape(s, `shrub ${leaves}`);
    assert.equal(s.index.length / 3, leaves * 2);
    const { lo, hi } = bounds(s);
    assert.ok(lo[1] > -0.05 && lo[1] < 0.2, `the shrub starts at the ground: ${lo[1]}`);
    assert.ok(hi[1] > 0.3 && hi[1] < 1.0, `the shrub is ${hi[1]} m tall at scale 1`);
    assert.ok(hi[0] - lo[0] > 0.5 && hi[0] - lo[0] < 1.6, `the shrub is ${hi[0] - lo[0]} m wide`);
  }
  assert.deepEqual(shrubBush({ leaves: 20, seed: 5 }).position, shrubBush({ leaves: 20, seed: 5 }).position);
});

test('a stone: 20, 80 or 320 faces, sunk into the ground, lighter on top, deterministic', () => {
  for (const [detail, faces] of [[0, 20], [1, 80], [2, 320]]) {
    for (const facet of [0, 0.5, 1]) {
      const r = rockShape({ detail, facet });
      checkShape(r, `rock ${detail}/${facet}`);
      assert.equal(r.index.length / 3, faces);
      assert.equal(r.vertexCount, faces * 3, 'every face has corners of its own');
    }
    const r = rockShape({ detail });
    const { lo, hi } = bounds(r);
    assert.ok(lo[1] > -0.6 && lo[1] < 0.05, `the bottom of a stone is ${lo[1]}`);
    assert.ok(hi[1] > 0.6 && hi[1] < 1.4, `the top of a stone is ${hi[1]}`);
    assert.ok(hi[0] - lo[0] > 1.2 && hi[0] - lo[0] < 3.2);
  }
  const r = rockShape({ detail: 1 });
  let top = 0;
  let topN = 0;
  let under = 0;
  let underN = 0;
  for (let i = 0; i < r.vertexCount; i++) {
    const lum = r.color[i * 3] + r.color[i * 3 + 1] + r.color[i * 3 + 2];
    if (r.normal[i * 3 + 1] > 0.5) { top += lum; topN += 1; }
    if (r.normal[i * 3 + 1] < -0.3) { under += lum; underN += 1; }
  }
  assert.ok(topN > 0 && underN > 0);
  assert.ok(top / topN > (under / underN) * 1.3, 'lit tops are lighter than undersides');
  assert.deepEqual(rockShape({ detail: 1, seed: 9 }).position, rockShape({ detail: 1, seed: 9 }).position);
  assert.notDeepEqual(rockShape({ detail: 1, seed: 9 }).position, rockShape({ detail: 1, seed: 10 }).position);
});

test('stone facets: 1 is flat faces, 0 is smooth', () => {
  const sameInFace = (r, tri) => {
    const [a, b, c] = [r.index[tri * 3], r.index[tri * 3 + 1], r.index[tri * 3 + 2]];
    const dot = (p, q) => r.normal[p * 3] * r.normal[q * 3] + r.normal[p * 3 + 1] * r.normal[q * 3 + 1] + r.normal[p * 3 + 2] * r.normal[q * 3 + 2];
    return Math.min(dot(a, b), dot(b, c), dot(a, c));
  };
  const flat = rockShape({ detail: 1, facet: 1 });
  const smooth = rockShape({ detail: 1, facet: 0 });
  let worstFlat = 1;
  let worstSmooth = 1;
  for (let t = 0; t < 80; t++) {
    worstFlat = Math.min(worstFlat, sameInFace(flat, t));
    worstSmooth = Math.min(worstSmooth, sameInFace(smooth, t));
  }
  assert.ok(worstFlat > 0.9999, 'with facet 1 the three corners of a face share one normal');
  assert.ok(worstSmooth < 0.99, 'with facet 0 the corners of a face have different normals');
});

// ---------------------------------------------------------------------------------------------------------------- the plan
const MAP = buildGroundMap({ size: 512 });
const PLANS = [0, 1, 2].map((tier) => planVegetation({ tier, map: MAP }));

/** Every planted thing of a kind in a plan as { x, y, z, ... } (all chunks). */
function items(plan, kind) {
  const out = [];
  for (const chunk of plan.chunks) {
    const d = chunk[kind];
    if (!d) continue;
    for (let i = 0; i < d.length; i += STRIDE) {
      out.push({ x: d[i], y: d[i + 1], z: d[i + 2], yaw: d[i + 3], sx: d[i + 4], sy: d[i + 5], sz: d[i + 6], steep: d[i + 9], random: d[i + 10], tone: d[i + 11], chunk });
    }
  }
  return out;
}

test('the plan: every number is finite, whole planted things, counts match', () => {
  for (const plan of PLANS) {
    for (const chunk of plan.chunks) {
      for (const kind of KINDS) {
        const d = chunk[kind];
        if (!d) continue;
        assert.ok(d instanceof Float32Array);
        assert.equal(d.length % STRIDE, 0);
        assert.ok(d.length > 0);
        for (const v of d) assert.ok(Number.isFinite(v));
      }
    }
    for (const kind of KINDS) assert.equal(items(plan, kind).length, plan.counts[kind], `count of ${kind}`);
  }
});

test('the plan is the same every time', () => {
  const again = planVegetation({ tier: 2, map: MAP });
  assert.deepEqual(again.counts, PLANS[2].counts);
  assert.equal(again.chunks.length, PLANS[2].chunks.length);
  for (let i = 0; i < again.chunks.length; i++) {
    for (const kind of KINDS) assert.deepEqual(again.chunks[i][kind], PLANS[2].chunks[i][kind]);
  }
});

test('a better tier plants MORE, never different: low is inside medium is inside high', () => {
  for (const kind of ['grass', 'shrub', 'stone', 'boulder']) {
    for (const t of [0, 1]) {
      assert.ok(PLANS[t].counts[kind] < PLANS[t + 1].counts[kind], `${kind}: tier ${t} has ${PLANS[t].counts[kind]}, tier ${t + 1} has ${PLANS[t + 1].counts[kind]}`);
    }
  }
  for (const kind of ['grass', 'shrub', 'stone', 'pebble', 'boulder', 'rubble']) {
    const key = (p) => `${p.x.toFixed(4)},${p.z.toFixed(4)}`;
    const high = new Set(items(PLANS[2], kind).map(key));
    const medium = new Set(items(PLANS[1], kind).map(key));
    for (const p of items(PLANS[0], kind)) assert.ok(medium.has(key(p)), `${kind} at ${key(p)} of the low plan is missing in medium`);
    for (const p of items(PLANS[1], kind)) assert.ok(high.has(key(p)), `${kind} at ${key(p)} of the medium plan is missing in high`);
  }
});

test('the shares per tier grow and stay below 1', () => {
  for (const kind of Object.keys(TIER_SHARE)) {
    const s = TIER_SHARE[kind];
    assert.equal(s.length, 3);
    assert.ok(s[0] < s[1] && s[1] < s[2] && s[2] <= 1, kind);
  }
});

test('grass and shrubs grow on the playable ground, on the true height, never steeper than a hillside tuft can stand', () => {
  for (const plan of PLANS) {
    for (const p of items(plan, 'grass')) {
      assert.ok(Math.abs(p.x) < MAP_HALF_SIZE && Math.abs(p.z) < MAP_HALF_SIZE);
      assert.ok(Math.abs(p.y - getTerrainHeight(p.x, p.z)) < 1e-3, 'a tuft stands on the ground');
      assert.ok(p.y > -2.6 && p.y < 9.5, `a tuft at ${p.y} m`);
      assert.ok(p.steep < 0.43, `a tuft on a slope of ${p.steep}`);
    }
    for (const p of items(plan, 'shrub')) {
      assert.ok(Math.abs(p.x) < MAP_HALF_SIZE && Math.abs(p.z) < MAP_HALF_SIZE);
      assert.ok(Math.abs(p.y - getTerrainHeight(p.x, p.z)) < 1e-3);
      assert.ok(p.y > -2.6 && p.y < 10);
      assert.ok(p.steep < 0.5);
    }
  }
});

test('nothing grows on roads, tracks, yards, oil stains, cover-site ground or inside buildings', () => {
  const inside = (p, margin) => SOLID_OBSTACLES.find((b) => p.x > b.minX - margin && p.x < b.maxX + margin && p.z > b.minZ - margin && p.z < b.maxZ + margin);
  for (const [kind, margin] of [['grass', 0.75], ['shrub', 1.15]]) {
    for (const p of items(PLANS[2], kind)) {
      const g = sampleGroundMap(MAP, p.x, p.z);
      assert.ok(g.road <= 0.1201 && g.worn <= 0.3501 && g.stain <= 0.0801, `${kind} at ${p.x}, ${p.z}: ${JSON.stringify(g)}`);
      assert.ok(padWeight(p.x, p.z) <= 0.1201, `${kind} on a pad at ${p.x}, ${p.z}`);
      assert.ok(!inside(p, margin), `${kind} in a building at ${p.x}, ${p.z}`);
    }
  }
  for (const kind of ['pebble', 'stone']) {
    for (const p of items(PLANS[2], kind)) {
      assert.ok(Math.abs(p.x) < MAP_HALF_SIZE && Math.abs(p.z) < MAP_HALF_SIZE);
      const g = sampleGroundMap(MAP, p.x, p.z);
      assert.ok(g.road <= 0.3001 && g.worn <= 0.8001, `${kind} on a road at ${p.x}, ${p.z}`);
      assert.ok(padWeight(p.x, p.z) <= 0.1201);
      assert.ok(!inside(p, 0.25), `${kind} in a building at ${p.x}, ${p.z}`);
    }
  }
});

test('stones are small, and sit in the ground', () => {
  for (const p of items(PLANS[2], 'pebble')) {
    assert.ok(p.sy < 0.2 && p.sx < 0.25 && p.sz < 0.25, 'a pebble');
    assert.ok(p.y <= getTerrainHeight(p.x, p.z) + 1e-3, 'a pebble never floats');
    assert.ok(p.y > getTerrainHeight(p.x, p.z) - 0.2);
  }
  for (const p of items(PLANS[2], 'stone')) {
    assert.ok(p.sy < 0.4 && p.sx < 0.52 && p.sz < 0.52, 'a stone is under 40 cm high: nobody could mistake it for cover');
    assert.ok(p.y <= getTerrainHeight(p.x, p.z) + 1e-3);
    assert.ok(p.y > getTerrainHeight(p.x, p.z) - 0.3);
  }
});

test('boulders and loose rock lie only on the land beyond the border, never in the playable square', () => {
  for (const plan of PLANS) {
    const boulders = items(plan, 'boulder');
    const rubble = items(plan, 'rubble');
    assert.ok(boulders.length > 30 && rubble.length > 50);
    for (const p of boulders) {
      const d = outsideSector(p.x, p.z);
      assert.ok(d >= 3.5 && d <= 125.01, `a boulder ${d} m beyond the border`);
      assert.ok(p.sx > 0.5 && p.sx < 3.6 && p.sz > 0.5 && p.sz < 3.6, 'a boulder is 1-5 m wide');
      const sink = farTerrainHeight(p.x, p.z) - p.y;
      assert.ok(sink > 0 && sink < 2.2, `a boulder sunk ${sink} m`);
    }
    for (const p of rubble) {
      assert.ok(outsideSector(p.x, p.z) >= 0.49, 'loose stones stay out of the playable square too');
      assert.ok(p.sx < 0.8 && p.sz < 0.8);
    }
  }
});

test('the chunks hold what they say they hold', () => {
  for (const chunk of PLANS[2].chunks) {
    const grid = GRIDS[chunk.grid];
    assert.ok(grid, chunk.grid);
    assert.equal(chunk.cx, chunk.index % grid.count);
    assert.equal(chunk.cz, Math.floor(chunk.index / grid.count));
    assert.equal(chunk.x, grid.min + (chunk.cx + 0.5) * grid.size);
    assert.equal(chunk.z, grid.min + (chunk.cz + 0.5) * grid.size);
    assert.ok(Math.abs(chunk.radius - grid.size * Math.SQRT1_2) < 1e-9);
    for (const kind of KINDS) {
      const d = chunk[kind];
      if (!d) continue;
      for (let i = 0; i < d.length; i += STRIDE) {
        // things on the very edge of the world sit in the last chunk of their row, so allow what lies beyond it
        const dist = Math.hypot(d[i] - chunk.x, d[i + 2] - chunk.z);
        const edge = chunk.cx === 0 || chunk.cz === 0 || chunk.cx === grid.count - 1 || chunk.cz === grid.count - 1;
        assert.ok(edge || dist <= chunk.radius + 1e-3, `${kind} ${dist} m from the middle of a chunk of radius ${chunk.radius}`);
      }
    }
  }
  const grassGrid = GRIDS.tuft;
  for (const chunk of PLANS[2].chunks.filter((c) => c.grid === 'tuft')) {
    assert.ok(chunk.grass && !chunk.shrub && !chunk.stone && !chunk.boulder, 'the tuft grid holds grass only');
    assert.ok(grassGrid.size < GRIDS.near.size);
  }
  for (const chunk of PLANS[2].chunks.filter((c) => c.grid === 'far')) assert.ok(!chunk.grass && !chunk.shrub && !chunk.stone && !chunk.pebble);
});

test('the numbers stay reasonable (memory, loading time)', () => {
  const high = PLANS[2].counts;
  assert.ok(high.grass < 24000, `grass ${high.grass}`);
  assert.ok(high.shrub < 1200, `shrub ${high.shrub}`);
  assert.ok(high.pebble + high.stone < 6500, `stones ${high.pebble + high.stone}`);
  assert.ok(high.boulder < 450 && high.rubble < 1600);
  assert.ok(PLANS[2].chunks.length < 420);
  const t0 = Date.now();
  planVegetation({ tier: 2, map: MAP });
  assert.ok(Date.now() - t0 < 4000, `the plan took ${Date.now() - t0} ms`);
});

test('grass is thick in the river valley and thin on the dry slopes', () => {
  const grass = items(PLANS[2], 'grass');
  let valley = 0;
  let slope = 0;
  for (const p of grass) {
    const d = Math.abs(p.z - riverZ(p.x));
    if (d < 30) valley += 1;
    else if (d > 90) slope += 1;
  }
  // area of each band (a strip 280 m long; the slope band is 2 x 50 m at most within the map): compare per area
  const valleyArea = 60 * 280;
  const slopeArea = 2 * 50 * 280;
  assert.ok(valley / valleyArea > 4 * (slope / slopeArea), `valley ${valley / valleyArea} per m2, slope ${slope / slopeArea} per m2`);
  assert.ok(moisture(0, riverZ(0)) > 0.99 && moisture(0, 120) < 0.05);
});

// ---------------------------------------------------------------------------------------------------------------- tiers and tints
test('the tiers: more detail and a longer reach as the quality goes up', () => {
  assert.equal(VEG_TIERS.length, 3);
  for (const kind of KINDS) {
    for (let t = 0; t < 3; t++) {
      const [a, b] = VEG_TIERS[t][kind].fade;
      assert.ok(a > 0 && b > a, `${kind} fade ${a}..${b}`);
      if (t > 0) {
        assert.ok(a >= VEG_TIERS[t - 1][kind].fade[0] && b >= VEG_TIERS[t - 1][kind].fade[1], `${kind} reaches farther at a better tier`);
      }
    }
  }
  for (let t = 0; t < 3; t++) {
    const g = VEG_TIERS[t].grass;
    assert.ok(g.farBlades < g.blades && g.curved < g.blades);
    assert.ok(g.lod > 5 && g.lod < g.fade[0], 'the full tuft lasts a good way, but ends before the fading begins');
  }
  assert.deepEqual(VEG_TIERS.map((t) => t.castShadows), [false, false, true]);
});

test('the colour of a thing: reasonable, greener when moist, from grey to rust for stones', () => {
  for (const kind of KINDS) {
    for (const tone of [0, 0.25, 0.5, 0.75, 1]) {
      for (const random of [0, 0.5, 1]) {
        const c = instanceTint(kind, tone, random);
        assert.equal(c.length, 3);
        for (const v of c) assert.ok(v > 0.45 && v < 1.4, `${kind} ${tone}: ${c}`);
      }
    }
  }
  const dry = instanceTint('grass', 0, 0.5);
  const moist = instanceTint('grass', 1, 0.5);
  assert.ok(moist[1] / moist[0] > dry[1] / dry[0] * 1.3, 'moist grass is greener than dry grass');
  const rust = instanceTint('stone', 1, 0.5);
  const slate = instanceTint('stone', 0, 0.5);
  assert.ok(rust[0] / rust[2] > slate[0] / slate[2] * 1.2, 'some stones are warm, some are cool');
  assert.ok(Object.keys(ROCK_TONE).length === 4);
});

test('keepShare and keptCount: the same rule as the vertex shader', () => {
  assert.equal(keepShare(0, 40, 60), 1);
  assert.equal(keepShare(40, 40, 60), 1);
  assert.ok(Math.abs(keepShare(60, 40, 60) - 0.15) < 1e-12);
  assert.ok(Math.abs(keepShare(100, 40, 60) - 0.15) < 1e-12);
  let last = 1;
  for (let d = 0; d <= 70; d += 1) {
    const k = keepShare(d, 40, 60);
    assert.ok(k <= last + 1e-12);
    last = k;
  }
  const randoms = Float32Array.from({ length: 200 }, (_, i) => (i * 0.61803398875) % 1).sort();
  for (const share of [0, 0.15, 0.33, 0.5, 0.999, 1]) {
    assert.equal(keptCount(randoms, share), randoms.filter((r) => r <= share).length, `share ${share}`);
  }
  assert.equal(keptCount(new Float32Array(0), 0.5), 0);
  // the shader keeps a thing if aInfo.y <= 1 - 0.85 * fade: the same test, written the other way round
  assert.ok(VEG_SHADER.VERTEX_MAIN.includes('step(aInfo.y, 1.0 - vegFar * 0.85)'));
  assert.ok(VEG_SHADER.VERTEX_MAIN.includes('smoothstep(uVeg.y, uVeg.z, vegDist)'));
  assert.ok(VEG_SHADER.VERTEX_MAIN.includes('1.0 - smoothstep(0.88, 1.0, vegFar)'));
});

// ---------------------------------------------------------------------------------------------------------------- the pieces
test('every model of every tier is a valid, small mesh', () => {
  for (let tier = 0; tier < 3; tier++) {
    const cfg = VEG_TIERS[tier];
    const tris = {};
    for (const kind of KINDS) {
      for (const layer of layersOf(kind)) {
        const shape = shapeFor(layer.shape, cfg);
        checkShape(shape, `${layer.shape} tier ${tier}`);
        tris[layer.shape] = shape.index.length / 3;
        assert.ok(tris[layer.shape] <= 120, `${layer.shape} has ${tris[layer.shape]} triangles`);
      }
    }
    assert.ok(tris.grassFar < tris.grass, 'the far tuft is cheaper');
    assert.equal(tris.pebble, 20);
  }
  assert.deepEqual(layersOf('grass').map((l) => l.side), [1, 2]);
  assert.deepEqual(layersOf('stone'), [{ shape: 'stone', side: 0 }]);
  assert.throws(() => shapeFor('tree', VEG_TIERS[0]));
});

test('sortedByRandom keeps every plant and orders by the random number', () => {
  const data = new Float32Array(STRIDE * 50);
  for (let i = 0; i < 50; i++) {
    for (let k = 0; k < STRIDE; k++) data[i * STRIDE + k] = i * 100 + k;
    data[i * STRIDE + 10] = ((i * 37) % 50) / 50;
  }
  const sorted = sortedByRandom(data);
  assert.equal(sorted.length, data.length);
  for (let i = 1; i < 50; i++) assert.ok(sorted[i * STRIDE + 10] >= sorted[(i - 1) * STRIDE + 10]);
  const ids = new Set();
  for (let i = 0; i < 50; i++) {
    const id = Math.round(sorted[i * STRIDE] / 100);
    ids.add(id);
    assert.equal(sorted[i * STRIDE + 3], id * 100 + 3, 'the numbers of a plant stay together');
  }
  assert.equal(ids.size, 50);
});

test('buildGroups: every plant of the plan is in exactly one group, sorted, with its meshes', () => {
  for (const tier of [0, 1, 2]) {
    const groups = buildGroups({ plan: PLANS[tier], tier });
    const perKind = Object.fromEntries(KINDS.map((k) => [k, 0]));
    for (const g of groups) {
      assert.equal(g.data.length, g.count * STRIDE);
      assert.equal(g.randoms.length, g.count);
      for (let i = 1; i < g.count; i++) assert.ok(g.randoms[i] >= g.randoms[i - 1]);
      for (let i = 0; i < g.count; i++) assert.equal(g.randoms[i], g.data[i * STRIDE + 10]);
      perKind[g.kind] += g.count;
      assert.equal(g.layers.length, g.kind === 'grass' ? 2 : 1);
      for (const l of g.layers) assert.ok(l.triangles > 0);
    }
    assert.deepEqual(perKind, PLANS[tier].counts);
  }
});

test('cellShown: far chunks draw nothing, thinned chunks draw the first few, the grass models split at the lod distance', () => {
  const randoms = Float32Array.from({ length: 100 }, (_, i) => (i + 0.5) / 100);
  const group = { x: 0, z: 0, radius: 12, randoms, fadeStart: 40, fadeEnd: 60, lod: 20 };
  const at = (dist, side) => cellShown(group, side, dist, 0);
  assert.equal(at(5, 0), 100, 'close: everything');
  assert.equal(at(52, 0), 100, 'the closest thing is still inside the fade start');
  const mid = at(70, 0);
  assert.ok(mid > 15 && mid < 100, `thinned: ${mid}`);
  assert.ok(at(72, 0) <= mid, 'the farther the fewer');
  assert.ok(Math.abs(at(72 - 0.001, 0) - 15) <= 1, 'down to 15 in 100 at the end of the fade');
  assert.equal(at(72, 0), 0, 'at the fade end: nothing');
  assert.equal(at(80, 0), 0, 'beyond the fade end: nothing');
  // the lod split
  assert.equal(at(5, 1), 100, 'a chunk entirely within the lod distance draws the full model');
  assert.equal(at(5, 2), 0, '...and no simple one');
  assert.equal(at(33, 1), 0, 'a chunk entirely beyond it draws the simple model only');
  assert.ok(at(33, 2) > 0);
  assert.ok(at(25, 1) > 0 && at(25, 2) > 0, 'a chunk across the lod distance draws both');
});

// ---------------------------------------------------------------------------------------------------------------- what a view costs
/** Triangles and draw calls the ground cover costs when the camera stands at (x, z) and looks along yaw (a wide screen: 62 degrees either side). */
function viewCost(groups, x, z, yaw) {
  let tris = 0;
  let calls = 0;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  for (const g of groups) {
    const dx = g.x - x;
    const dz = g.z - z;
    const dist = Math.hypot(dx, dz);
    if (dist > g.radius) {
      const angle = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / dist)));
      if (angle > (62 * Math.PI) / 180 + Math.asin(g.radius / dist)) continue;
    }
    for (const layer of g.layers) {
      const shown = cellShown(g, layer.side, x, z);
      if (!shown) continue;
      tris += shown * layer.triangles;
      calls += 1;
    }
  }
  return { tris, calls };
}

// What the ground cover may add to the base scene (the ground, props, sky: 29-45k low, 43-59k medium, 71-87k high triangles) inside the whole budget
// (quality tests: 70k / 140k / 320k triangles, 110 / 170 / 280 draw calls). The worst view of the whole map decides.
const VIEW_LIMITS = [
  { tier: 0, tris: 26000, calls: 50 },
  { tier: 1, tris: 82000, calls: 70 },
  { tier: 2, tris: 215000, calls: 110 }
];

for (const { tier, tris, calls } of VIEW_LIMITS) {
  test(`no view costs the ground cover more than ${tris} triangles and ${calls} draw calls (tier ${tier})`, () => {
    const groups = buildGroups({ plan: PLANS[tier], tier });
    let worst = { tris: 0, calls: 0 };
    let at = null;
    for (let x = -140; x <= 140; x += 20) {
      for (let z = -140; z <= 140; z += 20) {
        for (let k = 0; k < 8; k++) {
          const c = viewCost(groups, x, z, (k * Math.PI) / 4);
          if (c.tris > worst.tris) { worst = { ...worst, tris: c.tris }; at = `${x},${z} yaw ${k}`; }
          worst.calls = Math.max(worst.calls, c.calls);
        }
      }
    }
    // eslint-disable-next-line no-console
    console.log(`  tier ${tier}: worst view ${worst.tris} triangles (at ${at}), most draw calls ${worst.calls}`);
    assert.ok(worst.tris <= tris, `${worst.tris} triangles at ${at}`);
    assert.ok(worst.calls <= calls, `${worst.calls} draw calls`);
  });
}

// ---------------------------------------------------------------------------------------------------------------- the shaders
test('the plants read the same snow and ice rules as the ground (veg/shader.js must follow ground/shader.js)', () => {
  const ground = Object.values(GROUND_SHADER).filter((v) => typeof v === 'string').join('\n');
  const squash = (s) => s.replace(/\s+/g, ' ');
  const g = squash(ground);
  const v = squash(VEG_SHADER.VERTEX_MAIN);
  // the two noise samples and the altitude as the surface feels it
  assert.ok(g.includes('texture2D(tMacro, xz * 0.0109)') && v.includes('texture2D(tMacro, vegBase.xz * 0.0109)'));
  assert.ok(g.includes('texture2D(tMacro, xz * 0.0437 + vec2(0.37, 0.59))') && v.includes('texture2D(tMacro, vegBase.xz * 0.0437 + vec2(0.37, 0.59))'));
  assert.ok(g.includes('float big = mA.r;') && g.includes('float mid = mB.g;') && g.includes('float scrub = mA.b;'));
  assert.ok(g.includes('vGPos.y + (big - 0.5) * 3.4 + (mid - 0.5) * 1.2') && v.includes('vegBase.y + (vegA.r - 0.5) * 3.4 + (vegB.g - 0.5) * 1.2'));
  // ice and snow
  assert.ok(g.includes('(1.0 - smoothstep(uBands.z, uBands.w, hf)) * (1.0 - smoothstep(0.16, 0.34, tanS))'));
  assert.ok(v.includes('(1.0 - smoothstep(uBands.z, uBands.w, vegHf)) * (1.0 - smoothstep(0.16, 0.34, aInfo.x))'));
  assert.ok(g.includes('float snowSlopeLo = 0.30;') && g.includes('float snowSlopeHi = 0.55;'));
  assert.ok(g.includes('smoothstep(snowFrom, snowTo, hf) * (1.0 - smoothstep(snowSlopeLo, snowSlopeHi, tanS + (mid - 0.5) * 0.14))'));
  assert.ok(v.includes('smoothstep(uBands.x, uBands.y, vegHf) * (1.0 - smoothstep(0.30, 0.55, aInfo.x + (vegB.g - 0.5) * 0.14))'));
  // the same lines (one number for both)
  assert.deepEqual([...GROUND_SHADER.BANDS], [9, 12, -2.4, -1.3]);
  const material = fs.readFileSync(path.join(HERE, '../../js/render/ground/material.js'), 'utf8');
  assert.ok(material.includes('new THREE.Vector4(...S.BANDS)'), 'the ground material takes its lines from BANDS');
  const index = fs.readFileSync(path.join(HERE, '../../js/render/veg/index.js'), 'utf8');
  assert.ok(index.includes("import { BANDS } from '../ground/shader.js';") && index.includes('new THREE.Vector4(...BANDS)'), 'the plants take theirs from BANDS too');
});

test('the shader pieces fit the standard three.js shader they are spliced into', () => {
  // the vendored r160 the tests run on
  const three = fs.readFileSync(path.join(HERE, '../vendor/three.module.r160.js'), 'utf8');
  assert.ok(three.includes('normal *= faceDirection;'), 'normal_fragment_begin flips the normal of a back face in this three.js');
  const chunk = 'float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;\n#ifdef DOUBLE_SIDED\n\t\tnormal *= faceDirection;\n\t#endif';
  const one = VEG_SHADER.oneSidedNormal(chunk);
  assert.ok(!one.includes('normal *= faceDirection;') && one.includes('float faceDirection'));
  assert.throws(() => VEG_SHADER.oneSidedNormal('vec3 normal = normalize( vNormal );'), /no longer flips/);
  for (const marker of ['#include <common>', '#include <begin_vertex>', '#include <color_fragment>', '#include <normal_fragment_begin>']) {
    assert.ok(three.includes(marker.replace('#include <', '').replace('>', '')) && three.includes(marker), marker);
  }
});

test('the shader text is well formed: pieces that belong together, every #if closed, braces balanced', () => {
  const parts = { VERTEX_PARS: VEG_SHADER.VERTEX_PARS, VERTEX_MAIN: VEG_SHADER.VERTEX_MAIN, FRAGMENT_PARS: VEG_SHADER.FRAGMENT_PARS, FRAGMENT_GRAIN: VEG_SHADER.FRAGMENT_GRAIN };
  for (const [name, text] of Object.entries(parts)) {
    assert.equal(typeof text, 'string', name);
    const opens = (text.match(/^\s*#if(n?def)?\b/gm) ?? []).length;
    const closes = (text.match(/^\s*#endif\b/gm) ?? []).length;
    assert.equal(opens, closes, `${name}: ${opens} #if against ${closes} #endif`);
    assert.equal((text.match(/\(/g) ?? []).length, (text.match(/\)/g) ?? []).length, `${name}: parentheses`);
    assert.equal((text.match(/\{/g) ?? []).length, (text.match(/\}/g) ?? []).length, `${name}: braces`);
  }
  assert.equal(VEG_SHADER.MARK, 'BOP_VEG');
  for (const name of ['aInfo', 'tMacro', 'uBands', 'uVeg', 'uLod', 'vVegPos']) assert.ok(VEG_SHADER.VERTEX_PARS.includes(name), `the vertex shader declares ${name}`);
  assert.ok(VEG_SHADER.VERTEX_MAIN.includes('transformed *= vegKeep;'));
  assert.ok(VEG_SHADER.VERTEX_MAIN.includes('instanceMatrix[3].xyz'));
  assert.ok(VEG_SHADER.FRAGMENT_PARS.includes('uniform sampler2D tMacro;') && VEG_SHADER.FRAGMENT_PARS.includes('varying vec3 vVegPos;'));
  assert.ok(VEG_SHADER.FRAGMENT_GRAIN.includes('diffuseColor.rgb *='));
  // wind only moves plants; the stones keep still
  const afterPlant = VEG_SHADER.VERTEX_MAIN.slice(VEG_SHADER.VERTEX_MAIN.indexOf('#ifdef VEG_PLANT'), VEG_SHADER.VERTEX_MAIN.indexOf('transformed *= vegKeep;'));
  assert.ok(afterPlant.includes('vegSway') && afterPlant.includes('vegSnow') && afterPlant.includes('vegIce'));
});
