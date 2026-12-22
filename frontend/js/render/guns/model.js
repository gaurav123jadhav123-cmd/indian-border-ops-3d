// The three.js side of the weapon models: real materials (steel, polymer/wood, glass, smoky plastic) and the meshes.
// The geometry itself comes from build.js (pure maths, tested without three.js).
import * as THREE from 'three';
import { toBufferGeometry } from '../modelkit.js';
import { buildGun } from './build.js';
import { handsData } from './hands.js';

/** The four materials of a weapon. `track` registers each for disposal. */
export function gunMaterials(track = (o) => o) {
  return {
    // a metal's colour is how much light it reflects: real gun steel returns 20 to 40 percent, so the vertex colours (which are the
    // look of the finish, dark) are lifted by the colour multiplier; with them as they are the steel would be a black mirror
    steel: track(new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(2.3, 2.3, 2.3, THREE.LinearSRGBColorSpace), vertexColors: true, metalness: 0.72, roughness: 0.38, envMapIntensity: 0.4
    })),
    matte: track(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.03, roughness: 0.6, envMapIntensity: 0.3 })),
    glass: track(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.2, roughness: 0.06, envMapIntensity: 1.3 })),
    // see-through sight windows (reflex sights): barely tinted
    clear: track(new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.0
    })),
    smoke: track(new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, metalness: 0, roughness: 0.25, transparent: true, opacity: 0.6, depthWrite: false, envMapIntensity: 0.6
    }))
  };
}

/**
 * A weapon model: a group of one mesh per material, with `userData.meta` (sight, muzzle, grip, fore, eject, length: gun-space
 * positions, muzzle towards -z). Geometry and materials are added to `own` so the owner can dispose them.
 */
export function createGunModel(weaponId, own = []) {
  const gun = buildGun(weaponId);
  if (!gun) return null;
  const track = (o) => { own.push(o); return o; };
  const mats = gunMaterials(track);
  const group = new THREE.Group();
  group.name = `gun-${weaponId}`;
  for (const kind of ['steel', 'matte', 'glass', 'smoke', 'clear']) {
    const data = gun.data[kind];
    if (!data || !data.vertexCount) continue;
    const mesh = new THREE.Mesh(track(toBufferGeometry(THREE, data)), mats[kind]);
    mesh.name = `gun-${kind}`;
    mesh.castShadow = false;
    if (kind === 'smoke' || kind === 'clear') mesh.renderOrder = 2;
    group.add(mesh);
  }
  group.userData.meta = gun.meta;
  return group;
}

/** The same weapon as ONE mesh with one material (for other soldiers: a single draw call). */
export function createGunLod(weaponId, material, own = []) {
  const gun = buildGun(weaponId);
  if (!gun) return null;
  const geo = toBufferGeometry(THREE, gun.all);
  own.push(geo);
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.meta = gun.meta;
  return mesh;
}

/** The material used by createGunLod: vertex colours carry the finish, a middle metalness stands in for steel and polymer. */
export function gunLodMaterial() {
  return new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.4, roughness: 0.52, envMapIntensity: 0.4 });
}

/** The two gloved hands for a weapon (first person): { right, left } meshes in gun space, sharing one matte material. */
export function createHands(weaponId, own = []) {
  const gun = buildGun(weaponId);
  if (!gun) return null;
  const data = handsData(gun.meta);
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0, roughness: 0.82, envMapIntensity: 0.25 });
  own.push(material);
  const make = (d, name) => {
    const geo = toBufferGeometry(THREE, d);
    own.push(geo);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    return mesh;
  };
  return { right: make(data.right, 'hand-right'), left: make(data.left, 'hand-left') };
}
