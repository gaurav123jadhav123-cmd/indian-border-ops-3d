// three.js textures for the cover props, built once per page from the pixel generators in pixels.js and kept in a
// module-level cache (the world is rebuilt for every match; these are never disposed, so a rematch costs nothing).
// Each getter builds its texture the first time it is asked for, so a tier that never shows (say) concrete never pays for it.
import * as THREE from 'three';
import { dataTexture, canvasTexture } from '../proctex.js';
import * as PX from './pixels.js';
import { ATLAS as DECAL_ATLAS, drawAtlas } from './decals.js';

const TIER = { low: 0, medium: 1, high: 2 };
export const tierOf = (quality) => TIER[quality?.name] ?? 1;

// Texture sizes per tier. Phones mostly run low/medium, so those must stay light AND good-looking.
const SIZES = {
  bag: [[256, 64], [512, 128], [1024, 256]],
  burlap: [128, 256, 256],
  container: [[512, 256], [512, 256], [1024, 256]],
  plank: [128, 256, 256],
  concrete: [128, 256, 256]
};

const cache = new Map();
const once = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

const aniso = (tier) => [2, 4, 8][tier];

/** Sandbag wall faces: { map, normalMap }. UVs are metres; the tile is 4.64 m x 1.25 m. */
export function bagTextures(tier) {
  return once(`bag${tier}`, () => {
    const [w, h] = SIZES.bag[tier];
    const a = PX.bagAtlas({ width: w, height: h, seed: 5 });
    const repeat = [1 / PX.BAG.atlasWidth, 1 / PX.BAG.atlasHeight];
    return {
      map: dataTexture(THREE, a.albedo, w, h, { srgb: true, repeat, anisotropy: aniso(tier) }),
      normalMap: dataTexture(THREE, a.normal, w, h, { srgb: false, repeat, anisotropy: aniso(tier) })
    };
  });
}

/** Sack cloth weave for individual 3D bags: { map, normalMap }, 0.5 m per tile. */
export function burlapTextures(tier) {
  return once(`burlap${tier}`, () => {
    const size = SIZES.burlap[tier];
    const b = PX.burlapTile(size, 11);
    const repeat = [2, 2];
    return {
      map: dataTexture(THREE, b.albedo, size, size, { srgb: true, repeat, anisotropy: aniso(tier) }),
      normalMap: dataTexture(THREE, b.normal, size, size, { srgb: false, repeat, anisotropy: aniso(tier) })
    };
  });
}

/**
 * Painted container steel: { map, normal }, tile 6.06 m x 2.6 m. `map` is DATA, not a colour (see
 * containerWeather in pixels.js: R paint multiplier, G bare steel, B rust tone, A wear) and is read by the steel shader.
 */
export function containerTextures(tier) {
  return once(`container${tier}`, () => {
    const [w, h] = SIZES.container[tier];
    const c = PX.containerWeather({ width: w, height: h, seed: 3, scratches: [24, 40, 60][tier] });
    const repeat = [1 / PX.CONTAINER_TILE.width, 1 / PX.CONTAINER_TILE.height];
    const opts = { repeat, anisotropy: aniso(tier), srgb: false };
    return {
      map: dataTexture(THREE, c.data, w, h, opts),
      normal: dataTexture(THREE, c.normal, w, h, opts)
    };
  });
}

/** Wooden planks, 1 m per tile: { map, normalMap }. */
export function plankTextures(tier) {
  return once(`plank${tier}`, () => {
    const size = SIZES.plank[tier];
    const p = PX.plankTile(size, 21);
    return {
      map: dataTexture(THREE, p.albedo, size, size, { srgb: true, anisotropy: aniso(tier) }),
      normalMap: dataTexture(THREE, p.normal, size, size, { srgb: false, anisotropy: aniso(tier) })
    };
  });
}

/** Cast concrete, 2 m per tile: { map, normalMap }. */
export function concreteTextures(tier) {
  return once(`concrete${tier}`, () => {
    const size = SIZES.concrete[tier];
    const c = PX.concreteTile(size, 31);
    const repeat = [0.5, 0.5];
    return {
      map: dataTexture(THREE, c.albedo, size, size, { srgb: true, repeat, anisotropy: aniso(tier) }),
      normalMap: dataTexture(THREE, c.normal, size, size, { srgb: false, repeat, anisotropy: aniso(tier) })
    };
  });
}

const DECAL_SCALE = [160, 200, 320]; // atlas pixels per metre

/**
 * The lettering atlas for containers (white on transparent; decals.js has the layout). Drawn with the 2D canvas, so outside a
 * browser (Node tests) it is a 1 x 1 transparent texture.
 */
export function decalTexture(tier) {
  return once(`decal${tier}`, () => {
    const scale = DECAL_SCALE[tier];
    const w = Math.round(DECAL_ATLAS.w * scale);
    const h = Math.round(DECAL_ATLAS.h * scale);
    if (typeof document === 'undefined') {
      const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      blank.needsUpdate = true;
      return blank;
    }
    return canvasTexture(THREE, document, w, h, (ctx) => drawAtlas(ctx, scale), { srgb: true, anisotropy: aniso(tier) });
  });
}
