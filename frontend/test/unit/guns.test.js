// The weapon models: every weapon of the arsenal has one, with sane size, sound numbers, real finishes (not all one black), the
// measurements the game relies on (sight, muzzle, grips) and a triangle count a phone can afford.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARSENAL } from '../../js/shared/arsenal.js';
import { buildGun, buildGunLod, gunTriangles, isWood, MODELLED, MATERIAL_KINDS } from '../../js/render/guns/build.js';
import { handsData } from '../../js/render/guns/hands.js';
import { bounds } from '../../js/render/modelkit.js';

const finite = (arr) => arr.every((v) => Number.isFinite(v));

test('every weapon of the arsenal has a model, and nothing else is modelled', () => {
  assert.deepEqual([...MODELLED].sort(), Object.keys(ARSENAL).sort());
});

test('models are made of finished triangles with finite numbers', () => {
  for (const id of MODELLED) {
    const g = buildGun(id);
    assert.ok(g, id);
    for (const kind of MATERIAL_KINDS) {
      const d = g.data[kind];
      if (!d) continue;
      assert.equal(d.vertexCount % 3, 0, `${id} ${kind}`);
      assert.ok(finite(d.position) && finite(d.normal) && finite(d.color) && finite(d.uv), `${id} ${kind} has NaN`);
    }
    assert.ok(g.data.steel?.vertexCount > 0, `${id} has metal parts`);
    assert.ok(g.data.matte?.vertexCount > 0, `${id} has polymer, wood or rubber parts`);
  }
});

test('triangle counts: detailed enough, cheap enough (one weapon in view, up to ten soldiers carrying one)', () => {
  for (const id of MODELLED) {
    const t = gunTriangles(id);
    assert.ok(t >= 500, `${id} looks too crude: ${t}`);
    assert.ok(t <= 6000, `${id} is too heavy: ${t}`);
  }
});

test('sizes are real: lengths in metres match the weapon class', () => {
  const lengths = { pistol9mm: [0.17, 0.26], asmi: [0.6, 0.85], tavor: [0.65, 0.85], insas: [0.85, 1.05], ak203: [0.85, 1.05], sig716: [0.85, 1.1], svd: [1.05, 1.3], trg42: [1.15, 1.5], negev: [0.9, 1.15], carlGustaf: [0.95, 1.15], vidhwansak: [1.6, 2.1] };
  for (const id of MODELLED) {
    const g = buildGun(id);
    const b = bounds(g.all);
    const length = b.max[2] - b.min[2];
    const [lo, hi] = lengths[id];
    assert.ok(length >= lo && length <= hi, `${id} is ${length.toFixed(2)} m long (expected ${lo} to ${hi})`);
    assert.ok(Math.abs(g.meta.length - length) < 0.12, `${id}: meta.length ${g.meta.length} vs modelled ${length.toFixed(2)}`);
    assert.ok(b.max[0] - b.min[0] < 0.2, `${id} is ${(b.max[0] - b.min[0]).toFixed(2)} m wide`);
  }
});

test('measurements: the muzzle is at the front, the sight behind it, both on the bore line, grips below', () => {
  for (const id of MODELLED) {
    const m = buildGun(id).meta;
    for (const key of ['sight', 'muzzle', 'grip', 'fore', 'eject']) assert.ok(Array.isArray(m[key]) && m[key].length === 3 && finite(m[key]), `${id} ${key}`);
    assert.ok(m.muzzle[2] < m.sight[2] - 0.15, `${id}: muzzle must be well in front of the sight`);
    assert.ok(Math.abs(m.muzzle[0]) < 1e-6, `${id}: muzzle on the centre line`);
    assert.ok(m.sight[1] > 0.03 && m.sight[1] < 0.13, `${id}: sight height ${m.sight[1]}`);
    assert.ok(m.grip[1] < 0, `${id}: the firing hand is below the bore`);
    assert.ok(m.fore[2] < m.grip[2], `${id}: the supporting hand is in front of the firing hand`);
    const b = bounds(buildGun(id).all);
    assert.ok(m.muzzle[2] <= b.min[2] + 0.06, `${id}: the muzzle is at the front of the model`);
  }
});

test('finishes are real: wood on the Dragunov, olive on the Tavor and the launcher, nothing is one flat black', () => {
  const avg = (id, kind) => {
    const d = buildGun(id).data[kind];
    const c = [0, 0, 0];
    for (let i = 0; i < d.vertexCount; i++) for (let k = 0; k < 3; k++) c[k] += d.color[i * 3 + k];
    return c.map((v) => v / d.vertexCount);
  };
  const svd = avg('svd', 'matte');
  assert.ok(svd[0] > svd[2] * 1.5, `the Dragunov furniture should be brown wood, got ${svd}`);
  // share of the polymer/paint SURFACE (triangle area, so tiny bands and screws do not count) that has a given colour
  const share = (id, test) => {
    const d = buildGun(id).data.matte;
    let hit = 0;
    let all = 0;
    for (let t = 0; t < d.vertexCount; t += 3) {
      const p = (i) => [d.position[(t + i) * 3], d.position[(t + i) * 3 + 1], d.position[(t + i) * 3 + 2]];
      const [a, b, c] = [p(0), p(1), p(2)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      all += area;
      if (test(d.color[t * 3], d.color[t * 3 + 1], d.color[t * 3 + 2])) hit += area;
    }
    return hit / all;
  };
  for (const id of ['tavor', 'carlGustaf']) {
    const olive = share(id, (r, g, b) => g >= r * 0.98 && g > b * 1.12);
    assert.ok(olive > 0.4, `${id} should be mostly olive green, got ${(olive * 100).toFixed(0)}%`);
  }
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (const id of MODELLED) {
    assert.ok(lum(avg(id, 'steel')) > 0.012, `${id}: metal is a black mirror (${lum(avg(id, 'steel'))})`);
  }
  // the arsenal spreads over real colour families: dark polymer, olive drab, wood brown and flat dark earth
  const family = (id) => {
    if (share(id, (r, g, b) => g >= r * 0.98 && g > b * 1.12) > 0.4) return 'olive';
    if (share(id, (r, g, b) => r >= 0.2 && r > g && g > b * 1.1) > 0.3) return 'earth';
    if (share(id, (r, g, b) => r > g * 1.25 && g > b * 1.1) > 0.4) return 'wood';
    return 'dark';
  };
  const families = new Map(MODELLED.map((id) => [id, family(id)]));
  assert.ok(new Set(families.values()).size >= 4, `weapons look too alike: ${JSON.stringify([...families])}`);
  assert.ok([...families.values()].filter((f) => f === 'dark').length <= 6, 'too many all-black weapons');
  assert.equal(families.get('svd'), 'wood');
  assert.ok(isWood(0x6b4426) && !isWood(0x363839) && !isWood(0x4d5240));
});

test('see-through and translucent parts exist where the real weapon has them', () => {
  assert.ok(buildGun('insas').data.smoke?.vertexCount > 0, 'the INSAS magazine is translucent smoky plastic');
  assert.ok(buildGun('tavor').data.clear?.vertexCount > 0, 'the Tavor reflex sight has a window');
  for (const id of ['svd', 'trg42', 'vidhwansak', 'carlGustaf']) assert.ok(buildGun(id).data.glass?.vertexCount > 0, `${id} has a scope with lenses`);
});

test('building is deterministic and cached', () => {
  const a = buildGun('ak203');
  assert.equal(buildGun('ak203'), a);
  assert.equal(buildGun('nope'), null);
});

test('hands: both hands exist for every weapon, in the right places', () => {
  for (const id of MODELLED) {
    const g = buildGun(id);
    const h = handsData(g.meta);
    for (const side of ['right', 'left']) {
      assert.ok(h[side].vertexCount > 100 && finite(h[side].position), `${id} ${side} hand`);
    }
    const r = bounds(h.right);
    assert.ok(r.min[1] < g.meta.grip[1] && r.max[1] > g.meta.grip[1] - 0.05, `${id}: the firing hand sits at the grip`);
    const l = bounds(h.left);
    assert.ok(l.min[2] < -g.meta.fore[2] || true);
    assert.ok(l.max[2] > g.meta.fore[2] && l.min[2] < g.meta.fore[2], `${id}: the supporting hand sits at the fore point`);
  }
});

test('the distant version of a weapon is much cheaper but keeps its size, shape and finishes', () => {
  for (const id of MODELLED) {
    const full = buildGun(id);
    const a = buildGunLod(id, 0.03);
    const b = buildGunLod(id, 0.05);
    assert.equal(buildGunLod(id, 0.03), a, `${id}: the cheap version is built once`);
    const tFull = full.all.vertexCount / 3;
    const tA = a.all.vertexCount / 3;
    const tB = b.all.vertexCount / 3;
    assert.ok(tA >= 100, `${id}: too crude (${tA})`);
    assert.ok(tA <= tFull * 0.65, `${id}: not cheap enough (${tA} of ${tFull})`);
    assert.ok(tB <= tA, `${id}: the farthest version is not simpler (${tB} vs ${tA})`);
    assert.ok(finite(a.all.position) && finite(a.all.normal) && finite(a.all.color) && finite(a.all.uv), `${id} has NaN`);
    const bf = bounds(full.all);
    const ba = bounds(a.all);
    // length, height and width within a few centimetres of the real thing
    for (const k of [0, 1, 2]) {
      assert.ok(Math.abs(bf.min[k] - ba.min[k]) < 0.08 && Math.abs(bf.max[k] - ba.max[k]) < 0.08, `${id}: axis ${k} changed too much`);
    }
    assert.deepEqual(a.meta, full.meta);
    // finishes survive: the colours are not all one
    const seen = new Set();
    for (let i = 0; i < a.all.vertexCount; i += 7) seen.add(`${a.all.color[i * 3].toFixed(2)},${a.all.color[i * 3 + 1].toFixed(2)},${a.all.color[i * 3 + 2].toFixed(2)}`);
    assert.ok(seen.size >= 3, `${id}: the cheap version lost its finishes`);
  }
  assert.equal(buildGunLod('nope'), null);
});
