// The small HTTP side of the game server:
//   GET /health      for monitors and the "is it awake" check
//   GET /room/<id>   what the lobby may show before somebody joins: the two groups, their names and
//                    how many places are open. Public information only, rate limited per address.
import { ROOM_ID_RE } from './validate.js';

const JSON_TYPE = 'application/json';

export function createHttpHandler({
  manager,
  health = () => ({ status: 'ok' }),
  now = () => Date.now(),
  limit = { max: 90, windowMs: 60_000 }
}) {
  const hits = new Map(); // address -> { start, count }

  function allow(ip) {
    const t = now();
    if (hits.size > 5000) {
      for (const [key, h] of hits) if (t - h.start >= limit.windowMs) hits.delete(key);
      if (hits.size > 5000) hits.clear();
    }
    let h = hits.get(ip);
    if (!h || t - h.start >= limit.windowMs) {
      h = { start: t, count: 0 };
      hits.set(ip, h);
    }
    h.count += 1;
    return h.count <= limit.max;
  }

  const clientAddress = (req) => {
    const fwd = req.headers['x-forwarded-for'];
    const first = typeof fwd === 'string' ? fwd.split(',')[0].trim() : '';
    return first || req.socket?.remoteAddress || 'unknown';
  };

  function send(res, status, body, extra = {}) {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cache-Control': 'no-store',
      ...extra
    };
    if (body === null) {
      res.writeHead(status, headers);
      res.end();
      return;
    }
    if (typeof body === 'string') {
      res.writeHead(status, { ...headers, 'Content-Type': 'text/plain' });
      res.end(body);
      return;
    }
    res.writeHead(status, { ...headers, 'Content-Type': JSON_TYPE });
    res.end(JSON.stringify(body));
  }

  return function handle(req, res) {
    try {
      if (req.method === 'OPTIONS') return send(res, 204, null);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { ok: false, error: 'Method not allowed.' });

      let path = '/';
      try {
        path = new URL(req.url || '/', 'http://game').pathname;
      } catch {
        return send(res, 400, { ok: false, error: 'Bad request.' });
      }

      if (path === '/health') return send(res, 200, health());

      const match = /^\/room\/([^/]+)$/.exec(path);
      if (match) {
        if (!allow(clientAddress(req))) {
          return send(res, 429, { ok: false, error: 'Too many requests. Please wait a moment.' }, { 'Retry-After': '30' });
        }
        let id = '';
        try {
          id = decodeURIComponent(match[1]);
        } catch {
          id = '';
        }
        if (!ROOM_ID_RE.test(id)) return send(res, 400, { ok: false, error: 'Invalid room code.' });
        const room = manager.preview(id);
        return send(res, 200, room ? { ok: true, ...room } : { ok: true, exists: false, roomId: id });
      }

      return send(res, 200, 'Indian Border Ops 3D - authoritative game server');
    } catch {
      try { send(res, 500, { ok: false, error: 'Server error.' }); } catch { /* the socket is gone */ }
    }
  };
}
