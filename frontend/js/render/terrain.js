// The ground: the playable sector and the land beyond the border, out to the mountains on the horizon.
// Heights come from shared/world.js - the same code the server uses for collisions - so what you see is exactly
// what you stand on. The mesh lines pass through the edges of every flat cover-site pad (ground/lattice.js), so a
// container or a sandbag wall on a pad stands on truly flat ground.
//
// The surface is painted by the ground shader (ground/shader.js): earth, gravel, rock, snow and ice textures made on
// the graphics chip when the match loads, blended by height, steepness and the "worn ground" map (roads, tracks, bare
// patches). If that shader cannot run on this phone, the ground falls back to plain colours by height.
import * as THREE from 'three';
import { MAP_HALF_SIZE, PADS, getTerrainHeight } from '../shared/world.js';
import { createPart } from './part.js';
import { sectorLines } from './ground/lattice.js';
import { RING_OVERLAP, farLines, farTerrainHeight } from './ground/far.js';
import { buildGrid } from './ground/mesh.js';
import { cachedGroundMap } from './ground/groundmap.js';
import { bakeGroundTextures } from './ground/bake.js';
import { createGroundMaterial } from './ground/material.js';
import { MARK } from './ground/shader.js';
import { dataTexture } from './proctex.js';

const TIERS = { low: 0, medium: 1, high: 2 };
const hash = (x, z) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** The plain fallback: colour by height, glacial ice -> slate -> granite -> snow, with a little grain. */
export function terrainColor(y, x = 0, z = 0) {
  let r;
  let g;
  let b;
  if (y < -1.4) [r, g, b] = [0.40, 0.55, 0.66];       // frozen river ice
  else if (y < 4.5) [r, g, b] = [0.26, 0.225, 0.18];  // dry earth and slate
  else if (y < 10.5) [r, g, b] = [0.33, 0.30, 0.26];  // high-altitude granite
  else [r, g, b] = [0.78, 0.82, 0.88];                 // snow-capped peaks
  const grain = (hash(x, z) - 0.5) * 0.07;
  return [Math.min(1, Math.max(0, r + grain)), Math.min(1, Math.max(0, g + grain)), Math.min(1, Math.max(0, b + grain))];
}

// The meshes never change, so their arrays are made once per page and shared by every match.
const sectorCache = new Map();
const ringCache = new Map();

function sectorGrid(step) {
  if (!sectorCache.has(step)) {
    const { xs, zs } = sectorLines({ half: MAP_HALF_SIZE, maxStep: step, pads: PADS });
    sectorCache.set(step, buildGrid({ xs, zs, heightAt: getTerrainHeight }));
  }
  return sectorCache.get(step);
}

/** The land beyond the border: fine cells next to the map, growing with the distance so the mountains keep a smooth outline. */
function ringGrid(firstStep, growth = 1.06) {
  const key = `${firstStep}/${growth}`;
  if (!ringCache.has(key)) {
    const lines = farLines({ firstStep, growth });
    const edge = MAP_HALF_SIZE - RING_OVERLAP;
    ringCache.set(key, buildGrid({
      xs: lines,
      zs: lines,
      heightAt: farTerrainHeight,
      // the cells that lie entirely under the playable sector are not drawn
      skipCell: (x0, x1, z0, z1) => x0 >= -edge - 1e-6 && x1 <= edge + 1e-6 && z0 >= -edge - 1e-6 && z1 <= edge + 1e-6,
      // under the sector's edge the land sits a metre lower, so it can never poke through
      dropY: (x, z) => (Math.max(Math.abs(x), Math.abs(z)) < MAP_HALF_SIZE - 1e-6 ? 1 : 0)
    }));
  }
  return ringCache.get(key);
}

function geometryOf(grid) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(grid.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(grid.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(grid.indices, 1));
  return geo;
}

function addColors(geo) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = terrainColor(pos.getY(i), pos.getX(i), pos.getZ(i));
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Returns { painted, macro, dispose() }. `macro` is the ground's large-scale noise texture (null when the ground shader is not in use): the plants read it too. */
export function buildTerrain({ scene, quality, renderer }) {
  const { track, add, dispose } = createPart(scene);
  const tier = TIERS[quality.name] ?? 1;

  const sectorGeo = track(geometryOf(sectorGrid(quality.terrainStep)));
  const ringGeo = track(geometryOf(ringGrid(quality.ringStep, quality.farGrowth)));
  const plain = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.05 }));

  let nearMat = plain;
  let farMat = plain;
  let painted = false;
  let macro = null;
  try {
    const baked = track(bakeGroundTextures(renderer, { tier, maxAnisotropy: quality.anisotropy ?? 4 }));
    const map = cachedGroundMap(quality.groundMapSize ?? 512);
    const mapTexture = track(dataTexture(THREE, map.data, map.size, map.size, { srgb: false, wrap: false, anisotropy: 2 }));
    nearMat = track(createGroundMaterial({ tier, baked, map: { texture: mapTexture, size: map.size, half: map.half } }));
    farMat = track(createGroundMaterial({ tier, baked, far: true }));
    macro = baked.macro;
    painted = true;
  } catch (err) {
    console.warn('terrain: the ground shader could not be set up, using plain colours', err);
  }
  if (!painted) {
    addColors(sectorGeo);
    addColors(ringGeo);
  }

  const sector = add(new THREE.Mesh(sectorGeo, nearMat));
  sector.receiveShadow = true;
  const ring = add(new THREE.Mesh(ringGeo, farMat));

  // If the graphics chip refuses the ground shader, the ground must not vanish: switch to plain colours.
  const debug = renderer?.debug;
  const previousHook = debug?.onShaderError ?? null;
  let fellBack = false;
  if (debug && painted) {
    debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      let source = '';
      try { source = gl.getShaderSource(fragmentShader) ?? ''; } catch { /* the context is gone */ }
      console.error('shader error:', gl.getProgramInfoLog(program), gl.getShaderInfoLog?.(vertexShader), gl.getShaderInfoLog?.(fragmentShader));
      if (previousHook) previousHook(gl, program, vertexShader, fragmentShader);
      if (source.includes(MARK) && !fellBack) {
        fellBack = true;
        addColors(sectorGeo);
        addColors(ringGeo);
        sector.material = plain;
        ring.material = plain;
        console.warn('terrain: the ground shader failed on this device, using plain colours');
      }
    };
  }

  return {
    painted,
    get macro() { return fellBack ? null : macro; },
    dispose() {
      if (debug && painted) debug.onShaderError = previousHook;
      dispose();
    }
  };
}
