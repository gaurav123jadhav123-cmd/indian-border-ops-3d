// Where people have worn the ground: the road between the bases, the tracks to the cover sites, the yards around
// the bases. Pure data (metres, the same x/z as shared/world.js) plus the spline that smooths the waypoints.
// This is looks only: nothing here blocks or slows anybody.

/**
 * kind -> look. `width` is the full width of the worn strip; `ruts` is 1 when the strip has two wheel ruts (RUT_OFFSET metres either
 * side of the middle) and 0 when it has none (a footpath).
 */
export const RUT_OFFSET = 0.8;

export const ROAD_KINDS = Object.freeze({
  road: Object.freeze({ width: 4.2, ruts: 1, wear: 0.7 }), // the supply road between the motor pools: vehicles
  track: Object.freeze({ width: 2.6, ruts: 1, wear: 0.5 }), // a spur to a cover site: a vehicle or a squad
  path: Object.freeze({ width: 1.1, ruts: 0, wear: 0.3 }) // a footpath
});

export const ROADS = Object.freeze([
  // the main supply road, motor pool north -> past the checkpoint -> motor pool south
  {
    id: 'main', kind: 'road',
    points: [[-24, -96], [-21, -86], [-15, -73], [-9, -59], [-5, -46], [-8, -32], [-10, -19], [-10, -5], [-9, 8], [-8, 20], [-6, 32], [-2, 46], [-2, 58], [-4, 69], [0, 81], [6, 90]]
  },
  // spurs to the cover sites and the structures
  { id: 'depot_n', kind: 'track', points: [[-21, -89], [-32, -92], [-43, -95]] },
  { id: 'hide_w', kind: 'track', points: [[-18, -84], [-28, -82], [-36, -80]] },
  { id: 'tower_s', kind: 'path', points: [[-14, -72], [-20, -72]] },
  { id: 'nest_n2', kind: 'path', points: [[-6, -46], [-28, -46], [-52, -44], [-70, -43]] },
  { id: 'line_n2', kind: 'track', points: [[-5, -46], [10, -49], [24, -47], [36, -48]] },
  { id: 'cluster_n', kind: 'path', points: [[-10, -17], [0, -16], [6, -15], [11, -15]] },
  { id: 'bunker_a', kind: 'track', points: [[-10, -20], [-24, -21], [-38, -20]] },
  { id: 'buggy', kind: 'track', points: [[-9, 8], [0, 9], [8, 7]] },
  { id: 'cluster_s', kind: 'track', points: [[-8, 14], [6, 13], [19, 12]] },
  { id: 'hide_s', kind: 'path', points: [[-10, 28], [-30, 27], [-44, 24]] },
  { id: 'bunker_b', kind: 'track', points: [[-6, 32], [14, 32], [30, 29], [38, 23]] },
  { id: 'hide_e', kind: 'path', points: [[0, 64], [20, 63], [40, 64], [56, 66], [63, 69]] },
  { id: 'tower_n', kind: 'path', points: [[-2, 70], [8, 71], [19, 72]] },
  { id: 'depot_s', kind: 'track', points: [[-2, 84], [-20, 90], [-36, 98], [-44, 100]] }
]);

/**
 * Worn yards: rectangles (centre, half sizes) that fade out over `blend` metres. The two bases, the flags, the
 * plaza in front of the checkpoint and the spawn areas.
 */
export const YARDS = Object.freeze([
  { id: 'base_n', x: 0, z: -95, hx: 24, hz: 8, blend: 9, wear: 0.8 },
  { id: 'base_s', x: 0, z: 95, hx: 24, hz: 8, blend: 9, wear: 0.8 },
  { id: 'flag_n', x: -8, z: -95, hx: 2.5, hz: 2.5, blend: 2.5, wear: 1 },
  { id: 'flag_s', x: 8, z: 95, hx: 2.5, hz: 2.5, blend: 2.5, wear: 1 },
  { id: 'checkpoint', x: 0, z: 0, hx: 9, hz: 6, blend: 7, wear: 0.9 },
  { id: 'bunker_alpha', x: -45, z: -20, hx: 6.5, hz: 6.5, blend: 5, wear: 0.6 },
  { id: 'bunker_bravo', x: 45, z: 20, hx: 6.5, hz: 6.5, blend: 5, wear: 0.6 },
  { id: 'tower_south', x: -24, z: -72, hx: 4, hz: 4, blend: 4, wear: 0.65 },
  { id: 'tower_north', x: 24, z: 72, hx: 4, hz: 4, blend: 4, wear: 0.65 }
]);

/** Catmull-Rom spline through the waypoints, sampled about every `step` metres. Returns [[x, z], ...]. */
export function sampleSpline(points, step = 0.4) {
  if (points.length < 2) return points.map((p) => [p[0], p[1]]);
  const p = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = p(i - 1);
    const p1 = p(i);
    const p2 = p(i + 1);
    const p3 = p(i + 2);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(2, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  const last = points[points.length - 1];
  out.push([last[0], last[1]]);
  return out;
}
