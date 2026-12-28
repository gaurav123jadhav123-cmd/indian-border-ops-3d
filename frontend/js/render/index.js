// The 3D side of the game behind one small interface. The game logic (game/Game.js) never touches
// the 3D engine directly: it hands this object a description of the current frame.
//
// frame = {
//   now, state (GameState), view: 'first' | 'third' | 'drone', alive,
//   pose: { x, y, z, yaw, pitch, lean, stance, ads, sprinting, moving },
//   kick, weapon (arsenal entry or null), reload (0..1 or null),
//   drone: null | { id, mode, yaw, pitch, pos: {x, y, z} },
//   teamMode, myTeam
// }
import * as THREE from 'three';
import { createStage } from './scene.js';
import { buildWorld } from './world.js';
import { SoldierFactory } from './soldiers.js';
import { EntityRenderer } from './entities.js';
import { Effects } from './effects.js';
import { CameraRig } from './camera.js';
import { ViewModel } from './weapons.js';
import { AdaptiveScale, FpsMeter } from './quality.js';
import { LOD_DEFAULT, chooseRigs } from './soldier/lod.js';

const NAME_TAG_RANGE = 90;

export function createRenderer({ canvas, doc = globalThis.document, quality, width, height, devicePixelRatio }) {
  const stage = createStage({ canvas, quality, width, height, devicePixelRatio });
  const world = buildWorld({ scene: stage.scene, quality, renderer: stage.renderer });
  const soldierLod = quality.soldierLod ?? LOD_DEFAULT;
  const factory = new SoldierFactory({ doc, detail: quality.soldierDetail ?? 1, anisotropy: quality.anisotropy, lod: soldierLod });
  const effects = new Effects({ scene: stage.scene, camera: stage.camera, renderer: stage.renderer, quality, maxFx: quality.maxFx });
  const entities = new EntityRenderer({ scene: stage.scene, effects });
  const rig = new CameraRig({ camera: stage.camera, effects });
  const viewModel = new ViewModel({ camera: stage.camera, effects });
  const adaptive = new AdaptiveScale();
  const fpsMeter = new FpsMeter();

  // Compile every shader of the world now, while the match is loading, instead of one at a time the first time something comes
  // into view (that shows up as a stutter, worst on phones).
  // A soldier (uniform and weapon materials) is put into the scene for the moment so its shaders are compiled too.
  try {
    factory.prepare();
    const warm = factory.create('bharat', '', { nameTag: false });
    stage.scene.add(warm.group);
    stage.renderer.compile(stage.scene, stage.camera);
    stage.scene.remove(warm.group);
    warm.dispose();
  } catch (err) {
    console.warn('render: shaders could not be compiled ahead of time', err);
  }

  const views = new Map(); // player id -> SoldierView
  let selfView = null;
  let selfTeam = null;
  const muzzle = new THREE.Vector3();
  const eject = { pos: new THREE.Vector3(), dir: new THREE.Vector3() };

  // what the camera sees, to pick which soldiers get the full models
  const viewProjection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const bubble = new THREE.Sphere();
  function updateFrustum() {
    const cam = stage.camera;
    cam.updateMatrixWorld();
    viewProjection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse.copy(cam.matrixWorld).invert());
    frustum.setFromProjectionMatrix(viewProjection);
  }

  function syncSoldiers(f) {
    const { state } = f;
    const seen = new Set();
    const list = [];
    updateFrustum();
    for (const entry of state.others()) {
      const data = entry.data;
      seen.add(data.id);
      const pose = entry.interp.sample(f.now);
      if (!pose) continue;
      let view = views.get(data.id);
      if (!view) {
        view = factory.create(data.team, data.callsign, { nameTag: quality.nameTags && f.teamMode });
        stage.scene.add(view.group);
        views.set(data.id, view);
      }
      const dist = Math.hypot(pose.x - rig.position.x, pose.y - rig.position.y, pose.z - rig.position.z);
      bubble.center.set(pose.x, pose.y + 0.9, pose.z);
      bubble.radius = 1.8;
      list.push({ id: data.id, view, data, pose, dist, rig: view.lod < 2, visible: frustum.intersectsSphere(bubble) });
    }
    // only the nearest few soldiers in view get the full models, the others are the cheap one-piece soldiers
    const detailed = chooseRigs(list.filter((e) => e.visible), soldierLod.rigs);
    for (const e of list) {
      const near = Math.hypot(e.pose.x - rig.position.x, e.pose.z - rig.position.z) < NAME_TAG_RANGE;
      e.view.apply(e.pose, e.data, { showTag: f.teamMode && e.data.team === f.myTeam && near, now: f.now, dist: e.dist, rig: detailed.has(e.id) });
    }
    for (const [id, view] of views) {
      if (!seen.has(id)) {
        stage.scene.remove(view.group);
        view.dispose();
        views.delete(id);
      }
    }

    // yourself, only visible in third-person view
    const showSelf = f.view === 'third' && f.alive;
    if (showSelf) {
      const team = f.teamMode ? f.myTeam : 'bharat';
      if (!selfView || selfTeam !== team) {
        if (selfView) {
          stage.scene.remove(selfView.group);
          selfView.dispose();
        }
        selfView = factory.create(team, '', { nameTag: false });
        selfTeam = team;
        stage.scene.add(selfView.group);
      }
      const me = state.myPublic();
      selfView.apply(f.pose, { alive: true, stance: f.pose.stance, lean: f.pose.lean, sprint: f.pose.sprinting, prot: !!me?.prot, weapon: f.weapon?.id }, { showTag: false, now: f.now });
    } else if (selfView) {
      selfView.setVisible(false);
    }
  }

  return {
    stage,
    effects,
    resize: (w, h) => stage.resize(w, h),

    get fps() {
      return fpsMeter.fps;
    },
    get scale() {
      return adaptive.scale;
    },

    /** Where the muzzle of the weapon in your hands is, in world coordinates (for tracers). */
    muzzleWorld() {
      const m = viewModel.muzzleWorld(muzzle);
      if (m) return { x: m.x, y: m.y, z: m.z };
      stage.camera.updateMatrixWorld();
      muzzle.set(0.22, -0.17, -0.85);
      stage.camera.localToWorld(muzzle);
      return { x: muzzle.x, y: muzzle.y, z: muzzle.z };
    },

    /** Camera position of the last frame. */
    cameraPosition: () => rig.position,

    /**
     * Where the muzzle of a soldier's weapon is: the soldier of player `id`, or yourself in third person when `id` is null.
     * { x, y, z }, or null when there is no detailed model to ask (far soldiers, the dead).
     */
    muzzleOf(id) {
      const view = id == null ? selfView : views.get(id);
      const m = view?.muzzleWorld(muzzle);
      return m ? { x: m.x, y: m.y, z: m.z } : null;
    },

    /** The ejection port of the weapon in your hands and the way spent casings leave it: { pos, dir } (world), or null. */
    ejection() {
      const e = viewModel.ejectWorld(eject.pos, eject.dir);
      return e ? { pos: { x: e.pos.x, y: e.pos.y, z: e.pos.z }, dir: { x: e.dir.x, y: e.dir.y, z: e.dir.z } } : null;
    },

    /** A shot fired by you: flash and kick on the weapon model. */
    fire(recoil, weapon = null) {
      viewModel.fire(recoil, weapon);
    },

    render(f, dtSec) {
      const dt = Math.min(0.1, Math.max(0, dtSec));
      const cam = rig.update(dt, f);
      world.follow(cam.x, cam.y, cam.z);
      if (quality.shadows) stage.followSun(f.pose.x, f.pose.y, f.pose.z);

      syncSoldiers(f);
      entities.sync(f.state, f.now, { hideDroneId: f.drone && f.drone.mode === 'fpv' ? f.drone.id : null });
      entities.update(dt);
      effects.update(dt);

      if (f.weapon) viewModel.setWeapon(f.weapon.id);
      else viewModel.setWeapon(null);
      const scoped = !!(f.weapon && f.pose.ads && f.weapon.adsFov <= 26 && f.view === 'first');
      viewModel.update(dt, {
        ads: f.pose.ads,
        sprinting: f.pose.sprinting,
        moving: f.pose.moving,
        reload: f.reload,
        hidden: f.view !== 'first' || !f.alive || scoped
      });

      fpsMeter.sample(dt * 1000);
      const before = adaptive.scale;
      if (!globalThis.__BOP_NO_ADAPT__) adaptive.sample(dt * 1000); // the switch is for screenshot runs on a slow software renderer
      if (adaptive.scale !== before) stage.setScale(adaptive.scale);

      stage.render();
    },

    dispose() {
      viewModel.dispose();
      effects.dispose();
      entities.dispose();
      for (const view of views.values()) {
        stage.scene.remove(view.group);
        view.dispose();
      }
      views.clear();
      if (selfView) {
        stage.scene.remove(selfView.group);
        selfView.dispose();
        selfView = null;
      }
      factory.dispose();
      world.dispose();
      stage.dispose();
    }
  };
}
