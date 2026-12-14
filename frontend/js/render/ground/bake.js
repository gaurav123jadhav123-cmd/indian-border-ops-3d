// Paints the ground textures on the graphics chip when the match loads: five surfaces (dry earth, gravel, rock, snow,
// ice), the large-scale variation texture, and for every surface a second texture holding how it leans, how rough it
// is and where its crevices are. A few milliseconds of work for the chip, no files to download, nothing for the phone's
// processor to calculate.
//
// Which surfaces and how big depends on the quality tier: low paints four small ones (colour only); medium adds the
// relief of earth and rock; high paints the lot at full size.
import * as THREE from 'three';
import { NOISE, EARTH, GRAVEL, ROCK, SNOW, ICE, MACRO, DERIVE } from './glsl.js';

/** Per surface: the shader, the size of one tile in metres, and how the relief pass should read its height. */
export const SURFACES = Object.freeze({
  earth: { glsl: EARTH, tile: 4.5, strength: 2.6, rough: 0.95, roughVar: -0.12, cavity: 3.2 },
  gravel: { glsl: GRAVEL, tile: 3.0, strength: 3.4, rough: 0.9, roughVar: -0.1, cavity: 3.8 },
  rock: { glsl: ROCK, tile: 8.0, strength: 3.0, rough: 0.86, roughVar: 0.1, cavity: 3.6 },
  snow: { glsl: SNOW, tile: 7.0, strength: 1.6, rough: 0.72, roughVar: -0.1, cavity: 2.4 },
  ice: { glsl: ICE, tile: 7.0, strength: 1.0, rough: 0.2, roughVar: 0.7, cavity: 1.6 }
});

/** What each tier paints: [surface, size in pixels, with relief]. */
export const TIER_PLAN = Object.freeze([
  Object.freeze({ macro: 128, surfaces: Object.freeze([['earth', 256, false], ['rock', 256, false], ['snow', 128, false], ['ice', 256, false]]) }),
  Object.freeze({ macro: 256, surfaces: Object.freeze([['earth', 256, true], ['rock', 256, true], ['snow', 256, false], ['ice', 256, false]]) }),
  Object.freeze({ macro: 256, surfaces: Object.freeze([['earth', 512, true], ['gravel', 512, true], ['rock', 512, true], ['snow', 256, true], ['ice', 512, true]]) })
]);

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const paintFrag = (layerGlsl) => `// BOP_GROUND
varying vec2 vUv;
${NOISE}
${layerGlsl}
void main() { gl_FragColor = layer(vUv); }
`;

function makeTarget(size, { srgb, anisotropy }) {
  return new THREE.WebGLRenderTarget(size, size, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy
  });
}

/**
 * Paints everything the tier needs. Returns
 *   { tier, color: {earth, rock, ...}, relief: {earth, ...}, macro, tile: {earth: metres, ...}, regenerate(), dispose() }
 * where color[name] and relief[name] are textures (colour + height in alpha; lean + roughness + cavity).
 */
export function bakeGroundTextures(renderer, { tier = 1, maxAnisotropy = 4 } = {}) {
  const plan = TIER_PLAN[Math.max(0, Math.min(2, tier))];
  const anisotropy = Math.max(1, Math.min(maxAnisotropy, renderer.capabilities?.getMaxAnisotropy?.() ?? 1));

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh(geo, null);
  quad.frustumCulled = false;
  scene.add(quad);

  const materials = [];
  const targets = [];
  const jobs = []; // what to draw again after a lost graphics context

  const passMaterial = (fragmentShader, uniforms = {}) => {
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    });
    materials.push(m);
    return m;
  };

  const color = {};
  const relief = {};
  const tile = {};

  for (const [name, size, withRelief] of plan.surfaces) {
    const spec = SURFACES[name];
    tile[name] = spec.tile;
    const colorTarget = makeTarget(size, { srgb: true, anisotropy });
    targets.push(colorTarget);
    color[name] = colorTarget.texture;
    jobs.push({ material: passMaterial(paintFrag(spec.glsl)), target: colorTarget });
    if (withRelief) {
      const reliefTarget = makeTarget(size, { srgb: false, anisotropy });
      targets.push(reliefTarget);
      relief[name] = reliefTarget.texture;
      jobs.push({
        material: passMaterial(DERIVE, {
          tSource: { value: colorTarget.texture },
          uTexel: { value: 1 / size },
          uStrength: { value: spec.strength },
          uRough: { value: spec.rough },
          uRoughVar: { value: spec.roughVar },
          uCavity: { value: spec.cavity }
        }),
        target: reliefTarget
      });
    }
  }
  const macroTarget = makeTarget(plan.macro, { srgb: false, anisotropy });
  targets.push(macroTarget);
  jobs.push({ material: passMaterial(paintFrag(MACRO)), target: macroTarget });

  function regenerate() {
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    for (const job of jobs) {
      quad.material = job.material;
      renderer.setRenderTarget(job.target);
      renderer.render(scene, camera); // mipmaps are built when the render ends
    }
    renderer.setRenderTarget(previous);
    renderer.autoClear = autoClear;
  }
  regenerate();

  return {
    tier,
    color,
    relief,
    macro: macroTarget.texture,
    tile,
    regenerate,
    dispose() {
      for (const t of targets) t.dispose();
      for (const m of materials) m.dispose();
      geo.dispose();
      targets.length = 0;
      materials.length = 0;
    }
  };
}
