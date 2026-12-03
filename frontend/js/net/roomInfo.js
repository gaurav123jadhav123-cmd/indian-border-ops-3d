// Asks the game server what is in a room before you join it: the two groups, their border names and
// how many places are open. It never throws. When the server is asleep, too busy or too old to
// know this question, the answer is simply "unavailable" and the lobby shows the plain form.
import { DEFAULT_TEAM_NAMES, TEAM_IDS } from '../shared/teams.js';

export const PREVIEW_TIMEOUT_MS = 4000;
const ROOM_RE = /^(?! )[\p{L}\p{M}\p{N}_ .-]{1,24}(?<! )$/u;

const count = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : fallback;
};

function normalizeGroup(raw, id, size) {
  const g = raw && typeof raw === 'object' ? raw : {};
  const name = typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 40) : DEFAULT_TEAM_NAMES[id];
  const humans = count(g.humans);
  const bots = count(g.bots);
  const groupSize = count(g.size, size) || size;
  return {
    id,
    name,
    claimed: g.claimed === true,
    humans,
    bots,
    size: groupSize,
    // places a real player can take (a bot always steps aside for a person)
    open: g.open === undefined ? Math.max(0, groupSize - humans) : Math.min(groupSize, count(g.open))
  };
}

/**
 * The server's answer, cleaned up. Returns
 *   { exists: false, roomId }                     when nobody has made that room yet
 *   { exists: true, roomId, mode, teamSize, ... } when it is running
 *   null                                          when the answer makes no sense
 */
export function normalizeRoomInfo(raw, requestedRoomId = '') {
  if (!raw || typeof raw !== 'object' || raw.ok === false) return null;
  const roomId = typeof raw.roomId === 'string' ? raw.roomId : requestedRoomId;
  if (raw.exists === false) return { exists: false, roomId };
  if (raw.exists !== true) return null;

  const mode = raw.mode === 'FFA' ? 'FFA' : 'TDM';
  const teamSize = Math.min(12, Math.max(1, count(raw.teamSize, 5) || 5));
  const teams = {};
  for (const id of TEAM_IDS) teams[id] = normalizeGroup(raw.teams?.[id], id, teamSize);
  return {
    exists: true,
    roomId,
    mode,
    ended: raw.ended === true,
    teamSize,
    bots: raw.bots === true,
    difficulty: ['easy', 'normal', 'hard'].includes(raw.difficulty) ? raw.difficulty : null,
    humans: count(raw.humans),
    capacity: count(raw.capacity, teamSize * 2) || teamSize * 2,
    timeLeftSec: count(raw.timeLeftSec),
    teams
  };
}

/**
 * Looks a room up. Always resolves to { status, info }:
 *   found        info describes the running match
 *   empty        there is no such match yet: the player would create it
 *   busy         too many questions from this phone; try again in a moment
 *   unavailable  could not find out (offline, server waking up, old server)
 */
export async function fetchRoomInfo({
  baseUrl,
  roomId,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  timeoutMs = PREVIEW_TIMEOUT_MS,
  signal = null
}) {
  const unavailable = { status: 'unavailable', info: null };
  if (!baseUrl || typeof fetchImpl !== 'function' || !ROOM_RE.test(roomId || '')) return unavailable;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const abort = () => controller?.abort();
  const timer = setTimeout(abort, timeoutMs);
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener?.('abort', abort, { once: true });
  }
  try {
    const res = await fetchImpl(`${String(baseUrl).replace(/\/+$/, '')}/room/${encodeURIComponent(roomId)}`, {
      cache: 'no-store',
      signal: controller?.signal
    });
    if (res.status === 429) return { status: 'busy', info: null };
    if (!res.ok) return unavailable;
    const info = normalizeRoomInfo(await res.json(), roomId);
    if (!info) return unavailable;
    return { status: info.exists ? 'found' : 'empty', info: info.exists ? info : null };
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', abort);
  }
}
