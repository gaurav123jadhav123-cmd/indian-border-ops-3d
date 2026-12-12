// Concrete Jersey barriers: the sloped "New Jersey" profile (a short steep foot, a break, then a nearly upright face), cast in
// 3 m lengths, with two steel lifting loops on top. Some are painted in red and white bands. One indexed mesh per site, drawn
// with the concrete material (concrete texture x vertex colour = paint, baked darkness near the ground).
import { Shell, linear } from './shell.js';
import { hash2 } from './pixels.js';

// Right half of the profile, (half width, height) going up, for a 0.6 m x 0.9 m barrier; the first point is the buried foot.
const PROFILE = [[0.30, -0.28], [0.30, 0.09], [0.185, 0.27], [0.100, 0.86], [0.078, 0.90]];
const BASE = { wid: 0.6, hgt: 0.9 };
const STRIPE = 0.5; // metres of one painted band

const CONCRETE = [0.95, 0.95, 0.94];
const PAINT = { white: linear([208, 205, 196]), red: linear([158, 40, 32]) };
const STEEL = linear([58, 60, 62]);

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Baked darkness by height: the buried foot and the dirty lower part are darker. */
const light = (y) => (y < 0 ? 0.45 : 0.74 + 0.26 * smooth(0, 0.5, y));

/** Is this barrier painted? (about half of them are; decided by the prop id so it is the same on every phone) */
export function barrierStriped(seed) {
  return hash2(seed, 5, 9) > 0.45;
}

/**
 * One barrier as indexed data in the site frame.
 * spec = { x, y, z (site frame, y = ground level at the barrier), len, wid, hgt, axis: 'x' | 'z', seed }
 * detail: 'far' (no lifting loops) | 'mid' | 'high'.
 */
export function barrierData(spec, detail = 'mid') {
  const { len, axis, seed } = spec;
  const kw = (spec.wid ?? BASE.wid) / BASE.wid;
  const kh = (spec.hgt ?? BASE.hgt) / BASE.hgt;
  const prof = PROFILE.map(([w, y]) => [w * kw, y >= 0 ? y * kh : y]);
  const sh = new Shell({ x: spec.x, y: spec.y, z: spec.z, axis });
  const half = len / 2;
  const painted = barrierStriped(seed); // the bands are drawn at every distance, so nothing pops when the level of detail changes

  // arc length along the profile (for the vertical texture coordinate)
  const arc = [0];
  for (let i = 1; i < prof.length; i++) arc.push(arc[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));

  const bandColour = (i) => (i % 2 === 0 ? PAINT.white : PAINT.red);
  for (let i = 0; i < prof.length - 1; i++) {
    const [w0, y0] = prof[i];
    const [w1, y1] = prof[i + 1];
    const l = Math.hypot(w1 - w0, y1 - y0);
    const nz = (y1 - y0) / l;
    const ny = -(w1 - w0) / l;
    const bands = painted && i >= 2 ? Math.max(1, Math.round(len / STRIPE)) : 1;
    const s0 = light(y0);
    const s1 = light(y1);
    for (let b = 0; b < bands; b++) {
      const xa = -half + (len * b) / bands;
      const xb = -half + (len * (b + 1)) / bands;
      const rgb = painted && i >= 2 ? bandColour(b) : CONCRETE;
      // +z side, then -z side
      sh.quad([xa, y0, w0], [xb, y0, w0], [xb, y1, w1], [xa, y1, w1], [0, ny, nz], rgb,
        [[xa + half, arc[i]], [xb + half, arc[i]], [xb + half, arc[i + 1]], [xa + half, arc[i + 1]]], [s0, s0, s1, s1]);
      sh.quad([xb, y0, -w0], [xa, y0, -w0], [xa, y1, -w1], [xb, y1, -w1], [0, ny, -nz], rgb,
        [[half - xb, arc[i]], [half - xa, arc[i]], [half - xa, arc[i + 1]], [half - xb, arc[i + 1]]], [s0, s0, s1, s1]);
    }
  }
  // top face
  {
    const [wt, yt] = prof[prof.length - 1];
    const bands = painted ? Math.max(1, Math.round(len / STRIPE)) : 1;
    for (let b = 0; b < bands; b++) {
      const xa = -half + (len * b) / bands;
      const xb = -half + (len * (b + 1)) / bands;
      const rgb = painted ? bandColour(b) : CONCRETE;
      sh.quad([xa, yt, wt], [xb, yt, wt], [xb, yt, -wt], [xa, yt, -wt], [0, 1, 0], rgb,
        [[xa + half, wt], [xb + half, wt], [xb + half, -wt], [xa + half, -wt]], [1, 1, 1, 1]);
    }
  }
  // the two end faces: the whole profile as one polygon (not convex: the profile has a break), drawn as a fan around a point
  // inside it (the polygon can be seen in full from the middle of the lower slope)
  const poly = [...prof.map(([w, y]) => [w, y]), ...prof.map(([w, y]) => [-w, y]).reverse()];
  const hub = 0.27 * kh;
  for (const e of [-1, 1]) {
    const centre = sh.vertex(e * half, hub, 0, e, 0, 0, CONCRETE, 0.3 + (e > 0 ? 0.7 : 0), hub + 0.28, light(hub));
    const first = sh.p.length / 3;
    for (const [w, y] of poly) {
      const z = e < 0 ? w : -w;
      sh.vertex(e * half, y, z, e, 0, 0, CONCRETE, w + 0.3 + (e > 0 ? 0.7 : 0), y + 0.28, light(y));
    }
    for (let i = 0; i < poly.length; i++) sh.idx.push(centre, first + i, first + ((i + 1) % poly.length));
  }

  // lifting loops (two on top, a little in from each end)
  if (detail !== 'far') {
    const top = prof[prof.length - 1][1];
    for (const xc of [-half + 0.55, half - 0.55]) {
      for (const xl of [xc - 0.06, xc + 0.06]) sh.box(xl - 0.015, top - 0.02, -0.015, xl + 0.015, top + 0.09, 0.015, STEEL, { origin: [half, 0] });
      sh.box(xc - 0.075, top + 0.07, -0.015, xc + 0.075, top + 0.1, 0.015, STEEL, { origin: [half, 0] });
    }
  }
  return sh.data();
}
