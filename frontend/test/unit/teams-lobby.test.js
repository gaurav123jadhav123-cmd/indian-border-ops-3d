// Border names, groups, bots in the lobby: the pure parts (no browser needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTeamName, sameTeamName, sanitizeRoomSettings, DEFAULT_TEAM_NAMES } from '../../js/shared/teams.js';
import { fetchRoomInfo, normalizeRoomInfo } from '../../js/net/roomInfo.js';
import {
  ROOM_ERROR, describeRoom, groupChoices, inviteLink, makeSoloCode, nameRules, planMatch, predictTeam, usableTeam
} from '../../js/ui/matchPlan.js';
import { GameState } from '../../js/game/state.js';
import { describeResult } from '../../js/ui/overlays.js';

const group = (name, humans, bots, size = 5, claimed = false) => ({ name, claimed, humans, bots, size, open: Math.max(0, size - humans) });
const room = (over = {}) => ({
  ok: true, exists: true, roomId: 'r1', mode: 'TDM', ended: false, teamSize: 5, bots: true, difficulty: 'normal',
  humans: 3, capacity: 10, timeLeftSec: 300,
  teams: { bharat: group('Ladakh Lions', 3, 2, 5, true), opfor: group('OPFOR', 0, 5) },
  ...over
});

// ------------------------------------------------------------------ shared rules
test('border names: any language, trimmed, 2 to 20 characters, never markup', () => {
  assert.equal(cleanTeamName('  Siachen   Wolves '), 'Siachen Wolves');
  assert.equal(cleanTeamName('भारत सेना'), 'भारत सेना');
  assert.equal(cleanTeamName('x'), '');
  assert.equal(cleanTeamName('<b>x</b>'), cleanTeamName('<b>x</b>').replace(/[<>]/g, ''));
  assert.ok(cleanTeamName('A'.repeat(60)).length <= 20);
  assert.equal(cleanTeamName(null), '');
});

test('two names are the same when only case and spaces differ', () => {
  assert.ok(sameTeamName('Thar Tigers', 'thar  tigers'));
  assert.ok(sameTeamName('OPFOR', 'opfor'));
  assert.ok(!sameTeamName('Thar Tigers', 'Thar Lions'));
});

test('room settings are always sane', () => {
  assert.deepEqual(sanitizeRoomSettings({ teamSize: 9, bots: 'yes', difficulty: 'godlike' }), { teamSize: 5, bots: true, difficulty: 'normal' });
  assert.deepEqual(sanitizeRoomSettings({ teamSize: 0, bots: false, difficulty: 'hard' }), { teamSize: 1, bots: false, difficulty: 'hard' });
  assert.equal(sanitizeRoomSettings(undefined).teamSize, 5);
});

// ------------------------------------------------------------------ what the server says about a room
test('a running room is cleaned up for the lobby', () => {
  const info = normalizeRoomInfo(room());
  assert.equal(info.exists, true);
  assert.equal(info.teams.bharat.name, 'Ladakh Lions');
  assert.equal(info.teams.bharat.open, 2);
  assert.equal(info.teams.opfor.open, 5);
  assert.equal(info.difficulty, 'normal');
});

test('nonsense from the server is cleaned or refused, never trusted', () => {
  assert.equal(normalizeRoomInfo(null), null);
  assert.equal(normalizeRoomInfo({ ok: false }), null);
  assert.equal(normalizeRoomInfo({ ok: true }), null); // an old server that does not know the question
  assert.deepEqual(normalizeRoomInfo({ ok: true, exists: false, roomId: 'nope' }), { exists: false, roomId: 'nope' });
  const odd = normalizeRoomInfo({ exists: true, teamSize: 99, teams: { bharat: { name: '   ', humans: -4, bots: 'x' } }, difficulty: 'wild' });
  assert.equal(odd.teamSize, 12);
  assert.equal(odd.teams.bharat.name, DEFAULT_TEAM_NAMES.bharat);
  assert.equal(odd.teams.bharat.humans, 0);
  assert.equal(odd.teams.opfor.name, DEFAULT_TEAM_NAMES.opfor);
  assert.equal(odd.difficulty, null);
});

const reply = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('looking a room up: found, empty, busy and unavailable', async () => {
  const base = 'https://game.example';
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: reply(200, room()) })).status, 'found');
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: reply(200, { ok: true, exists: false, roomId: 'r1' }) })).status, 'empty');
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: reply(429, {}) })).status, 'busy');
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: reply(500, {}) })).status, 'unavailable');
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: reply(200, { hello: 1 }) })).status, 'unavailable');
});

test('looking a room up never throws', async () => {
  const base = 'https://game.example';
  const boom = async () => { throw new Error('offline'); };
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: boom })).status, 'unavailable');
  const badJson = async () => ({ status: 200, ok: true, json: async () => { throw new Error('not json'); } });
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: badJson })).status, 'unavailable');
  assert.equal((await fetchRoomInfo({ baseUrl: '', roomId: 'r1', fetchImpl: reply(200, room()) })).status, 'unavailable');
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'bad room!', fetchImpl: reply(200, room()) })).status, 'unavailable');
  assert.equal((await fetchRoomInfo({ baseUrl: base, roomId: 'r1', fetchImpl: null })).status, 'unavailable');
});

test('looking a room up gives up after the time limit', async () => {
  const hangs = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const started = Date.now();
  const res = await fetchRoomInfo({ baseUrl: 'https://game.example', roomId: 'r1', fetchImpl: hangs, timeoutMs: 40 });
  assert.equal(res.status, 'unavailable');
  assert.ok(Date.now() - started < 1500);
});

test('the request goes to /room/<code> on the game server', async () => {
  let asked = '';
  const spy = async (url) => { asked = url; return { status: 200, ok: true, json: async () => room() }; };
  await fetchRoomInfo({ baseUrl: 'https://game.example/', roomId: 'my-room_1', fetchImpl: spy });
  assert.equal(asked, 'https://game.example/room/my-room_1');
});

// ------------------------------------------------------------------ groups and names in the lobby
test('solo room codes are private-looking, valid and different every time', () => {
  const a = makeSoloCode();
  const b = makeSoloCode();
  assert.match(a, /^solo-[a-z0-9]{6}$/);
  assert.notEqual(a, b);
  assert.match(makeSoloCode(() => 0), /^solo-a{6}$/);
});

test('an invite link carries the room code', () => {
  assert.equal(inviteLink({ origin: 'https://x.onrender.com', pathname: '/' }, 'my room'), 'https://x.onrender.com/?room=my%20room');
  assert.equal(inviteLink({ origin: 'https://x.onrender.com', pathname: '/play/' }, 'abc'), 'https://x.onrender.com/play/?room=abc');
});

test('groups show their state; a full group cannot be picked', () => {
  const info = normalizeRoomInfo(room({ teams: { bharat: group('A', 5, 0, 5, true), opfor: group('B', 2, 3) } }));
  const [a, b] = groupChoices(info);
  assert.equal(a.full, true);
  assert.equal(b.full, false);
  assert.equal(usableTeam('bharat', info), 'auto');
  assert.equal(usableTeam('opfor', info), 'opfor');
  assert.equal(usableTeam('whatever', info), 'auto');
  assert.deepEqual(groupChoices(null, 4).map((g) => [g.name, g.open]), [['BHARAT', 4], ['OPFOR', 4]]);
});

test('Auto goes where the server would put the player', () => {
  assert.equal(predictTeam(null, 'auto'), 'bharat');
  assert.equal(predictTeam(normalizeRoomInfo(room()), 'auto'), 'opfor'); // 3 people against 0
  const level = normalizeRoomInfo(room({ teams: { bharat: group('A', 1, 0), opfor: group('B', 1, 0) } }));
  assert.equal(predictTeam(level, 'auto'), 'bharat');
  assert.equal(predictTeam(level, 'opfor'), 'opfor');
});

test('a group that has its name locks the name box; the enemy box is only for the room creator', () => {
  const info = normalizeRoomInfo(room());
  assert.deepEqual(nameRules({ mode: 'TDM', info, team: 'bharat' }), { mine: 'locked', lockedName: 'Ladakh Lions', enemy: 'none', team: 'bharat' });
  assert.equal(nameRules({ mode: 'TDM', info, team: 'opfor' }).mine, 'free');
  assert.equal(nameRules({ mode: 'TDM', info, team: 'auto' }).team, 'opfor');
  assert.deepEqual(nameRules({ mode: 'TDM', info: null, team: 'auto' }), { mine: 'free', lockedName: null, enemy: 'free', team: 'bharat' });
  assert.equal(nameRules({ mode: 'FFA', info: null, team: 'auto' }).mine, 'none');
  assert.equal(nameRules({ mode: 'TDM', info: normalizeRoomInfo(room({ mode: 'FFA' })), team: 'auto' }).mine, 'none');
});

test('what is said under the room code', () => {
  assert.match(describeRoom('empty', null), /Nobody is in this room/);
  assert.match(describeRoom('unavailable', null), /can still deploy/);
  assert.match(describeRoom('found', normalizeRoomInfo(room())), /3 players \+ bots · 5 min left/);
  assert.equal(describeRoom('idle', null), '');
});

// ------------------------------------------------------------------ planning the join
test('a new room: the creator names both groups and sets the rules', () => {
  const plan = planMatch({ play: 'room', room: 'friends', myName: ' Siachen  Wolves ', enemyName: 'Thar Tigers', size: 3, bots: true, difficulty: 'hard' });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.params, {
    roomId: 'friends', mode: 'TDM', team: 'auto', teamName: 'Siachen Wolves', enemyName: 'Thar Tigers',
    settings: { teamSize: 3, bots: true, difficulty: 'hard' }
  });
});

test('an empty room code means the public room', () => {
  assert.equal(planMatch({ room: '   ' }).params.roomId, 'public');
});

test('a bad room name is refused with a clear message', () => {
  assert.deepEqual(planMatch({ room: 'bad <room>!' }), { ok: false, error: ROOM_ERROR });
  assert.match(ROOM_ERROR, /^Room name/);
});

test('solo: always a private room with bots', () => {
  const plan = planMatch({ play: 'solo', room: 'ignored', bots: false, size: 4, difficulty: 'easy' });
  assert.match(plan.params.roomId, /^solo-/);
  assert.deepEqual(plan.params.settings, { teamSize: 4, bots: true, difficulty: 'easy' });
});

test('names are checked before anything is sent', () => {
  assert.match(planMatch({ myName: '!' }).error, /Your border name/);
  assert.match(planMatch({ enemyName: '?' }).error, /enemy border name/);
  assert.match(planMatch({ myName: 'Same Name', enemyName: 'same  name' }).error, /different names/);
  // the other group is called OPFOR until somebody renames it, so that name is taken
  assert.match(planMatch({ myName: 'opfor' }).error, /already used by the other group/);
  assert.equal(planMatch({ myName: 'bharat' }).ok, true); // the creator is on the Bharat side
  assert.match(planMatch({ myName: '', enemyName: 'Bharat' }).error, /different names/);
});

test('joining a named group sends no name; joining an unnamed one may name it', () => {
  const info = normalizeRoomInfo(room());
  const locked = planMatch({ room: 'r1', info, team: 'bharat', myName: 'Mine', enemyName: 'Theirs' });
  assert.equal(locked.params.teamName, '');
  assert.equal(locked.params.enemyName, ''); // only the creator names the enemy
  const free = planMatch({ room: 'r1', info, team: 'opfor', myName: 'Red Falcons' });
  assert.equal(free.params.teamName, 'Red Falcons');
  assert.equal(free.params.team, 'opfor');
  assert.match(planMatch({ room: 'r1', info, team: 'opfor', myName: 'ladakh lions' }).error, /already used by the other group/);
});

test('a group that filled up falls back to Auto', () => {
  const info = normalizeRoomInfo(room({ teams: { bharat: group('A', 5, 0, 5, true), opfor: group('B', 1, 0) } }));
  assert.equal(planMatch({ room: 'r1', info, team: 'bharat' }).params.team, 'auto');
});

test('an existing room keeps its own mode', () => {
  const info = normalizeRoomInfo(room({ mode: 'FFA' }));
  const plan = planMatch({ room: 'r1', info, mode: 'TDM', myName: 'Ignored' });
  assert.equal(plan.params.mode, 'FFA');
  assert.equal(plan.params.teamName, '');
});

// ------------------------------------------------------------------ in the match
test('the match remembers the border names and the room rules', () => {
  const s = new GameState();
  assert.equal(s.teamName('bharat'), 'BHARAT');
  s.applyJoin({
    playerId: 'p1', mode: 'TDM', team: 'opfor', callsign: 'Veer', roomId: 'r', rules: {}, creator: true,
    teams: { bharat: { name: 'Ladakh Lions', claimed: true }, opfor: { name: 'OPFOR', claimed: false } },
    settings: { teamSize: 5, bots: true, difficulty: 'normal' }
  }, 1000);
  assert.equal(s.teamName('bharat'), 'Ladakh Lions');
  assert.equal(s.creator, true);
  assert.equal(s.hasBots(), true);
  const changes = s.applyTeams({ bharat: { name: 'Ladakh Lions', claimed: true }, opfor: { name: 'Red Falcons', claimed: true } });
  assert.deepEqual(changes, [{ team: 'opfor', name: 'Red Falcons' }]);
  assert.equal(s.teamName('opfor'), 'Red Falcons');
  assert.deepEqual(s.applyTeams(undefined), []); // junk changes nothing
  assert.equal(s.teamName('opfor'), 'Red Falcons');
});

test('an old server that sends no names still works', () => {
  const s = new GameState();
  s.applyJoin({ playerId: 'p1', mode: 'TDM', team: 'bharat', callsign: 'Veer', roomId: 'r', rules: {} }, 1);
  assert.equal(s.teamName('opfor'), 'OPFOR');
  assert.equal(s.hasBots(), false);
  assert.equal(s.creator, false);
});

test('the result screen uses the border names and says when bots played', () => {
  const payload = {
    mode: 'TDM', winnerTeam: 'opfor', scores: { bharat: 12, opfor: 25 }, reason: 'score_limit',
    teams: { bharat: { name: 'Ladakh Lions' }, opfor: { name: 'Red Falcons' } },
    players: [{ id: 'p1', team: 'opfor', callsign: 'Veer' }]
  };
  const res = describeResult(payload, { myId: 'p1', team: 'opfor' });
  assert.equal(res.title, 'VICTORY');
  assert.equal(res.winnerName, 'RED FALCONS');
  assert.equal(res.line, 'LADAKH LIONS 12  —  25 RED FALCONS');
  assert.deepEqual(res.sides.opfor, { name: 'RED FALCONS', score: 25 });
  const lost = describeResult(payload, { myId: 'p1', team: 'bharat' }); // 'me' is found in the list: opfor
  assert.equal(lost.title, 'VICTORY');
  const plain = describeResult({ mode: 'TDM', winnerTeam: 'bharat', scores: { bharat: 3, opfor: 1 }, players: [] }, { myId: 'x', team: 'opfor', names: null });
  assert.equal(plain.line, 'BHARAT 3  —  1 OPFOR');
  assert.equal(plain.title, 'DEFEAT');
});

test('a typed room name with spaces and any language is accepted', () => {
  assert.equal(planMatch({ room: 'Siachen Wolves HQ' }).params.roomId, 'Siachen Wolves HQ');
  assert.equal(planMatch({ room: 'सियाचिन 1' }).params.roomId, 'सियाचिन 1');
});
