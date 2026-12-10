const { getTerrainHeight, MAP_HALF_SIZE } = require('./terrainHeight');
const { WEAPON_STATS, traceShot, computeDistanceDamage, applyDamage } = require('./ballistics');

// Center-Map Armed Tactical Buggy with 360-degree Unlimited-Ammo Heavy Turret
// Barrel only begins heating up after 200 rounds fired!
class BuggyManager {
  constructor() {
    const startX = 0;
    const startZ = 10;
    this.buggy = {
      id: 'center_buggy',
      x: startX,
      y: getTerrainHeight(startX, startZ),
      z: startZ,
      yaw: 0,
      speed: 0,
      driverId: null,
      driverCallsign: null,
      turretYaw: 0,
      turretPitch: 0,
      shotsFired: 0,      // Heat starts ONLY after 200 shots!
      heat: 0,            // 0..100
      overheated: false,
      lastShotAt: 0,
      lastFiredAt: 0
    };
  }

  tryEnter(player) {
    if (!player || !player.alive) return false;
    if (this.buggy.driverId && this.buggy.driverId !== player.id) return false;
    const dist = Math.hypot(player.x - this.buggy.x, player.z - this.buggy.z);
    if (dist > 5.5) return false;

    this.buggy.driverId = player.id;
    this.buggy.driverCallsign = player.callsign;
    player.inBuggy = true;
    return true;
  }

  exit(player) {
    if (!player || this.buggy.driverId !== player.id) return false;
    this.buggy.driverId = null;
    this.buggy.driverCallsign = null;
    this.buggy.speed = 0;
    player.inBuggy = false;
    player.x = this.buggy.x + Math.cos(this.buggy.yaw) * 2.6;
    player.z = this.buggy.z - Math.sin(this.buggy.yaw) * 2.6;
    player.y = getTerrainHeight(player.x, player.z);
    return true;
  }

  control(player, input) {
    if (!player || this.buggy.driverId !== player.id) return;
    if (typeof input.turretYaw === 'number') this.buggy.turretYaw = input.turretYaw;
    if (typeof input.turretPitch === 'number') {
      this.buggy.turretPitch = Math.max(-0.5, Math.min(0.85, input.turretPitch));
    }

    const accel = (input.forward ? 1 : 0) - (input.backward ? 0.65 : 0);
    if (accel !== 0) {
      this.buggy.speed = Math.max(-9, Math.min(18, this.buggy.speed + accel * 0.85));
    } else {
      this.buggy.speed *= 0.92;
      if (Math.abs(this.buggy.speed) < 0.08) this.buggy.speed = 0;
    }

    const steer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    if (Math.abs(this.buggy.speed) > 0.3 && steer !== 0) {
      const dirSign = this.buggy.speed >= 0 ? 1 : -1;
      this.buggy.yaw += steer * 0.048 * dirSign;
    }
  }

  fireTurret(player, origin, dir, playersMap, io, roomId, onKill) {
    if (!player || this.buggy.driverId !== player.id) return;
    const now = Date.now();
    if (this.buggy.overheated) return;

    const stats = WEAPON_STATS.buggyTurret;
    if (now - this.buggy.lastShotAt < stats.fireRateMs * 0.8) return;

    this.buggy.lastShotAt = now;
    this.buggy.lastFiredAt = now;
    this.buggy.shotsFired += 1;

    // Heat ONLY starts after 200 rounds fired!
    if (this.buggy.shotsFired > 200) {
      this.buggy.heat = Math.min(100, this.buggy.heat + 2.0);
      if (this.buggy.heat >= 100) {
        this.buggy.overheated = true;
      }
    }

    const { closestHit } = traceShot(player, origin, dir, 'buggyTurret', playersMap);
    io.to(roomId).emit('shot_fired', {
      shooterId: player.id,
      weaponId: 'buggyTurret',
      origin,
      dir
    });

    if (closestHit) {
      const dmg = computeDistanceDamage(stats, closestHit.dist, closestHit.headshot);
      const dealt = applyDamage(closestHit.target, dmg);
      if (!player.isBot) {
        io.to(player.id).emit('hit_confirm', {
          targetId: closestHit.target.id,
          damage: dealt,
          headshot: closestHit.headshot,
          targetPos: { x: closestHit.target.x, y: closestHit.target.y + 1.7, z: closestHit.target.z }
        });
      }
      if (!closestHit.target.isBot) {
        io.to(closestHit.target.id).emit('took_damage', { amount: dealt });
      }
      if (closestHit.target.hp <= 0) {
        onKill(player, closestHit.target, stats.name, closestHit.headshot);
      }
    }
  }

  update(now, playersMap) {
    // Move buggy
    if (Math.abs(this.buggy.speed) > 0.05) {
      this.buggy.x += -Math.sin(this.buggy.yaw) * this.buggy.speed * 0.05;
      this.buggy.z += -Math.cos(this.buggy.yaw) * this.buggy.speed * 0.05;
      this.buggy.x = Math.max(-MAP_HALF_SIZE + 4, Math.min(MAP_HALF_SIZE - 4, this.buggy.x));
      this.buggy.z = Math.max(-MAP_HALF_SIZE + 4, Math.min(MAP_HALF_SIZE - 4, this.buggy.z));
      this.buggy.y = getTerrainHeight(this.buggy.x, this.buggy.z);
    }

    // Keep driver synced with buggy
    if (this.buggy.driverId) {
      const driver = playersMap.get(this.buggy.driverId);
      if (!driver || !driver.alive) {
        if (driver) driver.inBuggy = false;
        this.buggy.driverId = null;
        this.buggy.driverCallsign = null;
        this.buggy.speed = 0;
      } else {
        driver.x = this.buggy.x;
        driver.y = this.buggy.y + 0.6;
        driver.z = this.buggy.z;
      }
    }

    // Cooldown when not firing for > 450ms
    if (now - this.buggy.lastFiredAt > 450) {
      if (this.buggy.heat > 0) {
        this.buggy.heat = Math.max(0, this.buggy.heat - 1.6);
        if (this.buggy.overheated && this.buggy.heat <= 15) {
          this.buggy.overheated = false;
          this.buggy.shotsFired = 0;
        }
      } else if (now - this.buggy.lastFiredAt > 4000 && this.buggy.shotsFired > 0) {
        this.buggy.shotsFired = 0;
      }
    }
  }
}

module.exports = { BuggyManager };
