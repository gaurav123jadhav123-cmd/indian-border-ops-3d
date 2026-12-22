// Turns a weapon's parts into merged geometry data per material (steel, matte, glass, smoke) and the model's measurements.
// Pure maths: no three.js here. See kit.js for the coordinate system (bore axis y = 0, muzzle towards -z).
import { merge, concat, bounds } from '../modelkit.js';
import { finishBake, woodGrain } from './kit.js';
import { WEAPON_MODELS } from './models.js';

export const MATERIAL_KINDS = ['steel', 'matte', 'glass', 'smoke', 'clear'];

/** Weapon ids that have a model. */
export const MODELLED = Object.keys(WEAPON_MODELS);

const cache = new Map();

/** Is this finish a wood brown (shades of FINISH.wood)? They get a baked grain. */
export function isWood(color) {
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  return r > 50 && r < 140 && r > g * 1.25 && g > b * 1.2;
}

function split(parts) {
  const by = { steel: [], matte: [], glass: [], smoke: [], clear: [] };
  const walk = (list) => {
    for (const p of list) {
      if (!p) continue;
      if (Array.isArray(p)) walk(p);
      else (by[p.mat ?? 'steel'] ?? by.steel).push(p);
    }
  };
  walk(parts);
  return by;
}

/** Merged vertex data per material kind (finishes baked, wood grained) and all of it in one set, from a flat or nested part list. */
function assemble(parts, seed) {
  const by = split(parts);
  const data = {};
  for (const kind of MATERIAL_KINDS) {
    if (!by[kind].length) { data[kind] = null; continue; }
    const wood = by[kind].filter((p) => kind === 'matte' && isWood(p.color));
    const rest = by[kind].filter((p) => !(kind === 'matte' && isWood(p.color)));
    const sets = [];
    if (rest.length) sets.push(finishBake(merge(rest), seed));
    if (wood.length) sets.push(woodGrain(merge(wood), seed));
    data[kind] = concat(sets);
  }
  const all = concat(MATERIAL_KINDS.filter((k) => k !== 'glass' && k !== 'smoke' && k !== 'clear').map((k) => data[k]).concat([data.glass, data.smoke, data.clear]));
  return { data, all };
}

/**
 * Build a weapon: { id, data: { steel, matte, glass, smoke } (merged vertex data or null), all (one merged set for distant views),
 * meta: { sight, muzzle, grip, fore, ejection, length } in gun space (x, y, z) }.
 * `wood` parts are marked by their colour being one of the wood finishes and get a baked grain.
 */
export function buildGun(id) {
  if (cache.has(id)) return cache.get(id);
  const spec = WEAPON_MODELS[id];
  if (!spec) return null;
  const made = spec();
  const { data, all } = assemble(made.parts, made.seed ?? 1);
  const out = { id, data, all, meta: made.meta };
  cache.set(id, out);
  return out;
}

/** A cheaper copy of one part: rounded blocks become plain blocks and round things get fewer sides. */
function simplifiedPart(p) {
  const a = p.args ? [...p.args] : [];
  switch (p.shape) {
    case 'rbox': return { ...p, shape: 'box', args: [a[0], a[1], a[2]] };
    case 'cyl': case 'cylinder': a[3] = Math.min(a[3] ?? 12, 6); return { ...p, args: a };
    case 'cone': a[2] = Math.min(a[2] ?? 10, 6); return { ...p, args: a };
    case 'sphere': return { ...p, args: [a[0], 6, 4] };
    case 'lathe': a[1] = Math.min(a[1] ?? 12, 8); return { ...p, args: a };
    case 'tube': a[2] = Math.min(a[2] ?? 6, 5); return { ...p, args: a };
    default: return p;
  }
}

const lodCache = new Map();
const partCache = new Map();

/** A weapon's parts in simple shapes with their size (the longest side of the part in metres), found once per weapon. */
function analysedParts(id) {
  if (partCache.has(id)) return partCache.get(id);
  const spec = WEAPON_MODELS[id];
  if (!spec) return null;
  const made = spec();
  const flat = [];
  const walk = (list) => { for (const p of list) { if (!p) continue; if (Array.isArray(p)) walk(p); else flat.push(p); } };
  walk(made.parts);
  const items = flat.map((p) => {
    const q = simplifiedPart(p);
    const b = bounds(merge([q]));
    return { q, size: Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) };
  });
  const out = { seed: made.seed ?? 1, meta: made.meta, items };
  partCache.set(id, out);
  return out;
}

/**
 * A cheaper version of a weapon for soldiers that are far away: the same shape and finishes, but simple blocks and few-sided
 * rounds, and without the parts smaller than `minSize` metres in every direction (rail teeth, pins, slots). Returns { id, all,
 * meta } like buildGun (all = one merged set), or null.
 */
export function buildGunLod(id, minSize = 0.03) {
  const key = `${id}:${minSize}`;
  if (lodCache.has(key)) return lodCache.get(key);
  const parts = analysedParts(id);
  if (!parts) return null;
  const kept = parts.items.filter((item) => item.size >= minSize).map((item) => item.q);
  const { all } = assemble(kept, parts.seed);
  const out = { id, all, meta: parts.meta };
  lodCache.set(key, out);
  return out;
}

/** Simple triangle count of one weapon (for budgets and tests). */
export function gunTriangles(id) {
  const g = buildGun(id);
  return g ? g.all.vertexCount / 3 : 0;
}
