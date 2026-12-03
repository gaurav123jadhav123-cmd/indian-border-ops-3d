// SHARED SOURCE FILE: edit /shared/teams.js, then run `npm run sync`.
// Identical copies live in server/src/shared/ and frontend/js/shared/.
//
// Rules for teams, territory names and room settings. The lobby uses them to check what the player
// typed; the game server uses the very same functions to decide what it accepts.

export const TEAM_IDS = Object.freeze(['bharat', 'opfor']);
export const DEFAULT_TEAM_NAMES = Object.freeze({ bharat: 'BHARAT', opfor: 'OPFOR' });

export const TEAM_NAME_MIN = 2;
export const TEAM_NAME_MAX = 20;

export const TEAM_SIZE_MIN = 1;
export const TEAM_SIZE_MAX = 5;
export const TEAM_SIZE_DEFAULT = 5;

export const DIFFICULTIES = Object.freeze(['easy', 'normal', 'hard']);

export const DEFAULT_ROOM_SETTINGS = Object.freeze({
  teamSize: TEAM_SIZE_DEFAULT,
  bots: true,
  difficulty: 'normal'
});

export const otherTeam = (team) => (team === 'bharat' ? 'opfor' : 'bharat');

/**
 * A territory (team) name. Any language is fine, so "Bharat", "Siachen Wolves" and "भारत" all work.
 * Any plain text is kept (letters, digits, punctuation, emoji); control and invisible characters and < > are dropped. Returns '' when nothing
 * usable is left (shorter than 2 characters).
 */
export function cleanTeamName(value) {
  if (typeof value !== 'string') return '';
  let s = value.normalize('NFC');
  s = s.replace(/[\p{C}<>]/gu, ' '); // no control, invisible or direction-switching characters, no markup brackets
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/(\p{M}{2})\p{M}+/gu, '$1'); // no towers of stacked accents
  s = Array.from(s).slice(0, TEAM_NAME_MAX).join('').trim();
  return Array.from(s).length >= TEAM_NAME_MIN ? s : '';
}

/** Two names count as the same when they only differ by capital letters or spaces. */
export function sameTeamName(a, b) {
  const norm = (s) => String(s ?? '').normalize('NFC').toLocaleLowerCase().replace(/\s+/g, '');
  return norm(a) !== '' && norm(a) === norm(b);
}

/** Room settings from untrusted input. Anything missing or silly falls back to the defaults. */
export function sanitizeRoomSettings(input) {
  const src = input && typeof input === 'object' ? input : {};
  const n = Number.isInteger(src.teamSize) ? src.teamSize : Number.parseInt(src.teamSize, 10);
  return {
    teamSize: Number.isInteger(n) ? Math.min(TEAM_SIZE_MAX, Math.max(TEAM_SIZE_MIN, n)) : TEAM_SIZE_DEFAULT,
    bots: src.bots !== false && src.bots !== 'false',
    difficulty: DIFFICULTIES.includes(src.difficulty) ? src.difficulty : DEFAULT_ROOM_SETTINGS.difficulty
  };
}
