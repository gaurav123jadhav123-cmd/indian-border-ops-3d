// Graphics presets and the automatic "make it lighter if the phone struggles" logic.
// No 3D engine in here, so it can be tested on its own.

export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    name: 'low', pixelRatio: 1, antialias: false, shadows: false, shadowMapSize: 0,
    terrainStep: 5.5, ringStep: 8, farGrowth: 1.06, anisotropy: 2, groundMapSize: 512, fogDensity: 0.0023, far: 1600, skyRadius: 400, maxFx: 28, nameTags: true,
    // effects (render/effects.js): particles alive at once, bullet holes and scorch marks kept, how much of everything an effect makes
    fx: Object.freeze({ particles: 170, decals: 24, density: 0.55 }),
    exposure: 1.1, envMap: false, clouds: 1, soldierDetail: 0,
    // soldiers: full model up to `near` metres, a simpler one up to `far`, then one mesh; at most `rigs` soldiers in view get the full models
    soldierLod: Object.freeze({ near: 24, far: 24, rigs: 3 })
  }),
  medium: Object.freeze({
    name: 'medium', pixelRatio: 1.5, antialias: false, shadows: true, shadowMapSize: 1024,
    terrainStep: 3.6, ringStep: 6, farGrowth: 1.05, anisotropy: 4, groundMapSize: 512, fogDensity: 0.0021, far: 1600, skyRadius: 500, maxFx: 48, nameTags: true,
    fx: Object.freeze({ particles: 340, decals: 56, density: 0.8 }),
    exposure: 1.0, envMap: true, clouds: 2, soldierDetail: 1,
    soldierLod: Object.freeze({ near: 28, far: 60, rigs: 5 })
  }),
  high: Object.freeze({
    name: 'high', pixelRatio: 2, antialias: true, shadows: true, shadowMapSize: 2048,
    terrainStep: 2.4, ringStep: 5, farGrowth: 1.04, anisotropy: 8, groundMapSize: 1024, fogDensity: 0.0020, far: 1600, skyRadius: 550, maxFx: 80, nameTags: true,
    fx: Object.freeze({ particles: 640, decals: 140, density: 1 }),
    exposure: 1.0, envMap: true, clouds: 2, soldierDetail: 2,
    soldierLod: Object.freeze({ near: 38, far: 100, rigs: 8 })
  })
});

/** Which preset "auto" means on this device. */
export function pickAuto({ isTouch = false, cores = 4, memoryGb = 4 } = {}) {
  if (!isTouch) return 'high';
  if (cores <= 4 || memoryGb <= 3) return 'low';
  return 'medium';
}

export function resolveQuality(setting, deviceInfo) {
  const name = setting && setting !== 'auto' && QUALITY_PRESETS[setting] ? setting : pickAuto(deviceInfo);
  return QUALITY_PRESETS[name];
}

/**
 * Lowers the render resolution (never raises it again) when frames take too long for a while.
 * Feed it the time of every frame in milliseconds; it returns the resolution scale to use (0.55 - 1).
 */
export class AdaptiveScale {
  constructor({ targetMs = 22, min = 0.55, step = 0.1, slowFrames = 45 } = {}) {
    this.targetMs = targetMs;
    this.min = min;
    this.step = step;
    this.slowFrames = slowFrames;
    this.scale = 1;
    this.ema = targetMs;
    this.slow = 0;
    this.changed = false;
  }

  sample(dtMs) {
    this.changed = false;
    if (!(dtMs > 0) || dtMs > 250) return this.scale; // tab switch or a one-off hitch: ignore
    this.ema = this.ema * 0.9 + dtMs * 0.1;
    if (this.ema > this.targetMs * 1.3) this.slow += 1;
    else this.slow = Math.max(0, this.slow - 1);

    if (this.slow >= this.slowFrames && this.scale > this.min) {
      this.scale = Math.max(this.min, Math.round((this.scale - this.step) * 100) / 100);
      this.slow = 0;
      this.ema = this.targetMs; // give the new resolution time to prove itself
      this.changed = true;
    }
    return this.scale;
  }
}

/** Frames per second, averaged over about a second. */
export class FpsMeter {
  constructor() {
    this.frames = 0;
    this.acc = 0;
    this.fps = 0;
  }

  sample(dtMs) {
    this.frames += 1;
    this.acc += dtMs;
    if (this.acc >= 1000) {
      this.fps = Math.round((this.frames * 1000) / this.acc);
      this.frames = 0;
      this.acc = 0;
    }
    return this.fps;
  }
}
