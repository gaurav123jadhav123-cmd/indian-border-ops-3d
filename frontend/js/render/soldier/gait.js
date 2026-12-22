// Walking, running and falling, as plain maths (no 3D engine): soldiers.js feeds it positions and times and reads back how far
// the hips swing, how far the knees bend and how the body leans.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Metres of ground covered by one whole walking cycle (two steps) at this speed. */
export function cycleLength(speed) {
  return 1.2 + 0.45 * Math.max(0, speed);
}

/** How the body moves at a ground speed (m/s): hip swing (radians), knee bend (radians), forward lean of the body (radians). */
export function gaitShape(speed) {
  const s = clamp(speed, 0, 11);
  const moving = smooth(0.25, 1.1, s);
  return {
    moving,
    hip: moving * clamp(0.16 + 0.065 * s, 0, 0.78),
    knee: moving * clamp(0.25 + 0.1 * s, 0, 1.2),
    lean: moving * clamp(0.02 * s, 0, 0.18)
  };
}

/** One leg at a point of the cycle (phase in radians): { hip: swing angle, forward positive, flex: knee bend }. */
export function legAt(phase, shape) {
  const c = Math.max(0, Math.cos(phase)); // the leg is swinging forward while this is positive: that is when the knee bends
  return { hip: shape.hip * Math.sin(phase), flex: shape.knee * Math.pow(c, 1.3) };
}

/** The index of the nearest baked knee bend (levels is the LEG_FLEX list). */
export function flexIndex(flex, levels) {
  let best = 0;
  for (let i = 1; i < levels.length; i++) if (Math.abs(levels[i] - flex) < Math.abs(levels[best] - flex)) best = i;
  return best;
}

/** How far a standing soldier's hips drop while a leg is swung out by `hip` radians (so the planted foot stays on the ground). */
export function hipDrop(hip, legLength = 0.8) {
  return legLength * (1 - Math.cos(hip));
}

/** Follows a soldier's position over time: smoothed ground speed and the walking phase. */
export class Gait {
  constructor(seed = 0) {
    this.speed = 0;
    this.phase = seed;
    this.has = false;
    this.x = 0;
    this.z = 0;
    this.t = 0;
  }

  /** x, z in metres, tMs in milliseconds, yaw the way the soldier faces (so walking backwards runs the cycle backwards). */
  update(x, z, tMs, yaw = 0) {
    if (!this.has) {
      this.has = true;
      this.x = x;
      this.z = z;
      this.t = tMs;
      return this.speed;
    }
    if (!(tMs > this.t)) return this.speed;
    const dt = (tMs - this.t) / 1000;
    const dx = x - this.x;
    const dz = z - this.z;
    const dist = Math.hypot(dx, dz);
    this.x = x;
    this.z = z;
    this.t = tMs;
    if (dt > 0.3 || dist > 4) { // a pause or a jump (respawn, correction): stand still
      this.speed = 0;
      return this.speed;
    }
    this.speed += (dist / dt - this.speed) * (1 - Math.exp(-dt * 12));
    const along = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
    const sign = along >= -0.2 * dist ? 1 : -1;
    if (this.speed > 0.2) this.phase += (sign * dist * Math.PI * 2) / cycleLength(this.speed);
    return this.speed;
  }
}

/** How far a dying soldier has fallen: 0 (upright) to 1 (down), over about 0.7 s, quick at first. */
export function fallProgress(msSinceDeath) {
  const p = clamp(msSinceDeath / 700, 0, 1);
  return 1 - (1 - p) * (1 - p);
}
