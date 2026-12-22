// The soldier's two gloved hands and sleeves as you see them holding the weapon (first person), in gun space (see kit.js).
// Built from the weapon's `meta.grip` (the firing hand) and `meta.fore` (the supporting hand), so every weapon is held where
// it is really held. Pure maths (modelkit parts merged to vertex data); three.js is only touched in model.js.
import { merge } from '../modelkit.js';
import { FINISH, rblock, link, shade } from './kit.js';

export const SLEEVE = 0x4b5638;

/** Parts of the firing hand around a pistol grip, with its forearm leaving towards the lower right of the screen. */
export function rightHand(grip, { sleeve = SLEEVE, glove = FINISH.glove } = {}) {
  const [, gy, gz] = grip;
  const f = -gz; // forward position of the grip centre
  const g = (a, b, c, d, e, h, r = 0.008) => rblock(a, b, c, d, e, h, r, { color: glove, mat: 'matte', seg: 2 });
  const parts = [
    g(f - 0.046, f - 0.014, gy - 0.048, gy + 0.04, -0.03, 0.036),               // back of the hand and the heel of the palm
    g(f - 0.04, f + 0.026, gy - 0.044, gy + 0.034, 0.018, 0.038),               // the right side of the hand
    g(f + 0.014, f + 0.036, gy + 0.012, gy + 0.042, -0.034, 0.03, 0.007),       // fingers round the front of the grip, top to bottom
    g(f + 0.014, f + 0.036, gy - 0.014, gy + 0.011, -0.034, 0.03, 0.007),
    g(f + 0.014, f + 0.036, gy - 0.04, gy - 0.015, -0.032, 0.028, 0.007),
    g(f - 0.012, f + 0.03, gy + 0.034, gy + 0.054, -0.036, -0.016, 0.008),      // thumb along the left of the grip
    link([0.03, gy - 0.02, -(f - 0.036)], [0.1, gy - 0.2, -(f - 0.46)], 0.03, { color: glove, mat: 'matte', seg: 10 }),   // wrist
    link([0.036, gy - 0.05, -(f - 0.07)], [0.105, gy - 0.23, -(f - 0.5)], 0.036, { color: sleeve, mat: 'matte', seg: 10 }) // sleeve
  ];
  return parts;
}

/** Parts of the supporting hand cupped under the handguard (or the magazine well), with the forearm coming in from the lower left. */
export function leftHand(fore, { sleeve = SLEEVE, glove = FINISH.glove } = {}) {
  const [, fy, fz] = fore;
  const f = -fz;
  const g = (a, b, c, d, e, h, r = 0.008) => rblock(a, b, c, d, e, h, r, { color: glove, mat: 'matte', seg: 2 });
  return [
    g(f - 0.05, f + 0.034, fy - 0.034, fy - 0.01, -0.04, 0.036, 0.01),          // palm under the gun
    g(f + 0.0, f + 0.034, fy - 0.034, fy + 0.034, 0.03, 0.05, 0.008),           // the fingers up the right side
    g(f + 0.0, f + 0.034, fy - 0.02, fy + 0.022, -0.052, -0.034, 0.008),        // the thumb on the left
    g(f - 0.01, f + 0.03, fy + 0.026, fy + 0.04, 0.014, 0.05, 0.007),           // fingertips over the top
    link([-0.012, fy - 0.026, -(f - 0.05)], [-0.11, fy - 0.23, -(f - 0.5)], 0.03, { color: glove, mat: 'matte', seg: 10 }),
    link([-0.016, fy - 0.05, -(f - 0.085)], [-0.12, fy - 0.26, -(f - 0.54)], 0.037, { color: sleeve, mat: 'matte', seg: 10 })
  ];
}

export function handsData(meta, options = {}) {
  return {
    right: merge(rightHand(meta.grip, options)),
    left: merge(leftHand(meta.fore, options))
  };
}
