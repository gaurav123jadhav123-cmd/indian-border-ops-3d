// Ground cover as plain vertex arrays: a tuft of dry grass, a spiky desert shrub and a stone. No 3D engine in here, so it is tested on its own.
//
// Every shape stands on the origin (y up) and is built at its real size in metres; the scene draws thousands of copies of each (instanced),
// every copy with its own place, turn, size and tint. The normals of the plants point mostly UP, so a blade is lit from either side like the
// ground around it (a blade that turned dark on its back would look like a hole). Colours are baked into the vertices: dark at the foot
// (shade among the stems), lighter at the tip.
//
// Result: { position, normal, color (Float32Array, 3 per vertex, colour linear), index (Uint16Array), vertexCount }.
import { mulberry32, smoothstep } from '../proctex.js';
import { hexToLinear } from '../modelkit.js';

const TAU = Math.PI * 2;

const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const mixColor = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A growing list of vertices and triangles. */
class Soup {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.i = [];
  }

  vert(p, n, c) {
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0], n[1], n[2]);
    this.c.push(c[0], c[1], c[2]);
    return this.p.length / 3 - 1;
  }

  tri(a, b, c) {
    this.i.push(a, b, c);
  }

  done() {
    const vertexCount = this.p.length / 3;
    if (vertexCount > 65535) throw new Error(`veg geometry: ${vertexCount} vertices do not fit 16-bit indices`);
    return {
      position: new Float32Array(this.p),
      normal: new Float32Array(this.n),
      color: new Float32Array(this.c),
      index: Uint16Array.from(this.i),
      vertexCount
    };
  }
}

// ----------------------------------------------------------------------------- grass
const GRASS_FOOT = hexToLinear(0x3f321a);
const GRASS_MID = hexToLinear(0x85703a);
const GRASS_TIP = hexToLinear(0xbfae6c);

/**
 * A tussock of tough dry mountain grass: `blades` thin blades that spring from a small patch and lean outward. The first `curved` blades are
 * the tall ones and bend halfway up (five corners, three triangles); the rest are single straight triangles, so a tuft is full for few triangles.
 * `wide` thickens every blade (the far version of a tuft has half the blades, each a little wider).
 */
export function grassClump({ blades = 12, curved = 4, height = 0.5, spread = 0.24, seed = 1, wide = 1 } = {}) {
  const rnd = mulberry32(seed * 7919 + 1);
  const m = new Soup();
  for (let b = 0; b < blades; b++) {
    const around = ((b + rnd() * 0.8) / blades) * TAU;
    const tall = b < curved;
    const r = spread * (tall ? 0.05 + 0.4 * Math.sqrt(rnd()) : 0.12 + 0.88 * Math.sqrt(rnd()));
    const px = Math.cos(around) * r;
    const pz = Math.sin(around) * r;
    const face = around + (rnd() - 0.5) * 0.9; // the way the blade leans
    const ox = Math.cos(face);
    const oz = Math.sin(face);
    const sx = -oz; // across the blade
    const sz = ox;
    const h = height * (tall ? 0.85 + 0.5 * rnd() : 0.45 + 0.5 * rnd());
    const lean = (tall ? 0.18 : 0.1) + (tall ? 0.45 : 0.4) * rnd();
    const w = ((tall ? 0.034 : 0.05) + 0.024 * rnd()) * wide;
    const shade = 0.86 + 0.28 * rnd();
    const paint = (t) => {
      const c = t < 0.5 ? mixColor(GRASS_FOOT, GRASS_MID, t * 2) : mixColor(GRASS_MID, GRASS_TIP, (t - 0.5) * 2);
      return [c[0] * shade, c[1] * shade, c[2] * shade];
    };
    const normal = unit([ox * 0.3, 1, oz * 0.3]);
    const bl = m.vert([px - (sx * w) / 2, 0, pz - (sz * w) / 2], normal, paint(0));
    const br = m.vert([px + (sx * w) / 2, 0, pz + (sz * w) / 2], normal, paint(0));
    if (!tall) {
      const tp = m.vert([px + ox * lean * h + sx * (rnd() - 0.5) * 0.02, h, pz + oz * lean * h + sz * (rnd() - 0.5) * 0.02], normal, paint(1));
      m.tri(bl, br, tp);
      continue;
    }
    const midLean = lean * h * 0.3;
    const mw = w * 0.62;
    const ml = m.vert([px + ox * midLean - (sx * mw) / 2, h * 0.52, pz + oz * midLean - (sz * mw) / 2], normal, paint(0.55));
    const mr = m.vert([px + ox * midLean + (sx * mw) / 2, h * 0.52, pz + oz * midLean + (sz * mw) / 2], normal, paint(0.55));
    // the tip droops: the upper half leans over further than the lower half
    const tp = m.vert([px + ox * lean * h * 1.25 + sx * (rnd() - 0.5) * 0.012, h * 0.95, pz + oz * lean * h * 1.25 + sz * (rnd() - 0.5) * 0.012], normal, paint(1));
    m.tri(bl, br, mr);
    m.tri(bl, mr, ml);
    m.tri(ml, mr, tp);
  }
  return m.done();
}

// ----------------------------------------------------------------------------- shrub
const SHRUB_FOOT = hexToLinear(0x2a2a1a);
const SHRUB_MID = hexToLinear(0x5d6a45);
const SHRUB_TIP = hexToLinear(0x9aa57c);
const SHRUB_DRY = hexToLinear(0x76643a);

/**
 * A low desert shrub (the grey-green kind that grows between the stones up here): `leaves` short, broad, pointed leaves (a diamond each, two
 * triangles) heaped into a rounded mound that is a little wider than it is tall, longest in the middle, a few of them dead and brown.
 */
export function shrubBush({ leaves = 20, radius = 0.45, height = 0.55, seed = 2 } = {}) {
  const rnd = mulberry32(seed * 104729 + 7);
  const m = new Soup();
  for (let k = 0; k < leaves; k++) {
    const beta = ((k + rnd() * 0.9) / leaves) * TAU * 2.399; // golden-angle spread: even all round, whatever the leaf count
    const alpha = 1.05 * Math.sqrt(rnd()) + 0.2; // from nearly straight up toward the sides
    const d = [Math.sin(alpha) * Math.cos(beta), Math.cos(alpha), Math.sin(alpha) * Math.sin(beta)];
    const len = height * (0.34 + 0.34 * rnd()) * (0.8 + 0.4 * Math.cos(alpha));
    const reach = radius * 0.62 * Math.sqrt(rnd()); // the leaves start spread over the middle of the mound, not from one point
    const bx = Math.cos(beta) * reach;
    const bz = Math.sin(beta) * reach;
    const lift = height * 0.28 * (1 - reach / (radius * 0.62 + 1e-6)) * (0.6 + 0.4 * rnd()); // the middle of the mound is higher
    // across the leaf: perpendicular to its direction and the vertical (any side when it points straight up)
    let s = [d[2], 0, -d[0]];
    if (Math.hypot(s[0], s[2]) < 1e-3) s = [1, 0, 0];
    s = unit(s);
    const w = 0.15 + 0.1 * rnd();
    const dead = rnd() < 0.12;
    const shade = 0.82 + 0.32 * rnd();
    const paint = (t) => {
      const c = dead ? mixColor(SHRUB_FOOT, SHRUB_DRY, 0.35 + 0.65 * t) : t < 0.5 ? mixColor(SHRUB_FOOT, SHRUB_MID, t * 2) : mixColor(SHRUB_MID, SHRUB_TIP, (t - 0.5) * 2);
      return [c[0] * shade, c[1] * shade, c[2] * shade];
    };
    const normal = unit([d[0] * 0.6, 0.8 + d[1] * 0.3, d[2] * 0.6]);
    const at = (t, sideways) => [
      bx + d[0] * len * t + s[0] * sideways,
      0.03 + lift + d[1] * len * t - 0.12 * len * t * t * (1 - d[1] * 0.5), // the leaves droop toward their tips
      bz + d[2] * len * t + s[2] * sideways
    ];
    const root = m.vert(at(0, 0), normal, paint(0));
    const left = m.vert(at(0.45, -w / 2), normal, paint(0.45));
    const right = m.vert(at(0.45, w / 2), normal, paint(0.45));
    const tip = m.vert(at(1, 0), normal, paint(1));
    m.tri(root, left, right);
    m.tri(left, tip, right);
  }
  return m.done();
}

// ----------------------------------------------------------------------------- stone
/**
 * A stone of radius about 1 that sits half sunk into the ground (the scene scales it from a pebble to a boulder).
 * An icosahedron split `detail` times (0: 20 faces, 1: 80, 2: 320), every corner pushed in or out by a few smooth waves and a little grit,
 * squashed from above. `facet` says how flat the faces look: 0 is a smooth rounded river stone, 1 a broken-off chunk of rock.
 * The shade is baked in: lighter on top, dark underneath and toward the ground (so the stone sits in it), a little different from face to face.
 */
export function rockShape({ detail = 1, seed = 3, rough = 0.24, flat = 0.62, tone = 0x7d776a, facet = 0.5, grit = 0.05 } = {}) {
  const rnd = mulberry32(seed * 15485863 + 5);
  const t = (1 + Math.sqrt(5)) / 2;
  let verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
  ].map(unit);
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
  ];
  for (let level = 0; level < detail; level++) {
    const cache = new Map();
    const middle = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (!cache.has(key)) {
        cache.set(key, verts.length);
        verts.push(unit([(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2, (verts[a][2] + verts[b][2]) / 2]));
      }
      return cache.get(key);
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = middle(a, b);
      const bc = middle(b, c);
      const ca = middle(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  // three smooth waves of random direction, size and phase push every corner in or out
  const waves = Array.from({ length: 3 }, (_, k) => ({
    dir: unit([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]),
    freq: 1.6 + rnd() * 2.2 + k * 0.9,
    phase: rnd() * TAU,
    amp: [0.55, 0.3, 0.15][k]
  }));
  verts = verts.map((v) => {
    let bump = 0;
    for (const w of waves) bump += w.amp * Math.sin((v[0] * w.dir[0] + v[1] * w.dir[1] + v[2] * w.dir[2]) * w.freq * Math.PI + w.phase);
    const r = (1 + rough * bump) * (1 + grit * (rnd() * 2 - 1));
    return [v[0] * r, v[1] * r * flat + flat * 0.55, v[2] * r];
  });

  // the smooth normal of every corner: the faces around it, bigger faces counting more
  const cross = (pa, pb, pc) => {
    const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  };
  const smooth = verts.map(() => [0, 0, 0]);
  for (const [a, b, c] of faces) {
    const n = cross(verts[a], verts[b], verts[c]);
    for (const v of [a, b, c]) {
      smooth[v][0] += n[0];
      smooth[v][1] += n[1];
      smooth[v][2] += n[2];
    }
  }
  for (let i = 0; i < smooth.length; i++) smooth[i] = unit(smooth[i]);

  const base = hexToLinear(tone);
  const m = new Soup();
  for (const face of faces) {
    const flatN = unit(cross(verts[face[0]], verts[face[1]], verts[face[2]]));
    const jitter = 0.93 + rnd() * 0.14;
    const warm = 1 + (rnd() - 0.5) * 0.1;
    const ids = face.map((v) => {
      const sm = smooth[v];
      const n = unit([sm[0] + (flatN[0] - sm[0]) * facet, sm[1] + (flatN[1] - sm[1]) * facet, sm[2] + (flatN[2] - sm[2]) * facet]);
      const light = 0.6 + 0.4 * smoothstep(-0.35, 0.85, n[1]); // lighter on top
      const ground = 0.58 + 0.42 * smoothstep(-0.05, 0.5, verts[v][1]); // darker toward the ground
      const shade = light * ground * jitter;
      return m.vert(verts[v], n, [base[0] * shade * warm, base[1] * shade, (base[2] * shade) / warm]);
    });
    m.tri(ids[0], ids[1], ids[2]);
  }
  return m.done();
}
