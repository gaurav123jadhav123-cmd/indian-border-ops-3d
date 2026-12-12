// A small model-building kit: boxes, cylinders, spheres, rounded boxes, lathe (spinning a profile),
// extrusions of any 2D outline and tubes along a path, as plain arrays, merged into ONE buffer
// geometry (one draw call) with a colour per part baked in as vertex colours.
//
// It is pure maths: the vertex data can be built, tested and even drawn without any 3D engine.
// Only `toBufferGeometry` / `toMesh` touch three.js, and only through `new THREE.BufferGeometry()`,
// `setAttribute` and `new THREE.BufferAttribute()`.
//
// A part is { shape, args, pos, rot, scale, color, uvScale, uvOffset }:
//   shape   'box' (w, h, d) | 'cyl' / 'cylinder' (rTop, rBottom, h, segments, capped) | 'cone' (r, h, segments)
//           | 'sphere' (r, wSeg, hSeg) | 'rbox' (w, h, d, radius, segments) rounded box
//           | 'lathe' (profile [[r, y], ...], segments, { crease }) a profile spun round the Y axis (repeat the
//             first point at the end for a closed cross-section such as a tyre)
//           | 'extrude' (outline [[x, y], ...], depth, { crease }) an outline pulled along Z (centred on 0)
//           | 'tube' (path [[x, y, z], ...], radius, segments, { closed, caps }) a pipe along a path
//           | 'grid' (w, d, nx, nz, heightFn(x, z)) a height field patch
//   pos     [x, y, z] metres;   rot [rx, ry, rz] Euler XYZ radians (like three.js);   scale [sx, sy, sz]
//   color   hex number written the usual sRGB way (it ends up in the vertex colours, which multiply
//           with any texture on the material)
//   uvScale number or [su, sv] and uvOffset [u, v]: texture coordinates are in METRES (a 2 m long wall
//           has u from 0 to 2), so a texture with `repeat` 1/size tiles at a constant density; these two
//           stretch or shift them per part. Shapes are built at their real size: give the real size in
//           `args` and keep `scale` for small tweaks (UVs are not scaled by `scale`).
//   uvMode  'box' replaces the shape's own UVs by a projection along each triangle's strongest axis, measured in
//           metres in the frame of the merged model (x/y on front and back, z/y on the ends, x/z on top; `pos` counts,
//           `rot` only decides which faces face which way): a texture then runs on seamlessly across stacked parts.
//           Give neighbours different `uvOffset`s to break that up. `uvTopScale` stretches v on top/bottom faces only.
//
// Winding is counter-clockwise seen from outside and normals point outward (the three.js default).
// Shapes are built around the origin (a cylinder stands along Y, an extrusion lies along Z).

const TAU = Math.PI * 2;

/** sRGB 0..255 -> linear 0..1 (vertex colours are read as linear by three.js). */
const toLinear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

export function hexToLinear(hex) {
  return [toLinear((hex >> 16) & 255), toLinear((hex >> 8) & 255), toLinear(hex & 255)];
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Texture coordinates (metres) for a triangle without its own: projected along the normal's strongest axis,
 *  oriented so that "right" and "up" read correctly seen from outside. */
function planarUV(p, n) {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ax >= ay && ax >= az) return n[0] > 0 ? [-p[2], p[1]] : [p[2], p[1]];
  if (ay >= az) return n[1] > 0 ? [p[0], -p[2]] : [p[0], p[2]];
  return n[2] > 0 ? [p[0], p[1]] : [-p[0], p[1]];
}

/** A growing list of triangles: positions, normals and texture coordinates, non-indexed. */
class Soup {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
  }

  /** A triangle with a normal per corner (smooth shading) and optional texture coordinates. */
  smooth(a, b, c, na, nb, nc, ua, ub, uc) {
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.n.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
    if (!ua) {
      const fn = norm([na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]]);
      ua = planarUV(a, fn);
      ub = planarUV(b, fn);
      uc = planarUV(c, fn);
    }
    this.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  }

  /** A flat triangle. */
  tri(a, b, c, n, ua, ub, uc) {
    this.smooth(a, b, c, n, n, n, ua, ub, uc);
  }

  /** A flat quad a-b-c-d (counter-clockwise seen from outside). Texture: u along a->b, v along a->d, in metres. */
  quad(a, b, c, d, n) {
    const lu = len(sub(b, a));
    const lv = len(sub(d, a));
    this.tri(a, b, c, n, [0, 0], [lu, 0], [lu, lv]);
    this.tri(a, c, d, n, [0, 0], [lu, lv], [0, lv]);
  }

  /** A smooth quad with a normal and texture coordinate per corner (a-b-c-d counter-clockwise from outside). */
  smoothQuad(a, b, c, d, na, nb, nc, nd, ua, ub, uc, ud) {
    this.smooth(a, b, c, na, nb, nc, ua, ub, uc);
    this.smooth(a, c, d, na, nc, nd, ua, uc, ud);
  }
}

export function box(w = 1, h = 1, d = 1) {
  const x = w / 2;
  const y = h / 2;
  const z = d / 2;
  const s = new Soup();
  s.quad([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], [1, 0, 0]);       // +x
  s.quad([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], [-1, 0, 0]);  // -x
  s.quad([-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], [0, 1, 0]);       // +y
  s.quad([-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], [0, -1, 0]);  // -y
  s.quad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], [0, 0, 1]);       // +z
  s.quad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], [0, 0, -1]);  // -z
  return s;
}

export function cylinder(rTop = 1, rBottom = 1, h = 1, segments = 12, capped = true) {
  const s = new Soup();
  const seg = Math.max(3, Math.floor(segments));
  const yT = h / 2;
  const yB = -h / 2;
  const slope = (rBottom - rTop) / (h || 1); // side normals lean with the taper
  const rMid = (rTop + rBottom) / 2;
  const ring = (i) => {
    const a = (i / seg) * TAU;
    return { c: Math.cos(a), s: Math.sin(a), u: (i / seg) * TAU * rMid };
  };
  const side = (r) => {
    const l = Math.hypot(1, slope) || 1;
    return [r.c / l, slope / l, r.s / l];
  };
  for (let i = 0; i < seg; i++) {
    const a = ring(i);
    const b = ring(i + 1);
    const pa = [rTop * a.c, yT, rTop * a.s];
    const pb = [rTop * b.c, yT, rTop * b.s];
    const qa = [rBottom * a.c, yB, rBottom * a.s];
    const qb = [rBottom * b.c, yB, rBottom * b.s];
    // seen from outside the angle grows to the LEFT, so the quad runs qb (bottom left), qa, pa, pb
    s.smoothQuad(qb, qa, pa, pb, side(b), side(a), side(a), side(b), [b.u, 0], [a.u, 0], [a.u, h], [b.u, h]);
    if (capped) {
      if (rTop > 0) s.tri([0, yT, 0], pb, pa, [0, 1, 0], [0, 0], [pb[0], -pb[2]], [pa[0], -pa[2]]);
      if (rBottom > 0) s.tri([0, yB, 0], qa, qb, [0, -1, 0], [0, 0], [qa[0], qa[2]], [qb[0], qb[2]]);
    }
  }
  return s;
}

export const cone = (r = 1, h = 1, segments = 10) => cylinder(0, r, h, segments, true);

export function sphere(r = 1, wSeg = 10, hSeg = 8) {
  const s = new Soup();
  const w = Math.max(3, Math.floor(wSeg));
  const h = Math.max(2, Math.floor(hSeg));
  const at = (iu, iv) => {
    const u = (iu / w) * TAU;
    const v = (iv / h) * Math.PI;
    const nx = Math.cos(u) * Math.sin(v);
    const ny = Math.cos(v);
    const nz = Math.sin(u) * Math.sin(v);
    return { p: [r * nx, r * ny, r * nz], n: [nx, ny, nz], uv: [(iu / w) * TAU * r, (1 - iv / h) * Math.PI * r] };
  };
  for (let iv = 0; iv < h; iv++) {
    for (let iu = 0; iu < w; iu++) {
      // seen from outside: angle grows to the left and iv grows downward
      const a = at(iu, iv);         // top right
      const b = at(iu + 1, iv);     // top left
      const c = at(iu + 1, iv + 1); // bottom left
      const d = at(iu, iv + 1);     // bottom right
      if (iv < h - 1) s.smooth(c.p, d.p, a.p, c.n, d.n, a.n, c.uv, d.uv, a.uv);
      if (iv > 0) s.smooth(c.p, a.p, b.p, c.n, a.n, b.n, c.uv, a.uv, b.uv);
    }
  }
  return s;
}

/**
 * A box with rounded edges and corners (radius `r`, `seg` steps per rounded edge). The outline is exactly
 * w x h x d. Good for sandbags, concrete, vehicle panels, pouches: nothing in the real world has sharp edges.
 */
export function roundedBox(w = 1, h = 1, d = 1, r = 0.05, seg = 2) {
  const s = new Soup();
  const half = [w / 2, h / 2, d / 2];
  const rad = Math.max(1e-4, Math.min(r, Math.min(...half) - 1e-4));
  const n = Math.max(1, Math.floor(seg));
  const inner = half.map((v) => v - rad);
  // grid lines along one axis of a face, in -1..1: n steps through the rounded band, one flat span, n steps back
  const lines = (axis) => {
    const t = inner[axis] / half[axis];
    const out = [];
    for (let k = 0; k <= n; k++) out.push(-1 + (1 - t) * (k / n));
    for (let k = 0; k <= n; k++) out.push(t + (1 - t) * (k / n));
    return out;
  };
  const vertex = (c) => {
    const o = [c[0] * half[0], c[1] * half[1], c[2] * half[2]];
    const i = o.map((v, k) => Math.max(-inner[k], Math.min(inner[k], v)));
    let nn = sub(o, i);
    if (len(nn) < 1e-9) nn = [0, 0, 0];
    nn = len(nn) < 1e-9 ? null : norm(nn);
    return { i, nn, o };
  };
  // [axis of the normal, sign, axis b, axis c] with b x c = the outward normal
  const faces = [
    [0, 1, 1, 2], [0, -1, 2, 1],
    [1, 1, 2, 0], [1, -1, 0, 2],
    [2, 1, 0, 1], [2, -1, 1, 0]
  ];
  for (const [na, sign, ab, ac] of faces) {
    const lb = lines(ab);
    const lc = lines(ac);
    const grid = lb.map((cb) => lc.map((cc) => {
      const c = [0, 0, 0];
      c[na] = sign;
      c[ab] = cb;
      c[ac] = cc;
      const v = vertex(c);
      const nrm = v.nn ?? (() => { const e = [0, 0, 0]; e[na] = sign; return e; })();
      const p = [v.i[0] + nrm[0] * rad, v.i[1] + nrm[1] * rad, v.i[2] + nrm[2] * rad];
      return { p, n: nrm, uv: [(cb + 1) * half[ab], (cc + 1) * half[ac]] };
    }));
    for (let i = 0; i + 1 < lb.length; i++) {
      for (let j = 0; j + 1 < lc.length; j++) {
        const p00 = grid[i][j];
        const p10 = grid[i + 1][j];
        const p11 = grid[i + 1][j + 1];
        const p01 = grid[i][j + 1];
        if (lb[i + 1] - lb[i] < 1e-9 || lc[j + 1] - lc[j] < 1e-9) continue; // zero-width span (a full sphere)
        s.smoothQuad(p00.p, p10.p, p11.p, p01.p, p00.n, p10.n, p11.n, p01.n, p00.uv, p10.uv, p11.uv, p01.uv);
      }
    }
  }
  return s;
}

/**
 * A profile [[r, y], ...] spun round the Y axis. Walk the profile with the outside of the solid on your
 * right (a cylinder wall goes bottom to top at r > 0; a closed cross-section runs counter-clockwise in
 * the (r, y) plane). Corners sharper than `crease` (default 0.7 = about 45 degrees: the cosine) stay
 * hard, gentler ones are smoothed. Texture: u round the circumference at the widest radius, v along the profile.
 */
export function lathe(profile, segments = 12, { crease = 0.7 } = {}) {
  const s = new Soup();
  const seg = Math.max(3, Math.floor(segments));
  const pts = profile.map((q) => [Math.max(0, q[0]), q[1]]);
  const m = pts.length;
  if (m < 2) return s;
  const rMax = Math.max(...pts.map((q) => q[0]), 1e-6);
  const edgeNormal = (k) => {
    const dr = pts[k + 1][0] - pts[k][0];
    const dy = pts[k + 1][1] - pts[k][1];
    const l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l]; // (radial, up)
  };
  const edges = [];
  const vAt = [0];
  for (let k = 0; k < m - 1; k++) {
    edges.push(edgeNormal(k));
    vAt.push(vAt[k] + Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]));
  }
  // normal of profile point k as seen by edge e (smoothed with the neighbour when the corner is gentle)
  const pointNormal = (k, e) => {
    const own = edges[e];
    const other = e === k ? edges[k - 1] : edges[k];
    if (!other) return own;
    if (own[0] * other[0] + own[1] * other[1] < crease) return own;
    const sum = [own[0] + other[0], own[1] + other[1]];
    const l = Math.hypot(sum[0], sum[1]) || 1;
    return [sum[0] / l, sum[1] / l];
  };
  const at = (i, k, nrm) => {
    const a = (i / seg) * TAU;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    return { p: [pts[k][0] * c, pts[k][1], pts[k][0] * sn], n: [nrm[0] * c, nrm[1], nrm[0] * sn], uv: [(i / seg) * TAU * rMax, vAt[k]] };
  };
  for (let k = 0; k < m - 1; k++) {
    const nLow = pointNormal(k, k);
    const nHigh = pointNormal(k + 1, k);
    const flat = pts[k][0] < 1e-9 && pts[k + 1][0] < 1e-9; // a degenerate edge on the axis
    if (flat) continue;
    for (let i = 0; i < seg; i++) {
      const ll = at(i + 1, k, nLow);
      const lr = at(i, k, nLow);
      const ur = at(i, k + 1, nHigh);
      const ul = at(i + 1, k + 1, nHigh);
      const sameLow = pts[k][0] < 1e-9;
      const sameHigh = pts[k + 1][0] < 1e-9;
      if (sameLow) s.smooth(ll.p, ur.p, ul.p, ll.n, ur.n, ul.n, ll.uv, ur.uv, ul.uv); // fan at the axis
      else if (sameHigh) s.smooth(ll.p, lr.p, ur.p, ll.n, lr.n, ur.n, ll.uv, lr.uv, ur.uv);
      else s.smoothQuad(ll.p, lr.p, ur.p, ul.p, ll.n, lr.n, ur.n, ul.n, ll.uv, lr.uv, ur.uv, ul.uv);
    }
  }
  return s;
}

/** Ear-clipping triangulation of a simple polygon (counter-clockwise [[x, y], ...]) -> [[i, j, k], ...]. */
export function triangulate(poly) {
  const area2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const idx = poly.map((_, i) => i);
  const tris = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 20000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length];
      const i1 = idx[i];
      const i2 = idx[(i + 1) % idx.length];
      const a = poly[i0];
      const b = poly[i1];
      const c = poly[i2];
      if (area2(a, b, c) <= 1e-12) continue; // reflex or flat corner: not an ear
      let ear = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const p = poly[j];
        if (area2(a, b, p) > 1e-12 && area2(b, c, p) > 1e-12 && area2(c, a, p) > 1e-12) { ear = false; break; }
      }
      if (!ear) continue;
      tris.push([i0, i1, i2]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      for (let i = 1; i + 1 < idx.length; i++) tris.push([idx[0], idx[i], idx[i + 1]]); // broken outline: fan it
      return tris;
    }
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

/**
 * A 2D outline [[x, y], ...] (any winding, no repeated first point) pulled along Z from -depth/2 to +depth/2,
 * with both ends capped (`caps: false` leaves them open). Concave outlines work. `crease` is the cosine limit + 1 below which a
 * corner stays hard (2, the default, keeps every corner hard; 1.2 smooths anything gentler than about 78 degrees).
 * Texture: u along the outline, v along Z on the sides; the caps use x and y.
 */
export function extrude(outline, depth = 1, { crease = 2, caps = true } = {}) {
  const s = new Soup();
  let poly = outline.map((q) => [q[0], q[1]]);
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) poly = poly.slice().reverse(); // make it counter-clockwise
  const m = poly.length;
  if (m < 3) return s;
  const zf = depth / 2;
  const zb = -depth / 2;
  const edgeN = [];
  const uAt = [0];
  for (let i = 0; i < m; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % m];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    edgeN.push([dy / l, -dx / l]);
    uAt.push(uAt[i] + l);
  }
  const cornerN = (i, e) => { // normal at outline point i for edge e (smoothed with the neighbour when gentle)
    const own = edgeN[e];
    const other = edgeN[e === i ? (i + m - 1) % m : (i + 1) % m];
    if (own[0] * other[0] + own[1] * other[1] < crease - 1) return own;
    const sum = [own[0] + other[0], own[1] + other[1]];
    const l = Math.hypot(sum[0], sum[1]) || 1;
    return [sum[0] / l, sum[1] / l];
  };
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const a = poly[i];
    const b = poly[j];
    const na = cornerN(i, i);
    const nb = cornerN(j, i);
    s.smoothQuad(
      [a[0], a[1], zb], [b[0], b[1], zb], [b[0], b[1], zf], [a[0], a[1], zf],
      [na[0], na[1], 0], [nb[0], nb[1], 0], [nb[0], nb[1], 0], [na[0], na[1], 0],
      [uAt[i], 0], [uAt[i + 1], 0], [uAt[i + 1], depth], [uAt[i], depth]
    );
  }
  if (!caps) return s; // the ends are hidden (under rails or frames): save the triangles
  for (const [i, j, k] of triangulate(poly)) {
    const a = poly[i];
    const b = poly[j];
    const c = poly[k];
    s.tri([a[0], a[1], zf], [b[0], b[1], zf], [c[0], c[1], zf], [0, 0, 1], [a[0], a[1]], [b[0], b[1]], [c[0], c[1]]);
    s.tri([a[0], a[1], zb], [c[0], c[1], zb], [b[0], b[1], zb], [0, 0, -1], [-a[0], a[1]], [-c[0], c[1]], [-b[0], b[1]]);
  }
  return s;
}

/**
 * A pipe of `radius` along `path` [[x, y, z], ...] (cables, handrails, roll cages, barbed-wire coils, tyres).
 * Open pipes get flat end caps; `closed` joins the last point back to the first (frames then follow the world
 * up axis, so use it for roughly horizontal loops). Texture: u round the pipe, v along it.
 */
export function tube(path, radius = 0.02, segments = 6, { closed = false, caps = true } = {}) {
  const s = new Soup();
  const seg = Math.max(3, Math.floor(segments));
  const n = path.length;
  if (n < 2) return s;
  const tangents = path.map((p, i) => {
    const prev = path[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
    const next = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return norm(sub(next, prev));
  });
  const frames = [];
  let nrm = null;
  for (let i = 0; i < n; i++) {
    const t = tangents[i];
    if (closed) {
      const ref = Math.abs(t[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
      nrm = norm(cross(cross(t, ref), t)); // the part of "up" that is square to the path
    } else if (!nrm) {
      const ref = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      nrm = norm(cross(cross(t, ref), t));
    } else {
      const d = dot(nrm, t);
      nrm = norm([nrm[0] - t[0] * d, nrm[1] - t[1] * d, nrm[2] - t[2] * d]); // parallel transport
    }
    frames.push({ n: nrm, b: cross(t, nrm) });
  }
  const ringAt = (i, j) => {
    const a = (j / seg) * TAU;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const f = frames[i % n];
    const dir = [f.n[0] * c + f.b[0] * sn, f.n[1] * c + f.b[1] * sn, f.n[2] * c + f.b[2] * sn];
    const p = path[i % n];
    return { p: [p[0] + dir[0] * radius, p[1] + dir[1] * radius, p[2] + dir[2] * radius], n: dir };
  };
  const spans = closed ? n : n - 1;
  let run = 0;
  for (let i = 0; i < spans; i++) {
    const step = len(sub(path[(i + 1) % n], path[i]));
    for (let j = 0; j < seg; j++) {
      const a = ringAt(i, j);
      const b = ringAt(i, j + 1);
      const c = ringAt(i + 1, j + 1);
      const d = ringAt(i + 1, j);
      const u0 = (j / seg) * TAU * radius;
      const u1 = ((j + 1) / seg) * TAU * radius;
      s.smoothQuad(a.p, b.p, c.p, d.p, a.n, b.n, c.n, d.n, [u0, run], [u1, run], [u1, run + step], [u0, run + step]);
    }
    run += step;
  }
  if (!closed && caps) {
    const end = (i, flip) => {
      const f = frames[i];
      const t = tangents[i];
      const nn = flip ? [-t[0], -t[1], -t[2]] : t;
      const c = path[i];
      for (let j = 0; j < seg; j++) {
        const a = ringAt(i, j).p;
        const b = ringAt(i, j + 1).p;
        const uv = (p) => [dot(sub(p, c), f.n), dot(sub(p, c), f.b)];
        if (flip) s.tri(c, b, a, nn, [0, 0], uv(b), uv(a));
        else s.tri(c, a, b, nn, [0, 0], uv(a), uv(b));
      }
    };
    end(0, true);
    end(n - 1, false);
  }
  return s;
}

/** A height-field patch w x d centred on the origin: y = heightFn(x, z), smooth normals from the slope. */
export function heightGrid(w = 1, d = 1, nx = 8, nz = 8, heightFn = () => 0) {
  const s = new Soup();
  const cx = Math.max(1, Math.floor(nx));
  const cz = Math.max(1, Math.floor(nz));
  const e = Math.min(w / cx, d / cz) * 0.5;
  const vertex = (i, j) => {
    const x = -w / 2 + (w * i) / cx;
    const z = -d / 2 + (d * j) / cz;
    const dhdx = (heightFn(x + e, z) - heightFn(x - e, z)) / (2 * e);
    const dhdz = (heightFn(x, z + e) - heightFn(x, z - e)) / (2 * e);
    return { p: [x, heightFn(x, z), z], n: norm([-dhdx, 1, -dhdz]), uv: [x + w / 2, z + d / 2] };
  };
  for (let j = 0; j < cz; j++) {
    for (let i = 0; i < cx; i++) {
      const a = vertex(i, j);
      const b = vertex(i + 1, j);
      const c = vertex(i + 1, j + 1);
      const dd = vertex(i, j + 1);
      s.smooth(a.p, dd.p, c.p, a.n, dd.n, c.n, a.uv, dd.uv, c.uv);
      s.smooth(a.p, c.p, b.p, a.n, c.n, b.n, a.uv, c.uv, b.uv);
    }
  }
  return s;
}

const SHAPES = {
  box, cyl: cylinder, cylinder, sphere, cone, rbox: roundedBox, lathe, extrude, tube, grid: heightGrid
};

/** Euler XYZ (three.js order: vectors go through Z first, X last) as a 3x3 matrix, row-major. */
export function rotationMatrix(rx, ry, rz) {
  const a = Math.cos(rx);
  const b = Math.sin(rx);
  const c = Math.cos(ry);
  const d = Math.sin(ry);
  const e = Math.cos(rz);
  const f = Math.sin(rz);
  // R = Rx * Ry * Rz
  return [
    c * e, -c * f, d,
    b * d * e + a * f, -b * d * f + a * e, -b * c,
    -a * d * e + b * f, a * d * f + b * e, a * c
  ];
}

/** The Euler XYZ angles of a row-major rotation matrix (the inverse of rotationMatrix). */
export function eulerFromMatrix(m) {
  const y = Math.asin(Math.max(-1, Math.min(1, m[2])));
  if (Math.abs(m[2]) < 0.9999999) return [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])];
  return [Math.atan2(m[7], m[4]), y, 0];
}

const matMul = (a, b) => {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};

const mul = (m, v) => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
];

/**
 * Build one part (scale, then rotate, then move) and append it to the output arrays.
 * Returns the number of vertices added.
 */
function addPart(out, part) {
  const make = SHAPES[part.shape];
  if (!make) throw new Error(`modelkit: unknown shape "${part.shape}"`);
  const soup = make(...(part.args ?? []));
  const [px, py, pz] = part.pos ?? [0, 0, 0];
  const [rx, ry, rz] = part.rot ?? [0, 0, 0];
  const [sx, sy, sz] = part.scale ?? [1, 1, 1];
  const [su, sv] = Array.isArray(part.uvScale) ? part.uvScale : [part.uvScale ?? 1, part.uvScale ?? 1];
  const [ou, ov] = part.uvOffset ?? [0, 0];
  const m = rotationMatrix(rx, ry, rz);
  const [cr, cg, cb] = hexToLinear(part.color ?? 0xffffff);
  const count = soup.p.length / 3;
  const flip = sx * sy * sz < 0; // a mirroring scale turns triangles inside out: swap two corners back
  const boxUV = part.uvMode === 'box';
  const topScale = part.uvTopScale ?? 1;
  const order = flip ? [0, 2, 1] : [0, 1, 2];
  for (let t = 0; t < count; t += 3) {
    const P = [];
    const N = [];
    for (const o of order) {
      const i = t + o;
      P.push(mul(m, [soup.p[i * 3] * sx, soup.p[i * 3 + 1] * sy, soup.p[i * 3 + 2] * sz]));
      // normals use the inverse-transpose: for a pure scale that is dividing by the scale
      const n = mul(m, [soup.n[i * 3] / (sx || 1), soup.n[i * 3 + 1] / (sy || 1), soup.n[i * 3 + 2] / (sz || 1)]);
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      N.push([n[0] / l, n[1] / l, n[2] / l]);
    }
    let UV = null;
    if (boxUV) {
      // projected along the triangle's own strongest axis, measured where the triangle really sits in the model
      // (rotation and position applied), so a texture runs on across stacked parts; the top faces can be
      // stretched separately (uvTopScale)
      const g = norm(cross(sub(P[1], P[0]), sub(P[2], P[0])));
      const top = Math.abs(g[1]) >= Math.abs(g[0]) && Math.abs(g[1]) >= Math.abs(g[2]);
      UV = P.map((q) => {
        const uv = planarUV([q[0] + px, q[1] + py, q[2] + pz], g);
        return top ? [uv[0], uv[1] * topScale] : uv;
      });
    }
    for (let k = 0; k < 3; k++) {
      const i = t + order[k];
      out.position.push(P[k][0] + px, P[k][1] + py, P[k][2] + pz);
      out.normal.push(N[k][0], N[k][1], N[k][2]);
      out.color.push(cr, cg, cb);
      const u0 = UV ? UV[k][0] : soup.uv[i * 2];
      const v0 = UV ? UV[k][1] : soup.uv[i * 2 + 1];
      out.uv.push(u0 * su + ou, v0 * sv + ov);
    }
  }
  return count;
}

/**
 * Merge parts into typed arrays. `parts` may be flat or nested arrays (nested lists are flattened).
 * Returns { position, normal, color, uv, vertexCount }.
 */
export function merge(parts) {
  const out = { position: [], normal: [], color: [], uv: [] };
  const walk = (list) => {
    for (const part of list) {
      if (!part) continue;
      if (Array.isArray(part)) walk(part);
      else addPart(out, part);
    }
  };
  walk(parts);
  return {
    position: new Float32Array(out.position),
    normal: new Float32Array(out.normal),
    color: new Float32Array(out.color),
    uv: new Float32Array(out.uv),
    vertexCount: out.position.length / 3
  };
}

/** Join several merged results into one. */
export function concat(list) {
  const items = list.filter(Boolean);
  const total = items.reduce((n, d) => n + d.vertexCount, 0);
  const out = {
    position: new Float32Array(total * 3), normal: new Float32Array(total * 3),
    color: new Float32Array(total * 3), uv: new Float32Array(total * 2), vertexCount: total
  };
  let at = 0;
  for (const d of items) {
    out.position.set(d.position, at * 3);
    out.normal.set(d.normal, at * 3);
    out.color.set(d.color, at * 3);
    out.uv.set(d.uv, at * 2);
    at += d.vertexCount;
  }
  return out;
}

/**
 * Change the vertex colours of merged data in place: fn(position, normal, colour) -> [r, g, b] (linear 0..1).
 * The cheap way to bake ambient occlusion (darker near the ground and in corners), dirt, rust streaks and
 * variation into a model without any texture.
 */
export function bakeColor(data, fn) {
  const { position: p, normal: n, color: c } = data;
  for (let i = 0; i < data.vertexCount; i++) {
    const out = fn([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]], [c[i * 3], c[i * 3 + 1], c[i * 3 + 2]]);
    if (out) {
      c[i * 3] = out[0];
      c[i * 3 + 1] = out[1];
      c[i * 3 + 2] = out[2];
    }
  }
  return data;
}

/** Copy of the parts moved and turned as a group (to place a whole sub-model). Rotations compose exactly. */
export function place(parts, { pos = [0, 0, 0], rot = [0, 0, 0] } = {}) {
  const m = rotationMatrix(rot[0], rot[1], rot[2]);
  const flat = [];
  const walk = (list) => {
    for (const p of list) {
      if (!p) continue;
      if (Array.isArray(p)) { walk(p); continue; }
      const moved = mul(m, p.pos ?? [0, 0, 0]);
      const own = rotationMatrix(...(p.rot ?? [0, 0, 0]));
      flat.push({
        ...p,
        pos: [moved[0] + pos[0], moved[1] + pos[1], moved[2] + pos[2]],
        rot: eulerFromMatrix(matMul(m, own))
      });
    }
  };
  walk(parts);
  return flat;
}

/**
 * Mirror the parts across the x = 0 plane (left/right pairs written once). Exact for any shape: an extrusion
 * outline and a tube path are flipped too, the other shapes are symmetric about their own x axis.
 */
export function mirrorX(parts) {
  const out = [];
  const flipShape = (p) => {
    if (p.shape === 'extrude') {
      const outline = p.args[0].map(([x, y]) => [-x, y]);
      return { ...p, args: [outline, ...p.args.slice(1)] };
    }
    if (p.shape === 'tube') return { ...p, args: [p.args[0].map(([x, y, z]) => [-x, y, z]), ...p.args.slice(1)] };
    return p;
  };
  const walk = (list) => {
    for (const p of list) {
      if (!p) continue;
      if (Array.isArray(p)) { walk(p); continue; }
      out.push(p);
      const [x, y, z] = p.pos ?? [0, 0, 0];
      if (Math.abs(x) > 1e-6) {
        const [rx, ry, rz] = p.rot ?? [0, 0, 0];
        out.push({ ...flipShape(p), pos: [-x, y, z], rot: [rx, -ry, -rz] });
      }
    }
  };
  walk(parts);
  return out;
}

/** A cylinder part from point a to point b (frames, struts, barrels, antennas): same options as a part. */
export function strut(a, b, radius = 0.02, { segments = 6, color = 0xffffff, capped = true } = {}) {
  const d = sub(b, a);
  const length = len(d);
  const dir = length > 1e-9 ? [d[0] / length, d[1] / length, d[2] / length] : [0, 1, 0];
  // rotation taking +Y to dir (Rodrigues)
  const axis = cross([0, 1, 0], dir);
  const s = len(axis);
  const c = dir[1];
  let m;
  if (s < 1e-9) m = c > 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, -1, 0, 0, 0, -1];
  else {
    const k = [axis[0] / s, axis[1] / s, axis[2] / s];
    const v = 1 - c;
    m = [
      c + k[0] * k[0] * v, k[0] * k[1] * v - k[2] * s, k[0] * k[2] * v + k[1] * s,
      k[1] * k[0] * v + k[2] * s, c + k[1] * k[1] * v, k[1] * k[2] * v - k[0] * s,
      k[2] * k[0] * v - k[1] * s, k[2] * k[1] * v + k[0] * s, c + k[2] * k[2] * v
    ];
  }
  return {
    shape: 'cyl', args: [radius, radius, length, segments, capped],
    pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], rot: eulerFromMatrix(m), color
  };
}

/** Axis-aligned bounds of merged data: { min: [x, y, z], max: [x, y, z] }. */
export function bounds(data) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const p = data.position;
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[i + k]);
      max[k] = Math.max(max[k], p[i + k]);
    }
  }
  return { min, max };
}

// ----------------------------------------------------------------------------- three.js side
export function toBufferGeometry(THREE, data) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(data.color, 3));
  if (data.uv) geo.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
  return geo;
}

/** A mesh from merged data. `material` should have vertexColors: true. */
export function toMesh(THREE, data, material) {
  return new THREE.Mesh(toBufferGeometry(THREE, data), material);
}
