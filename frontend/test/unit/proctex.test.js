// Procedural textures are plain maths: same seed, same pixels; tiling textures have no seam; normal maps point the right way.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../../js/render/proctex.js';
import * as THREE from '../vendor/three.module.r160.js';

test('the random generator and the noise are deterministic', () => {
  const a = P.mulberry32(5);
  const b = P.mulberry32(5);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
  const n1 = P.createNoise(3);
  const n2 = P.createNoise(3);
  const n3 = P.createNoise(4);
  let differs = false;
  for (let i = 0; i < 50; i++) {
    const x = i * 0.37;
    const y = i * 0.61;
    assert.equal(n1.fbm(x, y), n2.fbm(x, y));
    assert.equal(n1.worley(x, y).f1, n2.worley(x, y).f1);
    if (n1.perlin(x, y) !== n3.perlin(x, y)) differs = true;
  }
  assert.ok(differs, 'another seed gives another pattern');
});

test('noise stays in range and has a sensible spread', () => {
  const n = P.createNoise(11);
  let lo = Infinity;
  let hi = -Infinity;
  let sum = 0;
  const count = 4000;
  for (let i = 0; i < count; i++) {
    const v = n.perlin(i * 0.173, i * 0.291);
    assert.ok(v >= 0 && v <= 1);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
    sum += v;
    const f = n.fbm(i * 0.1, i * 0.07, { octaves: 5 });
    const r = n.ridged(i * 0.1, i * 0.07);
    assert.ok(f >= 0 && f <= 1 && r >= 0 && r <= 1);
    const w = n.worley(i * 0.13, i * 0.17);
    assert.ok(w.f1 >= 0 && w.f1 <= w.f2 && w.id >= 0 && w.id <= 1);
  }
  assert.ok(lo < 0.25 && hi > 0.75, `uses most of the range (${lo}..${hi})`);
  assert.ok(Math.abs(sum / count - 0.5) < 0.05, 'centred on 0.5');
});

test('a field made with a period tiles without a seam', () => {
  const size = 64;
  const n = P.createNoise(2);
  const freq = 4;
  const f = P.makeField(size, (u, v) => n.fbm(u * freq, v * freq, { period: freq, octaves: 3 }));
  const w = P.makeField(size, (u, v) => n.worley(u * freq, v * freq, freq).f1);
  for (const field of [f, w]) {
    let worstEdge = 0;
    let typical = 0;
    for (let i = 0; i < size; i++) {
      worstEdge = Math.max(worstEdge, Math.abs(field[i * size + size - 1] - field[i * size]), Math.abs(field[(size - 1) * size + i] - field[i]));
      typical += Math.abs(field[i * size + 1] - field[i * size]);
    }
    typical /= size;
    assert.ok(worstEdge < typical * 4 + 0.05, `edge step ${worstEdge} is like an ordinary step ${typical}`);
  }
  // the very same sample one period apart is identical
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  close(n.fbm(1.3, 2.1, { period: 4 }), n.fbm(5.3, 2.1, { period: 4 }));
  close(n.worley(1.3, 2.1, 4).f1, n.worley(1.3, 6.1, 4).f1);
});

test('normalizeField and blurField', () => {
  const f = Float32Array.from([2, 4, 6, 8]);
  P.normalizeField(f);
  assert.deepEqual(Array.from(f), [0, 1 / 3, 2 / 3, 1].map((v) => Math.fround(v)));
  const size = 8;
  const noisy = P.makeField(size, (u, v, i) => (i % 3) / 2);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const blurred = P.blurField(noisy, size, 1);
  assert.ok(Math.abs(mean(Array.from(blurred)) - mean(Array.from(noisy))) < 1e-5, 'blur keeps the average');
  assert.equal(P.blurField(noisy, size, 0)[5], noisy[5]);
});

test('height maps become normal maps that point the right way', () => {
  const size = 16;
  // a ramp rising to the right (+x): the surface leans left, so the normal's x is negative (< 128)
  const rampX = P.makeField(size, (u) => u);
  const n = P.heightToNormal(rampX, size, 4);
  const mid = (8 * size + 8) * 4;
  assert.ok(n[mid] < 128, 'x leans against the slope');
  assert.ok(Math.abs(n[mid + 1] - 128) <= 1, 'no slope in y');
  assert.ok(n[mid + 2] > 128, 'z points out');
  // a ramp rising with y (v): green is below 128
  const rampY = P.makeField(size, (u, v) => v);
  const m = P.heightToNormal(rampY, size, 4);
  assert.ok(m[mid + 1] < 128, 'y leans against the slope');
  // every normal has unit length (within byte precision)
  const noise = P.createNoise(1);
  const bumpy = P.makeField(size, (u, v) => noise.fbm(u * 4, v * 4, { period: 4 }));
  const nm = P.heightToNormal(bumpy, size, 5);
  for (let i = 0; i < size * size; i++) {
    const x = (nm[i * 4] / 255) * 2 - 1;
    const y = (nm[i * 4 + 1] / 255) * 2 - 1;
    const z = (nm[i * 4 + 2] / 255) * 2 - 1;
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 0.02, 'unit length');
    assert.equal(nm[i * 4 + 3], 255);
  }
  // a flat field gives the straight-up normal (128, 128, 255)
  const flat = P.heightToNormal(new Float32Array(size * size), size, 4);
  assert.deepEqual(Array.from(flat.slice(0, 4)), [128, 128, 255, 255]);
});

test('fields, blur and normal maps also work for textures that are wider than tall', () => {
  const w = 32;
  const h = 8;
  const f = P.makeField(w, (u, v) => u, h);
  assert.equal(f.length, w * h);
  assert.equal(f[0 * w + 16], 0.5);
  assert.equal(P.blurField(f, w, 1, h).length, w * h);
  const n = P.heightToNormal(f, w, 4, h);
  assert.equal(n.length, w * h * 4);
  assert.ok(n[(4 * w + 16) * 4] < 128, 'leans against the slope in x');
  const tall = P.makeField(w, (u, v) => v, h);
  const m = P.heightToNormal(tall, w, 4, h);
  assert.ok(m[(4 * w + 16) * 4 + 1] < 128, 'leans against the slope in y');
});

test('colour ramps, RGBA packing and ORM packing', () => {
  const r = P.ramp([[0, 0x000000], [0.5, 0xff0000], [1, 0xffffff]]);
  assert.deepEqual(r(-1), [0, 0, 0]);
  assert.deepEqual(r(0.25), [127.5, 0, 0]);
  assert.deepEqual(r(0.5), [255, 0, 0]);
  assert.deepEqual(r(2), [255, 255, 255]);
  const px = P.toRGBA(2, (i) => [i * 100, 300, -5, 128]);
  assert.deepEqual(Array.from(px.slice(0, 8)), [0, 255, 0, 128, 100, 255, 0, 128]);
  const orm = P.packORM(2, { ao: 1, roughness: Float32Array.from([0, 0.5, 1, 0.25]), metalness: 1 });
  assert.deepEqual(Array.from(orm.slice(0, 8)), [255, 0, 255, 255, 255, 128, 255, 255]);
});

test('dataTexture makes proper three.js textures', () => {
  const data = P.toRGBA(4, () => [255, 0, 0]);
  const colour = P.dataTexture(THREE, data, 4, 4, { repeat: [3, 2] });
  assert.equal(colour.colorSpace, THREE.SRGBColorSpace);
  assert.equal(colour.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(colour.wrapS, THREE.RepeatWrapping);
  assert.deepEqual([colour.repeat.x, colour.repeat.y], [3, 2]);
  assert.equal(colour.generateMipmaps, true);
  const normal = P.dataTexture(THREE, data, 4, 4, { srgb: false, mipmaps: false });
  assert.equal(normal.colorSpace, THREE.NoColorSpace);
  assert.equal(normal.minFilter, THREE.LinearFilter);
  colour.dispose();
  normal.dispose();
});

test('a texture that is wider than tall can use a different period on each axis', () => {
  const n = P.createNoise(8);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  close(n.perlin(1.3, 0.4, 8, 2), n.perlin(9.3, 0.4, 8, 2));
  close(n.perlin(1.3, 0.4, 8, 2), n.perlin(1.3, 2.4, 8, 2));
  close(n.fbm(2.2, 0.7, { period: 8, periodY: 2, octaves: 3 }), n.fbm(2.2, 2.7, { period: 8, periodY: 2, octaves: 3 }));
  close(n.ridged(2.2, 0.7, { period: 8, periodY: 2 }), n.ridged(10.2, 0.7, { period: 8, periodY: 2 }));
  close(n.worley(1.5, 0.5, 8, 2).f1, n.worley(1.5, 2.5, 8, 2).f1);
});
