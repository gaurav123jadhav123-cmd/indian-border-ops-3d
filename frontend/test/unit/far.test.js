// The land beyond the border: mountains on the horizon. Plain arithmetic (no 3D engine), so it runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FAR_HALF, RING_OVERLAP, farLines, farTerrainHeight, mountainRise, outsideSector } from '../../js/render/ground/far.js';
import { buildGrid, meshHeightAt } from '../../js/render/ground/mesh.js';
import { MAP_HALF_SIZE, PADS, getTerrainHeight } from '../../js/shared/world.js';
import { QUALITY_PRESETS } from '../../js/render/quality.js';

const HALF = MAP_HALF_SIZE;
const riverZ = (x) => Math.sin(x * 0.03) * 14;

/** A small repeatable random source (the tests must give the same answer every run). */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('outsideSector: zero inside the playable square, the distance to it outside', () => {
  assert.equal(outsideSector(0, 0), 0);
  assert.equal(outsideSector(HALF, -HALF), 0);
  assert.equal(outsideSector(-30, 139.9), 0);
  assert.equal(outsideSector(HALF + 1, 0), 1);
  assert.equal(outsideSector(-200, 10), 200 - HALF);
  assert.equal(outsideSector(0, 300), 300 - HALF);
  assert.equal(outsideSector(HALF + 3, HALF + 4), 5);
  assert.equal(outsideSector(-HALF - 3, -HALF - 4), 5);
});

test('inside the playable square the far land IS the playable ground, exactly', () => {
  const rnd = random(7);
  for (let i = 0; i < 800; i++) {
    const x = (rnd() * 2 - 1) * HALF;
    const z = (rnd() * 2 - 1) * HALF;
    assert.equal(farTerrainHeight(x, z), getTerrainHeight(x, z), `at ${x}, ${z}`);
  }
  for (const p of PADS) assert.equal(farTerrainHeight(p.x, p.z), p.level, `pad ${p.id}`);
});

test('the land just outside the border is still the playable ground (the mountains start gently, with no crease)', () => {
  const rnd = random(11);
  for (let i = 0; i < 400; i++) {
    const side = i % 4;
    const along = (rnd() * 2 - 1) * HALF;
    const out = rnd() * 29; // under 30 m out nothing has been added yet
    const x = side === 0 ? HALF + out : side === 1 ? -HALF - out : along;
    const z = side === 2 ? HALF + out : side === 3 ? -HALF - out : along;
    assert.ok(Math.abs(farTerrainHeight(x, z) - getTerrainHeight(x, z)) < 1e-9, `at ${x}, ${z}`);
  }
});

test('across the border the height and the slope carry on without a jump', () => {
  const rnd = random(13);
  for (let i = 0; i < 300; i++) {
    const side = i % 4;
    const t = (rnd() * 2 - 1) * (HALF - 5);
    // a straight line across the border, 1 m steps either side of it
    const at = (u) => {
      const x = side === 0 ? HALF + u : side === 1 ? -HALF - u : t;
      const z = side === 2 ? HALF + u : side === 3 ? -HALF - u : t;
      return farTerrainHeight(x, z);
    };
    assert.ok(Math.abs(at(0.01) - at(-0.01)) < 0.02, `height jump at the border (side ${side}, ${t})`);
    const bend = at(1) - 2 * at(0) + at(-1);
    assert.ok(Math.abs(bend) < 0.4, `crease at the border (side ${side}, ${t}): ${bend}`);
  }
});

test('the land sinks to nothing at the outer rim, so it can fade into the haze', () => {
  const rnd = random(17);
  for (let i = 0; i < 400; i++) {
    const along = (rnd() * 2 - 1) * FAR_HALF;
    const side = i % 4;
    const x = side === 0 ? FAR_HALF : side === 1 ? -FAR_HALF : along;
    const z = side === 2 ? FAR_HALF : side === 3 ? -FAR_HALF : along;
    assert.equal(farTerrainHeight(x, z), 0, `at ${x}, ${z}`);
    // and very near the rim it is still almost flat
    const nx = x * 0.985;
    const nz = z * 0.985;
    assert.ok(Math.abs(farTerrainHeight(nx, nz)) < 4, `at ${nx}, ${nz}: ${farTerrainHeight(nx, nz)}`);
  }
});

test('mountains: tall on the north and south walls, never enclosing the playable ground, and the river valley stays open', () => {
  const step = 25;
  let lo = Infinity;
  let hi = -Infinity;
  const wall = [];
  for (let x = -FAR_HALF; x <= FAR_HALF; x += step) {
    for (let z = -FAR_HALF; z <= FAR_HALF; z += step) {
      const h = farTerrainHeight(x, z);
      assert.ok(Number.isFinite(h), `finite at ${x}, ${z}`);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      if (Math.abs(z) > 350 && Math.abs(z) < 650 && Math.abs(x) < 500) wall.push(h);
    }
  }
  assert.ok(lo > -12, `lowest point ${lo}`);
  assert.ok(hi > 150 && hi < 330, `highest peak ${hi} m`);
  wall.sort((a, b) => a - b);
  assert.ok(wall[Math.floor(wall.length * 0.9)] > 120, 'the walls rise well above 100 m');
  assert.ok(wall[Math.floor(wall.length * 0.5)] > 50, 'and are mostly high, not a few lone peaks');
  // the valley along the river
  for (let x = HALF; x <= 250; x += 10) {
    for (const sign of [1, -1]) assert.ok(farTerrainHeight(sign * x, riverZ(sign * x)) < 25, `valley floor at x=${sign * x}`);
  }
  for (let x = 0; x <= 600; x += 10) {
    for (const sign of [1, -1]) assert.ok(farTerrainHeight(sign * x, riverZ(sign * x)) < 90, `valley at x=${sign * x}`);
  }
  // the rise is never negative: mountains only add
  for (let i = 0; i < 500; i++) assert.ok(mountainRise((i * 37) % 1800 - 900, (i * 91) % 1800 - 900) >= 0);
});

test('seen from the playable ground the mountains stand 10 to 35 degrees above the horizon and never close the whole view', () => {
  const views = [[0, -95], [0, 0], [0, 95], [125, 0], [-125, 0], [100, 100], [-100, -100]];
  for (const [vx, vz] of views) {
    const eye = getTerrainHeight(vx, vz) + 1.65;
    let highest = -90;
    let lowest = 90;
    let sum = 0;
    const count = 90;
    for (let a = 0; a < count; a++) {
      const az = (a / count) * Math.PI * 2;
      let best = -90;
      for (let d = 6; d < 1400; d += d < 200 ? 4 : 12) {
        const x = vx - Math.sin(az) * d;
        const z = vz - Math.cos(az) * d;
        if (Math.abs(x) > FAR_HALF || Math.abs(z) > FAR_HALF) break;
        best = Math.max(best, (Math.atan2(farTerrainHeight(x, z) - eye, d) * 180) / Math.PI);
      }
      highest = Math.max(highest, best);
      lowest = Math.min(lowest, best);
      sum += best;
    }
    assert.ok(highest > 10 && highest < 35, `from ${vx}, ${vz}: highest ${highest.toFixed(1)} degrees`);
    assert.ok(lowest < 12, `from ${vx}, ${vz}: the skyline never drops below ${lowest.toFixed(1)} degrees`);
    assert.ok(sum / count > 4 && sum / count < 20, `from ${vx}, ${vz}: mean skyline ${(sum / count).toFixed(1)} degrees`);
  }
});

test('the far land is deterministic', () => {
  const rnd = random(3);
  const points = Array.from({ length: 300 }, () => [(rnd() * 2 - 1) * FAR_HALF, (rnd() * 2 - 1) * FAR_HALF]);
  const first = points.map(([x, z]) => farTerrainHeight(x, z));
  const again = points.map(([x, z]) => farTerrainHeight(x, z));
  assert.deepEqual(first, again);
});

// ---------------------------------------------------------------- the mesh
test('farLines: edge to edge, through the border, each cell wider than the one before by the growth factor', () => {
  for (const q of Object.values(QUALITY_PRESETS)) {
    const lines = farLines({ firstStep: q.ringStep, growth: q.farGrowth });
    assert.equal(lines[0], -FAR_HALF, q.name);
    assert.equal(lines[lines.length - 1], FAR_HALF, q.name);
    for (let i = 1; i < lines.length; i++) assert.ok(lines[i] > lines[i - 1], `${q.name}: lines must increase at ${i}`);
    assert.ok(lines.includes(HALF) && lines.includes(-HALF), `${q.name}: a line along the border`);
    assert.ok(lines.includes(HALF - RING_OVERLAP) && lines.includes(-(HALF - RING_OVERLAP)), `${q.name}: the overlap under the border`);
    // beyond the border: the first cell is firstStep wide, and no cell is wider than the growth allows (so every cell
    // keeps about the same angular size seen from the map, and the outline of the mountains stays smooth)
    const outer = Array.from(lines).filter((v) => v >= HALF);
    assert.ok(Math.abs(outer[1] - outer[0] - q.ringStep) < 1e-9, `${q.name}: first cell`);
    for (let i = 1; i < outer.length; i++) {
      const width = outer[i] - outer[i - 1];
      const allowed = q.ringStep + (q.farGrowth - 1) * (outer[i - 1] - HALF);
      assert.ok(width <= allowed + 1e-6, `${q.name}: cell at ${outer[i - 1]} is ${width} wide (allowed ${allowed})`);
    }
    // symmetric
    for (let i = 0; i < lines.length; i++) assert.ok(Math.abs(lines[i] + lines[lines.length - 1 - i]) < 1e-9, `${q.name}: symmetric`);
  }
});

test('the far land mesh stays small: a few ten thousand triangles, one index buffer, finer for the better tiers', () => {
  const edge = HALF - RING_OVERLAP;
  const budget = { low: 20000, medium: 28000, high: 38000 };
  let previous = 0;
  for (const q of [QUALITY_PRESETS.low, QUALITY_PRESETS.medium, QUALITY_PRESETS.high]) {
    const lines = farLines({ firstStep: q.ringStep, growth: q.farGrowth });
    const grid = buildGrid({
      xs: lines,
      zs: lines,
      heightAt: farTerrainHeight,
      skipCell: (x0, x1, z0, z1) => x0 >= -edge - 1e-6 && x1 <= edge + 1e-6 && z0 >= -edge - 1e-6 && z1 <= edge + 1e-6
    });
    const triangles = grid.indices.length / 3;
    assert.ok(triangles <= budget[q.name], `${q.name}: ${triangles} triangles`);
    assert.ok(triangles > previous, `${q.name}: finer than the tier below`);
    previous = triangles;
    assert.ok(grid.positions.length / 3 <= 65535, `${q.name}: fits 16-bit indices`);
    assert.ok(grid.indices instanceof Uint16Array, q.name);
    for (const y of [grid.positions[1], grid.positions[grid.positions.length - 2]]) assert.ok(Number.isFinite(y));
  }
});

test('the far land mesh follows the true land: close next to the map, loosely far away', () => {
  for (const q of [QUALITY_PRESETS.low, QUALITY_PRESETS.high]) {
    const lines = farLines({ firstStep: q.ringStep, growth: q.farGrowth });
    const grid = buildGrid({ xs: lines, zs: lines, heightAt: farTerrainHeight });
    const rnd = random(5);
    const near = { sum: 0, n: 0, worst: 0 };
    let worstFar = 0;
    for (let i = 0; i < 3000; i++) {
      const x = (rnd() * 2 - 1) * (FAR_HALF - 1);
      const z = (rnd() * 2 - 1) * (FAR_HALF - 1);
      const d = outsideSector(x, z);
      const err = Math.abs(meshHeightAt(grid, lines, lines, x, z) - farTerrainHeight(x, z));
      assert.ok(Number.isFinite(err), `finite error at ${x}, ${z}`);
      if (d < 150) {
        near.sum += err;
        near.n += 1;
        near.worst = Math.max(near.worst, err);
      } else {
        worstFar = Math.max(worstFar, err);
      }
    }
    assert.ok(near.n > 100, 'enough samples near the map');
    assert.ok(near.sum / near.n < 0.5, `${q.name}: mean error near the map ${near.sum / near.n}`);
    assert.ok(near.worst < 3, `${q.name}: worst error near the map ${near.worst}`);
    assert.ok(worstFar < 40, `${q.name}: worst error far away ${worstFar}`);
  }
});
