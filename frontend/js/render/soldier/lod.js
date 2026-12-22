// Distance detail of soldiers, as plain maths: how far away a soldier is, and how many others are nearer, decide how it is drawn.
//   level 0 (near)    the full model, casts a shadow
//   level 1 (middle)  one detail step lower, weapon without its small parts, no shadow
//   level 2 (far)     ONE mesh in a fixed stance (proxy.js): a single draw call and a few hundred triangles
// Every quality setting has its own distances and a cap on how many of the soldiers in view may use the full models (the nearest
// ones, `rigs`): a full room then costs a few detailed soldiers plus cheap ones, never a dozen detailed ones.
// Switching has some slack (hysteresis) so a soldier standing on a border does not flicker between two shapes.

export const LOD_SLACK = 5;
/** Distances (metres) where level 1 and level 2 start, and how many soldiers at most use the full models (levels 0 and 1). */
export const LOD_DEFAULT = Object.freeze({ near: 28, far: 60, rigs: 5 });
/** Parts of a weapon smaller than this (metres, in every direction) are left out at that level. */
export const GUN_LOD_SIZE = Object.freeze([0, 0.03, 0.05]);
/** A soldier that already has the full model counts as this much nearer when the nearest ones are picked (no swapping at a tie). */
export const RIG_KEEP = 0.85;

/** The level for a camera distance in metres, sticking to the `current` level a little beyond its border. */
export function lodFor(dist, current = 0, range = LOD_DEFAULT) {
  const near = current >= 1 ? range.near - LOD_SLACK : range.near + LOD_SLACK;
  const far = current >= 2 ? range.far - LOD_SLACK : range.far + LOD_SLACK;
  return dist < near ? 0 : dist < far ? 1 : 2;
}

/**
 * Which soldiers get the full model: the `rigs` nearest of the list [{ id, dist, rig }] (`rig`: has it already). Returns a Set of ids.
 * Pass only the soldiers that are in view, the others cost nothing.
 */
export function chooseRigs(list, rigs) {
  const rank = (e) => e.dist * (e.rig ? RIG_KEEP : 1);
  return new Set([...list].sort((a, b) => rank(a) - rank(b)).slice(0, Math.max(0, rigs | 0)).map((e) => e.id));
}
