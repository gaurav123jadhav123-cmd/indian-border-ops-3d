// The environment map: the sky, baked once into a small prefiltered cube (PMREM), so metal, paint and glass reflect the sky and
// everything is lit from all around by blue sky light and warm ground light (that is what makes shadows cool and blue rather
// than grey). Made once per renderer (a WebGL texture cannot move to another renderer) and disposed with it.
import * as THREE from 'three';
import { createSkyMaterial } from './skymat.js';

/** Returns { texture, dispose() }. Assign `texture` to `scene.environment`. */
export function createEnvironment(renderer, { tier = 1 } = {}) {
  const generator = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const geometry = new THREE.SphereGeometry(10, 32, 16);
  const material = createSkyMaterial({ mode: 'env', tier });
  const dome = new THREE.Mesh(geometry, material);
  dome.frustumCulled = false;
  scene.add(dome);
  const target = generator.fromScene(scene, 0, 0.1, 100);
  generator.dispose();
  geometry.dispose();
  material.dispose();
  return {
    texture: target.texture,
    dispose() {
      target.dispose();
    }
  };
}
