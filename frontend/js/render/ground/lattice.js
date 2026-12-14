// The lines of the terrain mesh. No 3D engine in here (plain arithmetic), so it is tested on its own.
//
// Every cover site levels the ground under itself: a flat rectangle (a "pad") that melts into the hills around it
// (shared/world.js). A mesh whose lines ignore those rectangles cuts across their edges, and the visible ground under
// a container then differs from the flat floor the container was built for. So the lines of this grid pass exactly
// through the four edges of every pad: each pad is then made of whole cells, all at one height, and a prop on it
// really stands on flat ground. Between the pad edges, lines are added until no gap is wider than `maxStep`.

/** Sorted values, with values closer than `eps` merged into one (the first). */
export function mergeClose(values, eps = 0.02) {
  const sorted = Array.from(values).sort((a, b) => a - b);
  const out = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1] >= eps) out.push(v);
  }
  return out;
}

/**
 * Lines along one axis from -half to +half (both included). `anchors` are positions a line must pass through;
 * the gaps between consecutive lines are split into equal parts no wider than `maxStep`.
 */
export function axisLines({ half, maxStep, anchors = [], eps = 0.02 }) {
  const inner = mergeClose(anchors.filter((a) => a > -half + eps && a < half - eps), eps);
  const marks = [-half, ...inner, half];
  const lines = [marks[0]];
  for (let i = 1; i < marks.length; i++) {
    const a = marks[i - 1];
    const b = marks[i];
    const n = Math.max(1, Math.ceil((b - a) / maxStep - 1e-9));
    for (let k = 1; k <= n; k++) lines.push(a + ((b - a) * k) / n);
    lines[lines.length - 1] = b; // exactly the anchor, no rounding drift
  }
  return Float64Array.from(lines);
}

/** The x and z lines of the playable sector for a pad list ({ x, z, hx, hz }). */
export function sectorLines({ half, maxStep, pads }) {
  const ax = [];
  const az = [];
  for (const p of pads) {
    ax.push(p.x - p.hx, p.x + p.hx);
    az.push(p.z - p.hz, p.z + p.hz);
  }
  return {
    xs: axisLines({ half, maxStep, anchors: ax }),
    zs: axisLines({ half, maxStep, anchors: az })
  };
}

/**
 * Lines for the land beyond the playable sector, -outer..+outer: the spacing grows from `firstStep` by `growth` per cell
 * going out (detail where the player can see it, big cells far away). Inside the sector the lines are `fillStep` apart,
 * stopping `overlap` metres inside its edge: the caller skips the cells that lie entirely inside, and the band of
 * `overlap` metres under the sector's edge hides the seam.
 */
export function outerLines({ inner, outer, firstStep, growth = 1.18, overlap = 2, fillStep = 10 }) {
  const side = [];
  let pos = inner;
  let step = firstStep;
  while (pos < outer - 1e-9) {
    pos = Math.min(outer, pos + step);
    side.push(pos);
    step *= growth;
  }
  const lines = [];
  for (let i = side.length - 1; i >= 0; i--) lines.push(-side[i]);
  lines.push(-inner);
  const edge = inner - overlap;
  const n = Math.max(1, Math.ceil((2 * edge) / fillStep));
  for (let k = 0; k <= n; k++) lines.push(-edge + (2 * edge * k) / n);
  lines.push(inner);
  for (const s of side) lines.push(s);
  return Float64Array.from(lines);
}
