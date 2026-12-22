// The far-away soldier: the whole figure (body, legs, arms, weapon) as ONE mesh, baked in a stance. Soldiers that are only a few
// pixels tall do not need a walking cycle or aiming; one draw call and a few hundred triangles do the job, and a match with a full
// room stays light enough for a phone. Pure maths (no three.js), the pose numbers are the ones of model.js POSES.
//
// The figure is put together exactly like soldiers.js poses the near model: the body hangs from the hip joint and turns by
// frame + torso, the legs by frame, the arms and the weapon sit at the shoulders (torsoPoint) and keep level because the aim group
// takes away what the body tips. A dead soldier's arms hang with the body and his weapon lies on the ground beside him.
// Colours carry four numbers: the camouflage alpha is 1 on cloth, 0 on everything that keeps its own colour (including the weapon,
// which here uses the cloth material too).
import { buildGunLod } from '../guns/build.js';
import { AIM_ORIGIN, DEAD_GUN, FAR, HIP_X, LIMP_HANDS, POSES, buildArms, buildSoldier, camoAlpha, torsoPoint } from './model.js';

/** The stances a far soldier can be in (the lying ones are the dead). */
export const PROXY_POSES = Object.freeze(['stand', 'crouch', 'prone', 'fallen', 'supine']);

/** A far weapon has at most this many triangles (the test checks every weapon against it). */
export const PROXY_GUN_TRIANGLES = 300;
/**
 * How much of each weapon a far soldier carries: the weapon without its parts smaller than this many metres (the finest cut that
 * stays within PROXY_GUN_TRIANGLES; a fixed table because searching for it costs a few build passes on a phone).
 */
export const PROXY_GUN_SIZE = Object.freeze({
  sig716: 0.09, ak203: 0.09, insas: 0.12, tavor: 0.12, asmi: 0.05, svd: 0.16, trg42: 0.16, vidhwansak: 0.22, negev: 0.07, pistol9mm: 0.05, carlGustaf: 0.16
});
/** The weapon's colours come from a metal/polymer material; the matte cloth material needs them a little lighter. */
const GUN_LIGHTEN = 1.25;

/** The weapon for a far soldier ({ id, all, meta }, simple shapes without the small parts), or null for an unknown weapon. */
export function proxyGun(weaponId) {
  return buildGunLod(weaponId, PROXY_GUN_SIZE[weaponId] ?? 0.1);
}

const bases = new WeakMap(); // outfit -> its far body and legs (the same for every weapon and stance)

/** Vertex data turned about z, then about y, then about x (the order of a three.js Euler XYZ), then moved: new positions and normals. */
function moved(data, { rz = 0, ry = 0, rx = 0, offset = [0, 0, 0] } = {}) {
  const n = data.vertexCount;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const turn = (src, i, out, o) => {
    const x0 = src[i];
    const y1 = src[i + 1] * cz + x0 * sz;
    const x = x0 * cz - src[i + 1] * sz;
    const z = src[i + 2];
    const y = y1;
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    out[i] = x1 + o[0];
    out[i + 1] = y * cx - z1 * sx + o[1];
    out[i + 2] = y * sx + z1 * cx + o[2];
  };
  const none = [0, 0, 0];
  for (let i = 0; i < n * 3; i += 3) {
    turn(data.position, i, position, offset);
    turn(data.normal, i, normal, none);
  }
  return { position, normal, vertexCount: n };
}

/**
 * One soldier in one stance, merged: { position, normal, color (r, g, b, alpha per vertex), uv, vertexCount }.
 * `hold` is how the weapon is carried (model.js gunHold) and `gunData` the (simplified) weapon's merged vertex data, both in aim space.
 */
export function buildProxy(outfit, poseKey, hold, gunData) {
  const key = PROXY_POSES.includes(poseKey) ? poseKey : 'stand';
  const pose = POSES[key];
  const dead = key === 'fallen' || key === 'supine';
  const opts = { detail: FAR, useMap: true };
  let base = bases.get(outfit);
  if (!base) bases.set(outfit, (base = buildSoldier(outfit, opts)));
  const hands = dead ? LIMP_HANDS : hold; // a dead soldier's arms hang, a live one's hold the weapon
  const arms = buildArms(outfit, hands.right, hands.left, opts);
  const legs = pose.legs === 'crouch' ? base.legs.crouch : base.legs.stand;
  const shoulder = torsoPoint(key, AIM_ORIGIN);
  const shoulderAt = [0, shoulder.y, shoulder.z];
  const bodyTurn = pose.frame + pose.torso;

  const pieces = [];
  const cloth = (data, geo) => pieces.push({ ...geo, uv: data.uv, color: camoAlpha(data) });
  cloth(base.body, moved(base.body, { rx: bodyTurn, offset: [0, pose.hipY, pose.hipZ] }));
  legs.forEach((leg, i) => cloth(leg, moved(leg, { rx: pose.frame, offset: [i ? HIP_X : -HIP_X, pose.hipY, pose.hipZ] })));
  // the arms of a live soldier stay level with the aim (the near model's aim group takes away what the body tips); dead ones go with the body
  cloth(arms, moved(arms, { rx: dead ? bodyTurn : 0, offset: shoulderAt }));
  if (gunData) {
    // in the hands, or lying on the ground beside a dead soldier
    const rest = DEAD_GUN[key];
    const geo = rest
      ? moved(gunData, { rz: rest.roll, ry: rest.yaw, offset: rest.pos })
      : moved(moved(gunData, { ry: hold.yaw, offset: hold.pos }), { offset: shoulderAt });
    const color = new Float32Array(gunData.vertexCount * 4);
    for (let i = 0; i < gunData.vertexCount; i++) {
      color[i * 4] = Math.min(1, gunData.color[i * 3] * GUN_LIGHTEN);
      color[i * 4 + 1] = Math.min(1, gunData.color[i * 3 + 1] * GUN_LIGHTEN);
      color[i * 4 + 2] = Math.min(1, gunData.color[i * 3 + 2] * GUN_LIGHTEN);
      color[i * 4 + 3] = 0; // the weapon is not cloth: no camouflage picture
    }
    pieces.push({ ...geo, uv: gunData.uv ?? new Float32Array(gunData.vertexCount * 2), color });
  }

  const total = pieces.reduce((sum, p) => sum + p.vertexCount, 0);
  const out = {
    position: new Float32Array(total * 3), normal: new Float32Array(total * 3),
    color: new Float32Array(total * 4), uv: new Float32Array(total * 2), vertexCount: total
  };
  let at = 0;
  for (const p of pieces) {
    out.position.set(p.position, at * 3);
    out.normal.set(p.normal, at * 3);
    out.color.set(p.color, at * 4);
    out.uv.set(p.uv, at * 2);
    at += p.vertexCount;
  }
  return out;
}
