// Looks after every bot in one room: adds them, takes them away again, runs their brains and
// passes on what happens in the match (shots, hits, deaths, smoke, missile strikes).
//
// Bots are ordinary players in room.players (with `bot: true`), so the rules, the anti-cheat and
// the scoreboard treat them like everybody else. Nothing here gives them information a person
// would not have: they see, hear and get radio calls, and that is all.
import { Dice, botCallsign, makeProfile, pickLoadout } from './profiles.js';
import { BotBrain } from './brain.js';

const FILL_GAP_MS = [1500, 4500];
const CALLOUT_DELAY_MS = [700, 1800];

export class BotManager {
  constructor(room, { difficulty = 'normal' } = {}) {
    this.room = room;
    this.difficulty = difficulty;
    this.dice = new Dice(Math.floor(room.rng() * 4294967296) ^ 0x9e3779b9);
    this.nextFillAt = 0;
    this.smokes = [];          // clouds that are up right now: { x, y, z, until }
    this.claims = new Map();   // crate id -> bot that is on its way to it
    this.callouts = [];        // radio messages that have not arrived yet
    this.lastCallout = new Map();
    this.errorCount = 0;
    this.lastError = null;
    this.seq = 0;
  }

  // ------------------------------------------------------------------ roster
  list() {
    const out = [];
    for (const p of this.room.players.values()) if (p.bot) out.push(p);
    return out;
  }

  /** [{ team, missing }] for every side that has empty places, the emptiest first. */
  missing() {
    const room = this.room;
    const c = room.teamCounts();
    if (!room.teamMode) {
      const total = c.ffa.humans + c.ffa.bots;
      const missing = Math.max(0, room.capacity - total);
      return missing > 0 ? [{ team: 'ffa', missing }] : [];
    }
    const size = room.teamSize;
    return ['bharat', 'opfor']
      .map((team) => ({ team, missing: Math.max(0, size - c[team].humans - c[team].bots) }))
      .filter((m) => m.missing > 0)
      .sort((a, b) => b.missing - a.missing);
  }

  canAdd() {
    const budget = this.room.botBudget;
    return !budget || budget() > 0;
  }

  /** Fill every empty place at once (a new room starts with full teams). */
  fillNow(now) {
    for (let guard = 0; guard < 40; guard++) {
      const gaps = this.missing();
      if (!gaps.length || !this.canAdd()) return;
      this.addBot(gaps[0].team, now, false);
    }
  }

  /** Later gaps (a player left) are filled one bot at a time, like people drifting in. */
  maintain(now) {
    if (now < this.nextFillAt) return;
    const gaps = this.missing();
    if (!gaps.length || !this.canAdd()) return;
    const top = gaps.filter((g) => g.missing === gaps[0].missing);
    this.addBot(this.dice.pick(top).team, now, true);
    this.nextFillAt = now + this.dice.range(FILL_GAP_MS[0], FILL_GAP_MS[1]);
  }

  noteHumanLeft(now) {
    this.nextFillAt = Math.max(this.nextFillAt, now + this.dice.range(2500, 6000));
  }

  addBot(team, now, late) {
    const { room, dice } = this;
    const profile = makeProfile(this.difficulty, dice);
    const loadout = pickLoadout(profile.persona, dice);
    const taken = Array.from(room.players.values()).map((q) => q.callsign.toLowerCase());
    const p = room.addBotPlayer({ team, callsign: botCallsign(dice, taken), loadout }, now);
    if (!p) return null;
    this.seq += 1;
    const own = new Dice(Math.floor(dice.next() * 4294967296));
    const delay = late ? dice.range(800, 2500) : dice.range(2500, 7000);
    p.brain = new BotBrain(this, p, profile, own, now, delay);
    return p;
  }

  removeBot(p) {
    this.releaseClaims(p.id);
    this.room.players.delete(p.id);
  }

  /**
   * A real player wants a place in a group that is full of bots: one bot steps aside.
   * Prefers one that is dead or doing the least. Returns true when a bot was removed.
   */
  makeRoom(team) {
    let pick = null;
    let best = Infinity;
    for (const b of this.list()) {
      if (team !== 'ffa' && b.team !== team) continue;
      const score = (b.alive ? 100 : 0) + b.kills * 3 + (b.brain?.target ? 40 : 0);
      if (score < best) { best = score; pick = b; }
    }
    if (!pick) return false;
    this.removeBot(pick);
    return true;
  }

  // ------------------------------------------------------------------ claims
  releaseClaims(botId) {
    for (const [crateId, by] of this.claims) if (by === botId) this.claims.delete(crateId);
  }

  // ------------------------------------------------------------------ update
  update(dt, now) {
    this.maintain(now);
    this.flushCallouts(now);
    if (this.smokes.length) this.smokes = this.smokes.filter((s) => s.until > now);
    for (const p of this.list()) {
      const brain = p.brain;
      if (!brain || brain.disabled || !p.alive || p.status === 'left') continue;
      try {
        brain.tick(now, dt);
      } catch (err) {
        this.errorCount++;
        this.lastError = err;
        brain.errors++;
        if (brain.errors >= 3) brain.disabled = true; // a broken bot stands still rather than hurting the match
      }
    }
  }

  // ------------------------------------------------------------ news from the room
  /** Somebody fired. Bots within earshot hear roughly where from. */
  noteShot(shooter, weapon, now) {
    const cat = weapon.category;
    const reach = cat === 'sniper' ? 230 : cat === 'launcher' ? 220 : cat === 'smg' ? 100 : cat === 'sidearm' ? 90 : 150;
    const loud = cat === 'sniper' || cat === 'launcher' ? 1.4 : 1;
    const { room, dice } = this;
    for (const b of this.list()) {
      if (b === shooter || !b.alive || !b.brain) continue;
      const d = Math.hypot(b.x - shooter.x, b.z - shooter.z);
      if (d > reach) continue;
      const enemy = !room.teamMode || b.team !== shooter.team;
      const noise = 3 + d * 0.1;
      b.brain.hear(shooter.x + dice.gauss() * noise, shooter.z + dice.gauss() * noise, loud, enemy, now);
    }
  }

  noteExplosion(x, z, owner, now) {
    const { room, dice } = this;
    for (const b of this.list()) {
      if (!b.alive || !b.brain || b === owner) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if (d > 150) continue;
      const enemy = !room.teamMode || !owner || b.team !== owner.team;
      const noise = 4 + d * 0.1;
      b.brain.hear(x + dice.gauss() * noise, z + dice.gauss() * noise, 1.6, enemy, now);
    }
  }

  noteDamage(attacker, target, src, explosive, now) {
    if (target.bot && target.brain) target.brain.onDamaged(attacker, src, explosive, now);
  }

  noteKill(killer, victim, now) {
    const { room, dice } = this;
    if (killer && killer.bot && killer !== victim && killer.brain) killer.brain.stats.kills++;
    if (!killer || killer === victim) return;
    // the victim's friends nearby know roughly where the shot came from
    for (const b of this.list()) {
      if (b === victim || !b.alive || !b.brain) continue;
      if (room.teamMode ? b.team !== victim.team : true) continue;
      if (Math.hypot(b.x - victim.x, b.z - victim.z) > 60) continue;
      b.brain.hearCallout(killer.id, killer.x + dice.gauss() * 8, killer.z + dice.gauss() * 8, now);
    }
  }

  noteRespawn(p, now) {
    if (p.brain) p.brain.reset(now);
  }

  noteSmoke(x, y, z, ms, now) {
    this.smokes.push({ x, y, z, until: now + ms });
    if (this.smokes.length > 12) this.smokes.shift();
  }

  /** A missile strike was called: bots in the circle run. */
  noteMissile(missile, caller, now) {
    const { room } = this;
    const radius = room.rules.missile.radius;
    for (const b of this.list()) {
      if (!b.alive || !b.brain || b === caller) continue;
      if (room.teamMode && caller && b.team === caller.team) continue; // it cannot hurt its own side
      b.brain.warnMissile(missile.x, missile.z, radius, missile.etaMs, now);
    }
  }

  // ------------------------------------------------------------------- radio
  /** A bot has spotted somebody new: its teammates hear about it a moment later, position approximate. */
  callout(brain, enemy, now) {
    const room = this.room;
    if (!room.teamMode) return;
    const last = this.lastCallout.get(enemy.id) ?? -1e9;
    if (now - last < 2000) return;
    this.lastCallout.set(enemy.id, now);
    if (this.callouts.length > 40) return;
    this.callouts.push({
      at: now + this.dice.range(CALLOUT_DELAY_MS[0], CALLOUT_DELAY_MS[1]),
      team: brain.p.team, from: brain.p.id, enemyId: enemy.id, x: enemy.x, z: enemy.z
    });
  }

  flushCallouts(now) {
    if (!this.callouts.length) return;
    const due = [];
    this.callouts = this.callouts.filter((c) => (c.at <= now ? (due.push(c), false) : true));
    for (const c of due) {
      for (const b of this.list()) {
        if (!b.alive || !b.brain || b.id === c.from || b.team !== c.team) continue;
        b.brain.hearCallout(c.enemyId, c.x + this.dice.gauss() * 5, c.z + this.dice.gauss() * 5, now);
      }
    }
  }
}
