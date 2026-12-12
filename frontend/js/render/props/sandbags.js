// Sandbag walls. A wall fills its collision box (len x wid x hgt) to within about 2 cm, so what you see is what stops
// bullets. Two levels of detail share one look:
//   far   a scalloped cross-section pulled along the wall (a few hundred triangles); the bags themselves come from the
//         bag atlas (colour, creases, bulges as a normal map). This is all a low-end phone ever draws.
//   near  (added further down) every bag as real geometry, with the weave texture on top.
// Everything is built in the frame of its cover site (x, z from the site centre, y from the site's ground level).
import { clamp01, smoothstep, mix } from '../proctex.js';
import { BAG, hash2, vnoise, bagLayout, bagCellColour } from './pixels.js';
import { Shell, linear } from './shell.js';

// vertex colours are multiplied by the weave texture (mean 0.8 in sRGB = 0.6 linear): lift them back to the atlas brightness
const BRIGHT = 1.6;
const FOOT = 0.35; // how far a wall reaches below ground, so no gap shows where the drawn terrain dips

/**
 * Cross-section of a wall (x across, y up) with eight rounded courses on both faces; y runs from -foot to hgt.
 * The bulge reaches 1 cm beyond the collision box, the creases between courses sit 2.8 cm inside it.
 */
export function wallProfile(wid, hgt, foot = FOOT, courses = 8) {
  const hw = wid / 2;
  const ch = hgt / courses;
  const right = [[hw - 0.03, -foot]];
  for (let k = 0; k < courses; k++) {
    const y0 = k * ch;
    right.push([hw - 0.03, y0]);
    right.push([hw - 0.006, y0 + 0.22 * ch]);
    right.push([hw + 0.01, y0 + 0.5 * ch]);
    right.push([hw + 0.003, y0 + 0.8 * ch]);
  }
  right.push([hw - 0.015, hgt - 0.03]);
  right.push([hw - 0.06, hgt]);
  const left = right.map(([x, y]) => [-x, y]).reverse();
  return [...right, ...left];
}

/**
 * modelkit parts for one wall in the "far" detail. `spec` = { x, z, y (bottom, site frame), len, wid, hgt, axis, seed,
 * foot? }. The part is a box-projected extrusion, so the atlas runs on continuously over the whole face.
 */
export function farWallParts(spec) {
  const { x, z, y = 0, len, wid, hgt, axis, seed = 0, foot = FOOT } = spec;
  const outline = wallProfile(wid, hgt, foot);
  // extrusions run along their own Z: turn them to run along X for axis 'x'
  const rot = axis === 'x' ? [0, Math.PI / 2, 0] : [0, 0, 0];
  // box projection measures u along the wall in the site frame; shift it so that the bag at the wall's left end is the
  // one nearWallData() puts there (front face: atlas coordinate = u0 + len/2 + local x)
  const along = axis === 'x' ? x : z;
  const u0 = wallAtlasStart(seed) + len / 2 - along;
  // walls shorter or taller than 1.25 m still get 8 courses: squeeze the atlas to fit
  const sv = BAG.atlasHeight / hgt;
  return [
    {
      shape: 'extrude', args: [outline, len - 0.02, { crease: 1.2 }], pos: [x, y, z], rot,
      color: 0xffffff, uvMode: 'box', uvTopScale: 0.45, uvScale: [1, sv], uvOffset: [u0, 0]
    }
  ];
}

/** Where on the 4.64 m atlas a wall begins (so different walls show different bags). */
export const wallAtlasStart = (seed) => hash2(seed, 1, 17) * BAG.atlasWidth;

// ---------------------------------------------------------------------------------------------------------------
// near: every bag as real geometry

/**
 * One bag face: a pillow-shaped bump on a grid of nu x nv cells, centred on `c`, spanning w (along U) x h (along V),
 * bulging along N (U x V = N). The border is tucked 3 cm in (it dives under its neighbours), the middle bulges out; the
 * peak sits a little low because filled bags sag. `tint` is a linear colour, `rough` 0..1 how lumpy this bag is.
 */
function emitPatch(shell, { c, U, V, N, w, h, nu, nv, tint, bulge, tuck = 0.024, sag = 0.08, pinch = 0, seed, dustY }) {
  const rows = nv + 1;
  const cols = nu + 1;
  const first = shell.p.length / 3;
  const bump = (s, t) => {
    const a = Math.max(0, 1 - Math.abs(s) ** 2.3);
    const b = Math.max(0, 1 - Math.abs(t + sag) ** 2.3);
    const k = (a * b) ** 0.65;
    return k * (1 - pinch * smoothstep(0.55, 1, Math.abs(s)));
  };
  const disp = (s, t) => -tuck + (tuck + bulge) * bump(s, t);
  const ou = hash2(seed, 5, 41) * 7;
  const ov = hash2(seed, 6, 41) * 7;
  const e = 0.01;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const s = (i / nu) * 2 - 1;
      const t = (j / nv) * 2 - 1;
      // a little in-plane jitter keeps the grid from looking machined (never on the border: neighbours must still meet)
      const inner = Math.abs(s) < 0.999 && Math.abs(t) < 0.999;
      const jx = inner ? (hash2(i + seed, j, 51) - 0.5) * 0.012 : 0;
      const jy = inner ? (hash2(i + seed, j, 52) - 0.5) * 0.012 : 0;
      const u = (s * w) / 2 + jx;
      const v = (t * h) / 2 + jy;
      const d = disp(s, t);
      // slope of the bump in metres per metre -> the normal
      const dsx = (disp(s + e, t) - disp(s - e, t)) / (2 * e * (w / 2));
      const dty = (disp(s, t + e) - disp(s, t - e)) / (2 * e * (h / 2));
      let nx = -dsx;
      let ny = -dty;
      let nz = 1;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl; ny /= nl; nz /= nl;
      const px = c[0] + U[0] * u + V[0] * v + N[0] * d;
      const py = c[1] + U[1] * u + V[1] * v + N[1] * d;
      const pz = c[2] + U[2] * u + V[2] * v + N[2] * d;
      const wx = U[0] * nx + V[0] * ny + N[0] * nz;
      const wy = U[1] * nx + V[1] * ny + N[1] * nz;
      const wz = U[2] * nx + V[2] * ny + N[2] * nz;
      // baked ambient occlusion: the tucked border is dark, the crown light; dust and splashes near the ground
      const bp = bump(s, t);
      let shade = 0.64 + 0.36 * smoothstep(0.0, 0.6, bp);
      let r = tint[0];
      let g = tint[1];
      let b = tint[2];
      const dust = clamp01(1 - py / 0.34);
      const dd = dust * dust * (0.3 + 0.7 * vnoise(px * 5 + ou, pz * 5 + ov, 64, 64, seed));
      r = mix(r, 0.34, dd * 0.7); g = mix(g, 0.26, dd * 0.7); b = mix(b, 0.15, dd * 0.7);
      shade *= 0.93 + 0.14 * hash2(i + seed * 3, j, 53);
      shell.vertex(px, py, pz, wx, wy, wz, [r * shade * BRIGHT, g * shade * BRIGHT, b * shade * BRIGHT],
        px * Math.abs(N[2]) + pz * Math.abs(N[0]) * (N[0] > 0 ? -1 : 1) + (Math.abs(N[1]) > 0.5 ? px : 0) + ou,
        py * (Math.abs(N[1]) > 0.5 ? 0 : 1) + (Math.abs(N[1]) > 0.5 ? -pz : 0) + ov);
      void dustY;
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = first + j * cols + i;
      const b = a + 1;
      const d = a + cols + 1;
      const cc = a + cols;
      shell.idx.push(a, b, d, a, d, cc);
    }
  }
}

/** Ring cells of one course that overlap [lo, hi] (atlas metres), clipped; slivers at the ends are merged into their neighbour. */
function cellsInRange(layout, c, phase, lo, hi) {
  const ring = BAG.atlasWidth;
  const { edges, kinds } = layout;
  const out = [];
  for (let turn = -1; turn <= 3; turn++) {
    for (let k = 0; k < kinds.length; k++) {
      const e0 = turn * ring + phase + edges[k];
      const e1 = turn * ring + phase + edges[k + 1];
      if (e1 <= lo || e0 >= hi) continue;
      out.push({ a: Math.max(e0, lo), b: Math.min(e1, hi), k, kind: kinds[k] });
    }
  }
  out.sort((p, q) => p.a - q.a);
  const MIN = 0.16;
  if (out.length > 1 && out[0].b - out[0].a < MIN) { out[1].a = out[0].a; out.shift(); }
  if (out.length > 1 && out[out.length - 1].b - out[out.length - 1].a < MIN) { out[out.length - 2].b = out[out.length - 1].b; out.pop(); }
  return out;
}

/** Grid sizes (cells along, cells across) of the different faces for a level of detail. */
const GRIDS = {
  high: { stretcher: [4, 2], header: [2, 2], top: [3, 3], end: [2, 3] },
  mid: { stretcher: [3, 2], header: [2, 2], top: [2, 2], end: [2, 2] }
};

/**
 * Every bag of one wall as geometry (front and back faces, the top, both ends and a dark core behind them), in the site
 * frame. `spec` is the same as for farWallParts; `detail` is 'high' or 'mid'. The bags are the cells of bagLayout(), so
 * their colours match the atlas the far version uses. Returns { position, normal, color, uv, index, vertexCount }.
 */
export function nearWallData(spec, detail = 'high', layout = bagLayout(5)) {
  const { len: L, wid: W, hgt: H, seed = 0, foot = FOOT } = spec;
  const g = GRIDS[detail] ?? GRIDS.high;
  const shell = new Shell({ x: spec.x, y: spec.y, z: spec.z, axis: spec.axis });
  const scaleY = H / BAG.atlasHeight;
  const ring = BAG.atlasWidth;
  const u0 = wallAtlasStart(seed);
  const along = spec.axis === 'x' ? spec.x : spec.z;
  const B = u0 + L / 2 - 2 * along; // back face: atlas coordinate = B - local x (see farWallParts)
  const x3 = [1, 0, 0];
  const y3 = [0, 1, 0];
  const z3 = [0, 0, 1];
  const neg = (v) => [-v[0], -v[1], -v[2]];
  const shadeLin = (rgb) => linear(rgb);
  const courses = BAG.courses;

  const lo = u0;
  const hi = u0 + L;
  for (let c = 0; c < courses; c++) {
    const y0 = layout.bottoms[c] * scaleY;
    const y1 = layout.bottoms[c + 1] * scaleY;
    const phase = layout.phases[c];
    // ---- front (+z) and back (-z) faces
    for (const face of ['front', 'back']) {
      const cells = face === 'front'
        ? cellsInRange(layout.layouts[c], c, phase, lo, hi)
        : cellsInRange(layout.layouts[c], c, phase, B - L / 2, B + L / 2);
      for (const cell of cells) {
        // local x interval of the cell
        const xa = face === 'front' ? cell.a - u0 - L / 2 : B - cell.b;
        const xb = face === 'front' ? cell.b - u0 - L / 2 : B - cell.a;
        const w = xb - xa;
        const cx = (xa + xb) / 2;
        const ci = ((cell.k % layout.layouts[c].kinds.length) + layout.layouts[c].kinds.length) % layout.layouts[c].kinds.length;
        const tint = shadeLin(bagCellColour(ci, c, 5));
        const rs = hash2(ci + Math.round(cx * 100), c * 7 + (face === 'front' ? 1 : 2), seed);
        const header = cell.kind === 1;
        const [nu, nv] = header ? g.header : g.stretcher;
        emitPatch(shell, {
          c: [cx, (y0 + y1) / 2, face === 'front' ? W / 2 : -W / 2],
          U: face === 'front' ? x3 : neg(x3), V: y3, N: face === 'front' ? z3 : neg(z3),
          w: w * 1.05, h: (y1 - y0) * 1.07, nu, nv, tint,
          bulge: (0.016 + 0.018 * rs) * (header ? 1.15 : 1), pinch: header ? 0 : 0.3, seed: Math.floor(rs * 90000) + c
        });
      }
    }
    // ---- the two ends of the wall
    for (const sgn of [1, -1]) {
      const rs = hash2(c, sgn + 3, seed + 9);
      const tint = shadeLin(bagCellColour(Math.floor(rs * 8), c, 5));
      emitPatch(shell, {
        c: [sgn * L / 2, (y0 + y1) / 2, 0],
        U: sgn > 0 ? neg(z3) : z3, V: y3, N: sgn > 0 ? x3 : neg(x3),
        w: W * 1.02, h: (y1 - y0) * 1.07, nu: g.end[0], nv: g.end[1] > 2 ? 2 : g.end[1], tint,
        bulge: 0.016 + 0.018 * rs, pinch: 0, seed: Math.floor(rs * 90000) + 31 * c
      });
    }
  }
  // ---- the top: the bags of the top course seen from above
  {
    const c = courses - 1;
    const cells = cellsInRange(layout.layouts[c], c, layout.phases[c], lo, hi);
    for (const cell of cells) {
      const xa = cell.a - u0 - L / 2;
      const xb = cell.b - u0 - L / 2;
      const ci = ((cell.k % layout.layouts[c].kinds.length) + layout.layouts[c].kinds.length) % layout.layouts[c].kinds.length;
      const rs = hash2(ci, 77, seed);
      emitPatch(shell, {
        c: [(xa + xb) / 2, H, 0], U: x3, V: neg(z3), N: y3,
        w: (xb - xa) * 1.04, h: W * 1.02, nu: g.top[0], nv: g.top[1], tint: shadeLin(bagCellColour(ci, c, 5)),
        bulge: 0.018 + 0.016 * rs, sag: 0, pinch: 0, seed: Math.floor(rs * 90000) + 5
      });
    }
  }
  // ---- the dark core: whatever shows between the bags is shadowed cloth and sand
  const core = linear([60, 50, 38]);
  const ci = (sx, sy, sz) => [sx, sy, sz];
  const hx = L / 2 - 0.04;
  const hz = W / 2 - 0.04;
  const y0 = -foot;
  const y1 = H - 0.05;
  const quad = (a, b, c, d, n) => {
    const i0 = shell.vertex(a[0], a[1], a[2], n[0], n[1], n[2], core, 0, 0);
    const i1 = shell.vertex(b[0], b[1], b[2], n[0], n[1], n[2], core, 1, 0);
    const i2 = shell.vertex(c[0], c[1], c[2], n[0], n[1], n[2], core, 1, 1);
    const i3 = shell.vertex(d[0], d[1], d[2], n[0], n[1], n[2], core, 0, 1);
    shell.idx.push(i0, i1, i2, i0, i2, i3);
  };
  quad(ci(-hx, y0, hz), ci(hx, y0, hz), ci(hx, y1, hz), ci(-hx, y1, hz), z3);          // +z
  quad(ci(hx, y0, -hz), ci(-hx, y0, -hz), ci(-hx, y1, -hz), ci(hx, y1, -hz), neg(z3)); // -z
  quad(ci(hx, y0, hz), ci(hx, y0, -hz), ci(hx, y1, -hz), ci(hx, y1, hz), x3);          // +x
  quad(ci(-hx, y0, -hz), ci(-hx, y0, hz), ci(-hx, y1, hz), ci(-hx, y1, -hz), neg(x3)); // -x
  quad(ci(-hx, y1, hz), ci(hx, y1, hz), ci(hx, y1, -hz), ci(-hx, y1, -hz), y3);        // +y
  return shell.data();
}
