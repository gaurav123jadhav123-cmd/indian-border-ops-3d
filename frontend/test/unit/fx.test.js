import test from 'node:test';
import assert from 'node:assert/strict';
import { CELL, GRID, ATLAS_SIZE, paintAtlas } from '../../js/render/fx/atlas.js';
import { MODE, ParticleSim, writeInstances } from '../../js/render/fx/sim.js';
import { classifyHit, groundNormal, groundSurface, obstacleSurface } from '../../js/render/fx/surfaces.js';
import { BLAST, FLASH, powerOf, rgb } from '../../js/render/fx/recipes.js';
import { FxCore } from '../../js/render/fx/core.js';
import { QUALITY_PRESETS } from '../../js/render/quality.js';
import { mulberry32 } from '../../js/render/proctex.js';
import { ARSENAL } from '../../js/shared/arsenal.js';
import { getTerrainHeight } from '../../js/shared/world.js';

// ------------------------------------------------------------------------------------------------ the picture sheet
test('the picture sheet: every picture is painted, finite and fades out towards its edges', () => {
  const size = 128;
  const { data, cell } = paintAtlas(size, 11);
  assert.equal(data.length, size * size * 4);
  assert.equal(cell, size / GRID);
  const edgeOk = new Set(['streak', 'jet']); // a streak ends in its head, a flame starts at the muzzle: they are cut there on purpose
  for (const [name, id] of Object.entries(CELL)) {
    const col = id % GRID;
    const row = Math.floor(id / GRID);
    let sum = 0;
    let edge = 0;
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const i = ((row * cell + y) * size + col * cell + x) * 4;
        for (let k = 0; k < 4; k++) assert.ok(Number.isFinite(data[i + k]), `${name} has a bad value`);
        sum += data[i + 3];
        if (x === 0 || y === 0 || x === cell - 1 || y === cell - 1) edge = Math.max(edge, data[i + 3]);
      }
    }
    assert.ok(sum / (cell * cell) > 10, `${name} is almost empty`);
    if (!edgeOk.has(name)) assert.ok(edge <= 8, `${name} shows a hard edge (alpha ${edge})`);
  }
});

test('the picture sheet: painting twice gives the same pictures, and the sizes grow with the quality', () => {
  const a = paintAtlas(64, 5).data;
  const b = paintAtlas(64, 5).data;
  assert.deepEqual(Array.from(a.slice(0, 4096)), Array.from(b.slice(0, 4096)));
  assert.ok(ATLAS_SIZE[0] <= ATLAS_SIZE[1] && ATLAS_SIZE[1] <= ATLAS_SIZE[2]);
  for (const s of ATLAS_SIZE) assert.equal(s % GRID, 0);
  assert.equal(new Set(Object.values(CELL)).size, Object.keys(CELL).length); // no two pictures share a cell
  for (const id of Object.values(CELL)) assert.ok(id >= 0 && id < GRID * GRID);
});

// ------------------------------------------------------------------------------------------------ the particle simulation
test('particles move with speed, gravity and drag, and die when their time is up', () => {
  const sim = new ParticleSim(10);
  const p = sim.spawn({ x: 0, y: 5, z: 0, vx: 2, vy: 0, vz: 0, life: 1, grav: 10 });
  assert.equal(sim.count, 1);
  sim.update(0.5);
  assert.ok(Math.abs(p.x - 1) < 1e-9);
  assert.ok(p.y < 5 && p.vy < 0, 'gravity pulls it down');
  const q = sim.spawn({ x: 0, y: 0, z: 0, vx: 10, life: 2, drag: 3 });
  sim.update(0.4);
  assert.ok(q.vx < 10 * 0.5, 'drag slows it');
  sim.update(0.6);
  assert.equal(sim.count, 1, 'the first one is gone');
  sim.update(1);
  assert.equal(sim.count, 0);
  assert.equal(sim.free.length, 10, 'everything went back to the pool');
});

test('a full pool refuses ordinary particles; an important one replaces the most worn-out ordinary one', () => {
  const sim = new ParticleSim(3);
  const a = sim.spawn({ life: 10 });
  const b = sim.spawn({ life: 10 });
  const c = sim.spawn({ life: 10, important: true });
  sim.update(5);
  b.age = 9; // the most worn-out
  assert.equal(sim.spawn({ life: 1 }), null);
  assert.equal(sim.dropped, 1);
  const d = sim.spawn({ life: 2, important: true, x: 7 });
  assert.ok(d && d.x === 7);
  assert.equal(sim.count, 3);
  assert.ok(sim.active.includes(a) && sim.active.includes(c) && !sim.active.includes(b) || d === b, 'the worn-out one made room');
  // when everything is important nothing can be replaced
  const all = new ParticleSim(2);
  all.spawn({ life: 5, important: true });
  all.spawn({ life: 5, important: true });
  assert.equal(all.spawn({ life: 5, important: true }), null);
});

test('particles bounce on the ground, come to rest, and a "kill" particle dies when it lands', () => {
  const sim = new ParticleSim(4, { groundAt: () => 0 });
  const b = sim.spawn({ x: 0, y: 1, z: 0, life: 20, grav: 9.8, bounce: 0.4, floor: 0.02 });
  let bounced = false;
  for (let i = 0; i < 600; i++) {
    sim.update(1 / 60);
    if (b.vy > 0.2) bounced = true;
  }
  assert.ok(bounced, 'it went up again after the first fall');
  assert.ok(Math.abs(b.y - 0.02) < 1e-6 && b.vx === 0 && b.vy === 0, 'it lies on the ground');
  const k = sim.spawn({ x: 0, y: 1, z: 0, life: 20, grav: 9.8, kill: true });
  for (let i = 0; i < 120 && sim.active.includes(k); i++) sim.update(1 / 60);
  assert.ok(!sim.active.includes(k), 'a spark that lands is gone');
});

test('evaluate: size grows along the curve, opacity fades in and out, colour and additive blend change over the life', () => {
  const sim = new ParticleSim(4);
  const p = sim.spawn({ life: 1, size: [1, 3], ease: 2, alpha: 0.8, fadeIn: 0.2, fadeOut: 0.5, c0: [1, 0, 0], c1: [0, 0, 1], add: [1, 0] });
  const out = {};
  assert.equal(sim.evaluate(p, out), false, 'at the start it is fully transparent: nothing to draw');
  assert.ok(Math.abs(out.w - 1) < 1e-9 && out.alpha < 1e-9, 'at the start: small and invisible');
  p.age = 0.5;
  sim.evaluate(p, out);
  assert.ok(out.w > 2, 'the quick curve is past the middle at half time');
  assert.ok(out.alpha > 0.7 && out.alpha <= 0.8 + 1e-9);
  assert.ok(Math.abs(out.r - 0.5) < 1e-9 && Math.abs(out.b - 0.5) < 1e-9 && Math.abs(out.add - 0.5) < 1e-9);
  p.age = 0.99;
  sim.evaluate(p, out);
  assert.ok(out.alpha < 0.05, 'it has faded out at the end');
  const waiting = sim.spawn({ life: 1, delay: 0.3 });
  assert.equal(sim.evaluate(waiting, out), false, 'a delayed particle shows nothing yet');
  sim.update(0.1);
  assert.equal(waiting.age < 0, true);
  sim.update(0.3);
  assert.equal(sim.evaluate(waiting, out), true);
});

test('the instance buffer: sixteen numbers per particle in a fixed layout, far to near, nothing waiting', () => {
  const sim = new ParticleSim(8);
  sim.spawn({ x: 0, y: 0, z: -5, life: 1, size: 1, cell: CELL.dust0, c0: [0.5, 0.25, 0.125], alpha: 0.5 });
  sim.spawn({ x: 0, y: 0, z: -20, life: 1, size: 2, cell: CELL.glow, add: 1, fadeOut: 0.0001 });
  sim.spawn({ x: 0, y: 0, z: -9, life: 1, size: 1, delay: 5 }); // still waiting
  const list = sim.sorted(0, 0, 0, 0, 0, -1);
  const arr = new Float32Array(16 * 8);
  const n = writeInstances(sim, list, arr, 8);
  assert.equal(n, 2, 'the waiting one is left out');
  assert.equal(arr[2], -20, 'the farthest is first (drawn first, so the near ones lie on top)');
  assert.equal(arr[16 + 2], -5);
  assert.equal(arr[14], CELL.glow);
  assert.equal(arr[15], 1);
  const second = Array.from(arr.slice(16, 32));
  assert.ok(Math.abs(second[8] - 0.5) < 1e-6 && Math.abs(second[9] - 0.25) < 1e-6 && Math.abs(second[10] - 0.125) < 1e-6);
  assert.equal(second[7], MODE.billboard);
  assert.equal(writeInstances(sim, list, arr, 1), 1, 'never more than the buffer holds');
});

// ------------------------------------------------------------------------------------------------ what a bullet hits
const at = (x, z, dy = 1.62) => ({ x, y: getTerrainHeight(x, z) + dy, z });

test('surfaces: the ground is told apart into ice, snow, rock and earth', () => {
  const kind = (x, z) => groundSurface(x, z, groundNormal(x, z));
  assert.equal(kind(64, 31), 'ice');
  assert.equal(kind(-44, 88), 'snow');
  assert.equal(kind(12, 72), 'rock');
  assert.equal(kind(-80, -40), 'earth');
  const n = groundNormal(28, -68);
  assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-6 && n.y > 0.9, 'a unit vector pointing up');
});

test('surfaces: a bullet that hit a wall, a sandbag wall, a container or a barrier reports what it is made of', () => {
  const hit = (from, to) => classifyHit(from, to, 'world');
  const concrete = hit(at(34, 20), { x: 41, y: getTerrainHeight(41, 20) + 1.5, z: 20 });
  assert.equal(concrete.surface, 'concrete');
  assert.ok(concrete.nx < -0.99, 'its normal points back at the shooter');
  assert.equal(hit(at(45, 32), { x: 45, y: 0.2, z: 25.8 }).surface, 'sandbag'); // the sandbag wall of the south-east bunker
  assert.equal(hit(at(15.6, -12), { x: 15.6, y: 5.4, z: -17.38 }).surface, 'steel'); // a container
  assert.equal(hit(at(-29, -101), { x: -29, y: 9.3, z: -106.15 }).surface, 'sandbag'); // a sandbag wall prop
  assert.equal(hit(at(-32.6, -98), { x: -32.6, y: 9.0, z: -102.1 }).surface, 'concrete'); // a jersey barrier
  assert.equal(obstacleSurface({ kind: 'roof' }), 'steel');
  assert.equal(obstacleSurface({ kind: 'structure' }), 'concrete');
});

test('surfaces: people and drones are told by the server, an odd packet falls back to the ground at the end point', () => {
  const o = { x: 0, y: 2, z: 0 };
  const e = { x: 0, y: 1.5, z: -5 };
  assert.equal(classifyHit(o, e, 'player').surface, 'flesh');
  assert.equal(classifyHit(o, e, 'drone').surface, 'drone');
  const odd = classifyHit({ x: 28, y: 40, z: -58 }, { x: 28, y: getTerrainHeight(28, -68), z: -68 }, 'world'); // the ray does not end where the packet says
  assert.ok(['earth', 'rock', 'snow', 'ice'].includes(odd.surface));
  assert.ok(odd.ny > 0.5);
});

// ------------------------------------------------------------------------------------------------ the effects
const core = (seed = 3, particles = 340, decals = 56, density = 0.8) => {
  const c = new FxCore({ particles, decals, density, rnd: mulberry32(seed) });
  c.setCamera(0, 3, 0);
  return c;
};
const snapshot = (c) => c.sim.active.map((p) => [p.x, p.y, p.z, p.cell, p.mode, p.life].map((v) => Math.round(v * 1000) / 1000).join(','));

test('every surface makes its own impact: something to see, within the pools, the same every time for one seed', () => {
  const rifle = ARSENAL.ak203;
  const shots = {
    earth: [at(-80, -34), { x: -80, y: getTerrainHeight(-80, -40), z: -40 }, 'world'],
    snow: [at(-44, 94), { x: -44, y: getTerrainHeight(-44, 88), z: 88 }, 'world'],
    ice: [at(64, 37), { x: 64, y: getTerrainHeight(64, 31), z: 31 }, 'world'],
    rock: [at(12, 79), { x: 12, y: getTerrainHeight(12, 72), z: 72 }, 'world'],
    concrete: [at(34, 20), { x: 41, y: getTerrainHeight(41, 20) + 1.5, z: 20 }, 'world'],
    sandbag: [at(45, 32), { x: 45, y: 0.2, z: 25.8 }, 'world'],
    steel: [at(15.6, -12), { x: 15.6, y: 5.4, z: -17.38 }, 'world'],
    flesh: [at(0, 6), { x: 0, y: 1.2, z: -6 }, 'player'],
    drone: [at(0, 6), { x: 0, y: 4, z: -6 }, 'drone']
  };
  for (const [name, [from, to, kind]] of Object.entries(shots)) {
    const a = core();
    const hit = a.impact(to, kind, from, rifle);
    assert.ok(hit, `${name}: classified`);
    assert.equal(hit.surface, name, `${name} surface`);
    assert.ok(a.sim.count > 0, `${name}: nothing to see`);
    assert.ok(a.sim.count <= a.sim.capacity, `${name}: more than the pool`);
    assert.equal(a.sim.dropped, 0, `${name}: refused particles`);
    const b = core();
    b.impact(to, kind, from, rifle);
    assert.deepEqual(snapshot(a), snapshot(b), `${name}: not the same for the same seed`);
    // after a few seconds all particles are gone (a bullet hit leaves nothing floating); marks stay on solid things
    for (let i = 0; i < 400; i++) a.update(1 / 60);
    assert.equal(a.sim.count, 0, `${name}: particles are still alive after ${400 / 60} s`);
    assert.equal(a.decalSim.count, name === 'flesh' || name === 'drone' ? 0 : 1, `${name}: marks`); // a hole in everything solid, nothing on a person
  }
});

test('a bullet mark stays on the wall and ground for a long time, then fades; ground marks float above the uneven mesh', () => {
  const c = core();
  c.impact({ x: 41, y: getTerrainHeight(41, 20) + 1.5, z: 20 }, 'world', at(34, 20), ARSENAL.ak203);
  c.impact({ x: -80, y: getTerrainHeight(-80, -40), z: -40 }, 'world', at(-80, -34), ARSENAL.ak203);
  assert.equal(c.decalSim.count, 2);
  const [wall, ground] = c.decalSim.active;
  assert.equal(wall.mode, MODE.flat);
  assert.ok(Math.abs(wall.x - 41) < 0.05, 'on the wall face, a hair off it');
  assert.ok(ground.y - getTerrainHeight(ground.x, ground.z) > 0.04, 'above the ground, whose mesh is straight where the terrain curves');
  for (let i = 0; i < 60 * 30; i++) c.update(1 / 60);
  assert.equal(c.decalSim.count, 2, 'still there after half a minute');
  for (let i = 0; i < 60 * 200; i++) c.update(1 / 60);
  assert.equal(c.decalSim.count, 0, 'gone in the end');
});

test('far hits are drawn bigger (so that a few pixels can still be seen) and the heaviest weapons hit hardest', () => {
  const near = core(4, 340, 56, 1);
  near.setCamera(-80, 3, -34); // 6 m away
  const far = core(4, 340, 56, 1);
  far.setCamera(-80, 3, 60); // 100 m away
  const shot = (c) => c.impact({ x: -80, y: getTerrainHeight(-80, -40), z: -40 }, 'world', at(-80, -46), ARSENAL.ak203);
  shot(near);
  shot(far);
  assert.ok(near.sim.count > 0 && far.sim.count > 0, 'both are seen');
  const puff = (c) => c.sim.active.filter((p) => p.mode === MODE.billboard && p.cell !== CELL.chip).reduce((m, p) => Math.max(m, p.s1), 0);
  assert.ok(puff(far) > puff(near) * 1.5, `bigger far away (${puff(far).toFixed(2)} m against ${puff(near).toFixed(2)} m)`);
  assert.ok(powerOf(ARSENAL.pistol9mm) < powerOf(ARSENAL.ak203) && powerOf(ARSENAL.ak203) < powerOf(ARSENAL.trg42));
  assert.ok(powerOf(null) >= 0.7 && powerOf(ARSENAL.vidhwansak) <= 2.4);
});

test('muzzle flashes: every weapon class has one, bigger for bigger guns; the flash itself can be left out (first person)', () => {
  const order = ['sidearm', 'smg', 'assault', 'lmg', 'sniper', 'launcher'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(FLASH[order[i]].size > FLASH[order[i - 1]].size, `${order[i]} flash is not bigger than ${order[i - 1]}`);
    assert.ok(FLASH[order[i]].glow > FLASH[order[i - 1]].glow);
  }
  const pos = { x: 5, y: 1.5, z: -5 };
  const dir = { x: 0, y: 0, z: -1 };
  const full = core();
  full.muzzleFlash(pos, dir, ARSENAL.ak203);
  const parts = full.sim.active.filter((p) => p.add0 >= 1);
  assert.ok(parts.length >= 3, 'a star, a glow and a flame');
  assert.ok(parts.some((p) => p.mode === MODE.streak), 'with a flame along the barrel');
  const partial = core();
  partial.muzzleFlash(pos, dir, ARSENAL.ak203, null, true);
  assert.ok(partial.sim.active.every((p) => p.add0 < 1), 'without the flash only the gun smoke is left');
  const launcher = core();
  launcher.setCamera(0, 3, 0);
  launcher.muzzleFlash({ x: 0, y: getTerrainHeight(0, -3) + 1.2, z: -3 }, dir, ARSENAL.carlGustaf);
  assert.ok(launcher.sim.count > full.sim.count, 'a launcher also throws a back blast');
});

test('a tracer flies from the muzzle to where the bullet ended, at the speed of its weapon, and not for point-blank shots', () => {
  const c = core();
  c.tracer({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -60 }, ARSENAL.ak203);
  assert.equal(c.sim.count, 1);
  const t = c.sim.active[0];
  assert.equal(t.mode, MODE.streak);
  assert.ok(Math.abs(t.vz + 600) < 1, 'rifle round: 600 m/s');
  assert.ok(Math.abs(t.life - 0.1) < 0.01, 'it is gone when it arrives');
  c.update(0.05);
  assert.ok(Math.abs(t.z + 30) < 0.5, 'halfway after half the time');
  const sniper = core();
  sniper.tracer({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -100 }, ARSENAL.trg42);
  assert.ok(Math.abs(sniper.sim.active[0].vz) > Math.abs(t.vz), 'a sniper round is faster');
  const close = core();
  close.tracer({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -2 }, ARSENAL.ak203);
  assert.equal(close.sim.count, 0);
  const launcher = core();
  launcher.tracer({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -60 }, ARSENAL.carlGustaf);
  assert.equal(launcher.sim.count, 0, 'a rocket has no tracer (it has a smoke trail)');
});

test('a spent casing is thrown out, falls, bounces and lies on the ground for a moment', () => {
  const c = core();
  c.casing({ x: 0, y: getTerrainHeight(0, -4) + 1.3, z: -4 }, { x: 1, y: 0.4, z: 0 }, 3);
  const p = c.sim.active[0];
  assert.ok(p.vx > 1.5);
  for (let i = 0; i < 90; i++) c.update(1 / 60);
  assert.ok(p.y - getTerrainHeight(p.x, p.z) < 0.1, 'it has fallen to the ground');
  for (let i = 0; i < 400; i++) c.update(1 / 60);
  assert.equal(c.sim.count, 0, 'and it is gone after a few seconds');
});

test('explosions: bigger kinds are bigger, a blast on the ground leaves a scorch and a ring, one in the air does not, all end', () => {
  assert.ok(BLAST.frag.fire < BLAST.rocket.fire && BLAST.rocket.fire < BLAST.missile.fire);
  assert.ok(BLAST.frag.scorch < BLAST.missile.scorch && BLAST.drone_down.scorch === 0);
  const counts = {};
  for (const kind of ['frag', 'rocket', 'missile', 'drone', 'drone_down']) {
    const c = core(7);
    c.setCamera(0, 3, 30);
    c.explosion({ x: 0, y: getTerrainHeight(0, 0), z: 0, radius: kind === 'missile' ? 15 : 8.5, kind });
    counts[kind] = c.sim.count;
    assert.ok(c.sim.count > 10 && c.sim.count <= c.sim.capacity, `${kind}: ${c.sim.count} particles`);
    assert.equal(c.sim.dropped, 0, `${kind}: refused particles`);
    assert.ok(c.sim.active.some((p) => p.add0 > 0.5 && p.life < 0.3), `${kind}: a flash`);
    const ground = kind !== 'drone_down';
    assert.equal(c.decalSim.count, ground ? 1 : 0, `${kind}: scorch`);
    assert.equal(c.sim.active.some((p) => p.mode === MODE.flat), kind !== 'drone_down', `${kind}: shock ring`);
    for (let i = 0; i < 60 * 14; i++) c.update(1 / 60);
    assert.equal(c.sim.count, 0, `${kind}: smoke still hangs after 14 s`);
  }
  assert.ok(counts.missile >= counts.frag, 'a missile throws more than a grenade');
  const air = core();
  air.explosion({ x: 0, y: getTerrainHeight(0, 0) + 12, z: 0, radius: 2.5, kind: 'drone_down' });
  assert.equal(air.decalSim.count, 0);
  const grenade = core(7);
  grenade.explosion({ x: 0, y: getTerrainHeight(0, 0), z: 0, radius: 8.5, kind: 'grenade' }); // the server's old name for a frag
  assert.ok(grenade.sim.count > 10);
});

test('a smoke grenade makes a big cloud that grows and stays for its whole time', () => {
  const c = core(9, 340, 56, 0.8);
  c.setCamera(0, 3, 20);
  c.smoke({ x: 0, y: getTerrainHeight(0, 0), z: 0, ms: 9000 });
  assert.ok(c.sim.count >= 20, `${c.sim.count} puffs`);
  const out = {};
  const widest = () => c.sim.active.reduce((m, p) => (c.sim.evaluate(p, out) ? Math.max(m, out.w) : m), 0);
  for (let i = 0; i < 60 * 1.5; i++) c.update(1 / 60);
  const early = widest();
  for (let i = 0; i < 60 * 3; i++) c.update(1 / 60);
  assert.ok(widest() > early, 'the cloud grows');
  assert.ok(c.sim.count >= 15, 'and is still there after 4.5 s');
  for (let i = 0; i < 60 * 8; i++) c.update(1 / 60);
  assert.equal(c.sim.count, 0, 'gone after the time is up');
});

test('rocket and missile trails: puffs along the way flown, evenly spaced, never an avalanche, and they fade away', () => {
  const c = core();
  c.setCamera(0, 3, 0);
  c.trail('r1', 'rocket', 0, 2, -10);
  assert.equal(c.sim.count, 0, 'the first call only marks where it is');
  c.trail('r1', 'rocket', 0, 2, -21.7); // 70 m/s for a sixtieth of a second is 1.2 m; here a long hop of 11.7 m
  const ribbons = c.sim.active.filter((p) => p.mode === MODE.streak);
  assert.ok(ribbons.length >= 5 && ribbons.length <= 12, `${ribbons.length} puffs in one hop (no more than a dozen)`);
  const zs = ribbons.map((p) => p.z).sort((a, b) => a - b);
  for (let i = 1; i < zs.length; i++) assert.ok(zs[i] - zs[i - 1] > 0.5 && zs[i] - zs[i - 1] < 4, 'spaced along the way');
  assert.ok(c.sim.active.some((p) => p.mode === MODE.streak && p.l0 > p.s0), 'drawn as a ribbon along the flight');
  const m = core();
  m.trail('m1', 'missile', 0, 90, 0);
  m.trail('m1', 'missile', 0, 86, 0);
  assert.ok(m.sim.count >= 1);
  for (let i = 0; i < 60 * 8; i++) { c.update(1 / 60); m.update(1 / 60); }
  assert.equal(c.sim.count + m.sim.count, 0);
  assert.equal(c.trails.size + m.trails.size, 0, 'the bookkeeping for a finished flight is dropped too');
});

test('the amount of everything shrinks with distance and while the pool fills, and falls to nothing far away', () => {
  const c = core();
  c.setCamera(0, 0, 0);
  assert.equal(c.lodAt(0, 0, 10), 1);
  const mid = c.lodAt(0, 0, 60);
  assert.ok(mid < 1 && mid > 0.4);
  assert.equal(c.lodAt(0, 0, 200), 0);
  for (let i = 0; i < 250; i++) c.sim.spawn({ life: 10 }); // three quarters of the pool
  assert.ok(c.lodAt(0, 0, 10) < 0.6, 'fewer new particles when the pool is crowded');
  const empty = core();
  empty.setCamera(0, 0, 0);
  assert.equal(empty.impact({ x: 0, y: 0, z: -190 }, 'world'), null, 'nothing is made for a hit out of sight');
  assert.equal(empty.sim.count, 0);
});

test('a battle: hundreds of shots, grenades and smoke at once never overrun the pools, and everything ends', () => {
  for (const [name, preset] of Object.entries(QUALITY_PRESETS)) {
    const { particles, decals, density } = preset.fx;
    const c = new FxCore({ particles, decals, density, rnd: mulberry32(21) });
    c.setCamera(0, 3, 0);
    for (let step = 0; step < 60 * 20; step++) {
      if (step % 3 === 0) { // a rifle at 20 shots a second, hitting all kinds of things
        const x = -90 + ((step * 7) % 60);
        const z = -60 - ((step * 3) % 40);
        c.muzzleFlash({ x: 2, y: 1.5, z: -1 }, { x: 0, y: 0, z: -1 }, ARSENAL.ak203);
        c.tracer({ x: 2, y: 1.5, z: -1 }, { x, y: getTerrainHeight(x, z), z }, ARSENAL.ak203);
        c.impact({ x, y: getTerrainHeight(x, z), z }, 'world', { x: 2, y: 1.5, z: -1 }, ARSENAL.ak203);
      }
      if (step % 90 === 0) c.explosion({ x: (step % 180) - 20, y: 0, z: -25 - (step % 50), radius: 8.5, kind: step % 270 === 0 ? 'missile' : 'frag' });
      if (step % 240 === 0) c.smoke({ x: 10, y: 0, z: -20, ms: 9000 });
      if (step % 5 === 0) c.trail('r', 'rocket', 0, 2, -5 - (step % 300) * 0.3);
      c.update(1 / 60);
      assert.ok(c.sim.count <= particles, `${name}: ${c.sim.count} of ${particles}`);
      assert.ok(c.decalSim.count <= decals, `${name}: ${c.decalSim.count} marks of ${decals}`);
    }
    for (let i = 0; i < 60 * 12; i++) c.update(1 / 60);
    assert.equal(c.sim.count, 0, `${name}: particles left over`);
  }
});

test('missile warning rings stand on the ground until the missile lands, and can be cleared early', () => {
  const c = core();
  c.missileMarker({ id: 'm1', x: 10, z: 10, radius: 15, etaMs: 3000 });
  assert.equal(c.overlaySim.count, 2, 'an outer and an inner ring');
  assert.ok(c.overlaySim.active.every((p) => p.mode === MODE.flat));
  c.clearMissileMarkerAt(10.5, 9.5);
  c.update(0.016);
  assert.equal(c.overlaySim.count, 0);
  c.missileMarker({ id: 'm2', x: -30, z: 5, radius: 15, etaMs: 1000 });
  for (let i = 0; i < 60 * 2; i++) c.update(1 / 60);
  assert.equal(c.overlaySim.count, 0, 'they end by themselves');
  assert.equal(c.markers.size, 0);
});

test('colours: sRGB to linear light, with a brightness above white for the glowing things', () => {
  assert.deepEqual(rgb(0, 0, 0), [0, 0, 0]);
  assert.ok(Math.abs(rgb(1, 1, 1)[0] - 1) < 1e-9);
  assert.ok(Math.abs(rgb(0.5, 0.5, 0.5)[1] - 0.214) < 0.002);
  assert.ok(rgb(1, 1, 1, 3)[2] > 2.9);
});

test('every quality preset carries the effect budget, and the heavier tiers get more', () => {
  const { low, medium, high } = QUALITY_PRESETS;
  for (const p of [low, medium, high]) {
    assert.ok(Object.isFrozen(p.fx));
    assert.ok(p.fx.particles >= 100 && p.fx.decals >= 16 && p.fx.density >= 0.4 && p.fx.density <= 1, p.name);
  }
  assert.ok(low.fx.particles < medium.fx.particles && medium.fx.particles < high.fx.particles);
  assert.ok(low.fx.decals < medium.fx.decals && medium.fx.decals < high.fx.decals);
  assert.ok(low.fx.density < medium.fx.density && medium.fx.density < high.fx.density);
});
