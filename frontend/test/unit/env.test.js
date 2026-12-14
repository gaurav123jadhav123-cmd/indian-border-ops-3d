// The sun and the sky palette are shared by the light, the shadow, the sky dome and the reflection map: they must agree and make sense.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SUN_DIR, SUN_COLOR, SKY_ZENITH, SKY_MID, SKY_HORIZON, SKY_GROUND, FOG_COLOR, SUN_DISTANCE } from '../../js/render/env/sun.js';
import { cloudNoiseData } from '../../js/render/env/skynoise.js';

const lum = (hex) => {
  const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin((hex >> 16) & 255) + 0.7152 * lin((hex >> 8) & 255) + 0.0722 * lin(hex & 255);
};
const blueness = (hex) => (hex & 255) - ((hex >> 16) & 255);

test('the sun direction is a unit vector, well above the horizon, and does not favour either base', () => {
  assert.equal(SUN_DIR.length, 3);
  near(Math.hypot(...SUN_DIR), 1, 1e-9);
  const elevation = (Math.asin(SUN_DIR[1]) * 180) / Math.PI;
  assert.ok(elevation > 30 && elevation < 60, `elevation ${elevation}`);
  // the bases face each other along z: the sun must come mostly from the side
  assert.ok(Math.abs(SUN_DIR[2]) < 0.35 * Math.hypot(SUN_DIR[0], SUN_DIR[2]), 'mostly from the east or west');
  assert.ok(SUN_DISTANCE > 50);
  assert.ok(Object.isFrozen(SUN_DIR));
});

test('the sky gets darker and bluer from the horizon to the zenith, and the haze is the fog', () => {
  assert.ok(lum(SKY_HORIZON) > lum(SKY_MID) && lum(SKY_MID) > lum(SKY_ZENITH));
  assert.ok(blueness(SKY_ZENITH) > blueness(SKY_MID) && blueness(SKY_MID) > blueness(SKY_HORIZON));
  assert.equal(FOG_COLOR, SKY_HORIZON, 'the horizon ends in the fog colour: no seam where the land fades out');
  assert.ok(lum(SKY_GROUND) < lum(SKY_HORIZON), 'ground bounce is darker than the bright sky');
  assert.ok(((SUN_COLOR >> 16) & 255) >= (SUN_COLOR & 255), 'the sun is warm, not blue');
});

test('the cloud noise tiles, is deterministic, and uses its range', () => {
  const size = 64;
  const a = cloudNoiseData(size, 17);
  const b = cloudNoiseData(size, 17);
  assert.deepEqual(Array.from(a.slice(0, 400)), Array.from(b.slice(0, 400)));
  assert.equal(a.length, size * size * 4);
  for (const ch of [0, 1, 2]) {
    let lo = 255;
    let hi = 0;
    let inner = 0;
    let seam = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = a[(y * size + x) * 4 + ch];
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        if (x < size - 1) inner += Math.abs(v - a[(y * size + x + 1) * 4 + ch]);
      }
      seam += Math.abs(a[(y * size + size - 1) * 4 + ch] - a[y * size * 4 + ch]);
    }
    assert.ok(lo <= 2 && hi >= 253, `channel ${ch} uses its range (${lo}..${hi})`);
    inner /= (size - 1) * size;
    seam /= size;
    assert.ok(seam < inner * 2.5 + 4, `channel ${ch} tiles sideways: seam ${seam} vs ${inner}`);
  }
  for (let i = 3; i < a.length; i += 4) assert.equal(a[i], 255);
});

function near(a, b, eps) {
  assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);
}
