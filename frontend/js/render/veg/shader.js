// What the plants do on the graphics chip. No 3D engine in here (just text), so the coupling to the ground shader is tested.
//
// Every plant is an instance of one small model. In the vertex shader each one:
//   - fades out with the distance from the camera: first a growing share of the plants disappears (the far ones are thinner), then the
//     last ones shrink to nothing, so nothing pops;
//   - plants (not stones) read the same large-scale noise as the ground and hide on snow and on ice, and thin out where the ground
//     shader paints no dry scrub (the ground decides where snow and ice are, from noise it bakes on the graphics chip, so only the
//     graphics chip can say where bare ground is);
//   - sway in the wind (plants only).
// The thresholds of the snow and ice tests below are the ground shader's (ground/shader.js groundSurface): keep the two together.

/** Written into both shaders of every plant and stone, so a compile error can be traced back to this file (terrain.js does the same). */
export const MARK = 'BOP_VEG';

export const VERTEX_PARS = /* glsl */ `
attribute vec4 aInfo;       // x: steepness of the ground (rise over run), y: random 0..1, z: wind phase 0..1
uniform sampler2D tMacro;   // the ground's large-scale noise: r broad blotches, g medium blotches, b patch mask (dry scrub)
uniform vec4 uBands;        // snow line (from, to) and ice line (from, to)
uniform vec3 uVeg;          // x: time (s), y: where the fading starts, z: where it ends (metres from the camera)
uniform vec2 uLod;          // x: the distance where the full model gives way to the simple one, y: 0 = one model only, 1 = the full model, 2 = the simple one
#ifndef VEG_PLANT
varying vec3 vVegPos;       // where the stone is touched (world), for the grain
#endif
`;

export const FRAGMENT_PARS = /* glsl */ `
#ifndef VEG_PLANT
uniform sampler2D tMacro;
varying vec3 vVegPos;
#endif
`;

/** Grain and blotches on the stones: the ground's noise texture sampled in 3D (by the position on the stone), so no two stones are alike. */
export const FRAGMENT_GRAIN = /* glsl */ `
#ifndef VEG_PLANT
  float vegGrain = texture2D(tMacro, vVegPos.xz * 2.3 + vVegPos.y * vec2(0.9, 1.4)).a;
  float vegBlot = texture2D(tMacro, vVegPos.xz * 0.43 + vVegPos.y * vec2(0.21, 0.33) + vec2(0.17, 0.61)).g;
  diffuseColor.rgb *= (0.78 + 0.44 * vegGrain) * (0.84 + 0.32 * vegBlot);
#endif
`;

export const VERTEX_MAIN = /* glsl */ `
vec3 vegBase = instanceMatrix[3].xyz;
float vegDist = distance(vegBase.xz, cameraPosition.xz);
float vegFar = smoothstep(uVeg.y, uVeg.z, vegDist);
float vegKeep = (1.0 - smoothstep(0.88, 1.0, vegFar)) * step(aInfo.y, 1.0 - vegFar * 0.85);
// a tuft is drawn twice (the full model and a simpler one, each with every plant of the chunk); each hides the plants that belong to the other
vegKeep *= uLod.y < 0.5 ? 1.0 : (uLod.y < 1.5 ? 1.0 - step(uLod.x, vegDist) : step(uLod.x, vegDist));
#ifdef VEG_PLANT
  vec4 vegA = texture2D(tMacro, vegBase.xz * 0.0109);
  vec4 vegB = texture2D(tMacro, vegBase.xz * 0.0437 + vec2(0.37, 0.59));
  float vegHf = vegBase.y + (vegA.r - 0.5) * 3.4 + (vegB.g - 0.5) * 1.2;
  float vegIce = (1.0 - smoothstep(uBands.z, uBands.w, vegHf)) * (1.0 - smoothstep(0.16, 0.34, aInfo.x));
  float vegSnow = smoothstep(uBands.x, uBands.y, vegHf) * (1.0 - smoothstep(0.30, 0.55, aInfo.x + (vegB.g - 0.5) * 0.14));
  vegKeep *= 1.0 - smoothstep(0.05, 0.3, max(vegIce, vegSnow));
  vegKeep *= step(aInfo.y, mix(0.5, 1.0, vegA.b));
  float vegSway = sin(uVeg.x * 1.8 + aInfo.z * 6.2832 + vegBase.x * 0.23 + vegBase.z * 0.17) + 0.4 * sin(uVeg.x * 3.7 + aInfo.z * 19.0);
  transformed.xz += vec2(0.9, 0.5) * vegSway * 0.07 * position.y * position.y;
#endif
transformed *= vegKeep;
#ifndef VEG_PLANT
  vVegPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
#endif
`;

/** The standard shader's start of the lighting normal, minus the flip that makes the back of a double-sided surface dark. */
export function oneSidedNormal(chunk) {
  if (!chunk.includes('normal *= faceDirection;')) throw new Error('veg shader: normal_fragment_begin no longer flips the normal the way it used to');
  return chunk.replace('normal *= faceDirection;', '');
}
