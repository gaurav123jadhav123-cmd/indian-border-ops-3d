// What a bullet hit. The server only says "the world" and where; the client replays the same ray against the same shared world
// (terrain + collision boxes), which gives the surface, its direction, and so the right kind of dust, sparks or chips.
// No three.js in here.
import { OBSTACLES, getTerrainHeight, raycastWorld } from '../../shared/world.js';
import { BANDS } from '../ground/shader.js';

/** The surfaces an impact can have. */
export const SURFACES = Object.freeze(['earth', 'rock', 'snow', 'ice', 'concrete', 'sandbag', 'steel', 'flesh', 'drone']);

/** Which material a collision box is made of. */
export function obstacleSurface(box) {
  switch (box?.kind) {
    case 'structure': // bunkers, the checkpoint, the watchtowers: concrete
    case 'barrier':   // jersey barriers
      return 'concrete';
    case 'sandbags':
    case 'wall':      // the sandbag walls
      return 'sandbag';
    default:          // containers and their roofs
      return 'steel';
  }
}

const BOX_BY_ID = new Map(OBSTACLES.map((b) => [b.id, b]));

/** The slope of the ground at (x, z) as a unit normal, from the height function. */
export function groundNormal(x, z) {
  const e = 0.5;
  const dx = (getTerrainHeight(x + e, z) - getTerrainHeight(x - e, z)) / (2 * e);
  const dz = (getTerrainHeight(x, z + e) - getTerrainHeight(x, z - e)) / (2 * e);
  const len = Math.hypot(dx, 1, dz);
  return { x: -dx / len, y: 1 / len, z: -dz / len };
}

/**
 * What the ground is made of at (x, z): frozen river ice in the valley dip, snow above the snow line on the flatter ground, bare rock
 * on steep slopes, earth everywhere else. (The ground shader paints the same bands, with some noise on top.)
 */
export function groundSurface(x, z, normal = groundNormal(x, z)) {
  const h = getTerrainHeight(x, z);
  const slope = Math.sqrt(Math.max(0, 1 - normal.y * normal.y)) / Math.max(0.2, normal.y); // rise over run
  const ice = (BANDS[2] + BANDS[3]) / 2;
  const snow = (BANDS[0] + BANDS[1]) / 2;
  if (h < ice && slope < 0.3) return 'ice';
  if (h > snow && slope < 0.5) return 'snow';
  if (slope > 0.42) return 'rock';
  return 'earth';
}

/**
 * Where a shot ended and what it hit. origin and end are world positions ({ x, y, z }), kind is what the server reported:
 * 'player', 'drone' or 'world'. Returns { surface, x, y, z, nx, ny, nz } (n: the way the surface faces, unit length).
 */
export function classifyHit(origin, end, kind) {
  const dx = end.x - origin.x;
  const dy = end.y - origin.y;
  const dz = end.z - origin.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  const base = { x: end.x, y: end.y, z: end.z };
  if (kind === 'player') return { surface: 'flesh', ...base, nx: -d.x, ny: -d.y, nz: -d.z };
  if (kind === 'drone') return { surface: 'drone', ...base, nx: -d.x, ny: -d.y, nz: -d.z };

  // the same ray the server cast: it ends where the shot ended
  const hit = raycastWorld(origin.x, origin.y, origin.z, d.x, d.y, d.z, len + 0.8);
  if (hit && Math.abs(hit.dist - len) < 1.2) {
    if (hit.kind === 'obstacle') {
      return { surface: obstacleSurface(BOX_BY_ID.get(hit.id)), x: hit.x, y: hit.y, z: hit.z, nx: hit.nx, ny: hit.ny, nz: hit.nz };
    }
    const n = groundNormal(hit.x, hit.z);
    return { surface: groundSurface(hit.x, hit.z, n), x: hit.x, y: hit.y, z: hit.z, nx: n.x, ny: n.y, nz: n.z };
  }
  // no match (a late or odd packet): guess from the end point
  const n = groundNormal(end.x, end.z);
  return { surface: groundSurface(end.x, end.z, n), ...base, nx: n.x, ny: n.y, nz: n.z };
}
