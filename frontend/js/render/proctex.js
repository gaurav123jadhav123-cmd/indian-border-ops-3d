// Procedural textures: surfaces made from maths instead of image files (no downloads, nothing to host).
//
// Everything here is plain arithmetic on typed arrays. That makes it deterministic (the same seed gives the
// same pixels on every phone and in every test), able to run in Node, and quick: a 256x256 texture takes a
// few milliseconds. Only `dataTexture` / `canvasTexture` touch three.js.
//
// Typical use:
//   const noise = createNoise(7);
//   const h = makeField(256, (u, v) => noise.fbm(u * 8, v * 8, { period: 8 }));   // 0..1 height, tiles
//   const normal = dataTexture(THREE, heightToNormal(h, 256, 3), 256, 256, { srgb: false });
//   const color = dataTexture(THREE, toRGBA(256, (i) => paint(h[i])), 256, 256);  // sRGB colours
//   material.map = color; material.normalMap = normal;   // and material.map.repeat.set(4, 4)
//
// All fields are Float32Array(size * size), row-major, values nominally 0..1. A field made with an integer
// `period` equal to its frequency tiles without a seam. Row y is v = y / size (texture "up" is +y).

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const mix = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a || 1));
  return t * t * (3 - 2 * t);
};

/** A small fast seeded random generator: () => number in [0, 1). */
export function mulberry32(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GRADS = [
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
  [1, 0], [-1, 0], [0, 1], [0, -1]
];
const wrapIndex = (i, p) => (p ? ((i % p) + p) % p : i);

/**
 * Seeded noise. Every function takes lattice coordinates (x, y: one unit = one noise cell) and an optional
 * integer `period` (cells) after which the pattern repeats exactly, so textures tile.
 *   perlin(x, y, period, periodY)   smooth gradient noise, 0..1 (0.5 on average); periodY defaults to period
 *   fbm(x, y, { octaves, lacunarity, gain, period, periodY })    layered perlin, 0..1 (lacunarity must be an integer to tile)
 *   ridged(x, y, { octaves, lacunarity, gain, period, periodY }) sharp ridges (mountain crests, cracks), 0..1
 *   worley(x, y, period, periodY)   cellular: { f1, f2, id } distance to the nearest and second nearest point, id 0..1 per cell
 *   hash(ix, iy, period)            0..1 random number per lattice cell
 * A texture that is not square needs a different period per axis (a 4:1 tile: period 8 across, 2 down).
 */
export function createNoise(seed = 1) {
  const rnd = mulberry32(seed * 7919 + 13);
  const perm = new Uint8Array(512);
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255];

  const cell = (ix, iy, p, py = p) => perm[(perm[wrapIndex(ix, p) & 255] + wrapIndex(iy, py)) & 255];
  const hash = (ix, iy, p = 0) => cell(ix, iy, p) / 255;
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

  function perlin(x, y, p = 0, py = p) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const g = (cx, cy, dx, dy) => {
      const gr = GRADS[cell(cx, cy, p, py) & 7];
      return gr[0] * dx + gr[1] * dy;
    };
    const u = fade(fx);
    const v = fade(fy);
    const n00 = g(ix, iy, fx, fy);
    const n10 = g(ix + 1, iy, fx - 1, fy);
    const n01 = g(ix, iy + 1, fx, fy - 1);
    const n11 = g(ix + 1, iy + 1, fx - 1, fy - 1);
    const value = mix(mix(n00, n10, u), mix(n01, n11, u), v); // about -0.7 .. 0.7
    return clamp01(0.5 + value * 0.7071);
  }

  function fbm(x, y, { octaves = 4, lacunarity = 2, gain = 0.5, period = 0, periodY = period } = {}) {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * perlin(x * freq, y * freq, period ? period * freq : 0, periodY ? periodY * freq : 0);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  function ridged(x, y, { octaves = 4, lacunarity = 2, gain = 0.5, period = 0, periodY = period } = {}) {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      const n = 1 - Math.abs(perlin(x * freq, y * freq, period ? period * freq : 0, periodY ? periodY * freq : 0) * 2 - 1);
      sum += amp * n * n;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  function worley(x, y, p = 0, py = p) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let f1 = Infinity;
    let f2 = Infinity;
    let id = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const h = cell(cx, cy, p, py);
        const fx = cx + (perm[(h + 31) & 255] / 255);
        const fy = cy + (perm[(h + 97) & 255] / 255);
        const d = Math.hypot(fx - x, fy - y);
        if (d < f1) { f2 = f1; f1 = d; id = h / 255; } else if (d < f2) f2 = d;
      }
    }
    return { f1, f2, id };
  }

  return { perlin, fbm, ridged, worley, hash };
}

/** A width x height field (height defaults to width): fn(u, v, index) -> number, with u and v running 0..1 across the texture. */
export function makeField(size, fn, height = size) {
  const f = new Float32Array(size * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < size; x++) f[y * size + x] = fn(x / size, y / height, y * size + x);
  }
  return f;
}

/** Stretch a field to lo..hi (default 0..1) in place. */
export function normalizeField(f, lo = 0, hi = 1) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < f.length; i++) { min = Math.min(min, f[i]); max = Math.max(max, f[i]); }
  const k = (hi - lo) / (max - min || 1);
  for (let i = 0; i < f.length; i++) f[i] = lo + (f[i] - min) * k;
  return f;
}

/** Box blur that wraps at the edges (so a tiling texture still tiles). Returns a new field. `size` is the width. */
export function blurField(f, size, radius = 1, height = size) {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0) return Float32Array.from(f);
  const tmp = new Float32Array(f.length);
  const out = new Float32Array(f.length);
  const span = 2 * r + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += f[y * size + ((x + k + size) % size)];
      tmp[y * size + x] = s / span;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[((y + k + height) % height) * size + x];
      out[y * size + x] = s / span;
    }
  }
  return out;
}

/**
 * Height field -> tangent-space normal map as RGBA bytes (OpenGL convention, what three.js expects;
 * texture row y is v = y / height). `size` is the width, `height` defaults to it. `strength` is how steep
 * the surface looks (try 1-6). Wraps at the edges.
 */
export function heightToNormal(f, size, strength = 2, height = size) {
  const out = new Uint8Array(size * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < size; x++) {
      const l = f[y * size + ((x + size - 1) % size)];
      const r = f[y * size + ((x + 1) % size)];
      const d = f[((y + height - 1) % height) * size + x];
      const u = f[((y + 1) % height) * size + x];
      let nx = (l - r) * strength;
      let ny = (d - u) * strength;
      const nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      const o = (y * size + x) * 4;
      out[o] = Math.round((nx * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** A colour ramp: stops [[t, 0xRRGGBB], ...] sorted by t (0..1) -> (t) => [r, g, b] in 0..255 (sRGB). */
export function ramp(stops) {
  const parts = stops.map(([t, hex]) => [t, (hex >> 16) & 255, (hex >> 8) & 255, hex & 255]);
  return (t) => {
    if (t <= parts[0][0]) return [parts[0][1], parts[0][2], parts[0][3]];
    for (let i = 1; i < parts.length; i++) {
      if (t <= parts[i][0]) {
        const a = parts[i - 1];
        const b = parts[i];
        const k = (t - a[0]) / (b[0] - a[0] || 1);
        return [mix(a[1], b[1], k), mix(a[2], b[2], k), mix(a[3], b[3], k)];
      }
    }
    const last = parts[parts.length - 1];
    return [last[1], last[2], last[3]];
  };
}

/** RGBA bytes from fn(index, x, y) -> [r, g, b] or [r, g, b, a] (0..255). */
export function toRGBA(width, fn, height = width) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const c = fn(i, x, y);
      const o = i * 4;
      out[o] = Math.max(0, Math.min(255, Math.round(c[0])));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(c[1])));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(c[2])));
      out[o + 3] = c.length > 3 ? Math.max(0, Math.min(255, Math.round(c[3]))) : 255;
    }
  }
  return out;
}

/**
 * Pack a "roughness / metalness" map the way three.js reads it: roughness from the green channel and
 * metalness from the blue channel (red can carry ambient occlusion). Each argument is a field (Float32Array
 * 0..1) or a constant number.
 */
export function packORM(size, { ao = 1, roughness = 0.8, metalness = 0 } = {}) {
  const pick = (v, i) => (typeof v === 'number' ? v : v[i]);
  return toRGBA(size, (i) => [pick(ao, i) * 255, pick(roughness, i) * 255, pick(metalness, i) * 255]);
}

/**
 * A three.js texture from raw RGBA bytes. Colour maps stay `srgb: true` (the default); normal, roughness,
 * metalness and other data maps need `srgb: false`. `repeat` tiles it over a surface (UVs from the model
 * kit are in metres, so repeat = 1 / (metres per tile)).
 */
export function dataTexture(THREE, data, width, height = width, { srgb = true, repeat = null, anisotropy = 4, mipmaps = true, wrap = true } = {}) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = mipmaps;
  tex.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  if (wrap) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  tex.needsUpdate = true;
  return tex;
}

/**
 * A texture drawn with the 2D canvas (for lettering, stencils, signs, faces: things maths alone does badly).
 * draw(ctx, width, height) paints it. Needs a document, so only in the browser.
 */
export function canvasTexture(THREE, doc, width, height, draw, { srgb = true, anisotropy = 4, repeat = null, wrap = false } = {}) {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  if (wrap) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  return tex;
}
