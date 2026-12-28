// Screenshots of the REAL game scene: the real frontend + real game-server logic, drawn by the REAL three.js r160
// in headless Chromium (WebGL through the software renderer, so it is slow but it is the real thing).
// Needs Playwright and Chromium, like the browser tests (frontend/test/e2e). Run from anywhere:
//
//   node frontend/test/preview/shoot.mjs --out <dir> [--root <project root>] [--quality low|medium|high] [--size 960x540]
//                  [--hud] [--stats] [--only <regex on spot names>] [--spots <spots.json>] [--primary <weaponId>] [--list]
// --stats    also print draw calls, triangles, geometries, textures and shader programs of the last frame
// --budget   with --stats: exit with an error if a spot costs more than the quality's budget (low 70k triangles / 110 draw calls, medium 140k / 170, high 320k / 280)
//
// --root     the project copy to shoot (default: this project); it needs frontend/ server/ backend/
// --only     only the spots whose name matches the regex (e.g. --only 'site:mp_n|horizon')
// --spots    JSON array of spots, replacing the default list. A spot:
//   { "name": "x", "x": 0, "z": -90, "yaw": 3.14 | "look": [x, y, z], "pitch": 0, "view": "first"|"third",
//     "actors": [{ "x": 0, "z": -70, "yaw": 0, "stance": "stand"|"crouch"|"prone", "team": "opfor"|"bharat" }] }
//   "ads": true aims down the sights for the picture; "key": "2" presses a key first (switch weapon).
//   "fx": a list of steps for the effects system, run in order after the camera is placed, with the effects frozen (they only move
//   when a step says so), so the picture shows one moment of them:
//     { "call": "explosion", "args": [{ "x": 0, "y": "g", "z": -20, "radius": 8.5, "kind": "frag" }] }   calls renderer.effects.<call>(...args)
//     { "step": 0.4 }                  lets 0.4 s pass          { "fire": true }   one shot with the weapon in your hands (flash, casing, tracer)
//   inside args: a number or string "g", "g+1.2" for y means the ground height at that x, z (plus 1.2 m); { "$weapon": "ak" } is that weapon's arsenal entry.
//   y of the camera is the ground height plus eye height; `look` overrides yaw/pitch ("rel": true makes look y relative to the ground there).
// Output: <out>/<name>.png and a short console report (page errors, shader errors, frame time).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(`--${name}`);
const TOOLS = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(opt('root', path.join(TOOLS, '../../..')));
const OUT = path.resolve(opt('out', path.join(os.tmpdir(), 'bop-shots')));
const QUALITY = opt('quality', 'high');
const [VW, VH] = opt('size', '960x540').split('x').map(Number);
const ONLY = opt('only') ? new RegExp(opt('only')) : null;
const PRIMARY = opt('primary');
fs.mkdirSync(OUT, { recursive: true });

const { startHarness } = await import(path.join(ROOT, 'frontend/test/e2e/harness.mjs'));
const W = await import(path.join(ROOT, 'server/src/shared/world.js'));
const { ARSENAL } = await import(path.join(ROOT, 'server/src/shared/arsenal.js'));
const EYE = 1.62;
const groundAt = (x, z) => W.getTerrainHeight(x, z);

// the arguments of an fx step: "g" / "g+1.2" for a height become ground height (+ offset); { "$weapon": id } becomes the arsenal entry
function resolveArgs(v) {
  if (Array.isArray(v)) return v.map(resolveArgs);
  if (v && typeof v === 'object') {
    if (v.$weapon) return ARSENAL[v.$weapon];
    const o = {};
    for (const [k, val] of Object.entries(v)) o[k] = resolveArgs(val);
    if (typeof o.x === 'number' && typeof o.z === 'number' && typeof v.y === 'string' && /^g([+-][\d.]+)?$/.test(v.y)) o.y = groundAt(o.x, o.z) + Number(v.y.slice(1) || 0);
    return o;
  }
  return v;
}

// ---------------------------------------------------------------- default spots
function defaultSpots() {
  const spots = [];
  const toward = (from, to, d) => { const dx = to[0] - from[0], dz = to[1] - from[1]; const l = Math.hypot(dx, dz) || 1; return [from[0] + (dx / l) * d, from[1] + (dz / l) * d]; };
  const sites = new Map();
  for (const p of W.PROPS) { if (!sites.has(p.site)) sites.set(p.site, []); sites.get(p.site).push(p); }
  for (const [site, list] of sites) {
    const cx = list.reduce((a, p) => a + p.x, 0) / list.length;
    const cz = list.reduce((a, p) => a + p.z, 0) / list.length;
    // stand 15 m away on the side of the map centre (or south of it when it is the centre) and look at the site
    const dir = Math.hypot(cx, cz) < 20 ? [cx, cz + 40] : [0, 0];
    const [sx, sz] = toward([cx, cz], dir, 15);
    spots.push({ name: `site-${site}`, x: sx, z: sz, look: [cx, groundAt(cx, cz) + 1.2, cz] });
  }
  spots.push(
    { name: 'base-north-to-centre', x: 0, z: -100, yaw: Math.PI, pitch: 0.02 },
    { name: 'base-south-to-centre', x: 0, z: 100, yaw: 0, pitch: 0.02 },
    { name: 'centre-checkpoint', x: 0, z: -24, look: [0, 1.5, 0] },
    { name: 'bunker-alpha', x: -30, z: -6, look: [-45, 2, -20] },
    { name: 'bunker-bravo', x: 30, z: 6, look: [45, 2, 20] },
    { name: 'horizon-north', x: 0, z: -125, yaw: 0, pitch: 0.06 },
    { name: 'horizon-east', x: 125, z: 0, yaw: -Math.PI / 2, pitch: 0.06 },
    { name: 'horizon-west', x: -125, z: 0, yaw: Math.PI / 2, pitch: 0.06 },
    { name: 'horizon-south', x: 0, z: 125, yaw: Math.PI, pitch: 0.06 },
    { name: 'sky-up', x: 0, z: -60, yaw: 0.6, pitch: 0.7 },
    { name: 'sun-side', x: 20, z: -60, yaw: 2.2, pitch: 0.25 },
    { name: 'third-person-centre', x: 0, z: -30, yaw: Math.PI, pitch: -0.15, view: 'third' },
    { name: 'soldiers-close', x: 0, z: -40, yaw: Math.PI, pitch: 0, actors: [
      { x: -1.5, z: -33, yaw: 0, stance: 'stand', team: 'opfor' }, { x: 1.2, z: -30, yaw: 0.4, stance: 'crouch', team: 'opfor' },
      { x: 3, z: -27, yaw: 0, stance: 'prone', team: 'opfor' }, { x: -4, z: -25, yaw: 0.2, stance: 'stand', team: 'bharat' }
    ] }
  );
  return spots;
}

let spots = opt('spots') ? JSON.parse(fs.readFileSync(opt('spots'), 'utf8')) : defaultSpots();
if (ONLY) spots = spots.filter((s) => ONLY.test(s.name));
if (flag('list')) { console.log(spots.map((s) => s.name).join('\n')); process.exit(0); }

// ---------------------------------------------------------------- run
const h = await startHarness();
let failed = 0;
const overBudget = [];
try {
  const page = await h.newPage({
    viewport: { width: VW, height: VH },
    init: `window.__BOP_NO_ADAPT__ = true; try { localStorage.setItem('bop.settings.v1', JSON.stringify({ quality: ${JSON.stringify(QUALITY)} })); } catch {}`
  });
  const room = await h.deployGuest(page, { callsign: 'Cam', room: 'shoot', ...(PRIMARY ? { primary: PRIMARY } : {}) });
  const r = h.room(room);
  const hero = [...r.players.values()].find((p) => p.callsign === 'Cam');
  if (!flag('hud')) await page.addStyleTag({ content: '#hud, #touch-layer, #overlay-root { display: none !important; }' });
  const q = await page.evaluate(() => window.__game?.settings?.get('quality'));
  console.log(`quality setting in page: ${q}, viewport ${VW}x${VH}, three: ${process.env.REAL_THREE || "frontend/test/vendor/three.module.r160.js"}`);

  const actors = [];
  const place = (p, x, z, yaw, stance = 'stand') => {
    p.x = x; p.z = z; p.y = groundAt(x, z); p.yaw = yaw; p.pitch = 0; p.stance = stance; p.invulnUntil = 0;
    p.alive = true; p.hp = 100;
    r.correct(p, r.clock());
  };
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const frames = (n) => page.evaluate((count) => new Promise((resolve) => {
    let i = 0; const t0 = performance.now();
    const tick = () => { if (++i >= count) resolve((performance.now() - t0) / count); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }), n);

  for (const s of spots) {
    let created = false;
    for (let i = 0; i < (s.actors?.length ?? 0); i++) {
      if (!actors[i]) { const b = h.bot({ name: `Dummy${i}`, roomId: room }); b.join(); actors[i] = b; created = true; }
    }
    if (created) for (let n = 0; n < 40 && actors.some((b) => !b.player); n++) await sleep(100); // wait until every dummy has joined
    const missing = actors.map((b, i) => (b.player ? null : `Dummy${i}: ${JSON.stringify(b.events.slice(-2))}`)).filter(Boolean);
    if (missing.length) { console.log('these dummies could not join (the room may be full):\n' + missing.join('\n')); process.exit(3); }
    const x = s.x, z = s.z;
    let yaw = s.yaw ?? 0, pitch = s.pitch ?? 0;
    if (s.look) {
      const ex = x, ey = groundAt(x, z) + EYE, ez = z;
      yaw = Math.atan2(-(s.look[0] - ex), -(s.look[2] - ez));
      const ly = s.rel ? groundAt(s.look[0], s.look[2]) + s.look[1] : s.look[1]; // "rel": look[1] is metres above the ground there
      pitch = Math.atan2(ly - ey, Math.hypot(s.look[0] - ex, s.look[2] - ez));
    }
    place(hero, x, z, yaw);
    (s.actors ?? []).forEach((a, i) => {
      const p = actors[i].player; p.team = a.team ?? 'opfor';
      place(p, a.x, a.z, a.yaw ?? 0, a.stance ?? 'stand');
    });
    for (let i = (s.actors?.length ?? 0); i < actors.length; i++) place(actors[i].player, 0, 130, 0); // park unused dummies far away
    await sleep(250);
    await page.evaluate(([yw, pt, view]) => {
      const g = window.__game; g.controller.yaw = yw; g.controller.pitch = pt; g.view = view;
    }, [yaw, pitch, s.view ?? 'first']);
    if (s.key) { await page.keyboard.press(s.key); await sleep(700); }
    if (s.ads) { await page.mouse.down({ button: 'right' }); await sleep(450); }
    await sleep(150);
    if (s.fx) {
      await page.evaluate(() => { const fx = window.__game.renderer.effects; fx.core.clear(); fx.timeScale = 0; });
      for (const step of s.fx) {
        if (step.step != null) {
          await page.evaluate((t) => { const fx = window.__game.renderer.effects; for (let left = t; left > 1e-6; left -= 1 / 30) fx.step(Math.min(1 / 30, left)); }, step.step);
        } else if (step.fire) {
          await page.evaluate(async () => { // exactly what pulling the trigger does on this phone, without the network part
            const g = window.__game; const { ARSENAL } = await import('/js/shared/arsenal.js'); const { forwardFromAngles } = await import('/js/shared/world.js');
            const me = g.state.me; const weapon = ARSENAL[me.loadout[me.activeSlot]];
            g.localShotFeedback(weapon, forwardFromAngles(g.controller.yaw, g.controller.pitch));
          });
        } else {
          await page.evaluate(([name, a]) => window.__game.renderer.effects[name](...a), [step.call, resolveArgs(step.args ?? [])]);
        }
      }
      await page.evaluate(() => window.__game.renderer.effects.step(0)); // draw what the steps made
    }
    const ms = await frames(4);
    const file = path.join(OUT, `${s.name}.png`);
    await page.screenshot({ path: file });
    if (s.fx) await page.evaluate(() => { const fx = window.__game.renderer.effects; fx.core.clear(); fx.timeScale = 1; });
    if (s.ads) await page.mouse.up({ button: 'right' });
    let stats = '';
    if (flag('stats')) {
      const i = await page.evaluate(() => { const r = window.__game?.renderer?.stage?.renderer?.info; return r ? { calls: r.render.calls, tris: r.render.triangles, pts: r.render.points, lines: r.render.lines, geos: r.memory.geometries, tex: r.memory.textures, prog: r.programs?.length ?? 0 } : null; });
      if (i) stats = `  calls ${i.calls} tris ${i.tris} geos ${i.geos} tex ${i.tex} programs ${i.prog}`;
      if (i && flag('budget')) {
        const budget = { low: { tris: 70000, calls: 110 }, medium: { tris: 140000, calls: 170 }, high: { tris: 320000, calls: 280 } }[QUALITY];
        if (budget && (i.tris > budget.tris || i.calls > budget.calls)) {
          failed = 1;
          overBudget.push(`${s.name}: ${i.tris} triangles (budget ${budget.tris}), ${i.calls} draw calls (budget ${budget.calls})`);
          stats += '  OVER BUDGET';
        }
      }
      // what the ground cover (veg/index.js) takes of that, kind by kind: one more frame with a counter on every plant mesh
      const v = await page.evaluate(() => {
        const st = window.__game?.renderer?.stage;
        if (!st?.scene || !st.camera) return null;
        const tally = {};
        const hooks = [];
        st.scene.traverse((o) => {
          if (!o.name?.startsWith('veg-')) return;
          const kind = o.name.split('-')[1];
          const old = o.onBeforeRender;
          o.onBeforeRender = () => { const t = (tally[kind] ??= { calls: 0, tris: 0 }); t.calls++; t.tris += (o.count * o.geometry.index.count) / 3; };
          hooks.push([o, old]);
        });
        st.renderer.render(st.scene, st.camera);
        for (const [o, old] of hooks) o.onBeforeRender = old;
        return tally;
      });
      if (v && Object.keys(v).length) stats += `\n      ground cover: ${Object.entries(v).map(([k, t]) => `${k} ${t.calls} calls ${Math.round(t.tris / 100) / 10}k`).join(', ')}`;
    }
    console.log(`${s.name.padEnd(28)} ${Math.round(ms)} ms/frame${stats}  -> ${file}`);
  }
  if (overBudget.length) console.log(`OVER BUDGET (${overBudget.length}):\n${overBudget.join('\n')}`);
  const errs = [...new Set(page.log.errors)];
  if (errs.length) { failed = 1; console.log(`PAGE ERRORS (${errs.length}):\n${errs.slice(0, 12).join('\n').slice(0, 3000)}`); }
  const warn = [...new Set(page.log.console.filter((t) => /THREE|WebGL|shader|warn/i.test(t)))];
  if (warn.length) console.log(`CONSOLE NOTES:\n${warn.slice(0, 12).join('\n').slice(0, 2000)}`);
} finally {
  await h.close();
}
process.exit(failed);
