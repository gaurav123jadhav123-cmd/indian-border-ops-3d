// Pictures of the weapon models, lit like the game (the game's own sky reflection map, a sun and sky light), seen from the side,
// from the front three-quarter, from above and over the sights. Needs Playwright and Chromium.
//
//   node frontend/test/preview/guns.mjs --out <dir> [--only sig716,pistol9mm] [--views side,three,top,sight] [--size 1000x420]
// Output: <out>/<weapon>-<view>.png
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const TOOLS = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(opt('root', path.join(TOOLS, '../../..')));
const OUT = path.resolve(opt('out', path.join(os.tmpdir(), 'bop-guns')));
const [VW, VH] = opt('size', '1100x640').split('x').map(Number);
const VIEWS = (opt('views', 'sheet')).split(',');
fs.mkdirSync(OUT, { recursive: true });

const { build } = await import(path.join(ROOT, 'frontend/js/render/guns/build.js')).then((m) => ({ build: m }));
const only = opt('only') ? opt('only').split(',') : build.MODELLED;

const PAGE = `<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:#000}</style>
<script type="importmap">{"imports":{"three":"/frontend/test/vendor/three.module.r160.js"}}</script>
<canvas id=c width=${VW} height=${VH}></canvas>
<script type=module>
import * as THREE from 'three';
import { createGunModel } from '/frontend/js/render/guns/model.js';
import { createEnvironment } from '/frontend/js/render/env/envmap.js';
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(${VW}, ${VH}, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fa6bd);
const env = createEnvironment(renderer, { tier: 1 }); scene.environment = env.texture;
scene.add(new THREE.HemisphereLight(0xbcd4ee, 0x6b5a45, 0.5));
const sun = new THREE.DirectionalLight(0xfff0dc, 2.6); sun.position.set(5, 6, -2); scene.add(sun);
const cam = new THREE.PerspectiveCamera(30, ${VW} / ${VH}, 0.02, 50);
let holder = null;
window.show = (id, view) => {
  if (holder) { scene.remove(holder); }
  holder = createGunModel(id, []);
  scene.add(holder);
  const m = holder.userData.meta;
  const box = new THREE.Box3().setFromObject(holder); const len = box.max.z - box.min.z; const mid = box.getCenter(new THREE.Vector3());
  const W = ${VW}, H = ${VH};
  const views = view === 'sheet' ? ['side', 'three', 'top', 'sight'] : [view];
  renderer.setScissorTest(true);
  renderer.setClearColor(0x8fa6bd, 1);
  renderer.setViewport(0, 0, W, H); renderer.setScissor(0, 0, W, H); renderer.clear();
  views.forEach((v, i) => {
    const w = view === 'sheet' ? W / 2 : W, h = view === 'sheet' ? H / 2 : H;
    const x = view === 'sheet' ? (i % 2) * w : 0, y = view === 'sheet' ? (1 - Math.floor(i / 2)) * h : 0;
    renderer.setViewport(x, y, w, h); renderer.setScissor(x, y, w, h);
    cam.aspect = w / h; cam.fov = 24; cam.up.set(0, 1, 0);
    const size = box.getSize(new THREE.Vector3());
    const fitD = (fov, k) => (Math.max(len, size.y * cam.aspect) * k) / (2 * Math.tan((fov * Math.PI) / 360) * cam.aspect);
    if (v === 'side') { const d = fitD(24, 1.12); cam.position.set(d, mid.y, mid.z); cam.lookAt(mid.x, mid.y, mid.z); }
    if (v === 'three') { const d = fitD(24, 1.3); cam.position.set(d * 0.62, len * 0.2, mid.z - d * 0.8); cam.lookAt(mid.x, mid.y, mid.z); }
    if (v === 'top') { const d = fitD(24, 1.12); cam.up.set(-1, 0, 0); cam.position.set(0.001, d, mid.z); cam.lookAt(mid.x, 0, mid.z); }
    if (v === 'sight') { cam.fov = 40; cam.position.set(0.05, m.sight[1] + 0.045, m.sight[2] + 0.3); cam.lookAt(0, m.sight[1] - 0.01, m.sight[2] - 0.8); }
    cam.updateProjectionMatrix();
    renderer.render(scene, cam);
  });
  return renderer.info.render.triangles;
};
window.ready = true;
</script>`;

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/__guns.html') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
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
await page.goto(`http://127.0.0.1:${port}/__guns.html`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
for (const id of only) {
  for (const view of VIEWS) {
    const tris = await page.evaluate(([i, v]) => window.show(i, v), [id, view]);
    await page.locator('#c').screenshot({ path: path.join(OUT, `${id}-${view}.png`) });
    if (view === VIEWS[0]) console.log(`${id}: ${tris} triangles drawn`);
  }
}
if (errors.length) console.log('page problems:\n' + [...new Set(errors)].slice(0, 8).join('\n'));
await browser.close();
server.close();
