// A terrain mesh as plain arrays (positions, normals, indices): no 3D engine, so it is tested on its own.
// The heights come from the function it is given (shared/world.js getTerrainHeight: the same one the server walks on)
// and the normals from the slope of that function, not from the triangles, so the shading is smooth whatever the
// triangulation looks like.

/**
 * xs, zs: sorted line positions. heightAt(x, z) -> y. Optional skipCell(x0, x1, z0, z1) -> true leaves that cell out.
 * Returns { positions, normals, indices, columns, rows }; vertex (i, j) is at index j * columns + i.
 */
export function buildGrid({ xs, zs, heightAt, skipCell = null, normalStep = 0.4, dropY = null }) {
  const columns = xs.length;
  const rows = zs.length;
  const positions = new Float32Array(columns * rows * 3);
  const normals = new Float32Array(columns * rows * 3);
  const e = normalStep;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const x = xs[i];
      const z = zs[j];
      const k = (j * columns + i) * 3;
      const drop = dropY ? dropY(x, z) : 0;
      positions[k] = x;
      positions[k + 1] = heightAt(x, z) - drop;
      positions[k + 2] = z;
      const dx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const dz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      const len = Math.hypot(dx, 1, dz);
      normals[k] = -dx / len;
      normals[k + 1] = 1 / len;
      normals[k + 2] = -dz / len;
    }
  }

  const big = columns * rows > 65535;
  const tris = [];
  const y = (i, j) => positions[(j * columns + i) * 3 + 1];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < columns - 1; i++) {
      if (skipCell && skipCell(xs[i], xs[i + 1], zs[j], zs[j + 1])) continue;
      const a = j * columns + i; // (x0, z0)
      const b = a + 1; // (x1, z0)
      const c = a + columns; // (x0, z1)
      const d = c + 1; // (x1, z1)
      // split along the diagonal that joins the two heights that are closer together: fewer creases on a slope
      if (Math.abs(y(i, j) - y(i + 1, j + 1)) <= Math.abs(y(i + 1, j) - y(i, j + 1))) {
        tris.push(a, c, d, a, d, b);
      } else {
        tris.push(a, c, b, b, c, d);
      }
    }
  }
  const indices = big ? Uint32Array.from(tris) : Uint16Array.from(tris);
  return { positions, normals, indices, columns, rows };
}

/**
 * Height of the mesh (what the eye sees) at (x, z): linear inside the triangle that holds the point.
 * Only for a grid built without skipped cells (the cells are then stored in order, six indices each).
 */
export function meshHeightAt(grid, xs, zs, x, z) {
  const { positions, columns, indices } = grid;
  let i = 0;
  let j = 0;
  while (i < xs.length - 2 && xs[i + 1] <= x) i++;
  while (j < zs.length - 2 && zs[j + 1] <= z) j++;
  const cell = (j * (columns - 1) + i) * 6;
  // the positions are 32-bit and the lines are 64-bit: a point exactly on a line can be a hair outside both triangles.
  // So take the triangle the point is "most inside" (the largest smallest barycentric weight) instead of demanding it be inside.
  let bestInside = -Infinity;
  let height = NaN;
  for (let t = cell; t < cell + 6; t += 3) {
    const ia = indices[t];
    const ib = indices[t + 1];
    const ic = indices[t + 2];
    const ax = positions[ia * 3];
    const az = positions[ia * 3 + 2];
    const bx = positions[ib * 3];
    const bz = positions[ib * 3 + 2];
    const cx = positions[ic * 3];
    const cz = positions[ic * 3 + 2];
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
    const l3 = 1 - l1 - l2;
    const inside = Math.min(l1, l2, l3);
    if (inside > bestInside) {
      bestInside = inside;
      height = l1 * positions[ia * 3 + 1] + l2 * positions[ib * 3 + 1] + l3 * positions[ic * 3 + 1];
    }
  }
  return height;
}
