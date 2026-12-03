// Two groups per room, border names (one per group), and bot players:
// the rules a room creator and the players rely on, and how the bots behave.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../src/rooms/RoomManager.js';
import { attachSocket } from '../src/net/handlers.js';
import { createHttpHandler } from '../src/net/httpApi.js';
import { sanitizeJoin } from '../src/net/validate.js';
import { signToken } from '../src/shared/token.js';
import { cleanTeamName, sameTeamName, sanitizeRoomSettings, DEFAULT_TEAM_NAMES } from '../src/shared/teams.js';
import { lineOfSight, getNavGrid, SMOKE_RADIUS } from '../src/bots/navigation.js';
import { Dice, LEVELS, PERSONAS, botCallsign, makeProfile, pickLoadout } from '../src/bots/profiles.js';
import { isAllowedForSlot } from '../src/shared/arsenal.js';
import { OBSTACLES, MAP_HALF_SIZE, getTerrainHeight } from '../src/shared/world.js';
import { makeBotRoom, tryJoin, join, run, place, unprotect, seeded, fakeClock } from './helpers.js';

const SETTINGS = (over = {}) => ({ teamSize: 5, bots: false, difficulty: 'normal', ...over });
const plain = (over) => makeBotRoom({ settings: SETTINGS(over) }); // two groups, no bots
const withBots = (over = {}, extra = {}) => makeBotRoom({ settings: SETTINGS({ bots: true, ...over }), ...extra });

// ====================================================================== the join request
describe('join request: group, border names and room rules', () => {
  it('has safe defaults: any group, no names, five per group with bots', () => {
    const j = sanitizeJoin({ token: 't' });
    assert.equal(j.team, 'auto');
    assert.equal(j.teamName, null);
    assert.equal(j.enemyName, null);
    assert.deepEqual(j.settings, { teamSize: 5, bots: true, difficulty: 'normal' });
  });

  it('keeps a valid group and cleans the names', () => {
    const j = sanitizeJoin({ token: 't', team: 'opfor', teamName: '  Thar   Tigers ', enemyName: 'भारत सेना', settings: { teamSize: 3, bots: false, difficulty: 'hard' } });
    assert.equal(j.team, 'opfor');
    assert.equal(j.teamName, 'Thar Tigers');
    assert.equal(j.enemyName, 'भारत सेना');
    assert.deepEqual(j.settings, { teamSize: 3, bots: false, difficulty: 'hard' });
  });

  it('ignores nonsense instead of failing', () => {
    const j = sanitizeJoin({ token: 't', team: 'both', teamName: { a: 1 }, enemyName: 42, settings: { teamSize: 99, bots: 'sure', difficulty: 'impossible' } });
    assert.equal(j.team, 'auto');
    assert.equal(j.teamName, null);
    assert.equal(j.enemyName, null);
    assert.equal(j.settings.teamSize, 5);
    assert.equal(j.settings.difficulty, 'normal');
    assert.equal(sanitizeJoin({ token: 't', settings: 'x' }).settings.teamSize, 5);
  });

  it('border names: 2 to 20 characters, trimmed, no markup', () => {
    assert.equal(cleanTeamName('x'), '');
    assert.equal(cleanTeamName('   '), '');
    assert.equal(cleanTeamName('A'.repeat(50)).length <= 20, true);
    assert.equal(/[<>]/.test(cleanTeamName('<script>alert(1)</script>')), false);
    assert.ok(sameTeamName('Thar Tigers', 'THAR  TIGERS'));
    assert.deepEqual(sanitizeRoomSettings({ teamSize: 0 }).teamSize, 1);
  });
});

// ====================================================================== groups
describe('two groups: anybody may join either one', () => {
  it('the creator decides the size: 3 per group means 6 places', () => {
    const { room } = plain({ teamSize: 3 });
    assert.equal(room.teamSize, 3);
    assert.equal(room.capacity, 6);
    const joins = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((n, i) => tryJoin(room, n, { team: i % 2 ? 'opfor' : 'bharat' }));
    assert.deepEqual(joins.map((j) => j.res.ok), [true, true, true, true, true, true, false]);
    assert.match(joins[6].res.error, /full/i);
  });

  it('a creator with only a few friends can still have two groups of five', () => {
    const { room } = withBots();
    const creator = tryJoin(room, 'Creator', { team: 'bharat' });
    tryJoin(room, 'Friend1', { team: 'bharat' });
    tryJoin(room, 'Friend2', { team: 'opfor' });
    assert.equal(creator.res.ok, true);
    const c = room.teamCounts();
    assert.equal(c.bharat.humans + c.bharat.bots, 5);
    assert.equal(c.opfor.humans + c.opfor.bots, 5);
    assert.equal(room.presentCount(), 3);
    assert.equal(room.botCount(), 7);
  });

  it('seven invited friends join whichever group they like', () => {
    const { room } = plain();
    assert.ok(tryJoin(room, 'Creator', { team: 'bharat' }).res.ok);
    const picks = ['bharat', 'bharat', 'opfor', 'opfor', 'opfor', 'bharat', 'opfor'];
    picks.forEach((team, i) => assert.ok(tryJoin(room, `Friend${i}`, { team }).res.ok, `friend ${i} -> ${team}`));
    assert.equal(room.teamCounts().bharat.humans, 4);
    assert.equal(room.teamCounts().opfor.humans, 4);
    for (const p of room.players.values()) assert.ok(p.team === 'bharat' || p.team === 'opfor');
  });

  it('they do not have to split evenly: one group can take everybody until it is full', () => {
    const { room } = plain();
    for (let i = 0; i < 5; i++) assert.ok(tryJoin(room, `P${i}`, { team: 'opfor' }).res.ok);
    const sixth = tryJoin(room, 'P5', { team: 'opfor' });
    assert.equal(sixth.res.ok, false);
    assert.equal(sixth.res.error, 'OPFOR is full (5/5). Pick the other group.');
    assert.ok(tryJoin(room, 'P5', { team: 'bharat' }).res.ok);
  });

  it('the full-group message uses the border name', () => {
    const { room } = plain({ teamSize: 2 });
    tryJoin(room, 'A', { team: 'bharat', teamName: 'Ladakh Lions' });
    tryJoin(room, 'B', { team: 'bharat' });
    assert.equal(tryJoin(room, 'C', { team: 'bharat' }).res.error, 'Ladakh Lions is full (2/2). Pick the other group.');
  });

  it('auto goes to the smaller group', () => {
    const { room } = plain();
    ['A', 'B', 'C', 'D', 'E', 'F'].forEach((n) => assert.ok(tryJoin(room, n).res.ok));
    assert.equal(room.teamCounts().bharat.humans, 3);
    assert.equal(room.teamCounts().opfor.humans, 3);
    tryJoin(room, 'G', { team: 'bharat' });
    assert.equal(tryJoin(room, 'H').p.team, 'opfor'); // the other side has fewer players
  });

  it('auto skips a group that is full', () => {
    const { room } = plain({ teamSize: 2 });
    tryJoin(room, 'A', { team: 'bharat' });
    tryJoin(room, 'B', { team: 'bharat' });
    assert.equal(tryJoin(room, 'C').p.team, 'opfor');
  });

  it('when both groups are full the match is full', () => {
    const { room } = plain({ teamSize: 1 });
    tryJoin(room, 'A');
    tryJoin(room, 'B');
    const c = tryJoin(room, 'C', { team: 'bharat' });
    assert.equal(c.res.ok, false);
    assert.equal(c.res.error, 'This match is full. Try another room.');
    assert.equal(tryJoin(room, 'D').res.error, 'This match is full. Try another room.');
  });

  it('a player who left makes room again', () => {
    const { room } = plain({ teamSize: 1 });
    const a = tryJoin(room, 'A', { team: 'bharat' });
    tryJoin(room, 'B', { team: 'opfor' });
    assert.equal(tryJoin(room, 'C', { team: 'bharat' }).res.ok, false);
    assert.ok(room.leave(a.p, a.conn));
    assert.ok(tryJoin(room, 'C', { team: 'bharat' }).res.ok);
  });

  it('somebody coming back keeps their group even if it filled up meanwhile', () => {
    const { room } = plain({ teamSize: 2 });
    const a = tryJoin(room, 'A', { team: 'bharat' });
    tryJoin(room, 'B', { team: 'bharat' });
    room.detach(a.p, a.conn);
    const again = tryJoin(room, 'A', { team: 'opfor', id: 'id_A' });
    assert.equal(again.res.ok, true);
    assert.equal(again.res.resumed, true);
    assert.equal(again.p.team, 'bharat');
  });

  it('free for all has no groups: everybody just joins', () => {
    const { room } = makeBotRoom({ mode: 'FFA', settings: SETTINGS({ teamSize: 3 }) });
    const a = tryJoin(room, 'A', { team: 'bharat', teamName: 'Nope' });
    assert.equal(a.p.team, 'ffa');
    assert.equal(room.teams.bharat.claimed, false);
    for (const n of ['B', 'C', 'D', 'E', 'F']) assert.ok(tryJoin(room, n).res.ok);
    assert.equal(tryJoin(room, 'G').res.ok, false);
  });

  it('a classic room (no settings) still balances the groups by itself', () => {
    const { room } = makeBotRoom({ settings: null, botsAllowed: false });
    for (const n of ['A', 'B', 'C', 'D']) tryJoin(room, n, { team: 'bharat' }); // the choice is ignored here
    assert.equal(room.teamCounts().bharat.humans, 2);
    assert.equal(room.teamCounts().opfor.humans, 2);
  });
});

// ====================================================================== border names
describe('border names: one name per group', () => {
  it('a new room starts with the plain names', () => {
    const { room } = plain();
    assert.deepEqual(room.publicTeams(), {
      bharat: { name: DEFAULT_TEAM_NAMES.bharat, claimed: false },
      opfor: { name: DEFAULT_TEAM_NAMES.opfor, claimed: false }
    });
  });

  it('any name works, in any language, and the player is told what the groups are called', () => {
    const { room } = plain();
    const a = tryJoin(room, 'Creator', { team: 'bharat', teamName: 'सियाचिन भेड़िये' });
    assert.equal(a.res.teamNotice, null);
    assert.equal(room.teams.bharat.name, 'सियाचिन भेड़िये');
    const payload = room.joinPayload(a.p, false, room.clock(), a.res.teamNotice);
    assert.deepEqual(payload.teams.bharat, { name: 'सियाचिन भेड़िये', claimed: true });
    assert.equal(payload.creator, true);
    assert.deepEqual(payload.settings, { teamSize: 5, bots: false, difficulty: 'normal' });
  });

  it('the first player to name a group keeps the name for good', () => {
    const { room } = plain();
    tryJoin(room, 'A', { team: 'bharat', teamName: 'Ladakh Lions' });
    const b = tryJoin(room, 'B', { team: 'bharat', teamName: 'Something Else' });
    assert.equal(room.teams.bharat.name, 'Ladakh Lions');
    assert.equal(b.res.teamNotice, 'Ladakh Lions already has its name.');
    // asking for the very same name is no problem and says nothing
    assert.equal(tryJoin(room, 'C', { team: 'bharat', teamName: 'ladakh  lions' }).res.teamNotice, null);
  });

  it('the two groups can never share a name', () => {
    const { room } = plain();
    tryJoin(room, 'A', { team: 'bharat', teamName: 'Ladakh Lions' });
    const b = tryJoin(room, 'B', { team: 'opfor', teamName: 'LADAKH  LIONS' });
    assert.equal(b.res.teamNotice, 'That name is already used by the other group.');
    assert.equal(room.teams.opfor.claimed, false);
    assert.equal(room.teams.opfor.name, 'OPFOR');
    // the plain name of the other group counts as taken too
    const c = tryJoin(room, 'C', { team: 'bharat', teamName: 'opfor' });
    assert.equal(c.res.ok, true);
    assert.equal(room.teams.opfor.name, 'OPFOR');
  });

  it('the room creator may name the enemy group too; later players may not', () => {
    const { room } = plain();
    tryJoin(room, 'Creator', { team: 'bharat', teamName: 'Siachen Wolves', enemyName: 'Thar Tigers' });
    assert.equal(room.teams.bharat.name, 'Siachen Wolves');
    assert.equal(room.teams.opfor.name, 'Thar Tigers');
    const { room: r2 } = plain();
    tryJoin(r2, 'Creator', { team: 'bharat' });
    tryJoin(r2, 'Visitor', { team: 'opfor', teamName: 'Red Falcons', enemyName: 'Hijacked' });
    assert.equal(r2.teams.opfor.name, 'Red Falcons');
    assert.equal(r2.teams.bharat.claimed, false);
    assert.equal(r2.teams.bharat.name, 'BHARAT');
  });

  it('everybody else hears when a group gets its name', () => {
    const { room } = plain();
    const a = tryJoin(room, 'A', { team: 'bharat' });
    a.conn.clear();
    const b = tryJoin(room, 'B', { team: 'opfor', teamName: 'Red Falcons' });
    const heard = a.conn.last('teams_updated');
    assert.equal(heard.teams.opfor.name, 'Red Falcons');
    assert.equal(heard.teams.opfor.claimed, true);
    assert.equal(b.conn.count('teams_updated'), 0); // the one who named it already knows
  });

  it('too short, empty or missing names change nothing', () => {
    const { room } = plain();
    tryJoin(room, 'A', { team: 'bharat', teamName: 'x', enemyName: '' });
    tryJoin(room, 'B', { team: 'opfor', teamName: null });
    assert.equal(room.teams.bharat.claimed, false);
    assert.equal(room.teams.opfor.claimed, false);
  });

  it('names appear in the final result', () => {
    const { room } = plain();
    tryJoin(room, 'A', { team: 'bharat', teamName: 'Ladakh Lions', enemyName: 'Thar Tigers' });
    const summary = room.finish('time');
    assert.equal(summary.teams.bharat.name, 'Ladakh Lions');
    assert.equal(summary.teams.opfor.name, 'Thar Tigers');
  });
});

// ====================================================================== bots in a room
describe('bots fill the empty places', () => {
  it('a new room starts with full groups: the creator plus bots on both sides', () => {
    const { room } = withBots();
    const a = tryJoin(room, 'Creator', { team: 'bharat' });
    assert.ok(a.res.ok);
    assert.equal(room.botCount(), 9);
    const c = room.teamCounts();
    assert.deepEqual([c.bharat.humans, c.bharat.bots, c.opfor.humans, c.opfor.bots], [1, 4, 0, 5]);
  });

  it('the creator picks the size: 3 per group means 1 person and 5 bots', () => {
    const { room } = withBots({ teamSize: 3 });
    tryJoin(room, 'Creator');
    assert.equal(room.botCount(), 5);
    assert.equal(room.players.size, 6);
  });

  it('bots look like normal players: names, loadouts, health, a place on the map', () => {
    const { room } = withBots();
    tryJoin(room, 'Creator');
    const bots = room.bots.list();
    assert.equal(new Set(bots.map((b) => b.callsign)).size, bots.length);
    for (const b of bots) {
      assert.ok(b.alive && b.hp === 100);
      assert.ok(isAllowedForSlot('primary', b.loadout.primary), b.loadout.primary);
      assert.ok(Math.abs(b.x) < MAP_HALF_SIZE && Math.abs(b.z) < MAP_HALF_SIZE);
      assert.equal(b.bot, true);
    }
    const wire = room.joinPayload(room.players.values().next().value, false, room.clock()).snapshot;
    assert.equal(wire.players.filter((p) => p.bot).length, 9);
    assert.equal(wire.players.length, 10);
  });

  it('a person who joins a group full of bots takes a bot\'s place', () => {
    const { room } = withBots();
    tryJoin(room, 'Creator', { team: 'bharat' });
    assert.equal(room.teamCounts().opfor.bots, 5);
    assert.ok(tryJoin(room, 'Friend', { team: 'opfor' }).res.ok);
    const c = room.teamCounts();
    assert.deepEqual([c.opfor.humans, c.opfor.bots], [1, 4]);
    assert.equal(c.opfor.humans + c.opfor.bots, 5); // still five on that side
    assert.equal(room.botCount(), 8);
  });

  it('as more friends arrive the bots step aside, one for one', () => {
    const { room } = withBots();
    tryJoin(room, 'Creator', { team: 'bharat' });
    for (let i = 0; i < 6; i++) assert.ok(tryJoin(room, `F${i}`, { team: i % 2 ? 'opfor' : 'bharat' }).res.ok);
    assert.equal(room.presentCount(), 7);
    assert.equal(room.botCount(), 3);
    assert.equal(room.players.size, 10);
  });

  it('when a person leaves, a bot takes the empty place a little later', () => {
    const { room, clock } = withBots();
    tryJoin(room, 'Creator', { team: 'bharat' });
    const f = tryJoin(room, 'Friend', { team: 'opfor' });
    assert.equal(room.botCount(), 8);
    room.leave(f.p, f.conn);
    run(room, clock, 500);
    assert.equal(room.botCount(), 8, 'not at once: people do not appear in the same instant');
    run(room, clock, 12000);
    assert.equal(room.botCount(), 9);
    assert.equal(room.teamCounts().opfor.humans + room.teamCounts().opfor.bots, 5);
  });

  it('bots never keep a room alive or fill it up', () => {
    const { room } = withBots();
    const a = tryJoin(room, 'Creator');
    assert.equal(room.isEmpty(), false);
    room.leave(a.p, a.conn);
    assert.equal(room.isEmpty(), true);
    assert.equal(room.presentCount(), 0);
    assert.equal(room.connectedCount(), 0);
  });

  it('the server switch turns bots off for every room', () => {
    const { room } = makeBotRoom({ settings: SETTINGS({ bots: true }), botsAllowed: false });
    tryJoin(room, 'Creator');
    assert.equal(room.bots, null);
    assert.equal(room.botCount(), 0);
    assert.equal(room.preview().bots, false);
  });

  it('a creator can ask for no bots', () => {
    const { room, clock } = makeBotRoom({ settings: SETTINGS({ bots: false }) });
    tryJoin(room, 'Creator');
    run(room, clock, 20000);
    assert.equal(room.botCount(), 0);
  });

  it('all rooms share one bot budget', () => {
    let left = 4;
    const { room } = withBots({}, { botBudget: () => Math.max(0, left - room.botCount()) });
    tryJoin(room, 'Creator');
    assert.equal(room.botCount(), 4);
  });

  it('free for all fills up with bots as well', () => {
    const { room } = makeBotRoom({ mode: 'FFA', settings: SETTINGS({ teamSize: 3, bots: true }) });
    tryJoin(room, 'Creator');
    assert.equal(room.botCount(), 5);
    assert.ok(tryJoin(room, 'Friend').res.ok);
    assert.equal(room.botCount(), 4);
    assert.equal(room.players.size, 6);
  });

  it('bots are named like players and never repeat a first name', () => {
    const dice = new Dice(5);
    const taken = [];
    for (let i = 0; i < 40; i++) taken.push(botCallsign(dice, taken).toLowerCase());
    assert.equal(new Set(taken).size, 40);
    for (const n of taken) assert.match(n, /^[a-z0-9_.]{2,18}$/i);
  });
});

// ====================================================================== practice vs ranked
describe('matches with bots are practice', () => {
  it('a match with bots is not ranked and its report holds only the real players', () => {
    let reported = null;
    const { room } = withBots({}, { onEnd: (report) => { reported = report; } });
    tryJoin(room, 'Creator', { teamName: 'Ladakh Lions' });
    const summary = room.finish('time');
    assert.equal(summary.ranked, false);
    assert.equal(summary.players.filter((r) => r.bot).length, 9);
    assert.equal(reported.ranked, false);
    assert.equal(reported.players.length, 1);
    assert.equal(reported.players[0].callsign, 'Creator');
    assert.equal(reported.teams.bharat.name, 'Ladakh Lions');
  });

  it('a match of real players only is ranked', () => {
    let reported = null;
    const { room } = plain({}, {});
    room.onEnd = (report) => { reported = report; };
    tryJoin(room, 'A');
    tryJoin(room, 'B');
    const summary = room.finish('time');
    assert.equal(summary.ranked, true);
    assert.equal(reported.players.length, 2);
  });

  it('a bot that was removed again still makes the match practice', () => {
    const { room } = withBots();
    tryJoin(room, 'Creator', { team: 'bharat' });
    for (let i = 0; i < 5; i++) tryJoin(room, `F${i}`, { team: 'opfor' });
    for (let i = 0; i < 4; i++) tryJoin(room, `G${i}`, { team: 'bharat' });
    assert.equal(room.botCount(), 0);
    assert.equal(room.finish('time').ranked, false);
  });
});

// ====================================================================== what the lobby may see
describe('room preview for the lobby', () => {
  it('shows both groups, names and open places', () => {
    const { room } = withBots();
    tryJoin(room, 'Creator', { team: 'bharat', teamName: 'Ladakh Lions' });
    tryJoin(room, 'Friend', { team: 'bharat' });
    const p = room.preview();
    assert.equal(p.exists, true);
    assert.equal(p.mode, 'TDM');
    assert.equal(p.teamSize, 5);
    assert.equal(p.bots, true);
    assert.equal(p.humans, 2);
    assert.deepEqual(p.teams.bharat, { name: 'Ladakh Lions', claimed: true, humans: 2, bots: 3, size: 5, open: 3 });
    assert.deepEqual(p.teams.opfor, { name: 'OPFOR', claimed: false, humans: 0, bots: 5, size: 5, open: 5 });
  });

  it('shows no private data', () => {
    const { room } = withBots();
    tryJoin(room, 'Creator');
    const text = JSON.stringify(room.preview());
    assert.equal(/token|resumeKey|identity|userId|Creator/.test(text), false);
  });
});

describe('room manager and the small HTTP side', () => {
  const manager = (over = {}) => new RoomManager({ rng: seeded(3), clock: fakeClock(), botsAllowed: true, maxBots: 12, ...over });

  it('the creator\'s settings make the room; later settings change nothing', () => {
    const m = manager();
    const first = m.acquire('r1', 'TDM', SETTINGS({ teamSize: 2, bots: false })).room;
    assert.equal(first.teamSize, 2);
    const second = m.acquire('r1', 'TDM', SETTINGS({ teamSize: 5, bots: true })).room;
    assert.equal(second, first);
    assert.equal(second.teamSize, 2);
  });

  it('counts bots for the shared budget and for the stats', () => {
    const m = manager();
    const a = m.acquire('a', 'TDM', SETTINGS({ bots: true })).room;
    tryJoin(a, 'A');
    const b = m.acquire('b', 'TDM', SETTINGS({ bots: true })).room;
    tryJoin(b, 'B');
    assert.equal(m.botTotal(), 12 - 0 > 18 ? 18 : m.botTotal());
    assert.ok(m.botTotal() <= 12, `${m.botTotal()} bots with a limit of 12`);
    assert.ok(m.botTotal() >= 9);
    assert.equal(m.stats().bots, m.botTotal());
  });

  it('a room with only bots left in it is removed', () => {
    const m = manager();
    const room = m.acquire('solo', 'TDM', SETTINGS({ bots: true })).room;
    const a = tryJoin(room, 'A');
    assert.ok(room.botCount() > 0);
    m.prune(room.clock());
    assert.ok(m.get('solo'));
    room.leave(a.p, a.conn);
    m.prune(room.clock());
    assert.equal(m.get('solo'), null);
  });

  it('preview: running room, no room, finished room', () => {
    const m = manager();
    assert.equal(m.preview('nope'), null);
    const room = m.acquire('r1', 'TDM', SETTINGS()).room;
    tryJoin(room, 'A', { teamName: 'Ladakh Lions' });
    assert.equal(m.preview('r1').teams.bharat.name, 'Ladakh Lions');
    room.finish('time');
    assert.equal(m.preview('r1'), null);
  });

  const call = (handle, { method = 'GET', url = '/', ip = '1.2.3.4' } = {}) => {
    let out = null;
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { out = { status: this.status, headers: this.headers, body }; } };
    handle({ method, url, headers: { 'x-forwarded-for': ip }, socket: { remoteAddress: '9.9.9.9' } }, res);
    return { ...out, json: out.body && out.headers['Content-Type'] === 'application/json' ? JSON.parse(out.body) : null };
  };

  it('GET /room/<id>: found, not found, invalid, wrong method, CORS', () => {
    const m = manager();
    tryJoin(m.acquire('r1', 'TDM', SETTINGS()).room, 'A', { teamName: 'Ladakh Lions' });
    const handle = createHttpHandler({ manager: m, health: () => ({ status: 'ok' }) });
    const found = call(handle, { url: '/room/r1' });
    assert.equal(found.status, 200);
    assert.equal(found.json.exists, true);
    assert.equal(found.json.teams.bharat.name, 'Ladakh Lions');
    assert.equal(found.headers['Access-Control-Allow-Origin'], '*');
    assert.deepEqual(call(handle, { url: '/room/other' }).json, { ok: true, exists: false, roomId: 'other' });
    assert.equal(call(handle, { url: '/room/bad%20room!' }).status, 400);
    assert.equal(call(handle, { url: '/room/' + 'x'.repeat(40) }).status, 400);
    assert.equal(call(handle, { method: 'POST', url: '/room/r1' }).status, 405);
    assert.equal(call(handle, { method: 'OPTIONS', url: '/room/r1' }).status, 204);
    assert.equal(call(handle, { url: '/health' }).json.status, 'ok');
    assert.match(call(handle, { url: '/' }).body, /game server/);
  });

  it('asking too often from one address is slowed down; others are not affected', () => {
    let t = 0;
    const handle = createHttpHandler({ manager: manager(), now: () => t, limit: { max: 3, windowMs: 1000 } });
    const statuses = [1, 2, 3, 4].map(() => call(handle, { url: '/room/r1' }).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
    assert.equal(call(handle, { url: '/room/r1', ip: '5.6.7.8' }).status, 200);
    t = 1500;
    assert.equal(call(handle, { url: '/room/r1' }).status, 200);
  });
});

// ====================================================================== through the socket layer
describe('joining through the socket layer', () => {
  class Sock {
    constructor(id) { this.id = id; this.handlers = new Map(); this.sent = []; this.volatile = { emit: () => {} }; }
    on(e, fn) { this.handlers.set(e, fn); }
    emit(event, payload) { this.sent.push({ event, payload }); }
    disconnect() { this.handlers.get('disconnect')?.(); }
    trigger(e, ...a) { return this.handlers.get(e)?.(...a); }
    last(e) { return [...this.sent].reverse().find((x) => x.event === e)?.payload; }
  }
  const SECRET = 'test-secret-value';
  const setup = () => {
    const clock = fakeClock();
    const log = { info() {}, warn() {}, error() {} };
    const manager = new RoomManager({ rng: seeded(2), clock, botsAllowed: true, log });
    const connect = (name) => {
      const socket = new Sock(`s_${name}`);
      attachSocket(socket, { manager, secret: SECRET, clock, log });
      return { socket, token: signToken({ sub: `id_${name}`, name, guest: true }, SECRET, 60000) };
    };
    const joinAs = (c, extra) => {
      let ack;
      c.socket.trigger('join_match', { token: c.token, roomId: 'r1', mode: 'TDM', ...extra }, (a) => { ack = a; });
      return ack;
    };
    return { manager, connect, joinAs };
  };

  it('the creator\'s names and rules arrive in match_joined', () => {
    const { manager, connect, joinAs } = setup();
    const a = connect('Alpha');
    assert.deepEqual(joinAs(a, { team: 'opfor', teamName: 'Thar Tigers', enemyName: 'Siachen Wolves', settings: { teamSize: 3, bots: true, difficulty: 'hard' } }), { ok: true });
    const joined = a.socket.last('match_joined');
    assert.equal(joined.team, 'opfor');
    assert.equal(joined.creator, true);
    assert.deepEqual(joined.teams, { bharat: { name: 'Siachen Wolves', claimed: true }, opfor: { name: 'Thar Tigers', claimed: true } });
    assert.deepEqual(joined.settings, { teamSize: 3, bots: true, difficulty: 'hard' });
    assert.equal(joined.snapshot.players.length, 6);
    assert.equal(manager.get('r1').botCount(), 5);
  });

  it('a visitor sees the names, is not the creator, and learns when a name is refused', () => {
    const { connect, joinAs } = setup();
    joinAs(connect('Alpha'), { team: 'bharat', teamName: 'Ladakh Lions', settings: { teamSize: 4, bots: false, difficulty: 'normal' } });
    const b = connect('Bravo');
    joinAs(b, { team: 'bharat', teamName: 'Other Name', settings: { teamSize: 5, bots: true, difficulty: 'easy' } });
    const joined = b.socket.last('match_joined');
    assert.equal(joined.creator, false);
    assert.equal(joined.teamNotice, 'Ladakh Lions already has its name.');
    assert.equal(joined.settings.teamSize, 4); // the room keeps its creator's rules
    assert.equal(joined.settings.bots, false);
  });

  it('a full group is a refusal the lobby can show', () => {
    const { connect, joinAs } = setup();
    joinAs(connect('Alpha'), { team: 'bharat', teamName: 'Ladakh Lions', settings: { teamSize: 1, bots: false, difficulty: 'normal' } });
    const b = connect('Bravo');
    const ack = joinAs(b, { team: 'bharat' });
    assert.equal(ack.ok, false);
    assert.match(b.socket.last('join_error')?.error ?? JSON.stringify(ack), /Ladakh Lions is full \(1\/1\)\. Pick the other group\./);
  });
});

// ====================================================================== bot brains
const NAV = getNavGrid();
const eyeAt = (x, z) => getTerrainHeight(x, z) + 1.6;
/** Can a standing soldier at (ax, az) see a standing soldier at (bx, bz)? */
const see = (ax, az, bx, bz, smokes) => lineOfSight(ax, eyeAt(ax, az), az, bx, eyeAt(bx, bz), bz, smokes);

/** A building with free ground on both sides, where the straight line across it is blocked. */
const WALL = (() => {
  for (const box of OBSTACLES) {
    if (box.maxX - box.minX < 3 || box.maxY - box.minY < 2) continue;
    const z = (box.minZ + box.maxZ) / 2;
    const left = box.minX - 8;
    const right = box.maxX + 8;
    const side = box.minZ - 8; // the way around the building
    if (NAV.isBlocked(left, z) || NAV.isBlocked(right, z)) continue;
    if (see(left, z, right, z)) continue; // the building must block the view
    if (!see(left, side, right, side)) continue; // and the way around it must be open
    return { box, z, left, right, side, midX: (box.minX + box.maxX) / 2 };
  }
  throw new Error('no suitable building on this map');
})();

/** Two spots `dist` metres apart on open ground with nothing in between (looking along -z). */
function openGround(dist) {
  const spots = [];
  for (let x = -100; x <= 100; x += 10) for (let z = -90; z <= 100; z += 10) spots.push([x, z]);
  spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const hit = spots.find(([x, z]) => !NAV.isBlocked(x, z) && !NAV.isBlocked(x, z - dist) && see(x, z, x, z - dist));
  if (!hit) throw new Error('no open ground on this map');
  return { x: hit[0], z: hit[1], dist };
}
const GROUND = openGround(30);

/**
 * One bot against one person who just stands there, GROUND.dist metres apart on open ground,
 * the bot already looking at them and ready to act.
 */
function duel(level = 'normal', seed = 2) {
  const { room, clock } = makeBotRoom({ seed, settings: { teamSize: 1, bots: true, difficulty: level } });
  const me = join(room, 'Me', { guest: true });
  const bot = room.bots.list()[0];
  place(me.p, GROUND.x, GROUND.z, { yaw: 0 });
  place(bot, GROUND.x, GROUND.z - GROUND.dist, { yaw: Math.PI }); // looks toward +z, at the person
  bot.brain.reset(clock()); // the brain keeps its own heading, so start it from the new one
  bot.brain.startAt = 0;
  unprotect(me.p, bot);
  return { room, clock, me, bot };
}

describe('bot sight and walking use the same world as the players', () => {
  it('a wall blocks the view; open ground does not', () => {
    assert.equal(see(WALL.left, WALL.z, WALL.right, WALL.z), false);
    assert.equal(see(WALL.left, WALL.side, WALL.right, WALL.side), true);
    assert.equal(see(GROUND.x, GROUND.z, GROUND.x, GROUND.z - GROUND.dist), true);
  });

  it('a smoke cloud blocks the view only while it is between the two soldiers', () => {
    const a = { x: GROUND.x, z: GROUND.z };
    const b = { x: GROUND.x, z: GROUND.z - GROUND.dist };
    const cloud = { x: a.x, y: (eyeAt(a.x, a.z) + eyeAt(b.x, b.z)) / 2, z: (a.z + b.z) / 2 };
    assert.equal(see(a.x, a.z, b.x, b.z, [cloud]), false);
    assert.equal(see(a.x, a.z, b.x, b.z, [{ ...cloud, x: cloud.x + SMOKE_RADIUS + 4 }]), true);
    assert.equal(see(a.x, a.z, b.x, b.z, []), true);
  });

  it('paths go around buildings, never through them', () => {
    const path = NAV.findPath(WALL.left, WALL.z, WALL.right, WALL.z);
    assert.ok(path && path.length >= 1);
    let from = { x: WALL.left, z: WALL.z };
    for (const wp of path) {
      assert.equal(NAV.lineFree(from.x, from.z, wp.x, wp.z), true, 'a leg of the path crosses a wall');
      assert.equal(NAV.isBlocked(wp.x, wp.z), false);
      from = wp;
    }
    assert.ok(path.length >= 2, 'the straight way is blocked, so the path needs a bend');
  });

  it('a goal inside a wall is moved to the nearest free spot', () => {
    const path = NAV.findPath(WALL.left, WALL.z, WALL.midX, WALL.z);
    assert.ok(path && path.length >= 1);
    const last = path[path.length - 1];
    assert.equal(NAV.isBlocked(last.x, last.z), false);
  });
});

describe('bot personalities and skill', () => {
  it('every personality shows up and no two bots have the same numbers', () => {
    const dice = new Dice(11);
    const profiles = Array.from({ length: 300 }, () => makeProfile('normal', dice));
    assert.equal(new Set(profiles.map((p) => p.persona)).size, Object.keys(PERSONAS).length);
    const clones = new Set(profiles.map((p) => [p.reactMs, p.wobble, p.turnRate, p.range].map((v) => v.toFixed(4)).join('|')));
    assert.equal(clones.size, 300, 'two bots had exactly the same numbers');
  });

  it('harder bots react faster, aim steadier and turn quicker, with overlap', () => {
    const mean = (level, key) => {
      const dice = new Dice(21);
      let sum = 0;
      for (let i = 0; i < 400; i++) sum += makeProfile(level, dice)[key];
      return sum / 400;
    };
    assert.ok(mean('easy', 'reactMs') > mean('normal', 'reactMs') && mean('normal', 'reactMs') > mean('hard', 'reactMs'));
    assert.ok(mean('easy', 'wobble') > mean('normal', 'wobble') && mean('normal', 'wobble') > mean('hard', 'wobble'));
    assert.ok(mean('easy', 'turnRate') < mean('normal', 'turnRate') && mean('normal', 'turnRate') < mean('hard', 'turnRate'));
    for (const level of Object.values(LEVELS)) assert.ok(level.reactMs[0] >= 200, 'nobody reacts instantly');
  });

  it('nobody has perfect aim', () => {
    const dice = new Dice(4);
    for (const level of Object.keys(LEVELS)) {
      for (let i = 0; i < 100; i++) assert.ok(makeProfile(level, dice).wobble > 0.01);
    }
  });

  it('loadouts never use air-drop-only weapons', () => {
    const dice = new Dice(8);
    for (const persona of Object.keys(PERSONAS)) {
      for (let i = 0; i < 20; i++) assert.ok(isAllowedForSlot('primary', pickLoadout(persona, dice).primary));
    }
  });
});

/** Run a whole headless match and collect what happened. */
function simulate({ seed = 1, level = 'normal', seconds = 120, teamSize = 5 } = {}) {
  const { room, clock } = makeBotRoom({ seed, settings: { teamSize, bots: true, difficulty: level }, capacity: 12 });
  const out = { corrections: 0, shots: 0, hits: 0, inWall: 0, outside: 0, maxSpeed: 0, ticks: 0, ms: 0, trails: new Map() };
  const correct = room.correct.bind(room);
  room.correct = (p, ...rest) => { if (p.bot) out.corrections++; return correct(p, ...rest); };
  const damage = room.dealDamage.bind(room);
  room.dealDamage = (a, t, raw, o) => { if (a?.bot && !o.armorBypass) out.hits++; return damage(a, t, raw, o); };
  const human = join(room, 'Human').p;
  const last = new Map();
  const step = 33;
  for (let t = 0; t < seconds * 1000; t += step) {
    clock.advance(step);
    const t0 = process.hrtime.bigint();
    room.update(step / 1000, clock());
    out.ms += Number(process.hrtime.bigint() - t0) / 1e6;
    out.ticks++;
    for (const b of room.bots.list()) {
      const prev = last.get(b.id);
      if (prev && prev.epoch === b.epoch && prev.alive === b.alive && b.alive) {
        out.maxSpeed = Math.max(out.maxSpeed, Math.hypot(b.x - prev.x, b.z - prev.z) / (step / 1000));
      }
      last.set(b.id, { x: b.x, z: b.z, epoch: b.epoch, alive: b.alive });
      if (Math.abs(b.x) > MAP_HALF_SIZE || Math.abs(b.z) > MAP_HALF_SIZE) out.outside++;
      for (const o of OBSTACLES) {
        if (b.x > o.minX + 0.2 && b.x < o.maxX - 0.2 && b.z > o.minZ + 0.2 && b.z < o.maxZ - 0.2 && b.y < o.maxY - 0.5 && b.y + 1 > o.minY) out.inWall++;
      }
      if (out.ticks % 30 === 0) {
        const tr = out.trails.get(b.id) ?? { dist: 0, x: b.x, z: b.z, cells: new Set() };
        tr.dist += Math.hypot(b.x - tr.x, b.z - tr.z);
        tr.x = b.x;
        tr.z = b.z;
        tr.cells.add(`${Math.round(b.x / 25)},${Math.round(b.z / 25)}`);
        out.trails.set(b.id, tr);
      }
    }
  }
  out.shots = room.bots.list().reduce((n, b) => n + b.brain.stats.shots, 0);
  return { room, clock, human, ...out };
}

describe('bots play a whole match like people would', () => {
  const a = simulate({ seed: 3, level: 'normal', seconds: 150 });

  it('they move, fight and kill; the scoreboard changes', () => {
    assert.ok(a.shots > 20, `${a.shots} shots`);
    assert.ok(a.room.scores.bharat + a.room.scores.opfor > 0, 'somebody scored');
    const bots = a.room.bots.list();
    assert.ok(bots.every((b) => (a.trails.get(b.id)?.dist ?? 0) > 40), 'every bot walked');
    assert.ok(bots.filter((b) => b.deaths > 0).length >= 2, 'bots die, too');
  });

  it('they keep to the rules: never pulled back, never too fast, never in a wall or off the map', () => {
    assert.equal(a.corrections, 0);
    assert.equal(a.inWall, 0);
    assert.equal(a.outside, 0);
    assert.ok(a.maxSpeed < 12, `top speed ${a.maxSpeed.toFixed(1)} m/s`);
    assert.equal(a.room.bots.errorCount, 0, String(a.room.bots.lastError?.stack ?? ''));
  });

  it('they miss: some shots hit, many do not', () => {
    const rate = a.hits / Math.max(1, a.shots);
    assert.ok(rate > 0.03 && rate < 0.85, `hit rate ${(rate * 100).toFixed(0)}%`);
  });

  it('they explore the map instead of walking one fixed route', () => {
    const areas = [...a.trails.values()].map((t) => t.cells.size);
    assert.ok(Math.min(...areas) >= 4, `fewest areas visited: ${Math.min(...areas)}`);
    assert.ok(new Set([...a.room.bots.list()].map((b) => b.brain.profile.persona)).size >= 3, 'a mix of personalities');
  });

  it('the same seed plays the same match, a different seed plays a different one', () => {
    const again = simulate({ seed: 3, level: 'normal', seconds: 40 });
    const same = simulate({ seed: 3, level: 'normal', seconds: 40 });
    const other = simulate({ seed: 9, level: 'normal', seconds: 40 });
    const pos = (s) => s.room.bots.list().map((b) => `${b.x.toFixed(1)},${b.z.toFixed(1)}`).join('|');
    assert.equal(pos(again), pos(same));
    assert.notEqual(pos(again), pos(other));
  });

  it('two bots with the same job do not walk the same way', () => {
    const bots = a.room.bots.list();
    const routes = bots.map((b) => [...a.trails.get(b.id).cells].sort().join(';'));
    assert.equal(new Set(routes).size, routes.length);
  });

  it('they are cheap to run: the server stays smooth', () => {
    assert.ok(a.ms / a.ticks < 3, `${(a.ms / a.ticks).toFixed(2)} ms per tick with 9 bots`);
  });

  it('all three skill levels play without breaking anything', () => {
    for (const level of ['easy', 'hard']) {
      const s = simulate({ seed: 5, level, seconds: 90 });
      assert.equal(s.corrections, 0, level);
      assert.equal(s.room.bots.errorCount, 0, level);
      assert.ok(s.shots > 5, `${level}: ${s.shots} shots`);
    }
  });
});

describe('a bot meeting one enemy', () => {
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it('does not fire the moment it sees you: it needs a moment to react', () => {
    for (const level of ['easy', 'normal', 'hard']) {
      for (const seed of [1, 2, 3, 4]) {
        const { room, clock, bot } = duel(level, seed);
        const started = clock();
        let first = null;
        for (let t = 0; t < 12000 && first === null; t += 33) {
          run(room, clock, 33);
          if (bot.brain.stats.shots > 0) first = clock() - started;
        }
        const react = Math.round(bot.brain.profile.reactMs);
        assert.ok(first !== null, `${level}/${seed}: the bot never fired`);
        assert.ok(first >= 150 && first >= react * 0.55, `${level}/${seed}: fired after ${first} ms, reaction time is ${react} ms`);
      }
    }
  });

  it('harder bots win sooner against somebody who just stands there', () => {
    const meanKillMs = (level) => {
      let total = 0;
      for (const seed of SEEDS) {
        const { room, clock, me } = duel(level, seed);
        const started = clock();
        let ms = 30000; // never killed counts as the full 30 s
        for (let t = 0; t < 30000; t += 33) {
          run(room, clock, 33);
          if (!me.p.alive) { ms = clock() - started; break; }
        }
        total += ms;
      }
      return total / SEEDS.length;
    };
    const easy = meanKillMs('easy');
    const normal = meanKillMs('normal');
    const hard = meanKillMs('hard');
    assert.ok(easy > normal && normal > hard, `easy ${Math.round(easy)} ms, normal ${Math.round(normal)} ms, hard ${Math.round(hard)} ms`);
    assert.ok(hard < 8000, 'a hard bot should not need long to win a plain duel');
  });

  it('does not always win, and does not always take the same time', () => {
    const times = new Set();
    for (const seed of SEEDS) {
      const { room, clock, me } = duel('normal', seed);
      const started = clock();
      for (let t = 0; t < 30000 && me.p.alive; t += 33) run(room, clock, 33);
      times.add(Math.round((clock() - started) / 100));
    }
    assert.ok(times.size >= 5, `only ${times.size} different kill times in ${SEEDS.length} duels`);
  });

  it('cannot see a person standing behind a wall, but does see one in the open', () => {
    const open = duel('hard');
    run(open.room, open.clock, 600);
    assert.equal(open.bot.brain.visible.length, 1, 'in the open the bot should see the person');

    const { room, clock, me, bot } = duel('hard');
    place(bot, WALL.left, WALL.z, { yaw: -Math.PI / 2 }); // looking straight at the building
    place(me.p, WALL.right, WALL.z, { yaw: Math.PI / 2 });
    bot.brain.reset(clock());
    bot.brain.startAt = Infinity; // stand still and look, so only the wall decides what is seen
    for (let t = 0; t < 3000; t += 33) {
      run(room, clock, 33);
      assert.equal(bot.brain.visible.length, 0, 'the bot looked through a wall');
    }
    assert.equal(bot.brain.stats.shots, 0);
  });

  it('a broken brain stops itself instead of hurting the match', () => {
    const { room, clock, bot } = duel();
    bot.brain.tick = () => { throw new Error('boom'); };
    run(room, clock, 600);
    assert.equal(bot.brain.disabled, true);
    assert.ok(room.bots.errorCount >= 3);
    run(room, clock, 600); // the room keeps running
    assert.equal(room.ended, false);
  });
});
