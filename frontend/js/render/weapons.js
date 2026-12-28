// The weapon you hold in first person (attached to the camera): the real model from guns/, two gloved hands, and its little
// animations: walking sway, sprint pose, aiming down the sights (the rear sight or optic is moved to the middle of the view),
// recoil, reload (the supporting hand drops to the magazine) and weapon raise.
import * as THREE from 'three';
import { createGunModel, createHands } from './guns/model.js';

const EYE_RELIEF = 0.34;     // how far in front of the camera the sights sit when aiming
const HIP = { x: 0.17, y: -0.2, z: -0.36 }; // where the trigger of a rifle sits at the hip
const HIP_BY_ID = {
  pistol9mm: { x: 0.1, y: -0.11, z: -0.34 },
  carlGustaf: { x: 0.09, y: -0.15, z: -0.2 },
  vidhwansak: { x: 0.19, y: -0.22, z: -0.4 },
  negev: { x: 0.18, y: -0.21, z: -0.38 }
};
const FALLBACK_MUZZLE = { x: 0.22, y: -0.17, z: -0.85 };

// how big the flash on the weapon in your hands is, by weapon category
const FLASH_SCALE = { sidearm: 0.75, smg: 0.85, assault: 1, lmg: 1.25, sniper: 1.5, launcher: 2.4 };

export class ViewModel {
  constructor({ camera, effects = null }) {
    this.camera = camera;
    this.effects = effects;
    this.flashCtl = null;
    this.holder = new THREE.Group(); // moves/rotates for the animations
    camera.add(this.holder);
    this.model = null;
    this.hands = null;
    this.meta = null;
    this.own = [];
    this.weaponId = null;
    this.time = 0;
    this.kick = 0;
    this.equip = 1;        // 0 = just switched (lowered), 1 = raised
    this.flashLeft = 0;
    this.ads = 0;          // 0..1 smoothed
    this.sprint = 0;       // 0..1 smoothed
    this.visible = true;
    this.flash = null;
  }

  /** `colorHex` is kept for callers that pass the catalogue colour; the models carry their own real finishes. */
  setWeapon(weaponId) {
    if (weaponId === this.weaponId) return;
    this.clearModel();
    this.weaponId = weaponId;
    if (!weaponId) return;
    const model = createGunModel(weaponId, this.own);
    if (!model) return;
    this.model = model;
    this.meta = model.userData.meta;
    this.holder.add(model);
    this.hands = createHands(weaponId, this.own);
    if (this.hands) model.add(this.hands.right, this.hands.left);
    this.flash = this.buildFlash();
    model.add(this.flash);
    this.equip = 0;
  }

  /** A muzzle flash: a hot core and a star of spikes, additive, at the muzzle. Hidden until a shot. */
  buildFlash() {
    if (this.effects) { // the flash of the effects system: pictures from its sheet, glowing, with two flames along the barrel
      this.flashCtl = this.effects.createFlash(this.own);
      const m = this.meta?.muzzle ?? [0, 0, -0.6];
      this.flashCtl.group.position.set(m[0], m[1], m[2]);
      return this.flashCtl.group;
    }
    const group = new THREE.Group();
    group.name = 'muzzleFlash';
    const own = (o) => { this.own.push(o); return o; };
    const mat = own(new THREE.MeshBasicMaterial({ color: 0xffc766, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
    const core = own(new THREE.MeshBasicMaterial({ color: 0xfff4d6, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
    const spike = own(new THREE.ConeGeometry(0.012, 0.16, 5, 1, true));
    spike.rotateX(-Math.PI / 2); // points to -z
    spike.translate(0, 0, -0.08);
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(spike, mat);
      m.rotation.z = (i / 5) * Math.PI * 2;
      m.rotation.y = (i % 2 ? 0.16 : -0.16);
      group.add(m);
    }
    const ball = new THREE.Mesh(own(new THREE.SphereGeometry(0.028, 8, 6)), core);
    ball.position.z = -0.02;
    group.add(ball);
    const m = this.meta?.muzzle ?? [0, 0, -0.6];
    group.position.set(m[0], m[1], m[2]);
    group.visible = false;
    return group;
  }

  clearModel() {
    if (this.model) this.holder.remove(this.model);
    for (const o of this.own) o.dispose?.();
    this.own.length = 0;
    this.model = null;
    this.hands = null;
    this.meta = null;
    this.flash = null;
    this.flashCtl = null;
    this.weaponId = null;
  }

  /** One shot: flash and kick back. */
  fire(recoil = 0.02, weapon = null) {
    this.kick = Math.min(1, this.kick + 0.22 + recoil * 5);
    this.flashLeft = 0.055;
    if (this.flashCtl) this.flashCtl.flash((FLASH_SCALE[weapon?.category] ?? 1) * (0.85 + Math.random() * 0.3), Math.random() * Math.PI * 2);
  }

  /** Where spent casings leave the weapon: the ejection port (world position) and the way they fly (unit vector), or null. */
  ejectWorld(pos = new THREE.Vector3(), dir = new THREE.Vector3()) {
    if (!this.model || !this.meta) return null;
    this.camera.updateMatrixWorld(true);
    const e = this.meta.eject ?? [0.03, 0.02, 0];
    pos.set(e[0], e[1], e[2]);
    this.model.localToWorld(pos);
    dir.set(0.85, 0.5, 0.3).transformDirection(this.model.matrixWorld); // out of the right side, up and a little back
    return { pos, dir };
  }

  /** Where the muzzle is in world coordinates (for tracers), or null without a model. */
  muzzleWorld(out = new THREE.Vector3()) {
    if (!this.model || !this.meta) return null;
    this.camera.updateMatrixWorld(true);
    out.set(this.meta.muzzle[0], this.meta.muzzle[1], this.meta.muzzle[2]);
    return this.model.localToWorld(out);
  }

  /**
   * dt in seconds. s: { ads, sprinting, moving, reload (0..1 or null), hidden }
   */
  update(dt, s) {
    if (!this.model) return;
    this.time += dt;
    const k = (rate) => 1 - Math.exp(-dt * rate);
    this.ads += ((s.ads ? 1 : 0) - this.ads) * k(14);
    this.sprint += ((s.sprinting && !s.ads ? 1 : 0) - this.sprint) * k(9);
    this.equip = Math.min(1, this.equip + dt * 4.5);
    this.kick = Math.max(0, this.kick - dt * 8);
    this.flashLeft = Math.max(0, this.flashLeft - dt * (this.effects?.timeScale ?? 1)); // (the pictures freeze the effects, and the flash with them)

    if (this.flash) {
      this.flash.visible = this.flashLeft > 0;
      if (this.flash.visible && !this.flashCtl) { // the plain flash (no effects system): it flickers
        this.flash.scale.setScalar(0.7 + Math.random() * 0.7);
        this.flash.rotation.z = Math.random() * Math.PI;
      }
    }

    const sway = s.moving ? 1 : 0;
    const bobSpeed = s.sprinting ? 12 : 8;
    const bobAmt = (1 - this.ads) * sway * (s.sprinting ? 1.6 : 1);
    const bobX = Math.sin(this.time * bobSpeed * 0.5) * 0.008 * bobAmt;
    const bobY = Math.abs(Math.cos(this.time * bobSpeed * 0.5)) * 0.007 * bobAmt;
    const breathe = Math.sin(this.time * 1.6) * 0.0012 * (1 - this.ads * 0.6);

    const reload = s.reload == null ? 0 : Math.sin(Math.min(1, Math.max(0, s.reload)) * Math.PI);
    const raise = 1 - this.equip;
    if (this.hands) {
      // the supporting hand lets go and drops to the magazine while reloading
      this.hands.left.position.set(0, -0.07 * reload, 0.12 * reload);
      this.hands.left.rotation.x = 0.25 * reload;
    }

    const hip = HIP_BY_ID[this.weaponId] ?? HIP;
    const sight = this.meta?.sight ?? [0, 0.07, 0.12];
    const ads = { x: -sight[0], y: -sight[1], z: -(this.meta?.eyeRelief ?? EYE_RELIEF) - sight[2] };
    const a = this.ads;
    this.holder.position.set(
      hip.x + (ads.x - hip.x) * a + bobX - this.sprint * 0.1,
      hip.y + (ads.y - hip.y) * a + bobY + breathe - reload * 0.1 - raise * 0.35 - this.sprint * 0.05,
      hip.z + (ads.z - hip.z) * a + this.kick * 0.045
    );
    this.holder.rotation.set(
      this.kick * 0.055 - reload * 0.5 - raise * 0.5 - this.sprint * 0.35,
      this.sprint * 0.55,
      reload * 0.2
    );
    this.holder.visible = this.visible && !s.hidden;
  }

  dispose() {
    this.clearModel();
    this.camera.remove(this.holder);
  }
}
