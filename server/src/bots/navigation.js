// How a bot finds its way and what it can see. Built on the very same world the players live in
// (shared/world.js), so a bot is never "inside" a wall and never sees through a hill.
import {
  MAP_HALF_SIZE, PLAYER_RADIUS, OBSTACLES, SOLID_OBSTACLES, getTerrainHeight
} from '../shared/world.js';

const CELL = 2; // metres per grid cell
const SIZE = Math.ceil((MAP_HALF_SIZE * 2) / CELL);
const MARGIN = PLAYER_RADIUS + 0.6; // keep this far away from walls
const SQRT2 = Math.SQRT2;

const clampInt = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------------------
// Line of sight
// ---------------------------------------------------------------------------

/** Does the segment A->B pass through the box? (slab test, no allocations) */
function segmentHitsBox(ax, ay, az, dx, dy, dz, b) {
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(dx) < 1e-9) { if (ax < b.minX || ax > b.maxX) return false; } else {
    let a = (b.minX - ax) / dx;
    let c = (b.maxX - ax) / dx;
    if (a > c) { const t = a; a = c; c = t; }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return false;
  }
  if (Math.abs(dy) < 1e-9) { if (ay < b.minY || ay > b.maxY) return false; } else {
    let a = (b.minY - ay) / dy;
    let c = (b.maxY - ay) / dy;
    if (a > c) { const t = a; a = c; c = t; }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return false;
  }
  if (Math.abs(dz) < 1e-9) { if (az < b.minZ || az > b.maxZ) return false; } else {
    let a = (b.minZ - az) / dz;
    let c = (b.maxZ - az) / dz;
    if (a > c) { const t = a; a = c; c = t; }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return false;
  }
  return true;
}

/** Shortest distance from a point to the segment A->B. */
function pointToSegment(px, py, pz, ax, ay, az, dx, dy, dz) {
  const len2 = dx * dx + dy * dy + dz * dz;
  let t = len2 > 1e-9 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(ax + dx * t - px, ay + dy * t - py, az + dz * t - pz);
}

export const SMOKE_RADIUS = 5;
const LOS_STEP = 2.5;

/**
 * Can a soldier at A see point B? Hills, bunkers and smoke clouds block the view. Terrain is
 * sampled every 2.5 m, which is plenty for eyes (bullets use the exact, finer test on the server).
 * smokes: [{ x, y, z }] of the clouds that are up right now.
 */
export function lineOfSight(ax, ay, az, bx, by, bz, smokes = null) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.5) return true;

  if (smokes) {
    for (const s of smokes) {
      if (pointToSegment(s.x, s.y, s.z, ax, ay, az, dx, dy, dz) < SMOKE_RADIUS) return false;
    }
  }
  for (const b of OBSTACLES) {
    if (segmentHitsBox(ax, ay, az, dx, dy, dz, b)) return false;
  }
  const edge = 1.2;
  for (let d = LOS_STEP; d < len - edge; d += LOS_STEP) {
    const t = d / len;
    if (ay + dy * t < getTerrainHeight(ax + dx * t, az + dz * t) + 0.05) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Walking: a coarse grid with A*
// ---------------------------------------------------------------------------
export class NavGrid {
  constructor(obstacles = SOLID_OBSTACLES) { // overhead roofs do not stop anyone walking
    this.size = SIZE;
    this.blocked = new Uint8Array(SIZE * SIZE);
    for (const b of obstacles) {
      const x0 = this.cell(b.minX - MARGIN);
      const x1 = this.cell(b.maxX + MARGIN);
      const z0 = this.cell(b.minZ - MARGIN);
      const z1 = this.cell(b.maxZ + MARGIN);
      for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) this.blocked[j * SIZE + i] = 1;
    }
    const n = SIZE * SIZE;
    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.stamp = 0;
    this.heapNode = new Int32Array(n * 8);
    this.heapKey = new Float32Array(n * 8);
  }

  cell(v) {
    return clampInt(Math.floor((v + MAP_HALF_SIZE) / CELL), 0, SIZE - 1);
  }

  index(x, z) {
    return this.cell(z) * SIZE + this.cell(x);
  }

  centerX(i) {
    return -MAP_HALF_SIZE + (i + 0.5) * CELL;
  }

  isBlocked(x, z) {
    return this.blocked[this.index(x, z)] === 1;
  }

  /** Straight walk A->B without touching a wall? */
  lineFree(x0, z0, x1, z1) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / 1.0));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.isBlocked(x0 + dx * t, z0 + dz * t)) return false;
    }
    return true;
  }

  /** Closest walkable cell to `idx` (itself when it is free), or -1. */
  nearestFree(idx) {
    if (!this.blocked[idx]) return idx;
    const ci = idx % SIZE;
    const cj = Math.floor(idx / SIZE);
    for (let r = 1; r <= 8; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let j = cj - r; j <= cj + r; j++) {
        for (let i = ci - r; i <= ci + r; i++) {
          if (i < 0 || j < 0 || i >= SIZE || j >= SIZE) continue;
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
          if (this.blocked[j * SIZE + i]) continue;
          const d = (i - ci) ** 2 + (j - cj) ** 2;
          if (d < bestD) { bestD = d; best = j * SIZE + i; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** A free spot at a random bearing, between rMin and rMax metres from (cx, cz). */
  randomPoint(dice, cx, cz, rMin, rMax, limit = MAP_HALF_SIZE - 6) {
    for (let tries = 0; tries < 12; tries++) {
      const ang = dice.range(0, Math.PI * 2);
      const r = dice.range(rMin, rMax);
      const x = cx + Math.cos(ang) * r;
      const z = cz + Math.sin(ang) * r;
      if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
      if (!this.isBlocked(x, z)) return { x, z };
    }
    return null;
  }

  /**
   * A short list of waypoints from (sx, sz) to (gx, gz), or null when there is no way.
   * The straight line is used whenever it is clear, which on this open map is most of the time.
   */
  findPath(sx, sz, gx, gz) {
    let goal = this.index(gx, gz);
    let goalX = gx;
    let goalZ = gz;
    if (this.blocked[goal]) {
      goal = this.nearestFree(goal);
      if (goal < 0) return null;
      goalX = this.centerX(goal % SIZE);
      goalZ = this.centerX(Math.floor(goal / SIZE));
    }
    if (this.lineFree(sx, sz, goalX, goalZ)) return [{ x: goalX, z: goalZ }];

    const start = this.index(sx, sz);
    if (start === goal) return [{ x: goalX, z: goalZ }];

    const stamp = ++this.stamp;
    const { g, from, seen, closed, heapNode, heapKey, blocked } = this;
    const gi = goal % SIZE;
    const gj = Math.floor(goal / SIZE);
    const h = (i, j) => {
      const dx = Math.abs(i - gi);
      const dz = Math.abs(j - gj);
      return (dx + dz + (SQRT2 - 2) * Math.min(dx, dz)) * CELL;
    };

    let heapSize = 0;
    const push = (node, key) => {
      let i = heapSize++;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heapKey[parent] <= key) break;
        heapNode[i] = heapNode[parent];
        heapKey[i] = heapKey[parent];
        i = parent;
      }
      heapNode[i] = node;
      heapKey[i] = key;
    };
    const pop = () => {
      const top = heapNode[0];
      heapSize--;
      if (heapSize > 0) {
        const node = heapNode[heapSize];
        const key = heapKey[heapSize];
        let i = 0;
        for (;;) {
          let child = 2 * i + 1;
          if (child >= heapSize) break;
          if (child + 1 < heapSize && heapKey[child + 1] < heapKey[child]) child++;
          if (heapKey[child] >= key) break;
          heapNode[i] = heapNode[child];
          heapKey[i] = heapKey[child];
          i = child;
        }
        heapNode[i] = node;
        heapKey[i] = key;
      }
      return top;
    };

    seen[start] = stamp;
    g[start] = 0;
    from[start] = -1;
    push(start, h(start % SIZE, Math.floor(start / SIZE)));

    const capacity = heapNode.length - 16;
    let expanded = 0;
    let found = false;
    while (heapSize > 0 && expanded < 6000 && heapSize < capacity) {
      const cur = pop();
      if (closed[cur] === stamp) continue;
      closed[cur] = stamp;
      expanded++;
      if (cur === goal) { found = true; break; }
      const ci = cur % SIZE;
      const cj = (cur / SIZE) | 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue;
          const ni = ci + di;
          const nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= SIZE || nj >= SIZE) continue;
          const nIdx = nj * SIZE + ni;
          if (blocked[nIdx] || closed[nIdx] === stamp) continue;
          if (di !== 0 && dj !== 0 && (blocked[cj * SIZE + ni] || blocked[nj * SIZE + ci])) continue; // no corner cutting
          const cost = g[cur] + (di !== 0 && dj !== 0 ? SQRT2 : 1) * CELL;
          if (seen[nIdx] !== stamp || cost < g[nIdx]) {
            seen[nIdx] = stamp;
            g[nIdx] = cost;
            from[nIdx] = cur;
            push(nIdx, cost + h(ni, nj));
          }
        }
      }
    }
    if (!found) return null;

    const cells = [];
    for (let c = goal; c !== -1 && c !== start; c = from[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => ({ x: this.centerX(c % SIZE), z: this.centerX((c / SIZE) | 0) }));
    pts[pts.length - 1] = { x: goalX, z: goalZ };
    return this.smooth(sx, sz, pts);
  }

  /** Pull the string tight: keep only the corners that matter. */
  smooth(sx, sz, pts) {
    const out = [];
    let ax = sx;
    let az = sz;
    let i = 0;
    while (i < pts.length) {
      let far = i;
      for (let k = pts.length - 1; k > i; k--) {
        if (this.lineFree(ax, az, pts[k].x, pts[k].z)) { far = k; break; }
      }
      out.push(pts[far]);
      ax = pts[far].x;
      az = pts[far].z;
      i = far + 1;
    }
    return out;
  }
}

let shared = null;
/** One grid for the whole process: the world never changes. */
export function getNavGrid() {
  if (!shared) shared = new NavGrid();
  return shared;
}
