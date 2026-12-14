// The shader code that paints the ground textures. Each layer is a function of a position (0..1) inside a tile that
// repeats without a seam, and returns the colour in the rgb channels (linear) and a height in alpha.
// Nothing is downloaded: the textures are made on the graphics chip when the match loads (bake.js), in a few milliseconds.
//
// Every noise takes a "period": the number of cells after which the pattern repeats, which must divide evenly into the tile.

export const NOISE = /* glsl */ `
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
uint cellHash(ivec2 c, vec2 per) {
  vec2 w = mod(vec2(c), per);
  uvec2 u = uvec2(ivec2(w + 0.5));
  return pcg(u.x + pcg(u.y + 0x68e31da4u));
}
float rnd(uint h) { return float(h >> 8) * (1.0 / 16777216.0); }
vec2 gradient(ivec2 c, vec2 per) {
  float a = rnd(cellHash(c, per)) * 6.2831853;
  return vec2(cos(a), sin(a));
}
// smooth gradient noise, about 0.1 .. 0.9 (0.5 on average)
float gnoise(vec2 p, vec2 per) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec2 ii = ivec2(i);
  float a = dot(gradient(ii, per), f);
  float b = dot(gradient(ii + ivec2(1, 0), per), f - vec2(1.0, 0.0));
  float c = dot(gradient(ii + ivec2(0, 1), per), f - vec2(0.0, 1.0));
  float d = dot(gradient(ii + ivec2(1, 1), per), f - vec2(1.0, 1.0));
  return 0.5 + 0.7 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p, vec2 per, int oct) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int k = 0; k < 6; k++) {
    if (k >= oct) break;
    s += a * gnoise(p, per);
    n += a;
    p *= 2.0;
    per *= 2.0;
    a *= 0.5;
  }
  return s / n;
}
// sharp ridges (rock crests): 0..1
float ridged(vec2 p, vec2 per, int oct) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int k = 0; k < 6; k++) {
    if (k >= oct) break;
    float v = 1.0 - abs(2.0 * gnoise(p, per) - 1.0);
    s += a * v * v;
    n += a;
    p *= 2.0;
    per *= 2.0;
    a *= 0.5;
  }
  return s / n;
}
// cellular noise: x = distance to the nearest point, y = to the second nearest, z = a random number for the nearest cell
vec3 worley(vec2 p, float per) {
  vec2 i = floor(p);
  vec2 f = p - i;
  float d1 = 8.0;
  float d2 = 8.0;
  float id = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 c = ivec2(i) + ivec2(x, y);
      uint h = cellHash(c, vec2(per));
      vec2 o = vec2(float(h & 1023u), float((h >> 10) & 1023u)) * (1.0 / 1023.0);
      vec2 r = vec2(float(x), float(y)) + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; id = rnd(pcg(h + 17u)); }
      else if (d < d2) { d2 = d; }
    }
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
// the same, and also the vector from the pixel to the nearest point (to give every cell its own tilt)
vec3 worleyV(vec2 p, float per, out vec2 toPoint) {
  vec2 i = floor(p);
  vec2 f = p - i;
  float d1 = 8.0;
  float d2 = 8.0;
  float id = 0.0;
  toPoint = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 c = ivec2(i) + ivec2(x, y);
      uint h = cellHash(c, vec2(per));
      vec2 o = vec2(float(h & 1023u), float((h >> 10) & 1023u)) * (1.0 / 1023.0);
      vec2 r = vec2(float(x), float(y)) + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; id = rnd(pcg(h + 17u)); toPoint = r; }
      else if (d < d2) { d2 = d; }
    }
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
float hash12(vec2 p, float per) { return rnd(cellHash(ivec2(floor(p)), vec2(per))); }
vec3 srgb(float r, float g, float b) {
  vec3 c = vec3(r, g, b);
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, step(c, vec3(0.04045)));
}
float band(float x, float a, float b) { return smoothstep(a, b, x); }
`;

// ---------------------------------------------------------------------------------------------------------
// One size of stones scattered on a surface: x = how much of this pixel is stone, y = the stone's dome (height),
// z = a random number for its colour, w = contact shadow just outside it. "per" must be even (the wobble runs at half of it).
const STONES = /* glsl */ `
vec4 stones(vec2 uv, float per, float density, float rMin, float rMax, float warp, float seed) {
  vec2 q = uv * (per * 0.5) + seed;
  vec2 w = uv * per + warp * vec2(gnoise(q, vec2(per * 0.5)) - 0.5, gnoise(q + 5.3, vec2(per * 0.5)) - 0.5);
  vec3 s = worley(w, per);
  float on = step(1.0 - density, fract(s.z * 7.13 + seed * 0.37));
  float rad = mix(rMin, rMax, fract(s.z * 3.77 + seed * 0.11));
  float mask = on * (1.0 - smoothstep(rad * 0.62, rad, s.x));
  float dome = on * clamp(1.0 - (s.x / rad) * (s.x / rad), 0.0, 1.0);
  float ring = on * smoothstep(rad * 1.8, rad * 0.95, s.x) * (1.0 - mask);
  return vec4(mask, dome, fract(s.z * 5.31 + seed * 0.53), ring);
}
vec3 stoneColor(float id) {
  return id < 0.22 ? srgb(0.46, 0.43, 0.40) : id < 0.46 ? srgb(0.56, 0.52, 0.46) : id < 0.68 ? srgb(0.38, 0.36, 0.35) : id < 0.88 ? srgb(0.62, 0.57, 0.49) : srgb(0.52, 0.41, 0.35);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Dry earth: dust, sand grain, loose stones of three sizes, here and there a crack. Tile 4.5 m.
export const EARTH = /* glsl */ `
${STONES}
vec4 layer(vec2 uv) {
  float und = fbm(uv * 3.0, vec2(3.0), 4);
  float grain = fbm(uv * 72.0, vec2(72.0), 3);
  float fine = gnoise(uv * 256.0, vec2(256.0));
  float salt = hash12(uv * 512.0, 512.0);

  vec4 big = stones(uv, 14.0, 0.2, 0.16, 0.32, 0.40, 7.0);    // a few rocks, 10-20 cm
  vec4 mid = stones(uv, 26.0, 0.40, 0.15, 0.34, 0.50, 1.0);   // pebbles, 5-12 cm
  vec4 small = stones(uv, 62.0, 0.50, 0.16, 0.32, 0.50, 4.0); // gravel, 1.5-4 cm

  // dust
  float tone = clamp(und * 0.75 + grain * 0.5 - 0.12, 0.0, 1.0);
  vec3 dust = mix(srgb(0.30, 0.26, 0.215), srgb(0.49, 0.43, 0.35), smoothstep(0.2, 0.55, tone));
  dust = mix(dust, srgb(0.66, 0.60, 0.51), smoothstep(0.55, 0.9, tone));
  dust *= 0.9 + 0.2 * fine;
  dust *= 0.94 + 0.12 * salt;

  // dried-mud cracks: faint, and only in a few patches
  vec3 c = worley(uv * 5.0 + 0.2 * gnoise(uv * 10.0, vec2(10.0)), 5.0);
  float dry = smoothstep(0.62, 0.76, fbm(uv * 2.0 + 5.0, vec2(2.0), 3));
  float crack = (1.0 - smoothstep(0.0, 0.045, c.y - c.x)) * dry;

  vec3 col = dust;
  col = mix(col, col * 0.55, crack * 0.32);
  // stones take the dust's colour a little, so they sit in the ground instead of lying on top of it
  vec3 cS = mix(dust, stoneColor(small.z), 0.55) * (0.85 + 0.3 * salt);
  vec3 cM = mix(dust, stoneColor(mid.z), 0.7) * (0.85 + 0.3 * fine);
  vec3 cB = mix(dust, stoneColor(big.z), 0.8) * (0.82 + 0.36 * grain);
  col = mix(col, cS, small.x);
  col = mix(col, cM, mid.x);
  col = mix(col, cB, big.x);
  col *= 1.0 - 0.30 * clamp(small.w * 0.7 + mid.w + big.w, 0.0, 1.0);

  float h = 0.30 * und + 0.08 * grain + 0.04 * fine + 0.40 * max(big.y, max(mid.y * 0.8, small.y * 0.55)) - 0.18 * crack;
  return vec4(col, clamp(h, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------------------------------------
// Gravel and scree: stones of four sizes lying in dust, the coarse ones on top of the fine. Tile 3 m.
export const GRAVEL = /* glsl */ `
${STONES}
vec4 layer(vec2 uv) {
  float und = fbm(uv * 4.0, vec2(4.0), 4);
  float grain = fbm(uv * 96.0, vec2(96.0), 3);
  float facet = gnoise(uv * 140.0, vec2(140.0));
  vec3 dust = mix(srgb(0.24, 0.205, 0.17), srgb(0.40, 0.35, 0.29), smoothstep(0.25, 0.7, und)) * (0.85 + 0.3 * grain);

  vec4 s1 = stones(uv, 96.0, 0.95, 0.22, 0.46, 0.7, 2.0);  // fine gravel, 1.5-3 cm
  vec4 s2 = stones(uv, 48.0, 0.85, 0.20, 0.44, 0.7, 5.0);  // gravel, 2.5-5 cm
  vec4 s3 = stones(uv, 24.0, 0.70, 0.18, 0.42, 0.6, 8.0);  // coarse gravel, 5-10 cm
  vec4 s4 = stones(uv, 10.0, 0.42, 0.20, 0.42, 0.5, 11.0); // cobbles, 12-25 cm

  vec3 col = dust;
  col = mix(col, mix(dust, stoneColor(s1.z), 0.8) * (0.8 + 0.4 * facet), s1.x);
  col *= 1.0 - 0.22 * s1.w;
  col = mix(col, mix(dust, stoneColor(s2.z), 0.8) * (0.8 + 0.4 * facet), s2.x);
  col *= 1.0 - 0.28 * s2.w;
  col = mix(col, mix(dust, stoneColor(s3.z), 0.82) * (0.82 + 0.36 * facet), s3.x);
  col *= 1.0 - 0.32 * s3.w;
  col = mix(col, mix(dust, stoneColor(s4.z), 0.85) * (0.84 + 0.32 * grain), s4.x);
  col *= 1.0 - 0.36 * s4.w;

  float h = 0.14 + 0.06 * und + 0.30 * s1.y;
  h = mix(h, 0.20 + 0.40 * s2.y, s2.x);
  h = mix(h, 0.30 + 0.45 * s3.y, s3.x);
  h = mix(h, 0.45 + 0.55 * s4.y, s4.x);
  return vec4(col, clamp(h, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------------------------------------
// Bedrock: broken into blocks and facets that each lean their own way, chipped edges, dust in the hollows, rust stains. Tile 8 m.
export const ROCK = /* glsl */ `
vec4 layer(vec2 uv) {
  vec2 wp = vec2(gnoise(uv * 4.0 + 1.3, vec2(4.0)), gnoise(uv * 4.0 + 7.1, vec2(4.0))) - 0.5;
  vec2 r1;
  vec2 r2;
  vec2 r3;
  vec3 b1 = worleyV(uv * 7.0 + wp * 1.1, 7.0, r1);   // blocks, about 1 m
  vec3 b2 = worleyV(uv * 20.0 + wp * 2.0, 20.0, r2); // facets, about 40 cm
  vec3 b3 = worleyV(uv * 56.0 + wp * 3.0, 56.0, r3); // chips, about 14 cm
  float e1 = b1.y - b1.x;
  float e2 = b2.y - b2.x;
  float e3 = b3.y - b3.x;
  float f1 = fract(b1.z * 5.7);
  float f2 = fract(b2.z * 3.9);
  float f3 = fract(b3.z * 4.3);

  // every cell is a tilted plane: blocks lean most, chips least
  vec2 t1 = vec2(cos(f1 * 6.2832), sin(f1 * 6.2832));
  vec2 t2 = vec2(cos(f2 * 6.2832), sin(f2 * 6.2832));
  float h = 0.46 + 0.22 * f1 + 0.20 * dot(t1, r1) * (0.4 + 0.6 * fract(b1.z * 13.1));
  h += 0.07 * (f2 - 0.5) + 0.06 * dot(t2, r2);
  h += 0.025 * (f3 - 0.5);
  h -= 0.10 * (1.0 - smoothstep(0.0, 0.10, e1)) + 0.05 * (1.0 - smoothstep(0.0, 0.08, e2)) + 0.025 * (1.0 - smoothstep(0.0, 0.1, e3));
  float grit = fbm(uv * 150.0, vec2(150.0), 3);
  h += 0.03 * (grit - 0.5);

  // colour: grey-brown stone, each block its own tone, lighter on the high parts
  float tone = clamp(0.30 + 0.55 * (h - 0.4) + 0.20 * (f1 - 0.5) + 0.12 * (f2 - 0.5), 0.0, 1.0);
  vec3 col = mix(srgb(0.20, 0.19, 0.185), srgb(0.40, 0.375, 0.35), smoothstep(0.05, 0.55, tone));
  col = mix(col, srgb(0.58, 0.54, 0.49), smoothstep(0.55, 1.0, tone));
  col *= 0.90 + 0.20 * grit;
  // the occasional block is warmer (iron) or cooler (slate)
  col = mix(col, col * vec3(1.18, 0.95, 0.78), smoothstep(0.78, 1.0, fract(b1.z * 9.3)) * 0.8);
  col = mix(col, col * vec3(0.9, 0.97, 1.08), smoothstep(0.80, 1.0, fract(b1.z * 4.1 + 0.3)) * 0.8);
  // rust stains running down, and dust where it has settled
  float rust = smoothstep(0.58, 0.8, fbm(vec2(uv.x * 7.0, uv.y * 2.5), vec2(7.0, 2.5), 4));
  col = mix(col, srgb(0.48, 0.33, 0.24), rust * 0.3);
  float dust = smoothstep(0.52, 0.75, fbm(uv * 6.0 + 2.0, vec2(6.0), 4)) * (1.0 - smoothstep(0.35, 0.6, tone));
  col = mix(col, srgb(0.46, 0.40, 0.33), dust * 0.55);
  // joints: dark, but only along some of the block borders
  float joint = (1.0 - smoothstep(0.0, 0.045, e1)) * smoothstep(0.35, 0.6, fbm(uv * 9.0 + 3.0, vec2(9.0), 3));
  float joint2 = (1.0 - smoothstep(0.0, 0.03, e2)) * smoothstep(0.55, 0.75, fbm(uv * 6.0 + 11.0, vec2(6.0), 3)) * 0.7;
  col = mix(col, srgb(0.07, 0.065, 0.065), clamp(joint + joint2, 0.0, 1.0) * 0.6);
  return vec4(col, clamp(h, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------------------------------------
// Snow: soft drifts, wind ripples, a few specks of dirt. Tile 7 m.
export const SNOW = /* glsl */ `
vec4 layer(vec2 uv) {
  float drift = fbm(uv * 3.0, vec2(3.0), 4);
  float ripple = 1.0 - abs(2.0 * gnoise(vec2(uv.x * 5.0, uv.y * 40.0) + 3.0 * drift, vec2(5.0, 40.0)) - 1.0);
  float ripple2 = 1.0 - abs(2.0 * gnoise(vec2(uv.x * 11.0, uv.y * 84.0), vec2(11.0, 84.0)) - 1.0);
  float crust = fbm(uv * 48.0, vec2(48.0), 3);
  float h = 0.52 * drift + 0.26 * ripple * ripple + 0.08 * ripple2 + 0.08 * crust;
  float shade = smoothstep(0.25, 0.75, h);
  vec3 col = mix(srgb(0.74, 0.82, 0.94), srgb(0.95, 0.965, 0.98), shade);
  col = mix(col, srgb(0.985, 0.975, 0.955), smoothstep(0.7, 0.95, h) * 0.5);
  float speck = step(0.985, hash12(uv * 170.0, 170.0)) * (0.5 + 0.5 * crust);
  col = mix(col, srgb(0.34, 0.31, 0.29), speck * 0.8);
  float dirty = smoothstep(0.62, 0.74, fbm(uv * 4.0 + 2.0, vec2(4.0), 3));
  col = mix(col, srgb(0.66, 0.66, 0.68), dirty * 0.22);
  return vec4(col, clamp(h, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------------------------------------
// Frozen river: pale grey-blue ice, frost cracks, trapped bubbles, drifted snow. Tile 7 m.
export const ICE = /* glsl */ `
vec4 layer(vec2 uv) {
  float depth = fbm(uv * 3.0, vec2(3.0), 4);
  float swirl = fbm(uv * 7.0 + 4.0, vec2(7.0), 4);
  vec3 col = mix(srgb(0.30, 0.44, 0.52), srgb(0.58, 0.73, 0.80), smoothstep(0.25, 0.7, depth));
  col = mix(col, srgb(0.76, 0.86, 0.91), smoothstep(0.55, 0.85, swirl) * 0.4);

  vec2 w = uv * 5.0 + 0.35 * vec2(gnoise(uv * 10.0 + 2.0, vec2(10.0)) - 0.5, gnoise(uv * 10.0 + 6.0, vec2(10.0)) - 0.5);
  vec3 c1 = worley(w, 5.0);
  float crack1 = 1.0 - smoothstep(0.0, 0.045, c1.y - c1.x);
  vec3 c2 = worley(uv * 13.0 + 0.5, 13.0);
  float crack2 = (1.0 - smoothstep(0.0, 0.03, c2.y - c2.x)) * smoothstep(0.35, 0.65, fbm(uv * 3.0 + 7.0, vec2(3.0), 3));
  float crack = clamp(crack1 + crack2 * 0.7, 0.0, 1.0);
  col = mix(col, srgb(0.84, 0.90, 0.93), crack * 0.7);
  col = mix(col, srgb(0.12, 0.22, 0.29), crack1 * (1.0 - smoothstep(0.0, 0.012, c1.y - c1.x)) * 0.5);

  vec3 bub = worley(uv * 34.0, 34.0);
  float bOn = step(0.7, fract(bub.z * 11.3));
  float bubble = bOn * (1.0 - smoothstep(0.08, 0.2, bub.x));
  col = mix(col, srgb(0.88, 0.93, 0.96), bubble * 0.55);

  float snow = smoothstep(0.64, 0.76, fbm(uv * 3.0 + 1.0, vec2(3.0), 4));
  float sh = fbm(uv * 20.0, vec2(20.0), 3);
  col = mix(col, mix(srgb(0.86, 0.90, 0.95), srgb(0.97, 0.98, 1.0), sh), snow * 0.75);

  float h = 0.55 + 0.12 * depth + 0.06 * swirl - 0.3 * crack + 0.28 * snow * sh;
  return vec4(col, clamp(h, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------------------------------------
// Large-scale variation that breaks up the repeating tiles. Linear data, not colour.
//   r broad blotches   g medium blotches   b patch mask (dry scrub, bare patches)   a fine speckle
export const MACRO = /* glsl */ `
vec4 layer(vec2 uv) {
  float r = fbm(uv * 3.0, vec2(3.0), 5);
  float g = fbm(uv * 4.0 + 17.0, vec2(4.0), 4);
  float b = fbm(uv * 5.0 + 3.0, vec2(5.0), 4);
  float a = fbm(uv * 24.0, vec2(24.0), 3);
  r = clamp((r - 0.5) * 2.2 + 0.5, 0.0, 1.0);
  g = clamp((g - 0.5) * 2.2 + 0.5, 0.0, 1.0);
  b = smoothstep(0.40, 0.64, b);
  a = clamp((a - 0.5) * 2.4 + 0.5, 0.0, 1.0);
  return vec4(r, g, b, a);
}
`;

/** A pass that turns the height in the alpha of a baked layer into what the ground shader reads:
 *  rg = how the surface leans (-x and -z slope), b = roughness, a = cavity (crevices darker). */
export const DERIVE = /* glsl */ `// BOP_GROUND
uniform sampler2D tSource;
uniform float uTexel;      // 1 / size
uniform float uStrength;   // how steep the relief looks
uniform float uRough;      // roughness of a medium-high spot
uniform float uRoughVar;   // roughness change from low to high (signed)
uniform float uCavity;     // how dark the crevices get
varying vec2 vUv;
float H(vec2 o) { return texture2D(tSource, vUv + o * uTexel).a; }
void main() {
  float l = H(vec2(-1.0, 0.0));
  float r = H(vec2(1.0, 0.0));
  float d = H(vec2(0.0, -1.0));
  float u = H(vec2(0.0, 1.0));
  float c = H(vec2(0.0));
  vec2 g = clamp(vec2(l - r, d - u) * uStrength, -1.0, 1.0);
  float avg = (H(vec2(-3.0, 0.0)) + H(vec2(3.0, 0.0)) + H(vec2(0.0, -3.0)) + H(vec2(0.0, 3.0))
    + H(vec2(-2.0, -2.0)) + H(vec2(2.0, -2.0)) + H(vec2(-2.0, 2.0)) + H(vec2(2.0, 2.0))) * 0.125;
  float cavity = 1.0 - clamp((avg - c) * uCavity, 0.0, 1.0);
  float rough = clamp(uRough + uRoughVar * (c - 0.5), 0.04, 1.0);
  gl_FragColor = vec4(g * 0.5 + 0.5, rough, cavity);
}
`;
