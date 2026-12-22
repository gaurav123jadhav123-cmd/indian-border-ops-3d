// The soldier models: real proportions, a triangle count a phone can afford, camouflage that only covers cloth, arms that reach the
// weapon's grips, poses that match the eye heights the game uses, and the walking cycle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EYE_HEIGHT, STANCE_SCALE } from '../../js/shared/world.js';
import { MODELLED, buildGun } from '../../js/render/guns/build.js';
import { bounds, concat } from '../../js/render/modelkit.js';
import { buildGunLod } from '../../js/render/guns/build.js';
import { CAMOS, CAMO_SIZE, PLAIN_UV, camoMean, paintCamo } from '../../js/render/soldier/camo.js';
import {
  AIM_ORIGIN, ARM_REACH, CROUCH_HIP_Y, FORE, HIP_X, HIP_Y, LEG_FLEX, OUTFITS, POSES, SHOULDER, UPPER,
  FAR, buildArms, buildLegFrames, buildSoldier, camoAlpha, elbowFor, gunHold, soldierTriangles, torsoPoint
} from '../../js/render/soldier/model.js';
import { Gait, cycleLength, fallProgress, flexIndex, gaitShape, hipDrop, legAt } from '../../js/render/soldier/gait.js';
import { GUN_LOD_SIZE, LOD_DEFAULT, LOD_SLACK, RIG_KEEP, chooseRigs, lodFor } from '../../js/render/soldier/lod.js';
import { PROXY_GUN_SIZE, PROXY_GUN_TRIANGLES, PROXY_POSES, buildProxy, proxyGun } from '../../js/render/soldier/proxy.js';
import { QUALITY_PRESETS } from '../../js/render/quality.js';

const finite = (arr) => arr.every((v) => Number.isFinite(v));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const OUTFIT_IDS = Object.keys(OUTFITS);

test('the two outfits are different and complete', () => {
  assert.deepEqual(OUTFIT_IDS.sort(), ['bharat', 'opfor']);
  assert.notEqual(OUTFITS.bharat.camo, OUTFITS.opfor.camo);
  for (const o of Object.values(OUTFITS)) {
    for (const key of ['camo', 'vest', 'boots', 'gloves', 'skin', 'hair', 'pack', 'belt', 'strap']) assert.ok(o[key] !== undefined, `${o.id} lacks ${key}`);
    assert.ok(CAMOS[o.camo], `${o.id} wears an unknown camouflage`);
  }
});

test('triangle budget per detail level: crude enough for a phone at low, rich at high', () => {
  const limits = [[300, 1100], [1200, 2400], [2500, 4800]]; // body + both legs
  for (const id of OUTFIT_IDS) {
    for (let detail = 0; detail < 3; detail++) {
      const t = soldierTriangles(OUTFITS[id], { detail, useMap: false });
      assert.ok(t >= limits[detail][0], `${id} detail ${detail} is too crude: ${t}`);
      assert.ok(t <= limits[detail][1], `${id} detail ${detail} is too heavy: ${t}`);
    }
  }
  const more = soldierTriangles(OUTFITS.bharat, { detail: 2, useMap: false });
  const less = soldierTriangles(OUTFITS.bharat, { detail: 0, useMap: false });
  assert.ok(more > less * 3, 'the detail levels should differ clearly');
});

test('every part is made of finished triangles with finite numbers', () => {
  const s = buildSoldier(OUTFITS.bharat, { detail: 1, useMap: true });
  const all = [s.body, ...s.legs.stand, ...s.legs.crouch, ...buildLegFrames(OUTFITS.bharat, 1, { detail: 1 })];
  for (const d of all) {
    assert.equal(d.vertexCount % 3, 0);
    assert.ok(finite(d.position) && finite(d.normal) && finite(d.color) && finite(d.uv));
    assert.equal(d.position.length, d.vertexCount * 3);
  }
});

test('a standing soldier is real size: helmet at about 1.8 m, boot soles on the ground, shoulders where the arms attach', () => {
  const s = buildSoldier(OUTFITS.bharat, { detail: 1, useMap: false });
  const body = bounds(s.body);
  const legs = bounds(concat([...s.legs.stand]));
  const top = HIP_Y + body.max[1];
  const bottom = HIP_Y + legs.min[1];
  assert.ok(top > 1.75 && top < 1.9, `helmet top ${top.toFixed(2)}`);
  assert.ok(Math.abs(bottom) < 0.02, `soles at ${bottom.toFixed(3)}`);
  // the body is about as wide as a person with a vest on, and not deeper than a person with a pack
  const width = body.max[0] - body.min[0];
  const depth = body.max[2] - body.min[2];
  assert.ok(width > 0.45 && width < 0.7, `width ${width.toFixed(2)}`);
  assert.ok(depth > 0.45 && depth < 0.8, `depth ${depth.toFixed(2)}`);
  // the soldier is balanced over the player's position: the pack is behind (+z), the chest pouches in front
  assert.ok(body.max[2] > -body.min[2], 'the pack sticks out behind');
  // each leg hangs below its own hip joint, the legs side by side
  const left = bounds(s.legs.stand[0]);
  const right = bounds(s.legs.stand[1]);
  assert.ok(left.max[0] < right.max[0] && Math.abs(left.max[0] + right.min[0]) < 0.02, 'the legs mirror each other');
  assert.ok(HIP_X > 0.08 && HIP_X < 0.12);
  assert.ok(SHOULDER.right[0] > 0.18 && SHOULDER.right[0] < 0.24 && SHOULDER.left[0] === -SHOULDER.right[0]);
});

test('crouched legs put the boots on the ground from the lower hip', () => {
  const s = buildSoldier(OUTFITS.bharat, { detail: 1, useMap: false });
  for (const leg of s.legs.crouch) {
    const b = bounds(leg);
    assert.ok(Math.abs(CROUCH_HIP_Y + b.min[1]) < 0.03, `crouched sole at ${(CROUCH_HIP_Y + b.min[1]).toFixed(3)}`);
    assert.ok(b.min[2] < -0.3, 'the knee and toe point forward');
  }
});

test('the swinging leg has five knee bends, the same shape inside, the knee bending backwards', () => {
  assert.equal(LEG_FLEX.length, 5);
  assert.equal(LEG_FLEX[0], 0);
  for (let i = 1; i < LEG_FLEX.length; i++) assert.ok(LEG_FLEX[i] > LEG_FLEX[i - 1]);
  for (const side of [-1, 1]) {
    const frames = buildLegFrames(OUTFITS.bharat, side, { detail: 1 });
    assert.equal(frames.length, LEG_FLEX.length);
    const flat = bounds(frames[0]).min[1];
    let prevBack = -Infinity;
    for (const f of frames) {
      assert.equal(f.vertexCount, frames[0].vertexCount);
      const b = bounds(f);
      // the toes tip down a little as the knee bends, but the foot never sinks into the ground by more than a couple of centimetres
      assert.ok(b.min[1] >= flat - 0.03, 'the foot does not sink');
      // bending the knee moves the foot back
      assert.ok(b.max[2] >= prevBack - 1e-6, 'the foot moves back as the knee bends');
      prevBack = b.max[2];
    }
    assert.ok(bounds(frames[4]).min[1] > flat + 0.08, 'a fully bent knee lifts the foot clearly');
  }
});

test('camouflage pictures: deterministic, opaque, four tones, an average that matches the flat colour', () => {
  for (const name of Object.keys(CAMOS)) {
    const a = paintCamo(name, 64, 5);
    const b = paintCamo(name, 64, 5);
    const c = paintCamo(name, 64, 6);
    assert.deepEqual([...a], [...b], `${name} is not repeatable`);
    assert.notDeepEqual([...a], [...c], `${name} ignores its seed`);
    const tones = new Set();
    let r = 0, g = 0, bl = 0;
    for (let i = 0; i < a.length; i += 4) {
      assert.equal(a[i + 3], 255);
      tones.add((a[i] << 16) | (a[i + 1] << 8) | a[i + 2]);
      r += a[i]; g += a[i + 1]; bl += a[i + 2];
    }
    assert.equal(tones.size, 4, `${name} should use four tones`);
    const n = a.length / 4;
    const mean = camoMean(name);
    // the picture's average is in the same family as the flat colour used when there is no picture
    assert.ok(Math.abs(r / n - ((mean >> 16) & 255)) < 28 && Math.abs(g / n - ((mean >> 8) & 255)) < 28 && Math.abs(bl / n - (mean & 255)) < 28, `${name} average differs from its flat colour`);
  }
  assert.equal(CAMO_SIZE, 256);
});

test('camouflage only covers cloth: plain parts (skin, boots, straps, gloves) keep their own colour', () => {
  const s = buildSoldier(OUTFITS.bharat, { detail: 1, useMap: true });
  for (const d of [s.body, s.legs.stand[0], s.legs.crouch[1]]) {
    const rgba = camoAlpha(d);
    assert.equal(rgba.length, d.vertexCount * 4);
    let cloth = 0, plain = 0;
    for (let i = 0; i < d.vertexCount; i++) {
      const a = rgba[i * 4 + 3];
      assert.ok(a === 0 || a === 1);
      if (a === 1) { cloth++; assert.equal(rgba[i * 4], 1); assert.equal(rgba[i * 4 + 1], 1); assert.equal(rgba[i * 4 + 2], 1); } else plain++;
      assert.equal(d.uv[i * 2] === PLAIN_UV, a === 0);
    }
    assert.ok(cloth > d.vertexCount * 0.15, 'cloth should be a good part of the soldier');
    assert.ok(plain > d.vertexCount * 0.1, 'skin, boots and gear should be a good part too');
  }
  // without a picture the cloth takes the pattern's average colour instead of white
  const flat = buildSoldier(OUTFITS.bharat, { detail: 1, useMap: false });
  const d = flat.body;
  const mean = camoMean('dpm');
  let found = false;
  for (let i = 0; i < d.vertexCount && !found; i++) found = d.uv[i * 2] !== PLAIN_UV && d.color[i * 3] > 0.02 && d.color[i * 3] < 0.4 && d.color[i * 3 + 1] > d.color[i * 3 + 2];
  assert.ok(found && mean > 0, 'cloth is a flat olive when there is no picture');
});

test('two-bone arm IK keeps the bones their real length and bends the elbow down and outwards', () => {
  for (const side of [-1, 1]) {
    const shoulder = side > 0 ? SHOULDER.right : SHOULDER.left;
    for (const hand of [[side * 0.1, -0.1, -0.4], [side * 0.15, 0.05, -0.5], [0, -0.2, -0.3], [side * 0.3, -0.25, -0.2]]) {
      const e = elbowFor(shoulder, hand, side);
      assert.ok(finite(e));
      const upper = dist(shoulder, e);
      const fore = dist(e, hand);
      assert.ok(Math.abs(upper - UPPER) < 0.01, `upper arm ${upper.toFixed(3)}`);
      assert.ok(Math.abs(fore - FORE) < 0.015, `forearm ${fore.toFixed(3)}`);
      const mid = [(shoulder[0] + hand[0]) / 2, (shoulder[1] + hand[1]) / 2, (shoulder[2] + hand[2]) / 2];
      assert.ok(e[1] < mid[1] + 0.001, 'the elbow hangs below the line from shoulder to hand');
    }
    // a hand out of reach: the arm stretches straight toward it, no NaN
    const far = elbowFor(shoulder, [side * 0.2, 0, -2], side);
    assert.ok(finite(far));
    assert.ok(dist(shoulder, far) <= UPPER + 1e-6);
  }
});

test('every weapon is held with both hands on its grips, within reach, with the butt at the shoulder', () => {
  for (const id of MODELLED) {
    const g = buildGun(id);
    const rear = bounds(g.all).max[2];
    const h = gunHold(id, g.meta, rear);
    assert.ok(finite(h.pos) && finite(h.right) && finite(h.left), id);
    assert.ok(dist(h.right, SHOULDER.right) <= ARM_REACH - 0.03 + 1e-9, `${id}: the trigger hand cannot reach (${dist(h.right, SHOULDER.right).toFixed(2)})`);
    assert.ok(dist(h.left, SHOULDER.left) <= ARM_REACH - 0.04 + 1e-9, `${id}: the supporting hand cannot reach (${dist(h.left, SHOULDER.left).toFixed(2)})`);
    if (id !== 'pistol9mm') {
      const butt = h.pos[2] + rear * Math.cos(h.yaw);
      assert.ok(butt > -0.25 && butt < 0.2, `${id}: the butt is ${butt.toFixed(2)} m from the shoulder plane`);
      assert.ok(h.pos[0] > 0.07 && h.pos[0] < 0.2, `${id}: held on the right shoulder`);
      assert.ok(h.yaw > 0 && h.yaw < 0.2, `${id}: turned a little in toward the middle`);
      assert.ok(h.right[2] - h.left[2] >= 0.07, `${id}: the supporting hand is clearly ahead of the trigger hand`);
    } else {
      assert.ok(h.pos[2] < -0.3, 'a pistol is held out in front');
    }
    const arms = buildArms(OUTFITS.bharat, h.right, h.left, { detail: 1, useMap: true });
    assert.ok(finite(arms.position));
    const tris = arms.vertexCount / 3;
    assert.ok(tris > 150 && tris < 700, `${id}: arms ${tris}`);
    // the arms stay inside a box around the shoulders and the weapon
    const b = bounds(arms);
    assert.ok(b.min[0] > -0.4 && b.max[0] < 0.4 && b.max[2] < 0.15 && b.min[2] > -1.0, `${id}: arms wander`);
  }
});

test('stance poses match the eye heights the game uses, and the head the hit spheres of the server', () => {
  const eye = { stand: [0, 0.738, -0.1], crouch: [0, 0.738, -0.1], prone: [0, 0.738, -0.1] };
  for (const stance of ['stand', 'crouch', 'prone']) {
    const e = torsoPoint(stance, eye[stance]);
    assert.ok(Math.abs(e.y - EYE_HEIGHT[stance]) < 0.12, `${stance}: eyes at ${e.y.toFixed(2)} m, the game says ${EYE_HEIGHT[stance]}`);
    const head = torsoPoint(stance, [0, 0.745, 0]);
    const serverHead = 1.62 * STANCE_SCALE[stance];
    const tolerance = stance === 'prone' ? 0.25 : 0.12;
    assert.ok(Math.abs(head.y - serverHead) < tolerance, `${stance}: head at ${head.y.toFixed(2)}, hit sphere at ${serverHead.toFixed(2)}`);
    assert.ok(Math.abs(head.z) < 0.3, `${stance}: the head is near where the player stands (${head.z.toFixed(2)})`);
  }
  // shoulders: the rifle height drops with the stance, standing shoulders about 1.4 m
  const s = torsoPoint('stand', AIM_ORIGIN).y;
  const c = torsoPoint('crouch', AIM_ORIGIN).y;
  const p = torsoPoint('prone', AIM_ORIGIN).y;
  assert.ok(s > 1.3 && s < 1.5 && c < s - 0.3 && p < c - 0.4 && p > 0.15);
  // lying down (prone, fallen, on the back) puts the body flat on the ground
  for (const lying of ['prone', 'fallen', 'supine']) {
    const pose = POSES[lying];
    assert.ok(Math.abs(Math.abs(pose.frame) - Math.PI / 2) < 1e-9, lying);
    assert.ok(pose.hipY < 0.4, lying);
  }
  assert.ok(POSES.supine.frame > 0 && POSES.fallen.frame < 0, 'on the back versus face down');
});

test('gait: still when standing, more swing and bend with speed, legs always opposite', () => {
  const still = gaitShape(0);
  assert.deepEqual([still.moving, still.hip, still.knee, still.lean], [0, 0, 0, 0]);
  let prev = gaitShape(1);
  for (const v of [2, 4, 6.2, 9.2]) {
    const g = gaitShape(v);
    assert.ok(g.hip >= prev.hip && g.knee >= prev.knee && g.lean >= prev.lean, `speed ${v}`);
    assert.ok(g.hip <= 0.8 && g.knee <= 1.2 + 1e-9 && g.lean <= 0.18 + 1e-9);
    prev = g;
  }
  const run = gaitShape(6.2);
  for (let i = 0; i < 24; i++) {
    const phase = (i / 24) * Math.PI * 2;
    const a = legAt(phase, run);
    const b = legAt(phase + Math.PI, run);
    assert.ok(Math.abs(a.hip + b.hip) < 1e-9, 'the hips swing in opposite directions');
    assert.ok(a.flex >= 0 && a.flex <= run.knee + 1e-9);
    // the knee only bends while the leg swings forward
    if (Math.cos(phase) <= 0) assert.equal(a.flex, 0);
    assert.ok(a.flex === 0 || b.flex === 0, 'one leg is always planted');
  }
  assert.equal(flexIndex(0, LEG_FLEX), 0);
  assert.equal(flexIndex(1.3, LEG_FLEX), LEG_FLEX.length - 1);
  assert.equal(flexIndex(0.61, LEG_FLEX), 2);
  assert.equal(hipDrop(0), 0);
  assert.ok(hipDrop(0.5) > 0.08 && hipDrop(0.5) < 0.12);
  assert.ok(cycleLength(9.2) > cycleLength(6.2) && cycleLength(6.2) > cycleLength(2));
});

test('the walking cycle follows the ground covered, forwards and backwards, and ignores jumps', () => {
  const g = new Gait(0);
  const yaw = 0; // faces -z
  let t = 1000;
  let z = 0;
  g.update(0, z, t, yaw);
  for (let i = 0; i < 60; i++) { // one second at 6 m/s toward -z (forwards)
    t += 1000 / 60;
    z -= 0.1;
    g.update(0, z, t, yaw);
  }
  assert.ok(Math.abs(g.speed - 6) < 0.5, `speed ${g.speed}`);
  const expected = (Math.PI * 2 * 6) / cycleLength(6);
  assert.ok(g.phase > expected * 0.8 && g.phase < expected * 1.2, `phase ${g.phase} vs ${expected}`);
  const before = g.phase;
  for (let i = 0; i < 30; i++) { // backwards for half a second
    t += 1000 / 60;
    z += 0.1;
    g.update(0, z, t, yaw);
  }
  assert.ok(g.phase < before + 0.01, 'walking backwards runs the cycle backwards');
  // a jump (respawn) stops the walk instead of running a huge phase
  const p = g.phase;
  g.update(50, 50, t + 16, yaw);
  assert.equal(g.speed, 0);
  assert.equal(g.phase, p);
  // the same instant twice changes nothing
  const s = g.speed;
  g.update(50, 50, t + 16, yaw);
  assert.equal(g.speed, s);
  // standing still keeps the legs where they are
  const q = g.phase;
  for (let i = 0; i < 90; i++) { t += 1000 / 60; g.update(50, 50, t + 16, yaw); }
  assert.ok(Math.abs(g.phase - q) < 1e-6 && g.speed < 0.2);
});

test('a falling soldier drops fast at first and ends flat', () => {
  assert.equal(fallProgress(0), 0);
  assert.equal(fallProgress(700), 1);
  assert.equal(fallProgress(5000), 1);
  let prev = 0;
  for (let ms = 0; ms <= 700; ms += 50) {
    const p = fallProgress(ms);
    assert.ok(p >= prev);
    prev = p;
  }
  assert.ok(fallProgress(175) > 0.4, 'the fall starts quickly');
});

test('building is repeatable: the same outfit gives the same numbers', () => {
  const a = buildSoldier(OUTFITS.opfor, { detail: 1, useMap: true });
  const b = buildSoldier(OUTFITS.opfor, { detail: 1, useMap: true });
  assert.deepEqual([...a.body.position], [...b.body.position]);
  assert.deepEqual([...a.legs.crouch[1].color], [...b.legs.crouch[1].color]);
});

test('distance levels: near, middle and far, with slack so a soldier on a border does not flicker', () => {
  const range = LOD_DEFAULT;
  assert.equal(lodFor(0), 0);
  assert.equal(lodFor(range.near - 1), 0);
  assert.equal(lodFor(range.near + LOD_SLACK + 1), 1);
  assert.equal(lodFor(range.far + LOD_SLACK + 1), 2);
  assert.equal(lodFor(500), 2);
  // coming closer: a soldier keeps the cruder level until it is clearly inside the border
  assert.equal(lodFor(range.near + 1, 1), 1);
  assert.equal(lodFor(range.near - LOD_SLACK - 1, 1), 0);
  assert.equal(lodFor(range.near + 1, 0), 0);
  assert.equal(lodFor(range.far - 1, 2), 2);
  assert.equal(lodFor(range.far - LOD_SLACK - 1, 2), 1);
  // walking out and back in over the borders never changes level twice within the slack
  let level = 0;
  const changes = [];
  for (let d = 10; d <= 120; d += 0.5) { const l = lodFor(d, level); if (l !== level) changes.push(d); level = l; }
  for (let d = 120; d >= 10; d -= 0.5) { const l = lodFor(d, level); if (l !== level) changes.push(d); level = l; }
  assert.equal(changes.length, 4);
  assert.ok(GUN_LOD_SIZE[0] === 0 && GUN_LOD_SIZE[1] < GUN_LOD_SIZE[2]);
  assert.ok(range.near < range.far);
});

test('every quality setting has its own distances and a cap on soldiers with the full models', () => {
  const { low, medium, high } = QUALITY_PRESETS;
  for (const q of [low, medium, high]) {
    const r = q.soldierLod;
    assert.ok(r && r.near > LOD_SLACK && r.far >= r.near && r.rigs >= 2 && r.rigs <= 12, q.name);
    assert.ok(Object.isFrozen(r));
  }
  // the better the setting, the further soldiers keep their detail and the more of them have it
  assert.ok(low.soldierLod.near < medium.soldierLod.near && medium.soldierLod.near < high.soldierLod.near);
  assert.ok(low.soldierLod.far < medium.soldierLod.far && medium.soldierLod.far < high.soldierLod.far);
  assert.ok(low.soldierLod.rigs < medium.soldierLod.rigs && medium.soldierLod.rigs < high.soldierLod.rigs);
  // low draws the cheapest shapes already, so it goes straight from the full model to the far one (no middle level, whichever way you walk)
  assert.equal(low.soldierLod.near, low.soldierLod.far);
  let seen = new Set();
  let level = 0;
  for (let d = 0; d <= 150; d += 0.5) { level = lodFor(d, level, low.soldierLod); seen.add(level); }
  for (let d = 150; d >= 0; d -= 0.5) { level = lodFor(d, level, low.soldierLod); seen.add(level); }
  assert.deepEqual([...seen].sort(), [0, 2]);
});

test('only the nearest few soldiers in view get the full models, and a tie does not make them swap places', () => {
  const list = [{ id: 'a', dist: 40, rig: false }, { id: 'b', dist: 10, rig: false }, { id: 'c', dist: 25, rig: true }, { id: 'd', dist: 12, rig: false }];
  assert.deepEqual([...chooseRigs(list, 2)].sort(), ['b', 'd']);
  assert.deepEqual([...chooseRigs(list, 3)].sort(), ['b', 'c', 'd']);
  assert.equal(chooseRigs(list, 0).size, 0);
  assert.equal(chooseRigs(list, 10).size, 4);
  assert.equal(chooseRigs([], 3).size, 0);
  // the one that already has the full model counts as a bit nearer...
  assert.ok(RIG_KEEP < 1 && RIG_KEEP > 0.5);
  assert.deepEqual([...chooseRigs([{ id: 'x', dist: 20, rig: false }, { id: 'y', dist: 20.5, rig: true }], 1)], ['y']);
  // ...but only a bit
  assert.deepEqual([...chooseRigs([{ id: 'x', dist: 10, rig: false }, { id: 'y', dist: 20, rig: true }], 1)], ['x']);
  // the list is not reordered
  assert.deepEqual(list.map((e) => e.id), ['a', 'b', 'c', 'd']);
});

// ------------------------------------------------------------------------------------------------ the far soldier (one mesh)
const holdOf = (id) => {
  const full = buildGun(id);
  return gunHold(id, full.meta, bounds(full.all).max[2]);
};
const farOf = (pose, weapon = 'sig716', outfit = OUTFITS.bharat) => buildProxy(outfit, pose, holdOf(weapon), proxyGun(weapon).all);

test('the far soldier is a few hundred triangles in every stance with every weapon, far less than the near one', () => {
  for (const id of MODELLED) {
    const gun = proxyGun(id);
    assert.ok(gun, id);
    const tris = gun.all.vertexCount / 3;
    assert.ok(tris >= 20, `${id}: the far weapon is only ${tris} triangles`);
    // the weapon is cut down to a few hundred triangles at most, by the size table (a new weapon model needs an entry)
    assert.ok(PROXY_GUN_SIZE[id] > 0, `${id} has no far size`);
    assert.ok(tris <= PROXY_GUN_TRIANGLES, `${id}: the far weapon has ${tris} triangles`);
    for (const pose of PROXY_POSES) {
      const d = farOf(pose, id);
      const t = d.vertexCount / 3;
      assert.ok(t >= 350 && t <= 800, `${id} ${pose}: ${t} triangles`);
      assert.equal(d.position.length, d.vertexCount * 3);
      assert.equal(d.normal.length, d.vertexCount * 3);
      assert.equal(d.color.length, d.vertexCount * 4);
      assert.equal(d.uv.length, d.vertexCount * 2);
      assert.ok(finite(d.position) && finite(d.normal) && finite(d.color) && finite(d.uv), `${id} ${pose}: not finite`);
    }
  }
  assert.equal(proxyGun('nope'), null);
  // against the near model on the lowest setting (body, legs, arms, weapon)
  const hold = holdOf('sig716');
  const nearTris = soldierTriangles(OUTFITS.bharat, { detail: 0, useMap: false }) + buildArms(OUTFITS.bharat, hold.right, hold.left, { detail: 0 }).vertexCount / 3 + buildGunLod('sig716', GUN_LOD_SIZE[1]).all.vertexCount / 3;
  const farTris = farOf('stand').vertexCount / 3;
  assert.ok(farTris < nearTris * 0.55, `the far soldier (${farTris}) should be about half of the cheapest near one (${nearTris}) or less`);
  assert.ok(soldierTriangles(OUTFITS.bharat, { detail: FAR, useMap: false }) < 360);
});

test('the far soldier is as big as the near one in every stance', () => {
  const stand = bounds(farOf('stand'));
  assert.ok(stand.max[1] > 1.75 && stand.max[1] < 1.9, `helmet top ${stand.max[1]}`);
  assert.ok(Math.abs(stand.min[1]) < 0.03, `soles ${stand.min[1]}`);
  assert.ok(stand.max[0] - stand.min[0] > 0.45 && stand.max[0] - stand.min[0] < 0.75, 'width');
  assert.ok(stand.min[2] < -0.5 && stand.max[2] > 0.25 && stand.max[2] < 0.45, 'the weapon in front, the pack behind');
  // every stance puts the top of the helmet where the near model does (same pose numbers), and keeps the soles on the ground
  for (const pose of ['stand', 'crouch', 'prone']) {
    const top = torsoPoint(pose, [0, 0.9, 0]);
    const b = bounds(farOf(pose));
    assert.ok(b.max[1] >= top.y - 0.06 && b.max[1] <= top.y + 0.3, `${pose}: top ${b.max[1]} vs ${top.y}`);
    assert.ok(b.min[1] > -0.1 && b.min[1] < 0.06, `${pose}: lowest point ${b.min[1]}`);
  }
  const crouch = bounds(farOf('crouch'));
  assert.ok(crouch.max[1] < stand.max[1] - 0.3 && crouch.max[1] > 1.2);
  // lying down: low and long
  for (const pose of ['prone', 'fallen', 'supine']) {
    const b = bounds(farOf(pose));
    assert.ok(b.max[1] < 0.9, `${pose} is ${b.max[1]} high`);
    assert.ok(b.max[2] - b.min[2] > 1.6, `${pose} is only ${b.max[2] - b.min[2]} long`);
  }
  // soldiers have no thickness problems: same outfit gives the same shape every time
  assert.deepEqual([...farOf('prone').position], [...farOf('prone').position]);
});

test('the far soldier keeps the camouflage on cloth only: the weapon and the gear keep their own colours', () => {
  const gun = proxyGun('ak203');
  const d = buildProxy(OUTFITS.opfor, 'stand', holdOf('ak203'), gun.all);
  const n = d.vertexCount;
  const gunStart = n - gun.all.vertexCount;
  let cloth = 0;
  for (let i = 0; i < n; i++) {
    const a = d.color[i * 4 + 3];
    assert.ok(a === 0 || a === 1, `alpha ${a}`);
    if (a === 1) cloth++;
    if (i >= gunStart) assert.equal(a, 0, 'the weapon is not cloth');
    for (let k = 0; k < 3; k++) assert.ok(d.color[i * 4 + k] >= 0 && d.color[i * 4 + k] <= 1);
  }
  assert.ok(cloth > n * 0.25 && cloth < n * 0.8, `cloth is ${cloth} of ${n} vertices`);
  // the two outfits differ in colour of the gear
  const a = farOf('stand', 'sig716', OUTFITS.bharat);
  const b = farOf('stand', 'sig716', OUTFITS.opfor);
  assert.notDeepEqual([...a.color], [...b.color]);
});

test('a dead soldier lies down, his arms hang and his weapon lies on the ground beside him, in the far version too', () => {
  const alive = bounds(farOf('stand'));
  const hold = holdOf('ak203');
  const gun = proxyGun('ak203');
  const fallen = bounds(buildProxy(OUTFITS.bharat, 'fallen', hold, gun.all));
  const supine = bounds(buildProxy(OUTFITS.bharat, 'supine', hold, gun.all));
  assert.ok(fallen.max[1] < alive.max[1] * 0.5 && supine.max[1] < alive.max[1] * 0.5);
  // every weapon ends up on the ground at his side: not under the ground, not in the air, not through his body
  for (const id of MODELLED) {
    const g = proxyGun(id);
    for (const pose of ['fallen', 'supine']) {
      const dead = buildProxy(OUTFITS.bharat, pose, holdOf(id), g.all);
      const b = bounds(dead);
      assert.ok(b.min[1] > -0.2, `${id} ${pose}: lowest point ${b.min[1]}`);
      assert.ok(b.max[1] < 0.9, `${id} ${pose}: highest point ${b.max[1]}`);
      // the weapon is the last part of the data: all of it lies beside the body (x from 0.45 out) and close to the ground
      const from = dead.vertexCount - g.all.vertexCount;
      let lowest = Infinity, highest = -Infinity, nearest = Infinity;
      for (let i = from; i < dead.vertexCount; i++) {
        lowest = Math.min(lowest, dead.position[i * 3 + 1]);
        highest = Math.max(highest, dead.position[i * 3 + 1]);
        nearest = Math.min(nearest, dead.position[i * 3]);
      }
      assert.ok(nearest > 0.38, `${id} ${pose}: the weapon reaches ${nearest} m towards the body`);
      assert.ok(lowest > -0.12 && highest < 0.4, `${id} ${pose}: the weapon spans ${lowest}..${highest} m high`);
    }
  }
  // an unknown stance is a standing soldier
  assert.deepEqual([...buildProxy(OUTFITS.bharat, 'dancing', hold, gun.all).position], [...buildProxy(OUTFITS.bharat, 'stand', hold, gun.all).position]);
  // a live soldier carries the weapon at the shoulder instead
  const live = buildProxy(OUTFITS.bharat, 'stand', hold, gun.all);
  let weaponY = 0;
  for (let i = live.vertexCount - gun.all.vertexCount; i < live.vertexCount; i++) weaponY += live.position[i * 3 + 1];
  assert.ok(weaponY / gun.all.vertexCount > 1.1, 'the live weapon is at shoulder height');
});
