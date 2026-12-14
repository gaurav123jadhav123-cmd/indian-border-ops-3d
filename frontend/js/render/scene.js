// The WebGL renderer, scene, camera and lights.
// One sun (env/sun.js) lights the world, casts the shadows and is drawn in the sky. Colours go through filmic tone mapping, so
// bright sunlit surfaces roll off to white instead of clipping. Where the phone can afford it (medium, high) the sky itself is
// baked into an environment map: it lights everything from all sides with cool sky light, and metal reflects it.
import * as THREE from 'three';
import { FOG_COLOR, SUN_COLOR, SUN_DIR, SUN_DISTANCE } from './env/sun.js';
import { createEnvironment } from './env/envmap.js';

const TIERS = { low: 0, medium: 1, high: 2 };

export function createStage({ canvas, quality, width, height, devicePixelRatio = globalThis.devicePixelRatio || 1 }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: quality.antialias,
    powerPreference: 'high-performance',
    stencil: false
  });
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = quality.exposure ?? 1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(FOG_COLOR);
  scene.fog = new THREE.FogExp2(FOG_COLOR, quality.fogDensity);

  // the sky as light (a failure here must never stop the game: the lights below still work without it)
  let env = null;
  if (quality.envMap) {
    try {
      env = createEnvironment(renderer, { tier: TIERS[quality.name] ?? 1 });
      scene.environment = env.texture;
    } catch (err) {
      console.warn('stage: no environment map', err);
    }
  }

  const camera = new THREE.PerspectiveCamera(74, width / height, 0.1, quality.far);
  camera.rotation.order = 'YXZ';
  scene.add(camera); // the weapon model is a child of the camera, so the camera must be in the scene

  // sky light from above, warm ground light from below; with an environment map this is only a gentle top-up
  scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x6a6258, env ? 0.1 : 0.85));
  const sun = new THREE.DirectionalLight(SUN_COLOR, 3.3);
  sun.position.set(SUN_DIR[0] * SUN_DISTANCE, SUN_DIR[1] * SUN_DISTANCE, SUN_DIR[2] * SUN_DISTANCE); // low quality never calls followSun
  sun.castShadow = quality.shadows;
  if (quality.shadows) {
    sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    const cam = sun.shadow.camera;
    cam.left = -50;
    cam.right = 50;
    cam.top = 50;
    cam.bottom = -50;
    cam.near = 10;
    cam.far = 320;
    cam.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.05;
  }
  scene.add(sun);
  scene.add(sun.target);

  let scale = 1;
  let w = width;
  let h = height;
  const apply = () => {
    renderer.setPixelRatio(Math.max(0.5, Math.min(devicePixelRatio, quality.pixelRatio) * scale));
    renderer.setSize(w, h, false); // the canvas is sized by CSS
  };
  apply();

  return {
    renderer,
    scene,
    camera,
    sun,
    resize(width2, height2) {
      w = Math.max(1, width2);
      h = Math.max(1, height2);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      apply();
    },
    /** Lower (or restore) the render resolution: 1 = full. */
    setScale(s) {
      scale = s;
      apply();
    },
    /** Keep the shadow-casting sun centred on the player (snapped, so shadows do not shimmer). */
    followSun(x, y, z) {
      const sx = Math.round(x / 4) * 4;
      const sz = Math.round(z / 4) * 4;
      sun.target.position.set(sx, y, sz);
      sun.position.set(sx + SUN_DIR[0] * SUN_DISTANCE, y + SUN_DIR[1] * SUN_DISTANCE, sz + SUN_DIR[2] * SUN_DISTANCE);
    },
    render() {
      renderer.render(scene, camera);
    },
    dispose() {
      env?.dispose();
      renderer.dispose();
      try {
        renderer.forceContextLoss?.();
      } catch { /* already lost */ }
    }
  };
}
