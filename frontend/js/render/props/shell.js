// Hand-built indexed meshes for the props: vertices are written in the prop's own frame (x along its length, y up,
// z across) and moved into the frame of the cover site on the way in. Unlike modelkit parts, every face can carry its
// own texture coordinates and vertex colour, which is what corrugated steel, planks and bag cloth need.

/** sRGB hex or 0..255 triple -> linear 0..1 triple (vertex colours are linear in three.js). */
export function linear(c) {
  const f = (v) => {
    const x = Math.min(255, Math.max(0, v)) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return Array.isArray(c) ? [f(c[0]), f(c[1]), f(c[2])] : [f((c >> 16) & 255), f((c >> 8) & 255), f(c & 255)];
}

export class Shell {
  /**
   * `frame` = { x, y, z (position in the site frame), axis: 'x' | 'z' }, plus optionally
   *   shade: true    steel mode: baked light goes into its own per-vertex attribute (`shade`) instead of being multiplied
   *                  into the colour, and the vertices also carry `rib` (1 = the steel shader draws corrugation on it),
   *                  `wear` (how weathered this prop is, 1 = as the texture) and `decalUv` (a lettering atlas coordinate,
   *                  -1 = none), because the steel shader needs the paint colour and these apart;
   *   wear: number   the `wear` value of every vertex (steel mode, default 1);
   *   ao: (x, y, z) => light   baked light for vertices that are given none (prop frame);
   *   uvOffset: [du, dv]       added to every texture coordinate.
   */
  constructor(frame) {
    this.p = [];
    this.n = [];
    this.c = [];
    this.uv = [];
    this.idx = [];
    this.s = frame.shade ? [] : null;
    this.r = frame.shade ? [] : null;
    this.w = frame.shade ? [] : null;
    this.d = frame.shade ? [] : null;
    this.wear = frame.wear ?? 1;
    this.ao = frame.ao ?? null;
    this.uvOffset = frame.uvOffset ?? [0, 0];
    this.axis = frame.axis;
    this.base = [frame.x, frame.y, frame.z];
  }

  /**
   * One vertex; returns its index. axis 'z' turns the prop a quarter turn (its x runs along the world z, its z towards -x).
   * `shade` (optional) is the baked light: stored as an attribute for a shell made with `shade: true`, otherwise multiplied
   * into the colour; without it the shell's `ao` function (if any) decides. `rib` (0 or 1, shade shells only) switches the
   * steel shader's corrugation on for this vertex; `du`, `dv` (steel mode) are its coordinate in the lettering atlas.
   */
  vertex(px, py, pz, nx, ny, nz, rgb, u, v, shade, rib, du, dv) {
    const z = this.axis === 'z';
    this.p.push(this.base[0] + (z ? -pz : px), this.base[1] + py, this.base[2] + (z ? px : pz));
    this.n.push(z ? -nz : nx, ny, z ? nx : nz);
    const s = shade ?? (this.ao ? this.ao(px, py, pz) : undefined);
    if (this.s) {
      this.c.push(rgb[0], rgb[1], rgb[2]);
      this.s.push(s ?? 1);
      this.r.push(rib ? 1 : 0);
      this.w.push(this.wear);
      this.d.push(du ?? -1, dv ?? -1);
    } else if (s !== undefined) {
      this.c.push(rgb[0] * s, rgb[1] * s, rgb[2] * s);
    } else {
      this.c.push(rgb[0], rgb[1], rgb[2]);
    }
    this.uv.push(u + this.uvOffset[0], v + this.uvOffset[1]);
    return this.p.length / 3 - 1;
  }

  /**
   * A flat quad a-b-c-d (counter-clockwise seen from outside) with normal n, linear colour rgb and texture coordinates
   * uv = [[u, v] x 4]. `shade` = optional [s0, s1, s2, s3] multipliers per corner (baked darkness).
   */
  quad(a, b, c, d, n, rgb, uv, shade, rib) {
    const pts = [a, b, c, d];
    const ids = pts.map((p, i) => this.vertex(p[0], p[1], p[2], n[0], n[1], n[2], rgb, uv[i][0], uv[i][1], shade ? shade[i] : undefined, rib));
    this.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }

  /**
   * An axis-aligned box [x0,y0,z0]-[x1,y1,z1]. Texture coordinates are in metres, measured the way a viewer sees each face:
   * u to the right and v up on vertical faces (+z: x + ox, -z: ox - x, +x: oz - z, -x: z + oz; v = y + oy), along x and
   * across z on the top and bottom. `origin` = [ox, oz] (a prop centred on 0 passes [length / 2, width / 2] so that u counts
   * from its left edge). `skip` lists faces left out ('+x', '-x', '+y', '-y', '+z', '-z'); `shade` = { '+y': 0.9, ... }
   * multiplies the colour per face.
   */
  box(x0, y0, z0, x1, y1, z1, rgb, { skip = [], shade = {}, origin = [0, 0], vOff = 0 } = {}) {
    const [ox, oz] = origin;
    const has = (f) => !skip.includes(f);
    const col = (f) => { const s = shade[f] ?? 1; return [rgb[0] * s, rgb[1] * s, rgb[2] * s]; };
    const ya = y0 + vOff;
    const yb = y1 + vOff;
    if (has('+z')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], col('+z'), [[x0 + ox, ya], [x1 + ox, ya], [x1 + ox, yb], [x0 + ox, yb]]);
    if (has('-z')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], col('-z'), [[ox - x1, ya], [ox - x0, ya], [ox - x0, yb], [ox - x1, yb]]);
    if (has('+x')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], col('+x'), [[oz - z1, ya], [oz - z0, ya], [oz - z0, yb], [oz - z1, yb]]);
    if (has('-x')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], col('-x'), [[z0 + oz, ya], [z1 + oz, ya], [z1 + oz, yb], [z0 + oz, yb]]);
    if (has('+y')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], col('+y'), [[x0 + ox, z1 + oz], [x1 + ox, z1 + oz], [x1 + ox, z0 + oz], [x0 + ox, z0 + oz]]);
    if (has('-y')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], col('-y'), [[x0 + ox, z0 + oz], [x1 + ox, z0 + oz], [x1 + ox, z1 + oz], [x0 + ox, z1 + oz]]);
  }

  data() {
    const out = {
      position: new Float32Array(this.p), normal: new Float32Array(this.n), color: new Float32Array(this.c),
      uv: new Float32Array(this.uv), index: this.p.length / 3 > 65000 ? new Uint32Array(this.idx) : new Uint16Array(this.idx),
      vertexCount: this.p.length / 3
    };
    if (this.s) {
      out.shade = new Float32Array(this.s);
      out.rib = new Float32Array(this.r);
      out.wear = new Float32Array(this.w);
      out.decalUv = new Float32Array(this.d);
    }
    return out;
  }
}

/**
 * Join indexed geometry data ({ position, normal, color, uv, index, vertexCount, shade?, rib?, wear?, decalUv? }) into one.
 * When any item carries the steel attributes, the result has them (items without them count as fully lit, without
 * corrugation, normal wear and no lettering).
 */
export function concatIndexed(list) {
  const items = list.filter(Boolean);
  const total = items.reduce((n, d) => n + d.vertexCount, 0);
  const tris = items.reduce((n, d) => n + d.index.length, 0);
  const out = {
    position: new Float32Array(total * 3), normal: new Float32Array(total * 3), color: new Float32Array(total * 3),
    uv: new Float32Array(total * 2), index: total > 65000 ? new Uint32Array(tris) : new Uint16Array(tris), vertexCount: total
  };
  if (items.some((d) => d.shade)) {
    out.shade = new Float32Array(total).fill(1);
    out.rib = new Float32Array(total);
    out.wear = new Float32Array(total).fill(1);
    out.decalUv = new Float32Array(total * 2).fill(-1);
  }
  let v = 0;
  let t = 0;
  for (const d of items) {
    out.position.set(d.position, v * 3);
    out.normal.set(d.normal, v * 3);
    out.color.set(d.color, v * 3);
    out.uv.set(d.uv, v * 2);
    if (d.shade) {
      out.shade.set(d.shade, v);
      out.rib.set(d.rib, v);
      out.wear.set(d.wear, v);
      out.decalUv.set(d.decalUv, v * 2);
    }
    for (let i = 0; i < d.index.length; i++) out.index[t + i] = d.index[i] + v;
    v += d.vertexCount;
    t += d.index.length;
  }
  return out;
}

/** Turn non-indexed modelkit output ({ position, normal, color, uv, vertexCount }) into indexed data (0, 1, 2, ...). */
export function toIndexed(data) {
  const index = data.vertexCount > 65000 ? new Uint32Array(data.vertexCount) : new Uint16Array(data.vertexCount);
  for (let i = 0; i < data.vertexCount; i++) index[i] = i;
  return { ...data, index };
}
