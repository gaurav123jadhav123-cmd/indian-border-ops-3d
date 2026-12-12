// The sky: a dome that follows the camera (so it never gets closer or further away).
import * as THREE from 'three';
import { createPart } from './part.js';

export const SKY_HORIZON = 0x9dc0d8;
const SKY_ZENITH = 0x4d82b8;

/** Returns { mesh, follow(x, y, z), dispose() }. */
export function buildSky({ scene, quality }) {
  const { track, add, dispose } = createPart(scene);
  const skyGeo = track(new THREE.SphereGeometry(quality.skyRadius, 24, 12));
  const sp = skyGeo.attributes.position;
  const skyColors = new Float32Array(sp.count * 3);
  const horizon = new THREE.Color(SKY_HORIZON);
  const zenith = new THREE.Color(SKY_ZENITH);
  for (let i = 0; i < sp.count; i++) {
    const t = Math.pow(Math.min(1, Math.max(0, sp.getY(i) / quality.skyRadius)), 0.55);
    skyColors[i * 3] = horizon.r + (zenith.r - horizon.r) * t;
    skyColors[i * 3 + 1] = horizon.g + (zenith.g - horizon.g) * t;
    skyColors[i * 3 + 2] = horizon.b + (zenith.b - horizon.b) * t;
  }
  skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
  const skyMat = track(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  const mesh = add(new THREE.Mesh(skyGeo, skyMat));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  return {
    mesh,
    /** Keep the sky centred on the camera. */
    follow(x, y, z) {
      mesh.position.set(x, y, z);
    },
    dispose
  };
}
