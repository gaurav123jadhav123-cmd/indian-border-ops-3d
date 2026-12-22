// The ground material: three.js's standard material with the surface swapped for the ground shader (shader.js).
import * as THREE from 'three';
import * as S from './shader.js';
import { SUN_DIR } from '../env/sun.js';

/** Where in the standard shader each piece goes. A change in three.js that moves one of them must fail loudly, not silently. */
const FRAGMENT_SPLICES = [
  ['#include <map_fragment>', S.FRAGMENT_SURFACE],
  ['#include <roughnessmap_fragment>', S.FRAGMENT_ROUGHNESS],
  ['#include <normal_fragment_maps>', S.FRAGMENT_NORMAL],
  ['#include <aomap_fragment>', S.FRAGMENT_OCCLUSION],
  ['#include <fog_fragment>', S.FRAGMENT_FOG]
];

/** Throws if the standard shader no longer has the places we splice into (checked once, when the material is made). */
export function checkSplicePoints() {
  const frag = THREE.ShaderLib.standard.fragmentShader;
  const vert = THREE.ShaderLib.standard.vertexShader;
  for (const [marker] of FRAGMENT_SPLICES) {
    if (!frag.includes(marker)) throw new Error(`ground shader: ${marker} not found in the standard fragment shader`);
  }
  for (const marker of ['#include <common>', '#include <begin_vertex>', '#include <beginnormal_vertex>']) {
    if (!vert.includes(marker)) throw new Error(`ground shader: ${marker} not found in the standard vertex shader`);
  }
  if (!frag.includes('#include <common>')) throw new Error('ground shader: #include <common> not found in the standard fragment shader');
}

/**
 * @param tier     0 low, 1 medium, 2 high
 * @param baked    from bake.js
 * @param map      { texture, size, half }: the worn-ground map (not used by the far land)
 * @param far      true for the land beyond the border: no worn-ground map, no relief (it is too far away to see)
 */
export function createGroundMaterial({ tier, baked, map = null, far = false }) {
  checkSplicePoints();
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });

  const t = baked.tile;
  const u = {
    tEarth: { value: baked.color.earth },
    tRock: { value: baked.color.rock },
    tSnow: { value: baked.color.snow },
    tIce: { value: baked.color.ice },
    tMacro: { value: baked.macro },
    uTile: { value: new THREE.Vector4(1 / t.earth, 1 / t.rock, 1 / t.snow, 1 / t.ice) },
    uTileGravel: { value: t.gravel ? 1 / t.gravel : 1 },
    uBands: { value: new THREE.Vector4(...S.BANDS) }
  };
  const useRelief = !far;
  if (tier >= 1 && useRelief) {
    u.nEarth = { value: baked.relief.earth };
    u.nRock = { value: baked.relief.rock };
  }
  if (tier >= 2 && useRelief) {
    u.tGravel = { value: baked.color.gravel };
    u.nGravel = { value: baked.relief.gravel };
    u.nSnow = { value: baked.relief.snow };
    u.nIce = { value: baked.relief.ice };
  }
  if (far) {
    const along = Math.hypot(SUN_DIR[0], SUN_DIR[2]) || 1;
    u.uSunXZ = { value: new THREE.Vector2(SUN_DIR[0] / along, SUN_DIR[2] / along) };
  }
  if (!far && map) {
    u.tMap = { value: map.texture };
    u.uMapXf = { value: new THREE.Vector4(-map.half, -map.half, 1 / (map.half * 2), 1 / map.size) };
  }
  // the far land is only ever seen from far away: it reads the cheap tier whatever the quality
  const effectiveTier = far ? 0 : tier;
  const defines = `#define GROUND_TIER ${effectiveTier}\n${far ? '#define GROUND_FAR\n' : ''}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${S.VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${S.VERTEX_MAIN}`);
    let frag = shader.fragmentShader.replace('#include <common>', `#include <common>\n${S.FRAGMENT_PARS}`);
    for (const [marker, code] of FRAGMENT_SPLICES) frag = frag.replace(marker, code);
    shader.fragmentShader = defines + frag;
  };
  material.customProgramCacheKey = () => `ground-${effectiveTier}-${far ? 'far' : 'near'}`;
  material.userData.ground = true;
  return material;
}
