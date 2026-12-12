// SHARED SOURCE FILE: edit /shared/vehicles.js, then run `npm run sync`.
// Identical copies live in server/src/shared/ and frontend/js/shared/.
//
// The vehicles: sizes, seats, handling, and the driving maths. The driver's own screen runs
// stepVehicle() every frame (so steering never lags); the game server runs the very same function
// to check what the driver reports and to roll an empty vehicle to a stop.
//
// Local frame of a vehicle: x = right, y = up, forward = -z (the same way a soldier looks at yaw 0).
// In the world: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw).
import { getTerrainHeight, resolveObstacles, clampToMap, MAP_HALF_SIZE } from './world.js';

const deepFreeze = (obj) => {
  for (const value of Object.values(obj)) if (value && typeof value === 'object') deepFreeze(value);
  return Object.freeze(obj);
};

export const VEHICLE_IDS = Object.freeze(['jeep', 'truck', 'buggy']);

// seat: side (+ right), fwd (+ toward the front), up (height of the hips above the ground)
export const VEHICLE_TYPES = deepFreeze({
  jeep: {
    id: 'jeep', name: 'Military Jeep',
    hp: 450,
    maxSpeed: 20, reverseSpeed: 7, accel: 8.5, brake: 11, coast: 3.2,
    wheelBase: 2.3, maxSteer: 0.55, steerSpeed: 14, lateral: 9,
    ram: { mass: 1 },
    circles: [{ fwd: -1.2, r: 0.95 }, { fwd: 0, r: 0.95 }, { fwd: 1.2, r: 0.95 }],
    hull: { halfW: 0.92, halfL: 1.95, y0: 0.22, y1: 1.6 },
    wheels: { radius: 0.37, track: 1.5, front: 1.15, rear: -1.15 },
    seats: [
      { role: 'driver', side: 0.4, fwd: 0.35, up: 0.5 },
      { role: 'passenger', side: -0.4, fwd: 0.35, up: 0.5 },
      { role: 'passenger', side: 0.4, fwd: -0.75, up: 0.5 },
      { role: 'passenger', side: -0.4, fwd: -0.75, up: 0.5 }
    ]
  },
  truck: {
    id: 'truck', name: 'Military Truck',
    hp: 800,
    maxSpeed: 15, reverseSpeed: 6, accel: 5.5, brake: 8, coast: 2.6,
    wheelBase: 4.2, maxSteer: 0.46, steerSpeed: 11, lateral: 6.5,
    ram: { mass: 1.6 },
    circles: [{ fwd: -2.6, r: 1.3 }, { fwd: -0.9, r: 1.3 }, { fwd: 0.9, r: 1.3 }, { fwd: 2.6, r: 1.3 }],
    hull: { halfW: 1.25, halfL: 3.7, y0: 0.4, y1: 3.0 },
    wheels: { radius: 0.5, track: 1.9, front: 2.4, rear: -1.8 },
    seats: [
      { role: 'driver', side: 0.55, fwd: 2.3, up: 1.15 },
      { role: 'passenger', side: -0.55, fwd: 2.3, up: 1.15 },
      { role: 'passenger', side: 0.9, fwd: 0.2, up: 1.1 },
      { role: 'passenger', side: -0.9, fwd: 0.2, up: 1.1 },
      { role: 'passenger', side: 0.9, fwd: -1.5, up: 1.1 },
      { role: 'passenger', side: -0.9, fwd: -1.5, up: 1.1 }
    ]
  },
  buggy: {
    id: 'buggy', name: 'Machine-Gun Buggy',
    hp: 320,
    maxSpeed: 24, reverseSpeed: 8, accel: 11, brake: 12, coast: 3.6,
    wheelBase: 2.1, maxSteer: 0.62, steerSpeed: 16, lateral: 11,
    ram: { mass: 0.8 },
    circles: [{ fwd: -0.7, r: 0.98 }, { fwd: 0.7, r: 0.98 }],
    hull: { halfW: 0.96, halfL: 1.55, y0: 0.2, y1: 1.3 },
    wheels: { radius: 0.42, track: 1.55, front: 1.05, rear: -1.05 },
    // the driver works the gun: it points where he looks and never runs out of bullets
    seats: [
      { role: 'driver', side: -0.38, fwd: 0.15, up: 0.5, gun: 'mg' },
      { role: 'passenger', side: 0.38, fwd: 0.15, up: 0.5 }
    ],
    mg: { name: 'Pintle MG', damage: 26, headshotMult: 1.5, fireRateMs: 100, spread: 0.022, range: 240, side: 0, fwd: -0.7, up: 1.3, minDirY: -0.26, maxDirY: 0.87 }
  }
});

export const VEHICLE_RULES = deepFreeze({
  enterReach: 2.6,        // metres from the body of the vehicle within which F gets you in
  enterMaxSpeed: 6,       // you cannot hop onto a vehicle that is racing past
  exitMinSpeed: 12,       // above this the driver cannot just step out
  ramMinSpeed: 5,         // below this a vehicle does not hurt anybody
  ramDamagePerMps: 7.5,
  ramMaxDamage: 140,
  ramRepeatMs: 700,       // the same person is hit at most this often by the same vehicle
  wreckMs: 30000,         // a burning wreck stays this long, then a fresh vehicle is back at its post
  idleReturnMs: 150000,   // an empty vehicle left far from its post drives (teleports) home after this
  idleReturnDistance: 25,
  explosion: { radius: 8, damage: 140 },
  crash: { minImpact: 8, damagePerMps: 14, maxDamage: 160 }, // hitting a wall at 8+ m/s hurts the vehicle
  parkedSpeed: 0.6,       // an empty vehicle slower than this is parked: people cannot walk through it
  // what each kind of weapon does to a vehicle, as a share of its normal damage
  damageMult: { assault: 0.28, smg: 0.18, sniper: 0.35, lmg: 0.3, sidearm: 0.15, launcher: 2.2, vidhwansak: 1.3, mg: 0.25, explosion: 1.7 }
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const G = 9.8;

export function vehicleType(id) {
  return Object.hasOwn(VEHICLE_TYPES, id) ? VEHICLE_TYPES[id] : null;
}

/** Unit vectors of a heading. */
export function headingVectors(yaw) {
  return { fx: -Math.sin(yaw), fz: -Math.cos(yaw), rx: Math.cos(yaw), rz: -Math.sin(yaw) };
}

/** Where a seat is in the world. v = { x, z, yaw, y? } (y defaults to the ground under the vehicle). */
export function seatWorld(type, seatIndex, v) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const seat = t.seats[seatIndex];
  const { fx, fz, rx, rz } = headingVectors(v.yaw);
  const x = v.x + rx * seat.side + fx * seat.fwd;
  const z = v.z + rz * seat.side + fz * seat.fwd;
  const base = Number.isFinite(v.y) ? v.y : getTerrainHeight(v.x, v.z);
  return { x, y: base + seat.up, z };
}

/** Soldier models stand with the hips 0.7 m above their feet; seated, the hips sit on the seat. */
export const SEAT_DROP = 0.7;

/** Where the body (the soldier model's origin, i.e. "feet") of the person in a seat is. */
export function seatBody(type, seatIndex, v) {
  const s = seatWorld(type, seatIndex, v);
  return { x: s.x, y: s.y - SEAT_DROP, z: s.z };
}

/** Keep the machine gun's aim between its lowest and highest elevation (unit vector in, unit vector out). */
export function clampMgDirection(d, mg = VEHICLE_TYPES.buggy.mg) {
  const y = clamp(d.y, mg.minDirY, mg.maxDirY);
  const flat = Math.sqrt(Math.max(0, 1 - y * y));
  const h = Math.hypot(d.x, d.z);
  if (h < 1e-6) return { x: 0, y, z: -flat };
  return { x: (d.x / h) * flat, y, z: (d.z / h) * flat };
}

/** Where the mounted machine gun swivels (buggy only). */
export function mgMount(type, v) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  if (!t.mg) return null;
  const { fx, fz, rx, rz } = headingVectors(v.yaw);
  const base = Number.isFinite(v.y) ? v.y : getTerrainHeight(v.x, v.z);
  return { x: v.x + rx * t.mg.side + fx * t.mg.fwd, y: base + t.mg.up, z: v.z + rz * t.mg.side + fz * t.mg.fwd };
}

/** Height and tilt of a vehicle standing at (x, z) with this heading: sampled under its four wheels. */
export function vehiclePose(type, x, z, yaw) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const { fx, fz, rx, rz } = headingVectors(yaw);
  const w = t.wheels;
  const hw = w.track / 2;
  const at = (fwd, side) => getTerrainHeight(x + fx * fwd + rx * side, z + fz * fwd + rz * side);
  const fl = at(w.front, -hw);
  const fr = at(w.front, hw);
  const rl = at(w.rear, -hw);
  const rr = at(w.rear, hw);
  return {
    y: (fl + fr + rl + rr) / 4,
    pitch: Math.atan2((fl + fr) / 2 - (rl + rr) / 2, w.front - w.rear),   // + nose up
    roll: Math.atan2((fr + rr) / 2 - (fl + rl) / 2, w.track)              // + right side up
  };
}

/** The circles (x, z, r) the body is made of, for walls and for running people over. */
export function bodyCircles(type, v) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const { fx, fz } = headingVectors(v.yaw);
  return t.circles.map((c) => ({ x: v.x + fx * c.fwd, z: v.z + fz * c.fwd, r: c.r }));
}

/** Point in the vehicle's own frame: u = right, w = forward. */
function toLocal(v, x, z) {
  const dx = x - v.x;
  const dz = z - v.z;
  const c = Math.cos(v.yaw);
  const s = Math.sin(v.yaw);
  return { u: dx * c - dz * s, w: -dx * s - dz * c };
}

/** Is the point inside the hull box (grown by `pad`)? */
export function pointInHull(type, v, x, y, z, pad = 0) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const base = Number.isFinite(v.y) ? v.y : getTerrainHeight(v.x, v.z);
  const { u, w } = toLocal(v, x, z);
  const h = t.hull;
  return Math.abs(u) <= h.halfW + pad && Math.abs(w) <= h.halfL + pad && y >= base + h.y0 - pad && y <= base + h.y1 + pad;
}

/** Distance in metres from (x, z) to the footprint of the hull (0 when standing inside it). */
export function distanceToHull(type, v, x, z) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const { u, w } = toLocal(v, x, z);
  const du = Math.max(0, Math.abs(u) - t.hull.halfW);
  const dw = Math.max(0, Math.abs(w) - t.hull.halfL);
  return Math.hypot(du, dw);
}

/** Distance along a (normalised) ray to the hull box, 0 if the origin is inside it, else null. */
export function rayHull(type, v, ox, oy, oz, dx, dy, dz, maxDist = Infinity) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const base = Number.isFinite(v.y) ? v.y : getTerrainHeight(v.x, v.z);
  const o = toLocal(v, ox, oz);
  const c = Math.cos(v.yaw);
  const s = Math.sin(v.yaw);
  const du = dx * c - dz * s;
  const dw = -dx * s - dz * c;
  const h = t.hull;
  const lo = [-h.halfW, base + h.y0, -h.halfL];
  const hi = [h.halfW, base + h.y1, h.halfL];
  const origin = [o.u, oy, o.w];
  const dir = [du, dy, dw];
  let tmin = 0;
  let tmax = maxDist;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(dir[a]) < 1e-9) {
      if (origin[a] < lo[a] || origin[a] > hi[a]) return null;
      continue;
    }
    let t1 = (lo[a] - origin[a]) / dir[a];
    let t2 = (hi[a] - origin[a]) / dir[a];
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return tmin;
}

/**
 * Push a walking person (circle of `radius` at x, z) out of parked vehicles.
 * vehicles: iterable of { type, x, z, yaw }. Returns { x, z } (the same numbers when nothing is in the way).
 */
export function resolveVehicleBodies(x, z, radius, vehicles) {
  let px = x;
  let pz = z;
  for (let pass = 0; pass < 2; pass++) {
    for (const v of vehicles) {
      const t = VEHICLE_TYPES[v.type];
      if (!t) continue;
      const reach = t.hull.halfL + t.hull.halfW + radius + 0.5;
      if (Math.abs(px - v.x) > reach || Math.abs(pz - v.z) > reach) continue;
      const { fx, fz, rx, rz } = headingVectors(v.yaw);
      for (const c of t.circles) {
        const cx = v.x + fx * c.fwd;
        const cz = v.z + fz * c.fwd;
        const dx = px - cx;
        const dz = pz - cz;
        const min = c.r + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        if (d < 1e-6) {
          px = cx + rx * min;
          pz = cz + rz * min;
        } else {
          px = cx + (dx / d) * min;
          pz = cz + (dz / d) * min;
        }
      }
    }
  }
  return { x: px, z: pz };
}

/**
 * Where a person can step out of a seat, best first: beside the seat, beside the other door,
 * behind the vehicle, in front of it. The caller takes the first spot that is not inside a wall.
 */
export function exitSpots(type, v, seatIndex) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const seat = t.seats[seatIndex] ?? t.seats[0];
  const { fx, fz, rx, rz } = headingVectors(v.yaw);
  const gap = t.hull.halfW + 1.0;
  const at = (fwd, side) => ({ x: v.x + fx * fwd + rx * side, z: v.z + fz * fwd + rz * side });
  const own = seat.side >= 0 ? 1 : -1;
  return [
    at(seat.fwd, own * gap),
    at(seat.fwd, -own * gap),
    at(-t.hull.halfL - 1.2, 0),
    at(t.hull.halfL + 1.2, 0),
    at(seat.fwd - 1.5, own * (gap + 0.8)),
    at(seat.fwd + 1.5, -own * (gap + 0.8))
  ];
}

// ---------------------------------------------------------------------------
// Driving
// ---------------------------------------------------------------------------
function stepOnce(v, input, dt, t, out) {
  const throttle = clamp(Number(input.throttle) || 0, -1, 1);
  const steerIn = clamp(Number(input.steer) || 0, -1, 1);
  const braking = !!input.brake;
  const fx0 = -Math.sin(v.yaw);
  const fz0 = -Math.cos(v.yaw);

  // uphill slows you down, downhill lets you roll
  const slope = (getTerrainHeight(v.x + fx0, v.z + fz0) - getTerrainHeight(v.x - fx0, v.z - fz0)) / 2;
  let speed = v.speed;

  if (braking) {
    const dec = t.brake * dt; // the brake only slows down: it never pushes backwards
    speed = Math.abs(speed) <= dec ? 0 : speed - Math.sign(speed) * dec;
  } else if (throttle > 0.01) {
    if (speed < -0.5) speed += t.brake * dt; // pushing forward while rolling back: brake first
    else speed += t.accel * throttle * Math.max(0.1, 1 - Math.max(0, speed) / t.maxSpeed) * dt;
  } else if (throttle < -0.01) {
    if (speed > 0.5) speed -= t.brake * -throttle * dt;
    else speed -= t.accel * 0.8 * -throttle * Math.max(0.1, 1 - Math.max(0, -speed) / t.reverseSpeed) * dt;
  } else {
    const dec = t.coast * dt; // engine drag
    speed = Math.abs(speed) <= dec ? 0 : speed - Math.sign(speed) * dec;
  }
  speed -= G * slope * 0.55 * dt;
  speed = clamp(speed, -t.reverseSpeed, t.maxSpeed * 1.08);

  // steering: the faster you go the less the wheels can turn; a right turn (steer > 0) lowers the yaw
  // (and tyres only grip so hard: past `lateral` m/s^2 the turn widens instead of tightening)
  const angle = (steerIn * t.maxSteer) / (1 + Math.abs(speed) / t.steerSpeed);
  const maxRate = t.lateral / Math.max(Math.abs(speed), 1);
  v.yaw += -clamp((speed / t.wheelBase) * Math.tan(angle), -maxRate, maxRate) * dt;
  if (v.yaw > 1e3 || v.yaw < -1e3) v.yaw %= Math.PI * 2;

  const fx = -Math.sin(v.yaw);
  const fz = -Math.cos(v.yaw);
  v.x += fx * speed * dt;
  v.z += fz * speed * dt;

  // walls: the body is a few circles; the deepest push wins
  let px = 0;
  let pz = 0;
  let best = 0;
  for (const c of t.circles) {
    const cx = v.x + fx * c.fwd;
    const cz = v.z + fz * c.fwd;
    const fixed = resolveObstacles(cx, cz, c.r);
    const dx = fixed.x - cx;
    const dz = fixed.z - cz;
    const m = Math.hypot(dx, dz);
    if (m > best) { best = m; px = dx; pz = dz; }
  }
  if (best > 1e-4) {
    v.x += px;
    v.z += pz;
    const nx = px / best;
    const nz = pz / best;
    const along = fx * nx + fz * nz;          // -1 head-on, +1 backed into a wall, 0 scraping along it
    const into = -along * speed;              // how fast we were moving into the wall
    if (into > 0.5) {
      out.hit = true;
      out.impact = Math.max(out.impact, into);
      speed *= 1 - 1.2 * along * along;       // head-on: bounce back a little; scraping: lose a little speed
    } else if (best > 0.05) {
      speed *= 0.97;
    }
  }

  // the edge of the map is a wall too
  const cxm = clampToMap(v.x, 2);
  const czm = clampToMap(v.z, 2);
  if (cxm !== v.x || czm !== v.z) {
    v.x = cxm;
    v.z = czm;
    speed *= 0.6;
  }
  v.speed = speed;
  v.y = getTerrainHeight(v.x, v.z);
}

/**
 * Advance a vehicle by `dt` seconds. v = { x, z, yaw, speed, y }, input = { throttle -1..1, steer -1..1
 * (+ is right), brake }. Changes v in place and returns { hit, impact } (impact = speed lost against a wall).
 */
export function stepVehicle(v, input, dt, type = v.type) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  const out = { hit: false, impact: 0 };
  if (!(dt > 0)) return out;
  const steps = Math.max(1, Math.ceil(dt / 0.034));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) stepOnce(v, input, h, t, out);
  return out;
}

/** The most distance a vehicle of this type can cover in `seconds` (used to check what a driver reports). */
export function maxTravel(type, seconds) {
  const t = typeof type === 'string' ? VEHICLE_TYPES[type] : type;
  return t.maxSpeed * 1.12 * seconds;
}

export { MAP_HALF_SIZE };
