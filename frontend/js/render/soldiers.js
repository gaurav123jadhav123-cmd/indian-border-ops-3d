// Soldier models for other players (and for yourself in third-person view).
//
// A soldier is five meshes: the body above the hips, two legs, the arms (built for the weapon in hand, so the hands meet its two
// grips) and the weapon. The geometry of every part is shared between all soldiers wearing the same outfit; only the little
// groups that pose them belong to one player. The pose comes from the stance, how fast the soldier moves, leaning and aiming
// (see soldier/model.js for the shapes and soldier/gait.js for the walking cycle). A soldier that is far away, or not among the
// nearest few in view, is ONE mesh in a fixed stance instead (soldier/proxy.js), see soldier/lod.js.
//
//   group (position, facing)
//    +- frame (the hip joint: height per stance; prone and a fallen soldier tip the whole figure flat)
//    |   +- legs x2 (swing about the hips; the knee bend is baked into five shapes)
//    |   +- torso (leans forward / sideways about the hips)
//    |       +- body mesh
//    |       +- aim (the shoulders; turns up and down with the player's aim)
//    |           +- arms mesh, weapon mesh
//    +- far mesh (the whole soldier in one piece, shown instead of the frame when far away)
import * as THREE from 'three';
import { buildGun, buildGunLod } from './guns/build.js';
import { bounds, toBufferGeometry } from './modelkit.js';
import { gunLodMaterial } from './guns/model.js';
import { CAMO_SIZE, paintCamo } from './soldier/camo.js';
import { AIM_ORIGIN, DEAD_GUN, HIP_X, LEG_FLEX, LIMP_HANDS, OUTFITS, POSES, buildArms, buildLegFrames, buildSoldier, camoAlpha, gunHold } from './soldier/model.js';
import { Gait, flexIndex, gaitShape, hipDrop, legAt } from './soldier/gait.js';
import { GUN_LOD_SIZE, LOD_DEFAULT, lodFor } from './soldier/lod.js';
import { buildProxy, proxyGun } from './soldier/proxy.js';

const ACCENT = { bharat: '#ff9933', opfor: '#f87171' };
const accentFor = (team) => (team === 'bharat' ? ACCENT.bharat : ACCENT.opfor);

const DEAD_VISIBLE_MS = 6000; // a fallen soldier stays on the ground this long
const REST = new THREE.Vector3();
const REST_TURN = new THREE.Quaternion();
const REST_EULER = new THREE.Euler();
const CROUCH_SWITCH = 0.72;   // below this hip height the crouched legs replace the standing ones
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A geometry for soldier data. Its colours carry an alpha: 1 where the camouflage picture shows (cloth), 0 where the part keeps its own colour. */
function soldierGeometry(data) {
  const geo = toBufferGeometry(THREE, data);
  geo.setAttribute('color', new THREE.BufferAttribute(camoAlpha(data), 4));
  return geo;
}

// the standard material multiplies the picture into every part; soldiers want it only where the vertex alpha says cloth
const MAP_FRAGMENT = `
#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef USE_COLOR_ALPHA
		diffuseColor.rgb *= mix( vec3( 1.0 ), sampledDiffuseColor.rgb, vColor.a );
	#else
		diffuseColor *= sampledDiffuseColor;
	#endif
#endif`;

function makeNameTag(doc, text, accent) {
  const canvas = doc?.createElement?.('canvas');
  const ctx = canvas?.getContext?.('2d');
  if (!canvas || !ctx) return null;
  canvas.width = 256;
  canvas.height = 64;
  ctx.fillStyle = 'rgba(8, 12, 18, 0.62)';
  ctx.fillRect(0, 8, 256, 48);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 8, 6, 48);
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 131, 33, 236);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.9, 0.475, 1);
  sprite.renderOrder = 10;
  return { sprite, texture, material };
}

/** A number from a name, so the same player always falls the same way. */
function hashOf(value) {
  let h = 2166136261;
  for (const ch of String(value ?? '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

export class SoldierFactory {
  /**
   * detail: 0 low, 1 medium, 2 high (how round the shapes are); anisotropy for the camouflage picture; lod: { near, far, rigs } the
   * distances and the cap on full soldiers of this quality setting (see soldier/lod.js).
   */
  constructor({ doc = globalThis.document, detail = 1, anisotropy = 4, lod = LOD_DEFAULT } = {}) {
    this.doc = doc;
    this.detail = clamp(detail | 0, 0, 2);
    this.anisotropy = anisotropy;
    this.lodRange = lod;
    this.guns = new Map();      // weapon id -> { geometry, meta, rear, hold }
    this.proxies = new Map();   // outfit id + weapon id + stance -> geometry of the whole soldier in one piece
    this.rigs = new Map();      // outfit id + detail -> shared geometry of one outfit
    this.textures = new Map();  // camouflage name -> picture
    this.materials = new Map(); // camouflage name -> cloth material
    this.mat = {
      gun: gunLodMaterial(),
      shell: new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.22, depthWrite: false })
    };
    this.shellGeo = new THREE.SphereGeometry(1.15, 12, 10);
  }

  /** Builds the shared geometry of these outfits ahead of time, so the first soldier of each does not make the game stutter. */
  prepare(ids = ['bharat', 'opfor']) {
    for (const id of ids) {
      const outfit = this.outfitFor(id);
      this.rigFor(outfit, 0);
      this.proxyFor(outfit, 'sig716', 'stand');
    }
  }

  /** An outfit by id or as given; anything unknown is the OPFOR one. */
  outfitFor(ref) {
    if (ref && typeof ref === 'object') return ref;
    return OUTFITS[ref] ?? OUTFITS.opfor;
  }

  /** The cloth material for a camouflage pattern: the picture times the vertex colours (cloth is white, everything else points at a white patch of the picture). */
  clothFor(camo) {
    let material = this.materials.get(camo);
    if (material) return material;
    const bytes = paintCamo(camo, CAMO_SIZE);
    const texture = new THREE.DataTexture(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), CAMO_SIZE, CAMO_SIZE, THREE.RGBAFormat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter; // crisp digital blotches up close
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = this.anisotropy;
    texture.needsUpdate = true;
    material = new THREE.MeshStandardMaterial({ map: texture, vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.55 });
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', MAP_FRAGMENT);
    };
    material.customProgramCacheKey = () => 'soldier-camo';
    this.textures.set(camo, texture);
    this.materials.set(camo, material);
    return material;
  }

  /**
   * The whole soldier in one piece (body, legs, arms, weapon) in one stance, for soldiers that are far away: built once per outfit,
   * weapon and stance. Null for an unknown weapon.
   */
  proxyFor(outfit, weaponId, stance) {
    const key = `${outfit.id}:${weaponId}:${stance}`;
    let geometry = this.proxies.get(key);
    if (geometry !== undefined) return geometry;
    const entry = this.gunFor(weaponId, 0);
    const gun = entry ? proxyGun(weaponId) : null;
    if (entry && gun) {
      const data = buildProxy(outfit, stance, entry.hold, gun.all);
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(data.color, 4)); // r, g, b and the camouflage alpha
      geometry.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
    } else {
      geometry = null;
    }
    this.proxies.set(key, geometry);
    return geometry;
  }

  /** The shared geometry of one outfit at a distance level (0 near, 1 middle: one detail step lower). */
  rigFor(outfit, level = 0) {
    const detail = Math.max(0, this.detail - level);
    const key = `${outfit.id}:${detail}`;
    let rig = this.rigs.get(key);
    if (rig) return rig;
    const opts = { detail, useMap: true };
    const base = buildSoldier(outfit, opts);
    rig = {
      outfit,
      detail,
      cloth: this.clothFor(outfit.camo),
      body: soldierGeometry(base.body),
      stand: [buildLegFrames(outfit, -1, opts).map(soldierGeometry), buildLegFrames(outfit, 1, opts).map(soldierGeometry)],
      crouch: base.legs.crouch.map(soldierGeometry),
      arms: new Map()
    };
    this.rigs.set(key, rig);
    return rig;
  }

  /** The arms of a dead soldier: hanging along the body (built once per rig). */
  limpArmsFor(rig) {
    rig.limp ??= soldierGeometry(buildArms(rig.outfit, LIMP_HANDS.right, LIMP_HANDS.left, { detail: rig.detail, useMap: true }));
    return rig.limp;
  }

  /** The arms of an outfit holding a weapon (built once per weapon). */
  armsFor(rig, weaponId, hold) {
    let geometry = rig.arms.get(weaponId);
    if (!geometry) {
      geometry = soldierGeometry(buildArms(rig.outfit, hold.right, hold.left, { detail: rig.detail, useMap: true }));
      rig.arms.set(weaponId, geometry);
    }
    return geometry;
  }

  /**
   * The shared geometry of a weapon for other soldiers (a single mesh with the finishes baked into vertex colours), or null.
   * level 0 is the full model, 1 and 2 leave out the small parts and use blocks instead of rounded shapes.
   */
  gunFor(weaponId, level = 0) {
    const key = `${weaponId}:${level}`;
    if (this.guns.has(key)) return this.guns.get(key);
    const full = buildGun(weaponId);
    let entry = null;
    if (full) {
      const rear = bounds(full.all).max[2];
      const data = level <= 0 ? full.all : buildGunLod(weaponId, GUN_LOD_SIZE[Math.min(2, level)]).all;
      entry = { geometry: toBufferGeometry(THREE, data), meta: full.meta, rear, hold: gunHold(weaponId, full.meta, rear) };
    }
    this.guns.set(key, entry);
    return entry;
  }

  /** team: 'bharat' draws the Indian outfit, anything else the opposing force's. `outfit` picks another one. */
  create(team, callsign, { nameTag = false, outfit = null } = {}) {
    const wear = outfit ? this.outfitFor(outfit) : team === 'bharat' ? OUTFITS.bharat : OUTFITS.opfor;
    return new SoldierView(this, team, callsign, nameTag, wear);
  }

  dispose() {
    for (const rig of this.rigs.values()) {
      rig.body.dispose();
      for (const side of rig.stand) for (const g of side) g.dispose();
      for (const g of rig.crouch) g.dispose();
      for (const g of rig.arms.values()) g.dispose();
      rig.limp?.dispose();
    }
    this.rigs.clear();
    for (const g of this.proxies.values()) g?.dispose();
    this.proxies.clear();
    for (const e of this.guns.values()) e?.geometry.dispose();
    this.guns.clear();
    for (const t of this.textures.values()) t.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.textures.clear();
    this.materials.clear();
    this.mat.gun.dispose();
    this.mat.shell.dispose();
    this.shellGeo.dispose();
  }
}

export class SoldierView {
  constructor(factory, team, callsign, nameTag, outfit) {
    this.factory = factory;
    this.team = team;
    this.outfit = outfit;
    this.lod = 0;
    const rig = factory.rigFor(outfit, 0);
    this.rig = rig;
    this.seed = (hashOf(callsign) % 628) / 100; // so soldiers do not breathe and step in unison

    this.group = new THREE.Group();
    this.frame = new THREE.Group();
    this.torso = new THREE.Group();
    this.torso.rotation.order = 'ZXY'; // sideways lean outside, forward bend inside
    this.aim = new THREE.Group();
    this.aim.position.set(AIM_ORIGIN[0], AIM_ORIGIN[1], AIM_ORIGIN[2]);
    this.group.add(this.frame);
    this.frame.add(this.torso);
    this.torso.add(this.aim);

    const mesh = (geometry, material, shadow = true) => {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = shadow;
      m.receiveShadow = true;
      return m;
    };
    this.bodyMesh = mesh(rig.body, rig.cloth);
    this.torso.add(this.bodyMesh);
    this.legs = [mesh(rig.stand[0][0], rig.cloth), mesh(rig.stand[1][0], rig.cloth)];
    this.legs[0].position.set(-HIP_X, 0, 0);
    this.legs[1].position.set(HIP_X, 0, 0);
    this.frame.add(this.legs[0], this.legs[1]);
    this.legMode = 'stand';

    // the weapon is held in front and follows the soldier's aim up and down; the arms reach from the shoulders to its two grips
    const none = new THREE.BufferGeometry();
    this.arms = mesh(none, rig.cloth);
    this.gun = mesh(none, factory.mat.gun, false);
    this.aim.add(this.arms, this.gun);
    this.weaponId = null;
    this.setWeapon('sig716');

    // the far version: the whole soldier as one mesh, in the stance it is in (shown instead of the frame above)
    this.far = mesh(new THREE.BufferGeometry(), rig.cloth, false);
    this.far.visible = false;
    this.far.userData.stance = null;
    this.group.add(this.far);

    this.shell = new THREE.Mesh(factory.shellGeo, factory.mat.shell);
    this.shell.visible = false;
    this.group.add(this.shell);

    this.tag = null;
    if (nameTag) {
      this.tag = makeNameTag(factory.doc, callsign, accentFor(team));
      if (this.tag) this.group.add(this.tag.sprite);
    }

    // animation state
    this.gait = new Gait(this.seed);
    this.cur = { ...POSES.stand };
    this.sprint = 0;
    this.lastT = null;
    this.alive = null;
    this.deadAt = 0;
    this.fallSign = 1;
    this.limp = false; // dead: the arms hang and the weapon has been dropped
  }

  /** Hold this weapon (an id of the arsenal). Unknown ids keep the current one. */
  setWeapon(weaponId) {
    if (!weaponId || weaponId === this.weaponId) return;
    if (!this.factory.gunFor(weaponId, 0)) return;
    this.weaponId = weaponId;
    this.applyWeapon();
  }

  /** Puts the weapon in hand and builds the arms for it, in the shapes of the current distance level (the far soldier takes it when drawn). */
  applyWeapon() {
    if (this.lod >= 2) {
      this.far.userData.stance = null;
      return;
    }
    if (this.limp) { // dead: the arms hang, the weapon lies on the ground
      this.arms.geometry = this.factory.limpArmsFor(this.rig);
      return;
    }
    const factory = this.factory;
    const entry = factory.gunFor(this.weaponId, Math.min(2, this.lod + (factory.detail === 0 ? 1 : 0)));
    if (!entry) return;
    this.gun.geometry = entry.geometry;
    this.gun.position.set(entry.hold.pos[0], entry.hold.pos[1], entry.hold.pos[2]);
    this.gun.rotation.y = entry.hold.yaw;
    this.arms.geometry = factory.armsFor(this.rig, this.weaponId, entry.hold);
  }

  /** 0 near, 1 middle distance (simpler shapes, no shadow), 2 far: the whole soldier as one mesh in a fixed stance. */
  setLod(level) {
    if (level === this.lod) return;
    this.lod = level;
    const far = level >= 2;
    this.frame.visible = !far;
    this.far.visible = far;
    this.gun.visible = !(far && this.limp); // a dropped weapon is not in the frame: the far soldier carries his own
    if (far) {
      this.far.userData.stance = null; // picks its shape on the next frame
      return;
    }
    this.rig = this.factory.rigFor(this.outfit, level);
    this.bodyMesh.geometry = this.rig.body;
    const shadow = level === 0;
    this.bodyMesh.castShadow = shadow;
    this.legs[0].castShadow = shadow;
    this.legs[1].castShadow = shadow;
    this.arms.castShadow = shadow;
    this.applyWeapon();
  }

  /** Where the muzzle of his weapon is in the world (for the flash and the tracer), or null when it is not drawn in detail. */
  muzzleWorld(out = new THREE.Vector3()) {
    if (this.limp || this.lod >= 2 || !this.group.visible) return null;
    const entry = this.factory.gunFor(this.weaponId, 0);
    if (!entry) return null;
    this.group.updateMatrixWorld(true);
    const m = entry.meta.muzzle;
    out.set(m[0], m[1], m[2]);
    return this.gun.localToWorld(out);
  }

  /** The soldier dies: the arms go limp and the weapon leaves the hands (it falls to the ground beside him, see restGun). */
  dropWeapon() {
    if (this.limp) return;
    this.limp = true;
    this.group.attach(this.gun); // keeps it where it is in the world for now
    this.gun.visible = this.lod < 2; // the far soldier has his own weapon on the ground
    if (this.lod < 2) this.arms.geometry = this.factory.limpArmsFor(this.rig);
  }

  /** The soldier is alive again (a new life): the weapon is back in his hands. */
  pickUpWeapon() {
    if (!this.limp) return;
    this.limp = false;
    this.aim.add(this.gun);
    this.gun.rotation.set(0, 0, 0);
    this.gun.visible = true;
    this.far.userData.stance = null;
    if (this.lod < 2) this.applyWeapon();
  }

  /** While he lies there the dropped weapon settles on the ground beside him. */
  restGun(stance, k) {
    const rest = DEAD_GUN[stance];
    if (!rest) return;
    this.gun.position.lerp(REST.set(rest.pos[0], rest.pos[1], rest.pos[2]), k);
    this.gun.quaternion.slerp(REST_TURN.setFromEuler(REST_EULER.set(0, rest.yaw, rest.roll, 'XYZ')), k);
  }

  /** The far soldier: the right one-piece shape for the stance and weapon, and the animation state follows so the near model takes over without a jump. */
  poseFar(stance, target) {
    const cur = this.cur;
    for (const key of ['hipY', 'hipZ', 'frame', 'torso', 'tagY', 'shell']) cur[key] = target[key];
    this.legMode = target.legs === 'crouch' ? 'crouch' : 'stand';
    if (this.far.userData.stance === stance && this.far.userData.weapon === this.weaponId) return;
    const geometry = this.factory.proxyFor(this.outfit, this.weaponId, stance);
    if (geometry) this.far.geometry = geometry;
    this.far.userData.stance = stance;
    this.far.userData.weapon = this.weaponId;
  }

  /**
   * pose: { x, y, z, yaw, pitch }  data: public player info from the snapshot ({ alive, stance, lean, sprint, prot, weapon, id }).
   * `now` is the time in milliseconds (it drives the walking cycle and the fall); `dist` how far the camera is (metres), which
   * picks the level of detail; `rig: false` says this soldier is not among the nearest in view and gets the far (one-piece) shape.
   */
  apply(pose, data, { showTag = true, now = null, dist = null, rig = true } = {}) {
    const t = now ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dt = this.lastT == null ? 1 / 60 : clamp((t - this.lastT) / 1000, 0, 0.1);
    this.lastT = t;
    const alive = !!data.alive;

    // dying: tip over, lie there a while, then disappear
    if (!alive) {
      if (this.alive !== false) {
        const first = this.alive === null; // a soldier that is already down when first seen is not shown again
        this.alive = false;
        this.deadAt = first ? t - DEAD_VISIBLE_MS - 1 : t;
        this.fallSign = hashOf(data.id) % 2 ? 1 : -1;
        this.dropWeapon();
      }
    } else if (this.alive === false || this.alive === null) {
      this.alive = true;
      this.gait = new Gait(this.seed);
      this.cur = { ...(POSES[data.stance] ?? POSES.stand) };
      this.pickUpWeapon();
    }
    const sinceDeath = alive ? 0 : t - this.deadAt;
    if (!alive && sinceDeath > DEAD_VISIBLE_MS) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    if (dist !== null) this.setLod(rig ? lodFor(dist, this.lod, this.factory.lodRange) : 2);
    if (data.weapon) this.setWeapon(data.weapon);
    this.group.position.set(pose.x, pose.y, pose.z);
    this.group.rotation.y = pose.yaw;

    // a fallen soldier drops into a lying pose (face down or on the back) a little more slowly than a stance change
    const stance = !alive ? (this.fallSign > 0 ? 'supine' : 'fallen') : POSES[data.stance] ? data.stance : 'stand';
    const target = POSES[stance];
    if (this.lod >= 2) this.poseFar(stance, target);
    else this.animate(pose, data, { alive, stance, target, dt, t });
    const cur = this.cur;

    this.shell.visible = !!data.prot && alive;
    this.shell.position.y = cur.shell;
    this.shell.scale.setScalar(Math.max(0.6, cur.shell));
    if (this.tag) {
      this.tag.sprite.visible = showTag && alive;
      this.tag.sprite.position.y = cur.tagY;
    }
  }

  /** The near model: blend to the stance, walking cycle, leaning, aiming. */
  animate(pose, data, { alive, stance, target, dt, t }) {
    const cur = this.cur;
    const k = 1 - Math.exp(-dt * (alive ? 16 : 7));
    for (const key of ['hipY', 'hipZ', 'frame', 'torso', 'tagY', 'shell']) cur[key] += (target[key] - cur[key]) * k;

    // walking cycle
    const speed = alive ? this.gait.update(pose.x, pose.z, t, pose.yaw) : 0;
    const shape = gaitShape(speed);
    const stanceHip = stance === 'stand' ? 1 : stance === 'crouch' ? 0.35 : 0.2;
    const hipAmp = shape.hip * stanceHip;

    // which legs: crouched ones once the hips are low, standing ones again as they rise (or the body tips flat)
    if (target.legs === 'crouch' && cur.hipY < CROUCH_SWITCH) this.legMode = 'crouch';
    else if (target.legs !== 'crouch' && (cur.hipY > 0.6 || cur.frame < -0.4)) this.legMode = 'stand';
    const phase = this.gait.phase;
    for (let i = 0; i < 2; i++) {
      const leg = legAt(phase + (i ? Math.PI : 0), { ...shape, hip: hipAmp, knee: shape.knee * (stance === 'stand' ? 1 : 0) });
      if (this.legMode === 'crouch') {
        this.legs[i].geometry = this.rig.crouch[i];
        this.legs[i].rotation.x = leg.hip * 0.8;
      } else {
        this.legs[i].geometry = this.rig.stand[i][flexIndex(leg.flex, LEG_FLEX)];
        this.legs[i].rotation.x = leg.hip;
      }
    }

    // the hips: height (dropping a little as the legs spread, so the planted foot stays down), and a sway to the side when leaning
    const lean = clamp(data.lean || 0, -1, 1) * (stance === 'stand' || stance === 'crouch' ? 1 : 0);
    const spread = this.legMode === 'stand' && stance === 'stand' ? Math.max(0, hipDrop(hipAmp * Math.abs(Math.sin(phase)))) : 0;
    this.frame.position.set(lean * 0.15, cur.hipY - spread, cur.hipZ);
    this.frame.rotation.x = cur.frame;

    // the body: forward lean when running, sideways lean about the hips, a little breathing, following the aim up and down
    const running = data.sprint ? 1 : 0;
    this.sprint += (running * (speed > 2.5 ? 1 : 0) - this.sprint) * (1 - Math.exp(-dt * 9));
    const breath = Math.sin(t * 0.0017 + this.seed) * 0.008;
    const torsoX = cur.torso + (stance === 'stand' ? shape.lean : 0) + pose.pitch * 0.3 + breath;
    this.torso.rotation.set(torsoX, 0, -lean * 0.42);
    // the aim group turns with the player's look direction: take away what the body already tips, drop the muzzle when sprinting
    if (alive) {
      this.aim.rotation.x = pose.pitch - cur.frame - torsoX - 0.55 * this.sprint;
    } else {
      this.aim.rotation.x = 0; // limp arms go with the body
      this.restGun(stance, k);
    }
  }

  setVisible(on) {
    this.group.visible = !!on;
  }

  dispose() {
    if (this.tag) {
      this.tag.texture.dispose();
      this.tag.material.dispose();
      this.tag = null;
    }
  }
}
