// The cover props (sandbag walls, shipping containers, jersey barriers) are pure geometry and pixel maths, so what matters
// can be checked without a 3D engine: every drawn shell has to match the collision box the server uses (what you see is
// what stops bullets), every triangle must face outward, the lettering must sit on its face, and everything must come out
// the same on every phone (same seed, same bytes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROPS, CONTAINER, SANDBAG_WALL, BARRIER } from '../../js/shared/world.js';
import { containerData, PAINT } from '../../js/render/props/containers.js';
import { barrierData, barrierStriped } from '../../js/render/props/barriers.js';
import { ATLAS, RECTS, checkDigit, idText, rectUv, decalPlan } from '../../js/render/props/decals.js';
import { concatIndexed, toIndexed, Shell, linear } from '../../js/render/props/shell.js';
import { farWallParts, nearWallData } from '../../js/render/props/sandbags.js';
import { merge } from '../../js/render/modelkit.js';
import * as PX from '../../js/render/props/pixels.js';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b} (+-${eps}), got ${a}`);

function bbox(d) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < d.position.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], d.position[i + k]);
      hi[k] = Math.max(hi[k], d.position[i + k]);
    }
  }
  return { lo, hi };
}

/** Triangles of indexed data that face against their own vertex normals (a winding mistake), and degenerate ones. */
function windingProblems(d) {
  let wrong = 0;
  let flat = 0;
  const P = (i) => [d.position[i * 3], d.position[i * 3 + 1], d.position[i * 3 + 2]];
  const N = (i) => [d.normal[i * 3], d.normal[i * 3 + 1], d.normal[i * 3 + 2]];
  for (let t = 0; t < d.index.length; t += 3) {
    const [a, b, c] = [d.index[t], d.index[t + 1], d.index[t + 2]];
    const A = P(a);
    const B = P(b);
    const C = P(c);
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (Math.hypot(g[0], g[1], g[2]) < 1e-10) { flat++; continue; }
    const n = [N(a), N(b), N(c)];
    const s = [n[0][0] + n[1][0] + n[2][0], n[0][1] + n[1][1] + n[2][1], n[0][2] + n[1][2] + n[2][2]];
    if (g[0] * s[0] + g[1] * s[1] + g[2] * s[2] <= 0) wrong++;
  }
  return { wrong, flat, triangles: d.index.length / 3 };
}

const sameBytes = (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

/** The collision footprint of a prop from shared/world.js. */
const footprint = (p) => {
  const hx = (p.axis === 'x' ? p.len : p.wid) / 2;
  const hz = (p.axis === 'x' ? p.wid : p.len) / 2;
  return { x0: p.x - hx, x1: p.x + hx, z0: p.z - hz, z1: p.z + hz };
};

const containerSpec = (p, extra = {}) => ({
  x: p.x, y: p.y, z: p.z, len: p.len, axis: p.axis, paint: p.color, open: p.open ? (p.open.startsWith('+') ? 1 : -1) : 0,
  seed: 1234, ground: !p.level, wear: 1, shadows: true, ...extra
});

const containers = PROPS.filter((p) => p.type === 'container');
const walls = PROPS.filter((p) => p.type === 'sandbag_wall');
const barriers = PROPS.filter((p) => p.type === 'barrier');

// ------------------------------------------------------------------------------------------------ containers

test('the world has props of every kind (so these tests mean something)', () => {
  assert.ok(containers.length >= 15, `containers: ${containers.length}`);
  assert.ok(walls.length >= 20, `sandbag walls: ${walls.length}`);
  assert.ok(barriers.length >= 2, `barriers: ${barriers.length}`);
  assert.ok(containers.some((p) => p.open) && containers.some((p) => !p.open) && containers.some((p) => p.level === 1));
  for (const name of new Set(containers.map((p) => p.color))) assert.ok(PAINT[name], `a paint colour for ${name}`);
});

test('every container is drawn inside its collision footprint and as tall as its collision box', () => {
  for (const p of containers) {
    const f = footprint(p);
    for (const detail of ['far', 'mid', 'high']) {
      const { steel } = containerData(containerSpec(p), detail);
      const { lo, hi } = bbox(steel);
      // the castings stand 2 mm proud; door gear (mid / high) and the door leaves of an open box reach a few centimetres further
      const slack = detail === 'far' ? 0.006 : 0.09;
      assert.ok(lo[0] >= f.x0 - slack && hi[0] <= f.x1 + slack, `${p.id} ${detail}: x ${lo[0]}..${hi[0]} vs ${f.x0}..${f.x1}`);
      assert.ok(lo[2] >= f.z0 - slack && hi[2] <= f.z1 + slack, `${p.id} ${detail}: z ${lo[2]}..${hi[2]} vs ${f.z0}..${f.z1}`);
      // it fills the footprint: the corner castings sit on the corners
      near(lo[0], f.x0, slack + 0.004, `${p.id} ${detail} x0`);
      near(hi[0], f.x1, slack + 0.004, `${p.id} ${detail} x1`);
      near(lo[2], f.z0, slack + 0.004, `${p.id} ${detail} z0`);
      near(hi[2], f.z1, slack + 0.004, `${p.id} ${detail} z1`);
      near(hi[1], p.y + p.hgt, 0.01, `${p.id} ${detail} top`);
      // a container on the ground has a dirt skirt below the floor; a stacked one ends at its own floor
      if (p.level) near(lo[1], p.y, 0.01, `${p.id} stacked bottom`);
      else assert.ok(lo[1] >= p.y - 0.35 && lo[1] <= p.y, `${p.id} skirt reaches ${lo[1]}`);
    }
  }
});

test('an open container has a floor you can stand on, 5 cm above the base; a closed one has none', () => {
  for (const p of containers) {
    const { floor } = containerData(containerSpec(p), 'far');
    if (!p.open) { assert.equal(floor, null, `${p.id} is closed`); continue; }
    assert.ok(floor && floor.vertexCount >= 4, `${p.id} floor`);
    for (let i = 1; i < floor.position.length; i += 3) near(floor.position[i], p.y + 0.05, 1e-6, `${p.id} floor height`);
    // inside the walls: narrower than the container by two wall thicknesses
    const { lo, hi } = bbox(floor);
    const f = footprint(p);
    const [across0, across1, a0, a1] = p.axis === 'x' ? [lo[2], hi[2], f.z0, f.z1] : [lo[0], hi[0], f.x0, f.x1];
    near(across1 - across0, a1 - a0 - 2 * CONTAINER.wall, 0.01, `${p.id} floor width`);
    assert.equal(windingProblems(floor).wrong, 0, `${p.id} floor faces up`);
    for (let i = 1; i < floor.normal.length; i += 3) assert.equal(floor.normal[i], 1);
  }
});

test('the opening of an open container looks the way the world says (the end toward the map middle)', () => {
  for (const p of containers.filter((c) => c.open)) {
    const f = footprint(p);
    const { steel } = containerData(containerSpec(p), 'far');
    // at the open end there is no end skin: no vertex of the steel mesh lies on the open end plane between the posts
    const along = p.axis === 'x' ? 0 : 2;
    const sign = p.open.startsWith('+') ? 1 : -1;
    const end = p.axis === 'x' ? (sign > 0 ? f.x1 : f.x0) : (sign > 0 ? f.z1 : f.z0);
    // axis 'z' turns the prop a quarter turn: its +x runs along world +z
    const acrossIndex = p.axis === 'x' ? 2 : 0;
    const mid = p.axis === 'x' ? p.z : p.x;
    let onPlane = 0;
    for (let i = 0; i < steel.vertexCount; i++) {
      const a = steel.position[i * 3 + along];
      const c = steel.position[i * 3 + acrossIndex];
      const y = steel.position[i * 3 + 1] - p.y;
      if (Math.abs(a - end) < 0.003 && Math.abs(c - mid) < 0.9 && y > 0.3 && y < 2.2) onPlane++;
    }
    assert.equal(onPlane, 0, `${p.id}: ${onPlane} vertices block the opening at ${p.open}`);
  }
});

test('container triangles all face outward', () => {
  for (const p of containers.slice(0, 12)) {
    for (const detail of ['far', 'mid', 'high']) {
      const { steel } = containerData(containerSpec(p), detail);
      const r = windingProblems(steel);
      assert.equal(r.wrong, 0, `${p.id} ${detail}: ${r.wrong} of ${r.triangles} triangles face the wrong way`);
    }
  }
});

test('containers stay inside their triangle budgets', () => {
  const closed20 = containers.find((p) => !p.open && p.len < 7);
  const open20 = containers.find((p) => p.open && p.len < 7);
  const open40 = containers.find((p) => p.open && p.len > 10);
  assert.ok(closed20 && open20 && open40);
  const tris = (p, detail) => {
    const d = containerData(containerSpec(p), detail);
    return (d.steel.index.length + (d.floor ? d.floor.index.length : 0)) / 3;
  };
  const budget = { far: 450, mid: 1100, high: 1300 };
  for (const p of [closed20, open20, open40]) {
    for (const detail of ['far', 'mid', 'high']) assert.ok(tris(p, detail) <= budget[detail], `${p.id} ${detail}: ${tris(p, detail)}`);
    assert.ok(tris(p, 'far') < tris(p, 'mid') && tris(p, 'mid') <= tris(p, 'high'), `${p.id} gets more detailed with detail`);
  }
});

test('containers are built the same way every time and differ by seed', () => {
  const p = containers[0];
  const a = containerData(containerSpec(p), 'high').steel;
  const b = containerData(containerSpec(p), 'high').steel;
  for (const key of ['position', 'normal', 'color', 'uv', 'index', 'shade', 'rib', 'wear', 'decalUv']) assert.ok(sameBytes(a[key], b[key]), key);
  const c = containerData(containerSpec(p, { seed: 4321 }), 'high').steel;
  assert.ok(!sameBytes(a.uv, c.uv) || !sameBytes(a.color, c.color), 'another seed gives another container');
  assert.ok(a.shade && a.rib && a.wear && a.decalUv, 'steel attributes');
  assert.equal(a.shade.length, a.vertexCount);
  assert.equal(a.decalUv.length, a.vertexCount * 2);
  for (let i = 0; i < a.vertexCount; i++) {
    assert.ok(a.rib[i] === 0 || a.rib[i] === 1);
    assert.ok(a.shade[i] > 0 && a.shade[i] < 4);
  }
});

test('the lettering is built from quads that carry atlas coordinates; steel carries none', () => {
  const closed = containers.find((p) => !p.open);
  const { steel } = containerData(containerSpec(closed), 'mid');
  let letters = 0;
  for (let i = 0; i < steel.vertexCount; i++) {
    const u = steel.decalUv[i * 2];
    const v = steel.decalUv[i * 2 + 1];
    if (u < 0) { assert.equal(v, -1); continue; }
    letters++;
    assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, `atlas coordinate ${u}, ${v}`);
  }
  assert.ok(letters >= 4 * 4, `letter vertices: ${letters}`);
  const far = containerData(containerSpec(closed), 'far').steel;
  for (let i = 0; i < far.vertexCount; i++) assert.equal(far.decalUv[i * 2], -1, 'no lettering at the far level of detail');
});

// ------------------------------------------------------------------------------------------------ lettering plan

test('the lettering atlas is laid out without overlaps inside the paper', () => {
  const all = [...RECTS.id, ...RECTS.small, RECTS.table, RECTS.plate];
  for (const r of all) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= ATLAS.w + 1e-9 && r.y + r.h <= ATLAS.h + 1e-9, `rect ${JSON.stringify(r)} on the paper`);
    const uv = rectUv(r);
    assert.ok(uv.u0 >= 0 && uv.u1 <= 1 && uv.v0 >= 0 && uv.v1 <= 1 && uv.u0 < uv.u1 && uv.v0 < uv.v1);
  }
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      const apart = a.x + a.w + 0.01 <= b.x || b.x + b.w + 0.01 <= a.x || a.y + a.h + 0.01 <= b.y || b.y + b.h + 0.01 <= a.y;
      assert.ok(apart, `atlas rectangles ${i} and ${j} are at least 1 cm apart`);
    }
  }
});

test('container numbers follow ISO 6346', () => {
  assert.equal(checkDigit('CSQU305438'), 3); // the example of the standard
  // an independent implementation: the letter table of the standard (A = 10, then 11 and its multiples are skipped)
  const value = { A: 10, B: 12, C: 13, D: 14, E: 15, F: 16, G: 17, H: 18, I: 19, J: 20, K: 21, L: 23, M: 24, N: 25, O: 26, P: 27, Q: 28, R: 29, S: 30, T: 31, U: 32, V: 34, W: 35, X: 36, Y: 37, Z: 38 };
  const reference = (code) => ([...code].reduce((sum, ch, i) => sum + (value[ch] ?? Number(ch)) * 2 ** i, 0) % 11) % 10;
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  for (let n = 0; n < 300; n++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += String.fromCharCode(65 + Math.floor(rnd() * 26));
    for (let i = 0; i < 6; i++) code += Math.floor(rnd() * 10);
    assert.equal(checkDigit(code), reference(code), code);
  }
  for (let i = 0; i < 4; i++) {
    const t = idText(i);
    assert.match(t.owner, /^[A-Z]{3}U$/);
    assert.match(t.number, /^\d{6}$/);
    assert.equal(t.check, checkDigit(t.owner + t.number));
    assert.deepEqual(idText(i), t, 'deterministic');
  }
});

test('lettering fits on the face it is placed on and does not overlap other lettering', () => {
  for (const len of [CONTAINER.short, CONTAINER.long]) {
    for (const open of [false, true]) {
      for (let variant = 0; variant < 4; variant++) {
        const plan = decalPlan({ len, open, variant, lightPaint: variant === 1 });
        assert.ok(plan.length >= 4, 'something to read');
        for (const d of plan) {
          const faceLen = d.face === 'side' ? len : CONTAINER.wid;
          assert.ok(d.u0 >= 0.05 && d.u0 + d.w <= faceLen - 0.05, `${d.face} decal from ${d.u0} to ${d.u0 + d.w} of ${faceLen}`);
          assert.ok(d.v0 >= 0.1 && d.v0 + d.h <= CONTAINER.hgt - 0.1, `${d.face} decal height ${d.v0}..${d.v0 + d.h}`);
          assert.ok(['light', 'dark', 'plate'].includes(d.ink));
        }
        for (let i = 0; i < plan.length; i++) {
          for (let j = i + 1; j < plan.length; j++) {
            const a = plan[i];
            const b = plan[j];
            if (a.face !== b.face || a.s !== b.s) continue;
            const apart = a.u0 + a.w <= b.u0 || b.u0 + b.w <= a.u0 || a.v0 + a.h <= b.v0 || b.v0 + b.h <= a.v0;
            assert.ok(apart, `${a.face} decals ${i} and ${j} overlap`);
          }
        }
        if (open) assert.ok(!plan.some((d) => d.face === 'door'), 'an open container has no closed door to letter');
      }
    }
  }
});

// ------------------------------------------------------------------------------------------------ barriers

test('every barrier is drawn inside its collision box (loops excepted) and faces outward', () => {
  for (const p of barriers) {
    const f = footprint(p);
    for (const detail of ['far', 'mid', 'high']) {
      const d = barrierData({ x: p.x, y: p.y, z: p.z, len: p.len, wid: p.wid, hgt: p.hgt, axis: p.axis, seed: 7 }, detail);
      const { lo, hi } = bbox(d);
      near(lo[0], f.x0, 0.001, `${p.id} ${detail} x0`);
      near(hi[0], f.x1, 0.001, `${p.id} ${detail} x1`);
      near(lo[2], f.z0, 0.001, `${p.id} ${detail} z0`);
      near(hi[2], f.z1, 0.001, `${p.id} ${detail} z1`);
      // the concrete reaches the top of the box; the lifting loops stand 10 cm above it (mid / high)
      near(hi[1], p.y + p.hgt + (detail === 'far' ? 0 : 0.1), 0.001, `${p.id} ${detail} top`);
      assert.ok(lo[1] < p.y - 0.2 && lo[1] > p.y - 0.4, `${p.id}: a buried foot hides the gap on a slope (${lo[1] - p.y})`);
      const r = windingProblems(d);
      assert.equal(r.wrong, 0, `${p.id} ${detail}: ${r.wrong} triangles face the wrong way`);
      assert.equal(r.flat, 0, `${p.id} ${detail}: no degenerate triangles`);
    }
  }
});

test('a jersey barrier has the sloped profile, a flat top and about 3 m of length', () => {
  const d = barrierData({ x: 0, y: 0, z: 0, len: BARRIER.len, wid: BARRIER.wid, hgt: BARRIER.hgt, axis: 'x', seed: 2 }, 'far');
  // width at height h: the widest at the foot, narrower as it climbs
  const widthAt = (h) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < d.vertexCount; i++) {
      const y = d.position[i * 3 + 1];
      if (Math.abs(y - h) < 1e-6) { lo = Math.min(lo, d.position[i * 3 + 2]); hi = Math.max(hi, d.position[i * 3 + 2]); }
    }
    return hi - lo;
  };
  assert.ok(widthAt(0.09) > 0.55, 'foot is 60 cm wide');
  assert.ok(widthAt(0.27) < widthAt(0.09) && widthAt(0.27) > 0.3, 'slopes in');
  assert.ok(widthAt(0.9) < 0.2 && widthAt(0.9) > 0.1, 'narrow flat top');
  assert.equal(SANDBAG_WALL.hgt > BARRIER.hgt, true);
});

test('painted barriers are decided by id, the same at every level of detail; shared textures tile', () => {
  const seeds = Array.from({ length: 40 }, (_, i) => i * 17 + 3);
  const striped = seeds.filter((s) => barrierStriped(s));
  assert.ok(striped.length > 10 && striped.length < 35, `a mix of painted and plain (${striped.length} of 40)`);
  const hasRed = (detail, seed) => {
    const d = barrierData({ x: 0, y: 0, z: 0, len: 3, wid: 0.6, hgt: 0.9, axis: 'x', seed }, detail);
    for (let i = 0; i < d.vertexCount; i++) if (d.color[i * 3] > 4 * d.color[i * 3 + 1]) return true;
    return false;
  };
  for (const seed of seeds.slice(0, 12)) {
    for (const detail of ['far', 'mid', 'high']) assert.equal(hasRed(detail, seed), barrierStriped(seed), `seed ${seed} ${detail}: red bands iff painted`);
  }
});

// ------------------------------------------------------------------------------------------------ sandbag walls

test('sandbag walls fill their collision box to within a few centimetres, in both levels of detail', () => {
  const layout = PX.bagLayout(5);
  for (const p of walls.slice(0, 10)) {
    const f = footprint(p);
    const spec = { x: p.x, y: p.y, z: p.z, len: p.len, wid: p.wid, hgt: p.hgt, axis: p.axis, seed: 99 };
    const nearD = nearWallData(spec, 'mid', layout);
    const a = bbox(nearD);
    const farD = merge(farWallParts(spec));
    const b = bbox(farD);
    for (const [name, box] of [['near', a], ['far', b]]) {
      assert.ok(box.lo[0] >= f.x0 - 0.04 && box.hi[0] <= f.x1 + 0.04, `${p.id} ${name} x ${box.lo[0]}..${box.hi[0]} vs ${f.x0}..${f.x1}`);
      assert.ok(box.lo[2] >= f.z0 - 0.04 && box.hi[2] <= f.z1 + 0.04, `${p.id} ${name} z ${box.lo[2]}..${box.hi[2]} vs ${f.z0}..${f.z1}`);
      assert.ok(box.hi[1] <= p.y + p.hgt + 0.04 && box.hi[1] >= p.y + p.hgt - 0.1, `${p.id} ${name} top ${box.hi[1] - p.y}`);
      assert.ok(box.lo[1] < p.y - 0.1, `${p.id} ${name}: reaches below ground (${box.lo[1] - p.y})`);
      assert.ok(box.hi[0] - box.lo[0] > (f.x1 - f.x0) * 0.9 && box.hi[2] - box.lo[2] > (f.z1 - f.z0) * 0.9, `${p.id} ${name} fills the box`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ shell helpers

test('concatIndexed joins meshes, with and without steel attributes, and keeps the indices right', () => {
  const plain = new Shell({ x: 0, y: 0, z: 0, axis: 'x' });
  plain.box(0, 0, 0, 1, 1, 1, [1, 1, 1]);
  const steel = new Shell({ x: 5, y: 0, z: 0, axis: 'x', shade: true, wear: 1.3 });
  steel.box(0, 0, 0, 1, 1, 1, [0.5, 0.5, 0.5], { shade: { '+y': 0.5 } });
  const a = plain.data();
  const b = steel.data();
  const joined = concatIndexed([a, null, b]);
  assert.equal(joined.vertexCount, a.vertexCount + b.vertexCount);
  assert.equal(joined.index.length, a.index.length + b.index.length);
  assert.equal(joined.shade.length, joined.vertexCount);
  for (let i = 0; i < a.vertexCount; i++) {
    assert.equal(joined.shade[i], 1);
    assert.equal(joined.rib[i], 0);
    assert.equal(joined.wear[i], 1);
    assert.equal(joined.decalUv[i * 2], -1);
  }
  for (let i = a.vertexCount; i < joined.vertexCount; i++) near(joined.wear[i], 1.3, 1e-6, 'wear of the steel part');
  for (let i = 0; i < b.index.length; i++) assert.equal(joined.index[a.index.length + i], b.index[i] + a.vertexCount);
  const ti = toIndexed({ position: new Float32Array(9), normal: new Float32Array(9), color: new Float32Array(9), uv: new Float32Array(6), vertexCount: 3 });
  assert.deepEqual(Array.from(ti.index), [0, 1, 2]);
  assert.deepEqual(linear([255, 255, 255]), [1, 1, 1]);
  near(linear(0x808080)[0], 0.2158, 0.001, 'sRGB 128 is 0.216 linear');
});

test('a prop turned a quarter turn (axis z) lands where the collision box is', () => {
  const sh = new Shell({ x: 10, y: 2, z: -4, axis: 'z' });
  sh.box(-1.5, 0, -0.3, 1.5, 1, 0.3, [1, 1, 1]);
  const { lo, hi } = bbox(sh.data());
  near(lo[0], 10 - 0.3, 1e-6);
  near(hi[0], 10 + 0.3, 1e-6);
  near(lo[2], -4 - 1.5, 1e-6);
  near(hi[2], -4 + 1.5, 1e-6);
  near(hi[1], 3, 1e-6);
});

// ------------------------------------------------------------------------------------------------ pixel generators

test('weathering map of the container steel: packed channels, in range, deterministic, tiling sideways', () => {
  const w = 128;
  const h = 64;
  const a = PX.containerWeather({ width: w, height: h, seed: 3, scratches: 8 });
  const b = PX.containerWeather({ width: w, height: h, seed: 3, scratches: 8 });
  assert.equal(a.data.length, w * h * 4);
  assert.ok(sameBytes(a.data, b.data) && sameBytes(a.normal, b.normal), 'same seed, same bytes');
  const c = PX.containerWeather({ width: w, height: h, seed: 4, scratches: 8 });
  assert.ok(!sameBytes(a.data, c.data), 'another seed, another weather');
  // channels: R paint multiplier (mostly high), G bare steel, B rust tone, A wear mask
  let paint = 0;
  let wear = 0;
  for (let i = 0; i < w * h; i++) {
    paint += a.data[i * 4];
    wear += a.data[i * 4 + 3];
  }
  paint /= w * h * 255;
  wear /= w * h * 255;
  assert.ok(paint > 0.55 && paint < 1, `mean paint ${paint}`);
  assert.ok(wear > 0.02 && wear < 0.5, `mean wear ${wear}`);
  // the seam between the right and the left edge is no rougher than the rest of the map
  const col = (x, c) => (y) => a.data[(y * w + x) * 4 + c];
  const diff = (x0, x1, c) => { let s = 0; for (let y = 0; y < h; y++) s += Math.abs(col(x0, c)(y) - col(x1, c)(y)); return s / h; };
  for (const c of [0, 3]) {
    let inner = 0;
    for (let x = 0; x < w - 1; x++) inner += diff(x, x + 1, c);
    inner /= w - 1;
    assert.ok(diff(w - 1, 0, c) <= inner * 2.5 + 3, `channel ${c}: seam ${diff(w - 1, 0, c)} vs ${inner}`);
  }
});

test('the corrugation profile has flat valleys and ridges and is symmetric', () => {
  assert.equal(PX.ribProfile(0.0), 0);
  assert.equal(PX.ribProfile(0.05), 0);
  assert.equal(PX.ribProfile(0.5), 1);
  assert.equal(PX.ribProfile(0.95), 0);
  for (const t of [0.12, 0.2, 0.3]) near(PX.ribProfile(t), PX.ribProfile(1 - t), 1e-9, 'symmetric');
  let last = 0;
  for (let i = 0; i <= 20; i++) {
    const v = PX.ribProfile(0.1 + 0.25 * (i / 20));
    assert.ok(v >= last - 1e-9, 'rising flank');
    last = v;
  }
});

test('the other prop textures are deterministic', () => {
  for (const [name, make] of [
    ['burlap', () => PX.burlapTile(64, 11)],
    ['plank', () => PX.plankTile(64, 21)],
    ['concrete', () => PX.concreteTile(64, 31)],
    ['bags', () => PX.bagAtlas({ width: 128, height: 32, seed: 5 })]
  ]) {
    const a = make();
    const b = make();
    const keys = Object.keys(a).filter((k) => a[k] && a[k].buffer);
    assert.ok(keys.length >= 2, `${name} has albedo and normal data`);
    for (const k of keys) assert.ok(sameBytes(a[k], b[k]), `${name}.${k}`);
  }
});

test('container paint colours are distinct and none is black or white', () => {
  const seen = new Set();
  for (const [name, hex] of Object.entries(PAINT)) {
    const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    assert.ok(Math.max(...rgb) > 60 && Math.min(...rgb) < 230, `${name} is a real colour`);
    seen.add(hex);
  }
  assert.equal(seen.size, Object.keys(PAINT).length);
});
