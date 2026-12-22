// Parts for building real-looking firearms out of modelkit shapes (pure maths, no three.js).
//
// GUN SPACE: metres, the bore axis is y = 0 and x = 0, the muzzle points to -z. `f` ("forward") is the distance in front of the
// trigger (f = 0 at the trigger, negative = towards the shoulder), so a point at forward distance f sits at z = -f. y is up, x is
// the shooter's right. Every helper takes f / y / x in these terms and returns modelkit parts.
//
// Each part carries `mat`, the kind of material it needs, so a weapon can be drawn with a handful of real materials instead of
// one black one:
//   steel   bare, blued or parkerized metal (metalness, sharp highlights)
//   matte   polymer, wood, rubber, cloth, paint (no metal, soft highlights)
//   glass   lenses (clear, reflective)
//   smoke   translucent smoky polymer (the INSAS magazine)
//   clear   almost invisible tinted glass (the window of a reflex sight)
import { strut } from '../modelkit.js';

export const PI = Math.PI;

/** Real finishes as sRGB hex. Nothing is pure black: real "black" steel and polymer are dark grey and catch the light. */
export const FINISH = {
  blued: 0x3a3e42,        // blued steel: very dark, slightly blue
  parkerized: 0x4d4e47,   // manganese phosphate: dark grey-green, flat
  bareSteel: 0x8a8d8e,    // milled, polished or worn steel
  worn: 0x6e7173,         // edge wear
  alloy: 0x484b4f,        // anodised aluminium receiver (Type III, "black")
  alloyLight: 0x4e5258,
  polymer: 0x363839,      // black polymer
  polymerOD: 0x4d5240,    // olive drab polymer
  polymerFDE: 0x9c8660,   // flat dark earth
  rubber: 0x1c1d1e,
  wood: 0x6b4426,
  woodDark: 0x4d2f1a,
  woodLight: 0x86593a,
  brass: 0xb08a3a,
  copper: 0xa05a30,
  lens: 0x1c3a4c,         // coated glass looks blue-green
  lensRed: 0x5a1a1a,
  sling: 0x2f3328,
  glove: 0x3a3b36
};

const sat = (c, k) => {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  return (Math.min(255, Math.round(r * k)) << 16) | (Math.min(255, Math.round(g * k)) << 8) | Math.min(255, Math.round(b * k));
};
export const shade = sat;

/** A side profile [[f, y], ...] pulled across the gun `width` metres wide, centred at x. The workhorse for receivers, stocks, grips. */
export function slab(profile, width, o = {}) {
  return {
    shape: 'extrude', args: [profile, width, { crease: o.crease ?? 2, caps: o.caps ?? true }],
    pos: [o.x ?? 0, o.y ?? 0, o.z ?? 0], rot: [0, PI / 2, 0], color: o.color ?? FINISH.blued, mat: o.mat ?? 'steel'
  };
}

/** An axis-aligned block from f0..f1 (forward), y0..y1, x0..x1. */
export function block(f0, f1, y0, y1, x0, x1, o = {}) {
  return {
    shape: 'box', args: [Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(f1 - f0)],
    pos: [(x0 + x1) / 2, (y0 + y1) / 2, -(f0 + f1) / 2], rot: o.rot ?? [0, 0, 0], color: o.color ?? FINISH.blued, mat: o.mat ?? 'steel'
  };
}

/** A rounded block (soft edges: grips, stocks, polymer). */
export function rblock(f0, f1, y0, y1, x0, x1, r, o = {}) {
  return {
    shape: 'rbox', args: [Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(f1 - f0), r, o.seg ?? 2],
    pos: [(x0 + x1) / 2, (y0 + y1) / 2, -(f0 + f1) / 2], rot: o.rot ?? [0, 0, 0], color: o.color ?? FINISH.polymer, mat: o.mat ?? 'matte'
  };
}

/** A round bar along the bore direction from f0 to f1 at height y, side x. */
export function bar(f0, f1, y, x, r, o = {}) {
  return { ...strut([x, y, -f0], [x, y, -f1], r, { segments: o.seg ?? 10, color: o.color ?? FINISH.blued, capped: true }), mat: o.mat ?? 'steel' };
}

/** A straight round bar between any two points (gun space, z = -f). */
export function link(a, b, r, o = {}) {
  return { ...strut(a, b, r, { segments: o.seg ?? 8, color: o.color ?? FINISH.blued, capped: true }), mat: o.mat ?? 'steel' };
}

/** A body of revolution along the bore: profile [[radius, f], ...] with f increasing towards the muzzle. */
export function turned(profile, x, y, o = {}) {
  return {
    shape: 'lathe', args: [profile, o.seg ?? 14, { crease: o.crease ?? 0.7 }],
    pos: [x, y, 0], rot: [-PI / 2, 0, 0], color: o.color ?? FINISH.blued, mat: o.mat ?? 'steel'
  };
}

/** A cylinder standing upright (a pin, a knob, a turret): radius r from y0 to y1 at (x, f). */
export function post(f, x, y0, y1, r, o = {}) {
  return {
    shape: 'cyl', args: [o.rTop ?? r, r, Math.abs(y1 - y0), o.seg ?? 10, true],
    pos: [x, (y0 + y1) / 2, -f], rot: [0, 0, 0], color: o.color ?? FINISH.blued, mat: o.mat ?? 'steel'
  };
}

/** A cylinder lying across the gun (a pin through the receiver, a thumb screw): along x from x0 to x1 at (f, y). */
export function pin(f, y, x0, x1, r, o = {}) {
  return link([x0, y, -f], [x1, y, -f], r, { seg: o.seg ?? 8, color: o.color, mat: o.mat });
}

/** A sphere or flattened ball (knobs, pommels). */
export function ball(f, y, x, r, o = {}) {
  return { shape: 'sphere', args: [r, o.seg ?? 10, o.seg ?? 8], pos: [x, y, -f], scale: o.scale ?? [1, 1, 1], rot: [0, 0, 0], color: o.color ?? FINISH.blued, mat: o.mat ?? 'steel' };
}

/**
 * A curved side profile (a banana magazine, a curved stock): the centre line goes from a through a bend to b, `t0` thick
 * at a and `t1` at b. Returns a slab. points: [[f, y], ...] describing the centre line.
 */
export function bent(points, t0, t1, width, o = {}) {
  const left = [];
  const right = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    const t = (t0 + (t1 - t0) * (i / (n - 1))) / 2;
    left.push([points[i][0] - dy * t, points[i][1] + dx * t]);
    right.push([points[i][0] + dy * t, points[i][1] - dx * t]);
  }
  return slab([...left, ...right.reverse()], width, o);
}

/** A quadratic curve of `n` points from a to b with the bulge `c` (control point offset). */
export function arc(a, b, c, n = 10) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return pts;
}

/**
 * A Picatinny rail: a base with cross slots, from f0 to f1, top at yTop, `w` wide. The slots are separate teeth, so the rail really
 * catches the light as one does.
 */
export function rail(f0, f1, yTop, o = {}) {
  const w = o.w ?? 0.021;
  const h = o.h ?? 0.009;
  const color = o.color ?? FINISH.alloy;
  const parts = [block(f0, f1, yTop - h, yTop - h * 0.45, -w / 2, w / 2, { color: shade(color, 0.7) })];
  const pitch = 0.01016;
  const count = Math.max(1, Math.floor(Math.abs(f1 - f0) / pitch));
  const sign = f1 >= f0 ? 1 : -1;
  for (let i = 0; i < count; i++) {
    const a = f0 + sign * (i * pitch + 0.0012);
    parts.push(block(a, a + sign * 0.0052, yTop - h * 0.5, yTop, -w / 2, w / 2, { color }));
  }
  return parts;
}

/** A row of dark vent slots on both sides of a handguard (cooling holes): dark slots just proud of the surface. */
export function slots(f0, f1, y, xSide, count, slotLen, slotH, o = {}) {
  const parts = [];
  const step = (f1 - f0) / count;
  for (let i = 0; i < count; i++) {
    const a = f0 + step * (i + 0.5) - slotLen / 2;
    for (const s of o.both === false ? [1] : [-1, 1]) {
      parts.push(block(a, a + slotLen, y - slotH / 2, y + slotH / 2, s * xSide, s * (xSide + 0.0016), { color: o.color ?? 0x0d0e0f, mat: 'matte' }));
    }
  }
  return parts;
}

/** Fine grip texture: shallow horizontal bands across a side (checkering, ribbing, serrations). */
export function bands(f0, f1, y0, y1, x, count, o = {}) {
  const parts = [];
  const step = (y1 - y0) / count;
  for (let i = 0; i < count; i++) {
    const y = y0 + step * (i + 0.5);
    parts.push(block(f0, f1, y - step * 0.22, y + step * 0.22, x, x + (o.depth ?? 0.0012) * (x >= 0 ? 1 : -1), { color: o.color ?? shade(FINISH.rubber, 0.8), mat: 'matte' }));
  }
  return parts;
}

/** Vertical serrations (slide serrations, charging-handle grooves) across f0..f1 at both sides. */
export function serrations(f0, f1, y0, y1, xSide, count, o = {}) {
  const parts = [];
  const step = (f1 - f0) / count;
  for (let i = 0; i < count; i++) {
    const a = f0 + step * (i + 0.28);
    for (const s of [-1, 1]) {
      parts.push(block(a, a + step * 0.42, y0, y1, s * xSide, s * (xSide + 0.0012), { color: o.color ?? 0x15181b }));
    }
  }
  return parts;
}

/**
 * A telescopic sight along the bore: eyepiece at f0 (towards the shooter), objective bell at f1 (towards the target), a turret
 * block on top and side, coated lenses and a sunshade. Returns parts.
 */
export function scope({ f0, f1, y, tube = 0.017, bell = 0.026, objective = 0.034, color = FINISH.alloy, glass = FINISH.lens, turrets = true, x = 0 }) {
  const len = f1 - f0;
  const parts = [];
  const body = [
    [0, f0], [bell * 0.96, f0], [bell * 0.92, f0 + 0.006], [bell * 0.8, f0 + 0.18 * len], [tube, f0 + 0.3 * len],
    [tube, f0 + 0.66 * len], [bell, f0 + 0.74 * len], [objective, f0 + 0.84 * len], [objective, f1], [0, f1]
  ];
  parts.push(turned(body, x, y, { color, mat: 'matte', seg: 16 }));
  parts.push(turned([[objective * 0.93, f1 + 0.0004], [0, f1 + 0.0004]], x, y, { color: glass, mat: 'glass', seg: 16 }));
  parts.push(turned([[0, f0 - 0.0004], [bell * 0.7, f0 - 0.0004]], x, y, { color: glass, mat: 'glass', seg: 16 }));
  parts.push(turned([[objective * 1.0, f1], [objective * 1.07, f1], [objective * 1.07, f1 + 0.014], [objective * 1.0, f1 + 0.014]], x, y, { color: shade(color, 0.6), mat: 'matte', seg: 16 }));
  if (turrets) {
    const mid = f0 + len * 0.48;
    parts.push(post(mid, x, y + tube * 0.5, y + tube + 0.016, 0.0085, { color: shade(color, 1.15), mat: 'matte', seg: 10 }));
    parts.push(post(mid, x, y + tube + 0.014, y + tube + 0.02, 0.0098, { color: shade(color, 0.75), mat: 'matte', seg: 10 }));
    parts.push(link([x + tube * 0.5, y, -mid], [x + tube + 0.016, y, -mid], 0.0085, { color: shade(color, 1.15), mat: 'matte', seg: 10 }));
    parts.push(link([x + tube + 0.014, y, -mid], [x + tube + 0.02, y, -mid], 0.0098, { color: shade(color, 0.75), mat: 'matte', seg: 10 }));
  }
  return parts;
}

/** Two scope rings (mounts) from the scope axis down to a rail at yRail. */
export function scopeRings(fA, fB, y, yRail, tube, color = FINISH.alloy) {
  const parts = [];
  for (const f of [fA, fB]) {
    parts.push(turned([[tube * 0.98, f - 0.012], [tube + 0.008, f - 0.012], [tube + 0.008, f + 0.012], [tube * 0.98, f + 0.012], [tube * 0.98, f - 0.012]], 0, y, { color, mat: 'steel', seg: 14 }));
    parts.push(block(f - 0.012, f + 0.012, yRail, y - tube, -0.014, 0.014, { color }));
    parts.push(pin(f, y - tube - 0.006, 0.012, 0.024, 0.004, { color: shade(color, 1.3) }));
  }
  return parts;
}

/** A flip-up or fixed iron sight pair is built per weapon; this is the shared rear aperture ring (a peep). */
export function peep(f, y, x, r, o = {}) {
  return turned([[r * 1.0, f - 0.004], [r * 1.0 + 0.004, f - 0.004], [r * 1.0 + 0.004, f + 0.004], [r * 1.0, f + 0.004], [r * 1.0, f - 0.004]], x, y, { color: o.color ?? FINISH.blued, mat: 'steel', seg: 12 });
}

/** A muzzle device: a profile of revolution with `ports` cross cuts drawn as dark slits (flash hider, brake). */
export function muzzle(f0, f1, y, x, r, o = {}) {
  const color = o.color ?? FINISH.blued;
  const parts = [];
  const taper = o.taper ?? 0;
  const prof = [[r * 0.82, f0], [r, f0 + 0.004], [r, f1 - 0.005 - taper], [r * (1 - taper * 4), f1 - 0.001], [r * 0.7, f1]];
  parts.push(turned([[0, f0], ...prof, [0, f1]], x, y, { color, seg: o.seg ?? 12 }));
  const n = o.slots ?? 0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * PI;
    const dir = [Math.cos(a), Math.sin(a)];
    const f = f0 + (f1 - f0) * 0.55;
    // a thin dark slot through the device: two flat boxes crossing, each slightly longer than the diameter
    parts.push({
      shape: 'box', args: [r * 2.04, 0.0022, (f1 - f0) * 0.42], pos: [x, y, -f], rot: [0, 0, a], color: 0x0b0c0d, mat: 'matte'
    });
    void dir;
  }
  return parts;
}

/** A small brass cartridge seen in a magazine window or a belt: length along x (across the gun). */
export function round(f, y, x, len = 0.02, r = 0.0045, o = {}) {
  return [
    link([x - len / 2, y, -f], [x + len * 0.18, y, -f], r, { seg: 6, color: FINISH.brass, mat: 'steel' }),
    link([x + len * 0.18, y, -f], [x + len / 2, y, -f], r * 0.62, { seg: 6, color: o.tip ?? FINISH.copper, mat: 'steel' })
  ];
}

/** Subtle baked variation of colour (wear on edges, tone differences) by position: no two guns look cleanly CG. */
export function finishBake(data, seed = 1) {
  const p = data.position;
  const c = data.color;
  const n = data.normal;
  for (let i = 0; i < data.vertexCount; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const z = p[i * 3 + 2];
    // value noise from three sine hashes: cheap, smooth, deterministic
    const t = Math.sin(x * 131.7 + seed * 7.1) * Math.sin(y * 97.3 + seed * 3.3) * Math.sin(z * 53.9 + seed * 5.7);
    const k = 1 + t * 0.10 + (n[i * 3 + 1] > 0.6 ? 0.05 : 0) - (n[i * 3 + 1] < -0.6 ? 0.12 : 0);
    c[i * 3] *= k;
    c[i * 3 + 1] *= k;
    c[i * 3 + 2] *= k;
  }
  return data;
}

/** Wood grain baked into vertex colours: stripes along the barrel direction, bent a little by position. */
export function woodGrain(data, seed = 1) {
  const p = data.position;
  const c = data.color;
  for (let i = 0; i < data.vertexCount; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const z = p[i * 3 + 2];
    const warp = Math.sin(z * 9 + seed) * 0.004 + Math.sin(z * 23 + y * 40) * 0.0012;
    const line = Math.sin((y + warp) * 310 + x * 180 + seed * 2.3);
    const fine = Math.sin((y * 11 + x * 7 + warp * 30) * 61.7);
    const k = 0.9 + 0.1 * line + 0.05 * fine;
    c[i * 3] *= k;
    c[i * 3 + 1] *= k * 0.985;
    c[i * 3 + 2] *= k * 0.955;
  }
  return data;
}
