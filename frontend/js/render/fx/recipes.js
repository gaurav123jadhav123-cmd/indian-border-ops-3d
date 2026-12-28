// The effect recipes: what to start for a muzzle flash, a bullet hitting each kind of surface, an explosion, a smoke grenade, a
// rocket's smoke trail, a shell casing. Each one talks to a `ctx` and knows nothing about three.js, so they run in the tests.
//
// ctx = { spawn(spec) -> particle | null, decal(spec), overlay(spec), rnd() -> [0, 1), dens (0.5 .. 1: how much of everything the phone
//         can afford), ground(x, z), normal(x, z), wind: { x, z } }
// `lod` (0 .. 1) is how much of an effect to make, which the caller lowers for far away shots and when many effects are running.
// Colours: rgb(r, g, b, k) takes sRGB 0..1 and a brightness k (above 1 = brighter than white; tone mapping rolls it off).
import { CELL } from './atlas.js';
import { MODE } from './sim.js';

const TAU = Math.PI * 2;
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const rgb = (r, g, b, k = 1) => [lin(r) * k, lin(g) * k, lin(b) * k];

const C = Object.freeze({
  dustEarth: rgb(0.62, 0.52, 0.40),
  dustRock: rgb(0.58, 0.57, 0.55),
  dustConcrete: rgb(0.72, 0.71, 0.68),
  sand: rgb(0.78, 0.67, 0.47),
  snow: rgb(0.97, 0.98, 1.0),
  ice: rgb(0.80, 0.91, 0.99),
  dirt: rgb(0.30, 0.22, 0.15),
  stone: rgb(0.46, 0.45, 0.43),
  concrete: rgb(0.66, 0.65, 0.62),
  concreteDark: rgb(0.38, 0.38, 0.37),
  blood: rgb(0.52, 0.05, 0.05),
  mist: rgb(0.55, 0.07, 0.07),
  plastic: rgb(0.12, 0.12, 0.13),
  smokeBlack: rgb(0.13, 0.12, 0.11),
  smokeGrey: rgb(0.50, 0.50, 0.50),
  smokeWhite: rgb(0.88, 0.89, 0.90),
  brass: rgb(0.88, 0.64, 0.22, 1.5),
  hotWhite: rgb(1.0, 0.93, 0.78, 3.4),
  hotOrange: rgb(1.0, 0.55, 0.15, 2.2),
  ember: rgb(1.0, 0.33, 0.07, 1.4),
  spark: rgb(1.0, 0.74, 0.30, 3.0),
  tracer: rgb(1.0, 0.66, 0.2, 3.4),
  decalConcrete: rgb(0.86, 0.85, 0.82),
  decalSand: rgb(0.42, 0.34, 0.22),
  decalEarth: rgb(0.2, 0.15, 0.1),
  decalRock: rgb(0.74, 0.73, 0.7),
  decalSnow: rgb(0.5, 0.58, 0.68),
  decalSteel: rgb(0.55, 0.56, 0.58),
  scorch: rgb(1, 1, 1)
});
export { C as COLORS };

const R = (ctx, a, b) => a + (b - a) * ctx.rnd();
/** How many of something: k scaled by the density and the lod, rounded at random so that small counts still scale smoothly. */
const count = (ctx, k, lod = 1) => Math.max(0, Math.floor(k * ctx.dens * lod + ctx.rnd()));
const pick = (ctx, list) => list[Math.floor(ctx.rnd() * list.length) % list.length];
const PUFFS = [CELL.puff0, CELL.puff1, CELL.puff2, CELL.puff3];
const DUSTS = [CELL.dust0, CELL.dust1];

/** Two unit vectors perpendicular to the unit vector n. */
function basis(n) {
  const a = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  let tx = n.y * a.z - n.z * a.y;
  let ty = n.z * a.x - n.x * a.z;
  let tz = n.x * a.y - n.y * a.x;
  const l = Math.hypot(tx, ty, tz) || 1;
  tx /= l; ty /= l; tz /= l;
  return { t1: { x: tx, y: ty, z: tz }, t2: { x: n.y * tz - n.z * ty, y: n.z * tx - n.x * tz, z: n.x * ty - n.y * tx } };
}

/** A random unit vector in a cone around n: spread 0 is straight along n, 1 about 60 degrees, 1.5 nearly flat. */
function cone(ctx, n, b, spread) {
  const th = Math.pow(ctx.rnd(), 0.7) * spread * 1.0472;
  const ph = ctx.rnd() * TAU;
  const s = Math.sin(th);
  const c = Math.cos(th);
  const cp = Math.cos(ph) * s;
  const sp = Math.sin(ph) * s;
  return {
    x: n.x * c + b.t1.x * cp + b.t2.x * sp,
    y: n.y * c + b.t1.y * cp + b.t2.y * sp,
    z: n.z * c + b.t1.z * cp + b.t2.z * sp
  };
}

const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A puff of smoke or dust. */
function puff(ctx, o) {
  return ctx.spawn({
    cell: o.cell ?? pick(ctx, o.dust ? DUSTS : PUFFS),
    x: o.x, y: o.y, z: o.z, vx: o.vx ?? 0, vy: o.vy ?? 0, vz: o.vz ?? 0,
    life: o.life, delay: o.delay ?? 0, size: o.size, ease: o.ease ?? 2,
    rot: o.rot ?? R(ctx, -0.5, 0.5), spin: o.spin ?? R(ctx, -0.4, 0.4),
    alpha: o.alpha ?? 0.6, fadeIn: o.fadeIn ?? 0.05, fadeOut: o.fadeOut ?? 0.75,
    c0: o.c0, c1: o.c1 ?? o.c0, add: o.add ?? 0,
    drag: o.drag ?? 1.4, grav: o.grav ?? -0.25, wob: o.wob ?? 0.35, wobF: o.wobF ?? 1.7, ph: ctx.rnd() * TAU,
    important: o.important
  });
}

/** A splinter of dirt, stone, concrete, brass or ice: a small tumbling sprite that falls and bounces. */
function chip(ctx, o) {
  return ctx.spawn({
    cell: CELL.chip, x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz,
    life: o.life, size: o.size, asp: o.asp ?? 0.8, rot: ctx.rnd() * TAU, spin: R(ctx, -16, 16),
    alpha: 1, fadeOut: o.fadeOut ?? 0.3, c0: o.c0, c1: o.c1 ?? o.c0, add: o.add ?? 0,
    grav: o.grav ?? 9.8, drag: o.drag ?? 0.35, bounce: o.bounce ?? 0.3, floor: o.size * 0.4,
    important: o.important
  });
}

/** A hot spark, a droplet or a tracer: a streak along its velocity. */
function streak(ctx, o) {
  return ctx.spawn({
    mode: MODE.streak, cell: CELL.streak, x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz,
    life: o.life, size: o.width ?? 0.03, len: o.len, alpha: o.alpha ?? 1, fadeIn: 0, fadeOut: o.fadeOut ?? 0.6,
    c0: o.c0, c1: o.c1 ?? o.c0, add: o.add ?? 1, grav: o.grav ?? 9.8, drag: o.drag ?? 0.2, kill: o.kill ?? true,
    important: o.important
  });
}

/** How hard a weapon hits, for the size of its impact: 0.7 (pistol) .. 2.4 (anti-materiel rifle). */
export function powerOf(weapon) {
  const d = weapon?.damage ?? 30;
  return Math.min(2.4, Math.max(0.7, 0.5 + d / 60));
}

// ---------------------------------------------------------------------------------------------------------------------------
// Bullet impacts
// ---------------------------------------------------------------------------------------------------------------------------
const GROUND_SURFACES = new Set(['earth', 'rock', 'snow', 'ice']);

/**
 * hit: { surface, x, y, z, nx, ny, nz } from surfaces.js. boost (1 .. 2.2): how much bigger to make everything so that a hit far away
 * (which is a few pixels) can still be seen.
 */
export function impact(ctx, hit, power = 1, lod = 1, boost = 1) {
  if (lod <= 0.05) return;
  const n = { x: hit.nx, y: hit.ny, z: hit.nz };
  const b = basis(n);
  const ground = GROUND_SURFACES.has(hit.surface);
  const at = { x: hit.x + n.x * 0.05, y: hit.y + n.y * 0.05, z: hit.z + n.z * 0.05 };
  const w = ctx.wind;
  const pw = Math.sqrt(power) * boost;
  const dust = (color, size, alpha, rise, life, k, sandy = false) => {
    for (let i = count(ctx, k, lod); i > 0; i--) {
      const v = cone(ctx, n, b, 0.9);
      const sp = R(ctx, 0.5, 1.5) * rise;
      puff(ctx, {
        dust: true, x: at.x, y: at.y, z: at.z, vx: v.x * sp + w.x * 0.3, vy: v.y * sp + 0.3, vz: v.z * sp + w.z * 0.3,
        life: R(ctx, 0.7, 1.0) * life, size: [size[0] * pw, size[1] * pw * R(ctx, 0.8, 1.15)], alpha: alpha * R(ctx, 0.8, 1.1),
        c0: sandy ? mixc(color, C.dustEarth, 0.2) : color, drag: 2.0, grav: -0.25
      });
    }
  };
  const chips = (color, color2, size, speed, k, spread = 1.2, grav = 9.8) => {
    for (let i = count(ctx, k * pw, lod); i > 0; i--) {
      const v = cone(ctx, n, b, spread);
      const sp = R(ctx, 0.45, 1) * speed;
      chip(ctx, {
        x: at.x, y: at.y, z: at.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp,
        life: R(ctx, 0.7, 1.5), size: R(ctx, size[0], size[1]), c0: mixc(color, color2, ctx.rnd()), grav
      });
    }
  };
  const sparks = (k, speed, len = 0.3) => {
    for (let i = count(ctx, k * pw, lod); i > 0; i--) {
      const v = cone(ctx, n, b, 1.25);
      const sp = R(ctx, 0.35, 1) * speed;
      streak(ctx, {
        x: at.x, y: at.y, z: at.z, vx: v.x * sp, vy: v.y * sp + 0.8, vz: v.z * sp, life: R(ctx, 0.25, 0.6),
        len: [len * R(ctx, 0.7, 1.2), len * 0.25], width: 0.022, c0: C.spark, c1: C.ember
      });
    }
  };
  const lift = ground ? 0.06 : 0.012; // the ground mesh runs straight between its lines while the terrain function curves: a mark on the ground floats a little
  const hole = (size, color, life = 150) => ctx.decal({
    x: hit.x + n.x * lift, y: hit.y + n.y * lift, z: hit.z + n.z * lift, nx: n.x, ny: n.y, nz: n.z,
    size: size * R(ctx, 0.85, 1.2), rot: ctx.rnd() * TAU, cell: CELL.hole, c0: color, alpha: 0.95, life
  });

  switch (hit.surface) {
    case 'earth':
      dust(C.dustEarth, [0.34, 1.1], 0.7, 2.0, 1.3, 5.5, true);
      chips(C.dirt, C.dustEarth, [0.05, 0.12], 7, 8);
      hole(0.24 * pw, C.decalEarth, 70);
      break;
    case 'rock':
      dust(C.dustRock, [0.3, 0.95], 0.62, 1.7, 1.15, 4.5);
      chips(C.stone, C.dustRock, [0.045, 0.11], 7.5, 7);
      sparks(2.8, 5.5, 0.26);
      hole(0.18 * pw, C.decalRock, 120);
      break;
    case 'snow':
      dust(C.snow, [0.4, 1.5], 0.78, 1.5, 1.9, 5.5);
      for (let i = count(ctx, 10 * pw, lod); i > 0; i--) { // fine powder thrown up
        const v = cone(ctx, n, b, 1.1);
        const sp = R(ctx, 1.4, 3.8);
        chip(ctx, { x: at.x, y: at.y, z: at.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp, life: R(ctx, 1, 1.9), size: R(ctx, 0.03, 0.065), c0: C.snow, grav: 3.2, drag: 1.1, bounce: 0.05 });
      }
      hole(0.22 * pw, C.decalSnow, 60);
      break;
    case 'ice':
      dust(C.snow, [0.26, 0.85], 0.55, 1.4, 1.05, 3.6);
      chips(C.ice, C.snow, [0.045, 0.11], 7.5, 9, 1.3);
      for (let i = count(ctx, 1, lod); i > 0; i--) { // a glint where it cracked
        ctx.spawn({ cell: CELL.star4, x: at.x, y: at.y, z: at.z, size: [0.4, 0.6], life: 0.1, rot: ctx.rnd() * TAU, c0: rgb(0.85, 0.95, 1, 2.6), add: 1 });
      }
      hole(0.18 * pw, C.decalSnow, 90);
      break;
    case 'concrete':
      dust(C.dustConcrete, [0.34, 1.1], 0.66, 1.6, 1.3, 5);
      chips(C.concrete, C.concreteDark, [0.045, 0.11], 7.5, 8.5);
      sparks(2.2, 5, 0.24);
      hole(0.22 * pw, C.decalConcrete);
      break;
    case 'sandbag':
      dust(C.sand, [0.38, 1.4], 0.74, 1.7, 1.6, 6, true);
      chips(C.sand, C.dustEarth, [0.03, 0.07], 5.2, 13, 1.5, 7);
      hole(0.18 * pw, C.decalSand, 90);
      break;
    case 'steel':
      sparks(9, 9, 0.34);
      for (let i = count(ctx, 1, lod); i > 0; i--) {
        ctx.spawn({ cell: CELL.glow, x: at.x, y: at.y, z: at.z, size: [0.3, 0.6 * pw], life: 0.09, c0: rgb(1, 0.85, 0.55, 2.6), c1: rgb(1, 0.5, 0.2, 1), add: 1, important: true });
        ctx.spawn({ cell: CELL.star4, x: at.x, y: at.y, z: at.z, size: [0.4, 0.55 * pw], life: 0.09, rot: ctx.rnd() * TAU, c0: rgb(1, 0.95, 0.8, 3), add: 1 });
      }
      if (ctx.rnd() < 0.5 * ctx.dens * lod) {
        puff(ctx, { x: at.x, y: at.y, z: at.z, vx: n.x * 0.6 + w.x * 0.3, vy: 0.5, vz: n.z * 0.6 + w.z * 0.3, life: R(ctx, 0.6, 1), size: [0.1, 0.4], alpha: 0.22, c0: C.smokeGrey, drag: 1.5 });
      }
      hole(0.1 * pw, C.decalSteel, 150);
      break;
    case 'flesh': // a red mist and a few drops: the hit marker of the game, so it must be seen; nothing gory
      for (let i = count(ctx, 4, lod); i > 0; i--) {
        const v = cone(ctx, n, b, 0.8);
        const sp = R(ctx, 0.6, 1.8);
        puff(ctx, { x: at.x, y: at.y, z: at.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp, life: R(ctx, 0.5, 0.9), size: [0.14, 0.52 * boost], alpha: 0.62, c0: C.mist, drag: 3, grav: 0.2, fadeOut: 1 });
      }
      for (let i = count(ctx, 9, lod); i > 0; i--) {
        const v = cone(ctx, n, b, 1.1);
        const sp = R(ctx, 1.5, 4.8);
        streak(ctx, { x: at.x, y: at.y, z: at.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp, life: R(ctx, 0.3, 0.65), len: [0.22, 0.08], width: 0.026, c0: C.blood, add: 0, grav: 9.8 });
      }
      break;
    case 'drone':
      sparks(6, 8, 0.28);
      chips(C.plastic, C.smokeGrey, [0.02, 0.05], 6, 3);
      puff(ctx, { x: at.x, y: at.y, z: at.z, vy: 0.8, life: R(ctx, 0.7, 1.1), size: [0.12, 0.5], alpha: 0.35, c0: C.smokeBlack, drag: 1.2 });
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Muzzle flash, tracers, casings
// ---------------------------------------------------------------------------------------------------------------------------
export const FLASH = Object.freeze({
  sidearm: { size: 0.34, jet: 0.40, wisp: 0.20, glow: 0.60 },
  smg: { size: 0.40, jet: 0.50, wisp: 0.25, glow: 0.68 },
  assault: { size: 0.56, jet: 0.72, wisp: 0.35, glow: 0.92 },
  lmg: { size: 0.70, jet: 0.98, wisp: 0.40, glow: 1.12 },
  sniper: { size: 0.86, jet: 1.25, wisp: 0.80, glow: 1.45 },
  launcher: { size: 1.40, jet: 2.20, wisp: 1.00, glow: 2.50 },
  vehicle: { size: 0.78, jet: 1.25, wisp: 0.30, glow: 1.25 }
});

/**
 * The flash that leaves a muzzle at `pos`, pointing along the unit vector `dir`, with the gun smoke and (for the big weapons) the
 * blast of dust. `flash: false` leaves the flash itself out (in first person it sits on the weapon in your hands).
 */
export function muzzleFlash(ctx, pos, dir, category = 'assault', lod = 1, flash = true) {
  const f = FLASH[category] ?? FLASH.assault;
  const s = f.size * R(ctx, 0.85, 1.15);
  if (flash) {
    ctx.spawn({
      cell: ctx.rnd() < 0.5 ? CELL.star4 : CELL.star5, x: pos.x + dir.x * 0.05, y: pos.y + dir.y * 0.05, z: pos.z + dir.z * 0.05,
      size: [s * 0.9, s * 1.3], life: 0.055, rot: ctx.rnd() * TAU, c0: C.hotWhite, c1: C.hotOrange, add: 1, important: true
    });
    ctx.spawn({
      cell: CELL.glow, x: pos.x + dir.x * 0.1, y: pos.y + dir.y * 0.1, z: pos.z + dir.z * 0.1,
      size: [f.glow * 0.7, f.glow], life: 0.07, alpha: 0.5, c0: rgb(1, 0.72, 0.35, 1.7), add: 1, important: true
    });
    ctx.spawn({
      mode: MODE.streak, cell: CELL.jet, x: pos.x + dir.x * f.jet, y: pos.y + dir.y * f.jet, z: pos.z + dir.z * f.jet,
      vx: dir.x, vy: dir.y, vz: dir.z, size: s * 0.55, len: [f.jet, f.jet * 0.8], life: 0.05, alpha: 0.95,
      c0: rgb(1, 0.82, 0.52, 2.6), c1: C.hotOrange, add: 1, important: true
    });
  }
  const w = ctx.wind;
  if (ctx.rnd() < f.wisp * ctx.dens * lod) { // a thread of gun smoke
    puff(ctx, {
      x: pos.x + dir.x * 0.15, y: pos.y + dir.y * 0.15, z: pos.z + dir.z * 0.15,
      vx: dir.x * 1.6 + w.x * 0.4, vy: dir.y * 1.6 + 0.5, vz: dir.z * 1.6 + w.z * 0.4,
      life: R(ctx, 0.8, 1.5), size: [0.08, 0.5 * (0.6 + f.size)], alpha: 0.22, c0: rgb(0.7, 0.72, 0.75), drag: 1.8, fadeIn: 0.03
    });
  }
  const above = pos.y - ctx.ground(pos.x, pos.z);
  if (category === 'sniper' && above < 1.1 && lod > 0.3) { // the blast lifts dust off the ground in front of a prone shooter
    const gx = pos.x + dir.x * 1.8;
    const gz = pos.z + dir.z * 1.8;
    for (let i = count(ctx, 3, lod); i > 0; i--) {
      const a = ctx.rnd() * TAU;
      puff(ctx, { dust: true, x: gx, y: ctx.ground(gx, gz) + 0.1, z: gz, vx: Math.cos(a) * 2.2, vy: 0.4, vz: Math.sin(a) * 2.2, life: R(ctx, 0.8, 1.3), size: [0.4, 1.5], alpha: 0.4, c0: C.dustEarth, drag: 2.4 });
    }
  }
  if (category === 'launcher') { // the back blast: a cone of hot smoke and dust behind the shooter
    const bx = -dir.x;
    const bz = -dir.z;
    for (let i = count(ctx, 7, lod); i > 0; i--) {
      puff(ctx, {
        x: pos.x - dir.x * 0.5, y: pos.y - 0.05, z: pos.z - dir.z * 0.5,
        vx: bx * R(ctx, 5, 12) + R(ctx, -2, 2), vy: R(ctx, 0.3, 1.8), vz: bz * R(ctx, 5, 12) + R(ctx, -2, 2),
        life: R(ctx, 1.2, 2.2), size: [0.4, R(ctx, 1.6, 2.6)], alpha: 0.55, c0: C.smokeGrey, drag: 1.6, grav: -0.3
      });
    }
    if (above < 2.2) {
      for (let i = count(ctx, 5, lod); i > 0; i--) {
        const a = ctx.rnd() * TAU;
        const gx = pos.x - dir.x * 1.2 + Math.cos(a) * 0.6;
        const gz = pos.z - dir.z * 1.2 + Math.sin(a) * 0.6;
        puff(ctx, { dust: true, x: gx, y: ctx.ground(gx, gz) + 0.15, z: gz, vx: Math.cos(a) * 3.4, vy: 0.5, vz: Math.sin(a) * 3.4, life: R(ctx, 1, 1.8), size: [0.5, 2.0], alpha: 0.5, c0: C.dustEarth, drag: 2.2 });
      }
    }
  }
}

/** A bullet's tracer from `from` to `to`: a short bright streak that flies there at `speed` metres per second. */
export function tracer(ctx, from, to, speed = 560, scale = 1) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 3) return;
  const inv = 1 / dist;
  const len = Math.min(5.5, Math.max(2.2, dist * 0.12)) * scale;
  return ctx.spawn({
    mode: MODE.streak, cell: CELL.streak, x: from.x, y: from.y, z: from.z, vx: dx * inv * speed, vy: dy * inv * speed, vz: dz * inv * speed,
    life: dist / speed, size: 0.06, len, rot: 3.8, alpha: 1, fadeOut: 0.0001, c0: C.tracer, add: 1, important: true
  });
}

/** A spent brass casing thrown out of the ejection port: out is the unit vector it leaves along, speed in metres per second. */
export function casing(ctx, pos, out, speed = 3) {
  const s = speed * R(ctx, 0.75, 1.2);
  return ctx.spawn({
    cell: CELL.chip, x: pos.x, y: pos.y, z: pos.z, vx: out.x * s + R(ctx, -0.3, 0.3), vy: out.y * s + R(ctx, 0.5, 1.6), vz: out.z * s + R(ctx, -0.3, 0.3),
    life: R(ctx, 1.8, 2.6), size: 0.05, asp: 0.5, rot: ctx.rnd() * TAU, spin: R(ctx, -26, 26), alpha: 1, fadeOut: 0.25,
    c0: C.brass, grav: 9.8, drag: 0.15, bounce: 0.38, floor: 0.014
  });
}

// ---------------------------------------------------------------------------------------------------------------------------
// Explosions
// ---------------------------------------------------------------------------------------------------------------------------
// Sizes in metres: fire (the largest fireball blob), smoke (the largest smoke puff), dust (how far the dust ring runs), ring (the
// shock ring's final width), scorch (the burnt patch), n (how much stuff flies: 1 = a grenade).
export const BLAST = Object.freeze({
  frag: { fire: 2.9, smoke: 4.2, dust: 7.5, ring: 11, scorch: 4.6, n: 1, rise: 0.6 },
  rocket: { fire: 3.8, smoke: 5.0, dust: 9.5, ring: 13, scorch: 5.6, n: 1.2, rise: 0.8 },
  missile: { fire: 10.5, smoke: 13, dust: 24, ring: 32, scorch: 13, n: 2.2, rise: 1.25 },
  drone: { fire: 2.4, smoke: 3.4, dust: 6, ring: 9, scorch: 3.6, n: 0.8, rise: 0.9 },
  drone_down: { fire: 1.3, smoke: 2.1, dust: 0, ring: 0, scorch: 0, n: 0.4, rise: 0.7 }
});

export function explosion(ctx, { x, y, z, radius = 8, kind = 'frag' }, lod = 1) {
  const B = BLAST[kind] ?? BLAST.frag;
  const scale = Math.min(1.6, Math.max(0.6, radius / (kind === 'missile' ? 15 : 8.5)));
  const g = ctx.ground(x, z);
  const cy = Math.max(y, g + 0.35);
  const air = cy - g > 2.5;
  const w = ctx.wind;
  const fire = B.fire * scale;
  const k = B.n;

  // 1. the flash: a white-hot glow that is gone in a blink
  ctx.spawn({ cell: CELL.glow, x, y: cy + 0.4, z, size: [fire * 0.9, fire * 3.0], ease: 2, life: 0.17, c0: rgb(1, 0.9, 0.7, 3.6), c1: rgb(1, 0.5, 0.15, 1.5), add: 1, important: true });

  // 2. the fireball: blobs that burst outward and up, burn from white-yellow to dark red and cool into smoke
  for (let i = Math.max(3, count(ctx, 6 * k, lod)); i > 0; i--) {
    const a = ctx.rnd() * TAU;
    const up = R(ctx, 0.25, 1);
    const sp = R(ctx, 0.4, 1) * fire * 1.2;
    ctx.spawn({
      cell: CELL.fire, x: x + Math.cos(a) * fire * 0.12, y: cy + fire * 0.12, z: z + Math.sin(a) * fire * 0.12,
      vx: Math.cos(a) * sp * (1 - up * 0.5), vy: sp * up * 1.2 + fire * 0.35, vz: Math.sin(a) * sp * (1 - up * 0.5),
      size: [fire * 0.45, fire * R(ctx, 1.0, 1.5)], ease: 2, life: R(ctx, 0.5, 0.95) * (0.85 + 0.15 * k), rot: ctx.rnd() * TAU, spin: R(ctx, -1.2, 1.2),
      fadeIn: 0.02, fadeOut: 0.7, c0: rgb(1, 0.9, 0.65, 3.0), c1: rgb(0.55, 0.12, 0.03, 0.9), add: [1, 0.4], drag: 2.2, grav: -1.5, important: true
    });
  }

  // 3. the smoke column: dark, rising and spreading, lasting several seconds
  for (let i = Math.max(3, count(ctx, 7 * k, lod)); i > 0; i--) {
    const a = ctx.rnd() * TAU;
    const d = ctx.rnd() * fire * 0.4;
    puff(ctx, {
      x: x + Math.cos(a) * d, y: cy + fire * 0.12, z: z + Math.sin(a) * d,
      vx: w.x * 0.7 + R(ctx, -0.5, 0.5), vy: R(ctx, 1.6, 3.6) * B.rise, vz: w.z * 0.7 + R(ctx, -0.5, 0.5),
      life: R(ctx, 3.2, 5.4) * (0.8 + 0.25 * k), size: [B.smoke * 0.28, B.smoke * R(ctx, 0.7, 1.0)], alpha: 0.78, fadeIn: 0.1, fadeOut: 0.6,
      c0: C.smokeBlack, c1: mixc(C.smokeBlack, C.smokeGrey, 0.8), drag: 0.55, grav: -0.35, delay: R(ctx, 0, 0.3 + 0.35 * k), important: true
    });
  }

  // 4. sparks and glowing bits thrown out
  for (let i = count(ctx, 22 * k, lod); i > 0; i--) {
    const a = ctx.rnd() * TAU;
    const el = R(ctx, 0.15, 1.25);
    const sp = R(ctx, 0.5, 1) * (fire * 1.6 + 4);
    streak(ctx, {
      x, y: cy + 0.3, z, vx: Math.cos(a) * Math.cos(el) * sp, vy: Math.sin(el) * sp + 2, vz: Math.sin(a) * Math.cos(el) * sp,
      life: R(ctx, 0.7, 1.5), len: [0.55, 0.2], width: 0.05, c0: C.spark, c1: C.ember, grav: 9.8, drag: 0.25, important: false
    });
  }

  if (air) return; // an explosion in the air (a drone shot down) throws no dust and burns no ground

  // 5. the shock ring that runs out over the ground, and a faint shell of air around the blast
  if (B.ring > 0) {
    const n = ctx.normal(x, z);
    ctx.spawn({
      mode: MODE.flat, cell: CELL.ring, x, y: g + 0.25, z, vx: n.x, vy: n.y, vz: n.z, size: [B.ring * 0.22, B.ring], ease: 2.4, life: 0.55,
      alpha: 0.6, fadeOut: 0.9, c0: rgb(1, 0.95, 0.85, 1.2), add: 0.7, important: true
    });
    ctx.spawn({ cell: CELL.glow, x, y: cy + 0.3, z, size: [fire * 1.0, B.ring * 0.34], ease: 2, life: 0.22, alpha: 0.18, c0: rgb(1, 0.95, 0.9, 1.3), add: 0.8 });
  }

  // 6. dust rushing outward along the ground
  for (let i = B.dust > 0 ? count(ctx, 11 * k, lod) : 0; i > 0; i--) {
    const a = (i / 11) * TAU + R(ctx, -0.4, 0.4);
    const sp = R(ctx, 0.5, 1) * B.dust * 0.55;
    puff(ctx, {
      dust: true, x: x + Math.cos(a) * fire * 0.25, y: g + 0.35, z: z + Math.sin(a) * fire * 0.25,
      vx: Math.cos(a) * sp, vy: R(ctx, 0.2, 1.2), vz: Math.sin(a) * sp, life: R(ctx, 1.4, 2.6), size: [B.dust * 0.1, B.dust * R(ctx, 0.16, 0.26)],
      alpha: 0.6, c0: C.dustEarth, drag: 2.0, grav: -0.2, important: true
    });
  }

  // 7. clods of earth
  for (let i = B.dust > 0 ? count(ctx, 14 * k, lod) : 0; i > 0; i--) {
    const a = ctx.rnd() * TAU;
    const sp = R(ctx, 0.35, 1) * B.dust * 0.7;
    chip(ctx, {
      x: x + Math.cos(a) * 0.4, y: g + 0.4, z: z + Math.sin(a) * 0.4, vx: Math.cos(a) * sp, vy: R(ctx, 4, 9) * Math.min(1.4, B.rise), vz: Math.sin(a) * sp,
      life: R(ctx, 1.6, 3), size: R(ctx, 0.1, 0.3), c0: C.dirt, c1: mixc(C.dirt, C.dustEarth, 0.5), bounce: 0.28, grav: 11
    });
  }

  // 8. the burnt patch it leaves
  if (B.scorch > 0) {
    const n = ctx.normal(x, z);
    ctx.decal({ x: x + n.x * 0.03, y: g + n.y * 0.03 + 0.04, z: z + n.z * 0.03, nx: n.x, ny: n.y, nz: n.z, size: B.scorch * scale, rot: ctx.rnd() * TAU, cell: CELL.scorch, c0: C.scorch, alpha: 0.9, life: 300 });
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Smoke grenade
// ---------------------------------------------------------------------------------------------------------------------------
/** A smoke grenade's cloud: bursts out with a hiss, thickens over about two seconds, hangs for `ms`, then thins away. */
export function smokeGrenade(ctx, { x, y, z, ms = 9000 }, lod = 1) {
  const life = ms / 1000;
  const g = ctx.ground(x, z);
  const base = Math.max(g, Math.min(y, g + 3));
  const w = ctx.wind;
  const white = (t) => mixc(C.smokeWhite, C.smokeGrey, t);

  // the pop and the first jets
  ctx.spawn({ cell: CELL.glow, x, y: base + 0.3, z, size: [0.6, 3.2], life: 0.18, alpha: 0.8, c0: rgb(1, 1, 1, 1.5), add: 1, important: true });
  for (let i = count(ctx, 8, lod); i > 0; i--) {
    const a = ctx.rnd() * TAU;
    const up = R(ctx, 0.1, 1.2);
    const sp = R(ctx, 4, 9);
    puff(ctx, {
      x, y: base + 0.4, z, vx: Math.cos(a) * sp, vy: up * sp * 0.5, vz: Math.sin(a) * sp, life: R(ctx, 1.4, 2.4), size: [0.5, R(ctx, 2.2, 3.4)],
      alpha: 0.7, c0: C.smokeWhite, drag: 3.2, grav: -0.1, important: true
    });
  }

  // the cloud itself: big soft puffs around the centre that grow in turn, so it swells instead of appearing all at once
  const n = Math.max(10, count(ctx, 24, lod));
  for (let i = 0; i < n; i++) {
    const a = ctx.rnd() * TAU;
    const d = Math.sqrt(ctx.rnd()) * 3.3;
    const delay = R(ctx, 0, 2.2);
    const grow = R(ctx, 4.4, 7.2);
    puff(ctx, {
      x: x + Math.cos(a) * d, y: base + R(ctx, 0.4, 3.4), z: z + Math.sin(a) * d,
      vx: w.x * 0.6 + R(ctx, -0.25, 0.25), vy: R(ctx, -0.05, 0.25), vz: w.z * 0.6 + R(ctx, -0.25, 0.25),
      life: Math.max(2, life - delay + R(ctx, -0.5, 1.8)), delay, size: [R(ctx, 1.2, 2.2), grow], ease: 2.2, alpha: R(ctx, 0.52, 0.7),
      fadeIn: 0.9, fadeOut: 0.25, c0: white(R(ctx, 0, 0.12)), c1: white(R(ctx, 0.15, 0.3)), drag: 0.5, grav: 0, wob: 0.22, wobF: R(ctx, 0.6, 1.2),
      spin: R(ctx, -0.1, 0.1), important: true
    });
  }

  // the hiss: a stream of smaller puffs rising from the canister for the first seconds
  for (let i = count(ctx, 8, lod); i > 0; i--) {
    puff(ctx, {
      x, y: base + 0.5, z, vx: R(ctx, -0.6, 0.6) + w.x * 0.4, vy: R(ctx, 1.4, 2.6), vz: R(ctx, -0.6, 0.6) + w.z * 0.4, delay: R(ctx, 0.2, 3.6),
      life: R(ctx, 2.4, 3.6), size: [0.8, R(ctx, 2.6, 3.6)], alpha: 0.5, c0: C.smokeWhite, drag: 0.8, grav: 0, important: true
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Trails and flares
// ---------------------------------------------------------------------------------------------------------------------------
/** One puff of a rocket's or a missile's exhaust trail at (x, y, z). `dir` is the way it flies (unit vector). */
export function trailPuff(ctx, kind, x, y, z, dir, lod = 1, spacing = 1.3) {
  const big = kind === 'missile';
  const w = ctx.wind;
  const k = 1 / Math.max(0.55, ctx.dens); // on a weak phone there are fewer puffs, so each one starts bigger
  const len = spacing * 1.25;
  // a ribbon: a puff stretched a little along the flight (it is a round puff again once it has grown wide), drifting straight back
  ctx.spawn({
    mode: MODE.streak, cell: pick(ctx, PUFFS), x, y, z,
    vx: -dir.x * 0.8 + w.x * 0.25, vy: -dir.y * 0.8 + 0.12, vz: -dir.z * 0.8 + w.z * 0.25,
    life: big ? R(ctx, 3, 4.5) : R(ctx, 1.8, 2.8), size: big ? [1.4 * k, 4.6] : [0.9 * k, 2.4], len: [len, len * 1.2], ease: 2,
    alpha: 0.72, fadeIn: 0.04, fadeOut: 0.75, c0: rgb(0.96, 0.96, 0.96), c1: rgb(0.74, 0.74, 0.77), drag: 0.9, grav: -0.15, rot: 2
  });
  if (lod > 0.3) { // the hot core of the exhaust
    ctx.spawn({
      cell: CELL.fire, x, y, z, size: big ? [0.8, 1.6] : [0.28, 0.6], life: 0.09, rot: ctx.rnd() * TAU, c0: rgb(1, 0.85, 0.5, 2.8), c1: C.ember, add: 1
    });
  }
}

/** A column of coloured smoke from a landed supply crate (so it can be found from far away). */
export function flare(ctx, x, y, z, color = rgb(0.9, 0.12, 0.1), lod = 1) {
  const w = ctx.wind;
  puff(ctx, {
    x: x + R(ctx, -0.15, 0.15), y, z: z + R(ctx, -0.15, 0.15), vx: w.x * 0.8 + R(ctx, -0.2, 0.2), vy: R(ctx, 1.6, 2.6), vz: w.z * 0.8 + R(ctx, -0.2, 0.2),
    life: R(ctx, 4.5, 6) * (0.7 + 0.3 * lod), size: [0.5, R(ctx, 3, 4.2)], alpha: 0.6, fadeIn: 0.15, fadeOut: 0.55, c0: color, c1: mixc(color, C.smokeGrey, 0.4), drag: 0.4, grav: -0.05, wob: 0.3
  });
}

/** A warning ring on the ground where a missile will land: `outer` pulses, `inner` runs outward again and again. */
export function missileMarker(ctx, { x, z, radius = 15, etaMs = 3000 }) {
  const g = ctx.ground(x, z);
  const n = ctx.normal(x, z);
  const life = etaMs / 1000 + 0.6;
  const common = { mode: MODE.flat, cell: CELL.ring, x, y: g + 0.3, z, vx: n.x, vy: n.y, vz: n.z, life, fadeOut: 0.0001, c0: rgb(0.94, 0.27, 0.27, 1.6), add: 0.25, important: true };
  const outer = ctx.overlay({ ...common, size: radius * 2.05, alpha: 0.9, pulse: 6 });
  const inner = ctx.overlay({ ...common, size: [radius * 0.4, radius * 1.9], alpha: 0.7, ease: 1 });
  return [outer, inner].filter(Boolean);
}
