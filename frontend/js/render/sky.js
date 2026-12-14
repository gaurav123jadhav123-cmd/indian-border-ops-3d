// The sky: a dome that follows the camera (so it never gets closer or further away). One shader draws all of it: the gradient,
// the sun, thin cloud and a few cumulus drifting with the wind (env/skymat.js). The horizon ends in exactly the fog colour, so
// the far land fades into the sky without a seam.
import * as THREE from 'three';
import { createPart } from './part.js';
import { createSkyMaterial } from './env/skymat.js';
import { FOG_COLOR } from './env/sun.js';

/** The colour of the haze at the horizon (also the fog colour and the clear colour). */
export const SKY_HORIZON = FOG_COLOR;

const TIERS = { low: 0, medium: 1, high: 2 };

/** Returns { mesh, follow(x, y, z), dispose() }. */
export function buildSky({ scene, quality }) {
  const { track, add, dispose } = createPart(scene);
  const tier = TIERS[quality.name] ?? 1;
  const geo = track(new THREE.SphereGeometry(quality.skyRadius, 32, 16));
  const mat = track(createSkyMaterial({ mode: 'screen', clouds: quality.clouds ?? 2, tier }));
  const mesh = add(new THREE.Mesh(geo, mat));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  return {
    mesh,
    /** Keep the sky centred on the camera, and let the clouds drift. */
    follow(x, y, z) {
      mesh.position.set(x, y, z);
      mat.uniforms.uTime.value = performance.now() / 1000;
    },
    dispose
  };
}
