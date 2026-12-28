// The graphics side of the effects: one picture sheet, one shader, and "layers": a layer draws ALL its particles in ONE draw call
// (instanced quads). The shader turns each particle into a sprite that faces the camera, a streak along its velocity, or a flat
// patch lying on a surface, applies the haze of the scene, and mixes normal and additive blending per particle (fire that cools
// into smoke is one particle that goes from additive to normal).
import * as THREE from 'three';
import { ATLAS_SIZE, CELL, GRID, paintAtlas } from './atlas.js';
import { writeInstances } from './sim.js';

const VERTEX = /* glsl */ `
uniform float uPx;        // metres per pixel at one metre of depth
uniform float uFogDensity;
attribute vec4 aA;       // x y z, rotation (streaks: thinnest look in pixels)
attribute vec4 aB;       // direction (velocity or surface normal), mode
attribute vec4 aC;       // r g b, opacity
attribute vec4 aD;       // width, height (or length), picture, additive
varying vec2 vUv;
varying vec4 vCol;
varying float vAdd;
varying float vFog;

void main() {
  float mode = aB.w;
  float size = aD.x;
  float other = aD.y;
  vec2 corner = position.xy; // -0.5 .. 0.5
  vec4 mv = viewMatrix * vec4(aA.xyz, 1.0);
  vec3 vpos = mv.xyz;
  float depth = max(0.0001, -mv.z);
  float pixel = depth * uPx;

  if (mode < 0.5) {
    // a sprite facing the camera; things that glow never get smaller than two pixels, so far flashes can still be seen
    float s = size;
    float h = other;
    if (aD.w > 0.5 && s < pixel * 2.0) {
      float k = pixel * 2.0 / max(s, 1e-5);
      s *= k;
      h *= k;
    }
    vec2 c = vec2(corner.x * s, corner.y * h);
    float cs = cos(aA.w);
    float sn = sin(aA.w);
    vpos.xy += vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  } else if (mode < 1.5) {
    // a streak: its head at the particle, its tail "length" behind it along the velocity, seen from the side
    vec3 dw = aB.xyz;
    float dl = length(dw);
    dw = dl > 1e-5 ? dw / dl : vec3(0.0, 1.0, 0.0);
    vec3 av = (viewMatrix * vec4(dw, 0.0)).xyz;
    float l2 = length(av.xy);
    vec2 d2 = l2 > 1e-4 ? av.xy / l2 : vec2(1.0, 0.0);
    float width = max(size, pixel * max(aA.w, 2.0)); // aA.w (the turn of a sprite) is, for a streak, the thinnest it may look in pixels
    float len = max(other * l2, width * 1.2); // foreshortened: coming straight at you it is a dot
    float along = corner.y + 0.5;
    vec2 perp = vec2(-d2.y, d2.x);
    vpos.xy += d2 * ((along - 1.0) * len) + perp * (corner.x * width);
  } else {
    // flat on a surface: the normal is in aB.xyz
    vec3 n = normalize(aB.xyz);
    vec3 up = abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t = normalize(cross(n, up));
    vec3 b = cross(n, t);
    float cs = cos(aA.w);
    float sn = sin(aA.w);
    vec3 tt = t * cs + b * sn;
    vec3 bb = -t * sn + b * cs;
    vec3 wp = aA.xyz + tt * (corner.x * size) + bb * (corner.y * other);
    vpos = (viewMatrix * vec4(wp, 1.0)).xyz;
  }
  gl_Position = projectionMatrix * vec4(vpos, 1.0);

  float col = mod(aD.z, ${GRID.toFixed(1)});
  float row = floor(aD.z / ${GRID.toFixed(1)});
  vUv = (vec2(col, row) + corner + 0.5) / ${GRID.toFixed(1)};

  // very close to the camera a sprite fades out instead of filling the screen with one blot; very far away it is lost in the haze
  float nearFade = mode > 1.5 ? 1.0 : smoothstep(0.08, 0.2 + min(size, 6.0) * 0.4, depth);
  vCol = vec4(aC.rgb, aC.a * nearFade);
  vAdd = aD.w;
  vFog = 1.0 - exp(-uFogDensity * uFogDensity * depth * depth);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D map;
uniform vec3 uFogColor;   // the haze colour in display (sRGB) space: it is mixed in after tone mapping, like three.js does
uniform vec3 uLight;      // daylight on normal (non additive) particles
varying vec2 vUv;
varying vec4 vCol;
varying float vAdd;
varying float vFog;

void main() {
  vec4 t = texture2D(map, vUv);
  float a = t.a * vCol.a;
  if (a < 0.004) discard;
  vec3 lit = mix(uLight, vec3(1.0), clamp(vAdd, 0.0, 1.0));
  gl_FragColor = vec4(t.rgb * vCol.rgb * lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float add = clamp(vAdd, 0.0, 1.0);
  vec3 col = mix(gl_FragColor.rgb, uFogColor, vFog * (1.0 - add));
  a *= mix(1.0, 1.0 - vFog, add);
  gl_FragColor = vec4(col * a, a * (1.0 - add));
}
`;

/** The picture sheet as a texture (linear data: the painted shading multiplies the particle colour as it is). */
export function createAtlasTexture(tier = 1) {
  const size = ATLAS_SIZE[Math.min(2, Math.max(0, tier))];
  const { data } = paintAtlas(size, 11);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

/** The uniforms every layer shares (one set of numbers for all of them). */
export function createUniforms(texture) {
  return {
    map: { value: texture },
    uPx: { value: 0.0014 },
    uFogDensity: { value: 0.002 },
    uFogColor: { value: new THREE.Vector3(0.73, 0.83, 0.91) },
    uLight: { value: new THREE.Vector3(1.22, 1.2, 1.16) }
  };
}

function createMaterial(uniforms, { depthTest = true, polygonOffset = false } = {}) {
  const m = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, depthTest, side: THREE.DoubleSide, fog: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor
  });
  if (polygonOffset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
  }
  return m;
}

/** One draw call for a whole pool of particles. */
export class ParticleLayer {
  constructor({ capacity, uniforms, name, renderOrder = 20, sorted = true, depthTest = true, polygonOffset = false }) {
    this.capacity = capacity;
    this.sorted = sorted;
    this.array = new Float32Array(capacity * 16);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.array, 16, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [i, key] of ['aA', 'aB', 'aC', 'aD'].entries()) {
      this.geometry.setAttribute(key, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    }
    this.geometry.instanceCount = 0;
    this.material = createMaterial(uniforms, { depthTest, polygonOffset });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false; // the bounds of instances are not known; everything is cheap to skip in the shader
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
    this.count = 0;
  }

  /** Fills the instance buffer from the simulation (sorted far to near for the camera when `sorted`). */
  update(sim, cam) {
    const list = this.sorted ? sim.sorted(cam.x, cam.y, cam.z, cam.fx, cam.fy, cam.fz) : sim.active;
    const n = writeInstances(sim, list, this.array, this.capacity);
    this.count = n;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) this.buffer.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** The UV rectangle of a picture in the sheet: [u0, v0, u1, v1]. */
export function cellRect(cell) {
  const col = cell % GRID;
  const row = Math.floor(cell / GRID);
  return [col / GRID, row / GRID, (col + 1) / GRID, (row + 1) / GRID];
}

/**
 * A muzzle flash that sits on a weapon you hold (it moves with the weapon, so it never lags behind the recoil): a star facing the
 * viewer, a glow, and two crossed flames along the barrel. Add the returned group to the weapon, at the muzzle; call `flash(scale,
 * roll)` for every shot and hide it again by setting `group.visible = false`. `own` collects what must be disposed.
 */
export function createFlashGroup(texture, own = []) {
  const group = new THREE.Group();
  group.name = 'muzzleFlash';
  const mat = (color, intensity) => {
    const m = new THREE.MeshBasicMaterial({
      map: texture, color: new THREE.Color(color[0] * intensity, color[1] * intensity, color[2] * intensity), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false, side: THREE.DoubleSide
    });
    own.push(m);
    return m;
  };
  const quad = (cell, w, h, anchor = 0) => {
    const [u0, v0, u1, v1] = cellRect(cell);
    const g = new THREE.PlaneGeometry(w, h);
    g.translate(0, 0, 0);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
    own.push(g);
    return g;
  };
  const star4 = quad(CELL.star4, 0.3, 0.3);
  const star5 = quad(CELL.star5, 0.3, 0.3);
  const glow = quad(CELL.glow, 0.5, 0.5);
  const jetGeo = quad(CELL.jet, 0.2, 0.55);
  jetGeo.translate(0, 0.275, 0); // base at the muzzle, tip 0.55 m out
  jetGeo.rotateX(-Math.PI / 2);  // along the barrel (-z)
  const hot = [1, 0.9, 0.7];
  const warm = [1, 0.7, 0.35];

  const star = new THREE.Mesh(star4, mat(hot, 1.0));
  const star2 = new THREE.Mesh(star5, mat(hot, 0.8));
  star2.position.z = -0.01;
  const halo = new THREE.Mesh(glow, mat(warm, 0.55));
  halo.position.z = -0.02;
  const jetA = new THREE.Mesh(jetGeo, mat(warm, 0.9));
  const jetB = new THREE.Mesh(jetGeo, mat(warm, 0.9));
  jetB.rotation.z = Math.PI / 2;
  group.add(halo, star, star2, jetA, jetB);
  for (const m of group.children) m.renderOrder = 30;
  group.visible = false;
  return {
    group,
    /** Show it for a shot: scale of the whole flash and a random turn. */
    flash(scale = 1, roll = 0) {
      group.visible = true;
      group.scale.setScalar(scale);
      star.rotation.z = roll;
      star2.rotation.z = roll * 1.7 + 0.5;
    }
  };
}
