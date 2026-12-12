// Everything people built on the battlefield: border fence, bunkers, checkpoint, watchtowers,
// sandbag walls, containers, barriers, flags. Boxes come from shared/world.js (the same data the
// server uses for collisions), so what you see is exactly what you bump into.
import * as THREE from 'three';
import { OBSTACLES, getTerrainHeight } from '../shared/world.js';
import { createPart } from './part.js';
import { buildCoverProps } from './props/index.js';

/** Returns { follow?(x, y, z), dispose() }. */
export function buildManMade({ scene, quality }) {
  const { track, add, dispose } = createPart(scene);

  // --- border fence along the LAC (leaving a gap at the bridge) --------------------
  const postMat = track(new THREE.MeshStandardMaterial({ color: 0x3f4752, roughness: 0.7 }));
  const postGeo = track(new THREE.CylinderGeometry(0.12, 0.14, 3.2, 6));
  const postXs = [];
  for (let x = -120; x <= 120; x += 12) if (Math.abs(x) >= 10) postXs.push(x);
  const posts = add(new THREE.InstancedMesh(postGeo, postMat, postXs.length));
  const dummy = new THREE.Object3D();
  postXs.forEach((x, i) => {
    const z = Math.sin(x * 0.03) * 14 + 6;
    dummy.position.set(x, getTerrainHeight(x, z) + 1.6, z);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);
  });
  posts.instanceMatrix.needsUpdate = true;
  posts.castShadow = quality.shadows;
  posts.frustumCulled = false;

  const wirePts = [];
  for (let x = -130; x <= 130; x += 5) {
    const z = Math.sin(x * 0.03) * 14 + 6;
    wirePts.push(new THREE.Vector3(x, getTerrainHeight(x, z) + 2.5, z));
  }
  const wireGeo = track(new THREE.BufferGeometry().setFromPoints(wirePts));
  add(new THREE.Line(wireGeo, track(new THREE.LineBasicMaterial({ color: 0x8b9bb0 }))));

  // --- bunkers, checkpoint, watchtowers, sandbags (from the collision boxes) -----------
  const concreteMat = track(new THREE.MeshStandardMaterial({ color: 0x62676b, roughness: 0.9 }));
  const roofMat = track(new THREE.MeshStandardMaterial({ color: 0x3d4247, roughness: 0.85 }));
  for (const b of OBSTACLES) {
    if (b.kind === 'wall' || b.kind === 'sandbags' || b.kind === 'container' || b.kind === 'roof' || b.kind === 'barrier') continue; // drawn by props/index.js
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const d = b.maxZ - b.minZ;
    const geo = track(new THREE.BoxGeometry(w, h, d));
    const mesh = add(new THREE.Mesh(geo, concreteMat));
    mesh.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
    mesh.castShadow = quality.shadows;
    mesh.receiveShadow = quality.shadows;
    if (b.kind === 'structure') {
      const roofGeo = track(new THREE.BoxGeometry(w + 0.6, 0.3, d + 0.6));
      const roof = add(new THREE.Mesh(roofGeo, roofMat));
      roof.position.set(mesh.position.x, b.maxY + 0.15, mesh.position.z);
      roof.castShadow = quality.shadows;
    }
  }

  // --- flags: Indian tricolour at the Bharat base, red banner at the OPFOR base ----------
  function flag(baseX, baseZ, bands) {
    const gy = getTerrainHeight(baseX, baseZ);
    const side = baseX < 0 ? 1 : -1; // flag hangs toward the middle of the base
    const pole = add(new THREE.Mesh(track(new THREE.CylinderGeometry(0.1, 0.1, 9, 8)), postMat));
    pole.position.set(baseX, gy + 4.5, baseZ);
    bands.forEach((color, i) => {
      const band = add(new THREE.Mesh(
        track(new THREE.BoxGeometry(3.2, 0.7, 0.08)),
        track(new THREE.MeshStandardMaterial({ color }))
      ));
      band.position.set(baseX + side * 1.6, gy + 8.6 - i * 0.7, baseZ);
    });
  }
  flag(-8, -95, [0xff9933, 0xffffff, 0x138808]);
  flag(8, 95, [0xb91c1c, 0x7f1d1d, 0xb91c1c]);

  // --- cover: sandbag walls, containers, barriers (grouped by cover site) ------------------
  let cover = null;
  try {
    cover = buildCoverProps({ scene, quality });
  } catch (err) {
    console.warn('manmade: cover props could not be built', err);
  }

  return {
    dispose() {
      cover?.dispose();
      dispose();
    }
  };
}
