// The weapons, drawn from their real shapes and real materials. See kit.js for the coordinate system and finishes.
// Each entry returns { parts, meta, seed }: meta gives, in gun space [x, y, z] (muzzle towards -z):
//   sight    where the eye lines up when aiming (the rear sight / the middle of the optic's glass)
//   muzzle   where the bullet leaves
//   grip     where the firing hand holds the pistol grip
//   fore     where the other hand holds the gun (handguard, magazine, front grip)
//   eject    where spent cases fly out
//   length   overall length in metres
import {
  FINISH, shade, slab, block, rblock, bar, link, turned, post, pin, ball, bent, arc, rail, slots, bands, serrations, scope, scopeRings,
  peep, muzzle, round
} from './kit.js';

const P = (f, y, x = 0) => [x, y, -f]; // forward distance -> gun space position

/** A trigger guard: a rounded loop under the trigger, in the side plane. */
function triggerGuard(fRear, fFront, yTop, yBottom, x = 0, r = 0.0035, color = FINISH.alloy) {
  const pts = [P(fRear, yTop, x), P(fRear + 0.004, yBottom + 0.012, x), P(fRear + 0.016, yBottom, x), P((fRear + fFront) / 2, yBottom - 0.002, x),
    P(fFront - 0.016, yBottom, x), P(fFront - 0.004, yBottom + 0.014, x), P(fFront, yTop, x)];
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push(link(pts[i], pts[i + 1], r, { color, seg: 6 }));
  return out;
}

const trigger = (f, yTop, yBot, color = 0x6c6f72) => slab([[f - 0.003, yTop], [f + 0.003, yTop], [f + 0.0075, yBot], [f + 0.0015, yBot]], 0.006, { color });

// ------------------------------------------------------------------------------------------------------------------ SIG 716 G2
function sig716() {
  const body = FINISH.alloy;
  const rf = FINISH.polymerFDE; // flat dark earth furniture on a dark receiver: a real factory finish of the 716 G2
  const parts = [];
  // upper receiver with the ejection port and dust cover, and the lower receiver with the magwell
  parts.push(slab([[-0.178, -0.014], [-0.178, 0.04], [-0.16, 0.044], [0.1, 0.044], [0.12, 0.036], [0.12, -0.014]], 0.042, { color: body }));
  parts.push(slab([[-0.178, -0.014], [-0.178, -0.05], [-0.1, -0.055], [-0.02, -0.058], [-0.02, -0.078], [0.074, -0.078], [0.074, -0.014]], 0.04, { color: shade(body, 0.92) }));
  parts.push(block(-0.07, 0.02, 0.006, 0.036, 0.0205, 0.0222, { color: 0x101214, mat: 'matte' }));      // ejection port, right side
  parts.push(block(-0.072, 0.024, 0.036, 0.0425, 0.0, 0.0212, { color: shade(body, 1.1) }));         // dust cover hinge line
  parts.push(block(-0.018, 0.002, 0.012, 0.03, 0.0206, 0.0222, { color: shade(body, 1.25) }));         // forward assist
  parts.push(block(-0.172, -0.196, 0.026, 0.042, -0.019, 0.019, { color: shade(body, 0.8) }));          // charging handle
  parts.push(block(-0.19, -0.2, 0.02, 0.036, -0.024, 0.024, { color: shade(body, 0.8) }));
  // pistol grip, trigger and guard
  parts.push(slab([[-0.082, -0.05], [-0.036, -0.05], [-0.016, -0.158], [-0.066, -0.168]], 0.034, { color: rf, mat: 'matte', crease: 1.2 }));
  parts.push(bands(-0.075, -0.03, -0.152, -0.06, 0.0172, 7), bands(-0.075, -0.03, -0.152, -0.06, -0.0172, 7));
  parts.push(trigger(-0.002, -0.026, -0.052), triggerGuard(-0.03, 0.058, -0.052, -0.078, 0, 0.0035, body));
  // magazine: a slightly curved 20 round steel mag with a floor plate
  parts.push(bent(arc([0.034, -0.076], [0.05, -0.19], [0.04, -0.13], 8), 0.034, 0.036, 0.027, { color: shade(FINISH.parkerized, 0.95) }));
  parts.push(block(0.026, 0.07, -0.196, -0.186, -0.0155, 0.0155, { color: FINISH.polymer, mat: 'matte' }));
  // telescoping stock on a buffer tube
  parts.push(bar(-0.178, -0.34, -0.004, 0, 0.0185, { color: shade(body, 0.8) }));
  parts.push(slab([[-0.2, 0.026], [-0.3, 0.034], [-0.385, 0.046], [-0.385, -0.086], [-0.335, -0.072], [-0.26, -0.054], [-0.2, -0.05]], 0.044, { color: rf, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.385, -0.088], [-0.398, -0.088], [-0.398, 0.048], [-0.385, 0.048]], 0.046, { color: FINISH.rubber, mat: 'matte' }));
  parts.push(block(-0.215, -0.37, -0.056, -0.05, -0.0225, 0.0225, { color: 0x0e0f10, mat: 'matte' }));
  // free-floating handguard with a rail on top and M-LOK slots, a barrel nut ring and the gas block
  parts.push(turned([[0, 0.1], [0.034, 0.1], [0.032, 0.106], [0.031, 0.43], [0.027, 0.436], [0, 0.436]], 0, 0, { color: body, seg: 8, crease: 0.5 }));
  parts.push(slots(0.14, 0.4, -0.012, 0.0308, 6, 0.032, 0.007), slots(0.14, 0.4, 0.016, 0.0308, 6, 0.032, 0.007), slots(0.14, 0.4, -0.027, 0.0, 6, 0.032, 0.007, { both: false }));
  parts.push(rail(-0.17, 0.43, 0.0495, { w: 0.0215, h: 0.01, color: body }));
  // barrel, gas block with the folding front sight, muzzle device
  parts.push(bar(0.43, 0.505, 0, 0, 0.0108, { color: FINISH.blued, seg: 14 }));
  parts.push(block(0.4, 0.43, -0.012, 0.03, -0.0155, 0.0155, { color: shade(FINISH.blued, 1.15) }));
  parts.push(block(0.398, 0.428, 0.0495, 0.058, -0.0105, 0.0105, { color: FINISH.blued }));
  parts.push(block(0.404, 0.42, 0.058, 0.066, -0.0105, -0.0075, { color: FINISH.blued }), block(0.404, 0.42, 0.058, 0.066, 0.0075, 0.0105, { color: FINISH.blued }));
  parts.push(post(0.412, 0, 0.058, 0.0745, 0.0017, { color: FINISH.blued, seg: 6 }));
  parts.push(muzzle(0.505, 0.57, 0, 0, 0.0138, { color: FINISH.blued, slots: 3, seg: 14 }));
  // folding rear sight with an aperture
  parts.push(block(-0.14, -0.1, 0.0495, 0.0565, -0.0105, 0.0105, { color: FINISH.blued }));
  parts.push(block(-0.128, -0.12, 0.0565, 0.0745, -0.0105, -0.0035, { color: FINISH.blued }), block(-0.128, -0.12, 0.0565, 0.0745, 0.0035, 0.0105, { color: FINISH.blued }));
  parts.push(peep(-0.124, 0.0745, 0, 0.0052, {}));
  return {
    seed: 3,
    parts,
    meta: { sight: [0, 0.0745, 0.124], muzzle: [0, 0, -0.57], grip: [0, -0.11, 0.04], fore: [0, -0.03, -0.26], eject: [0.03, 0.02, 0.0], length: 0.965 }
  };
}

// ------------------------------------------------------------------------------------------------------------ Pistol Auto 9mm 1A
function pistol9mm() {
  const steel = FINISH.blued;
  const parts = [];
  // slide with serrations, ejection port, rear notch and front blade; a Hi-Power style frame with black grips
  parts.push(slab([[-0.06, 0.0], [-0.06, 0.03], [-0.052, 0.034], [0.095, 0.034], [0.097, 0.03], [0.097, 0.0]], 0.0275, { color: steel }));
  parts.push(serrations(-0.058, -0.022, 0.004, 0.03, 0.01375, 8));
  parts.push(block(-0.012, 0.04, 0.008, 0.028, 0.01375, 0.0148, { color: 0x0b0c0d, mat: 'matte' }));
  parts.push(slab([[-0.05, -0.012], [-0.05, 0.0], [0.0, 0.0], [0.082, 0.0], [0.082, -0.012], [0.06, -0.016], [0.026, -0.016], [0.008, -0.03], [-0.04, -0.02]], 0.022, { color: shade(steel, 1.05) }));
  parts.push(bar(0.097, 0.108, 0.011, 0, 0.0062, { color: shade(steel, 0.9) }));
  // frame, thumb safety, hammer
  parts.push(slab([[-0.062, 0.0], [-0.066, 0.017], [-0.052, 0.029], [-0.044, 0.026], [-0.05, 0.0]], 0.012, { color: shade(steel, 0.9) }));
  parts.push(slab([[-0.03, 0.0], [-0.024, 0.0], [-0.021, 0.012], [-0.03, 0.012]], 0.006, { color: 0x6c6f72, x: -0.0148 }));
  // grip with a rake, wood-and-rubber black panels
  parts.push(slab([[-0.062, -0.016], [-0.028, -0.026], [-0.016, -0.135], [-0.073, -0.132], [-0.066, -0.03]], 0.0235, { color: shade(steel, 0.95) }));
  for (const s of [-1, 1]) {
    parts.push(slab([[-0.066, -0.018], [-0.03, -0.027], [-0.019, -0.13], [-0.07, -0.128], [-0.064, -0.03]], 0.004, { color: FINISH.polymer, mat: 'matte', x: s * 0.0128, crease: 1.2 }));
    parts.push(bands(-0.066, -0.026, -0.12, -0.045, s * 0.0148, 9, { depth: 0.0006 }));
  }
  parts.push(block(-0.074, -0.014, -0.142, -0.131, -0.0115, 0.0115, { color: FINISH.polymer, mat: 'matte' }));
  parts.push(trigger(-0.012, -0.004, -0.028, 0x80838a), triggerGuard(-0.03, 0.036, -0.004, -0.044, 0, 0.003, steel));
  // sights
  parts.push(block(0.088, 0.094, 0.034, 0.042, -0.0016, 0.0016, { color: steel }));
  parts.push(block(-0.056, -0.048, 0.034, 0.041, -0.0075, 0.0075, { color: steel }));
  parts.push(block(-0.056, -0.048, 0.034, 0.041, -0.0016, 0.0016, { color: 0x0b0c0d, mat: 'matte' }));
  return {
    seed: 5,
    parts,
    meta: { sight: [0, 0.041, 0.052], muzzle: [0, 0.011, -0.108], grip: [0, -0.07, 0.044], fore: [0, -0.05, 0.02], eject: [0.016, 0.02, 0.0], length: 0.2 }
  };
}


/** A raked pistol grip: a side profile from the receiver down, leaning back, `w` wide, with fine texture bands on both sides. */
function pistolGrip(fFront, yTop, drop, rake, depth, w, color, o = {}) {
  const fb = fFront - depth;
  const poly = [[fb, yTop], [fFront, yTop], [fFront - rake, yTop - drop], [fb - rake, yTop - drop - 0.006]];
  const parts = [slab(poly, w, { color, mat: 'matte', crease: 1.2 })];
  if (o.texture !== false) {
    for (const s of [-1, 1]) parts.push(bands(fb - rake * 0.5, fFront - rake * 0.4, yTop - drop + 0.012, yTop - 0.014, s * (w / 2), 7, { depth: 0.0011 }));
  }
  return parts;
}

// ------------------------------------------------------------------------------------------------------------------ AK-203
function ak203() {
  const steel = FINISH.parkerized;
  const poly = FINISH.polymer;
  const parts = [];
  // stamped receiver trunk with the ribbed dust cover, the rear sight block and the gas block with its sight tower
  parts.push(slab([[-0.19, -0.032], [-0.19, 0.032], [-0.15, 0.04], [0.06, 0.043], [0.13, 0.036], [0.13, -0.032]], 0.037, { color: steel }));
  for (const x of [-0.011, 0, 0.011]) parts.push(block(-0.13, 0.1, 0.04, 0.0455, x - 0.0025, x + 0.0025, { color: shade(steel, 1.08) }));
  parts.push(block(-0.06, 0.03, -0.01, 0.014, 0.0185, 0.0198, { color: 0x101214, mat: 'matte' }));     // ejection port
  parts.push(block(-0.19, -0.172, -0.02, 0.025, -0.0195, 0.0195, { color: shade(steel, 0.8) }));           // receiver rear plate
  parts.push(block(0.0, 0.03, 0.015, 0.03, -0.0192, -0.0185, { color: shade(steel, 1.2) }));          // rail plate on the left
  parts.push(bar(0.13, 0.5, 0, 0, 0.0108, { color: FINISH.blued, seg: 12 }));
  parts.push(bar(0.13, 0.4, 0.027, 0, 0.0105, { color: shade(steel, 0.9) }));                          // gas tube
  parts.push(block(0.36, 0.41, -0.012, 0.05, -0.0125, 0.0125, { color: shade(FINISH.blued, 1.15) }));   // gas block / sight tower
  parts.push(post(0.405, 0, 0.05, 0.072, 0.002, { color: FINISH.blued, seg: 6 }));
  parts.push(turned([[0.0118, 0.38], [0.0118, 0.4]].concat([[0.0072, 0.4], [0.0072, 0.38], [0.0118, 0.38]]), 0, 0.068, { color: FINISH.blued, seg: 12 }));
  parts.push(muzzle(0.47, 0.545, 0, 0, 0.0135, { color: FINISH.blued, slots: 3, taper: 0.004, seg: 12 }));
  // tangent rear sight on the barrel
  parts.push(block(0.15, 0.2, 0.03, 0.046, -0.011, 0.011, { color: FINISH.blued }));
  parts.push(slab([[0.15, 0.046], [0.19, 0.046], [0.206, 0.06], [0.2, 0.06]], 0.012, { color: FINISH.blued }));
  parts.push(block(0.188, 0.206, 0.056, 0.0625, -0.0045, -0.0016, { color: FINISH.blued }), block(0.188, 0.206, 0.056, 0.0625, 0.0016, 0.0045, { color: FINISH.blued }));
  // polymer furniture: handguards with ribs, grip, stock
  parts.push(rblock(0.13, 0.31, 0.0, 0.046, -0.0235, 0.0235, 0.012, { color: poly }));
  parts.push(rblock(0.11, 0.33, -0.038, 0.012, -0.0235, 0.0235, 0.012, { color: poly }));
  parts.push(slots(0.15, 0.3, 0.036, 0.0222, 6, 0.016, 0.004), slots(0.14, 0.31, -0.02, 0.0222, 7, 0.018, 0.004));
  parts.push(pistolGrip(0.0, -0.025, 0.12, 0.05, 0.05, 0.034, poly));
  parts.push(trigger(0.014, -0.012, -0.036), triggerGuard(-0.034, 0.05, -0.034, -0.06, 0, 0.0033, steel));
  parts.push(slab([[-0.19, 0.03], [-0.3, 0.028], [-0.4, 0.016], [-0.4, -0.078], [-0.32, -0.07], [-0.19, -0.034]], 0.036, { color: poly, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.4, -0.084], [-0.412, -0.084], [-0.412, 0.02], [-0.4, 0.02]], 0.039, { color: FINISH.rubber, mat: 'matte' }));
  parts.push(block(-0.22, -0.37, 0.0, 0.004, -0.0185, -0.0178, { color: 0x0e0f10, mat: 'matte' }));
  // curved polymer magazine with ribs
  parts.push(bent(arc([0.042, -0.036], [0.118, -0.215], [0.05, -0.13], 10), 0.037, 0.04, 0.031, { color: poly, mat: 'matte' }));
  for (let i = 0; i < 5; i++) {
    const t = (i + 1) / 6;
    parts.push(block(0.042 + 0.08 * t * t - 0.017, 0.042 + 0.08 * t * t + 0.017, -0.036 - 0.17 * t - 0.0016, -0.036 - 0.17 * t + 0.0016, -0.0156, 0.0156, { color: shade(poly, 0.7), mat: 'matte' }));
  }
  return { seed: 7, parts, meta: { sight: [0, 0.062, -0.0 - 0.15 * -1], muzzle: [0, 0, -0.545], grip: [0, -0.08, 0.02], fore: [0, -0.02, -0.22], eject: [0.02, 0.0, 0.02], length: 0.955 } };
}

// ------------------------------------------------------------------------------------------------------------------ INSAS 1B1
function insas() {
  const steel = FINISH.parkerized;
  const poly = FINISH.polymer;
  const parts = [];
  parts.push(slab([[-0.2, -0.03], [-0.2, 0.03], [-0.05, 0.04], [0.13, 0.04], [0.17, 0.032], [0.17, -0.03]], 0.037, { color: steel }));
  parts.push(block(-0.06, 0.02, -0.008, 0.016, 0.0185, 0.0198, { color: 0x101214, mat: 'matte' }));
  parts.push(block(-0.14, 0.1, 0.038, 0.046, -0.0055, 0.0055, { color: shade(steel, 1.12) }));
  // gas regulator tube and barrel with the long grenade-launching muzzle
  parts.push(bar(0.15, 0.4, 0.029, 0, 0.0092, { color: FINISH.blued }));
  parts.push(bar(0.17, 0.46, 0, 0, 0.0105, { color: FINISH.blued, seg: 12 }));
  parts.push(muzzle(0.44, 0.535, 0, 0, 0.0128, { color: FINISH.blued, slots: 3, seg: 12 }));
  parts.push(turned([[0.0128, 0.5], [0.0155, 0.5], [0.0155, 0.512], [0.0128, 0.512]], 0, 0, { color: shade(FINISH.blued, 1.1), seg: 12 }));
  // front sight with its hood, rear flip aperture
  parts.push(block(0.4, 0.43, 0.02, 0.049, -0.0095, 0.0095, { color: FINISH.blued }));
  parts.push(post(0.415, 0, 0.049, 0.07, 0.0017, { color: FINISH.blued, seg: 6 }));
  parts.push(turned([[0.011, 0.4], [0.011, 0.435], [0.0085, 0.435], [0.0085, 0.4], [0.011, 0.4]], 0, 0.06, { color: FINISH.blued, seg: 12 }));
  parts.push(block(-0.03, 0.0, 0.04, 0.05, -0.009, 0.009, { color: FINISH.blued }), block(-0.02, -0.012, 0.05, 0.068, -0.009, -0.0035, { color: FINISH.blued }), block(-0.02, -0.012, 0.05, 0.068, 0.0035, 0.009, { color: FINISH.blued }));
  parts.push(peep(-0.016, 0.068, 0, 0.0048));
  // ribbed polymer handguard
  parts.push(turned([[0, 0.15], [0.032, 0.15], [0.03, 0.156], [0.03, 0.335], [0.026, 0.34], [0, 0.34]], 0, 0.0, { color: poly, seg: 10, crease: 0.5, mat: 'matte' }));
  for (let i = 0; i < 9; i++) parts.push(turned([[0.0295, 0.16 + i * 0.018], [0.0318, 0.162 + i * 0.018], [0.0318, 0.167 + i * 0.018], [0.0295, 0.169 + i * 0.018]], 0, 0.0, { color: shade(poly, 0.75), seg: 10, mat: 'matte' }));
  // grip, stock, trigger
  parts.push(pistolGrip(-0.005, -0.028, 0.12, 0.045, 0.048, 0.033, poly));
  parts.push(trigger(0.012, -0.012, -0.036), triggerGuard(-0.032, 0.05, -0.034, -0.062, 0, 0.0033, steel));
  parts.push(slab([[-0.2, 0.025], [-0.33, 0.03], [-0.42, 0.036], [-0.42, -0.08], [-0.33, -0.056], [-0.2, -0.038]], 0.035, { color: poly, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.42, -0.086], [-0.43, -0.086], [-0.43, 0.04], [-0.42, 0.04]], 0.038, { color: FINISH.rubber, mat: 'matte' }));
  // translucent smoky magazine with its cartridges showing
  const mag = arc([0.052, -0.034], [0.082, -0.19], [0.05, -0.12], 9);
  parts.push(bent(mag, 0.03, 0.032, 0.0285, { color: 0x6b6558, mat: 'smoke' }));
  for (let i = 1; i < 9; i++) {
    const [f, y] = mag[i];
    parts.push(round(f, y, 0, 0.018, 0.0046, {}));
  }
  parts.push(block(0.044, 0.096, -0.202, -0.19, -0.0155, 0.0155, { color: poly, mat: 'matte' }));
  return { seed: 11, parts, meta: { sight: [0, 0.068, 0.016], muzzle: [0, 0, -0.535], grip: [0, -0.08, 0.02], fore: [0, -0.02, -0.25], eject: [0.02, 0.0, 0.0], length: 0.96 } };
}

// ------------------------------------------------------------------------------------------------------------------ Tavor TAR-21
function tavor() {
  const od = FINISH.polymerOD;
  const parts = [];
  // one moulded body: stock behind the grip, receiver, barrel shroud in front. The rifle is a bullpup: the magazine sits behind the grip.
  parts.push(slab([[-0.33, -0.07], [-0.33, 0.03], [-0.28, 0.05], [-0.1, 0.056], [0.12, 0.054], [0.22, 0.047], [0.29, 0.04], [0.29, -0.012], [0.16, -0.016], [0.1, -0.024], [0.04, -0.034], [-0.03, -0.036], [-0.1, -0.05], [-0.18, -0.08], [-0.26, -0.082]], 0.05, { color: od, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.333, -0.072], [-0.345, -0.072], [-0.345, 0.034], [-0.333, 0.034]], 0.046, { color: FINISH.rubber, mat: 'matte' }));
  parts.push(block(-0.06, 0.02, 0.016, 0.044, 0.0252, 0.0262, { color: 0x101214, mat: 'matte' }));
  parts.push(block(0.1, 0.26, 0.0, 0.007, 0.0, 0.0, { color: od, mat: 'matte' }));
  // forward grip and the finger grooves in front of the trigger guard
  parts.push(slab([[0.04, -0.034], [0.16, -0.016], [0.17, -0.062], [0.06, -0.066]], 0.044, { color: shade(od, 0.92), mat: 'matte', crease: 1.0 }));
  for (const s of [-1, 1]) parts.push(bands(0.06, 0.16, -0.058, -0.022, s * 0.022, 6, { depth: 0.001 }));
  parts.push(pistolGrip(0.0, -0.034, 0.11, 0.05, 0.05, 0.034, shade(od, 0.9)));
  parts.push(trigger(0.012, -0.018, -0.04), triggerGuard(-0.035, 0.05, -0.04, -0.07, 0, 0.0033, FINISH.alloy));
  // magazine behind the grip, curved, with the release catch
  parts.push(bent(arc([-0.118, -0.07], [-0.108, -0.19], [-0.15, -0.13], 8), 0.036, 0.038, 0.03, { color: shade(FINISH.polymer, 1.1), mat: 'matte' }));
  parts.push(block(-0.13, -0.092, -0.198, -0.188, -0.0165, 0.0165, { color: FINISH.polymer, mat: 'matte' }));
  // rail along the top, with a folding rear sight and a reflex sight
  parts.push(rail(-0.24, 0.26, 0.0605, { w: 0.0215, h: 0.01, color: FINISH.alloy }));
  // a reflex sight: a base, a frame round an open window and a hood on top, so you aim THROUGH it
  parts.push(block(0.008, 0.07, 0.0605, 0.07, -0.0125, 0.0125, { color: FINISH.alloy }));
  parts.push(block(0.008, 0.07, 0.07, 0.097, -0.0185, -0.0155, { color: shade(FINISH.alloy, 0.85), mat: 'matte' }), block(0.008, 0.07, 0.07, 0.097, 0.0155, 0.0185, { color: shade(FINISH.alloy, 0.85), mat: 'matte' }));
  parts.push(rblock(0.006, 0.072, 0.097, 0.105, -0.0195, 0.0195, 0.003, { color: shade(FINISH.alloy, 0.85), mat: 'matte' }));
  parts.push(block(0.0735, 0.0755, 0.073, 0.098, -0.0155, 0.0155, { color: 0x5f8ea0, mat: 'clear' }));
  parts.push(block(0.0275, 0.0295, 0.0735, 0.0765, -0.0016, 0.0016, { color: 0xd0201c, mat: 'matte' }));
  parts.push(block(0.1, 0.2, 0.0605, 0.0735, -0.007, 0.007, { color: FINISH.blued }));
  parts.push(post(0.265, 0, 0.0605, 0.0725, 0.0017, { color: FINISH.blued, seg: 6 }));
  // barrel and the flash hider
  parts.push(bar(0.29, 0.345, 0, 0, 0.0108, { color: FINISH.blued, seg: 12 }));
  parts.push(muzzle(0.345, 0.405, 0, 0, 0.0138, { color: FINISH.blued, slots: 3, seg: 12 }));
  return { seed: 13, parts, meta: { sight: [0, 0.086, -0.04], muzzle: [0, 0, -0.405], grip: [0, -0.085, 0.01], fore: [0, -0.045, -0.11], eject: [0.025, 0.03, 0.0], length: 0.745 } };
}

// ------------------------------------------------------------------------------------------------------------------ ASMI 9mm
function asmi() {
  const body = FINISH.polymer;
  const parts = [];
  parts.push(slab([[-0.2, 0.026], [-0.2, 0.04], [-0.17, 0.043], [0.12, 0.043], [0.12, -0.034], [0.0, -0.036], [-0.2, -0.012]], 0.038, { color: body, mat: 'matte', crease: 1.1 }));
  parts.push(slab([[0.12, 0.034], [0.24, 0.034], [0.24, -0.03], [0.12, -0.03]], 0.04, { color: shade(FINISH.alloy, 0.95), crease: 1.1 }));
  parts.push(slots(0.135, 0.23, 0.004, 0.0204, 5, 0.03, 0.01));
  parts.push(block(-0.07, 0.03, 0.008, 0.034, 0.0192, 0.0202, { color: 0x101214, mat: 'matte' }));
  parts.push(rail(-0.19, 0.24, 0.0485, { w: 0.0215, h: 0.01, color: FINISH.alloy }));
  parts.push(bar(0.24, 0.285, 0.0, 0, 0.0105, { color: FINISH.blued, seg: 12 }));
  parts.push(muzzle(0.285, 0.33, 0, 0, 0.0135, { color: FINISH.blued, slots: 2, seg: 12 }));
  parts.push(pistolGrip(-0.02, -0.036, 0.11, 0.04, 0.045, 0.033, body));
  parts.push(trigger(0.004, -0.014, -0.038), triggerGuard(-0.026, 0.05, -0.036, -0.06, 0, 0.0033, FINISH.alloy));
  parts.push(bent(arc([0.068, -0.036], [0.082, -0.22], [0.07, -0.13], 9), 0.036, 0.038, 0.03, { color: shade(body, 1.1), mat: 'matte' }));
  parts.push(block(0.06, 0.1, -0.228, -0.216, -0.0165, 0.0165, { color: FINISH.rubber, mat: 'matte' }));
  // skeleton stock from wire tubes and a butt plate
  parts.push(link(P(-0.2, 0.024, 0.016), P(-0.4, 0.024, 0.016), 0.0055, { color: FINISH.alloy }), link(P(-0.2, 0.024, -0.016), P(-0.4, 0.024, -0.016), 0.0055, { color: FINISH.alloy }));
  parts.push(link(P(-0.2, -0.012, 0.014), P(-0.38, -0.056, 0.014), 0.0045, { color: FINISH.alloy }), link(P(-0.2, -0.012, -0.014), P(-0.38, -0.056, -0.014), 0.0045, { color: FINISH.alloy }));
  parts.push(slab([[-0.395, 0.034], [-0.408, 0.034], [-0.408, -0.07], [-0.38, -0.07], [-0.38, -0.05], [-0.395, -0.05]], 0.036, { color: FINISH.rubber, mat: 'matte' }));
  // sights
  parts.push(block(-0.17, -0.14, 0.0485, 0.0555, -0.0095, 0.0095, { color: FINISH.blued }), block(-0.16, -0.152, 0.0555, 0.073, -0.0095, -0.0035, { color: FINISH.blued }), block(-0.16, -0.152, 0.0555, 0.073, 0.0035, 0.0095, { color: FINISH.blued }));
  parts.push(peep(-0.156, 0.073, 0, 0.0048));
  parts.push(block(0.2, 0.23, 0.0485, 0.057, -0.009, 0.009, { color: FINISH.blued }), post(0.215, 0, 0.057, 0.0735, 0.0017, { color: FINISH.blued, seg: 6 }));
  return { seed: 17, parts, meta: { sight: [0, 0.073, 0.156], muzzle: [0, 0, -0.33], grip: [0, -0.08, 0.02], fore: [0, -0.03, -0.18], eject: [0.02, 0.02, 0.0], length: 0.74 } };
}

/** A bolt handle on the right: an arm out and down, with a knob. */
function boltHandle(f, y, color, knob = FINISH.polymer, arm = 0.065, r = 0.0055) {
  return [link(P(f, y, 0.012), P(f - 0.012, y - 0.004, 0.012 + arm), r, { color: FINISH.bareSteel, seg: 8 }), ball(f - 0.014, y - 0.005, 0.012 + arm + 0.008, 0.0125, { color: knob, mat: 'matte', seg: 10 })];
}

// ------------------------------------------------------------------------------------------------------------------ Dragunov SVD
function svd() {
  const steel = FINISH.parkerized;
  const wood = FINISH.wood;
  const parts = [];
  parts.push(slab([[-0.18, -0.03], [-0.18, 0.02], [-0.14, 0.034], [0.0, 0.037], [0.1, 0.037], [0.16, 0.03], [0.16, -0.03]], 0.034, { color: steel }));
  parts.push(block(-0.06, 0.02, -0.004, 0.018, 0.0172, 0.0184, { color: 0x101214, mat: 'matte' }));
  for (const x of [-0.008, 0.008]) parts.push(block(-0.12, 0.08, 0.037, 0.04, x - 0.003, x + 0.003, { color: shade(steel, 1.1) }));
  // wood: a skeleton stock with a thumbhole (grip, then a long lower arm and a cheek piece that meet at the butt), and the handguards
  parts.push(slab([[-0.18, 0.024], [-0.3, 0.024], [-0.42, 0.032], [-0.5, 0.042], [-0.5, 0.002], [-0.42, -0.006], [-0.3, -0.008], [-0.18, -0.012]], 0.036, { color: wood, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.082, -0.03], [-0.036, -0.03], [-0.014, -0.15], [-0.066, -0.156]], 0.034, { color: shade(wood, 1.05), mat: 'matte', crease: 1.1 }));
  parts.push(slab([[-0.066, -0.108], [-0.066, -0.156], [-0.3, -0.122], [-0.5, -0.076], [-0.5, -0.02], [-0.4, -0.05], [-0.3, -0.078], [-0.2, -0.09]], 0.032, { color: shade(wood, 0.96), mat: 'matte', crease: 1.1 }));
  parts.push(slab([[-0.5, -0.082], [-0.512, -0.082], [-0.512, 0.04], [-0.5, 0.04]], 0.038, { color: FINISH.rubber, mat: 'matte' }));
  parts.push(rblock(0.1, 0.36, -0.036, 0.004, -0.0215, 0.0215, 0.012, { color: shade(wood, 0.95) }));
  parts.push(rblock(0.2, 0.34, 0.012, 0.04, -0.0205, 0.0205, 0.012, { color: wood }));
  parts.push(slots(0.14, 0.34, -0.016, 0.0212, 7, 0.016, 0.006, { color: 0x1a0f08 }));
  parts.push(pistolGrip(0.0, -0.03, 0.1, 0.045, 0.002, 0.0, wood, { texture: false }).slice(0, 0));
  parts.push(trigger(0.012, -0.012, -0.036), triggerGuard(-0.03, 0.05, -0.032, -0.058, 0, 0.0033, steel));
  // gas tube over the long barrel, the front sight with its hood, the prong flash hider
  parts.push(bar(0.34, 0.6, 0, 0, 0.0125, { color: FINISH.blued, seg: 12 }));
  parts.push(bar(0.15, 0.4, 0.027, 0, 0.0098, { color: shade(steel, 0.9) }));
  parts.push(block(0.55, 0.585, -0.012, 0.036, -0.0125, 0.0125, { color: FINISH.blued }));
  parts.push(post(0.57, 0, 0.036, 0.052, 0.0017, { color: FINISH.blued, seg: 6 }));
  parts.push(turned([[0.0105, 0.55], [0.0105, 0.588], [0.0078, 0.588], [0.0078, 0.55], [0.0105, 0.55]], 0, 0.045, { color: FINISH.blued, seg: 10 }));
  parts.push(muzzle(0.59, 0.65, 0, 0, 0.0155, { color: FINISH.blued, slots: 4, seg: 12 }));
  // the PSO-1 scope with its rubber eyecup, on a side mount
  parts.push(scope({ f0: -0.1, f1: 0.17, y: 0.07, tube: 0.0175, bell: 0.024, objective: 0.0275, color: 0x2e302f, x: 0 }));
  parts.push(turned([[0.019, -0.13], [0.026, -0.13], [0.026, -0.1], [0.019, -0.1], [0.019, -0.13]], 0, 0.07, { color: FINISH.rubber, mat: 'matte', seg: 14 }));
  parts.push(block(-0.07, 0.06, 0.034, 0.052, -0.014, 0.014, { color: shade(steel, 0.9) }));
  parts.push(block(-0.07, -0.03, 0.05, 0.07, -0.0235, -0.01, { color: shade(steel, 0.9) }));
  // 10 round magazine
  parts.push(bent(arc([0.012, -0.03], [0.06, -0.15], [0.016, -0.09], 8), 0.034, 0.036, 0.026, { color: shade(steel, 0.9) }));
  return { seed: 19, parts, meta: { sight: [0, 0.07, 0.1], muzzle: [0, 0, -0.65], grip: [0, -0.09, 0.05], fore: [0, -0.02, -0.25], eject: [0.02, 0.01, 0.0], length: 1.15 } };
}

// ------------------------------------------------------------------------------------------------------------------ Sako TRG-42
function trg42() {
  const od = shade(FINISH.polymerOD, 0.92);
  const parts = [];
  // action in blued steel, in a green chassis stock with a thumbhole-style grip, a long free-floated fluted barrel and a big brake
  parts.push(slab([[-0.14, -0.026], [-0.14, 0.03], [0.22, 0.03], [0.22, -0.026]], 0.036, { color: FINISH.blued }));
  parts.push(block(-0.14, -0.1, 0.0, 0.022, 0.0178, 0.0188, { color: shade(FINISH.blued, 1.4) }));
  parts.push(rail(-0.14, 0.22, 0.0395, { w: 0.0215, h: 0.01, color: FINISH.alloy }));
  parts.push(boltHandle(-0.075, 0.012, FINISH.bareSteel, od));
  parts.push(bar(-0.145, -0.1, 0.01, 0, 0.011, { color: FINISH.bareSteel }));
  parts.push(rblock(0.1, 0.55, -0.048, 0.0, -0.0275, 0.0275, 0.012, { color: od }));
  parts.push(slots(0.2, 0.5, -0.02, 0.0278, 8, 0.02, 0.008, { color: 0x1d2118 }));
  parts.push(slab([[-0.14, -0.026], [0.15, -0.026], [0.14, -0.05], [-0.04, -0.07], [-0.16, -0.09]], 0.044, { color: od, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.14, 0.03], [-0.22, 0.04], [-0.5, 0.058], [-0.52, 0.058], [-0.52, -0.09], [-0.44, -0.1], [-0.3, -0.115], [-0.17, -0.13], [-0.13, -0.09]], 0.044, { color: od, mat: 'matte', crease: 1.0 }));
  parts.push(block(-0.34, -0.5, 0.03, 0.062, -0.019, 0.019, { color: shade(od, 0.9), mat: 'matte' }));       // cheek riser
  parts.push(slab([[-0.52, -0.096], [-0.534, -0.096], [-0.534, 0.062], [-0.52, 0.062]], 0.05, { color: FINISH.rubber, mat: 'matte' }));
  parts.push(pistolGrip(-0.03, -0.04, 0.115, 0.055, 0.05, 0.036, od));
  parts.push(trigger(0.008, -0.01, -0.036), triggerGuard(-0.035, 0.05, -0.034, -0.062, 0, 0.0033, FINISH.alloy));
  parts.push(block(-0.008, 0.052, -0.1, -0.034, -0.0165, 0.0165, { color: FINISH.polymer, mat: 'matte' }));
  parts.push(bar(0.22, 0.74, 0, 0, 0.0135, { color: FINISH.blued, seg: 14 }));
  parts.push(muzzle(0.72, 0.8, 0, 0, 0.0215, { color: FINISH.blued, slots: 3, seg: 14 }));
  // folded bipod and the scope
  parts.push(link(P(0.4, -0.05, 0.02), P(0.56, -0.056, 0.026), 0.0042, { color: FINISH.alloy }), link(P(0.4, -0.05, -0.02), P(0.56, -0.056, -0.026), 0.0042, { color: FINISH.alloy }));
  parts.push(scope({ f0: -0.1, f1: 0.26, y: 0.07, tube: 0.0175, bell: 0.028, objective: 0.039, color: 0x23262a }));
  parts.push(scopeRings(-0.04, 0.12, 0.07, 0.0395, 0.0175));
  return { seed: 23, parts, meta: { sight: [0, 0.07, 0.1], muzzle: [0, 0, -0.8], grip: [0, -0.09, 0.03], fore: [0, -0.03, -0.3], eject: [0.02, 0.01, 0.0], length: 1.34 } };
}

// ------------------------------------------------------------------------------------------------------------------ Vidhwansak AMR
function vidhwansak() {
  const body = FINISH.alloy;
  const od = shade(FINISH.polymerOD, 0.85);
  const parts = [];
  parts.push(slab([[-0.22, -0.045], [-0.22, 0.042], [0.34, 0.042], [0.34, -0.045]], 0.062, { color: shade(body, 0.9) }));
  parts.push(rail(-0.2, 0.34, 0.052, { w: 0.03, h: 0.012, color: body }));
  parts.push(block(-0.12, -0.06, 0.0, 0.026, 0.0308, 0.032, { color: 0x101214, mat: 'matte' }));
  parts.push(boltHandle(-0.08, 0.016, body, od, 0.09, 0.008));
  parts.push(rblock(0.3, 0.82, -0.058, 0.0, -0.0345, 0.0345, 0.016, { color: od }));
  parts.push(slots(0.36, 0.78, -0.026, 0.0346, 8, 0.03, 0.012, { color: 0x1a1d14 }));
  parts.push(slab([[-0.22, 0.04], [-0.3, 0.05], [-0.6, 0.07], [-0.63, 0.07], [-0.63, -0.1], [-0.5, -0.115], [-0.3, -0.135], [-0.22, -0.14], [-0.2, -0.05]], 0.05, { color: od, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.63, -0.1], [-0.65, -0.1], [-0.65, 0.074], [-0.63, 0.074]], 0.055, { color: FINISH.rubber, mat: 'matte' }));
  parts.push(pistolGrip(-0.04, -0.045, 0.125, 0.06, 0.055, 0.04, od));
  parts.push(trigger(0.0, -0.014, -0.044), triggerGuard(-0.044, 0.056, -0.044, -0.074, 0, 0.0036, body));
  parts.push(block(0.0, 0.1, -0.13, -0.045, -0.02, 0.02, { color: FINISH.polymer, mat: 'matte' }));
  parts.push(bar(0.34, 1.12, 0, 0, 0.0225, { color: FINISH.blued, seg: 16 }));
  for (let i = 0; i < 7; i++) parts.push(turned([[0.0225, 0.82 + i * 0.04], [0.0245, 0.822 + i * 0.04], [0.0245, 0.836 + i * 0.04], [0.0225, 0.838 + i * 0.04]], 0, 0, { color: shade(FINISH.blued, 1.2), seg: 16 }));
  parts.push(muzzle(1.12, 1.3, 0, 0, 0.04, { color: FINISH.blued, slots: 5, seg: 16 }));
  parts.push(link(P(0.66, -0.06, 0.03), P(0.84, -0.09, 0.07), 0.006, { color: body }), link(P(0.66, -0.06, -0.03), P(0.84, -0.09, -0.07), 0.006, { color: body }));
  parts.push(scope({ f0: -0.1, f1: 0.38, y: 0.09, tube: 0.02, bell: 0.032, objective: 0.046, color: 0x23262a }));
  parts.push(scopeRings(-0.02, 0.2, 0.09, 0.052, 0.02));
  return { seed: 29, parts, meta: { sight: [0, 0.09, 0.1], muzzle: [0, 0, -1.3], grip: [0, -0.1, 0.04], fore: [0, -0.04, -0.45], eject: [0.03, 0.01, 0.0], length: 1.95 } };
}

// ------------------------------------------------------------------------------------------------------------------ Negev NG7
function negev() {
  const body = FINISH.alloy;
  const poly = FINISH.polymer;
  const parts = [];
  parts.push(slab([[-0.17, -0.04], [-0.17, 0.045], [0.17, 0.045], [0.17, -0.04]], 0.06, { color: shade(body, 0.95) }));
  parts.push(slab([[-0.16, 0.044], [-0.16, 0.058], [0.15, 0.058], [0.16, 0.044]], 0.056, { color: shade(body, 1.2) }));   // feed cover
  parts.push(rail(-0.15, 0.15, 0.066, { w: 0.0215, h: 0.01, color: body }));
  parts.push(block(-0.06, 0.04, 0.012, 0.038, 0.0308, 0.0322, { color: 0x101214, mat: 'matte' }));
  // handguard shroud with cooling holes, barrel, flash hider, carry handle and bipod
  parts.push(turned([[0, 0.17], [0.036, 0.17], [0.036, 0.43], [0.032, 0.436], [0, 0.436]], 0, 0, { color: poly, seg: 12, mat: 'matte' }));
  parts.push(slots(0.2, 0.41, 0.0, 0.0362, 7, 0.02, 0.012), slots(0.2, 0.41, 0.022, 0.03, 7, 0.02, 0.012));
  parts.push(bar(0.436, 0.5, 0, 0, 0.0115, { color: FINISH.blued, seg: 12 }));
  parts.push(muzzle(0.5, 0.57, 0, 0, 0.0175, { color: FINISH.blued, slots: 4, seg: 14 }));
  parts.push(link(P(0.18, 0.058, 0.0), P(0.2, 0.1, 0.0), 0.007, { color: FINISH.blued }), link(P(0.2, 0.1, 0.0), P(0.36, 0.1, 0.0), 0.007, { color: FINISH.blued }), link(P(0.36, 0.1, 0.0), P(0.38, 0.04, 0.0), 0.007, { color: FINISH.blued }));
  parts.push(block(0.4, 0.43, 0.036, 0.06, -0.0095, 0.0095, { color: FINISH.blued }), post(0.415, 0, 0.06, 0.082, 0.0019, { color: FINISH.blued, seg: 6 }));
  parts.push(link(P(0.3, -0.036, 0.02), P(0.45, -0.07, 0.07), 0.0055, { color: FINISH.blued }), link(P(0.3, -0.036, -0.02), P(0.45, -0.07, -0.07), 0.0055, { color: FINISH.blued }));
  // pistol grip, collapsible stock
  parts.push(pistolGrip(-0.04, -0.04, 0.125, 0.055, 0.05, 0.04, poly));
  parts.push(trigger(0.006, -0.012, -0.044), triggerGuard(-0.036, 0.05, -0.04, -0.07, 0, 0.0033, FINISH.alloy));
  parts.push(slab([[-0.17, 0.03], [-0.3, 0.036], [-0.42, 0.044], [-0.42, -0.085], [-0.3, -0.07], [-0.17, -0.044]], 0.05, { color: poly, mat: 'matte', crease: 1.0 }));
  parts.push(slab([[-0.42, -0.09], [-0.432, -0.09], [-0.432, 0.048], [-0.42, 0.048]], 0.052, { color: FINISH.rubber, mat: 'matte' }));
  // belt box under the gun and the belt of brass rounds climbing to the feed port
  parts.push(rblock(-0.07, 0.11, -0.19, -0.04, -0.056, 0.056, 0.012, { color: shade(FINISH.polymerOD, 0.9) }));
  parts.push(block(-0.055, 0.095, -0.2, -0.19, -0.05, 0.05, { color: FINISH.polymer, mat: 'matte' }));
  const belt = arc([0.02, -0.04], [0.0, 0.02], [0.06, -0.01], 7);
  belt.forEach(([f, y], i) => parts.push(round(f, y - 0.0, -0.052 - i * 0.0, 0.026, 0.0052)));
  parts.push(...belt.slice(0, 6).map(([f, y]) => round(f, y, -0.044, 0.024, 0.005)));
  return { seed: 31, parts, meta: { sight: [0, 0.082, -0.0], muzzle: [0, 0, -0.57], grip: [0, -0.09, 0.04], fore: [0, 0.0, -0.3], eject: [0.03, 0.02, 0.0], length: 1.0 } };
}

// ------------------------------------------------------------------------------------------------------------------ Carl Gustaf M4
function carlGustaf() {
  const od = 0x4a5440;
  const parts = [];
  // the smooth tube with the flared rear venturi and the muzzle collar, painted olive; grips, shoulder pad, sights and the loading hatch
  parts.push(turned([[0, -0.56], [0.082, -0.56], [0.082, -0.548], [0.066, -0.5], [0.056, -0.4], [0.056, 0.4], [0.06, 0.44], [0.058, 0.47], [0, 0.47]], 0, 0, { color: od, seg: 20, mat: 'matte', crease: 0.6 }));
  parts.push(turned([[0.0, -0.558], [0.074, -0.558], [0.074, -0.552], [0, -0.552]].reverse(), 0, 0, { color: 0x15171a, seg: 20, mat: 'matte' }));
  parts.push(turned([[0.056, -0.33], [0.063, -0.33], [0.063, -0.31], [0.056, -0.31]], 0, 0, { color: shade(od, 0.75), seg: 20, mat: 'matte' }));
  parts.push(turned([[0.056, 0.3], [0.064, 0.3], [0.064, 0.33], [0.056, 0.33]], 0, 0, { color: shade(od, 0.75), seg: 20, mat: 'matte' }));
  parts.push(rblock(-0.3, -0.08, -0.098, -0.052, -0.045, 0.045, 0.014, { color: FINISH.polymer }));        // shoulder cushion
  parts.push(pistolGrip(0.0, -0.058, 0.115, 0.05, 0.05, 0.04, FINISH.polymer));
  parts.push(trigger(0.012, -0.062, -0.09), triggerGuard(-0.03, 0.05, -0.058, -0.088, 0, 0.0033, FINISH.alloy));
  parts.push(slab([[0.2, -0.056], [0.26, -0.056], [0.255, -0.17], [0.205, -0.17]], 0.036, { color: FINISH.polymer, mat: 'matte', crease: 1.1 }));
  parts.push(bands(0.206, 0.254, -0.165, -0.07, 0.018, 7), bands(0.206, 0.254, -0.165, -0.07, -0.018, 7));
  parts.push(block(-0.08, 0.14, 0.052, 0.062, -0.014, 0.014, { color: FINISH.alloy }));
  // the sight stands on a tall bracket so the line of sight clears the flared rear of the tube
  parts.push(block(-0.07, -0.04, 0.062, 0.12, -0.012, 0.012, { color: FINISH.alloy }), block(0.04, 0.07, 0.062, 0.12, -0.012, 0.012, { color: FINISH.alloy }));
  parts.push(scope({ f0: -0.06, f1: 0.1, y: 0.12, tube: 0.0155, bell: 0.021, objective: 0.026, color: 0x2a2d30, turrets: true }));
  parts.push(block(0.34, 0.37, 0.05, 0.066, -0.006, 0.006, { color: FINISH.blued }), post(0.355, 0, 0.066, 0.082, 0.002, { color: FINISH.blued, seg: 6 }));
  parts.push(block(-0.2, -0.12, 0.052, 0.066, -0.014, 0.014, { color: FINISH.blued }), block(-0.2, -0.19, 0.066, 0.082, -0.0045, 0.0045, { color: FINISH.blued }));
  parts.push(block(0.06, 0.2, 0.0, 0.056, 0.055, 0.064, { color: shade(od, 0.8), mat: 'matte' }));       // loading hatch / breech block
  parts.push(link(P(0.18, -0.054, 0.056), P(0.18, -0.07, 0.07), 0.004, { color: FINISH.alloy }));
  return { seed: 37, parts, meta: { sight: [0, 0.12, 0.06], eyeRelief: 0.5, muzzle: [0, 0, -0.47], grip: [0, -0.115, 0.025], fore: [0, -0.1, -0.23], eject: [0, -0.03, 0.55], length: 1.03 } };
}

export const WEAPON_MODELS = { sig716, ak203, insas, tavor, asmi, svd, trg42, vidhwansak, negev, pistol9mm, carlGustaf };
