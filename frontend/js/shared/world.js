// SHARED SOURCE FILE: edit /shared/world.js, then run `npm run sync`.
// Identical copies live in server/src/shared/ and frontend/js/shared/.
// Server physics and the 3D client MUST use the exact same world math, so this one file
// holds the terrain, the bunkers, sandbag walls, containers (as collision boxes), movement rules
// and ray casting.
//
// Coordinates: x = east/west, z = north/south, y = up. The Bharat base is at z = -95,
// the OPFOR base at z = +95. Yaw 0 looks toward -Z; forward = (-sin yaw, -cos yaw).

export const MAP_HALF_SIZE = 140; // 280m x 280m playable sector
export const PLAYER_RADIUS = 0.45;
export const STANCES = Object.freeze(['stand', 'crouch', 'prone']);
export const EYE_HEIGHT = Object.freeze({ stand: 1.65, crouch: 1.12, prone: 0.48 });
export const STANCE_SCALE = Object.freeze({ stand: 1.0, crouch: 0.72, prone: 0.42 });
export const LEAN_OFFSET = 0.45;

export const MOVE = Object.freeze({
  baseSpeed: 6.2,
  crouchMult: 0.62,
  proneMult: 0.34,
  sprintMult: 1.48,
  boostMult: 1.12,       // energy-drink speed boost
  boostThreshold: 20,
  jumpVelocity: 6.8,
  gravity: 18,
  maxRiseAboveGround: 2.4 // the server never accepts a player higher than this above the ground
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------
function baseHeight(x, z) {
  // Glacial river valley with a gentle S-curve
  const riverCenter = Math.sin(x * 0.03) * 14;
  const distFromRiver = Math.abs(z - riverCenter);
  const valleyDip = Math.max(0, 1 - distFromRiver / 26) * -3.2;

  // Northern & southern Himalayan ridges
  const ridgeNorth = Math.max(0, (z - 35) * 0.14);
  const ridgeSouth = Math.max(0, (-z - 35) * 0.14);

  // Rolling mountain undulation
  const hills =
    Math.sin(x * 0.045) * Math.cos(z * 0.045) * 4.5 +
    Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09) * 1.6 +
    Math.cos((x + z) * 0.025) * 2.2;

  // Calm the hills around both bases. Smooth blend: a hard cut would leave a cliff.
  const baseDist = Math.min(Math.hypot(x, z + 95), Math.hypot(x, z - 95));
  const t = clamp((baseDist - 16) / 14, 0, 1);
  const baseFlatten = 0.25 + 0.75 * (t * t * (3 - 2 * t));

  return hills * baseFlatten + valleyDip + ridgeNorth + ridgeSouth;
}

// ---------------------------------------------------------------------------
// Cover sites: sandbag walls, shipping containers, barriers and the parking areas of the vehicles.
// Every site levels the ground under itself (a "pad", blended smoothly into the hills around it),
// so nothing floats or sinks on a slope and the boxes below can be simple and exact.
// ---------------------------------------------------------------------------
export const CONTAINER = Object.freeze({ short: 6.06, long: 12.19, wid: 2.44, hgt: 2.59, wall: 0.14 });
export const SANDBAG_WALL = Object.freeze({ len: 4.4, wid: 0.7, hgt: 1.25 });
export const BARRIER = Object.freeze({ len: 3.0, wid: 0.6, hgt: 0.9 });
export const PAD_BLEND = 6; // metres over which a big levelled pad melts into the hills (small ones use less)

const bag = (lx, lz, axis = 'x', len = SANDBAG_WALL.len) => ({ type: 'sandbag_wall', lx, lz, axis, len });
const box = (lx, lz, color, axis = 'x', extra = {}) => ({ type: 'container', lx, lz, axis, len: CONTAINER.short, color, ...extra });
const jersey = (lx, lz, axis = 'x') => ({ type: 'barrier', lx, lz, axis, len: BARRIER.len });

// Local frame of a template: +z points toward the enemy (a site "facing -1" is turned half way round).
const TEMPLATES = {
  // Where the jeep and the truck are parked: a sandbag back wall and barriers at the sides.
  motorpool: {
    hx: 9.5, hz: 5.4,
    props: [bag(-5.0, -4.5), bag(4.6, -4.5), jersey(-8.6, -1.6, 'z'), jersey(8.6, -1.6, 'z')],
    vehicles: [{ key: 'jeep', type: 'jeep', lx: -4.4, lz: 0.4 }, { key: 'truck', type: 'truck', lx: 4.4, lz: 0.6 }]
  },
  // A container yard: three closed boxes with a fourth stacked on top, two open ones to hide in.
  depot: {
    hx: 10.5, hz: 6.8,
    props: [
      box(-6.6, -3.9, 'olive'), box(0, -3.9, 'rust'), box(6.6, -3.9, 'blue'),
      box(0, -3.9, 'grey', 'x', { level: 1 }),
      box(-5.3, 2.6, 'green', 'x', { open: '+x' }), box(5.3, 2.6, 'orange', 'x', { open: '-x' }),
      bag(0, 5.6)
    ]
  },
  // Three short sandbag walls with gaps to run through.
  line: {
    hx: 8.2, hz: 2.6,
    props: [bag(-5.6, 0.8), bag(0, -0.8), bag(5.6, 0.8)]
  },
  // A machine-gun nest: a wall in front and two wings.
  nest: {
    hx: 3.8, hz: 3.2, blend: 3.5,
    props: [bag(0, 2.1, 'x', 4.7), bag(-2.0, 0.6, 'z', 2.3), bag(2.0, 0.6, 'z', 2.3)]
  },
  // Two containers side by side (one open, its mouth turned to the alley between them) and sandbags.
  cluster: {
    hx: 8.5, hz: 6,
    props: [box(-4.4, -2.6, 'olive'), box(4.4, -2.6, 'red', 'x', { open: '-x' }), bag(0, 3.4), bag(-6.4, 2.2, 'z', 2.6)]
  },
  // One long container, open at the end that looks toward the middle of the map.
  hide: {
    hx: 6.8, hz: 3.5,
    props: [
      { type: 'container', lx: 0, lz: 0, axis: 'x', len: CONTAINER.long, color: 'rust', open: 'in' },
      bag(-3.0, 3.0), bag(3.6, 3.0, 'x', 3.2)
    ]
  },
  // Where the machine-gun buggy waits (it points toward the checkpoint): sandbags along both sides, open at both ends.
  buggypad: {
    hx: 3.6, hz: 3.6, blend: 3.5,
    props: [bag(0, -3.0, 'x', 3.4), bag(0, 3.0, 'x', 3.4)],
    vehicles: [{ key: 'buggy', type: 'buggy', lx: 0, lz: 0, yawOffset: -Math.PI / 2 }]
  },
  // A short row of concrete barriers (checkpoint lanes).
  barriers: {
    hx: 3.4, hz: 1.2, blend: 3.5,
    props: [jersey(-1.55, 0), jersey(1.55, 0)]
  }
};

// id, template, x, z, facing (+1 = enemy toward +z, -1 = toward -z)
const SITES = Object.freeze([
  ['mp_n', 'motorpool', -24, -102, 1],
  ['mp_s', 'motorpool', 6, 94, -1],
  ['depot_n', 'depot', -52, -104, 1],
  ['depot_s', 'depot', -50, 108, -1],
  ['line_n1', 'line', -24, -58, 1],
  ['line_n2', 'line', 26, -52, 1],
  ['line_s1', 'line', 16, 44, -1],
  ['line_s2', 'line', -16, 68, -1],
  ['nest_n1', 'nest', 2, -36, 1],
  ['nest_n2', 'nest', -76, -44, 1],
  ['nest_s1', 'nest', -2, 24, -1],
  ['nest_s2', 'nest', 26, 24, -1],
  ['cluster_n', 'cluster', 20, -16, 1],
  ['cluster_s', 'cluster', 28, 12, -1],
  ['hide_n', 'hide', 46, -48, 1],
  ['hide_s', 'hide', -54, 24, -1],
  ['hide_w', 'hide', -46, -80, 1],
  ['hide_e', 'hide', 72, 70, -1],
  ['buggy', 'buggypad', 12, 6, 1]
]);

const FLIP = { '+x': '-x', '-x': '+x', '+z': '-z', '-z': '+z' };

function padLevel(cx, cz, hx, hz) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 6; j++) {
      const h = baseHeight(cx - hx + (2 * hx * i) / 6, cz - hz + (2 * hz * j) / 6);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  return (lo + hi) / 2;
}

function buildSites() {
  const pads = [];
  const props = [];
  const vehicles = [];
  for (const [id, tpl, cx, cz, facing] of SITES) {
    const t = TEMPLATES[tpl];
    const f = facing < 0 ? -1 : 1;
    const level = padLevel(cx, cz, t.hx, t.hz);
    pads.push(Object.freeze({ id, x: cx, z: cz, hx: t.hx, hz: t.hz, blend: t.blend ?? PAD_BLEND, level }));
    t.props.forEach((p, i) => {
      const x = cx + p.lx * f;
      const z = cz + p.lz * f;
      let open = p.open ?? null;
      if (open === 'in') open = cx >= 0 ? '-x' : '+x'; // the end that looks toward the middle of the map
      else if (open && f < 0) open = FLIP[open];
      const dims = p.type === 'container'
        ? { len: p.len, wid: CONTAINER.wid, hgt: CONTAINER.hgt }
        : p.type === 'barrier'
          ? { len: p.len, wid: BARRIER.wid, hgt: BARRIER.hgt }
          : { len: p.len, wid: SANDBAG_WALL.wid, hgt: SANDBAG_WALL.hgt };
      const lvl = p.level ?? 0;
      props.push(Object.freeze({
        id: `${id}_${i}`, type: p.type, site: id, x, z, axis: p.axis,
        y: level + lvl * CONTAINER.hgt, ground: level, ...dims,
        ...(p.type === 'container' ? { color: p.color, open, level: lvl } : {})
      }));
    });
    for (const v of t.vehicles ?? []) {
      vehicles.push(Object.freeze({
        id: `${v.key}_${id}`, type: v.type, site: id, x: cx + v.lx * f, z: cz + v.lz * f,
        yaw: (f > 0 ? Math.PI : 0) + (v.yawOffset ?? 0) * f
      }));
    }
  }
  return { pads: Object.freeze(pads), props: Object.freeze(props), vehicles: Object.freeze(vehicles) };
}

const BUILT = buildSites();
export const PADS = BUILT.pads;
export const PROPS = BUILT.props;
/** Where the vehicles wait at the start (and come back to after being destroyed). */
export const VEHICLE_SPAWNS = BUILT.vehicles;

/** How strongly the levelled ground of a cover site holds at (x, z): 1 on a pad, 0 away from all of them. */
export function padWeight(x, z) {
  let w = 0;
  for (const p of PADS) {
    const dx = Math.max(0, Math.abs(x - p.x) - p.hx);
    const dz = Math.max(0, Math.abs(z - p.z) - p.hz);
    const d = Math.hypot(dx, dz);
    if (d >= p.blend) continue;
    const t = 1 - d / p.blend;
    w = Math.max(w, t * t * (3 - 2 * t));
  }
  return w;
}

/**
 * The ground height at (x, z): the hills, pulled toward the level of every cover site whose flat pad is near.
 * On a pad the height is exactly its level (props stand on flat ground). Where the soft edges of two pads overlap,
 * the pads are mixed in proportion to how close each one is, and the nearer one wins the closer you get to it:
 * there is no step and no order in which the pads happen to be listed.
 * (With one pad in reach this is the plain smoothstep blend: hills + (level - hills) * weight.)
 */
export function getTerrainHeight(x, z) {
  let num = baseHeight(x, z); // the hills count as a weight of 1
  let den = 1;
  for (const p of PADS) {
    const dx = Math.max(0, Math.abs(x - p.x) - p.hx);
    const dz = Math.max(0, Math.abs(z - p.z) - p.hz);
    const d = Math.hypot(dx, dz);
    if (d >= p.blend) continue;
    const t = 1 - d / p.blend;
    const w = t * t * (3 - 2 * t);
    if (w >= 1 - 1e-12) return p.level; // on the pad itself
    const c = w / (1 - w); // grows without limit as the pad is reached
    num += p.level * c;
    den += c;
  }
  return num / den;
}

function terrainNormal(x, z) {
  const e = 0.5;
  const dhdx = (getTerrainHeight(x + e, z) - getTerrainHeight(x - e, z)) / (2 * e);
  const dhdz = (getTerrainHeight(x, z + e) - getTerrainHeight(x, z - e)) / (2 * e);
  const len = Math.hypot(dhdx, 1, dhdz);
  return { nx: -dhdx / len, ny: 1 / len, nz: -dhdz / len };
}

// ---------------------------------------------------------------------------
// Structures (bunkers, checkpoint, watchtowers) -> axis-aligned collision boxes
// ---------------------------------------------------------------------------
export const STRUCTURES = Object.freeze([
  { id: 'bunker_alpha',      name: 'Bunker Alpha (West Ridge)', x: -45, z: -20, w: 8,  d: 8, h: 3.5 },
  { id: 'bunker_bravo',      name: 'Bunker Bravo (East Ridge)', x: 45,  z: 20,  w: 8,  d: 8, h: 3.5 },
  { id: 'checkpoint_center', name: 'LAC Bridge Checkpoint',     x: 0,   z: 0,   w: 10, d: 6, h: 3.2 },
  { id: 'watchtower_south',  name: 'Bharat Watchtower',         x: -24, z: -72, w: 5,  d: 5, h: 7.5 },
  { id: 'watchtower_north',  name: 'Northern Watchtower',       x: 24,  z: 72,  w: 5,  d: 5, h: 7.5 }
]);

function groundRange(minX, maxX, minZ, maxZ) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) {
      const g = getTerrainHeight(minX + ((maxX - minX) * i) / 4, minZ + ((maxZ - minZ) * j) / 4);
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
    }
  }
  return { lo, hi };
}

function buildObstacles() {
  const boxes = [];
  for (const s of STRUCTURES) {
    const hw = s.w / 2;
    const hd = s.d / 2;
    const center = getTerrainHeight(s.x, s.z);
    const range = groundRange(s.x - hw, s.x + hw, s.z - hd, s.z + hd);
    boxes.push(Object.freeze({
      id: s.id, kind: 'structure',
      minX: s.x - hw, maxX: s.x + hw, minZ: s.z - hd, maxZ: s.z + hd,
      minY: range.lo - 0.6,           // sunk below the lowest ground so no gaps show
      maxY: center + s.h - 0.3
    }));

    // Sandbag wall on the +Z face
    const bagZ = s.z + hd + 1.2;
    const bagHalfW = (s.w + 2) / 2;
    const bagGround = getTerrainHeight(s.x, bagZ);
    const bagRange = groundRange(s.x - bagHalfW, s.x + bagHalfW, bagZ - 0.6, bagZ + 0.6);
    boxes.push(Object.freeze({
      id: `${s.id}_sandbags`, kind: 'sandbags',
      minX: s.x - bagHalfW, maxX: s.x + bagHalfW, minZ: bagZ - 0.6, maxZ: bagZ + 0.6,
      minY: bagRange.lo - 0.4,
      maxY: bagGround + 1.1
    }));
  }
  for (const p of PROPS) boxes.push(...propBoxes(p));
  return Object.freeze(boxes);
}

/** The collision boxes of one prop. A box that nobody can walk through but bullets and eyes can
 *  also stop is `kind` 'wall' / 'container' / 'barrier'; a container's roof is `kind: 'roof'`
 *  (overhead: it blocks bullets, sight and drones, but never walking). */
function propBoxes(p) {
  const hl = p.len / 2;
  const hw = p.wid / 2;
  const alongX = p.axis === 'x';
  const minX = p.x - (alongX ? hl : hw);
  const maxX = p.x + (alongX ? hl : hw);
  const minZ = p.z - (alongX ? hw : hl);
  const maxZ = p.z + (alongX ? hw : hl);
  const bottom = p.level ? p.y : p.ground - 0.6; // the lowest box is sunk a little: no gap shows
  const whole = (kind) => [Object.freeze({
    id: p.id, kind, prop: p.id, minX, maxX, minZ, maxZ, minY: bottom, maxY: p.y + p.hgt
  })];
  if (p.type === 'sandbag_wall') return whole('wall');
  if (p.type === 'barrier') return whole('barrier');
  if (!p.open) return whole('container');

  // A container that is open at one end: two side walls, a back wall and a roof (the inside is a hiding place).
  const t = CONTAINER.wall;
  const part = (suffix, kind, x0, x1, z0, z1, y0, y1) => Object.freeze({
    id: `${p.id}_${suffix}`, kind, prop: p.id, minX: x0, maxX: x1, minZ: z0, maxZ: z1, minY: y0, maxY: y1
  });
  const top = p.y + p.hgt;
  const sign = p.open.startsWith('+') ? 1 : -1; // which end is open
  if (alongX) {
    const backX0 = sign > 0 ? minX : maxX - t;
    return [
      part('side_a', 'container', minX, maxX, minZ, minZ + t, bottom, top),
      part('side_b', 'container', minX, maxX, maxZ - t, maxZ, bottom, top),
      part('back', 'container', backX0, backX0 + t, minZ, maxZ, bottom, top),
      part('roof', 'roof', minX, maxX, minZ, maxZ, top - 0.16, top)
    ];
  }
  const backZ0 = sign > 0 ? minZ : maxZ - t;
  return [
    part('side_a', 'container', minX, minX + t, minZ, maxZ, bottom, top),
    part('side_b', 'container', maxX - t, maxX, minZ, maxZ, bottom, top),
    part('back', 'container', minX, maxX, backZ0, backZ0 + t, bottom, top),
    part('roof', 'roof', minX, maxX, minZ, maxZ, top - 0.16, top)
  ];
}

export const OBSTACLES = buildObstacles();
/** What blocks walking (everything except overhead roofs). */
export const SOLID_OBSTACLES = Object.freeze(OBSTACLES.filter((b) => b.kind !== 'roof'));

/** Push a circle (x, z, radius) out of every obstacle. Returns the corrected {x, z}. */
export function resolveObstacles(x, z, radius = PLAYER_RADIUS) {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const b of SOLID_OBSTACLES) {
      if (x < b.minX - radius || x > b.maxX + radius || z < b.minZ - radius || z > b.maxZ + radius) continue;
      const cx = clamp(x, b.minX, b.maxX);
      const cz = clamp(z, b.minZ, b.maxZ);
      const dx = x - cx;
      const dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1e-9) {
        if (d2 >= radius * radius) continue;
        const d = Math.sqrt(d2);
        const push = radius - d;
        x += (dx / d) * push;
        z += (dz / d) * push;
        moved = true;
      } else {
        // Centre is inside the box: leave through the nearest face.
        const toLeft = x - b.minX;
        const toRight = b.maxX - x;
        const toBack = z - b.minZ;
        const toFront = b.maxZ - z;
        const m = Math.min(toLeft, toRight, toBack, toFront);
        if (m === toLeft) x = b.minX - radius;
        else if (m === toRight) x = b.maxX + radius;
        else if (m === toBack) z = b.minZ - radius;
        else z = b.maxZ + radius;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { x, z };
}

/** Is this 3D point inside a structure? (used for drones) */
export function pointInObstacle(x, y, z, pad = 0) {
  for (const b of OBSTACLES) {
    if (x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad && y > b.minY && y < b.maxY + pad) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Ray casting against the world (terrain + obstacles). Direction must be normalized.
// ---------------------------------------------------------------------------
function rayAabb(ox, oy, oz, dx, dy, dz, b, maxDist) {
  let tmin = 0;
  let tmax = maxDist;
  let axis = -1;
  let sign = 0;
  const o = [ox, oy, oz];
  const d = [dx, dy, dz];
  const lo = [b.minX, b.minY, b.minZ];
  const hi = [b.maxX, b.maxY, b.maxZ];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < lo[a] || o[a] > hi[a]) return null;
      continue;
    }
    let t1 = (lo[a] - o[a]) / d[a];
    let t2 = (hi[a] - o[a]) / d[a];
    let s = -1; // entering through the low face -> normal points to -axis
    if (t1 > t2) {
      const tmp = t1; t1 = t2; t2 = tmp;
      s = 1;
    }
    if (t1 > tmin) { tmin = t1; axis = a; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis === -1) return null; // starts inside the box: ignore
  const n = [0, 0, 0];
  n[axis] = sign;
  return {
    dist: tmin, kind: 'obstacle', id: b.id,
    x: ox + dx * tmin, y: oy + dy * tmin, z: oz + dz * tmin,
    nx: n[0], ny: n[1], nz: n[2]
  };
}

function terrainHit(ox, oy, oz, dx, dy, dz, t) {
  const x = ox + dx * t;
  const z = oz + dz * t;
  const n = terrainNormal(x, z);
  return { dist: t, kind: 'terrain', x, y: oy + dy * t, z, nx: n.nx, ny: n.ny, nz: n.nz };
}

function rayTerrain(ox, oy, oz, dx, dy, dz, maxDist) {
  const lim = MAP_HALF_SIZE + 10;
  let tEnd = maxDist;
  if (dx > 1e-9) tEnd = Math.min(tEnd, (lim - ox) / dx);
  else if (dx < -1e-9) tEnd = Math.min(tEnd, (-lim - ox) / dx);
  if (dz > 1e-9) tEnd = Math.min(tEnd, (lim - oz) / dz);
  else if (dz < -1e-9) tEnd = Math.min(tEnd, (-lim - oz) / dz);
  if (!(tEnd > 0)) return null;

  if (oy - getTerrainHeight(ox, oz) < 0) return terrainHit(ox, oy, oz, dx, dy, dz, 0);

  const STEP = 1.0;
  let prevT = 0;
  let t = 0;
  while (t < tEnd) {
    t = Math.min(t + STEP, tEnd);
    if (oy + dy * t - getTerrainHeight(ox + dx * t, oz + dz * t) < 0) {
      let lo = prevT;
      let hi = t;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (oy + dy * mid - getTerrainHeight(ox + dx * mid, oz + dz * mid) < 0) hi = mid;
        else lo = mid;
      }
      return terrainHit(ox, oy, oz, dx, dy, dz, hi);
    }
    prevT = t;
  }
  return null;
}

/**
 * First solid thing along the ray, or null. Result: { dist, kind, x, y, z, nx, ny, nz }.
 * opts.terrain / opts.obstacles can be set to false to ignore that kind.
 */
export function raycastWorld(ox, oy, oz, dx, dy, dz, maxDist, opts = {}) {
  const limit = Number.isFinite(maxDist) ? maxDist : 1000;
  let best = null;
  if (opts.obstacles !== false) {
    for (const b of OBSTACLES) {
      const hit = rayAabb(ox, oy, oz, dx, dy, dz, b, limit);
      if (hit && (!best || hit.dist < best.dist)) best = hit;
    }
  }
  if (opts.terrain !== false) {
    const hit = rayTerrain(ox, oy, oz, dx, dy, dz, best ? best.dist : limit);
    if (hit && (!best || hit.dist < best.dist)) best = hit;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Movement & view helpers shared by client prediction and server validation
// ---------------------------------------------------------------------------
export function moveSpeed({ stance = 'stand', sprinting = false, boost = 0, weaponMult = 1 } = {}) {
  let speed = MOVE.baseSpeed * weaponMult;
  if (stance === 'crouch') speed *= MOVE.crouchMult;
  else if (stance === 'prone') speed *= MOVE.proneMult;
  else if (sprinting) speed *= MOVE.sprintMult; // sprint only while standing
  if (boost > MOVE.boostThreshold) speed *= MOVE.boostMult;
  return speed;
}

export function clampToMap(v, margin = 1) {
  return clamp(v, -MAP_HALF_SIZE + margin, MAP_HALF_SIZE - margin);
}

/** Camera / muzzle position for a player (includes the Q/E lean offset). */
export function getEyePosition({ x, y, z, yaw = 0, lean = 0, stance = 'stand' }) {
  const eye = EYE_HEIGHT[stance] ?? EYE_HEIGHT.stand;
  const off = lean * LEAN_OFFSET;
  return { x: x + Math.cos(yaw) * off, y: y + eye, z: z - Math.sin(yaw) * off };
}

/** Unit look direction from yaw / pitch (pitch > 0 looks up). */
export function forwardFromAngles(yaw, pitch) {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}
