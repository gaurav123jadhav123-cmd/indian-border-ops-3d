// The ground: the playable sector and the mountains beyond the border.
// Heights come from shared/world.js - the same code the server uses for collisions - so what you see
// is exactly what you stand on.
import * as THREE from 'three';
import { MAP_HALF_SIZE, getTerrainHeight } from '../shared/world.js';
import { createPart } from './part.js';

const hash = (x, z) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** Himalayan colouring by height: glacial ice -> slate -> granite -> snow, with a little grain. */
export function terrainColor(y, x = 0, z = 0) {
  let r;
  let g;
  let b;
  if (y < -1.4) [r, g, b] = [0.45, 0.68, 0.82];       // frozen river ice
  else if (y < 4.5) [r, g, b] = [0.42, 0.39, 0.34];   // rocky slate
  else if (y < 10.5) [r, g, b] = [0.55, 0.54, 0.52];  // high-altitude granite
  else [r, g, b] = [0.90, 0.94, 0.98];                 // snow-capped peaks
  const grain = (hash(x, z) - 0.5) * 0.07;
  return [Math.min(1, Math.max(0, r + grain)), Math.min(1, Math.max(0, g + grain)), Math.min(1, Math.max(0, b + grain))];
}

function fillHeights(geo, heightOf) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const { y, drawnY } = heightOf(x, z);
    pos.setY(i, y);
    const c = terrainColor(drawnY, x, z);
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/** Returns { follow?(x, y, z), dispose() }. */
export function buildTerrain({ scene, quality }) {
  const { track, add, dispose } = createPart(scene);
  const terrainMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.05 }));

  // --- the playable sector -------------------------------------------------
  const size = MAP_HALF_SIZE * 2;
  const terrainGeo = track(new THREE.PlaneGeometry(size, size, quality.terrainSegments, quality.terrainSegments));
  terrainGeo.rotateX(-Math.PI / 2);
  fillHeights(terrainGeo, (x, z) => { const y = getTerrainHeight(x, z); return { y, drawnY: y }; });
  const terrain = add(new THREE.Mesh(terrainGeo, terrainMat));
  terrain.receiveShadow = true;

  // --- mountains beyond the border, so there is no void at the edge -------------
  // Same height function, coarser grid. Under the playable sector it sits 1m lower (hidden),
  // at the edge it meets the terrain exactly.
  const ringHalf = 300;
  const ringGeo = track(new THREE.PlaneGeometry(ringHalf * 2, ringHalf * 2, quality.ringSegments, quality.ringSegments));
  ringGeo.rotateX(-Math.PI / 2);
  fillHeights(ringGeo, (x, z) => {
    const inside = Math.max(Math.abs(x), Math.abs(z)) < MAP_HALF_SIZE - 1e-6;
    const y = getTerrainHeight(x, z);
    return { y: y - (inside ? 1 : 0), drawnY: y };
  });
  add(new THREE.Mesh(ringGeo, terrainMat));

  return { dispose };
}
