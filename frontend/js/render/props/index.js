// Cover props (sandbag walls, shipping containers, jersey barriers) built from the same data the server uses for
// collisions (`PROPS`, `OBSTACLES` in shared/world.js). Props are grouped by cover site; every site becomes a few merged
// meshes (one per material), so the whole battlefield costs a handful of draw calls and frustum culling still works.
import * as THREE from 'three';
import { PADS, PROPS, OBSTACLES, getTerrainHeight } from '../../shared/world.js';
import { merge, toBufferGeometry } from '../modelkit.js';
import { createPart } from '../part.js';
import { createMaterials } from './materials.js';
import { farWallParts, nearWallData } from './sandbags.js';
import { containerData } from './containers.js';
import { barrierData } from './barriers.js';
import { concatIndexed } from './shell.js';
import { bagLayout, hash2 } from './pixels.js';
import { tierOf } from './textures.js';

/** A small integer from a string id (for per-prop random variation that is the same on every phone). */
export function idSeed(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

/** Every site with the props that belong to it, plus the sandbag walls that stand in front of the structures. */
export function collectSites() {
  const sites = new Map();
  for (const pad of PADS) sites.set(pad.id, { id: pad.id, x: pad.x, z: pad.z, y: pad.level, walls: [], containers: [], barriers: [] });
  for (const p of PROPS) {
    const site = sites.get(p.site);
    if (!site) continue;
    if (p.type === 'sandbag_wall') site.walls.push(p);
    else if (p.type === 'container') site.containers.push(p);
    else site.barriers.push(p);
  }
  // the sandbag line in front of each bunker / tower / checkpoint is an ordinary obstacle box (no prop): give it a frame of its own
  for (const o of OBSTACLES) {
    if (o.kind !== 'sandbags') continue;
    const x = (o.minX + o.maxX) / 2;
    const z = (o.minZ + o.maxZ) / 2;
    const ground = getTerrainHeight(x, z);
    sites.set(o.id, {
      id: o.id, x, z, y: ground, containers: [], barriers: [],
      walls: [{
        id: o.id, x, z, y: ground, ground, len: o.maxX - o.minX, wid: o.maxZ - o.minZ, hgt: o.maxY - ground, axis: 'x', foot: ground - o.minY
      }]
    });
  }
  return [...sites.values()];
}

function indexedGeometry(data) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(data.color, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
  if (data.shade) {
    geo.setAttribute('shade', new THREE.BufferAttribute(data.shade, 1));
    geo.setAttribute('rib', new THREE.BufferAttribute(data.rib, 1));
    geo.setAttribute('wear', new THREE.BufferAttribute(data.wear, 1));
    geo.setAttribute('decalUv', new THREE.BufferAttribute(data.decalUv, 2));
  }
  geo.setIndex(new THREE.BufferAttribute(data.index, 1));
  return geo;
}

/** Placement of one container prop in the frame of its site. */
function containerSpec(p, site, shadows) {
  return {
    x: p.x - site.x, y: p.y - site.y, z: p.z - site.z, len: p.len, axis: p.axis, paint: p.color,
    open: p.open ? (p.open.startsWith('+') ? 1 : -1) : 0, seed: idSeed(p.id), ground: !p.level,
    wear: 0.5 + 0.95 * hash2(idSeed(p.id), 21, 4), shadows
  };
}

/** Distance from the site centre to the farthest corner of any of its props (metres). */
function siteRadius(site) {
  let r = 0;
  for (const p of [...site.walls, ...site.containers, ...site.barriers]) {
    const hx = (p.axis === 'x' ? p.len : p.wid) / 2;
    const hz = (p.axis === 'x' ? p.wid : p.len) / 2;
    r = Math.max(r, Math.hypot(Math.abs(p.x - site.x) + hx, Math.abs(p.z - site.z) + hz));
  }
  return r;
}

// How far from a site's props the detailed geometry is used, and how detailed it is, per quality tier.
const NEAR = [
  { detail: 'mid', distance: 12 },
  { detail: 'mid', distance: 17 },
  { detail: 'high', distance: 26 }
];

/**
 * Meshes of one site, positioned at the site centre. Close up (`near`) every bag is real geometry; further away (`far`)
 * the cheap versions take over (THREE.LOD switches by the distance of the camera to the site centre).
 * `mats` = createMaterials(...), `track` registers geometry for disposal. Returns null when there is nothing to draw.
 */
export function buildSiteGroup({ site, quality, mats, track }) {
  const tier = tierOf(quality);
  const detail = NEAR[tier].detail;
  const castShadow = !!quality.shadows;
  const layout = bagLayout(5);
  const mesh = (data, material) => {
    const m = new THREE.Mesh(track(indexedGeometry(data)), material);
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
    return m;
  };
  const far = new THREE.Group();
  const near = new THREE.Group();

  const wallSpecs = site.walls.map((w) => ({
    x: w.x - site.x, z: w.z - site.z, y: w.y - site.y, len: w.len, wid: w.wid, hgt: w.hgt, axis: w.axis, seed: idSeed(w.id), foot: w.foot
  }));
  if (wallSpecs.length) {
    const parts = wallSpecs.flatMap((spec) => farWallParts(spec));
    const farGeo = track(toBufferGeometry(THREE, merge(parts)));
    const farMesh = new THREE.Mesh(farGeo, mats.bagFar());
    farMesh.castShadow = castShadow;
    farMesh.receiveShadow = castShadow;
    far.add(farMesh);
    near.add(mesh(concatIndexed(wallSpecs.map((spec) => nearWallData(spec, detail, layout))), mats.bagNear()));
  }

  if (site.containers.length) {
    const specs = site.containers.map((p) => containerSpec(p, site, castShadow));
    const farData = specs.map((spec) => containerData(spec, 'far'));
    const nearData = specs.map((spec) => containerData(spec, detail));
    far.add(mesh(concatIndexed(farData.map((d) => d.steel)), mats.steel()));
    near.add(mesh(concatIndexed(nearData.map((d) => d.steel)), mats.steel()));
    const floors = farData.map((d) => d.floor).filter(Boolean);
    if (floors.length) {
      const geo = track(indexedGeometry(concatIndexed(floors)));
      for (const group of [far, near]) {
        const m = new THREE.Mesh(geo, mats.plank());
        m.receiveShadow = castShadow;
        group.add(m);
      }
    }
  }

  if (site.barriers.length) {
    const specs = site.barriers.map((b) => ({
      x: b.x - site.x, y: b.y - site.y, z: b.z - site.z, len: b.len, wid: b.wid, hgt: b.hgt, axis: b.axis, seed: idSeed(b.id)
    }));
    far.add(mesh(concatIndexed(specs.map((spec) => barrierData(spec, 'far'))), mats.concrete()));
    near.add(mesh(concatIndexed(specs.map((spec) => barrierData(spec, detail))), mats.concrete()));
  }
  if (!far.children.length) return null;

  const lod = new THREE.LOD();
  lod.addLevel(near, 0);
  lod.addLevel(far, NEAR[tier].distance + siteRadius(site));
  lod.position.set(site.x, site.y, site.z);
  lod.matrixAutoUpdate = false;
  lod.updateMatrix();
  return lod;
}

/** Returns { dispose }. */
export function buildCoverProps({ scene, quality }) {
  const { track, add, dispose } = createPart(scene);
  const mats = createMaterials({ quality, track });
  for (const site of collectSites()) {
    const group = buildSiteGroup({ site, quality, mats, track });
    if (group) add(group);
  }
  return { dispose };
}
