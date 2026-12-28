// The effects without the graphics: pools, the recipes, how much to make of each effect (less when it is far away or when many are
// running), missile warning rings and trails. effects.js draws what this produces. No three.js in here, so it is tested on its own.
import { getTerrainHeight } from '../../shared/world.js';
import { ParticleSim, MODE } from './sim.js';
import { classifyHit, groundNormal } from './surfaces.js';
import * as recipes from './recipes.js';

/** Wind in metres per second on the ground plane: smoke and dust drift with it (the flags hang the same way). */
export const WIND = Object.freeze({ x: 1.4, z: 0.3 });

const DECAL_FADE_S = 8;

export class FxCore {
  /**
   * particles / decals: pool sizes. density: how much of everything (0.5 .. 1). rnd: () => [0, 1). groundAt / normalAt: the terrain.
   * `classify` can be replaced in tests.
   */
  constructor({ particles = 320, decals = 48, density = 1, rnd = Math.random, groundAt = getTerrainHeight, normalAt = groundNormal, wind = WIND } = {}) {
    this.dens = density;
    this.rnd = rnd;
    this.wind = wind;
    this.groundAt = groundAt;
    this.normalAt = normalAt;
    this.sim = new ParticleSim(particles, { groundAt });
    this.decalSim = new ParticleSim(decals, { groundAt });
    this.overlaySim = new ParticleSim(24, { groundAt });
    this.camera = { x: 0, y: 0, z: 0 };
    this.time = 0;
    this.markers = new Map();
    this.trails = new Map();
    this.flares = new Map();
    this.ctx = {
      spawn: (spec) => this.sim.spawn(spec),
      decal: (spec) => this.addDecal(spec),
      overlay: (spec) => this.overlaySim.spawn(spec),
      rnd: () => this.rnd(),
      dens: density,
      ground: (x, z) => this.groundAt(x, z),
      normal: (x, z) => this.normalAt(x, z),
      wind
    };
  }

  get particleCount() {
    return this.sim.count;
  }

  setCamera(x, y, z) {
    this.camera.x = x; this.camera.y = y; this.camera.z = z;
  }

  /** How much of an effect at this place to make: everything close by, less far away, and less while the pool is filling up. */
  lodAt(x, y, z) {
    const d = Math.hypot(x - this.camera.x, y - this.camera.y, z - this.camera.z);
    const far = d <= 30 ? 1 : d <= 90 ? 1 - ((d - 30) / 60) * 0.6 : d <= 170 ? 0.4 * (1 - (d - 90) / 80) : 0;
    const load = this.sim.count / this.sim.capacity;
    const busy = load < 0.5 ? 1 : Math.max(0.15, 1 - (load - 0.5) / 0.4);
    return far * busy;
  }

  addDecal(o) {
    const life = o.life ?? 120;
    return this.decalSim.spawn({
      mode: MODE.flat, cell: o.cell, x: o.x, y: o.y, z: o.z, vx: o.nx, vy: o.ny, vz: o.nz, size: o.size, rot: o.rot ?? 0,
      life, alpha: o.alpha ?? 1, fadeOut: Math.min(0.5, DECAL_FADE_S / life), c0: o.c0, important: true
    });
  }

  update(dt) {
    this.time += dt;
    this.sim.update(dt);
    this.decalSim.update(dt);
    this.overlaySim.update(dt);
    for (const [id, t] of this.trails) if (this.time - t.stamp > 0.6) this.trails.delete(id);
    for (const [id, f] of this.flares) if (this.time - f.stamp > 1.5) this.flares.delete(id);
    for (const [id, m] of this.markers) {
      if (m.items.every((p) => p.age >= p.life || !this.overlaySim.active.includes(p))) this.markers.delete(id);
    }
  }

  clear() {
    this.sim.clear();
    this.decalSim.clear();
    this.overlaySim.clear();
    this.markers.clear();
    this.trails.clear();
    this.flares.clear();
  }

  // ------------------------------------------------------------------ shots
  /** A bullet's tracer. weapon: the arsenal entry (or null). */
  tracer(from, to, weapon = null) {
    const cat = weapon?.category;
    if (cat === 'launcher') return;
    const speed = cat === 'sniper' ? 820 : cat === 'smg' || cat === 'sidearm' ? 430 : 600;
    recipes.tracer(this.ctx, from, to, speed, cat === 'sniper' ? 1.4 : 1);
  }

  /** The flash at a muzzle. dir: unit vector. */
  muzzleFlash(pos, dir, weapon = null, category = null, partsOnly = false) {
    const cat = category ?? weapon?.category ?? 'assault';
    recipes.muzzleFlash(this.ctx, pos, dir, cat, Math.max(0.3, this.lodAt(pos.x, pos.y, pos.z)), !partsOnly);
  }

  casing(pos, out, speed = 3) {
    recipes.casing(this.ctx, pos, out, speed);
  }

  /**
   * A bullet hit something at `end`. kind: 'player' | 'drone' | 'world'. origin: where the shot came from (the surface is found by
   * casting the same ray again); without it the ground there is assumed.
   */
  impact(end, kind = 'world', origin = null, weapon = null) {
    const lod = this.lodAt(end.x, end.y, end.z);
    if (lod < 0.08) return null;
    const hit = classifyHit(origin ?? { x: end.x, y: end.y + 1, z: end.z }, end, kind);
    const d = Math.hypot(end.x - this.camera.x, end.y - this.camera.y, end.z - this.camera.z);
    const boost = 1 + Math.min(1.2, d / 45); // far away a hit is a few pixels: make it bigger so that it can still be seen
    recipes.impact(this.ctx, hit, recipes.powerOf(weapon), lod, boost);
    return hit;
  }

  // ------------------------------------------------------------------ explosions and smoke
  explosion(e) {
    const lod = Math.max(0.35, this.lodAt(e.x, e.y ?? 0, e.z));
    recipes.explosion(this.ctx, { x: e.x, y: e.y ?? this.groundAt(e.x, e.z), z: e.z, radius: e.radius ?? 8, kind: e.kind === 'grenade' ? 'frag' : (e.kind ?? 'frag') }, lod);
  }

  smoke(e) {
    recipes.smokeGrenade(this.ctx, { x: e.x, y: e.y ?? this.groundAt(e.x, e.z), z: e.z, ms: e.ms ?? 9000 }, Math.max(0.5, this.lodAt(e.x, e.y ?? 0, e.z)));
  }

  // ------------------------------------------------------------------ missile warning rings
  missileMarker({ id, x, z, radius = 15, etaMs = 3000 }) {
    const items = recipes.missileMarker(this.ctx, { x, z, radius, etaMs });
    this.markers.set(id, { x, z, items });
  }

  clearMissileMarkerAt(x, z) {
    for (const [id, m] of this.markers) {
      if (Math.hypot(m.x - x, m.z - z) < 3) {
        for (const p of m.items) p.age = Math.max(p.age, p.life);
        this.markers.delete(id);
      }
    }
  }

  // ------------------------------------------------------------------ things that fly and burn
  /**
   * A flying rocket or missile (id) is now at (x, y, z): leaves a trail of smoke along the way it has come since the last call.
   * kind: 'rocket' | 'missile'.
   */
  trail(id, kind, x, y, z) {
    let t = this.trails.get(id);
    if (!t) {
      this.trails.set(id, { x, y, z, acc: 0, stamp: this.time });
      return;
    }
    t.stamp = this.time;
    const dx = x - t.x;
    const dy = y - t.y;
    const dz = z - t.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-4) return;
    const dir = { x: dx / d, y: dy / d, z: dz / d };
    const spacing = (kind === 'missile' ? 2.2 : 1.3) / Math.max(0.55, this.dens);
    const lod = Math.max(0.2, this.lodAt(x, y, z));
    let at = spacing - t.acc;
    let placed = 0;
    while (at <= d && placed < 12) {
      const f = at / d;
      recipes.trailPuff(this.ctx, kind, t.x + dx * f, t.y + dy * f, t.z + dz * f, dir, lod, spacing);
      at += spacing;
      placed++;
    }
    t.acc = (t.acc + d) % spacing;
    t.x = x; t.y = y; t.z = z;
  }

  /** The coloured smoke of a landed supply crate. */
  flare(id, x, y, z) {
    let f = this.flares.get(id);
    if (!f) {
      f = { next: 0, stamp: this.time };
      this.flares.set(id, f);
    }
    f.stamp = this.time;
    if (this.time < f.next) return;
    f.next = this.time + 0.3 / Math.max(0.4, this.dens);
    recipes.flare(this.ctx, x, y, z, undefined, Math.max(0.3, this.lodAt(x, y, z)));
  }
}
