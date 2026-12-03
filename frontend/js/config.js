// Where are the backend (REST) and the game server (Socket.IO)?
// Order: ?api= / ?server= in the page address (only on a local / private network address, so a
// crafted public link can never redirect a login to somebody else's server) -> env.js -> defaults.

export function isPrivateHost(hostname = '') {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '[::1]' || h.endsWith('.local')) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}

const cleanUrl = (u) => (typeof u === 'string' ? u.trim().replace(/\/+$/, '') : '');
const ROOM_RE = /^(?! )[\p{L}\p{M}\p{N}_ .-]{1,24}(?<! )$/u;

export function resolveConfig({ location = globalThis.location, env = globalThis.__BORDER_OPS_ENV__ } = {}) {
  const params = new URLSearchParams(location.search || '');
  const { protocol, hostname, port, origin } = location;
  const local = isPrivateHost(hostname);

  const fromQuery = (name) => (local ? cleanUrl(params.get(name)) : '');
  const api = fromQuery('api') || cleanUrl(env?.API_URL) || (local && port !== '4000' ? `${protocol}//${hostname}:4000` : origin);
  const server = fromQuery('server') || cleanUrl(env?.GAME_SERVER_URL) || (local ? `${protocol}//${hostname}:5000` : origin);

  const room = params.get('room');
  return {
    api,
    server,
    room: room && ROOM_RE.test(room) ? room : null,
    debug: params.has('debug')
  };
}
