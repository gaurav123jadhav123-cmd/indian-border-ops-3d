// The ground shader, as text pieces that material.js splices into three.js's standard (physically based) material.
// The ground keeps everything the standard material does (sun, sky light, shadows, reflections, fog); only the
// surface is replaced: its colour, roughness, relief and crevices come from blending the baked textures by
// height above sea level, steepness, large-scale noise and the "worn ground" map (roads, tracks, bare patches).
//
// GROUND_TIER 0 / 1 / 2 (low / medium / high) and GROUND_FAR (the land beyond the border) switch parts on and off.

export const MARK = 'BOP_GROUND';

/** The snow line (from, to) and the ice line (from, to) of the playable ground, metres above sea level. The plants read the same numbers. */
export const BANDS = Object.freeze([9.0, 12.0, -2.4, -1.3]);

export const VERTEX_PARS = /* glsl */ `
varying vec3 vGPos;
varying vec3 vGNrm;
`;

export const VERTEX_MAIN = /* glsl */ `
vGPos = transformed;
vGNrm = objectNormal;
`;

export const FRAGMENT_PARS = /* glsl */ `
// BOP_GROUND
varying vec3 vGPos;
varying vec3 vGNrm;
uniform sampler2D tEarth;
uniform sampler2D tRock;
uniform sampler2D tSnow;
uniform sampler2D tIce;
uniform sampler2D tMacro;
#ifndef GROUND_FAR
uniform sampler2D tMap;
uniform vec4 uMapXf;   // x0, z0, 1 / span, 1 / size
#endif
#if GROUND_TIER >= 1
uniform sampler2D nEarth;
uniform sampler2D nRock;
#endif
#if GROUND_TIER >= 2
uniform sampler2D tGravel;
uniform sampler2D nGravel;
uniform sampler2D nSnow;
uniform sampler2D nIce;
#endif
uniform vec4 uTile;       // 1 / tile size in metres: earth, rock, snow, ice
uniform float uTileGravel;
uniform vec4 uBands;      // snow line (from, to) and ice line (from, to), metres above sea level
#ifdef GROUND_FAR
uniform vec2 uSunXZ;      // where the sun is, on the ground plane (unit): slopes that face it lose their snow first
#endif

const mat2 RT_EARTH = mat2(0.866, 0.5, -0.5, 0.866);
const mat2 RT_SNOW = mat2(0.966, 0.259, -0.259, 0.966);
const mat2 RT_ICE = mat2(0.94, -0.342, 0.342, 0.94);
const mat2 RT_GRAVEL = mat2(0.643, 0.766, -0.766, 0.643);
const float LANE_MAX = 2.55; // the map's B channel is the distance to the middle of the road, 0 .. LANE_MAX metres (groundmap.js)
const float RUT_AT = 0.8;    // the wheel ruts run this far either side of the middle (layout.js: RUT_OFFSET)

void groundSurface(out vec3 albedo, out float rough, out vec3 normalW, out float cavity) {
  vec3 N = normalize(vGNrm);
  vec2 xz = vGPos.xz;
  float tanS = sqrt(max(0.0, 1.0 - N.y * N.y)) / max(N.y, 0.1); // rise over run
  float viewDist = length(vViewPosition);

  // --- large-scale variation (two scales, so the tiles do not show) ---------------------------
  vec4 mA = texture2D(tMacro, xz * 0.0109);
  vec4 mB = texture2D(tMacro, xz * 0.0437 + vec2(0.37, 0.59));
  float big = mA.r;
  float mid = mB.g;
  float scrub = mA.b;
  float speck = mB.a;

  // --- the land beyond the border: how far out, huge colour patches, and ribs and gullies down the steep faces ------
  float away = 0.0;
  vec4 mC = vec4(0.5);
  float flute = 0.5;
  float couloir = 0.5;
  float steepF = 0.0;
#ifdef GROUND_FAR
  away = smoothstep(10.0, 260.0, length(max(abs(xz) - 140.0, 0.0)));
  mC = texture2D(tMacro, xz * 0.0029 + vec2(0.71, 0.13));
  // the same noise read in the plane of the face and stretched upright: fine ribs, and bigger couloirs, running down the slope
  float sideX = N.x * N.x / max(N.x * N.x + N.z * N.z, 1e-4);
  flute = mix(texture2D(tMacro, vec2(xz.x * 0.0083 + 0.37, vGPos.y * 0.00067)).a, texture2D(tMacro, vec2(xz.y * 0.0083, vGPos.y * 0.00067)).a, sideX);
  couloir = mix(texture2D(tMacro, vec2(xz.x * 0.0025 + 0.21, vGPos.y * 0.0008)).g, texture2D(tMacro, vec2(xz.y * 0.0025, vGPos.y * 0.0008)).g, sideX);
  steepF = smoothstep(0.18, 0.5, tanS) * away;
  tanS += ((flute - 0.5) * 0.34 + (couloir - 0.5) * 0.24) * steepF;
#endif

  // --- worn ground: roads, tracks, bare patches (inside the playable sector only) ----------------
  float worn = 0.0;
  float road = 0.0;
  float ruts = 0.0;
  float lip = 0.0;
  float hump = 0.0;
  float lane = LANE_MAX;
  float stain = 0.0;
#ifndef GROUND_FAR
  vec2 muv = (xz - uMapXf.xy) * uMapXf.z;
  vec4 gm = texture2D(tMap, muv);
  vec2 inner = min(muv, 1.0 - muv);
  gm *= smoothstep(-0.002, 0.012, min(inner.x, inner.y));
  // the edges of the worn patches are ragged, not smooth
  float ragged = 0.65 + 0.7 * mid;
  worn = clamp(gm.r * ragged * 1.25 - 0.08, 0.0, 1.0);
  road = gm.g;
  stain = gm.a;
  worn = max(worn, road);
  // the wheel ruts are drawn from the distance to the middle of the road, so they stay sharp however close you get
  lane = gm.b * LANE_MAX;
  float rutGate = smoothstep(0.55, 0.9, road);
  float acrossRut = (lane - RUT_AT) / 0.17;
  ruts = exp(-acrossRut * acrossRut) * rutGate * (0.7 + 0.3 * mid);
  float acrossLip = (lane - (RUT_AT + 0.36)) / 0.13;
  float acrossIn = (lane - (RUT_AT - 0.36)) / 0.13;
  lip = (exp(-acrossLip * acrossLip) + exp(-acrossIn * acrossIn)) * rutGate;
  hump = (1.0 - smoothstep(0.05, 0.5, lane)) * rutGate;
#endif

  // altitude as the surface "feels" it: hills and valleys wander by a couple of metres
  float hf = vGPos.y + (big - 0.5) * 3.4 + (mid - 0.5) * 1.2;
  hf += ((flute - 0.5) * 10.0 + (couloir - 0.5) * 16.0) * steepF; // snow reaches down the gullies and stops short on the ribs

  // --- which surface where -----------------------------------------------------------------------
  float wIce = (1.0 - smoothstep(uBands.z, uBands.w, hf)) * (1.0 - smoothstep(0.16, 0.34, tanS));
  wIce *= 1.0 - 0.9 * road;
  float snowFrom = uBands.x;
  float snowTo = uBands.y;
  float snowSlopeLo = 0.30;
  float snowSlopeHi = 0.55;
#ifdef GROUND_FAR
  // Beyond the border the land climbs to the mountains and the snow line climbs with it, wandering with the very large noise.
  // Slopes that face the sun lose their snow sooner, the shaded ones keep it, and a steep face holds snow better up here.
  float facing = dot(N.xz, uSunXZ) / max(length(N.xz), 0.05);
  float steepFace = smoothstep(0.08, 0.35, tanS);
  snowFrom += away * (74.0 + (mC.r - 0.5) * 46.0 + facing * steepFace * 28.0);
  snowTo = snowFrom + 3.0 + away * 34.0;
  snowSlopeLo = mix(0.30, 0.42, away);
  snowSlopeHi = mix(0.55, 0.90, away);
#endif
  float wSnow = smoothstep(snowFrom, snowTo, hf) * (1.0 - smoothstep(snowSlopeLo, snowSlopeHi, tanS + (mid - 0.5) * 0.14));
  wSnow *= 1.0 - 0.92 * worn;
  float wRock = smoothstep(0.27, 0.46, tanS + (big - 0.5) * 0.14);
  wRock = max(wRock, smoothstep(4.0, 9.0, hf) * smoothstep(0.12, 0.30, tanS) * 0.8);
  wRock *= 1.0 - 0.8 * worn;
  float wGravel = smoothstep(0.10, 0.20, tanS + (mid - 0.5) * 0.1) * (1.0 - wRock);
#if GROUND_TIER >= 2
  wGravel = max(wGravel, worn * 0.92); // packed gravel on the roads and bare patches
#endif

  float rIce = wIce;
  float rSnow = wSnow * (1.0 - rIce);
  float rRock = wRock * (1.0 - rSnow) * (1.0 - rIce);
  float rGravel = wGravel * (1.0 - rSnow) * (1.0 - rIce) * (1.0 - rRock);
  float rEarth = max(0.0, 1.0 - rIce - rSnow - rRock - rGravel);

  // --- the surfaces ---------------------------------------------------------------------------------
  vec2 uvE = RT_EARTH * xz * uTile.x;
  vec2 uvR = xz * uTile.y;
  vec2 uvS = RT_SNOW * xz * uTile.z;
  vec2 uvI = RT_ICE * xz * uTile.w;
  float blur = worn * 2.2; // trampled ground has lost its pebbles: the texture is read blurred there
  vec4 cE = texture2D(tEarth, uvE, blur);
  vec4 cR = texture2D(tRock, uvR);
  vec4 cS = texture2D(tSnow, uvS);
  vec4 cI = texture2D(tIce, uvI);
#if GROUND_TIER >= 2
  vec2 uvG = RT_GRAVEL * xz * uTileGravel;
  vec4 cG = texture2D(tGravel, uvG);
#else
  vec4 cG = mix(cE, cR, 0.35); // no gravel texture below high: a mix of earth and rock reads as loose stones
#endif

  // blend by height inside the surfaces too: stones stand out of the dust, dust fills the gaps between stones
  float depth = 0.2;
  float eE = rEarth + cE.a * 0.5;
  float eG = rGravel + cG.a * 0.5;
  float eR = rRock + cR.a * 0.5;
  float eS = rSnow + cS.a * 0.5;
  float eI = rIce + cI.a * 0.5;
  float top = max(max(max(eE, eG), max(eR, eS)), eI) - depth;
  float bE = max(eE - top, 0.0) * step(0.001, rEarth);
  float bG = max(eG - top, 0.0) * step(0.001, rGravel);
  float bR = max(eR - top, 0.0) * step(0.001, rRock);
  float bS = max(eS - top, 0.0) * step(0.001, rSnow);
  float bI = max(eI - top, 0.0) * step(0.001, rIce);
  float bSum = max(bE + bG + bR + bS + bI, 1e-4);
  bE /= bSum;
  bG /= bSum;
  bR /= bSum;
  bS /= bSum;
  bI /= bSum;

  vec3 col = cE.rgb * bE + cG.rgb * bG + cR.rgb * bR + cS.rgb * bS + cI.rgb * bI;

  // --- colour: blotches, scrub, roads, ruts, stains ---------------------------------------------------
  col *= 0.80 + 0.40 * big;
  col *= 0.94 + 0.12 * speck;
#ifdef GROUND_FAR
  // huge patches of different rock - rust, slate, buff - so a whole mountain is not one colour
  col *= mix(vec3(1.0), mix(vec3(1.10, 0.97, 0.82), vec3(0.88, 0.95, 1.06), mC.g), away * 0.55);
  col *= 1.0 + (mC.b - 0.5) * 0.5 * away;
  col *= 1.0 + ((flute - 0.5) * 0.9 + (couloir - 0.5) * 0.5) * steepF;
#endif
  float scrubK = scrub * (1.0 - smoothstep(4.0, 9.0, hf)) * (1.0 - smoothstep(0.12, 0.3, tanS)) * (1.0 - worn) * bE;
  col = mix(col, col * vec3(0.80, 0.93, 0.55), scrubK * 0.55);
  // trampled ground: paler, greyer, smoother (dust packed down)
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float bare = (1.0 - bS) * (1.0 - bI);
  vec3 packed = mix(col, vec3(lum) * vec3(1.06, 1.0, 0.92), 0.45) * 1.18;
  col = mix(col, packed, worn * bare * 0.85);
  // the road itself: pale packed gravel, a darker wheel rut each side with a lip of dust along it, the middle a little raised
  vec3 roadCol = vec3(lum) * vec3(1.10, 1.03, 0.93) * 1.32;
  col = mix(col, roadCol, road * bare * 0.7);
  col *= 1.0 - 0.36 * ruts;
  col *= 1.0 + 0.10 * lip + 0.05 * hump;
  col = mix(col, col * vec3(0.5, 0.46, 0.42), stain * 0.85);
  albedo = col;

  // --- roughness, relief, crevices ----------------------------------------------------------------------
  float rE = 0.95;
  float rG = 0.9;
  float rR = 0.85;
  float rS = 0.72;
  float rI = 0.2;
  float cvE = 1.0;
  float cvG = 1.0;
  float cvR = 1.0;
  float cvS = 1.0;
  float cvI = 1.0;
  vec2 lean = vec2(0.0);
#if GROUND_TIER >= 1
  vec4 nE = texture2D(nEarth, uvE, blur);
  vec4 nR = texture2D(nRock, uvR);
  rE = nE.b;
  rR = nR.b;
  cvE = nE.a;
  cvR = nR.a;
  lean += ((nE.rg * 2.0 - 1.0) * RT_EARTH) * bE * 1.0;
  lean += (nR.rg * 2.0 - 1.0) * bR * 1.0;
#endif
#if GROUND_TIER >= 2
  vec4 nG = texture2D(nGravel, uvG);
  vec4 nS = texture2D(nSnow, uvS);
  vec4 nI = texture2D(nIce, uvI);
  rG = nG.b;
  rS = nS.b;
  rI = nI.b;
  cvG = nG.a;
  cvS = nS.a;
  cvI = nI.a;
  lean += ((nG.rg * 2.0 - 1.0) * RT_GRAVEL) * bG * 1.0;
  lean += ((nS.rg * 2.0 - 1.0) * RT_SNOW) * bS * 1.0;
  lean += ((nI.rg * 2.0 - 1.0) * RT_ICE) * bI * 1.0;
#endif
#if GROUND_TIER >= 1 && !defined(GROUND_FAR)
  // a wheel rut is a trough: the surface leans toward its middle. Which way is "away from the road" comes from the map
  // (the direction in which the distance grows), how much from the rut's cross-section.
  vec2 awayDir = vec2(texture2D(tMap, muv + vec2(uMapXf.w, 0.0)).b, texture2D(tMap, muv + vec2(0.0, uMapXf.w)).b) - vec2(gm.b);
  awayDir /= max(length(awayDir), 1e-3);
  float slope = 2.0 * acrossRut / 0.17 * 0.05 * exp(-acrossRut * acrossRut) * rutGate; // d(height)/d(lane): 5 cm deep
  lean -= awayDir * slope * 0.9;
#endif
  rough = rE * bE + rG * bG + rR * bR + rS * bS + rI * bI;
  rough = mix(rough, 0.55, ruts * 0.5 * bare); // polished by the tyres
  rough = mix(rough, 0.42, stain * 0.55);
  cavity = cvE * bE + cvG * bG + cvR * bR + cvS * bS + cvI * bI;

  // the relief fades out with distance: far away it only shimmers
  float near = 1.0 - smoothstep(30.0, 130.0, viewDist);
  normalW = normalize(N + vec3(lean.x, 0.0, lean.y) * near);
  albedo *= 0.5 + 0.5 * cavity;
}
`;

/** Replaces #include <map_fragment>. */
export const FRAGMENT_SURFACE = /* glsl */ `
vec3 gAlbedo;
float gRough;
vec3 gNormalW;
float gCavity;
groundSurface(gAlbedo, gRough, gNormalW, gCavity);
diffuseColor.rgb = gAlbedo;
`;

/** Replaces #include <roughnessmap_fragment>. */
export const FRAGMENT_ROUGHNESS = /* glsl */ `
float roughnessFactor = gRough;
`;

/** Replaces #include <normal_fragment_maps>: the lighting normal is the ground's, turned into view space. */
export const FRAGMENT_NORMAL = /* glsl */ `
normal = normalize((viewMatrix * vec4(gNormalW, 0.0)).xyz);
`;

/** Replaces #include <aomap_fragment>: crevices take less sky light and a little less sun. */
export const FRAGMENT_OCCLUSION = /* glsl */ `
reflectedLight.indirectDiffuse *= gCavity;
reflectedLight.directDiffuse *= mix(1.0, gCavity, 0.45);
`;

/** Replaces #include <fog_fragment>: the same exponential haze as three.js's, a little thinner higher up (peaks stand out of it). */
export const FRAGMENT_FOG = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float hazeThin = mix(1.0, 0.55, smoothstep(25.0, 250.0, vGPos.y));
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth * hazeThin);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif
`;
