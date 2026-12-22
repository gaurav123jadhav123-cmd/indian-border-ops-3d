// Pictures of the soldier models as the game draws them (the real SoldierView, lit by the game's sky reflection map, a sun with
// shadows and a bit of ground), in every stance, from every side, with every weapon, walking and falling. Needs Playwright and
// Chromium.
//
//   node frontend/test/preview/soldiers.mjs --out <dir> [--sheet stances|walk|weapons|lean|dead|lod|far|detail|close|teams] [--size 1400x900]
//   node frontend/test/preview/soldiers.mjs --out <dir> --spec cells.json --cols 4     (cells: see CELL below)
//   node frontend/test/preview/soldiers.mjs --selftest     (no picture: runs one soldier through near, far, death and a new life and checks what is shown)
// Output: <out>/<sheet>.png
//
// CELL = { stance, weapon, team, cam: front|three|side|back|top, speed (m/s), sprint, lean, pitch, dead (ms since death),
//          detail (0|1|2), outfit, frames (extra frames to run so the walking cycle is at another point), zoom, focus (height looked at) }
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const TOOLS = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(opt('root', path.join(TOOLS, '../../..')));
const OUT = path.resolve(opt('out', path.join(os.tmpdir(), 'bop-soldiers')));
const [VW, VH] = opt('size', '1400x900').split('x').map(Number);
fs.mkdirSync(OUT, { recursive: true });

const cell = (o) => ({ stance: 'stand', weapon: 'sig716', team: 'bharat', cam: 'three', speed: 0, sprint: false, lean: 0, pitch: 0, dead: -1, detail: 1, frames: 0, zoom: 1, focus: null, lod: 0, ...o });
const SHEETS = {
  stances: { cols: 4, cells: ['stand', 'crouch', 'prone'].flatMap((stance) => ['front', 'three', 'side', 'back'].map((cam) => cell({ stance, cam }))) },
  walk: {
    cols: 6,
    cells: [
      ...[0, 7, 14, 21, 28, 35].map((frames) => cell({ cam: 'side', speed: 6.2, frames })),
      ...[0, 7, 14, 21, 28, 35].map((frames) => cell({ cam: 'side', speed: 9.2, sprint: true, frames })),
      ...[0, 7, 14, 21, 28, 35].map((frames) => cell({ cam: 'three', speed: 6.2, frames }))
    ]
  },
  weapons: {
    cols: 4,
    cells: ['sig716', 'ak203', 'insas', 'tavor', 'asmi', 'svd', 'trg42', 'vidhwansak', 'negev', 'pistol9mm', 'carlGustaf'].map((weapon) => cell({ weapon, cam: 'three' }))
  },
  lean: {
    cols: 4,
    cells: [
      cell({ cam: 'front', lean: -1 }), cell({ cam: 'front', lean: 1 }), cell({ cam: 'front', pitch: 0.7 }), cell({ cam: 'side', pitch: -0.7 }),
      cell({ cam: 'front', stance: 'crouch', lean: 1 }), cell({ cam: 'side', stance: 'crouch', pitch: 0.5 }), cell({ cam: 'side', stance: 'prone', pitch: 0.4 }), cell({ cam: 'three', stance: 'stand', sprint: true, speed: 9.2 })
    ]
  },
  dead: {
    cols: 4,
    cells: [0, 120, 300, 900].map((dead) => cell({ cam: 'side', dead })).concat([0, 120, 300, 900].map((dead) => cell({ cam: 'three', dead, weapon: 'ak203' })))
  },
  lod: { cols: 4, cells: [0, 1, 2].flatMap((lod) => ['three', 'side'].map((cam) => cell({ cam, lod, weapon: 'sig716', zoom: 0.5, focus: 1.25 }))).concat([0, 1, 2].map((lod) => cell({ cam: 'three', lod, weapon: 'svd', zoom: 0.5, focus: 1.25 }))) },
  far: {
    cols: 6,
    cells: [2, 0].flatMap((lod) => [['stand', -1], ['crouch', -1], ['prone', -1], ['stand', 900], ['stand', 900]].map(([stance, dead], i) => cell({ stance, dead, lod, cam: i === 4 ? 'side' : 'three', weapon: i === 4 ? 'svd' : 'ak203', zoom: 0.55, focus: stance === 'stand' && dead < 0 ? 1.1 : 0.5, team: i % 2 ? 'opfor' : 'bharat' })).concat([cell({ lod, cam: 'back', zoom: 0.55, focus: 1.1, weapon: 'negev' })])) },
  detail: { cols: 3, cells: [0, 1, 2].flatMap((detail) => ['front', 'three', 'back'].map((cam) => cell({ cam, detail }))) },
  close: { cols: 4, cells: [['front', 1.62, 0.22], ['three', 1.62, 0.22], ['front', 1.15, 0.5], ['three', 1.15, 0.5], ['side', 1.15, 0.5], ['back', 1.15, 0.5], ['three', 0.5, 0.5], ['back', 0.55, 0.45]].map(([cam, focus, zoom]) => cell({ cam, focus, zoom, detail: 2 })) },
  teams: { cols: 4, cells: ['bharat', 'opfor'].flatMap((team) => ['front', 'three', 'side', 'back'].map((cam) => cell({ cam, team, weapon: team === 'bharat' ? 'sig716' : 'ak203' }))) }
};
const sheetName = opt('sheet', 'stances');
const spec = opt('spec') ? { cols: Number(opt('cols', 4)), cells: JSON.parse(fs.readFileSync(opt('spec'), 'utf8')).map(cell) } : SHEETS[sheetName];
if (!spec) { console.error(`unknown sheet ${sheetName}; try ${Object.keys(SHEETS).join(', ')}`); process.exit(2); }

const PAGE = `<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:#000}</style>
<script type="importmap">{"imports":{"three":"/frontend/test/vendor/three.module.r160.js"}}</script>
<canvas id=c width=${VW} height=${VH}></canvas>
<script type=module>
import * as THREE from 'three';
import { SoldierFactory } from '/frontend/js/render/soldiers.js';
import { createEnvironment } from '/frontend/js/render/env/envmap.js';
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(${VW}, ${VH}, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db4c8);
const env = createEnvironment(renderer, { tier: 1 }); scene.environment = env.texture;
scene.add(new THREE.HemisphereLight(0xbcd4ee, 0x6b5a45, 0.55));
const sun = new THREE.DirectionalLight(0xfff0dc, 2.6); sun.position.set(5, 7, -3); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); const sc = sun.shadow.camera; sc.left = -4; sc.right = 4; sc.top = 4; sc.bottom = -4; sc.near = 1; sc.far = 30;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: 0x77704f, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
const factories = {};
const factory = (d) => (factories[d] ??= new SoldierFactory({ doc: document, detail: d, anisotropy: 8 }));


// A scripted life of one soldier through every change the game makes (near, far, stance and weapon changes, death near and far, a
// new life), checking after each step what is shown, where the weapon is and that nothing turns into NaN. Returns the problems.
window.selftest = () => {
  const problems = [];
  const check = (ok, msg) => { if (!ok) problems.push(msg); };
  const f = factory(1);
  const view = f.create('bharat', 'Tester', { nameTag: false });
  scene.add(view.group);
  let now = 1000;
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const step = (data, opts, n = 1) => {
    for (let i = 0; i < n; i++) { now += 16; view.apply(pose, Object.assign({ id: 'p1', alive: true, stance: 'stand', weapon: 'ak203' }, data), Object.assign({ now }, opts)); }
  };
  const finite = (where) => {
    view.group.updateMatrixWorld(true);
    let ok = true;
    view.group.traverse((o) => { for (const v of o.matrixWorld.elements) if (!Number.isFinite(v)) ok = false; });
    check(ok, where + ': a matrix is not finite');
    view.group.traverse((o) => { if (o.geometry && o.visible) { const p = o.geometry.attributes.position; check(!p || p.count === 0 || Number.isFinite(p.array[0]), where + ': bad geometry'); } });
  };
  const shown = (rig, where) => {
    check(view.frame.visible === rig && view.far.visible === !rig, where + ': expected the ' + (rig ? 'full' : 'far') + ' soldier, frame ' + view.frame.visible + ' far ' + view.far.visible);
    check(view.group.visible, where + ': the group is hidden');
  };
  const NEAR = { dist: 10 };
  const FAR = { dist: 10, rig: false };

  step({}, NEAR, 5);
  check(view.lod === 0, 'near: level ' + view.lod);
  shown(true, 'near');
  check(view.gun.parent === view.aim && view.gun.visible && !view.limp, 'near: the weapon is in his hands');
  finite('near');

  step({}, FAR, 3);
  check(view.lod === 2, 'not among the nearest: level ' + view.lod);
  shown(false, 'far');
  check(view.far.geometry.attributes.position && view.far.geometry.attributes.position.count > 1000, 'far: no shape');
  finite('far');

  let before = view.far.geometry;
  step({ stance: 'prone' }, FAR, 2);
  check(view.far.geometry !== before, 'far: a new stance should give a new shape');
  before = view.far.geometry;
  step({ stance: 'prone', weapon: 'svd' }, FAR, 2);
  check(view.far.geometry !== before, 'far: a new weapon should give a new shape');
  before = view.far.geometry;
  step({ stance: 'prone', weapon: 'svd' }, FAR, 5);
  check(view.far.geometry === before, 'far: nothing changed, the shape must stay');
  finite('far prone');

  step({ stance: 'crouch', weapon: 'ak203' }, NEAR, 40);
  check(view.lod === 0, 'back near: level ' + view.lod);
  shown(true, 'back near');
  check(view.legMode === 'crouch', 'back near: crouched legs');
  finite('back near');

  // killed next to the camera: the weapon falls out of his hands, the arms hang, the weapon settles on the ground beside him
  step({ alive: false }, NEAR, 90);
  check(view.limp && view.gun.parent === view.group, 'killed near: the weapon should lie on its own');
  check(view.gun.position.x > 0.5 && view.gun.position.y < 0.2, 'killed near: the weapon rests at ' + view.gun.position.toArray().map((v) => v.toFixed(2)));
  shown(true, 'killed near');
  finite('killed near');

  // seen from afar while he lies there: the one-piece soldier (with his own weapon on the ground), the loose weapon of the full model is hidden
  step({ alive: false }, FAR, 3);
  shown(false, 'dead far');
  check(!view.gun.visible, 'dead far: the loose weapon must be hidden');
  finite('dead far');
  step({ alive: false }, NEAR, 40);
  shown(true, 'dead near again');
  check(view.gun.visible && view.gun.position.x > 0.5, 'dead near again: the weapon lies beside him');

  // a new life: the weapon is in his hands again
  step({ alive: true, stance: 'stand', weapon: 'sig716' }, NEAR, 10);
  check(!view.limp && view.gun.parent === view.aim && view.gun.visible, 'new life: the weapon should be back in his hands');
  check(Math.abs(view.gun.rotation.x) < 1e-6 && Math.abs(view.gun.rotation.z) < 1e-6, 'new life: the weapon should not be on its side');
  shown(true, 'new life');
  finite('new life');

  // killed far away, then a new life far away, then close
  step({ alive: false }, FAR, 20);
  shown(false, 'killed far');
  step({ alive: true }, FAR, 5);
  shown(false, 'new life far');
  step({ alive: true }, NEAR, 10);
  shown(true, 'new life, now near');
  check(view.gun.parent === view.aim && view.gun.visible, 'new life near: the weapon in his hands');
  finite('new life near');

  // dead for a while: he disappears
  step({ alive: false }, NEAR, 3);
  now += 7000;
  step({ alive: false }, NEAR, 1);
  check(!view.group.visible, 'a soldier who has lain there for a while should be gone');
  step({ alive: true }, NEAR, 3);
  check(view.group.visible && !view.limp, 'and back with the next life');
  scene.remove(view.group);
  return problems;
};

window.sheet = (cells, cols) => {
  const rows = Math.ceil(cells.length / cols);
  const W = ${VW}, H = ${VH};
  const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  const views = cells.map((c) => {
    const view = factory(c.detail).create(c.team, 'Soldier' + c.stance + c.cam, { nameTag: false });
    scene.add(view.group);
    const dt = 1000 / 60;
    const frames = 80 + c.frames;
    let last = { x: 0, y: 0, z: 0 };
    for (let i = 0; i <= frames; i++) {
      const t = i * dt;
      // a soldier that is told to be dead dies at the end of the run (so it falls for c.dead ms)
      const dying = c.dead >= 0;
      const dist = c.speed * (t / 1000);
      last = { x: 0, y: 0, z: -dist };
      view.apply({ x: last.x, y: 0, z: last.z, yaw: 0, pitch: c.pitch }, { alive: !(dying && i * dt >= frames * dt - c.dead), stance: c.stance, lean: c.lean, sprint: c.sprint, weapon: c.weapon, id: 'p1' }, { now: 1000 + t, dist: [10, 50, 120][c.lod] });
    }
    // stand-alone dead cells: run the fall for exactly c.dead ms after the last frame
    if (c.dead >= 0 && c.dead > 0) {
      const t0 = 1000 + frames * dt;
      for (let ms = 0; ms <= c.dead; ms += 16) view.apply({ x: last.x, y: 0, z: last.z, yaw: 0, pitch: c.pitch }, { alive: false, stance: c.stance, lean: 0, weapon: c.weapon, id: 'p1' }, { now: t0 + ms });
    }
    view.group.visible = false;
    return { view, last };
  });
  renderer.setScissorTest(true);
  renderer.setClearColor(0x9db4c8, 1);
  renderer.setViewport(0, 0, W, H); renderer.setScissor(0, 0, W, H); renderer.clear();
  let tris = 0;
  cells.forEach((c, i) => {
    const { view, last } = views[i];
    view.group.visible = true;
    const x = (i % cols) * cw, y = (rows - 1 - Math.floor(i / cols)) * ch;
    renderer.setViewport(x, y, cw, ch); renderer.setScissor(x, y, cw, ch);
    cam.aspect = cw / ch; cam.fov = 28;
    const prone = c.stance === 'prone';
    const down = c.dead >= 300;
    const cy = c.focus ?? (prone || down ? 0.32 : c.stance === 'crouch' ? 0.72 : 0.92);
    const cz = last.z + (prone || down ? 0.45 : 0);
    const d = (prone || down ? 5.6 : c.stance === 'crouch' ? 5.2 : 5.8) * Math.max(1, 0.85 / cam.aspect * 1.05) * c.zoom;
    const dirs = { front: [0, 0.12, -1], side: [1, 0.12, 0], back: [0, 0.12, 1], three: [0.62, 0.2, -0.78], top: [0.02, 1, 0.02] };
    const v = dirs[c.cam];
    const l = Math.hypot(...v);
    cam.position.set(v[0] / l * d, cy + v[1] / l * d, cz + v[2] / l * d);
    cam.up.set(0, 1, 0); if (c.cam === 'top') cam.up.set(0, 0, -1);
    cam.lookAt(0, cy, cz);
    cam.updateProjectionMatrix();
    sun.position.set(5, 7, cz - 3); sun.target.position.set(0, 0, cz); sun.target.updateMatrixWorld();
    renderer.render(scene, cam);
    tris += renderer.info.render.triangles;
    view.group.visible = false;
  });
  return { triangles: tris, perSoldier: Math.round(tris / cells.length) };
};
window.ready = true;
</script>`;

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/__soldiers.html') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
  const file = path.join(ROOT, u);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('nope'); return; }
  res.setHeader('content-type', file.endsWith('.js') || file.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream');
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: VW, height: VH } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
await page.goto(`http://127.0.0.1:${port}/__soldiers.html`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
if (opt('selftest')) {
  const problems = await page.evaluate(() => window.selftest());
  console.log(problems.length ? 'SELFTEST FAILED:\n' + problems.join('\n') : 'soldier selftest passed (near, far, stance and weapon changes, death near and far, new life)');
  if (errors.length) console.log('page problems:\n' + [...new Set(errors)].slice(0, 8).join('\n'));
  await browser.close();
  server.close();
  process.exit(problems.length || errors.some((e) => !/GPU stall/.test(e)) ? 1 : 0);
}
const info = await page.evaluate(([cells, cols]) => window.sheet(cells, cols), [spec.cells, spec.cols]);
const file = path.join(OUT, `${opt('spec') ? 'spec' : sheetName}.png`);
await page.locator('#c').screenshot({ path: file });
console.log(`${file}: ${info.triangles} triangles for ${spec.cells.length} soldiers (about ${info.perSoldier} each, with the ground)`);
if (errors.length) console.log('page problems:\n' + [...new Set(errors)].slice(0, 8).join('\n'));
await browser.close();
server.close();
