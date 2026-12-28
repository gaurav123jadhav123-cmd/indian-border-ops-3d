// Visual effects: muzzle flashes, tracers, impacts that depend on the surface, shell casings, bullet holes, explosions, smoke
// grenades, rocket trails, the red warning ring of an incoming missile, and the screen shake.
//
// The work is split: fx/core.js decides what to make (pools, recipes, how much), fx/gpu.js draws it. Everything that is
// drawn here costs three draw calls in total (decals, particles, markers), however much is going on, and nothing is created while
// the game runs (the pools are allocated once), so a long match never hitches on garbage collection.
import * as THREE from 'three';
import { FxCore } from './fx/core.js';
import { ParticleLayer, createAtlasTexture, createFlashGroup, createUniforms } from './fx/gpu.js';

const TIER = { low: 0, medium: 1, high: 2 };

/** How much the phone can afford, per quality (also on the presets in quality.js: `quality.fx`). */
const FX_BY_TIER = Object.freeze([
  Object.freeze({ particles: 170, decals: 24, density: 0.55 }),
  Object.freeze({ particles: 340, decals: 56, density: 0.8 }),
  Object.freeze({ particles: 640, decals: 140, density: 1 })
]);

export function fxSettings(quality, maxFx = 48) {
  if (quality?.fx) return quality.fx;
  const tier = quality ? (TIER[quality.name] ?? 1) : maxFx >= 80 ? 2 : maxFx >= 48 ? 1 : 0;
  return FX_BY_TIER[tier];
}

export class Effects {
  /**
   * scene: where to draw. camera / renderer: for the sorting, the minimum size of far flashes and the haze (optional: without them
   * the effects still work, just without those). quality: the preset (see quality.js). rnd: () => [0, 1) (tests pass a seeded one).
   */
  constructor({ scene, camera = null, renderer = null, quality = null, maxFx = 48, rnd = Math.random }) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.cfg = fxSettings(quality, maxFx);
    this.tier = quality ? (TIER[quality.name] ?? 1) : this.cfg === FX_BY_TIER[2] ? 2 : this.cfg === FX_BY_TIER[0] ? 0 : 1;
    this.core = new FxCore({ particles: this.cfg.particles, decals: this.cfg.decals, density: this.cfg.density, rnd });
    this.texture = createAtlasTexture(this.tier);
    this.uniforms = createUniforms(this.texture);
    this.layers = {
      decals: new ParticleLayer({ capacity: this.cfg.decals, uniforms: this.uniforms, name: 'fx-decals', renderOrder: 19, sorted: false, polygonOffset: true }),
      particles: new ParticleLayer({ capacity: this.cfg.particles, uniforms: this.uniforms, name: 'fx-particles', renderOrder: 20 }),
      overlay: new ParticleLayer({ capacity: 24, uniforms: this.uniforms, name: 'fx-markers', renderOrder: 21, sorted: false, depthTest: false })
    };
    for (const layer of Object.values(this.layers)) scene.add(layer.mesh);
    this.shakeAmp = 0;
    this.timeScale = 1; // 0 freezes the effects (for pictures); step(dt) then moves them by hand
    this.view = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1 };
    this.p = new THREE.Vector3();
    this.d = new THREE.Vector3();
    this.size = new THREE.Vector2();
    this.syncFog();
  }

  // ------------------------------------------------------------------ what happens
  /** A bullet's tracer. `weapon` is the arsenal entry (or null). */
  tracer(origin, end, weapon = null) {
    this.core.tracer(origin, end, weapon);
  }

  /** The flash at the muzzle of a soldier or a vehicle weapon. pos: the muzzle, dir: unit vector the weapon points along. */
  muzzleFlash(pos, dir, weapon = null, category = null, partsOnly = false) {
    this.core.muzzleFlash(pos, dir, weapon, category, partsOnly);
  }

  /** A spent casing thrown out (pos: the ejection port, out: unit vector it leaves along). */
  casing(pos, out, speed) {
    this.core.casing(pos, out, speed);
  }

  /** A bullet hit something at `point`. kind: 'player' | 'drone' | anything else for the world. opts: { origin, weapon }. */
  impact(point, kind = 'world', opts = null) {
    return this.core.impact(point, kind, opts?.origin ?? null, opts?.weapon ?? null);
  }

  explosion(e) {
    this.core.explosion(e);
  }

  /** Smoke grenade: a cloud that lasts `ms`. */
  smoke(e) {
    this.core.smoke(e);
  }

  /** Red warning ring on the ground where a missile will land. */
  missileMarker(m) {
    this.core.missileMarker(m);
  }

  /** The missile landed (or was cancelled): remove its ring. */
  clearMissileMarkerAt(x, z) {
    this.core.clearMissileMarkerAt(x, z);
  }

  /** A rocket or missile (id) is at (x, y, z) now: it leaves its smoke trail behind. */
  trail(id, kind, x, y, z) {
    this.core.trail(id, kind, x, y, z);
  }

  /** The smoke of a landed supply crate (call every frame while it lies there). */
  flare(id, x, y, z) {
    this.core.flare(id, x, y, z);
  }

  /** A muzzle flash that sits on a weapon in your hands (see gpu.js). `own` collects what the owner must dispose. */
  createFlash(own) {
    return createFlashGroup(this.texture, own);
  }

  // ------------------------------------------------------------------ shake
  shake(amount) {
    this.shakeAmp = Math.min(1, this.shakeAmp + amount);
  }

  shakeOffset() {
    const a = this.shakeAmp;
    if (a < 0.005) return { x: 0, y: 0, roll: 0 };
    return { x: (Math.random() - 0.5) * a * 0.14, y: (Math.random() - 0.5) * a * 0.14, roll: (Math.random() - 0.5) * a * 0.06 };
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    this.shakeAmp = this.shakeAmp < 0.005 ? 0 : this.shakeAmp * Math.exp(-dt * 5);
    this.step(dt * this.timeScale);
  }

  /** Moves the effects on by dt seconds and draws them (update() does this every frame). */
  step(dt) {
    this.core.update(dt);
    this.draw();
  }

  syncFog() {
    const fog = this.scene.fog;
    if (!fog) return;
    const rgb = { r: 0, g: 0, b: 0 };
    fog.color.getRGB(rgb, this.renderer?.outputColorSpace ?? THREE.SRGBColorSpace);
    this.uniforms.uFogColor.value.set(rgb.r, rgb.g, rgb.b);
    this.uniforms.uFogDensity.value = fog.density ?? 0.002;
  }

  draw() {
    const cam = this.camera;
    if (cam) {
      cam.updateMatrixWorld();
      cam.getWorldPosition(this.p);
      cam.getWorldDirection(this.d);
      const v = this.view;
      v.x = this.p.x; v.y = this.p.y; v.z = this.p.z;
      v.fx = this.d.x; v.fy = this.d.y; v.fz = this.d.z;
      this.core.setCamera(v.x, v.y, v.z);
      const h = this.renderer ? this.renderer.getDrawingBufferSize(this.size).y : 720;
      this.uniforms.uPx.value = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / Math.max(1, h);
    }
    this.layers.decals.update(this.core.decalSim, this.view);
    this.layers.particles.update(this.core.sim, this.view);
    this.layers.overlay.update(this.core.overlaySim, this.view);
  }

  /** For the tests and the statistics: how many particles and decals are alive now. */
  stats() {
    return { particles: this.core.sim.count, decals: this.core.decalSim.count, markers: this.core.overlaySim.count, dropped: this.core.sim.dropped };
  }

  dispose() {
    for (const layer of Object.values(this.layers)) {
      this.scene.remove(layer.mesh);
      layer.dispose();
    }
    this.texture.dispose();
    this.core.clear();
  }
}
