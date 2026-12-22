// The battlefield, put together from four builders: sky.js (sky dome, sun, clouds), terrain.js (ground and the
// mountains beyond it), veg/index.js (grass, shrubs, stones, boulders) and manmade.js (fence, bunkers, sandbag walls,
// containers, flags).
// Every builder returns { follow?(x, y, z), dispose() } and is guarded here: if one of them breaks, the
// others still work and the game still starts.
import { buildSky, SKY_HORIZON } from './sky.js';
import { buildTerrain } from './terrain.js';
import { buildVegetation } from './veg/index.js';
import { buildManMade } from './manmade.js';

export { SKY_HORIZON };

export function buildWorld({ scene, quality, renderer }) {
  const parts = [];
  const build = (name, fn) => {
    try {
      const part = fn({ scene, quality, renderer });
      parts.push(part);
      return part;
    } catch (err) {
      console.warn(`world: ${name} could not be built`, err);
      return null;
    }
  };
  const sky = build('sky', buildSky);
  const terrain = build('terrain', buildTerrain);
  build('ground cover', (args) => buildVegetation({ ...args, ground: terrain }));
  build('man-made things', buildManMade);

  return {
    sky: sky?.mesh ?? null,
    /** Called every frame with the camera position (the sky follows it; animated things may use it). */
    follow(x, y, z) {
      for (const part of parts) part.follow?.(x, y, z);
    },
    dispose() {
      for (const part of parts.reverse()) part.dispose?.();
      parts.length = 0;
    }
  };
}
