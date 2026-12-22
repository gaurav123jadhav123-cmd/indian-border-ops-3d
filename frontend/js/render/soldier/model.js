// A soldier built from real proportions (1.78 m, 8 heads): boots, trousers with cargo pockets, belt, blouse, plate carrier with
// magazine pouches, backpack, neck, head with ears and eyes, ballistic helmet with goggles and strap. Pure maths (modelkit parts
// merged to vertex data); three.js is only touched in soldiers.js.
//
// SPACE: the figure stands with its feet at y = 0 and faces -z (like the weapons). The upper body is built around the HIP JOINT
// (y = 0 is the hips, 0.93 m above the ground when standing), and each leg hangs from its own hip joint, so soldiers.js can turn
// the torso (lean, crouch) and swing the legs (walking) about the right points.
//
// Cloth parts carry `uvMode: 'box'` so the camouflage picture (camo.js) runs on across them; every other part has the marker
// texture coordinate PLAIN_UV, which camoAlpha() turns into vertex alpha 0 ("no camouflage": it keeps its own colour). With no
// picture (tests), cloth gets the pattern's average colour.
import { merge, concat, strut, place } from '../modelkit.js';
import { CAMOS, PLAIN_UV, camoMean } from './camo.js';

export const HEIGHT = 1.78;
export const HIP_Y = 0.93;          // standing
export const CROUCH_HIP_Y = 0.5;    // crouching
export const HIP_X = 0.095;         // each hip joint is this far from the centre line

/** The two outfits every soldier wears until characters choose theirs. All colours sRGB hex. */
export const OUTFITS = Object.freeze({
  bharat: {
    id: 'bharat', camo: 'dpm', vest: 0x4a5438, boots: 0x2a2018, gloves: 0x2b2d28, skin: 0xa8795a, hair: 0x1a1512,
    pack: 0x5b6443, belt: 0x2a2a24, strap: 0x23251f, helmet: 'ach', moustache: true, holster: true
  },
  opfor: {
    id: 'opfor', camo: 'arid', vest: 0x4a4137, boots: 0x2a2220, gloves: 0x2a2724, skin: 0x9a7358, hair: 0x15110e,
    pack: 0x62563f, belt: 0x2b2824, strap: 0x25221f, helmet: 'ach', moustache: false, holster: true
  }
});

// three levels of detail (Low, Medium, High quality settings): round parts get more sides, the big masses get rounded edges
// (a rounded box costs 108 triangles at rbox 1 and 300 at rbox 2, a plain box 12), the face gets its features. `tiny` = the small
// gear (pouches, straps, antenna, holster, goggles, ears ...)
const DETAIL = [
  { seg: 6, rbox: 0, sphereW: 6, sphereH: 4, lathe: 8, face: false, tiny: true },
  { seg: 8, rbox: 1, sphereW: 8, sphereH: 6, lathe: 11, face: true, tiny: true },
  { seg: 12, rbox: 2, sphereW: 12, sphereH: 9, lathe: 16, face: true, tiny: true }
];
/** The crudest version (proxy.js merges it into one single-mesh soldier for far away): only the big masses, no small gear. */
export const FAR = 'far';
const DETAIL_FAR = { seg: 5, rbox: 0, sphereW: 6, sphereH: 4, lathe: 6, face: false, tiny: false };
const detailOf = (detail) => (detail === FAR ? DETAIL_FAR : DETAIL[detail] ?? DETAIL[1]);

/** Style helpers: cloth uses the pattern, plain parts keep a colour of their own. */
function styles(outfit, useMap) {
  const mean = camoMean(outfit.camo);
  return {
    cloth: { color: useMap ? 0xffffff : mean, uvMode: 'box' },
    plain: (hex) => ({ color: hex, uvScale: 0, uvOffset: [PLAIN_UV, PLAIN_UV] })
  };
}

/** A tapered limb segment from a to b (radius rA at a, rB at b). */
export function limb(a, b, rA, rB, seg, style) {
  const s = strut(a, b, rA, { segments: seg, capped: true });
  return { ...s, args: [rB, rA, s.args[2], seg, true], ...style };
}

/** A block: big masses (rounding radius from 3 cm) get rounded edges where the detail level allows, small things stay plain boxes. */
const box = (w, h, d, r, pos, style, D, rot) => (r >= 0.03 && D.rbox > 0
  ? { shape: 'rbox', args: [w, h, d, r, D.rbox], pos, rot, ...style }
  : { shape: 'box', args: [w, h, d], pos, rot, ...style });
const ball = (r, pos, scale, style, D) => ({ shape: 'sphere', args: [r, D.sphereW, D.sphereH], pos, scale, ...style });

/** The body above the hips (hip joint = origin). */
export function bodyParts(outfit, { detail = 1, useMap = true } = {}) {
  const D = detailOf(detail);
  const { cloth, plain } = styles(outfit, useMap);
  const vest = plain(outfit.vest);
  const strap = plain(outfit.strap);
  const parts = [];
  // pelvis, waist, chest of the blouse, then the belt
  parts.push(box(0.35, 0.17, 0.23, 0.06, [0, 0, 0], cloth, D));
  parts.push(box(0.33, 0.24, 0.215, 0.07, [0, 0.17, 0], cloth, D));
  parts.push(box(0.40, 0.29, 0.25, 0.08, [0, 0.4, 0], cloth, D));
  if (D.tiny) parts.push(box(0.365, 0.045, 0.245, 0.015, [0, 0.045, 0], plain(outfit.belt), D));
  // shoulders (the arms attach here)
  if (D.tiny) for (const s of [-1, 1]) parts.push(ball(0.068, [s * 0.208, 0.5, 0], [1, 1, 1], cloth, D));
  // plate carrier: front and back plates, side bands, shoulder straps, the pouches in front
  parts.push(box(0.35, 0.37, 0.07, 0.025, [0, 0.37, -0.145], vest, D));
  parts.push(box(0.35, 0.36, 0.06, 0.025, [0, 0.37, 0.145], vest, D));
  if (D.tiny) {
    for (const s of [-1, 1]) {
      parts.push(box(0.055, 0.2, 0.27, 0.02, [s * 0.205, 0.28, 0], vest, D));
      parts.push(box(0.075, 0.03, 0.32, 0.01, [s * 0.115, 0.56, 0], vest, D));
    }
    for (const x of [-0.095, 0, 0.095]) {
      parts.push(box(0.082, 0.118, 0.05, 0.012, [x, 0.22, -0.195], plain(outfit.pack), D));
      parts.push(box(0.086, 0.034, 0.054, 0.008, [x, 0.27, -0.196], strap, D));
    }
    parts.push(box(0.12, 0.09, 0.045, 0.012, [0.07, 0.43, -0.18], plain(outfit.pack), D));            // chest pocket
    parts.push(box(0.05, 0.1, 0.06, 0.015, [-0.115, 0.42, -0.17], strap, D));                         // radio handset
    parts.push(limb([-0.19, 0.5, 0.1], [-0.2, 0.74, 0.12], 0.006, 0.0045, 5, strap));                // antenna
    // belt pouches and the holster
    for (const s of [-1, 1]) parts.push(box(0.06, 0.11, 0.09, 0.015, [s * 0.2, 0.0, 0.05], plain(outfit.pack), D));
    if (outfit.holster) parts.push(box(0.05, 0.18, 0.095, 0.02, [0.195, -0.12, -0.02], strap, D));
  } else {
    parts.push(box(0.29, 0.12, 0.05, 0.012, [0, 0.23, -0.195], plain(outfit.pack), D));              // the three pouches as one band
  }
  // backpack: body, flap, rolled mat, straps
  parts.push(box(0.31, 0.4, 0.15, 0.045, [0, 0.31, 0.235], plain(outfit.pack), D));
  parts.push(box(0.29, 0.13, 0.17, 0.04, [0, 0.54, 0.235], plain(outfit.pack), D));
  if (D.tiny) parts.push({ shape: 'cyl', args: [0.05, 0.05, 0.34, D.seg, true], pos: [0, 0.62, 0.24], rot: [0, 0, Math.PI / 2], ...plain(0x3c3d34) });
  // neck and collar
  parts.push({ shape: 'cyl', args: [0.05, 0.056, 0.11, D.seg, true], pos: [0, 0.62, 0], ...plain(outfit.skin) });
  parts.push({ shape: 'cyl', args: [0.066, 0.074, 0.04, D.seg, true], pos: [0, 0.575, 0], ...cloth });
  parts.push(...head(outfit, D, plain, cloth));
  return parts;
}

function head(outfit, D, plain, cloth) {
  const skin = plain(outfit.skin);
  const dark = plain(0x1a1410);
  const parts = [];
  parts.push(ball(1, [0, 0.745, 0], [0.093, 0.115, 0.102], skin, D));
  if (D.tiny) for (const s of [-1, 1]) parts.push({ shape: 'box', args: [0.014, 0.05, 0.034], pos: [s * 0.094, 0.732, 0.005], ...skin }); // ears
  if (D.face) {
    for (const s of [-1, 1]) {
      parts.push({ shape: 'box', args: [0.02, 0.009, 0.006], pos: [s * 0.038, 0.738, -0.1], ...dark });            // eyes
      parts.push({ shape: 'box', args: [0.034, 0.008, 0.007], pos: [s * 0.038, 0.757, -0.098], ...plain(outfit.hair) }); // brows
    }
    parts.push({ shape: 'box', args: [0.02, 0.036, 0.026], pos: [0, 0.714, -0.106], ...skin });                    // nose
    parts.push({ shape: 'box', args: [0.044, 0.008, 0.006], pos: [0, 0.675, -0.099], ...plain(0x6a3a30) });        // mouth
    if (outfit.moustache) parts.push({ shape: 'box', args: [0.056, 0.012, 0.012], pos: [0, 0.692, -0.101], ...plain(outfit.hair) });
  }
  // ballistic helmet: a shell down to the brow, an elastic band, a night-vision mount, goggles pushed up, a chin strap
  const shell = [[0.124, 0.77], [0.131, 0.781], [0.127, 0.805], [0.118, 0.835], [0.098, 0.868], [0.058, 0.893], [0, 0.9]];
  parts.push({ shape: 'lathe', args: [shell, D.lathe, { crease: 0.8 }], pos: [0, 0, -0.004], scale: [1, 1, 1.08], ...cloth });
  if (D.face) {
    parts.push({ shape: 'lathe', args: [[[0.128, 0.784], [0.138, 0.784], [0.138, 0.8], [0.128, 0.8], [0.128, 0.784]], D.lathe, { crease: 0.5 }], pos: [0, 0, -0.004], scale: [1, 1, 1.08], ...plain(0x25261f) });
    parts.push({ shape: 'box', args: [0.05, 0.036, 0.03], pos: [0, 0.846, -0.126], ...plain(0x2a2c2a) });
    for (const s of [-1, 1]) parts.push(limb([s * 0.124, 0.775, -0.02], [s * 0.038, 0.668, -0.08], 0.0042, 0.0042, 4, plain(0x25261f)));
  }
  if (D.tiny) {
    parts.push({ shape: 'box', args: [0.17, 0.04, 0.04], pos: [0, 0.822, -0.14], ...plain(0x20262c) });      // goggles pushed up
    parts.push({ shape: 'box', args: [0.18, 0.01, 0.046], pos: [0, 0.846, -0.139], ...plain(0x15171a) });
  }
  return parts;
}

/** The side outline of a boot relative to the ankle: [forward, up] pairs from the back of the shaft round the heel and toe. */
const BOOT_PROFILE = [
  [-0.07, 0.1], [0.064, 0.1], [0.072, 0.0], [0.135, -0.045], [0.2, -0.072], [0.217, -0.1], [0.212, -0.125],
  [-0.08, -0.125], [-0.092, -0.085], [-0.082, 0.0]
];

const STAND_KNEE = [0, -0.45, -0.006];
const STAND_ANKLE = [0, -0.8, 0];
const SHIN = 0.35;
// crouched: the thigh points forward and down, the shin back and down; the hip is 0.5 m above the ground
const CROUCH_KNEE = [0, -0.15, -0.425];
const CROUCH_ANKLE = [0, -0.37, -0.153];
/** The knee bends 0 to 1.2 radians while a standing leg swings through; these are the baked bend levels. */
export const LEG_FLEX = Object.freeze([0, 0.3, 0.6, 0.9, 1.2]);

/**
 * One leg hanging from its hip joint (origin): thigh, knee pad, shin, trouser cuff, boot with a sole. `knee` and `ankle` are
 * the joint positions below the hip: a straight leg for standing, a folded one for crouching. `side` is -1 (left) or 1 (right).
 * `tilt` turns the boot about the ankle (radians, negative = toes down), for a leg that is swinging through.
 */
export function legParts(outfit, side, knee, ankle, { detail = 1, useMap = true, tilt = 0 } = {}) {
  const D = detailOf(detail);
  const { cloth, plain } = styles(outfit, useMap);
  const parts = [];
  parts.push(limb([0, 0.03, 0], knee, 0.1, 0.072, D.seg, cloth));
  parts.push(limb(knee, ankle, 0.068, 0.056, D.seg, cloth));
  if (!D.tiny) {
    // far away: the boot is one block (its top at the shin, down to below the sole), nothing else
    parts.push(...place([{ shape: 'box', args: [0.1, 0.16, 0.3], pos: [0, -0.045, -0.06], ...plain(outfit.boots) }], { pos: ankle, rot: [tilt, 0, 0] }));
    return parts;
  }
  // the thigh pocket on the outer side
  const mid = [knee[0] * 0.5 + side * 0.098, knee[1] * 0.5, knee[2] * 0.5 + -0.005];
  parts.push({ shape: 'box', args: [0.036, 0.15, 0.13], pos: mid, ...cloth });
  // knee pad on the front of the knee
  parts.push({ shape: 'box', args: [0.105, 0.115, 0.05], pos: [knee[0], knee[1] - 0.01, knee[2] - 0.065], ...plain(outfit.vest) });
  // trouser cuff blousing over the boot, then the boot itself (leather, with a sole) pointing forward (-z)
  const cuff = [ankle[0], ankle[1] + 0.02, ankle[2]];
  parts.push({ shape: 'sphere', args: [0.067, D.sphereW, D.sphereH], pos: cuff, scale: [1, 0.8, 1], ...cloth });
  // the boot: a side profile (heel, ankle shaft, instep, toe) pulled across the foot's width, with a thick sole; turned about the
  // ankle by `tilt` while the leg swings
  const upper = { shape: 'extrude', args: [BOOT_PROFILE, 0.1, { crease: 1.2, caps: true }], pos: [0, 0, 0], rot: [0, Math.PI / 2, 0], ...plain(outfit.boots) };
  const sole = { shape: 'box', args: [0.108, 0.03, 0.31], pos: [0, -0.115, -0.06], ...plain(0x161412) };
  parts.push(...place([upper, sole], { pos: ankle, rot: [tilt, 0, 0] }));
  return parts;
}

/** The ankle of a standing leg whose knee is bent by `kappa` radians (the shin swings back about the knee). */
export function flexedAnkle(kappa) {
  return [0, STAND_KNEE[1] - Math.cos(kappa) * SHIN, STAND_KNEE[2] + Math.sin(kappa) * SHIN];
}

/** A standing leg for every bend level of LEG_FLEX (merged vertex data). */
export function buildLegFrames(outfit, side, opts = {}) {
  return LEG_FLEX.map((kappa) => merge(legParts(outfit, side, STAND_KNEE, flexedAnkle(kappa), { ...opts, tilt: -0.4 * kappa })));
}

/** Everything of a soldier but the arms, as merged vertex data: body (around the hip joint) and both legs per stance. */
export function buildSoldier(outfit, opts = {}) {
  const body = merge(bodyParts(outfit, opts));
  const legs = {
    stand: [merge(legParts(outfit, -1, STAND_KNEE, STAND_ANKLE, opts)), merge(legParts(outfit, 1, STAND_KNEE, STAND_ANKLE, opts))],
    crouch: [merge(legParts(outfit, -1, CROUCH_KNEE, CROUCH_ANKLE, opts)), merge(legParts(outfit, 1, CROUCH_KNEE, CROUCH_ANKLE, opts))]
  };
  return { body, legs };
}

// ------------------------------------------------------------------------------------------------ poses
/**
 * How the body is held in each stance. The figure hangs from the hip joint: `hipY` / `hipZ` put that joint (relative to where the
 * player stands, +z is behind), `frame` tips the whole figure about it (prone: -90 degrees, lying along the ground, head forward),
 * `torso` bends the upper body on top of that (crouching leans forward, prone arches the chest up on the elbows).
 */
export const POSES = Object.freeze({
  stand: { hipY: HIP_Y, hipZ: 0, frame: 0, torso: 0, legs: 'stand', tagY: 2.15, shell: 1 },
  crouch: { hipY: CROUCH_HIP_Y, hipZ: 0, frame: 0, torso: -0.22, legs: 'crouch', tagY: 1.65, shell: 0.75 },
  prone: { hipY: 0.16, hipZ: 0.65, frame: -Math.PI / 2, torso: 0.5, legs: 'stand', tagY: 0.95, shell: 0.5 },
  // a soldier who has been killed lies flat: face down, or (resting on the pack) on his back
  fallen: { hipY: 0.17, hipZ: 0.45, frame: -Math.PI / 2, torso: 0, legs: 'stand', tagY: 0.7, shell: 0.4 },
  supine: { hipY: 0.36, hipZ: 0, frame: Math.PI / 2, torso: 0, legs: 'stand', tagY: 0.8, shell: 0.4 }
});

/**
 * A dead soldier lets go: his arms hang along the body (hand positions in aim space = torso space: the origin is between the shoulders,
 * y up, +z behind) and the weapon lies on the ground beside him on its side, muzzle forward (group space: position, yaw, roll).
 */
export const LIMP_HANDS = Object.freeze({ right: [0.36, -0.6, 0.03], left: [-0.36, -0.6, 0.03] });
export const DEAD_GUN = Object.freeze({
  fallen: { pos: [0.62, 0.06, -0.3], yaw: 0.12, roll: Math.PI / 2 },
  supine: { pos: [0.66, 0.06, -0.55], yaw: -0.16, roll: Math.PI / 2 }
});

/** The aim group's origin (the middle of the shoulders) in torso space. */
export const AIM_ORIGIN = Object.freeze([0, 0.5, 0]);

/** Where a point of the upper body (torso space) ends up relative to the feet position, for a stance: { y, z } (x unchanged). */
export function torsoPoint(stance, p) {
  const pose = POSES[stance] ?? POSES.stand;
  const t = pose.frame + pose.torso;
  const ty = p[1] * Math.cos(t) - p[2] * Math.sin(t);
  const tz = p[1] * Math.sin(t) + p[2] * Math.cos(t);
  return { y: pose.hipY + ty, z: pose.hipZ + tz };
}

// ------------------------------------------------------------------------------------------------ arms
/** Where the shoulders are, in aim space (the aim group's origin is the middle of the shoulders). */
export const SHOULDER = Object.freeze({ left: [-0.208, 0, 0], right: [0.208, 0, 0] });
export const UPPER = 0.34;
export const FORE = 0.3;
export const ARM_REACH = UPPER + FORE;

/** Two-bone IK: the elbow position for a shoulder s and a hand h (arm lengths UPPER and FORE), elbow pushed out and down. */
export function elbowFor(s, h, side) {
  const d = [h[0] - s[0], h[1] - s[1], h[2] - s[2]];
  let dist = Math.hypot(d[0], d[1], d[2]);
  const maxReach = ARM_REACH - 0.005;
  const dir = [d[0] / (dist || 1), d[1] / (dist || 1), d[2] / (dist || 1)];
  dist = Math.min(dist, maxReach);
  const x = (UPPER * UPPER - FORE * FORE + dist * dist) / (2 * dist);
  const hgt = Math.sqrt(Math.max(0, UPPER * UPPER - x * x));
  // pole vector: down and outwards, made perpendicular to the arm direction
  let pole = [side * 0.55, -1, 0.15];
  const dp = pole[0] * dir[0] + pole[1] * dir[1] + pole[2] * dir[2];
  pole = [pole[0] - dir[0] * dp, pole[1] - dir[1] * dp, pole[2] - dir[2] * dp];
  const pl = Math.hypot(pole[0], pole[1], pole[2]) || 1;
  pole = pole.map((v) => v / pl);
  return [s[0] + dir[0] * x + pole[0] * hgt, s[1] + dir[1] * x + pole[1] * hgt, s[2] + dir[2] * x + pole[2] * hgt];
}

/**
 * How a soldier carries a weapon, in aim space: where the model sits and where the two hands go. `rear` is how far the stock
 * reaches behind the model's origin. A rifle's butt sits in the shoulder pocket, a launcher rests on the shoulder, a pistol is held
 * out in front in both hands. The supporting hand takes the handguard as far forward as the arm reaches.
 */
export function gunHold(weaponId, meta, rear) {
  const pistol = weaponId === 'pistol9mm';
  const launcher = weaponId === 'carlGustaf';
  // the butt point (where the stock touches the shoulder) and how far the weapon is turned in toward the middle of the body
  const bx = launcher ? 0.13 : pistol ? 0.08 : 0.15;
  const by = launcher ? 0.12 : pistol ? -0.1 : 0.075;
  const yaw = pistol ? 0 : launcher ? 0.04 : 0.1;
  let bz = pistol ? -0.42 + rear : (launcher ? -0.1 : -0.07);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // a point of the model (x, y, z) turned about y and moved so that the rear end of the weapon stays at the butt point
  const place = (p) => [bx - rear * s + p[0] * c + p[2] * s, by + p[1], bz - rear * c - p[0] * s + p[2] * c];
  // the supporting hand takes the handguard as far forward as the arm reaches; the trigger hand must be in reach and clearly behind
  // it. A long stock would break that, so the whole weapon moves back toward the shoulder until it works (the butt sinks into the
  // vest, out of sight)
  const rs = SHOULDER.right;
  const ls = SHOULDER.left;
  const maxRight = ARM_REACH - 0.03;
  const reach = ARM_REACH - 0.04;
  const supportHand = () => {
    const h = pistol ? null : place(meta.fore);
    if (!h) return null;
    if (dist3(h, ls) > reach) {
      const dx = h[0] - ls[0];
      const dy = h[1] - ls[1];
      h[2] = ls[2] - Math.sqrt(Math.max(0.0001, reach * reach - dx * dx - dy * dy));
    }
    return h;
  };
  for (let i = 0; i < 60; i++) {
    const r = place(meta.grip);
    const l = supportHand();
    if (dist3(r, rs) <= maxRight && (!l || r[2] - l[2] >= 0.08)) break;
    bz += 0.01;
  }
  const right = place(meta.grip);
  const left = pistol ? [right[0] - 0.045, right[1] - 0.005, right[2]] : supportHand();
  return { pos: place([0, 0, 0]), yaw, right, left };
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * Both arms for a weapon held with the right hand at `rightHand` and the left hand at `leftHand` (aim space): sleeves, bent at
 * the elbow, ending in gloved hands.
 */
export function buildArms(outfit, rightHand, leftHand, { detail = 1, useMap = true } = {}) {
  const D = detailOf(detail);
  const { cloth, plain } = styles(outfit, useMap);
  const glove = plain(outfit.gloves);
  const parts = [];
  for (const [side, shoulder, hand] of [[1, SHOULDER.right, rightHand], [-1, SHOULDER.left, leftHand]]) {
    const elbow = elbowFor(shoulder, hand, side);
    parts.push(limb(shoulder, elbow, 0.058, 0.05, D.seg, cloth));
    if (D.tiny) parts.push({ shape: 'sphere', args: [0.052, D.sphereW, D.sphereH], pos: elbow, ...cloth });
    parts.push(limb(elbow, hand, 0.05, 0.04, D.seg, cloth));
    if (!D.tiny) { // far away: the glove is one block
      parts.push({ shape: 'box', args: [0.085, 0.085, 0.1], pos: hand, ...glove });
      continue;
    }
    // the glove: a fist around the hand point, with a cuff
    const dir = [hand[0] - elbow[0], hand[1] - elbow[1], hand[2] - elbow[2]];
    const dl = Math.hypot(...dir) || 1;
    const tip = [hand[0] + (dir[0] / dl) * 0.055, hand[1] + (dir[1] / dl) * 0.055, hand[2] + (dir[2] / dl) * 0.055];
    parts.push(limb(hand, tip, 0.043, 0.04, D.seg, glove));
    parts.push({ shape: 'sphere', args: [0.045, D.sphereW, D.sphereH], pos: hand, ...glove });
  }
  return merge(parts);
}

/** The merged triangle count of a soldier (without arms): a budget measure. */
export function soldierTriangles(outfit, opts = {}) {
  const s = buildSoldier(outfit, opts);
  return concat([s.body, ...s.legs.stand]).vertexCount / 3;
}

/**
 * The vertex colours of merged soldier data as four numbers per vertex (r, g, b, alpha): alpha is 1 where the camouflage picture
 * shows (cloth) and 0 on parts that keep their own colour. Returns a new Float32Array.
 */
export function camoAlpha(data) {
  const out = new Float32Array(data.vertexCount * 4);
  for (let i = 0; i < data.vertexCount; i++) {
    out[i * 4] = data.color[i * 3];
    out[i * 4 + 1] = data.color[i * 3 + 1];
    out[i * 4 + 2] = data.color[i * 3 + 2];
    out[i * 4 + 3] = data.uv[i * 2] === PLAIN_UV ? 0 : 1;
  }
  return out;
}

export { CAMOS };
