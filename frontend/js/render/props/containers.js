// Shipping containers (20 ft and 40 ft). The shell matches the collision boxes of shared/world.js to within a few
// millimetres: side walls 2.44 m apart, 2.59 m high, and for an open container two walls 0.14 m thick, a back wall and a
// 0.16 m roof around an interior you can stand in. Three levels of detail share one look:
//   far   frame members (rails, posts, corner castings) around flat steel skins; the corrugation is drawn by the steel
//         shader (a per-vertex flag switches it on), which is sharp up close and fades out cleanly with distance.
//   mid   adds the door gear (locking rods, handles, hinges, seam) and the door leaves of an open container.
//   high  adds the oval holes of the corner fittings.
// Everything is built in the frame of the cover site. Texture coordinates are metres counted from the left edge of each
// face as a viewer sees it, so the 6.06 m weathering tile lines up with the corrugation (60 ribs per tile).
import { CONTAINER } from '../../shared/world.js';
import { CONTAINER_TILE, hash2 } from './pixels.js';
import { Shell, linear, toIndexed, concatIndexed } from './shell.js';
import { merge, place } from '../modelkit.js';
import { decalPlan, rectUv } from './decals.js';

const W = CONTAINER.wid;
const H = CONTAINER.hgt;
const WALL = CONTAINER.wall;
const ROOF = 0.16; // thickness of the roof of an open container (as in the collision box)
const RIB = CONTAINER_TILE.ribDepth;
const PITCH = CONTAINER_TILE.width / CONTAINER_TILE.ribs;

const POST = 0.14; // depth of a corner post along the container
const POSTW = 0.162; // width of a corner post across the container
const CAST = { x: 0.178, y: 0.118, z: 0.162 }; // corner casting
const RAIL_TOP = 0.115; // height of the top rails
const RAIL_BOTTOM = 0.15; // height of the bottom rails
const RAIL_T = 0.1; // how deep a top rail is (towards the middle)
const SILL = 0.14; // height of the door sill
const SKIN = 0.004; // the ridges of the steel skin lie this far inside the outer envelope
const FLOOR = 0.05; // top of the planks inside an open container
const PROUD = 0.002; // castings stand this far proud of the envelope (so no face of theirs is coplanar with a neighbour)

/** Paint colours (sRGB hex) by the names used in shared/world.js. */
export const PAINT = {
  olive: 0x5a6439, rust: 0x8c4529, blue: 0x38598c, grey: 0x9ca1a3, green: 0x41734a, orange: 0xd2722a, red: 0xa83128
};

const mulc = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// ---------------------------------------------------------------------------------------------------------------

function evenStations(u0, u1, step) {
  const n = Math.max(1, Math.ceil((u1 - u0) / step));
  return Array.from({ length: n + 1 }, (_, i) => u0 + ((u1 - u0) * i) / n);
}

/**
 * A flat sheet of steel from u0 to u1 (metres to the right) and v0 to v1 (up), lying at the middle depth of the corrugation.
 * `o` is the point of the ridge plane at u = 0, v = 0; U (right), V (up) and N (towards the viewer) are unit vectors with
 * U x V = N. The vertices carry the corrugation flag, so the steel shader draws ribs on it. `shadeAt(x, y, z)` = baked light
 * per vertex (prop frame); `step` = longest quad along u (a baked light gradient needs vertices along the way);
 * `edge` = [size, low, high]: the sheet is darker (low / high) within `size` metres of its lower / upper edge, where it meets
 * the rails and the dirt collects.
 */
function steelPanel(sh, { o, U, V, N, u0, u1, v0, v1, rgb, shadeAt = null, step = 100, edge = null }) {
  const us = evenStations(u0, u1, step);
  const rows = edge && v1 - v0 > 2.5 * edge[0] ? [[v0, edge[1]], [v0 + edge[0], 1], [v1 - edge[0], 1], [v1, edge[2]]] : [[v0, 1], [v1, 1]];
  const R = rows.length;
  const first = sh.p.length / 3;
  for (const u of us) {
    for (const [v, k] of rows) {
      const px = o[0] + U[0] * u + V[0] * v - (N[0] * RIB) / 2;
      const py = o[1] + U[1] * u + V[1] * v - (N[1] * RIB) / 2;
      const pz = o[2] + U[2] * u + V[2] * v - (N[2] * RIB) / 2;
      sh.vertex(px, py, pz, N[0], N[1], N[2], rgb, u, v, (shadeAt ? shadeAt(px, py, pz) : 1) * k, 1);
    }
  }
  for (let i = 0; i + 1 < us.length; i++) {
    const a = first + i * R;
    const b = a + R;
    for (let r = 0; r + 1 < R; r++) sh.idx.push(a + r, b + r, b + r + 1, a + r, b + r + 1, a + r + 1);
  }
}

/** A dark oval slot (an octagon) on a face: centre c, half sizes (a along U, b along V), 2 mm proud along N. */
function slot(sh, c, U, V, N, a, b, rgb) {
  const ring = [];
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const ca = Math.cos(t) * a;
    const sb = Math.sin(t) * b;
    ring.push(sh.vertex(
      c[0] + U[0] * ca + V[0] * sb + N[0] * 0.002, c[1] + U[1] * ca + V[1] * sb + N[1] * 0.002, c[2] + U[2] * ca + V[2] * sb + N[2] * 0.002,
      N[0], N[1], N[2], rgb, ca, sb, 1, 0
    ));
  }
  for (let i = 1; i + 1 < 8; i++) sh.idx.push(ring[0], ring[i], ring[i + 1]);
}

/** The x range inside an open container (between the back wall and the post at the open end), for open = +1 / -1. */
function inside(hl, open) {
  return open > 0 ? [-hl + WALL, hl - POST] : [-(hl - POST), hl - WALL];
}

/**
 * Geometry of one container in the site frame. `spec` = { x, y, z (bottom centre), len, axis ('x' | 'z'), paint ('olive' ...),
 * open (+1 / -1 = which end of its own length is open, 0 = closed), seed, ground (true when it stands on the ground), wear
 * (how weathered, 1 = as the texture; default 1), shadows (true when real shadows are drawn: the inside is baked less dark) }.
 * `detail` = 'far' | 'mid' | 'high'. Returns { steel, floor }: indexed data (steel carries `shade` and `rib` attributes for
 * the steel shader), floor is null for a closed container.
 */
export function containerData(spec, detail = 'far') {
  const { x, y, z, axis, len: L, open = 0, seed = 0, ground = true } = spec;
  const hl = L / 2;
  const hw = W / 2;
  const tint = 0.95 + 0.1 * hash2(seed, 3, 9);
  const paint = mulc(linear(PAINT[spec.paint] ?? PAINT.olive), tint);
  const castC = mulc(paint, 0.8);
  const dirt = linear([62, 52, 40]);
  const slotC = linear([14, 15, 16]);
  const uOff = Math.floor(hash2(seed, 5, 9) * CONTAINER_TILE.ribs) * PITCH; // shifts the wear pattern by whole ribs
  const origin = [hl, hw];

  const sh = new Shell({ x, y, z, axis, shade: true, uvOffset: [uOff, 0], wear: spec.wear ?? 1 });
  const fl = open ? new Shell({ x, y, z, axis }) : null;
  const doorEnd = open || (hash2(seed, 11, 9) < 0.5 ? 1 : -1);
  const blindEnd = -doorEnd;

  // ---- frame: castings, posts, rails, headers, sills
  for (const s of [1, -1]) {
    const zTop = s > 0 ? [hw - RAIL_T, hw] : [-hw, -hw + RAIL_T];
    const zBot = s > 0 ? [hw - 0.12, hw] : [-hw, -hw + 0.12];
    sh.box(-hl + CAST.x, H - RAIL_TOP, zTop[0], hl - CAST.x, H, zTop[1], paint, { origin, skip: ['+x', '-x', s > 0 ? '-z' : '+z'] });
    sh.box(-hl + CAST.x, 0, zBot[0], hl - CAST.x, RAIL_BOTTOM, zBot[1], paint, { origin, skip: ['+x', '-x', '-y', s > 0 ? '-z' : '+z'] });
  }
  for (const e of [1, -1]) {
    const isOpen = open === e;
    const ex0 = e > 0 ? hl - POST : -hl;
    const ex1 = e > 0 ? hl : -hl + POST;
    for (const s of [1, -1]) {
      const za = s > 0 ? hw - POSTW : -hw;
      const zb = s > 0 ? hw : -hw + POSTW;
      sh.box(ex0, CAST.y, za, ex1, H - CAST.y, zb, paint, { origin, skip: ['+y', '-y'] });
      const cx0 = e > 0 ? hl - CAST.x : -hl - PROUD;
      const cx1 = e > 0 ? hl + PROUD : -hl + CAST.x;
      const cz0 = s > 0 ? hw - CAST.z : -hw - PROUD;
      const cz1 = s > 0 ? hw + PROUD : -hw + CAST.z;
      sh.box(cx0, H - CAST.y, cz0, cx1, H + 2 * PROUD, cz1, castC, { origin });
      sh.box(cx0, 0, cz0, cx1, CAST.y, cz1, castC, { origin, skip: ['-y'] });
      if (detail === 'high') {
        // the oval holes of the corner fittings: on the end face, the side face and the top
        const ch = H - CAST.y / 2;
        const cl = CAST.y / 2;
        const xe = e * (hl + PROUD);
        const zs = s * (hw + PROUD);
        const cxm = e * (hl - CAST.x / 2);
        const czm = s * (hw - CAST.z / 2);
        slot(sh, [xe, ch, czm], [0, 0, -e], [0, 1, 0], [e, 0, 0], 0.062, 0.032, slotC);
        slot(sh, [xe, cl, czm], [0, 0, -e], [0, 1, 0], [e, 0, 0], 0.062, 0.032, slotC);
        slot(sh, [cxm, ch, zs], [s, 0, 0], [0, 1, 0], [0, 0, s], 0.062, 0.032, slotC);
        slot(sh, [cxm, cl, zs], [s, 0, 0], [0, 1, 0], [0, 0, s], 0.062, 0.032, slotC);
        slot(sh, [cxm, H + 2 * PROUD, czm], [1, 0, 0], [0, 0, -1], [0, 1, 0], 0.062, 0.032, slotC);
      }
    }
    const za = -hw + CAST.z;
    const zb = hw - CAST.z;
    sh.box(ex0, H - (isOpen ? ROOF : RAIL_TOP), za, ex1, H, zb, paint, { origin });
    if (!isOpen) sh.box(ex0, 0, za, ex1, SILL, zb, paint, { origin, skip: ['-y'] });
  }

  // ---- skins: both sides, the roof, the closed end(s)
  const outside = (s) => ({
    o: [-s * hl, 0, s * (hw - SKIN)], U: [s, 0, 0], V: [0, 1, 0], N: [0, 0, s],
    u0: POST, u1: L - POST, v0: RAIL_BOTTOM, v1: H - RAIL_TOP
  });
  const endFace = (e) => ({
    o: [e * (hl - SKIN), 0, e * hw], U: [0, 0, -e], V: [0, 1, 0], N: [e, 0, 0],
    u0: POSTW, u1: W - POSTW, v0: SILL, v1: H - RAIL_TOP
  });
  const roofFace = {
    o: [-hl, H - SKIN, hw], U: [1, 0, 0], V: [0, 0, -1], N: [0, 1, 0],
    u0: POST, u1: L - POST, v0: RAIL_T, v1: W - RAIL_T
  };
  const faces = [outside(1), outside(-1), endFace(blindEnd), roofFace];
  if (!open) faces.push(endFace(doorEnd));
  for (const f of faces) steelPanel(sh, { ...f, rgb: paint, edge: f.N[1] === 0 ? [0.07, 0.8, 0.84] : null });

  // ---- a skirt under a container on the ground hides the gap where the drawn terrain dips below the pad
  if (ground) sh.box(-hl + 0.18, -0.34, -hw + 0.18, hl - 0.18, 0.02, hw - 0.18, dirt, { origin, skip: ['+y', '-y'] });

  // ---- lettering (a quad per decal, 1 mm in front of the ridge plane; the shader cuts the letters out of the atlas)
  if (detail !== 'far') {
    const variant = (L > 8 ? 2 : 0) + (seed & 1);
    const plan = decalPlan({ len: L, open: !!open, variant, lightPaint: spec.paint === 'grey' });
    const inks = { light: linear([228, 226, 218]), dark: linear([24, 24, 26]), plate: linear([150, 154, 158]) };
    for (const d of plan) {
      const f = d.face === 'side' ? outside(d.s) : endFace(d.face === 'door' ? doorEnd : blindEnd);
      const uv = rectUv(d.rect);
      const corners = [[d.u0, d.v0, uv.u0, uv.v0], [d.u0 + d.w, d.v0, uv.u1, uv.v0], [d.u0 + d.w, d.v0 + d.h, uv.u1, uv.v1], [d.u0, d.v0 + d.h, uv.u0, uv.v1]];
      const ids = corners.map(([u, v, du, dv]) => sh.vertex(
        f.o[0] + f.U[0] * u + f.V[0] * v + f.N[0] * 0.001, f.o[1] + f.U[1] * u + f.V[1] * v + f.N[1] * 0.001, f.o[2] + f.U[2] * u + f.V[2] * v + f.N[2] * 0.001,
        f.N[0], f.N[1], f.N[2], inks[d.ink], u, v, 1, 1, du, dv
      ));
      sh.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
    }
  }

  // ---- the inside of an open container
  if (open) {
    const inner = hw - WALL;
    const [xa, xb] = inside(hl, open);
    // light: bright at the mouth, quickly darker deeper in (distance from the open end plane)
    const base = spec.shadows ? 0.5 : 0.24; // real shadows already darken the inside, so bake less
    const light = (px) => base + (1 - base) * Math.exp(-Math.max(0, hl - open * px) / (spec.shadows ? 3.2 : 2.2));
    const sideFace = (s) => {
      // seen from inside, a +z wall runs right to left along +x
      const u0 = s > 0 ? hl - xb : xa + hl;
      const u1 = s > 0 ? hl - xa : xb + hl;
      return { o: [s * hl, 0, s * inner], U: [-s, 0, 0], V: [0, 1, 0], N: [0, 0, -s], u0, u1, v0: 0, v1: H - ROOF };
    };
    for (const s of [1, -1]) steelPanel(sh, { ...sideFace(s), rgb: paint, shadeAt: (px) => light(px), step: 0.9 });
    // back wall
    const xBack = -open * (hl - WALL);
    steelPanel(sh, {
      o: [xBack, 0, open * inner], U: [0, 0, -open], V: [0, 1, 0], N: [open, 0, 0], u0: 0, u1: 2 * inner, v0: 0, v1: H - ROOF,
      rgb: paint, shadeAt: (px) => light(px)
    });
    // ceiling (the underside of the roof): ribs run across the container. A surface facing down gets nothing from the sun and
    // only the dark ground colour from the sky light, so its baked light is lifted: it stands for the light bounced up off the floor
    steelPanel(sh, {
      o: [-hl, H - ROOF, -inner], U: [1, 0, 0], V: [0, 0, 1], N: [0, -1, 0], u0: xa + hl, u1: xb + hl, v0: 0, v1: 2 * inner,
      rgb: mulc(paint, 0.9), shadeAt: (px) => light(px) * 3.2, step: 0.9
    });
    // the floor: planks along the container (its own mesh and material)
    {
      const x0 = Math.min(xBack, open * hl);
      const x1 = Math.max(xBack, open * hl);
      const nseg = Math.max(1, Math.ceil((x1 - x0) / 0.9));
      const first = fl.p.length / 3;
      for (let i = 0; i <= nseg; i++) {
        const px = x0 + ((x1 - x0) * i) / nseg;
        const s = Math.min(1, 1.15 * light(px));
        fl.vertex(px, FLOOR, inner, 0, 1, 0, [s, s, s], px, inner);
        fl.vertex(px, FLOOR, -inner, 0, 1, 0, [s, s, s], px, -inner);
      }
      for (let i = 0; i < nseg; i++) {
        const a = first + i * 2;
        fl.idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
      }
    }
    // the doors of an open container are swung back flat against the outside of the side walls (they lie 5 cm proud)
    if (detail !== 'far') {
      const leaf = 1.17;
      const lx0 = open > 0 ? hl - leaf : -hl;
      const lx1 = open > 0 ? hl : -hl + leaf;
      for (const s of [1, -1]) {
        const za = s > 0 ? hw + 0.004 : -hw - 0.05;
        const zb = s > 0 ? hw + 0.05 : -hw - 0.004;
        sh.box(lx0, 0.12, za, lx1, H - 0.12, zb, mulc(paint, 0.96), { origin, skip: [s > 0 ? '+z' : '-z'] });
        const ua = s > 0 ? lx0 + hl : hl - lx1;
        const ub = s > 0 ? lx1 + hl : hl - lx0;
        steelPanel(sh, {
          o: [-s * hl, 0, s * (hw + 0.05 - SKIN)], U: [s, 0, 0], V: [0, 1, 0], N: [0, 0, s],
          u0: ua, u1: ub, v0: 0.12, v1: H - 0.12, rgb: mulc(paint, 0.96)
        });
      }
    }
  }

  // ---- door gear (mid and high only)
  let gear = null;
  if (detail !== 'far') {
    const ds = doorEnd;
    const X = (d) => ds * (hl + d);
    const parts = [];
    if (!open) {
      parts.push({ shape: 'box', args: [0.016, H - 0.34, 0.02], pos: [X(-0.002), H / 2, 0], color: 0x15171a }); // seam between the leaves
      for (const zr of [-0.97, -0.21, 0.21, 0.97]) {
        parts.push({ shape: 'cyl', args: [0.014, 0.014, H - 0.32, 6], pos: [X(0.012), H / 2, zr], color: 0x70747a }); // locking rod
        for (const yb of [0.33, 1.05, 1.95, 2.28]) parts.push({ shape: 'box', args: [0.05, 0.045, 0.05], pos: [X(0.006), yb, zr], color: 0x3c4043 });
        parts.push({ shape: 'box', args: [0.05, 0.05, 0.11], pos: [X(0.016), 0.2, zr], color: 0x4a4e51 });
        parts.push({ shape: 'box', args: [0.05, 0.05, 0.11], pos: [X(0.016), H - 0.2, zr], color: 0x4a4e51 });
        const out = zr > 0 ? 1 : -1;
        const lz = Math.abs(zr) < 0.5 ? zr + out * 0.15 : zr - out * 0.15;
        parts.push({ shape: 'box', args: [0.012, 0.03, 0.3], pos: [X(0.04), 1.18, lz], color: 0x666b6f }); // handle
      }
      for (const zh of [-(hw - 0.09), hw - 0.09]) {
        for (const yh of [0.4, 1.3, 2.2]) parts.push({ shape: 'cyl', args: [0.022, 0.022, 0.15, 6], pos: [X(0.012), yh, zh], color: 0x303336 }); // hinges
      }
    } else {
      for (const s of [1, -1]) {
        for (const yh of [0.4, 1.3, 2.2]) parts.push({ shape: 'cyl', args: [0.024, 0.024, 0.16, 6], pos: [X(0.006), yh, s * (hw + 0.03)], color: 0x303336 });
      }
    }
    if (parts.length) gear = toIndexed(merge(place(parts, { pos: [x, y, z], rot: [0, axis === 'z' ? -Math.PI / 2 : 0, 0] })));
  }

  return { steel: concatIndexed([sh.data(), gear]), floor: fl ? fl.data() : null };
}
