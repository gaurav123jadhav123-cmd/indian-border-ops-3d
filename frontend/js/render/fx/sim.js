// The particle simulation: a fixed pool of particles (nothing is allocated while the game runs, so a long match never hitches on
// garbage collection), moved with gravity, drag, wobble and bounces on the ground, and turned into the numbers the graphics card
// needs (size, colour, opacity) every frame. No three.js in here, so it is tested on its own.
//
// A particle is a flat sprite (billboard: always faces the camera), a streak (stretched along its velocity: tracers, sparks, the
// flame that leaves a muzzle) or lies flat on a surface (decals: bullet holes, scorch marks, shock rings).

export const MODE = Object.freeze({ billboard: 0, streak: 1, flat: 2 });

const lerp = (a, b, t) => a + (b - a) * t;

function blank() {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1,
    s0: 1, s1: 1, asp: 1, ease: 1, l0: 1, l1: 1,
    rot: 0, spin: 0,
    a0: 1, fadeIn: 0, fadeOut: 1, pulse: 0,
    r0: 1, g0: 1, b0: 1, r1: 1, g1: 1, b1: 1, add0: 0, add1: 0,
    cell: 0, mode: 0,
    drag: 0, grav: 0, bounce: 0, wob: 0, wobF: 2, ph: 0, kill: false, floor: 0.02,
    important: false, depth: 0
  };
}

const num = (v, d) => (Number.isFinite(v) ? v : d);

export class ParticleSim {
  /** capacity: how many particles at most. groundAt(x, z): the ground height (for bounces). */
  constructor(capacity, { groundAt = () => 0 } = {}) {
    this.capacity = capacity;
    this.groundAt = groundAt;
    this.pool = Array.from({ length: capacity }, blank);
    this.free = this.pool.slice();
    this.active = [];
    this.order = [];
    this.dropped = 0; // how many were refused for lack of room (for the tests and the stats)
  }

  get count() {
    return this.active.length;
  }

  clear() {
    for (const p of this.active) this.free.push(p);
    this.active.length = 0;
    this.order.length = 0;
  }

  /**
   * Start a particle. Returns it, or null when the pool is full (an `important` one takes the place of the most worn-out
   * particle that is not important itself).
   * spec: x y z, vx vy vz, life, delay (seconds before it shows), size (number or [start, end]; metres across), asp (height / width),
   * ease (growth curve: 1 steady, 2 quick at first), len ([start, end] metres, streaks), rot, spin, alpha, fadeIn (s), fadeOut (fraction
   * of the life spent fading), pulse (flicker rate), c0 / c1 ([r, g, b] in linear light, may be above 1), add (0 normal blending ..
   * 1 additive; number or [start, end]), cell (picture, see atlas.js), mode, drag (1/s), grav (m/s2, negative rises), bounce,
   * wob (sideways wander m/s2) and wobF, kill (dies when it reaches the ground), floor (how far above the ground it rests).
   */
  spawn(o) {
    let p = this.free.pop();
    if (!p) {
      if (!o.important) { this.dropped++; return null; }
      let worst = -1;
      let at = -1;
      for (let i = 0; i < this.active.length; i++) {
        const q = this.active[i];
        if (q.important) continue;
        const w = q.age / q.life;
        if (w > worst) { worst = w; at = i; }
      }
      if (at < 0) { this.dropped++; return null; }
      p = this.active[at];
      this.active[at] = this.active[this.active.length - 1];
      this.active.pop();
    }
    p.x = o.x ?? 0; p.y = o.y ?? 0; p.z = o.z ?? 0;
    p.vx = o.vx ?? 0; p.vy = o.vy ?? 0; p.vz = o.vz ?? 0;
    p.life = Math.max(0.01, num(o.life, 1));
    p.age = -(o.delay ?? 0);
    const size = o.size ?? 1;
    p.s0 = Array.isArray(size) ? size[0] : size;
    p.s1 = Array.isArray(size) ? size[1] : size;
    p.asp = o.asp ?? 1;
    p.ease = o.ease ?? 1;
    const len = o.len ?? 1;
    p.l0 = Array.isArray(len) ? len[0] : len;
    p.l1 = Array.isArray(len) ? len[1] : len;
    p.rot = o.rot ?? 0; p.spin = o.spin ?? 0;
    p.a0 = o.alpha ?? 1;
    p.fadeIn = o.fadeIn ?? 0;
    p.fadeOut = o.fadeOut ?? 1;
    p.pulse = o.pulse ?? 0;
    const c0 = o.c0 ?? [1, 1, 1];
    const c1 = o.c1 ?? c0;
    p.r0 = c0[0]; p.g0 = c0[1]; p.b0 = c0[2];
    p.r1 = c1[0]; p.g1 = c1[1]; p.b1 = c1[2];
    const add = o.add ?? 0;
    p.add0 = Array.isArray(add) ? add[0] : add;
    p.add1 = Array.isArray(add) ? add[1] : add;
    p.cell = o.cell ?? 0;
    p.mode = o.mode ?? MODE.billboard;
    p.drag = o.drag ?? 0; p.grav = o.grav ?? 0; p.bounce = o.bounce ?? 0;
    p.wob = o.wob ?? 0; p.wobF = o.wobF ?? 2; p.ph = o.ph ?? 0;
    p.kill = !!o.kill;
    p.floor = o.floor ?? 0.02;
    p.important = !!o.important;
    this.active.push(p);
    return p;
  }

  update(dt) {
    const act = this.active;
    for (let i = act.length - 1; i >= 0; i--) {
      const p = act[i];
      p.age += dt;
      if (p.age >= p.life || !(p.life > 0)) {
        this.release(i);
        continue;
      }
      if (p.age < 0) continue; // waiting for its turn
      if (p.mode !== MODE.flat && this.move(p, dt)) {
        this.release(i);
        continue;
      }
      p.rot += p.spin * dt;
    }
  }

  release(i) {
    const act = this.active;
    const p = act[i];
    act[i] = act[act.length - 1];
    act.pop();
    this.free.push(p);
  }

  /** Moves one particle. Returns true when it has hit the ground and was meant to die there. */
  move(p, dt) {
    if (p.wob) {
      const ph = p.ph + p.age * p.wobF;
      p.vx += Math.sin(ph) * p.wob * dt;
      p.vz += Math.cos(ph * 0.83 + 1.3) * p.wob * dt;
    }
    p.vy -= p.grav * dt;
    if (p.drag) {
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy *= k; p.vz *= k;
    }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.bounce > 0 || p.kill) {
      const g = this.groundAt(p.x, p.z) + p.floor;
      if (p.y < g) {
        if (p.kill) return true;
        p.y = g;
        if (p.vy < 0) p.vy = -p.vy * p.bounce;
        p.vx *= 0.7; p.vz *= 0.7; p.spin *= 0.7;
        if (Math.abs(p.vy) < 0.7) { // it has come to rest
          p.vx = p.vy = p.vz = 0;
          p.grav = 0; p.spin = 0; p.bounce = 0; p.wob = 0;
        }
      }
    }
    return false;
  }

  /**
   * What to draw for one particle: out = { w, h, alpha, r, g, b, add }. Streaks: w is the width, h the length.
   * Returns false while the particle is still waiting (nothing to draw).
   */
  evaluate(p, out) {
    if (p.age < 0) return false;
    const t = Math.min(1, p.age / p.life);
    const k = p.ease === 1 ? t : 1 - Math.pow(1 - t, p.ease);
    const w = lerp(p.s0, p.s1, k);
    if (p.mode === MODE.streak) {
      out.w = w;
      out.h = lerp(p.l0, p.l1, t);
    } else {
      out.w = w;
      out.h = w * p.asp;
    }
    let a = p.a0;
    if (p.fadeIn > 0) a *= Math.min(1, p.age / p.fadeIn);
    if (p.fadeOut > 0) {
      const from = 1 - p.fadeOut;
      if (t > from) {
        const u = (t - from) / p.fadeOut;
        a *= 1 - u * u * (3 - 2 * u);
      }
    }
    if (p.pulse > 0) a *= 0.5 + 0.5 * Math.abs(Math.sin(p.age * p.pulse));
    out.alpha = a;
    out.r = lerp(p.r0, p.r1, t);
    out.g = lerp(p.g0, p.g1, t);
    out.b = lerp(p.b0, p.b1, t);
    out.add = lerp(p.add0, p.add1, t);
    return a > 0.002;
  }

  /** Sorts the particles far to near along the camera's view direction (transparent things must be drawn back to front). Returns the list. */
  sorted(cx, cy, cz, fx, fy, fz) {
    const order = this.order;
    const act = this.active;
    order.length = act.length;
    for (let i = 0; i < act.length; i++) {
      const p = act[i];
      p.depth = (p.x - cx) * fx + (p.y - cy) * fy + (p.z - cz) * fz;
      order[i] = p;
    }
    order.sort(byDepth);
    return order;
  }
}

const byDepth = (a, b) => b.depth - a.depth;

/**
 * Writes the instances for the graphics card: 16 floats each.
 *   A: x y z rotation     B: vx vy vz mode     C: r g b alpha     D: width height cell additive
 * Returns how many instances were written (the ones still waiting or fully faded are left out).
 */
export function writeInstances(sim, list, array, max = list.length) {
  const out = { w: 0, h: 0, alpha: 0, r: 0, g: 0, b: 0, add: 0 };
  let n = 0;
  for (let i = 0; i < list.length && n < max; i++) {
    const p = list[i];
    if (!sim.evaluate(p, out)) continue;
    const o = n * 16;
    array[o] = p.x; array[o + 1] = p.y; array[o + 2] = p.z; array[o + 3] = p.rot;
    array[o + 4] = p.vx; array[o + 5] = p.vy; array[o + 6] = p.vz; array[o + 7] = p.mode;
    array[o + 8] = out.r; array[o + 9] = out.g; array[o + 10] = out.b; array[o + 11] = out.alpha;
    array[o + 12] = out.w; array[o + 13] = out.h; array[o + 14] = p.cell; array[o + 15] = out.add;
    n++;
  }
  return n;
}
