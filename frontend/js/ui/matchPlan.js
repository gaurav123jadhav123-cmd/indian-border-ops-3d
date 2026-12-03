// The thinking behind the lobby's match form, kept apart from the buttons and boxes so it can be
// tested on its own: room codes, the two groups, which border names may still be typed, and
// turning what the player chose into the request the game server expects.
import {
  TEAM_IDS, DEFAULT_TEAM_NAMES, TEAM_SIZE_MAX, TEAM_SIZE_MIN, cleanTeamName, sameTeamName, otherTeam,
  sanitizeRoomSettings
} from '../shared/teams.js';

export const ROOM_RE = /^(?! )[\p{L}\p{M}\p{N}_ .-]{1,24}(?<! )$/u;
export const ROOM_ERROR = 'Room name can use letters, numbers, spaces, dash, underscore and dot (up to 24 characters).';

/** A few ideas for a border name. Tapping one fills the box; anything else may be typed instead. */
export const NAME_SUGGESTIONS = Object.freeze([
  'Siachen Wolves', 'Thar Tigers', 'Himalayan Eagles', 'Ladakh Lions', 'Red Falcons', 'Tiger Hill'
]);

export const SIZE_CHOICES = Object.freeze(
  Array.from({ length: TEAM_SIZE_MAX - TEAM_SIZE_MIN + 1 }, (_, i) => TEAM_SIZE_MIN + i)
);

const SOLO_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A private room code for a solo match, e.g. "solo-k3f9a2". Nobody else will type it by accident. */
export function makeSoloCode(rand = Math.random) {
  let code = 'solo-';
  for (let i = 0; i < 6; i++) code += SOLO_CHARS[Math.floor(rand() * SOLO_CHARS.length) % SOLO_CHARS.length];
  return code;
}

/** The link a friend taps to land in the same room. */
export function inviteLink(location, roomId) {
  const base = `${location?.origin ?? ''}${location?.pathname ?? '/'}`;
  return `${base}?room=${encodeURIComponent(roomId)}`;
}

/** Both groups as the lobby shows them, with sensible defaults while nothing is known about the room. */
export function groupChoices(info, size = 5) {
  const teamSize = info?.teamSize ?? size;
  return TEAM_IDS.map((id) => {
    const g = info?.teams?.[id];
    if (!g) {
      return { id, name: DEFAULT_TEAM_NAMES[id], claimed: false, humans: 0, bots: 0, size: teamSize, open: teamSize, full: false, known: false };
    }
    return { ...g, full: g.open <= 0, known: true };
  });
}

/** A group that has filled up with real players cannot be picked: fall back to "auto". */
export function usableTeam(team, info) {
  if (team !== 'bharat' && team !== 'opfor') return 'auto';
  const g = info?.teams?.[team];
  return g && g.open <= 0 ? 'auto' : team;
}

/**
 * The group the server will put the player in. "Auto" goes to the group with fewer real players
 * (the first one when level), exactly like the server does it.
 */
export function predictTeam(info, team) {
  if (team === 'bharat' || team === 'opfor') return team;
  if (!info) return 'bharat';
  const [a, b] = groupChoices(info);
  const order = a.humans <= b.humans ? [a, b] : [b, a];
  return (order.find((g) => g.open > 0) ?? order[0]).id;
}

/**
 * Which border name boxes may be used right now.
 *   mine:  'free'   the group the player joins can still be named
 *          'locked' it already has its name (lockedName tells which)
 *          'none'   no groups in this mode
 *   enemy: 'free'   only the player who creates the room names the other side
 *          'none'
 * `team` is the group the server would use for this player.
 */
export function nameRules({ mode, info, team }) {
  const effectiveMode = info?.mode ?? mode;
  if (effectiveMode !== 'TDM') return { mine: 'none', lockedName: null, enemy: 'none', team: 'auto' };
  const picked = predictTeam(info, usableTeam(team, info));
  if (!info) return { mine: 'free', lockedName: null, enemy: 'free', team: picked };
  const g = groupChoices(info).find((x) => x.id === picked);
  return { mine: g.claimed ? 'locked' : 'free', lockedName: g.claimed ? g.name : null, enemy: 'none', team: picked };
}

/**
 * Checks what the player chose and packs it for the game server.
 * Returns { ok: true, params } or { ok: false, error }.
 *   play        'solo' (a private match against bots) or 'room' (a room code, friends or strangers)
 *   room        what is typed in the room box
 *   info        what the server said about that room, or null
 */
export function planMatch({
  play = 'room', room = '', mode = 'TDM', info = null, team = 'auto',
  myName = '', enemyName = '', size = 5, bots = true, difficulty = 'normal', rand = Math.random
}) {
  const solo = play === 'solo';
  const roomId = solo ? makeSoloCode(rand) : (String(room).trim() || 'public');
  if (!ROOM_RE.test(roomId)) return { ok: false, error: ROOM_ERROR };

  const known = solo ? null : info;
  const effectiveMode = known?.mode ?? (mode === 'FFA' ? 'FFA' : 'TDM');
  const requested = effectiveMode === 'TDM' ? usableTeam(team, known) : 'auto';
  const rules = nameRules({ mode: effectiveMode, info: known, team: requested });

  const typedMine = String(myName ?? '').trim();
  const typedEnemy = String(enemyName ?? '').trim();
  let teamName = '';
  let enemy = '';

  if (rules.mine === 'free' && typedMine) {
    teamName = cleanTeamName(typedMine);
    if (!teamName) return { ok: false, error: 'Your border name needs at least 2 letters or numbers.' };
  }
  if (rules.enemy === 'free' && typedEnemy) {
    enemy = cleanTeamName(typedEnemy);
    if (!enemy) return { ok: false, error: 'The enemy border name needs at least 2 letters or numbers.' };
  }

  if (effectiveMode === 'TDM') {
    const groups = groupChoices(known);
    const mine = rules.team;
    const otherName = groups.find((g) => g.id === otherTeam(mine)).name; // the other group's name right now
    const myCurrentName = groups.find((g) => g.id === mine).name;
    if (teamName && sameTeamName(otherName, teamName)) {
      return { ok: false, error: 'That name is already used by the other group. Try another one.' };
    }
    if (enemy && !teamName && sameTeamName(myCurrentName, enemy)) {
      return { ok: false, error: 'The two groups need different names.' };
    }
    if (teamName && enemy && sameTeamName(teamName, enemy)) {
      return { ok: false, error: 'The two groups need different names.' };
    }
  }

  const settings = sanitizeRoomSettings({ teamSize: size, bots: solo ? true : bots, difficulty });
  return {
    ok: true,
    params: { roomId, mode: effectiveMode, team: requested, teamName, enemyName: enemy, settings }
  };
}

/** The sentence under the room code: what is going on in that room. */
export function describeRoom(status, info) {
  if (status === 'checking') return 'Checking the room...';
  if (status === 'empty') return 'Nobody is in this room yet. You will set it up.';
  if (status === 'busy') return 'Checking too often. Wait a moment.';
  if (status === 'unavailable') return 'Could not check the room (the server may be waking up). You can still deploy.';
  if (status === 'found' && info) {
    const people = `${info.humans} player${info.humans === 1 ? '' : 's'}`;
    const bots = info.bots ? ' + bots' : '';
    const left = info.timeLeftSec > 0 ? ` · ${Math.max(1, Math.round(info.timeLeftSec / 60))} min left` : '';
    return `${info.mode === 'FFA' ? 'Free for all' : 'Team match'} · ${people}${bots}${left}`;
  }
  return '';
}
