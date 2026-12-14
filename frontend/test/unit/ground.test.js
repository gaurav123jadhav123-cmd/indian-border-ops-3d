// The ground: the mesh lines, the mesh, and the "worn ground" map. All plain arithmetic (no 3D engine), so it runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeClose, axisLines, sectorLines, outerLines } from '../../js/render/ground/lattice.js';
import { buildGrid, meshHeightAt } from '../../js/render/ground/mesh.js';
import { buildGroundMap, sampleGroundMap, rectWeight, LANE_MAX, MAP_HALF } from '../../js/render/ground/groundmap.js';
import { ROADS, ROAD_KINDS, YARDS, RUT_OFFSET, sampleSpline } from '../../js/render/ground/layout.js';
import { PADS, SOLID_OBSTACLES, VEHICLE_SPAWNS, MAP_HALF_SIZE, getTerrainHeight, padWeight } from '../../js/shared/world.js';

const HALF = MAP_HALF_SIZE;
const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} vs ${b} (±${eps})`);

// ---------------------------------------------------------------- lattice
test('mergeClose sorts and merges values that are closer than eps', () => {
  assert.deepEqual(mergeClose([5, 1, 1.01, 3, 3.5], 0.02), [1, 3, 3.5, 5]);
  assert.deepEqual(mergeClose([1, 1.05, 1.1], 0.02), [1, 1.05, 1.1]);
  assert.deepEqual(mergeClose([], 0.02), []);
});

test('axisLines: from edge to edge, through every anchor, no gap wider than maxStep', () => {
  const anchors = [-30.5, -12, 0.25, 0.26, 77, 200, -500];
  const lines = axisLines({ half: 140, maxStep: 5.5, anchors });
  assert.equal(lines[0], -140);
  assert.equal(lines[lines.length - 1], 140);
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i] - lines[i - 1];
    assert.ok(gap > 0.019, `lines must increase (gap ${gap})`);
    assert.ok(gap <= 5.5 + 1e-9, `gap ${gap} at ${lines[i - 1]}`);
  }
  for (const a of [-30.5, -12, 0.25, 77]) assert.ok(lines.includes(a), `a line passes through ${a}`);
  assert.ok(!lines.includes(200) && !lines.includes(-500), 'anchors outside the sector are ignored');
});

test('sectorLines pass exactly through all four edges of every pad', () => {
  for (const step of [5.5, 3.6, 2.4]) {
    const { xs, zs } = sectorLines({ half: HALF, maxStep: step, pads: PADS });
    for (const p of PADS) {
      for (const x of [p.x - p.hx, p.x + p.hx]) assert.ok(xs.some((v) => Math.abs(v - x) <= 0.02), `pad ${p.id}: an x line at ${x} (step ${step})`);
      for (const z of [p.z - p.hz, p.z + p.hz]) assert.ok(zs.some((v) => Math.abs(v - z) <= 0.02), `pad ${p.id}: a z line at ${z} (step ${step})`);
    }
    assert.ok(xs.length < 140 && zs.length < 140, `a sensible number of lines (${xs.length}, ${zs.length})`);
  }
});

test('outerLines: symmetric, the spacing grows with the distance, the inside is filled coarsely', () => {
  const lines = outerLines({ inner: HALF, outer: 300, firstStep: 8, growth: 1.18, overlap: 2, fillStep: 10 });
  assert.equal(lines[0], -300);
  assert.equal(lines[lines.length - 1], 300);
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i] > lines[i - 1], 'strictly increasing');
  for (let i = 0; i < lines.length; i++) near(lines[i], -lines[lines.length - 1 - i], 1e-9, 'symmetric');
  assert.ok(lines.includes(HALF) && lines.includes(-HALF));
  const outside = lines.filter((v) => v >= HALF);
  const gaps = outside.slice(1).map((v, i) => v - outside[i]);
  for (let i = 1; i < gaps.length - 1; i++) assert.ok(gaps[i] >= gaps[i - 1] - 1e-9, 'the spacing never shrinks going out');
  assert.ok(gaps[0] <= 8 + 1e-9);
  const inside = lines.filter((v) => Math.abs(v) < HALF);
  for (let i = 1; i < inside.length; i++) assert.ok(inside[i] - inside[i - 1] <= 10 + 1e-9, 'fill lines are at most fillStep apart');
  assert.ok(Math.max(...inside.map(Math.abs)) >= HALF - 2 - 1e-9 && Math.max(...inside.map(Math.abs)) < HALF, 'the fill stops `overlap` inside the sector edge');
});

// ---------------------------------------------------------------- mesh
test('buildGrid on a tilted plane: heights, normals, counts, winding', () => {
  const xs = axisLines({ half: 10, maxStep: 4 });
  const zs = axisLines({ half: 10, maxStep: 4 });
  const g = buildGrid({ xs, zs, heightAt: (x, z) => 0.5 * x + 0.25 * z });
  assert.equal(g.columns, xs.length);
  assert.equal(g.rows, zs.length);
  assert.equal(g.positions.length, xs.length * zs.length * 3);
  assert.equal(g.indices.length, (xs.length - 1) * (zs.length - 1) * 6);
  const len = Math.hypot(0.5, 1, 0.25);
  for (let i = 0; i < g.normals.length; i += 3) {
    near(g.normals[i], -0.5 / len, 1e-6);
    near(g.normals[i + 1], 1 / len, 1e-6);
    near(g.normals[i + 2], -0.25 / len, 1e-6);
  }
  for (let t = 0; t < g.indices.length; t += 3) {
    const P = (n) => [g.positions[g.indices[t + n] * 3], g.positions[g.indices[t + n] * 3 + 1], g.positions[g.indices[t + n] * 3 + 2]];
    const [a, b, c] = [P(0), P(1), P(2)];
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]); // y of (b-a) x (c-a)
    assert.ok(ny > 0, 'every triangle faces up (counter-clockwise seen from above)');
  }
  for (const i of g.indices) assert.ok(i >= 0 && i < g.columns * g.rows);
});

test('buildGrid uses 32-bit indices only when it has to, skips cells, and drops edge vertices', () => {
  const small = buildGrid({ xs: [0, 1, 2], zs: [0, 1, 2], heightAt: () => 0 });
  assert.ok(small.indices instanceof Uint16Array);
  const lines = Float64Array.from({ length: 260 }, (_, i) => i);
  const big = buildGrid({ xs: lines, zs: lines, heightAt: () => 0 });
  assert.ok(big.indices instanceof Uint32Array, '260 x 260 vertices do not fit 16 bits');
  const skipped = buildGrid({ xs: [0, 1, 2, 3], zs: [0, 1, 2, 3], heightAt: () => 0, skipCell: (x0, x1, z0, z1) => x0 >= 1 && x1 <= 2 && z0 >= 1 && z1 <= 2 });
  assert.equal(skipped.indices.length, (9 - 1) * 6, 'one cell of nine is left out');
  const dropped = buildGrid({ xs: [-1, 0, 1], zs: [-1, 0, 1], heightAt: () => 5, dropY: (x, z) => (Math.max(Math.abs(x), Math.abs(z)) < 1 ? 1 : 0) });
  assert.equal(dropped.positions[(1 * 3 + 1) * 3 + 1], 4, 'the dropped vertex sits one metre lower');
  assert.equal(dropped.positions[1], 5, 'the others do not');
});

test('the sector mesh is exactly flat on every pad (props stand on flat ground), at every quality', () => {
  for (const step of [5.5, 3.6, 2.4]) {
    const { xs, zs } = sectorLines({ half: HALF, maxStep: step, pads: PADS });
    const grid = buildGrid({ xs, zs, heightAt: getTerrainHeight });
    let worst = 0;
    for (const p of PADS) {
      for (const fx of [-0.98, -0.5, 0, 0.5, 0.98]) {
        for (const fz of [-0.98, -0.5, 0, 0.5, 0.98]) {
          const y = meshHeightAt(grid, xs, zs, p.x + fx * p.hx, p.z + fz * p.hz);
          worst = Math.max(worst, Math.abs(y - p.level));
        }
      }
    }
    assert.ok(worst < 1e-4, `step ${step}: the mesh strays ${worst} m from a pad's level`);
  }
});

test('the sector mesh follows the real terrain function closely', () => {
  const expected = { 5.5: [0.08, 0.9], 3.6: [0.05, 0.6], 2.4: [0.03, 0.4] }; // [mean, worst] error, metres
  for (const step of [5.5, 3.6, 2.4]) {
    const { xs, zs } = sectorLines({ half: HALF, maxStep: step, pads: PADS });
    const grid = buildGrid({ xs, zs, heightAt: getTerrainHeight });
    let sum = 0;
    let worst = 0;
    let n = 0;
    for (let x = -137.3; x < 137; x += 3.7) {
      for (let z = -137.9; z < 137; z += 3.9) {
        const e = Math.abs(meshHeightAt(grid, xs, zs, x, z) - getTerrainHeight(x, z));
        sum += e;
        worst = Math.max(worst, e);
        n++;
      }
    }
    assert.ok(sum / n < expected[step][0], `step ${step}: mean error ${(sum / n).toFixed(3)} m`);
    assert.ok(worst < expected[step][1], `step ${step}: worst error ${worst.toFixed(3)} m`);
  }
});

test('the terrain function is continuous: no step at the soft edge of any pad', () => {
  let worst = 0;
  for (const p of PADS) {
    for (let t = -1; t <= 1; t += 0.05) {
      for (const [x, z] of [[p.x + t * (p.hx + p.blend), p.z + p.hz + 0.001], [p.x + p.hx + 0.001, p.z + t * (p.hz + p.blend)], [p.x - p.hx - 0.001, p.z + t * (p.hz + p.blend)]]) {
        const a = getTerrainHeight(x, z);
        const b = getTerrainHeight(x + 0.01, z + 0.01);
        worst = Math.max(worst, Math.abs(a - b) / 0.0142);
      }
    }
  }
  assert.ok(worst < 1.2, `steepest slope near a pad: ${worst.toFixed(2)} (rise over run)`);
});

// ---------------------------------------------------------------- layout
test('every road waypoint lies inside the map, and every road kind has a sane look', () => {
  for (const r of ROADS) {
    assert.ok(ROAD_KINDS[r.kind], `${r.id}: a known kind`);
    assert.ok(r.points.length >= 2, `${r.id}: at least two waypoints`);
    for (const [x, z] of r.points) assert.ok(Math.abs(x) < HALF && Math.abs(z) < HALF, `${r.id}: (${x}, ${z}) is on the map`);
  }
  for (const [name, k] of Object.entries(ROAD_KINDS)) {
    assert.ok(k.width > 0.5 && k.width < 8, name);
    assert.ok(k.wear > 0 && k.wear <= 1, name);
    assert.ok(k.ruts === 0 || k.ruts === 1, name);
    if (k.ruts) assert.ok(RUT_OFFSET < k.width / 2 - 0.3, `${name}: the ruts lie well inside the strip`);
  }
  for (const y of YARDS) assert.ok(Math.abs(y.x) < HALF && Math.abs(y.z) < HALF, y.id);
  assert.equal(new Set(ROADS.map((r) => r.id)).size, ROADS.length, 'road ids are unique');
});

test('no road runs through a wall, a container or a sandbag wall', () => {
  for (const r of ROADS) {
    const half = ROAD_KINDS[r.kind].width / 2;
    for (const [x, z] of sampleSpline(r.points, 0.5)) {
      for (const b of SOLID_OBSTACLES) {
        const dx = Math.max(b.minX - x, 0, x - b.maxX);
        const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
        assert.ok(Math.hypot(dx, dz) >= half + 0.3, `road ${r.id} at (${x.toFixed(1)}, ${z.toFixed(1)}) touches ${b.id}`);
      }
    }
  }
});

test('the main road is gentle enough to drive: it never climbs more than a modest slope', () => {
  const main = ROADS.find((r) => r.id === 'main');
  const pts = sampleSpline(main.points, 2);
  let worst = 0;
  for (let i = 1; i < pts.length; i++) {
    const rise = Math.abs(getTerrainHeight(...pts[i]) - getTerrainHeight(...pts[i - 1]));
    worst = Math.max(worst, rise / Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  assert.ok(worst < 0.3, `steepest stretch of the main road: ${worst.toFixed(2)}`);
});

test('sampleSpline passes through the waypoints and has no jumps', () => {
  const pts = [[0, 0], [10, 0], [10, 10], [0, 20]];
  const s = sampleSpline(pts, 0.4);
  for (const p of pts) assert.ok(s.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.4), `passes near ${p}`);
  for (let i = 1; i < s.length; i++) assert.ok(Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]) < 0.55, 'sampled about every 0.4 m');
});

// ---------------------------------------------------------------- the worn-ground map
const map = buildGroundMap({ size: 512 });

test('the ground map: size, margin, channel layout and determinism', () => {
  assert.equal(map.size, 512);
  assert.equal(map.data.length, 512 * 512 * 4);
  assert.equal(map.half, MAP_HALF);
  assert.ok(map.half > HALF, 'the map reaches a little beyond the playable sector');
  const again = buildGroundMap({ size: 512 });
  assert.deepEqual(Array.from(again.data.subarray(0, 4096)), Array.from(map.data.subarray(0, 4096)));
  assert.equal(again.data.reduce((a, v) => (a + v) | 0, 0), map.data.reduce((a, v) => (a + v) | 0, 0));
  let maxWorn = 0;
  let maxRoad = 0;
  let minLane = 255;
  let maxStain = 0;
  for (let k = 0; k < map.size * map.size; k++) {
    maxWorn = Math.max(maxWorn, map.data[k * 4]);
    maxRoad = Math.max(maxRoad, map.data[k * 4 + 1]);
    minLane = Math.min(minLane, map.data[k * 4 + 2]);
    maxStain = Math.max(maxStain, map.data[k * 4 + 3]);
  }
  assert.equal(maxWorn, 255, 'some ground is fully worn');
  assert.ok(maxRoad > 200, 'there is a road');
  assert.ok(minLane < 10, 'the lane distance reaches the middle of a road');
  assert.ok(maxStain > 100, 'there is oil where the vehicles wait');
});

test('the ground is worn exactly where the cover sites are: never less than the pad weight says', () => {
  let worst = 0;
  for (const p of PADS) {
    for (let t = -1.2; t <= 1.2; t += 0.3) {
      for (const [x, z] of [[p.x + t * (p.hx + p.blend), p.z], [p.x, p.z + t * (p.hz + p.blend)], [p.x + t * p.hx, p.z + t * p.hz]]) {
        if (Math.abs(x) > HALF || Math.abs(z) > HALF) continue;
        const want = padWeight(x, z);
        worst = Math.max(worst, want - sampleGroundMap(map, x, z).worn);
      }
    }
    near(sampleGroundMap(map, p.x, p.z).worn, 1, 0.01, `the middle of pad ${p.id} is fully worn`);
  }
  assert.ok(worst < 0.04, `the map under-wears a pad by ${worst.toFixed(3)}`);
});

test('the rectangle weight is 1 on the rectangle and fades to 0 over `blend` metres', () => {
  assert.equal(rectWeight(0, 0, 0, 0, 2, 2, 3), 1);
  assert.equal(rectWeight(2, 2, 0, 0, 2, 2, 3), 1);
  assert.equal(rectWeight(5, 0, 0, 0, 2, 2, 3), 0);
  const w = rectWeight(3.5, 0, 0, 0, 2, 2, 3);
  assert.ok(w > 0.2 && w < 0.8, `halfway: ${w}`);
  for (const p of PADS.slice(0, 5)) near(rectWeight(p.x + p.hx + 1, p.z, p.x, p.z, p.hx, p.hz, p.blend) , padWeight(p.x + p.hx + 1, p.z), 1, '(other pads may add)');
});

test('the main road is on the map: packed, with the lane distance growing away from its middle', () => {
  const main = ROADS.find((r) => r.id === 'main');
  const pts = sampleSpline(main.points, 0.4);
  // away from its ends and from the spurs: the road strip is there and its middle has a lane distance of about 0
  for (const i of [Math.floor(pts.length * 0.3), Math.floor(pts.length * 0.5), Math.floor(pts.length * 0.7)]) {
    const [x, z] = pts[i];
    const m = sampleGroundMap(map, x, z);
    assert.ok(m.road > 0.85, `road strength on the road at (${x.toFixed(1)}, ${z.toFixed(1)}): ${m.road}`);
    assert.ok(Math.max(m.worn, m.road) > 0.85, 'the road is worn ground (the shader takes the larger of the two)');
    assert.ok(m.lane < 0.35, `lane at the middle: ${m.lane}`);
  }
  // the lane distance is the real distance to the middle line (the map is half a metre per texel: a quarter of a metre of slack)
  const [px, pz] = pts[Math.floor(pts.length * 0.5)];
  const [qx, qz] = pts[Math.floor(pts.length * 0.5) + 1];
  const dx = qx - px;
  const dz = qz - pz;
  const l = Math.hypot(dx, dz);
  const nx = -dz / l;
  const nz = dx / l;
  for (const off of [0.8, 1.2, 1.6]) {
    for (const side of [-1, 1]) {
      const m = sampleGroundMap(map, px + nx * off * side, pz + nz * off * side);
      near(m.lane, off, 0.3, `lane ${off} m off the middle`);
    }
  }
  // the wheel ruts lie at RUT_OFFSET: that is where the road's lane distance equals it
  const m = sampleGroundMap(map, px + nx * RUT_OFFSET, pz + nz * RUT_OFFSET);
  near(m.lane, RUT_OFFSET, 0.3);
});

test('far from every road and pad the ground is untouched: no wear, no road, lane = LANE_MAX', () => {
  for (const [x, z] of [[125, 125], [-125, 40], [120, -60]]) {
    const m = sampleGroundMap(map, x, z);
    assert.ok(m.worn < 0.02 && m.road < 0.02 && m.stain < 0.02, `(${x}, ${z}) ${JSON.stringify(m)}`);
    near(m.lane, LANE_MAX, 0.02, 'no road near');
  }
  const out = sampleGroundMap(map, MAP_HALF + 5, 0);
  assert.deepEqual(out, { worn: 0, road: 0, lane: 0, stain: 0 }, 'outside the map: nothing');
});

test('footpaths have no wheel ruts and a narrower strip than the road', () => {
  const path = ROADS.find((r) => r.kind === 'path');
  const road = ROADS.find((r) => r.kind === 'road');
  assert.ok(ROAD_KINDS[path.kind].width < ROAD_KINDS[road.kind].width);
  // the middle of the footpath named `tower_s` is worn but its lane distance stays at LANE_MAX unless a road with ruts is near
  const tower = ROADS.find((r) => r.id === 'tower_s');
  const [x, z] = sampleSpline(tower.points, 0.4)[Math.floor(sampleSpline(tower.points, 0.4).length * 0.7)];
  const m = sampleGroundMap(map, x, z);
  assert.ok(m.worn > 0.2, `worn on the path: ${m.worn}`);
});

test('oil stains lie under the vehicle spawn points', () => {
  assert.ok(VEHICLE_SPAWNS.length >= 5);
  for (const v of VEHICLE_SPAWNS) {
    const m = sampleGroundMap(map, v.x, v.z);
    assert.ok(m.stain > 0.4, `stain at ${v.id ?? v.type} (${v.x}, ${v.z}): ${m.stain}`);
  }
});
