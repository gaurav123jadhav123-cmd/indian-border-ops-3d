// Who the bots are: names, personalities, skill levels and loadouts.
// Pure data plus a few small helpers, so tuning a bot never means touching the brain.
import { isAllowedForSlot } from '../shared/arsenal.js';

/** Deterministic random numbers (mulberry32). Every bot owns one, seeded from the room's rng. */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random source with the handy helpers the brain keeps asking for. */
export class Dice {
  constructor(seed) {
    this.next = makeRng(seed);
  }

  range(lo, hi) {
    return lo + (hi - lo) * this.next();
  }

  int(lo, hi) {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  chance(p) {
    return this.next() < p;
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  pick(list) {
    return list[Math.floor(this.next() * list.length)];
  }

  /** Normal distribution, mean 0, deviation 1. */
  gauss() {
    const u = Math.max(1e-9, this.next());
    const v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** entries: [[value, weight], ...] */
  weighted(entries) {
    let total = 0;
    for (const [, w] of entries) total += Math.max(0, w);
    if (!(total > 0)) return entries[0][0];
    let roll = this.next() * total;
    for (const [value, w] of entries) {
      roll -= Math.max(0, w);
      if (roll <= 0) return value;
    }
    return entries[entries.length - 1][0];
  }
}

// ---------------------------------------------------------------- names
const FIRST_NAMES = [
  'Arjun', 'Vikram', 'Rudra', 'Kabir', 'Veer', 'Shaurya', 'Ranveer', 'Aditya', 'Karan', 'Ishaan',
  'Dhruv', 'Sahil', 'Rohan', 'Aarav', 'Yash', 'Nikhil', 'Pranav', 'Tejas', 'Vihaan', 'Harsh',
  'Manav', 'Omkar', 'Siddhant', 'Kunal', 'Ayaan', 'Mihir', 'Raghav', 'Devansh', 'Jai', 'Neel',
  'Parth', 'Sameer', 'Tanmay', 'Uday', 'Vedant', 'Zorawar', 'Balraj', 'Gurmeet', 'Hardik', 'Lakshya',
  'Aryan', 'Chirag', 'Dev', 'Eshan', 'Farhan', 'Gagan', 'Himmat', 'Imran', 'Jatin', 'Kartik',
  'Laksh', 'Madhav', 'Naveen', 'Pratap', 'Rajveer', 'Samar', 'Tushar', 'Varun', 'Yuvraj', 'Zain'
];

/** A believable player name. `taken` (lower-case callsigns already in the room) keeps two bots from sharing a first name. */
export function botCallsign(dice, taken = []) {
  let name = dice.pick(FIRST_NAMES);
  for (let tries = 0; tries < 12 && taken.some((t) => t.includes(name.toLowerCase())); tries++) {
    name = dice.pick(FIRST_NAMES);
  }
  const style = dice.int(0, 4);
  const n = String(dice.int(1, 99)).padStart(2, '0');
  if (style === 0) return name;
  if (style === 1) return `${name}_${n}`;
  if (style === 2) return `${name}${n}`;
  if (style === 3) return `${name}.${n}`;
  return `${n}_${name}`;
}

// ---------------------------------------------------------------- personalities
// aggression / caution: 0..1.  range: multiplier on the distance the bot likes to fight at.
// goals: how much the bot likes each kind of destination when nothing else is going on.
export const PERSONAS = Object.freeze({
  rusher: {
    weight: 22, aggression: 0.85, caution: 0.2, range: 0.65, sprint: 0.8, crouch: 0.08, nade: 0.6, retreatHp: 0.22,
    guns: ['asmi', 'tavor', 'ak203', 'insas'],
    goals: { advance: 3.0, hunt: 2.4, flank: 1.0, hold: 0.3, loot: 1.0, support: 0.8, patrol: 0.5 }
  },
  anchor: {
    weight: 20, aggression: 0.35, caution: 0.8, range: 1.2, sprint: 0.35, crouch: 0.5, nade: 0.35, retreatHp: 0.38,
    guns: ['sig716', 'ak203', 'insas'],
    goals: { advance: 0.8, hunt: 1.0, flank: 0.3, hold: 3.2, loot: 0.9, support: 1.0, patrol: 0.6 }
  },
  flanker: {
    weight: 18, aggression: 0.6, caution: 0.5, range: 0.9, sprint: 0.6, crouch: 0.2, nade: 0.5, retreatHp: 0.3,
    guns: ['tavor', 'insas', 'asmi', 'ak203'],
    goals: { advance: 1.2, hunt: 1.4, flank: 3.2, hold: 0.5, loot: 1.1, support: 0.6, patrol: 0.5 }
  },
  support: {
    weight: 18, aggression: 0.5, caution: 0.55, range: 1.0, sprint: 0.5, crouch: 0.3, nade: 0.45, retreatHp: 0.33,
    guns: ['insas', 'ak203', 'tavor', 'sig716'],
    goals: { advance: 1.2, hunt: 1.2, flank: 0.5, hold: 1.0, loot: 1.0, support: 3.0, patrol: 0.5 }
  },
  sniper: {
    weight: 10, aggression: 0.3, caution: 0.85, range: 2.2, sprint: 0.3, crouch: 0.55, nade: 0.15, retreatHp: 0.4,
    guns: ['svd'],
    goals: { advance: 0.4, hunt: 0.6, flank: 0.3, hold: 3.5, loot: 1.3, support: 0.3, patrol: 0.3 }
  },
  allround: {
    weight: 12, aggression: 0.55, caution: 0.45, range: 1.0, sprint: 0.5, crouch: 0.25, nade: 0.4, retreatHp: 0.3,
    guns: ['sig716', 'ak203', 'insas', 'tavor', 'asmi'],
    goals: { advance: 1.5, hunt: 1.5, flank: 1.0, hold: 1.0, loot: 1.0, support: 1.0, patrol: 0.8 }
  }
});

// ---------------------------------------------------------------- skill levels
// reactMs      how long before a bot can fire after it first notices an enemy
// turnRate     fastest the crosshair can swing (radians per second)
// trackTau     how far behind a moving enemy the bot's idea of his position lags (seconds)
// wobble       size of the crosshair's random drift (radians); never zero, so nobody has an aimbot
// vision       how far it can pick out a standing soldier (metres)
// fovHalf      half of the field of view in radians (everything outside is not noticed)
// memoryMs     how long it remembers where it last saw somebody
export const LEVELS = Object.freeze({
  easy: {
    reactMs: [560, 950], turnRate: 3.4, trackTau: 0.30, wobble: 0.052, vision: 78, fovHalf: 1.05, memoryMs: 4000,
    burstScale: 0.8, strafe: 0.45, headAim: 0.06, nade: 0.5, missile: 0.35
  },
  normal: {
    reactMs: [360, 640], turnRate: 5.2, trackTau: 0.20, wobble: 0.034, vision: 100, fovHalf: 1.16, memoryMs: 6000,
    burstScale: 1.0, strafe: 0.7, headAim: 0.14, nade: 1.0, missile: 1.0
  },
  hard: {
    reactMs: [220, 420], turnRate: 7.6, trackTau: 0.12, wobble: 0.020, vision: 125, fovHalf: 1.26, memoryMs: 8500,
    burstScale: 1.2, strafe: 0.9, headAim: 0.24, nade: 1.4, missile: 1.4
  }
});

/** A fresh personality and skill set. No two bots end up with the same numbers. */
export function makeProfile(level, dice) {
  const L = LEVELS[level] ?? LEVELS.normal;
  const persona = dice.weighted(Object.entries(PERSONAS).map(([key, v]) => [key, v.weight]));
  const P = PERSONAS[persona];
  const jit = (v, spread = 0.18) => v * dice.range(1 - spread, 1 + spread);
  return {
    level: LEVELS[level] ? level : 'normal',
    persona,
    aggression: Math.min(1, Math.max(0, P.aggression + dice.range(-0.12, 0.12))),
    caution: Math.min(1, Math.max(0, P.caution + dice.range(-0.12, 0.12))),
    range: jit(P.range, 0.15),
    sprint: P.sprint,
    crouch: P.crouch,
    nade: P.nade * L.nade,
    missile: L.missile,
    retreatHp: P.retreatHp * 100 * dice.range(0.85, 1.15),
    goals: P.goals,
    reactMs: jit(dice.range(L.reactMs[0], L.reactMs[1]), 0.08),
    turnRate: jit(L.turnRate),
    trackTau: jit(L.trackTau),
    wobble: jit(L.wobble, 0.25),
    vision: jit(L.vision, 0.1),
    fovHalf: L.fovHalf,
    memoryMs: jit(L.memoryMs, 0.2),
    burstScale: L.burstScale * dice.range(0.85, 1.15),
    strafe: Math.min(1, L.strafe * dice.range(0.8, 1.2)),
    headAim: L.headAim * dice.range(0.7, 1.3),
    // some bots stop to shoot, others keep moving
    stopShoot: dice.range(0.2, 0.55)
  };
}

/** A legal loadout (nothing that is only available from air drops). */
export function pickLoadout(persona, dice) {
  const guns = (PERSONAS[persona] ?? PERSONAS.allround).guns.filter((id) => isAllowedForSlot('primary', id));
  return {
    primary: guns.length ? dice.pick(guns) : 'sig716',
    secondary: 'pistol9mm',
    launcher: 'carlGustaf'
  };
}
