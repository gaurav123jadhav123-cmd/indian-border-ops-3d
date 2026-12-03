// One bot's mind. It plays through exactly the same doors a human does: handleMove, handleShoot,
// handleReload, handleThrow ... so speed limits, spread, ammo and cooldowns apply to it too.
//
// What makes it feel like a person and not a script:
//   * it only knows what it can see (line of sight, field of view, smoke), hear, or was told
//   * it needs a moment to react, then swings its crosshair at a limited speed, and the crosshair
//     drifts a little (more when it moves, is shot at, or the target is far away)
//   * it remembers where it last saw somebody, and goes and looks
//   * every bot has its own personality and skill, and picks goals at random, so no two walk alike
//   * it strafes, stops to shoot, crouches, takes cover, heals, reloads, throws grenades, calls
//     missile strikes, grabs airdrops and runs from grenades and incoming strikes
import { ARSENAL } from '../shared/arsenal.js';
import {
  MAP_HALF_SIZE, PLAYER_RADIUS, STANCE_SCALE, STRUCTURES, getTerrainHeight, getEyePosition,
  forwardFromAngles, moveSpeed, resolveObstacles, clampToMap
} from '../shared/world.js';
import { AIRDROP_ZONES } from '../systems/airdrop.js';
import { getNavGrid, lineOfSight } from './navigation.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrap = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
/** Yaw that looks along (dx, dz). Yaw 0 looks toward -Z. */
const yawTo = (dx, dz) => Math.atan2(-dx, -dz);

const LIMIT = MAP_HALF_SIZE - 8; // bots keep this far from the edge of the map

// Places worth walking to: bunkers, airdrop zones and some open lanes.
const POINTS_OF_INTEREST = Object.freeze([
  ...STRUCTURES.map((s) => ({ x: s.x, z: s.z, ring: s.w / 2 + 4 })),
  ...AIRDROP_ZONES.map((z) => ({ x: z.x, z: z.z, ring: 6 })),
  { x: -85, z: -30, ring: 8 }, { x: -85, z: 30, ring: 8 }, { x: 85, z: -30, ring: 8 }, { x: 85, z: 30, ring: 8 },
  { x: 0, z: -45, ring: 8 }, { x: 0, z: 45, ring: 8 }, { x: -55, z: 60, ring: 8 }, { x: 55, z: -60, ring: 8 }
]);

const weaponOf = (p) => ARSENAL[p.loadout[p.activeSlot]] ?? ARSENAL.sig716;

export class BotBrain {
  /**
   * @param {import('./manager.js').BotManager} manager
   * @param {object} p       the bot's player record in the room
   * @param {object} profile personality and skill (see profiles.js)
   * @param {import('./profiles.js').Dice} dice this bot's own random numbers
   * @param {number} now
   * @param {number} startDelayMs how long it idles after joining (people need a moment to load in)
   */
  constructor(manager, p, profile, dice, now, startDelayMs = 0) {
    this.mgr = manager;
    this.room = manager.room;
    this.p = p;
    this.profile = profile;
    this.dice = dice;
    this.nav = getNavGrid();
    this.errors = 0;
    this.disabled = false;
    this.startAt = now + startDelayMs;
    this.nextThinkAt = now + dice.range(0, 150);
    this.nextNadeAt = now + dice.range(8000, 20000);
    this.nextMissileAt = now + dice.range(20000, 50000);
    this.nextSmokeAt = now + 15000;
    this.stats = { goals: 0, shots: 0, kills: 0, stuck: 0, fights: 0 };
    this.reset(now);
  }

  // ---------------------------------------------------------------- lifecycle
  /** Called when the bot spawns or respawns: a clean head. */
  reset(now) {
    const { p, dice } = this;
    this.mgr.releaseClaims(p.id);
    this.yaw = p.yaw;
    this.pitch = 0;
    this.vx = 0;
    this.vz = 0;
    this.goal = null;
    this.path = null;
    this.pathIdx = 0;
    this.repathAt = 0;
    this.memory = new Map();
    this.heard = [];
    this.visible = [];
    this.target = null;
    this.mode = 'roam';
    this.offYaw = 0;
    this.offPitch = 0;
    this.nextWobbleAt = now;
    this.burstLeft = 0;
    this.burstPauseUntil = 0;
    this.clickAt = 0;
    this.strafeDir = 0;
    this.strafeUntil = 0;
    this.stance = 'stand';
    this.stanceUntil = 0;
    this.sprint = false;
    this.ads = false;
    this.lookAt = null;
    this.scanPhase = dice.range(0, TAU);
    this.scanSpeed = dice.range(0.35, 0.8);
    this.facing = p.yaw;
    this.flee = null;
    this.alertUntil = 0;
    this.lastDamagedAt = -1e9;
    this.lastAttackerId = null;
    this.lastSeenEnemyAt = -1e9;
    this.lastGoalType = null;
    this.sprintPref = false;
    this.stuckAt = now;
    this.stuckX = p.x;
    this.stuckZ = p.z;
    this.stuckCount = 0;
    this.peekAt = 0;
    this.nextHearAt = 0;
    this.lastActAt = now;
  }

  get enemyDirZ() {
    // Bharat starts in the north (z < 0) and fights toward +z; OPFOR the other way round.
    if (this.p.team === 'bharat') return 1;
    if (this.p.team === 'opfor') return -1;
    return this.p.z > 0 ? -1 : 1; // free-for-all: head for the middle and beyond
  }

  allies() {
    const out = [];
    if (!this.room.teamMode) return out;
    for (const o of this.room.players.values()) {
      if (o !== this.p && o.alive && o.connected && o.team === this.p.team) out.push(o);
    }
    return out;
  }

  // ------------------------------------------------------------------- tick
  tick(now, dt) {
    const p = this.p;
    if (!p.alive || p.status === 'left' || p.droneId) return;
    if (now >= this.nextThinkAt) {
      this.think(now);
      const base = this.target ? 85 : 140;
      this.nextThinkAt = now + base * this.dice.range(0.8, 1.25);
    }
    this.act(now, dt);
  }

  // ------------------------------------------------------------------ think
  think(now) {
    this.perceive(now);
    this.checkDangers(now);
    this.pickTarget(now);
    this.expireMemory(now);
    if (this.target) {
      this.mode = 'combat';
      this.decideCombat(now);
    } else {
      this.mode = 'roam';
      this.decideRoam(now);
    }
    this.upkeep(now);
    this.checkStuck(now);
  }

  // ------------------------------------------------------------- perception
  perceive(now) {
    const { p, room, profile: prof, mgr } = this;
    const eye = getEyePosition(p);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const cosFov = Math.cos(prof.fovHalf);
    this.visible.length = 0;
    for (const m of this.memory.values()) m.visible = false;

    for (const o of room.players.values()) {
      if (o === p || !o.alive || !o.connected || o.status === 'left') continue;
      if (room.teamMode && o.team === p.team) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const d2 = dx * dx + dz * dz;
      const sizeK = o.stance === 'prone' ? 0.6 : o.stance === 'crouch' ? 0.85 : 1;
      const range = prof.vision * sizeK;
      if (d2 > range * range) continue;
      const d = Math.sqrt(d2);
      if (d > 9 && (fx * dx + fz * dz) / d < cosFov) continue; // outside the field of view
      const sc = STANCE_SCALE[o.stance] ?? 1;
      if (
        !lineOfSight(eye.x, eye.y, eye.z, o.x, o.y + 1.1 * sc, o.z, mgr.smokes)
        && !lineOfSight(eye.x, eye.y, eye.z, o.x, o.y + 1.62 * sc, o.z, mgr.smokes)
      ) continue;
      this.visible.push(o);
      this.noteSighting(o, d, now);
    }
  }

  noteSighting(o, d, now) {
    let m = this.memory.get(o.id);
    const fresh = !m || now - m.seenAt > 2500;
    if (!m) {
      m = { id: o.id, x: o.x, z: o.z, vx: 0, vz: 0, seenAt: now, firstSeenAt: now, approx: false, visible: true, dist: d };
      this.memory.set(o.id, m);
    } else {
      const dt = (now - m.seenAt) / 1000;
      if (dt > 0.02 && dt < 1) {
        m.vx = m.vx * 0.5 + ((o.x - m.x) / dt) * 0.5;
        m.vz = m.vz * 0.5 + ((o.z - m.z) / dt) * 0.5;
      }
      m.x = o.x;
      m.z = o.z;
      m.seenAt = now;
      m.approx = false;
      m.dist = d;
      if (fresh) m.firstSeenAt = now;
    }
    m.visible = true;
    this.lastSeenEnemyAt = now;
    this.alertUntil = now + 8000;
    if (fresh) this.mgr.callout(this, o, now);
  }

  expireMemory(now) {
    const keep = this.profile.memoryMs;
    for (const [id, m] of this.memory) {
      const o = this.room.players.get(id);
      if (!o || !o.alive || o.status === 'left' || now - m.seenAt > keep) this.memory.delete(id);
    }
    while (this.heard.length && now - this.heard[0].t > 9000) this.heard.shift();
  }

  /** Grenades at my feet and missile strikes overhead: run. */
  checkDangers(now) {
    const { p, room } = this;
    if (this.flee && now > this.flee.until) this.flee = null;
    if (this.flee) return;
    for (const g of room.projectiles.grenades) {
      if (g.type !== 'frag' || g.ownerId === p.id) continue;
      const owner = room.players.get(g.ownerId);
      if (room.teamMode && owner && owner.team === p.team) continue; // our own side's grenades cannot hurt us
      if (Math.hypot(g.x - p.x, g.z - p.z) < 11) {
        this.beginFlee(g.x, g.z, 12, now, this.dice.range(250, 650), this.dice.range(1400, 2200));
        return;
      }
    }
  }

  beginFlee(x, z, radius, now, reactMs, durationMs) {
    this.flee = { x, z, radius, reactAt: now + reactMs, until: now + reactMs + durationMs };
  }

  /** A missile strike was called on (x, z): move out of the circle if I am in it. */
  warnMissile(x, z, radius, etaMs, now) {
    const { p } = this;
    if (!p.alive || Math.hypot(p.x - x, p.z - z) > radius + 4) return;
    this.beginFlee(x, z, radius + 6, now, this.dice.range(400, 1100), Math.max(1500, etaMs));
  }

  // --------------------------------------------------------- hearing / radio
  /** Gunfire or an explosion somewhere. `enemy` says whose it was. */
  hear(x, z, loud, enemy, now) {
    if (this.target && this.target.visible) return;
    if (now < this.nextHearAt) return; // one burst of gunfire is one piece of news, not thirty
    this.nextHearAt = now + this.dice.range(600, 1400);
    this.alertUntil = Math.max(this.alertUntil, now + (enemy ? 6000 : 3000));
    if (!enemy) {
      // friendly fighting nearby: interest, not a threat
      if (this.profile.persona === 'support' || this.profile.persona === 'rusher') {
        this.heard.push({ x, z, t: now, friendly: true });
      }
      return;
    }
    this.heard.push({ x, z, t: now, friendly: false });
    if (this.heard.length > 8) this.heard.shift();
    const curious = this.profile.aggression * 0.7 + 0.2 + (loud > 1 ? 0.1 : 0);
    if (this.dice.chance(curious)) {
      this.lookAt = { x, z, from: now + this.dice.range(150, 450), until: now + this.dice.range(1400, 2600) };
    }
    if (!this.busy(now) && this.dice.chance(this.profile.aggression * 0.55)) {
      this.beginGoal('investigate', { x, z }, now);
    }
  }

  /** A teammate spotted somebody (or died to them). Position is approximate. */
  hearCallout(enemyId, x, z, now) {
    const m = this.memory.get(enemyId);
    if (m && now - m.seenAt < 1500) return;
    this.memory.set(enemyId, { id: enemyId, x, z, vx: 0, vz: 0, seenAt: now, firstSeenAt: now, approx: true, visible: false, dist: 0 });
    this.alertUntil = Math.max(this.alertUntil, now + 6000);
    if (!this.target && !this.busy(now) && this.goal?.type !== 'loot'
      && this.dice.chance(0.25 + this.profile.aggression * 0.5)) {
      this.beginGoal('hunt', { x, z }, now);
    }
  }

  /** Somebody hurt me. */
  onDamaged(attacker, src, explosive, now) {
    this.lastDamagedAt = now;
    this.alertUntil = now + 8000;
    if (!src) return;
    if (explosive) {
      this.lookAt = { x: src.x, z: src.z, from: now + this.dice.range(100, 300), until: now + 1200 };
      return;
    }
    if (attacker && attacker !== this.p) {
      this.lastAttackerId = attacker.id;
      const m = this.memory.get(attacker.id);
      if (!m || now - m.seenAt > 1500) {
        const noise = 3 + Math.hypot(src.x - this.p.x, src.z - this.p.z) * 0.07;
        this.memory.set(attacker.id, {
          id: attacker.id, x: src.x + this.dice.gauss() * noise, z: src.z + this.dice.gauss() * noise,
          vx: 0, vz: 0, seenAt: now, firstSeenAt: now, approx: true, visible: false, dist: 0
        });
      }
      if (!this.target) {
        this.lookAt = { x: src.x, z: src.z, from: now + this.profile.reactMs * 0.45, until: now + 2200 };
      }
    }
  }

  // ----------------------------------------------------------------- target
  pickTarget(now) {
    const { p } = this;
    let best = null;
    let bestScore = -Infinity;
    for (const o of this.visible) {
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      let score = -d;
      if (this.target && this.target.id === o.id) score += 14; // stick with who I am fighting
      if (o.id === this.lastAttackerId && now - this.lastDamagedAt < 3500) score += 16;
      if (o.hp < 40) score += 6;
      if (score > bestScore) { bestScore = score; best = o; }
    }
    if (best) {
      if (!this.target || this.target.id !== best.id) this.startTracking(best, now);
      const t = this.target;
      t.visible = true;
      t.lastSeenAt = now;
      if (now >= t.headUntil) {
        t.head = this.dice.chance(this.profile.headAim);
        t.headUntil = now + this.dice.range(1200, 2800);
      }
      return;
    }
    if (this.target) {
      this.target.visible = false;
      if (now - this.target.lastSeenAt > 900) this.loseTarget(now);
    }
  }

  startTracking(o, now) {
    const { profile: prof, dice } = this;
    const d = Math.hypot(o.x - this.p.x, o.z - this.p.z);
    let react = prof.reactMs * dice.range(0.85, 1.2);
    if (now < this.alertUntil) react *= 0.7;
    if (now - this.lastSeenEnemyAt < 2500 && this.target) react *= 0.6; // already in a fight: switching is quicker
    if (d > 70) react *= 1.15;
    this.target = {
      id: o.id,
      firstSeenAt: now,
      lastSeenAt: now,
      aimStartAt: now + react * 0.4,
      reactReadyAt: now + react,
      px: o.x, py: o.y, pz: o.z,
      visible: true,
      head: dice.chance(prof.headAim),
      headUntil: now + dice.range(1200, 2800)
    };
    // the first swing is never exact
    this.offYaw += dice.gauss() * 0.05;
    this.offPitch += dice.gauss() * 0.03;
    this.burstLeft = 0;
    this.stats.fights++;
  }

  loseTarget(now) {
    const { dice, profile: prof } = this;
    const lost = this.target;
    this.target = null;
    this.burstLeft = 0;
    const m = lost ? this.memory.get(lost.id) : null;
    if (m && this.room.players.get(lost.id)?.alive) {
      const r = dice.next();
      if (r < 0.55 * (0.5 + prof.aggression)) {
        this.beginGoal('hunt', { x: m.x + dice.gauss() * 3, z: m.z + dice.gauss() * 3 }, now);
      } else if (r < 0.85) {
        this.beginGoal('hold', { x: this.p.x, z: this.p.z, facing: yawTo(m.x - this.p.x, m.z - this.p.z) }, now);
      } else {
        this.goal = null;
      }
    }
  }

  // ----------------------------------------------------------------- combat
  /** The distance range this bot likes to fight at with the weapon in its hands. */
  fightRange(w) {
    const { profile: prof } = this;
    let rmin = 0.12 * w.range * prof.range;
    let rmax = 0.38 * w.range * prof.range;
    if (w.category === 'sniper') { rmin = 45; rmax = prof.vision * 0.9; }
    rmax = Math.min(rmax, prof.vision * 0.85);
    rmin = Math.min(rmin, rmax - 8);
    return [Math.max(4, rmin), Math.max(14, rmax)];
  }

  decideCombat(now) {
    const { p, room, profile: prof, dice } = this;
    const o = room.players.get(this.target.id);
    if (!o || !o.alive) { this.target = null; return; }
    const d = Math.hypot(o.x - p.x, o.z - p.z);
    const w = weaponOf(p);

    // a weak soldier backs out of the fight and heals, unless there is nowhere to go
    if (p.hp < prof.retreatHp && d > 10 && this.goal?.type !== 'retreat' && now >= (this.noRetreatUntil ?? 0)) {
      const cover = this.findCover(o.x, o.z, now);
      if (cover) {
        this.beginGoal('retreat', cover, now);
        this.sprintPref = true;
      } else {
        this.noRetreatUntil = now + 6000; // cornered: fight on
      }
    }

    // stay on the move, or stop to shoot straight
    if (now >= this.strafeUntil) this.rollStrafe(now, d);
    if (now >= this.stanceUntil) this.rollCombatStance(now, d, w);

    // switch to the pistol when the rifle is dry and the enemy is close
    const prim = p.ammo.primary;
    const sec = p.ammo.secondary;
    if (p.activeSlot === 'primary' && prim.mag === 0 && sec && sec.mag > 0 && d < 32 && this.target.visible) {
      room.handleSwitch(p, 'secondary', now);
    }

    this.maybeThrowAt(o, d, now);
    this.maybeCallMissile(now);
    if (this.target.visible && p.heal && d < 45) room.handleCancelHeal(p);
    this.mgrLevelPressure = prof.aggression; // (kept for tests / debugging)
  }

  rollStrafe(now, d) {
    const { dice, profile: prof } = this;
    const stop = dice.chance(prof.stopShoot * (d > 40 ? 1.3 : 0.8));
    if (stop) {
      this.strafeDir = 0;
      this.strafeUntil = now + dice.range(350, 900);
    } else if (dice.chance(prof.strafe)) {
      this.strafeDir = this.strafeDir === 0 ? dice.sign() : (dice.chance(0.7) ? -this.strafeDir : this.strafeDir);
      this.strafeUntil = now + dice.range(350, 1300);
    } else {
      this.strafeDir = 0;
      this.strafeUntil = now + dice.range(300, 700);
    }
  }

  rollCombatStance(now, d, w) {
    const { dice, profile: prof } = this;
    let stance = 'stand';
    if (this.strafeDir === 0) {
      if (w.category === 'sniper' && d > 80 && dice.chance(0.35)) stance = 'prone';
      else if (d > 28 && dice.chance(prof.crouch * 1.3 + 0.05)) stance = 'crouch';
    }
    this.stance = stance;
    this.stanceUntil = now + dice.range(900, 2200);
  }

  // ------------------------------------------------------------ area weapons
  maybeThrowAt(o, d, now) {
    const { p, room, profile: prof, dice } = this;
    if (now < this.nextNadeAt || now < p.nextThrowAt || p.heal) return;
    const visible = this.target.visible;
    const grenades = p.inventory.frag ?? 0;
    const smokes = p.inventory.smoke ?? 0;

    // smoke when the fight is going badly
    if (smokes > 0 && now >= this.nextSmokeAt && p.hp < 45 && visible && d > 14 && dice.chance(0.12)) {
      if (this.throwAt('smoke', o.x, o.z, Math.min(14, d * 0.5), now)) {
        this.nextSmokeAt = now + dice.range(25000, 40000);
        this.nextNadeAt = now + dice.range(3000, 7000);
        return;
      }
    }
    if (grenades <= 0 || d < 12 || d > 32) return;
    // people throw when the enemy is behind something, and sometimes just because
    const chance = prof.nade * (visible ? 0.075 : 0.25);
    if (!dice.chance(chance)) return;
    if (this.throwAt('frag', o.x, o.z, d, now)) this.nextNadeAt = now + dice.range(7000, 16000);
  }

  /** Throw a grenade so it lands near (x, z). Returns true when it was thrown. */
  throwAt(type, x, z, distance, now) {
    const { p, room, dice } = this;
    const eye = getEyePosition(p);
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return false;
    const bearing = yawTo(dx, dz);
    if (Math.abs(wrap(bearing - this.yaw)) > 1.0) return false; // not looking that way
    const ux = dx / d;
    const uz = dz / d;
    const cfg = room.rules.grenade;
    const pitch = solveThrowPitch(eye, ux, uz, Math.min(distance, d) * dice.range(0.92, 1.08), cfg);
    if (pitch === null) return false;
    const yawErr = dice.gauss() * 0.03;
    const c = Math.cos(pitch);
    const dir = {
      x: (ux * Math.cos(yawErr) - uz * Math.sin(yawErr)) * c,
      y: Math.sin(pitch),
      z: (uz * Math.cos(yawErr) + ux * Math.sin(yawErr)) * c
    };
    // do not throw into the wall in front of my nose
    const near = rayBlockedWithin(eye, dir, 5);
    if (near) return false;
    room.handleThrow(p, { type, dir }, now);
    return true;
  }

  maybeCallMissile(now) {
    const { p, room, profile: prof, dice } = this;
    if (now < this.nextMissileAt || now < p.cooldowns.missile || p.hp < 40 || now - this.lastDamagedAt < 2000) return;
    // the best place to hit: somebody who has been staying put, or a group
    let best = null;
    let bestScore = 0;
    for (const m of this.memory.values()) {
      if (now - m.seenAt > 5000) continue;
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      if (d < 32 || d > 105) continue;
      const still = Math.hypot(m.vx, m.vz) < 1.2 ? 1 : 0.4;
      let cluster = 1;
      for (const other of this.memory.values()) {
        if (other !== m && Math.hypot(other.x - m.x, other.z - m.z) < 14) cluster += 1;
      }
      const score = still * cluster;
      if (score > bestScore) { bestScore = score; best = m; }
    }
    this.nextMissileAt = now + dice.range(4000, 9000);
    if (!best) return;
    if (!dice.chance(0.12 * prof.missile * bestScore * (0.5 + prof.aggression))) return;
    const lead = 2.2 * 0.6;
    const tx = best.x + best.vx * lead;
    const tz = best.z + best.vz * lead;
    const eye = getEyePosition(p);
    const ty = getTerrainHeight(tx, tz);
    const dx = tx - eye.x;
    const dy = ty - eye.y;
    const dz = tz - eye.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1) return;
    room.handleMissile(p, { dir: { x: dx / len, y: dy / len, z: dz / len } }, now);
    this.nextMissileAt = now + dice.range(25000, 60000);
  }

  // ------------------------------------------------------------------ roam
  decideRoam(now) {
    const { p } = this;
    // finishing what the bot was doing
    if (this.goal) {
      const g = this.goal;
      if (g.type === 'loot') {
        const crate = this.room.airdrops.find(g.crateId);
        if (!crate) this.endGoal(now);
        else if (Math.hypot(p.x - crate.x, p.z - crate.z) < this.room.rules.airdrop.lootRadius - 0.5) {
          this.room.handleLoot(p, { crateId: crate.id }, now);
          this.endGoal(now);
        }
      } else if (now >= g.until) {
        this.endGoal(now);
      } else if (g.arrived) {
        this.onArrived(now);
      }
    }
    if (!this.goal && now >= this.startAt) this.pickGoal(now);

    // keep the path fresh for goals that move
    if (this.goal && this.path && now >= this.repathAt && (this.goal.type === 'hunt' || this.goal.type === 'support')) {
      this.planPath(now);
    }
  }

  /** Busy with something that a distant noise should not interrupt. */
  busy(now) {
    return !!this.p.heal || this.goal?.type === 'retreat'
      || !!(this.goal && this.goal.type === 'hold' && this.goal.arrived && now < this.goal.until);
  }

  holdingStill(now) {
    return !!(this.goal && this.goal.type === 'hold' && this.goal.arrived && now < this.goal.until) || !!this.p.heal;
  }

  onArrived(now) {
    const g = this.goal;
    const { dice } = this;
    if (g.type === 'hold') return; // stays until `until`
    if (g.type === 'hunt' || g.type === 'investigate') {
      if (!g.searchUntil) {
        g.searchUntil = now + dice.range(2200, 4500);
        g.until = Math.min(g.until, g.searchUntil + 300);
        return;
      }
      if (now >= g.searchUntil) this.endGoal(now);
      return;
    }
    if (g.type === 'retreat') {
      if (now >= (g.restUntil ?? (g.restUntil = now + dice.range(2500, 5000)))) this.endGoal(now);
      return;
    }
    this.endGoal(now);
  }

  endGoal(now) {
    if (this.goal) {
      this.lastGoalType = this.goal.type;
      if (this.goal.type === 'loot') this.mgr.releaseClaims(this.p.id);
      if (this.goal.type === 'retreat') this.noRetreatUntil = now + 20000; // no endless dancing
    }
    this.goal = null;
    this.path = null;
  }

  pickGoal(now) {
    const { p, profile: prof, dice, room } = this;
    const g = prof.goals;
    const entries = [];
    const add = (type, w) => {
      if (w > 0) entries.push([type, type === this.lastGoalType ? w * 0.4 : w]);
    };

    let freshest = null;
    for (const m of this.memory.values()) if (!freshest || m.seenAt > freshest.seenAt) freshest = m;
    if (freshest) add('hunt', g.hunt * (1 + prof.aggression) * 1.5);
    const heard = this.heard.filter((h) => !h.friendly);
    if (heard.length) add('investigate', 1.6 * (0.4 + prof.aggression));
    add('advance', g.advance * (0.6 + prof.aggression));
    add('flank', g.flank);
    add('hold', g.hold * (0.5 + prof.caution));
    add('patrol', g.patrol);
    const crate = this.bestCrate(now);
    if (crate) add('loot', g.loot * 2.2);
    const allies = this.allies();
    if (allies.length) {
      const fighting = allies.some((a) => now - a.lastDamagedAt < 5000);
      add('support', g.support * (fighting ? 2.5 : 0.5));
    }
    const type = dice.weighted(entries);
    let spot = null;
    switch (type) {
      case 'hunt': spot = { x: freshest.x + dice.gauss() * 3, z: freshest.z + dice.gauss() * 3 }; break;
      case 'investigate': { const h = dice.pick(heard); spot = { x: h.x, z: h.z }; break; }
      case 'loot': spot = { x: crate.x, z: crate.z, crateId: crate.id }; break;
      case 'support': spot = this.allySpot(allies, now); break;
      default: spot = this.destination(type);
    }
    if (!spot) spot = this.destination('patrol') ?? { x: p.x, z: p.z };
    this.beginGoal(type, spot, now);
    void room;
  }

  bestCrate(now) {
    const { p, mgr, profile: prof } = this;
    let best = null;
    let bestD = Infinity;
    const reach = 75 + prof.aggression * 40;
    for (const c of this.room.airdrops.crates) {
      if (!c.landed) continue;
      const by = mgr.claims.get(c.id);
      if (by && by !== p.id) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < reach && d < bestD) { bestD = d; best = c; }
    }
    void now;
    return best;
  }

  allySpot(allies, now) {
    const { dice, p } = this;
    const fighting = allies.filter((a) => now - a.lastDamagedAt < 5000);
    const a = dice.pick(fighting.length ? fighting : allies);
    const r = this.nav.randomPoint(dice, a.x, a.z, 5, 11);
    return r ?? { x: a.x, z: a.z + dice.sign() * 6 + (p.z - a.z) * 0.0 };
  }

  /** A random place to head for, for each kind of goal. */
  destination(type) {
    const { p, dice, nav } = this;
    const dirZ = this.enemyDirZ;
    const open = (x, z, fall = 10) => {
      x = clamp(x, -LIMIT, LIMIT);
      z = clamp(z, -LIMIT, LIMIT);
      return nav.isBlocked(x, z) ? nav.randomPoint(dice, x, z, 3, fall) : { x, z };
    };
    switch (type) {
      case 'advance':
        return open(p.x + dice.gauss() * 38 + dice.range(-25, 25), p.z + dirZ * dice.range(28, 75));
      case 'flank': {
        const side = Math.abs(p.x) > 45 ? -Math.sign(p.x) : dice.sign();
        return open(side * dice.range(65, 112), p.z + dirZ * dice.range(15, 60));
      }
      case 'hold': {
        if (this.profile.persona === 'sniper') return this.highGround();
        const poi = this.pickPoi();
        const r = nav.randomPoint(dice, poi.x, poi.z, 2, poi.ring + 2) ?? poi;
        return { x: r.x, z: r.z, facing: yawTo(dice.range(-30, 30) - r.x, dirZ * 80) };
      }
      case 'patrol': {
        const r = nav.randomPoint(dice, p.x * 0.7, p.z * 0.7, 15, 50);
        return r ?? open(p.x + dice.range(-30, 30), p.z + dice.range(-30, 30));
      }
      default:
        return open(p.x + dice.range(-40, 40), p.z + dice.range(-40, 40));
    }
  }

  pickPoi() {
    const { p, dice } = this;
    // closer places are more likely, but nothing is off the table
    const entries = POINTS_OF_INTEREST.map((poi) => {
      const d = Math.hypot(poi.x - p.x, poi.z - p.z);
      return [poi, 1 / (1 + d / 60) + 0.08];
    });
    return dice.weighted(entries);
  }

  /** For snipers: a high spot with a long view. */
  highGround() {
    const { p, dice, nav } = this;
    const dirZ = this.enemyDirZ;
    const eyeH = 1.4;
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 10; i++) {
      const x = dice.range(-100, 100);
      const z = clamp(p.z + dice.range(-45, 45) + dirZ * 10, -LIMIT, LIMIT);
      if (nav.isBlocked(x, z)) continue;
      const y = getTerrainHeight(x, z);
      let view = 0;
      for (let k = -1; k <= 1; k++) {
        const tx = x + k * 35;
        const tz = z + dirZ * 100;
        if (lineOfSight(x, y + eyeH, z, tx, getTerrainHeight(tx, tz) + 1.2, tz)) view += 1;
      }
      const score = y * 0.6 + view * 4 + dice.range(0, 3);
      if (score > bestScore) { bestScore = score; best = { x, z }; }
    }
    return best ? { ...best, facing: yawTo(0 - best.x, dirZ * 100) } : null;
  }

  beginGoal(type, spot, now) {
    const { p, dice } = this;
    if (!spot) return;
    const x = clamp(spot.x, -LIMIT, LIMIT);
    const z = clamp(spot.z, -LIMIT, LIMIT);
    const dist = Math.hypot(x - p.x, z - p.z);
    let until = now + dist / 4 + dice.range(8000, 14000);
    if (type === 'hold') until = now + dist / 4 + dice.range(6000, 16000);
    this.goal = {
      type, x, z, until, arrived: false, crateId: spot.crateId ?? null, facing: spot.facing ?? null,
      startedAt: now
    };
    if (type === 'loot') this.mgr.claims.set(spot.crateId, p.id);
    if (type === 'hold' && spot.facing !== undefined && spot.facing !== null) this.facing = spot.facing;
    this.sprintPref = dice.chance(this.profile.sprint) && type !== 'hold';
    this.stats.goals++;
    this.planPath(now);
  }

  planPath(now) {
    const { p, goal } = this;
    if (!goal) return;
    this.path = this.nav.findPath(p.x, p.z, goal.x, goal.z);
    this.pathIdx = 0;
    this.repathAt = now + this.dice.range(2200, 3600);
    if (!this.path) this.path = [{ x: goal.x, z: goal.z }];
  }

  /** Somewhere out of the enemy's sight, a few seconds away. */
  findCover(tx, tz, now) {
    const { p, dice, nav } = this;
    const ty = getTerrainHeight(tx, tz) + 1.6;
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < 8; i++) {
      const c = nav.randomPoint(dice, p.x, p.z, 7, 24);
      if (!c) continue;
      const cy = getTerrainHeight(c.x, c.z) + 1.0;
      if (lineOfSight(tx, ty, tz, c.x, cy, c.z, this.mgr.smokes)) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z) - 0.2 * Math.hypot(c.x - tx, c.z - tz);
      if (d < bestD) { bestD = d; best = c; }
    }
    void now;
    return best;
  }

  // --------------------------------------------------------------- upkeep
  upkeep(now) {
    const { p, room, dice } = this;
    const safe = now - this.lastSeenEnemyAt > 1500 && now - this.lastDamagedAt > 1500;
    const w = weaponOf(p);
    const ammo = p.ammo[p.activeSlot];

    // back to the main weapon once the fight is over
    if (p.activeSlot !== 'primary' && safe) room.handleSwitch(p, 'primary', now);

    if (!p.reload && ammo && ammo.reserve > 0 && (
      (safe && ammo.mag < w.magSize * 0.45) ||
      (this.target && !this.target.visible && now - this.target.lastSeenAt > 400 && ammo.mag < Math.max(3, w.magSize * 0.2))
    )) {
      room.handleReload(p, now);
    }

    if (safe && !p.heal) {
      const inv = p.inventory;
      let item = null;
      if (p.hp < 45 && inv.medkit > 0) item = 'medkit';
      else if (p.hp < 65 && inv.firstAid > 0) item = 'firstAid';
      else if (p.hp < 74 && inv.bandage > 0) item = 'bandage';
      else if (p.boost < 5 && inv.energyDrink > 0 && this.goal && this.goal.type !== 'hold'
        && (this.goal.type === 'advance' || this.goal.type === 'flank' || this.goal.type === 'hunt')
        && dice.chance(0.006)) item = 'energyDrink';
      if (item) room.handleHeal(p, { item }, now);
    }
  }

  checkStuck(now) {
    const { p } = this;
    if (now - this.stuckAt < 1500) return;
    const moved = Math.hypot(p.x - this.stuckX, p.z - this.stuckZ);
    const wantsToMove = this.goal && !this.goal.arrived && this.path && !p.heal && !this.holdingStill(now)
      && !(this.target && this.target.visible) && now >= this.startAt;
    if (wantsToMove && moved < 0.8) {
      this.stats.stuck++;
      this.stuckCount++;
      if (this.stuckCount >= 3) {
        this.endGoal(now); // give up on this one
        this.stuckCount = 0;
      } else {
        // nudge: walk to a random nearby free spot first
        const side = this.nav.randomPoint(this.dice, p.x, p.z, 4, 9);
        if (side) this.path = [side, ...(this.path ?? [])];
        this.pathIdx = 0;
      }
    } else if (moved >= 0.8) {
      this.stuckCount = 0;
    }
    this.stuckAt = now;
    this.stuckX = p.x;
    this.stuckZ = p.z;
  }

  // -------------------------------------------------------------------- act
  act(now, dt) {
    const { p } = this;
    const w = weaponOf(p);
    this.updateAim(now, dt, w);
    const want = this.steer(now, w);
    this.applyMove(now, want, w);
    this.fireControl(now, w);
    this.lastActAt = now;
  }

  // ---- aiming
  aimPoint(o) {
    const t = this.target;
    const sc = STANCE_SCALE[o.stance] ?? 1;
    return { x: t.px, y: t.py + (t.head ? 1.6 : 1.1) * sc, z: t.pz };
  }

  updateAim(now, dt, w) {
    const { p, profile: prof, dice } = this;
    let wantYaw = this.yaw;
    let wantPitch = 0;
    let tight = false;
    const tgt = this.target ? this.room.players.get(this.target.id) : null;

    if (tgt && tgt.alive && now >= this.target.aimStartAt) {
      const t = this.target;
      if (t.visible) {
        const k = 1 - Math.exp(-dt / Math.max(0.03, prof.trackTau));
        t.px += (tgt.x - t.px) * k;
        t.py += (tgt.y - t.py) * k;
        t.pz += (tgt.z - t.pz) * k;
      }
      const eye = getEyePosition(p);
      const a = this.aimPoint(tgt);
      const dx = a.x - eye.x;
      const dz = a.z - eye.z;
      wantYaw = yawTo(dx, dz) + this.offYaw;
      wantPitch = Math.atan2(a.y - eye.y, Math.hypot(dx, dz)) + this.offPitch;
      tight = true;
    } else if (this.lookAt && now >= this.lookAt.from && now < this.lookAt.until) {
      const dx = this.lookAt.x - p.x;
      const dz = this.lookAt.z - p.z;
      wantYaw = yawTo(dx, dz);
      wantPitch = 0;
    } else {
      // look where I am going, and glance around
      const moving = Math.hypot(this.vx, this.vz) > 0.8;
      if (moving) this.facing = yawTo(this.vx, this.vz);
      const amp = moving ? 0.35 : 0.9;
      const sweep = Math.sin(this.scanPhase + now * 0.001 * this.scanSpeed * TAU * 0.35) * amp;
      wantYaw = this.facing + sweep;
      wantPitch = clamp(Math.sin(this.scanPhase * 2 + now * 0.0007) * 0.06, -0.12, 0.12);
    }

    // the crosshair drifts: a little more when I move, am under fire, or cannot see the target
    if (now >= this.nextWobbleAt) {
      const moving = Math.hypot(this.vx, this.vz) > 1.5 ? 0.7 : 0;
      const hurt = now - this.lastDamagedAt < 1200 ? 0.6 : 0;
      const blind = this.target && !this.target.visible ? 0.4 : 0;
      const sigma = prof.wobble * (1 + moving + hurt + blind + (this.sprint ? 0.8 : 0));
      this.offYaw = this.offYaw * 0.45 + dice.gauss() * sigma;
      this.offPitch = this.offPitch * 0.45 + dice.gauss() * sigma * 0.7;
      this.nextWobbleAt = now + dice.range(160, 360);
    }

    const dyaw = wrap(wantYaw - this.yaw);
    const dpit = wantPitch - this.pitch;
    const base = prof.turnRate * (tight ? 1 : 0.55);
    const maxStep = base * (0.55 + 0.7 * Math.min(1, Math.abs(dyaw) / 0.9)) * dt;
    const k = Math.min(1, 14 * dt);
    this.yaw = wrap(this.yaw + clamp(dyaw * k, -maxStep, maxStep));
    this.pitch = clamp(this.pitch + clamp(dpit * k, -maxStep * 0.8, maxStep * 0.8), -1.4, 1.4);
    void w;
  }

  // ---- steering: where do I want to go?
  steer(now, w) {
    const { p } = this;
    const out = { vx: 0, vz: 0, speed: 1, sprint: false, stance: 'stand', ads: false };
    const target = this.target ? this.room.players.get(this.target.id) : null;
    const seen = target && this.target.visible;

    if (this.flee && now >= this.flee.reactAt) {
      const dx = p.x - this.flee.x;
      const dz = p.z - this.flee.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < this.flee.radius + 8) {
        out.vx = dx / d;
        out.vz = dz / d;
        out.sprint = true;
      }
      return out; // clear of it: stay put (and keep aiming) until the danger has passed
    }

    if (now < this.startAt) return this.idle(out, now);

    if (p.heal) {
      out.stance = p.hp < 60 ? 'crouch' : 'stand';
      return out;
    }

    // running for cover beats everything except an enemy right on top of me
    if (this.goal && this.goal.type === 'retreat' && !this.goal.arrived && this.path
      && !(target && Math.hypot(target.x - p.x, target.z - p.z) < 9)) {
      return this.followPath(out, now);
    }

    if (target && (seen || now - this.target.lastSeenAt < 900)) return this.combatSteer(out, target, now, w);

    // travelling
    if (this.goal && this.path) return this.followPath(out, now);
    return this.idle(out, now);
  }

  idle(out, now) {
    const g = this.goal;
    if (g && g.type === 'hold' && g.arrived) {
      if (g.facing !== null && g.facing !== undefined) this.facing = g.facing;
      // peek: every few seconds shuffle a step to one side
      if (now >= this.peekAt) {
        this.peekAt = now + this.dice.range(2500, 6000);
        const side = this.nav.randomPoint(this.dice, this.p.x, this.p.z, 1.5, 3.5);
        if (side) { this.path = [side]; this.pathIdx = 0; g.arrived = false; g.peeking = true; }
      }
      out.stance = this.stance === 'crouch' ? 'crouch' : 'stand';
      if (now >= this.stanceUntil) {
        this.stance = this.dice.chance(this.profile.crouch + 0.15) ? 'crouch' : 'stand';
        this.stanceUntil = now + this.dice.range(2000, 5000);
      }
      out.stance = this.stance;
    }
    return out;
  }

  followPath(out, now) {
    const { p, goal } = this;
    const path = this.path;
    while (this.pathIdx < path.length && Math.hypot(path[this.pathIdx].x - p.x, path[this.pathIdx].z - p.z) < 1.3) {
      this.pathIdx++;
    }
    if (this.pathIdx >= path.length) {
      if (goal.peeking) { goal.peeking = false; goal.arrived = true; this.path = null; return this.idle(out, now); }
      goal.arrived = true;
      return this.idle(out, now);
    }
    const wp = path[this.pathIdx];
    const dx = wp.x - p.x;
    const dz = wp.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    out.vx = dx / d;
    out.vz = dz / d;

    const remaining = Math.hypot(goal.x - p.x, goal.z - p.z);
    const careful = goal.type === 'hunt' || goal.type === 'investigate';
    out.sprint = this.sprintPref && remaining > 14 && !(careful && remaining < 35) && now >= this.alertUntil - 4000 + 2000;
    if (this.mode === 'roam' && careful && remaining < 40 && this.dice.chance(0.0)) out.stance = 'crouch';
    if (goal.type === 'hunt' && remaining < 30 && this.stance === 'crouch') out.stance = 'crouch';
    out.speed = goal.type === 'patrol' ? 0.8 : 1;
    // after a while on the move, change pace
    if (now >= this.stanceUntil) {
      this.stance = careful && remaining < 40 && this.dice.chance(this.profile.crouch + 0.2) ? 'crouch' : 'stand';
      this.stanceUntil = now + this.dice.range(2500, 6000);
    }
    out.stance = this.stance;
    if (goal.type === 'retreat') { out.stance = 'stand'; out.sprint = remaining > 3; }
    if (out.stance !== 'stand') out.sprint = false;
    return out;
  }

  combatSteer(out, target, now, w) {
    const { p, profile: prof } = this;
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d;
    const uz = dz / d;
    const [rmin, rmax] = this.fightRange(w);
    const seen = this.target.visible;

    let radial = 0;
    if (seen) {
      if (d > rmax) radial = 1;
      else if (d < rmin * 0.8) radial = -0.7;
      else if (prof.aggression > 0.7 && d > rmin * 1.6) radial = 0.35;
    } else {
      radial = 0.9; // lost him: go back to where he was
    }
    // when he is not in plain view, take the long way round the walls
    if (!seen && this.path && this.goal) return this.followPath(out, now);

    const s = seen ? this.strafeDir : 0;
    let vx = ux * radial + -uz * s * 0.85;
    let vz = uz * radial + ux * s * 0.85;
    const len = Math.hypot(vx, vz);
    if (len > 1) { vx /= len; vz /= len; }
    out.vx = vx;
    out.vz = vz;
    out.speed = 0.9;
    out.stance = this.stance === 'standing' ? 'stand' : this.stance;
    if (out.stance === 'prone') { out.vx = 0; out.vz = 0; }
    if (out.stance === 'crouch') out.speed = 0.7;
    // far from anybody and not yet in the fight: hurry
    out.sprint = !seen && radial > 0.5 && d > 25;
    // ADS when the target is far and I am (almost) still
    out.ads = seen && now >= this.target.reactReadyAt - 150 && d > 22 && (s === 0 || out.stance !== 'stand');
    if (w.category === 'sniper' && seen && d > 35 && s === 0) out.ads = true;
    return out;
  }

  // ---- moving: the same rules as a human's client
  applyMove(now, want, w) {
    const { p, room } = this;
    let stance = want.stance;
    let sprint = want.sprint && stance === 'stand';
    if (stance !== this.curStance) this.curStance = stance;
    const maxSpeed = moveSpeed({ stance, sprinting: sprint, boost: p.boost, weaponMult: w.moveSpeedMult });
    const cap = maxSpeed * 0.95;
    const elapsed = clamp((now - p.lastMoveAt) / 1000, 0, 0.1);

    const tvx = want.vx * cap * want.speed;
    const tvz = want.vz * cap * want.speed;
    const blend = Math.min(1, 12 * Math.max(elapsed, 1 / 60));
    this.vx += (tvx - this.vx) * blend;
    this.vz += (tvz - this.vz) * blend;
    const sp = Math.hypot(this.vx, this.vz);
    if (sp > cap) { this.vx *= cap / sp; this.vz *= cap / sp; }

    let nx = p.x + this.vx * elapsed;
    let nz = p.z + this.vz * elapsed;
    const fixed = resolveObstacles(nx, nz, PLAYER_RADIUS);
    nx = clampToMap(fixed.x);
    nz = clampToMap(fixed.z);
    if (elapsed > 1e-4) {
      // what really happened (walls take speed away)
      this.vx = (nx - p.x) / elapsed;
      this.vz = (nz - p.z) / elapsed;
    }

    this.sprint = sprint;
    this.ads = want.ads && !sprint;
    room.handleMove(p, {
      x: nx, y: getTerrainHeight(nx, nz), z: nz,
      yaw: this.yaw, pitch: this.pitch,
      stance, lean: 0, sprinting: sprint, ads: this.ads,
      epoch: p.epoch
    }, now);
  }

  // ---- shooting
  fireControl(now, w) {
    const { p, room, profile: prof, dice } = this;
    const t = this.target;
    if (!t) return;
    const tgt = room.players.get(t.id);
    if (!tgt || !tgt.alive) return;
    // a human keeps firing at the corner for a moment after the enemy slips out of view
    if (!t.visible && now - t.lastSeenAt > 350) return;
    if (now < t.reactReadyAt) return;
    if (p.reload || p.heal || p.droneId || now < p.equipUntil || now < p.nextFireAt || this.sprint) return;
    if (now < this.burstPauseUntil || now < this.clickAt) return;
    if (w.category === 'launcher') return;

    const eye = getEyePosition(p);
    const a = this.aimPoint(tgt);
    const dx = a.x - eye.x;
    const dy = a.y - eye.y;
    const dz = a.z - eye.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.5) return;
    const fwd = forwardFromAngles(this.yaw, this.pitch);
    const cos = (fwd.x * dx + fwd.y * dy + fwd.z * dz) / len;
    const angle = Math.acos(clamp(cos, -1, 1));
    const cone = Math.atan2(0.5, Math.max(4, len)) + 0.012;
    if (angle > cone) return;

    if (w.auto) {
      if (this.burstLeft <= 0) {
        const [lo, hi] = len < 15 ? [7, 16] : len < 35 ? [4, 9] : len < 70 ? [3, 6] : [2, 4];
        this.burstLeft = Math.max(1, Math.round(dice.range(lo, hi) * prof.burstScale));
      }
    }

    const before = p.ammo[p.activeSlot].mag;
    room.handleShoot(p, { dir: fwd }, now);
    if (p.ammo[p.activeSlot].mag < before) {
      this.stats.shots++;
      if (w.auto) {
        this.burstLeft--;
        if (this.burstLeft <= 0) this.burstPauseUntil = now + dice.range(120, 420) / prof.burstScale;
      } else {
        this.clickAt = now + w.fireRateMs + dice.range(0, 160 + len * 2.2);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** First wall or hill within `reach` metres along the ray? (not a bullet: a cheap probe) */
function rayBlockedWithin(eye, dir, reach) {
  const x = eye.x + dir.x * reach;
  const y = eye.y + dir.y * reach;
  const z = eye.z + dir.z * reach;
  return !lineOfSight(eye.x, eye.y, eye.z, x, y, z);
}

/**
 * The launch angle that lands a grenade about `distance` metres away along (ux, uz). Uses the same
 * numbers as the server's grenade physics. Returns null when nothing works.
 */
export function solveThrowPitch(eye, ux, uz, distance, cfg) {
  let best = null;
  let bestErr = Infinity;
  for (let a = -0.2; a <= 0.95; a += 0.04) {
    const vh = cfg.speed * Math.cos(a);
    const vy = cfg.speed * Math.sin(a) + cfg.lift;
    let t = 0;
    let travelled = 0;
    while (t < cfg.fuseMs / 1000) {
      t += 0.05;
      travelled = vh * t;
      const y = eye.y + vy * t - 0.5 * cfg.gravity * t * t;
      if (y <= getTerrainHeight(eye.x + ux * travelled, eye.z + uz * travelled) + 0.1) break;
    }
    const err = Math.abs(travelled * 1.06 - distance); // a little extra for the roll
    if (err < bestErr) { bestErr = err; best = a; }
  }
  return bestErr < Math.max(3, distance * 0.2) ? best : null;
}
