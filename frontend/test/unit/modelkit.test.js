// The model kit is pure maths, so everything about it can be checked without a 3D engine:
// every triangle must face outward (winding matches the normals), solids must be closed (signed volume),
// sizes must come out exactly, and the helpers (place, mirror, strut, concat, bake) must do what they say.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../../js/render/modelkit.js';
import * as THREE from '../vendor/three.module.r160.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const near = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b}, got ${a}`);

const vtx = (d, i) => [d.position[i * 3], d.position[i * 3 + 1], d.position[i * 3 + 2]];
const nrm = (d, i) => [d.normal[i * 3], d.normal[i * 3 + 1], d.normal[i * 3 + 2]];

/** Triangles that face the wrong way (against their own normals), degenerate ones, and non-unit normals. */
function inspect(d) {
  let wrong = 0;
  let flat = 0;
  let nonUnit = 0;
  let total = 0;
  let volume = 0;
  for (let t = 0; t < d.vertexCount; t += 3) {
    const a = vtx(d, t);
    const b = vtx(d, t + 1);
    const c = vtx(d, t + 2);
    const g = cross(sub(b, a), sub(c, a));
    volume += dot(a, cross(b, c)) / 6;
    for (let k = 0; k < 3; k++) if (Math.abs(len(nrm(d, t + k)) - 1) > 1e-4) nonUnit++;
    if (len(g) < 1e-10) { flat++; continue; }
    total++;
    const n = [0, 1, 2].map((k) => nrm(d, t + k));
    const avg = [n[0][0] + n[1][0] + n[2][0], n[0][1] + n[1][1] + n[2][1], n[0][2] + n[1][2] + n[2][2]];
    if (dot(g, avg) <= 0) wrong++;
  }
  return { wrong, flat, nonUnit, total, volume };
}

const part = (shape, args, extra = {}) => K.merge([{ shape, args, ...extra }]);

test('every shape faces outward, has unit normals and finite texture coordinates', () => {
  const circle = [];
  for (let i = 0; i < 16; i++) circle.push([2 + 0.5 * Math.cos((i / 16) * Math.PI * 2), 0.5 * Math.sin((i / 16) * Math.PI * 2)]);
  const shapes = {
    box: part('box', [2, 3, 4]),
    cylinder: part('cyl', [0.5, 0.5, 2, 16]),
    taperedCylinder: part('cyl', [0.2, 0.6, 2, 16]),
    openCylinder: part('cyl', [0.5, 0.5, 2, 16, false]),
    cone: part('cone', [1, 2, 12]),
    sphere: part('sphere', [1.5, 16, 12]),
    roundedBox: part('rbox', [2, 1, 3, 0.2, 3]),
    latheWall: part('lathe', [[[1, 0], [1, 2]], 16]),
    latheTorus: part('lathe', [circle, 24]),
    extrudeConvex: part('extrude', [[[0, 0], [2, 0], [2, 1], [0, 1]], 3]),
    extrudeConcave: part('extrude', [[[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]], 2]),
    extrudeClockwise: part('extrude', [[[0, 0], [0, 1], [2, 1], [2, 0]], 3]),
    tubeOpen: part('tube', [[[0, 0, 0], [0, 1, 0], [1, 2, 0], [3, 2, 1]], 0.1, 8]),
    tubeClosed: part('tube', [Array.from({ length: 24 }, (_, i) => [2 * Math.cos((i / 24) * Math.PI * 2), 0, 2 * Math.sin((i / 24) * Math.PI * 2)]), 0.3, 10, { closed: true }]),
    grid: part('grid', [4, 4, 6, 6, (x, z) => 0.3 * Math.sin(x) * Math.cos(z)])
  };
  for (const [name, d] of Object.entries(shapes)) {
    const r = inspect(d);
    assert.ok(d.vertexCount > 0 && d.vertexCount % 3 === 0, `${name}: has triangles`);
    assert.equal(r.nonUnit, 0, `${name}: unit normals`);
    assert.equal(r.wrong, 0, `${name}: ${r.wrong} of ${r.total} triangles face inward`);
    assert.equal(d.uv.length, d.vertexCount * 2, `${name}: a uv per vertex`);
    assert.ok(d.uv.every(Number.isFinite), `${name}: finite uvs`);
    assert.ok(d.position.every(Number.isFinite) && d.normal.every(Number.isFinite), `${name}: finite numbers`);
  }
});

test('solids are closed and have the right volume (signed volume is positive and matches)', () => {
  near(inspect(part('box', [2, 3, 4])).volume, 24, 1e-9, 'box');
  near(inspect(part('extrude', [[[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]], 2])).volume, 5 * 2, 1e-9, 'L extrusion');
  near(inspect(part('extrude', [[[0, 0], [0, 1], [2, 1], [2, 0]], 3])).volume, 6, 1e-9, 'clockwise outline');
  const cyl = inspect(part('cyl', [0.5, 0.5, 2, 96])).volume;
  assert.ok(Math.abs(cyl - Math.PI * 0.25 * 2) < 0.01, `cylinder ${cyl}`);
  const sph = inspect(part('sphere', [1, 48, 32])).volume;
  assert.ok(Math.abs(sph - (4 / 3) * Math.PI) < 0.08, `sphere ${sph}`);
  const rb = inspect(part('rbox', [2, 1, 3, 0.2, 4])).volume;
  // analytic: 6 - edges (1 - pi/4) r^2 * 19.2 - corners 8 * (1 - pi/6) r^3 = 5.8047; a few segments lose a hair more
  assert.ok(Math.abs(rb - 5.8047) < 0.01, `rounded box loses only its edges and corners: ${rb}`);
  const tube = inspect(part('tube', [[[0, 0, 0], [0, 0, 2]], 0.25, 32])).volume;
  assert.ok(Math.abs(tube - Math.PI * 0.0625 * 2) < 0.01, `capped tube ${tube}`);
  const circle = Array.from({ length: 48 }, (_, i) => [2 + 0.5 * Math.cos((i / 48) * Math.PI * 2), 0.5 * Math.sin((i / 48) * Math.PI * 2)]);
  circle.push(circle[0]); // a closed cross-section repeats its first point
  const torus = inspect(part('lathe', [circle, 48])).volume;
  assert.ok(Math.abs(torus - 2 * Math.PI * 2 * Math.PI * 0.25) < 0.1, `torus ${torus}`);
});

test('sizes come out exactly', () => {
  const b = K.bounds(part('box', [2, 3, 4]));
  assert.deepEqual(b.min, [-1, -1.5, -2]);
  assert.deepEqual(b.max, [1, 1.5, 2]);
  const r = K.bounds(part('rbox', [2, 1, 3, 0.2, 3]));
  r.min.forEach((v, i) => near(v, [-1, -0.5, -1.5][i], 1e-6, 'rounded min'));
  r.max.forEach((v, i) => near(v, [1, 0.5, 1.5][i], 1e-6, 'rounded max'));
  const s = part('sphere', [1.5, 12, 8]);
  for (let i = 0; i < s.vertexCount; i++) near(len(vtx(s, i)), 1.5, 1e-5, 'sphere radius');
  const l = K.bounds(part('lathe', [[[1, 0], [1, 2]], 16]));
  near(l.max[1], 2);
  near(l.max[0], 1);
  const e = K.bounds(part('extrude', [[[0, 0], [2, 0], [2, 1], [0, 1]], 3]));
  assert.deepEqual([e.min[2], e.max[2]], [-1.5, 1.5]);
});

test('texture coordinates are in metres', () => {
  const d = part('box', [2, 3, 4]);
  // the +z face is 2 wide and 3 tall
  let maxU = 0;
  let maxV = 0;
  for (let i = 0; i < d.vertexCount; i++) {
    if (nrm(d, i)[2] > 0.9) { maxU = Math.max(maxU, d.uv[i * 2]); maxV = Math.max(maxV, d.uv[i * 2 + 1]); }
  }
  near(maxU, 2);
  near(maxV, 3);
  const scaled = part('box', [2, 3, 4], { uvScale: [2, 0.5], uvOffset: [1, 0] });
  let su = 0;
  for (let i = 0; i < scaled.vertexCount; i++) if (nrm(scaled, i)[2] > 0.9) su = Math.max(su, scaled.uv[i * 2]);
  near(su, 5);
});

test('a mirroring scale keeps the triangles facing outward', () => {
  const d = part('extrude', [[[0, 0], [2, 0], [2, 1], [0, 1]], 3], { scale: [-1, 1, 1] });
  const r = inspect(d);
  assert.equal(r.wrong, 0);
  near(r.volume, 6, 1e-9);
});

test('triangulate covers a concave outline exactly', () => {
  const poly = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]]; // an L, area 7
  const tris = K.triangulate(poly);
  let area = 0;
  for (const [i, j, k] of tris) {
    const a = poly[i];
    const b = poly[j];
    const c = poly[k];
    const s = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    assert.ok(s > 0, 'every triangle is counter-clockwise');
    area += s;
  }
  near(area, 7, 1e-9);
  assert.equal(tris.length, 4);
});

test('place composes rotations exactly and mirrorX mirrors every shape', () => {
  const parts = [
    { shape: 'box', args: [1, 0.5, 2], pos: [1, 2, 3], rot: [0.3, -0.4, 0.2] },
    { shape: 'cyl', args: [0.2, 0.2, 1, 8], pos: [-1, 0, 2], rot: [0, 0.5, 0.1] }
  ];
  const group = { pos: [5, -1, 2], rot: [0.2, 0.9, -0.3] };
  const moved = K.merge(K.place(parts, group));
  const plain = K.merge(parts);
  const m = K.rotationMatrix(...group.rot);
  for (let i = 0; i < plain.vertexCount; i++) {
    const p = vtx(plain, i);
    const want = [
      m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + group.pos[0],
      m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + group.pos[1],
      m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + group.pos[2]
    ];
    const got = vtx(moved, i);
    for (let k = 0; k < 3; k++) near(got[k], want[k], 1e-5, 'placed vertex');
  }
  // euler <-> matrix round trip
  for (const e of [[0.3, -0.4, 0.2], [1.2, 0.7, -2.5], [-0.5, 1.4, 0.9]]) {
    const back = K.rotationMatrix(...K.eulerFromMatrix(K.rotationMatrix(...e)));
    const orig = K.rotationMatrix(...e);
    for (let i = 0; i < 9; i++) near(back[i], orig[i], 1e-9, 'round trip');
  }
  // a wedge that is not symmetric: its mirror must be its true reflection, still facing outward
  const wedge = [{ shape: 'extrude', args: [[[0, 0], [2, 0], [0, 1]], 1], pos: [3, 0, 0], rot: [0, 0.4, 0] }];
  const both = K.mirrorX(wedge);
  assert.equal(both.length, 2);
  const a = K.merge([both[0]]);
  const b = K.merge([both[1]]);
  assert.equal(inspect(b).wrong, 0);
  assert.ok(inspect(b).volume > 0);
  const ba = K.bounds(a);
  const bb = K.bounds(b);
  near(bb.min[0], -ba.max[0], 1e-6);
  near(bb.max[0], -ba.min[0], 1e-6);
  // every mirrored vertex is the original reflected: compare as sorted lists
  const key = (d, flip) => Array.from({ length: d.vertexCount }, (_, i) => { const p = vtx(d, i); return [flip * p[0], p[1], p[2]].map((v) => v.toFixed(4)).join(','); }).sort();
  assert.deepEqual(key(b, 1), key(a, -1));
});

test('strut runs from one point to another', () => {
  for (const [p, q] of [[[0, 0, 0], [0, 0, 2]], [[1, 1, 1], [3, 4, -2]], [[0, 0, 0], [0, -3, 0]], [[0, 0, 0], [0, 3, 0]]]) {
    const d = K.merge([K.strut(p, q, 0.05, { segments: 8 })]);
    const dir = sub(q, p);
    const L = len(dir);
    const u = dir.map((v) => v / L);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < d.vertexCount; i++) {
      const t = dot(sub(vtx(d, i), p), u);
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
      const off = sub(sub(vtx(d, i), p), u.map((v) => v * t));
      assert.ok(len(off) < 0.0501, 'stays inside the radius');
    }
    near(lo, 0, 1e-6, 'starts at a');
    near(hi, L, 1e-6, 'ends at b');
    assert.equal(inspect(d).wrong, 0);
  }
});

test('concat, bakeColor and the three.js geometry', () => {
  const a = part('box', [1, 1, 1], { color: 0xff0000 });
  const b = part('sphere', [1, 8, 6], { color: 0x00ff00 });
  const both = K.concat([a, null, b]);
  assert.equal(both.vertexCount, a.vertexCount + b.vertexCount);
  assert.equal(both.uv.length, both.vertexCount * 2);
  assert.equal(both.color[0], 1);
  K.bakeColor(both, (pos, n, c) => [c[0] * 0.5, c[1], c[2]]);
  assert.equal(both.color[0], 0.5);
  const geo = K.toBufferGeometry(THREE, both);
  assert.equal(geo.attributes.position.count, both.vertexCount);
  assert.equal(geo.attributes.uv.count, both.vertexCount);
  geo.computeBoundingBox();
  assert.ok(geo.boundingBox.max.x >= 1);
  const mesh = K.toMesh(THREE, both, new THREE.MeshStandardMaterial({ vertexColors: true }));
  assert.ok(mesh.isMesh);
  geo.dispose();
});

test('nested part lists are flattened and unknown shapes are refused', () => {
  const d = K.merge([[{ shape: 'box', args: [1, 1, 1] }, [{ shape: 'box', args: [1, 1, 1], pos: [3, 0, 0] }]], null]);
  assert.equal(d.vertexCount, 72);
  assert.throws(() => K.merge([{ shape: 'teapot' }]), /unknown shape/);
});

test('box projection UVs run on across stacked parts, extrusions can leave their ends open', () => {
  const stack = K.merge([
    { shape: 'box', args: [2, 1, 1], pos: [0, 0.5, 0], uvMode: 'box' },
    { shape: 'box', args: [2, 1, 1], pos: [0, 1.5, 0], uvMode: 'box' }
  ]);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < stack.vertexCount; i++) {
    if (nrm(stack, i)[2] > 0.9) { lo = Math.min(lo, stack.uv[i * 2 + 1]); hi = Math.max(hi, stack.uv[i * 2 + 1]); }
  }
  near(lo, 0);
  near(hi, 2);
  const top = K.merge([{ shape: 'box', args: [2, 1, 1], uvMode: 'box', uvTopScale: 0.5, uvOffset: [3, 0] }]);
  let maxV = 0;
  let maxU = -Infinity;
  for (let i = 0; i < top.vertexCount; i++) {
    if (nrm(top, i)[1] > 0.9) { maxV = Math.max(maxV, Math.abs(top.uv[i * 2 + 1])); maxU = Math.max(maxU, top.uv[i * 2]); }
  }
  near(maxV, 0.25);
  near(maxU, 4);
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const open = part('extrude', [square, 2, { caps: false }]);
  const closed = part('extrude', [square, 2]);
  assert.equal(closed.vertexCount - open.vertexCount, 12, 'two caps of two triangles');
});
