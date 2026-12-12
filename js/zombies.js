/* UNDEAD PROTOCOL — zombies.js
   Pooled infected, window breaches, shared navigation, special types and the boss. */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  /* type multipliers vs round-scaled base */
  const TYPES = {
    regular: { hp: 1.0, speed: 1.7, dmg: 20, scale: 1.0, skin: 0xb6b594, cloth: 0x667c76, bodyMult: 1.0 },
    runner:  { hp: 0.7, speed: 3.4, dmg: 15, scale: 0.95, skin: 0xb3a786, cloth: 0xa56343, bodyMult: 1.0 },
    armored: { hp: 1.9, speed: 1.85, dmg: 25, scale: 1.06, skin: 0xa5b19d, cloth: 0x5e7089, bodyMult: 0.6, vest: true },
    crawler: { hp: 0.5, speed: 1.35, dmg: 12, scale: 0.92, skin: 0xb3a280, cloth: 0x766656, bodyMult: 1.0, low: true },
    exploder:{ hp: 0.65, speed: 2.75, dmg: 0, scale: 1.0, skin: 0xc2c14a, cloth: 0x6a6a2a, bodyMult: 1.0, explode: true },
    beacon:  { hp: 0.92, speed: 1.95, dmg: 18, scale: 1.03, skin: 0xbba9b7, cloth: 0x75456c, bodyMult: 1.0, signal: true },
    brute:   { hp: 2.2, speed: 1.5, dmg: 35, scale: 1.24, skin: 0x849472, cloth: 0x645260, bodyMult: 0.85, wide: true },
    boss:    { hp: 1.0, speed: 2.35, dmg: 50, scale: 1.21, skin: 0xae786a, wide: true, cloth: 0x525f73, bodyMult: 0.9, boss: true },
  };

  const Z = {
    scene: null, pool: [], alive: [],
    boss: null,
    instaKill: false,
    spits: [],
  };

  function hpBase(round) {
    let hp = 60 + 50 * Math.min(round, 12);
    if (round > 12) hp *= Math.pow(1.09, round - 12);
    return hp;
  }
  Z.hpBase = hpBase;

  /* Round-based type mix. Returns [[type, weight], ...] */
  Z.mixForRound = function (r) {
    const mix = [['regular', Math.max(10 - r, 2)]];
    if (r >= 3) mix.push(['runner', 2 + r * 0.9]);
    if (r >= 5) mix.push(['crawler', 1 + r * 0.25]);
    if (r >= 6) mix.push(['armored', 2 + r * 0.5]);
    if (r >= 7) mix.push(['beacon', 1.1 + r * 0.11]);
    if (r >= 8) mix.push(['exploder', 1 + r * 0.35]);
    if (r % 5 === 0) mix.push(['brute', 3 + r * 0.4]);
    if (r >= 9) mix.push(['brute', 0.6]);
    return mix;
  };
  Z.rollType = function (r) { return UP.weightedChoice(Z.mixForRound(r)); };

  function buildZombie() {
    const z = {
      group: new T.Group(),
      active: false,
      x: 0, y: 0, zc: 0, yaw: 0,
      state: 'chase', stateT: 0, win: null, breaking: false,
    };
    UP.ZombieModel.build(z);
    z.group.visible = false;
    Z.scene.add(z.group);
    return z;
  }

  Z.init = function (scene) {
    Z.scene = scene;
    for (let i = 0; i < 30; i++) {
      const z = buildZombie();
      z.slot = i;
      z.serial = 0;
      Z.pool.push(z);
    }
    // spit projectile pool
    for (let i = 0; i < 6; i++) {
      const m = new T.Mesh(new T.SphereGeometry(0.16, 8, 6),
        new T.MeshStandardMaterial({ color: 0x4aff5a, emissive: 0x2aff3a, emissiveIntensity: 1.5 }));
      m.visible = false;
      scene.add(m);
      Z.spits.push({ mesh: m, active: false, vx: 0, vy: 0, vz: 0, t: 0 });
    }
  };

  function acquire() {
    for (const z of Z.pool) if (!z.active) return z;
    return null;
  }

  function configure(z, typeName, round, lootGlow = false) {
    z.serial++;
    const cfg = TYPES[typeName] || TYPES.regular;
    z.type = typeName; z.cfg = cfg; z.round = round;
    const hp = hpBase(round) * cfg.hp * (typeName === 'boss' ? Z.bossHpMult : 1);
    z.maxHp = hp; z.hp = hp;
    z.speed = cfg.speed * (1 + 0.02 * Math.min(round, 15));
    z.dmg = cfg.dmg;
    z.loot = lootGlow;
    z.state = 'rise'; z.stateT = 0;
    z.routeTarget = null; z.routeT = 0;
    z.attackCd = 0; z.flashT = 0; z.enrageT = 0; z.spitCd = 3;
    z.chillT = 0;
    z.signalCd = 4.8;
    z.beeped = false; z.dead = false; z.breaking = false;
    z.win = null; z.yaw = 0;
    z.stepT = 0; z.groanT = UP.rand(2, 6);
    z.phase = Math.random() * 10;
    const style = cfg.boss ? 'boss' : cfg.vest ? 'armored' : cfg.explode ? 'exploder' : cfg.low ? 'crawler' : 'base';
    const eye = lootGlow ? 0xffda55 : cfg.boss ? 0xa2dfed : cfg.signal ? 0xff77b5 : cfg.explode ? 0xffa22d : 0xff7938;
    UP.ZombieModel.setStyle(z, style, cfg.skin, cfg.cloth, eye);
    const s = cfg.scale;
    const width = cfg.wide ? 1.13 : typeName === 'runner' ? 0.9 : 1;
    z.group.scale.set(s * width, s, s);
    z.group.rotation.set(cfg.low ? 1.17 : 0, 0, 0, 'YXZ');
    z.group.visible = true;
    z.active = true;
    Z.alive.push(z);
    return z;
  }

  Z.spawnAtWindow = function (win, typeName, round, lootGlow) {
    const z = acquire();
    if (!z) return null;
    configure(z, typeName, round, lootGlow);
    const offset = UP.rand(0, 0.75);
    z.x = win.spawnX - win.outX * offset;
    z.zc = win.spawnZ - win.outZ * offset;
    z.y = 0;
    z.yaw = Math.atan2(-win.outX, -win.outZ);
    z.group.rotation.y = z.yaw;
    z.win = win;
    z.group.position.set(z.x, -1.1, z.zc);
    return z;
  };

  Z.spawnAtVent = function (vent, typeName, round, lootGlow) {
    const z = acquire();
    if (!z) return null;
    configure(z, typeName, round, lootGlow);
    const x = vent.x + UP.rand(-0.42, 0.42), zc = vent.z + UP.rand(-0.42, 0.42);
    const y = UP.Navigation.walk(vent.x, vent.y, vent.z, x, zc);
    z.x = y === null ? vent.x : x;
    z.zc = y === null ? vent.z : zc;
    z.y = y === null ? vent.y : y;
    z.group.position.set(z.x, z.y - 1.1, z.zc);
    return z;
  };

  Z.spawnBoss = function (source, round) {
    Z.bossHpMult = 4200 * Math.pow(round / 10, 1.35) / hpBase(round);
    const z = source.win ? Z.spawnAtWindow(source.win, 'boss', round) : Z.spawnAtVent(source.vent, 'boss', round);
    if (z) Z.boss = z;
    return z;
  };

  function leaveBarricade(z) {
    if (!z.breaking) return;
    z.breaking = false;
    z.win.queue--;
  }

  Z.release = function (z) {
    leaveBarricade(z);
    z.active = false;
    z.group.visible = false;
    z.win = null;
    const i = Z.alive.indexOf(z);
    if (i >= 0) Z.alive.splice(i, 1);
    if (Z.boss === z) Z.boss = null;
  };

  Z.clear = function () {
    for (const z of [...Z.alive]) Z.release(z);
    Z.boss = null;
    for (const s of Z.spits) { s.active = false; s.mesh.visible = false; }
  };

  Z.countAlive = function () { return Z.alive.length; };

  Z.snapshot = function () {
    return Z.alive.map(z => [
      z.slot, z.serial, z.type, z.x, z.group.position.y, z.zc, z.group.rotation.y,
      z.group.rotation.x, z.state, z.stateT, z.phase, z.hp, z.maxHp, z.loot, z.flashT > 0, z.chillT > 0,
    ]);
  };

  Z.spitSnapshot = function () {
    return Z.spits.map(s => s.active ? s.mesh.position.toArray() : null);
  };

  Z.syncSpits = function (rows) {
    Z.spits.forEach((s, i) => {
      const point = rows[i];
      s.active = Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
      s.mesh.visible = s.active;
      if (s.active) s.mesh.position.fromArray(point);
    });
  };

  Z.applySnapshot = function (rows, round) {
    const slots = new Set();
    for (const row of rows.slice(0, Z.pool.length)) {
      if (!Array.isArray(row) || row.length !== 16) continue;
      const [slot, serial, type, x, y, zc, yaw, tilt, state, stateT, phase, hp, maxHp, loot, flash, chilled] = row;
      if (!Number.isInteger(slot) || !Object.hasOwn(TYPES, type) || typeof state !== 'string' ||
          ![serial, x, y, zc, yaw, tilt, stateT, phase, hp, maxHp].every(Number.isFinite)) continue;
      const z = Z.pool[slot];
      if (!z || slots.has(slot)) continue;
      slots.add(slot);
      if (!z.active || z.serial !== serial || z.type !== type) {
        if (z.active) Z.release(z);
        configure(z, type, round, loot === true);
        z.serial = serial;
        z.group.position.set(x, y, zc);
        z.group.rotation.y = yaw;
      }
      z.x = x; z.y = y; z.zc = zc; z.yaw = yaw;
      z.group.rotation.x = tilt;
      const moving = z.phase !== phase;
      z.state = state; z.stateT = stateT; z.phase = phase; z.hp = hp; z.maxHp = maxHp;
      z.dead = state === 'die';
      const paint = z.model.paint;
      if (z.dead) paint.eyeLevel.value = 0;
      paintStatus(z, flash, chilled);
      if (!z.dead) animateWalk(z, moving);
    }
    for (const z of [...Z.alive]) if (!slots.has(z.slot)) Z.release(z);
    Z.boss = Z.alive.find(z => z.cfg.boss && !z.dead) || null;
  };

  Z.updateRemote = function (dt) {
    for (const z of Z.alive) {
      const p = z.group.position, a = 1 - Math.exp(-dt * 19);
      p.x = UP.lerp(p.x, z.x, a);
      p.y = UP.lerp(p.y, z.y, a);
      p.z = UP.lerp(p.z, z.zc, a);
      const d = z.yaw - z.group.rotation.y;
      z.group.rotation.y += Math.atan2(Math.sin(d), Math.cos(d)) * a;
    }
  };
  Z.hitMeshes = function () {
    const hits = [];
    for (const z of Z.alive) {
      if (!z.dead && z.state !== 'rise') {
        z.group.updateMatrixWorld(true);
        hits.push(...z.model.hits);
      }
    }
    return hits;
  };

  Z.alert = function (x, zpos, radius) {
    for (const z of Z.alive) {
      const d = UP.dist2(z.x, z.zc, x, zpos);
      if (d < radius) z.enrageT = Math.max(z.enrageT, 1.6);
    }
  };

  /* Damage entry point. part 'head'|'body'. Returns true if killed. */
  Z.damage = function (z, dmg, part, headMult) {
    if (!z.active || z.dead) return false;
    if (part === 'head' && headMult) dmg *= headMult;
    if (part === 'body') dmg *= z.cfg.bodyMult;
    if (Z.instaKill) dmg = 999999;
    z.hp -= dmg;
    z.flashT = 0.09;
    if (z.hp <= 0) {
      z.dead = true;
      z.state = 'die'; z.stateT = 0;
      z.model.paint.eyeLevel.value = 0.06;
      leaveBarricade(z);
      UP.Audio.zDie({ x: z.x, y: z.y + 1.2, z: z.zc });
      return true;
    }
    return false;
  };

  Z.explodeZombie = function (z) { // exploder self-detonation
    z.dead = true;
    z.state = 'die'; z.stateT = 1.15; // skip fall — sink fast
    z.group.rotation.x = -Math.PI / 2;
  };

  function canReachPlayer(z, player, range) {
    const p = player.pos;
    return Math.abs(p.y - z.y) < 1.65 && UP.dist2(z.x, z.zc, p.x, p.z) < range &&
      !UP.Map.segmentBlocked(z.x, z.zc, p.x, p.z, z.y + 0.95, p.y + (player.crouch ? 0.65 : 0.95));
  }

  function paintStatus(z, flash, chilled) {
    const paint = z.model.paint;
    const signaling = z.state === 'signal';
    paint.flashColor.value.setHex(flash ? 0xff351b : chilled ? 0x87dfff : signaling ? 0xe86ace : 0xe99932);
    paint.flashLevel.value = flash ? 0.45 : chilled ? 0.34 : signaling ? 0.3 : z.loot ? 0.18 : 0;
  }

  Z.chill = function (z, duration) {
    if (!z.dead && !z.cfg.boss) z.chillT = Math.max(z.chillT, duration);
  };

  Z.chillNear = function (point, radius, duration) {
    for (const z of Z.alive) {
      if (z.dead || Math.hypot(z.x - point.x, z.y + 0.72 - point.y, z.zc - point.z) >= radius) continue;
      if (!UP.Map.segmentBlocked(point.x, point.z, z.x, z.zc, point.y, z.y + 0.72)) Z.chill(z, duration);
    }
  };

  function signalHorde(z) {
    let alerted = 0;
    for (const other of Z.alive) {
      if (other === z || other.dead || other.cfg.boss || Math.abs(z.y - other.y) > 1.25 ||
          UP.dist2(z.x, z.zc, other.x, other.zc) > 7) continue;
      if (UP.Map.segmentBlocked(z.x, z.zc, other.x, other.zc, z.y + 1, other.y + 1)) continue;
      other.enrageT = Math.max(other.enrageT, 3.0);
      if (++alerted === 5) break;
    }
    UP.Audio.zAttack({ x: z.x, y: z.y + 1.4, z: z.zc });
  }

  Z.update = function (dt, host, game, partner = null) {
    const nav = UP.Navigation;
    const primary = host.dead && partner && !partner.dead ? partner : host;
    if (Z.alive.length) nav.update(dt, primary.pos);

    for (const z of [...Z.alive]) {
      z.stateT += dt;
      z.flashT -= dt; z.enrageT -= dt; z.attackCd -= dt;
      const paint = z.model.paint;
      z.chillT = Math.max(0, z.chillT - dt);
      if (z.cfg.signal) z.signalCd -= dt;
      paintStatus(z, z.flashT > 0, z.chillT > 0);

      if (z.state === 'die') {
        leaveBarricade(z);
        paint.eyeLevel.value = 0;
        if (z.stateT < 0.35 && !z.beeped) z.group.rotation.x = -z.stateT / 0.35 * Math.PI / 2;
        if (z.stateT > 0.85) z.group.position.y -= dt * 1.8;
        if (z.stateT > 1.45) Z.release(z);
        continue;
      }
      if (z.state === 'rise') {
        const t = Math.min(z.stateT / 0.6, 1);
        z.group.position.y = z.y - 1.1 * (1 - t);
        if (t >= 1) z.state = z.win ? 'toWindow' : 'chase';
        continue;
      }

      const player = primary === host && partner && !partner.dead &&
        UP.dist2(z.x, z.zc, partner.pos.x, partner.pos.z) < UP.dist2(z.x, z.zc, host.pos.x, host.pos.z) &&
        canReachPlayer(z, partner, 8) ? partner : primary;
      const px = player.pos.x, pz = player.pos.z, py = player.pos.y;
      const dx = px - z.x, dz = pz - z.zc;
      const distP = Math.hypot(dx, dz);
      let target = null, speed = z.speed * (z.enrageT > 0 ? 1.12 : 1);
      if (z.chillT > 0) speed *= 0.49;

      if (z.state === 'toWindow') {
        const w = z.win;
        const tx = w.cx + w.outX * 0.92, tz = w.cz + w.outZ * 0.92;
        if (UP.dist2(z.x, z.zc, tx, tz) < 0.12) {
          if (w.count === 0) startVault(z);
          else if (w.queue < 2) {
            z.state = 'breakPlank'; z.stateT = 0;
            z.breaking = true; w.queue++;
          }
        } else {
          target = { x: tx, z: tz };
          speed = Math.max(1.6, speed);
        }
      } else if (z.state === 'breakPlank') {
        const w = z.win;
        z.yaw = Math.atan2(-w.outX, -w.outZ);
        if (w.count <= 0) startVault(z);
        else if (z.stateT > Math.max(0.68, 1.05 - z.round * 0.018)) {
          z.stateT = 0;
          UP.Map.breakBarricade(w);
          if (game.onPlankBroken) game.onPlankBroken(w);
        }
      } else if (z.state === 'vault') {
        const t = Math.min(z.stateT / 0.52, 1);
        z.x = UP.lerp(z.vFromX, z.vToX, t);
        z.zc = UP.lerp(z.vFromZ, z.vToZ, t);
        z.y = Math.sin(t * Math.PI) * 1.24;
        z.group.position.set(z.x, z.y, z.zc);
        z.phase += dt * 6;
        animateWalk(z);
        if (t >= 1) { z.state = 'chase'; z.win = null; }
        continue;
      } else if (z.state === 'attack') {
        z.yaw = Math.atan2(dx, dz);
        if (z.stateT >= 0.36 && !z.hitDone) {
          z.hitDone = true;
          if (canReachPlayer(z, player, z.cfg.boss ? 2.55 : 2.05)) {
            player.damage(z.dmg, { x: z.x, z: z.zc });
            UP.Audio.zAttack({ x: z.x, y: z.y + 1, z: z.zc });
          }
        }
        if (z.stateT > 0.58) { z.state = 'chase'; z.attackCd = 0.8; }
      } else if (z.state === 'windup') {
        z.yaw = Math.atan2(dx, dz);
        paint.flashColor.value.setHex(0xff4b19);
        paint.flashLevel.value = 0.35 + Math.sin(z.stateT * 36) * 0.3;
        paint.eyeLevel.value = 1.2 + Math.sin(z.stateT * 36) * 0.7;
        if (z.stateT > 0.68) {
          Z.explodeZombie(z);
          game.explosion({ x: z.x, y: z.y + 0.8, z: z.zc }, 4, 65, true, 0xffaa44, player);
          game.onZombieKilled(z, false, true, player);
          continue;
        }
      } else if (z.state === 'signal') {
        if (z.chillT > 0 || z.stateT >= 0.65) {
          if (z.chillT <= 0) signalHorde(z);
          z.state = 'chase';
          z.signalCd = 7.5;
          z.routeT = 0;
        }
      } else {
        if (z.cfg.explode && canReachPlayer(z, player, 2.65)) {
          z.state = 'windup'; z.stateT = 0; z.beeped = true;
          UP.Audio.exploderBeep({ x: z.x, y: z.y + 1, z: z.zc });
        } else if (z.dmg > 0 && z.attackCd <= 0 && canReachPlayer(z, player, z.cfg.boss ? 2.15 : 1.72)) {
          z.state = 'attack'; z.stateT = 0; z.hitDone = false;
        } else if (z.cfg.signal && z.signalCd <= 0 && z.chillT <= 0 && canReachPlayer(z, player, 12)) {
          z.state = 'signal';
          z.stateT = 0;
          z.yaw = Math.atan2(dx, dz);
          UP.Audio.groan({ x: z.x, y: z.y + 1.4, z: z.zc });
        } else if (!canReachPlayer(z, player, 0.94)) {
          z.routeT -= dt;
          if (z.routeT <= 0) {
            z.routeTarget = player === primary ? nav.target(z.x, z.y, z.zc, player.pos) : player.pos;
            z.routeT = UP.rand(0.1, 0.17);
          }
          target = z.routeTarget;
        }
        if (z.cfg.boss) {
          z.spitCd -= dt;
          if (z.spitCd <= 0 && distP > 4 && distP < 28 &&
              !UP.Map.segmentBlocked(z.x, z.zc, px, pz, z.y + 1.65, py + 1.16)) {
            z.spitCd = 3.2;
            fireSpit(z, player);
          }
        }
      }

      let moving = false;
      if (target) {
        const tx = target.x - z.x, tz = target.z - z.zc, distance = Math.hypot(tx, tz);
        if (distance > 0.025) {
          const fraction = Math.min(1, speed * dt / distance);
          const x = z.x + tx * fraction, zc = z.zc + tz * fraction;
          let onGround;
          if (z.state === 'toWindow') onGround = nav.clear(z.x, z.y, z.zc, x, z.y, zc) ? z.y : null;
          else onGround = nav.walk(z.x, z.y, z.zc, x, zc);
          if (onGround !== null) {
            z.x = x; z.y = onGround; z.zc = zc;
            z.yaw = Math.atan2(tx, tz);
            z.phase += distance * fraction * (z.cfg.low ? 8 : 5.2);
            moving = true;
            z.stepT -= dt;
            if (z.stepT <= 0 && distP < 23) {
              z.stepT = z.type === 'runner' ? 0.29 : 0.47;
              UP.Audio.zStep({ x: z.x, y: z.y, z: z.zc });
            }
          } else z.routeT = 0;
        }
      }

      // Small local spacing keeps a group readable without pushing it off ramps
      // or moving it away from the only doorway into the next room.
      if (moving && z.state === 'chase') {
        let pushX = 0, pushZ = 0;
        for (const other of Z.alive) {
          if (other === z || other.dead || other.state !== 'chase' || Math.abs(other.y - z.y) > 0.55) continue;
          const ox = z.x - other.x, oz = z.zc - other.zc, d = Math.hypot(ox, oz);
          if (d < 0.57 && d > 0.001) {
            pushX += ox / d * (0.57 - d);
            pushZ += oz / d * (0.57 - d);
          }
        }
        const x = z.x + UP.clamp(pushX, -0.7, 0.7) * dt;
        const zc = z.zc + UP.clamp(pushZ, -0.7, 0.7) * dt;
        if (x !== z.x || zc !== z.zc) {
          const y = nav.walk(z.x, z.y, z.zc, x, zc);
          if (y !== null) { z.x = x; z.y = y; z.zc = zc; }
        }
      }

      z.groanT -= dt;
      if (z.groanT <= 0) {
        z.groanT = UP.rand(4, 10);
        if (distP < 34) UP.Audio.groan({ x: z.x, y: z.y + 1.4, z: z.zc });
      }

      z.group.position.set(z.x, z.y, z.zc);
      z.group.rotation.y = z.yaw;
      animateWalk(z, moving);
    }

    /* spit projectiles */
    for (const s of Z.spits) {
      if (!s.active) continue;
      const p = s.mesh.position;
      const x = p.x, y = p.y, z = p.z;
      s.t -= dt;
      s.vy -= 4 * dt;
      p.x += s.vx * dt;
      p.y += s.vy * dt;
      p.z += s.vz * dt;
      if (s.t <= 0 || p.y < UP.Map.floorHeightAt(p.x, p.z, p.y - 1.3) ||
          UP.Map.segmentBlocked(x, z, p.x, p.z, y, p.y)) {
        s.active = false; s.mesh.visible = false;
        continue;
      }
      for (const player of partner ? [host, partner] : [host]) {
        const { x: px, y: py, z: pz } = player.pos;
        if (!player.dead && Math.hypot(p.x - px, p.z - pz, p.y - (py + 1.2)) < 0.95 &&
            !UP.Map.segmentBlocked(p.x, p.z, px, pz, p.y, py + 1.2)) {
          player.damage(20, { x: p.x, z: p.z });
          s.active = false; s.mesh.visible = false;
          break;
        }
      }
    }
  };

  function startVault(z) {
    const w = z.win;
    leaveBarricade(z);
    z.state = 'vault'; z.stateT = 0;
    z.vFromX = z.x; z.vFromZ = z.zc;
    z.vToX = w.cx - w.outX * 1.25; z.vToZ = w.cz - w.outZ * 1.25;
    UP.Audio.zStep({ x: w.cx, y: 1, z: w.cz });
  }

  function fireSpit(z, player) {
    for (const s of Z.spits) {
      if (s.active) continue;
      s.active = true; s.t = 4;
      s.mesh.visible = true;
      s.mesh.position.set(z.x, z.y + 1.65, z.zc);
      const d = { x: player.pos.x - z.x, y: player.pos.y + 1.2 - s.mesh.position.y, z: player.pos.z - z.zc };
      const len = Math.hypot(d.x, d.y, d.z) || 1;
      const sp = 14;
      s.vx = d.x / len * sp; s.vy = d.y / len * sp + 1.2; s.vz = d.z / len * sp;
      UP.Audio.zAttack({ x: z.x, y: 2, z: z.zc });
      return;
    }
  }

  function animateWalk(z, moving = true) {
    const [body, head, leftArm, rightArm, leftLeg, rightLeg, leftElbow, rightElbow, leftKnee, rightKnee] = z.model.bones;
    const s = moving ? Math.sin(z.phase) : 0;
    const c = moving ? Math.cos(z.phase) : 0;
    body.rotation.z = c * 0.08;
    body.rotation.x = z.type === 'runner' ? 0.26 : 0.12;
    head.rotation.set(-body.rotation.x * 0.55, c * 0.07, -0.11 + s * 0.08);
    leftArm.rotation.set(-0.87 + s * 0.3, 0, -0.14);
    rightArm.rotation.set(-1.15 - s * 0.27, 0, 0.15);
    leftElbow.rotation.x = -0.36 + c * 0.27;
    rightElbow.rotation.x = -0.48 - c * 0.24;
    leftLeg.rotation.x = s * 0.57; rightLeg.rotation.x = -s * 0.57;
    leftKnee.rotation.x = Math.max(0, c) * 0.54;
    rightKnee.rotation.x = Math.max(0, -c) * 0.54;

    if (z.type === 'runner' && z.state === 'chase') {
      leftArm.rotation.x += 0.42 + s * 0.4;
      rightArm.rotation.x += 0.51 - s * 0.38;
      leftElbow.rotation.x -= 0.48;
      rightElbow.rotation.x -= 0.44;
    }

    if (z.state === 'attack') {
      const strike = UP.clamp((z.stateT - 0.19) / 0.17, 0, 1);
      body.rotation.x = UP.lerp(-0.18, 0.28, strike);
      leftArm.rotation.x = UP.lerp(-0.46, -1.78, strike);
      rightArm.rotation.x = UP.lerp(-2.52, -1.95, strike);
      rightElbow.rotation.x = UP.lerp(-1.2, -0.15, strike);
    } else if (z.state === 'breakPlank') {
      const strike = Math.max(0, Math.sin(Math.min(z.stateT / 0.43, 1) * Math.PI));
      leftArm.rotation.x = -0.85 - strike * 1.0;
      rightArm.rotation.x = -1.16 - strike * 1.1;
    } else if (z.state === 'windup') {
      body.rotation.x = -0.25 + Math.sin(z.stateT * 36) * 0.13;
      leftArm.rotation.z = -0.44;
      rightArm.rotation.z = 0.44;
    } else if (z.state === 'signal') {
      head.rotation.x = -0.4;
      leftArm.rotation.set(-0.25, 0, -0.65);
      rightArm.rotation.set(-0.25, 0, 0.65);
    }

    if (z.cfg.low) {
      const lunge = z.state === 'attack' ? UP.clamp(z.stateT / 0.36, 0, 1) : 0;
      body.rotation.x = 0.08 - Math.abs(s) * 0.15;
      leftArm.rotation.x = -1.54 + s * 0.68 - lunge * 0.38;
      rightArm.rotation.x = -1.54 - s * 0.68 - lunge * 0.38;
      leftElbow.rotation.x = -0.67 + s * 0.39;
      rightElbow.rotation.x = -0.67 - s * 0.39;
      leftLeg.rotation.x = -0.13 + s * 0.24;
      rightLeg.rotation.x = -0.32 - s * 0.21;
      leftKnee.rotation.x = 0.47 + c * 0.25;
      rightKnee.rotation.x = 0.78 - c * 0.23;
      head.rotation.x = -0.87 + c * 0.10;
      z.group.position.y += 0.04 + Math.abs(s) * 0.04;
    } else if (moving && z.state !== 'vault') {
      z.group.position.y += Math.abs(s) * 0.034;
    }
  }

  window.UP.Zombies = Z;
})();
