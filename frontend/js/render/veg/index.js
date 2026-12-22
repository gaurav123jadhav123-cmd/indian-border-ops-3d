// Ground cover: tussocks of dry grass, grey-green desert shrubs, pebbles and stones across the playable ground, and boulders on the land
// beyond the border. Looks only: nobody collides with any of it.
//
// layout.js decides where everything grows, geometry.js makes the shapes, shader.js makes it fade out with the distance, hide on snow and ice
// and sway in the wind. This file turns them into meshes: one InstancedMesh per chunk of ground and kind of thing, so a chunk the camera
// cannot see costs nothing, and the thousands of tufts in view cost one draw call per chunk.
import * as THREE from 'three';
import { createPart } from '../part.js';
import { cachedGroundMap } from '../ground/groundmap.js';
import { BANDS } from '../ground/shader.js';
import { STRIDE, planVegetation } from './layout.js';
import { buildGroups, shapeFor } from './build.js';
import { FRAGMENT_GRAIN, FRAGMENT_PARS, MARK, VERTEX_MAIN, VERTEX_PARS, oneSidedNormal } from './shader.js';
import { VEG_TIERS, cellShown, instanceTint } from './tiers.js';

const TIERS = { low: 0, medium: 1, high: 2 };
const PLANTS = new Set(['grass', 'shrub']);

// The plan only depends on the tier and the ground map, never on the match, so each is made once per page.
const groupCache = new Map();
function groupsFor(tier, mapSize) {
  const key = `${tier}/${mapSize}`;
  if (!groupCache.has(key)) groupCache.set(key, buildGroups({ plan: planVegetation({ tier, map: cachedGroundMap(mapSize) }), tier }));
  return groupCache.get(key);
}

function attributesOf(shape) {
  return {
    position: new THREE.BufferAttribute(shape.position, 3),
    normal: new THREE.BufferAttribute(shape.normal, 3),
    color: new THREE.BufferAttribute(shape.color, 3),
    index: new THREE.BufferAttribute(shape.index, 1)
  };
}

/** One material per kind (each has its own fade distances); the two shader programs (plants, rocks) are shared. */
function makeMaterial({ plant, uniforms }) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: plant ? 0.9 : 0.96,
    metalness: 0,
    side: plant ? THREE.DoubleSide : THREE.FrontSide
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `#define ${MARK}\n${plant ? '#define VEG_PLANT\n' : ''}${shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}`)}`;
    let frag = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`);
    // a blade is lit the same from both sides (the plants' normals already point mostly up), so the back of a double-sided surface is not flipped
    if (plant) frag = frag.replace('#include <normal_fragment_begin>', oneSidedNormal(THREE.ShaderChunk.normal_fragment_begin));
    else frag = frag.replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_GRAIN}`); // grain and blotches on the stones
    shader.fragmentShader = `#define ${MARK}\n${plant ? '#define VEG_PLANT\n' : ''}${frag}`;
  };
  material.customProgramCacheKey = () => `veg-${plant ? 'plant' : 'rock'}`;
  return material;
}

/** A stand-in for the ground's noise texture when the ground shader is not in use: every plant keeps its place and nothing is snow. */
function neutralMacro() {
  const texture = new THREE.DataTexture(new Uint8Array([128, 128, 255, 128]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const quaternion = new THREE.Quaternion();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();
const matrix = new THREE.Matrix4();

/**
 * @param ground  the terrain part (terrain.js), for its large-scale noise texture; null if the terrain could not be built
 * @returns { follow(x, y, z), dispose(), stats, meshes, cells }
 */
export function buildVegetation({ scene, quality, renderer, ground = null }) {
  const { track, add, dispose } = createPart(scene);
  const tier = TIERS[quality.name] ?? 1;
  const cfg = VEG_TIERS[tier];
  const groups = groupsFor(tier, quality.groundMapSize ?? 512);

  const macro = ground?.macro ?? track(neutralMacro());
  const shared = { tMacro: { value: macro }, uBands: { value: new THREE.Vector4(...BANDS) } };
  const time = { value: 0 };

  // One material and one set of vertex arrays per model. Every kind has one model, except grass: its full model is drawn near the camera and
  // a simpler one farther out (two meshes over the same plants, each hiding the plants that belong to the other).
  const models = new Map(); // "kind/side" -> { base, material, uniforms }
  const modelOf = (kind, layer) => {
    const key = `${kind}/${layer.side}`;
    if (!models.has(key)) {
      const [fadeStart, fadeEnd] = cfg[kind].fade;
      const lod = kind === 'grass' ? cfg.grass.lod : 0;
      const uniforms = { ...shared, uVeg: { value: new THREE.Vector3(0, fadeStart, fadeEnd) }, uLod: { value: new THREE.Vector2(lod, layer.side) } };
      models.set(key, { base: attributesOf(shapeFor(layer.shape, cfg)), material: track(makeMaterial({ plant: PLANTS.has(kind), uniforms })), uniforms });
    }
    return models.get(key);
  };

  const cells = [];
  const stats = { meshes: 0, instances: 0 };
  for (const group of groups) {
    const { kind, chunk, data, count, randoms } = group;
    const info = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const matrices = new Float32Array(count * 16);
    for (let i = 0; i < count; i++) {
      const o = i * STRIDE;
      position.set(data[o], data[o + 1], data[o + 2]);
      euler.set(data[o + 7], data[o + 3], data[o + 8]);
      quaternion.setFromEuler(euler);
      scale.set(data[o + 4], data[o + 5], data[o + 6]);
      matrix.compose(position, quaternion, scale);
      matrix.toArray(matrices, i * 16);
      const tone = data[o + 11];
      info[i * 4] = data[o + 9];
      info[i * 4 + 1] = randoms[i];
      info[i * 4 + 2] = (randoms[i] * 7.31 + tone * 3.17) % 1;
      const tint = instanceTint(kind, tone, (randoms[i] * 5.17 + tone * 2.3) % 1);
      colors[i * 3] = tint[0];
      colors[i * 3 + 1] = tint[1];
      colors[i * 3 + 2] = tint[2];
    }
    const instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16).setUsage(THREE.StaticDrawUsage);
    const instanceColor = new THREE.InstancedBufferAttribute(colors, 3).setUsage(THREE.StaticDrawUsage);
    const aInfo = new THREE.InstancedBufferAttribute(info, 4);

    for (const layer of group.layers) {
      const model = modelOf(kind, layer);
      const geometry = track(new THREE.BufferGeometry());
      geometry.setAttribute('position', model.base.position);
      geometry.setAttribute('normal', model.base.normal);
      geometry.setAttribute('color', model.base.color);
      geometry.setIndex(model.base.index);
      geometry.setAttribute('aInfo', aInfo);
      const mesh = track(new THREE.InstancedMesh(geometry, model.material, count));
      mesh.instanceMatrix = instanceMatrix; // the meshes of one chunk share the numbers of its plants
      mesh.instanceColor = instanceColor;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.receiveShadow = quality.shadows;
      mesh.castShadow = quality.shadows && cfg.castShadows && !PLANTS.has(kind);
      mesh.name = `veg-${kind}${layer.side === 2 ? 'Far' : ''}-${chunk.grid}${chunk.index}`;
      add(mesh);
      cells.push({ mesh, group, side: layer.side });
      stats.meshes += 1;
    }
    stats.instances += count;
  }

  // If the graphics chip refuses one of the plant shaders, the plants must go quietly, not take the picture with them.
  const debug = renderer?.debug;
  const previousHook = debug?.onShaderError ?? null;
  let failed = false;
  if (debug) {
    debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      let source = '';
      try { source = gl.getShaderSource(fragmentShader) ?? ''; } catch { /* the context is gone */ }
      if (previousHook) previousHook(gl, program, vertexShader, fragmentShader);
      if (source.includes(MARK) && !failed) {
        failed = true;
        for (const cell of cells) cell.mesh.visible = false;
        console.warn('ground cover: a shader failed on this device, the plants are switched off');
      }
    };
  }

  const start = typeof performance !== 'undefined' ? performance.now() : 0;
  return {
    stats,
    cells,
    meshes: cells.map((c) => c.mesh),
    /** Every frame: the wind's clock, and only what the camera can reach is drawn (and of far chunks only the plants still kept). */
    follow(x, y, z) {
      if (failed) return;
      time.value = ((typeof performance !== 'undefined' ? performance.now() : 0) - start) / 1000;
      for (const model of models.values()) model.uniforms.uVeg.value.x = time.value;
      for (const cell of cells) {
        const shown = cellShown(cell.group, cell.side, x, z);
        cell.mesh.visible = shown > 0;
        cell.mesh.count = shown;
      }
    },
    dispose() {
      if (debug) debug.onShaderError = previousHook;
      dispose();
    }
  };
}
