/* UNDEAD PROTOCOL — player.js
   First-person controller: pointer lock, WASD/sprint/jump/crouch, collision,
   health/armor, two-weapon loadout, ADS, reloads, hitscan + projectile firing,
   muzzle flash, tracers, recoil, view models. */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  const P = {
    camera: null, scene: null,
    pos: new T.Vector3(0, 0, 2), // feet position
    vel: new T.Vector3(),
    yaw: 0, pitch: 0,
    onGround: true,
    crouch: false, crouchT: 0, slideT: 0,
    slideDirection: new T.Vector2(),
    sprinting: false, stamina: 4, staminaMax: 4,
    health: 100, maxHealth: 100, armor: 0,
    lastHurt: -10,
    perks: {}, reviveUsed: false,
    points: 500, pointsEarned: 0,
    kills: 0, headshots: 0,
    slots: [null, null], cur: 0,
    nextShot: 0, reloading: 0, reloadDur: 0, switching: 0,
    ads: 0, adsHeld: false,
    fireHeld: false, semiLatch: false,
    bobPhase: 0, recoilP: 0, recoilY: 0, kickBack: 0,
    stepT: 0,
    viewRoot: null, // holds weapon models, attached to camera
    time: 0,
    dead: false,
    drinkT: 0, bottle: null, burst: 0, inspectT: 0,
  };

  const EYE = 1.66, EYE_CROUCH = 1.06, RADIUS = 0.34;
  const STEP_HEIGHT = 0.43, STAND_HEIGHT = 1.75, SLIDE_DURATION = 0.52;

  const keys = {};
  let mouseDX = 0, mouseDY = 0;
  const inGame = () => UP.Game && (UP.Game.state === 'playing' || UP.Game.state === 'intermission');
  const hasInput = () => inGame() && !UP.Game.localPaused && !P.dead;

  P.clearInput = function () {
    for (const key in keys) delete keys[key];
    mouseDX = mouseDY = 0;
    P.fireHeld = P.adsHeld = P.semiLatch = false;
    P.burst = P.slideT = 0;
    if (UP.Game) UP.Game._keyF = false;
  };

  /* ---------------- weapons as instances ---------------- */
  function makeWeapon(defId, tier = 0) {
    const def = UP.Weapons.DEFS[defId];
    const st = UP.Weapons.stats(def, tier);
    const model = UP.Weapons.buildModel(def, tier, true);
    P.viewRoot.add(model);
    model.visible = false;
    model.position.set(0.22, -0.205, -0.43);
    const sightY = model.userData.sightY || 0.06;
    return {
      def, tier, stats: st,
      mag: st.mag, reserve: st.reserve,
      model, muzzle: model.userData.muzzle,
      basePos: model.position.clone(),
      adsPos: new T.Vector3(0, -sightY, -0.36),
    };
  }

  function removeWeaponModel(model) {
    P.viewRoot.remove(model);
    model.userData.emitterMaterial?.dispose();
  }

  P.giveWeapon = function (defId, tier = 0) {
    // returns slot index replaced
    let slot;
    if (P.slots[P.cur] === null) slot = P.cur;
    else if (P.slots[0] === null) slot = 0;
    else if (P.slots[1] === null) slot = 1;
    else slot = P.cur; // replace current
    if (P.slots[slot]) {
      removeWeaponModel(P.slots[slot].model);
    }
    P.slots[slot] = makeWeapon(defId, tier);
    P.switchTo(slot, true);
    return slot;
  };

  P.upgradeWeapon = function (slot) {
    const w = P.slots[slot];
    if (!w) return null;
    removeWeaponModel(w.model);
    w.tier += 1;
    w.stats = UP.Weapons.stats(w.def, w.tier);
    w.mag = w.stats.mag;
    w.reserve = Math.max(w.reserve, Math.round(w.stats.reserve * 0.5));
    w.model = UP.Weapons.buildModel(w.def, w.tier, true);
    w.muzzle = w.model.userData.muzzle;
    w.model.visible = false;
    w.model.position.copy(w.basePos);
    w.adsPos = new T.Vector3(0, -(w.model.userData.sightY || 0.06), -0.36);
    P.viewRoot.add(w.model);
    if (P.cur === slot) w.model.visible = true;
    return w;
  };

  P.hasWeapon = function (defId) {
    return P.slots.some(w => w && w.def.id === defId);
  };
  P.findWeapon = function (defId) {
    return P.slots.find(w => w && w.def.id === defId) || null;
  };

  P.syncCoopWeapons = function (rows, selectedId) {
    let select = -1;
    rows.slice(0, 2).forEach((row, slot) => {
      if (!Array.isArray(row)) return;
      const [name, tier, id, ammoId, mag, reserve] = row;
      if (!Object.hasOwn(UP.Weapons.DEFS, name) || !Number.isInteger(tier) || tier < 0 || tier > 3 ||
          ![id, ammoId, mag, reserve].every(Number.isFinite)) return;
      let w = P.slots[slot];
      if (w?.roomWeapon !== id) {
        if (!w || w.def.id !== name || w.tier !== tier) {
          if (w) removeWeaponModel(w.model);
          P.slots[slot] = w = makeWeapon(name, tier);
          w.model.visible = P.cur === slot;
          if (P.cur === slot) P.reloading = P.burst = 0;
        }
        w.roomWeapon = id;
        w.mag = UP.clamp(mag, 0, w.stats.mag);
        if (selectedId === id) select = slot;
      }
      if (w.roomAmmo !== ammoId) {
        w.roomAmmo = ammoId;
        w.reserve = UP.clamp(reserve, 0, w.stats.reserve);
      }
    });
    if (select >= 0 && select !== P.cur) P.switchTo(select, true);
  };

  /* Pack-A-Punch: blocks firing & dips the model for t seconds. */
  P.beginPap = function (t) { P.busy = t; P.burst = 0; P.reloading = 0; };

  const DRINK_DURATION = 1.05;
  P.beginDrink = function (color) {
    if (P.bottle) P.viewRoot.remove(P.bottle);
    P.bottle = UP.Equipment.buildDrink(color);
    P.bottle.visible = false;
    P.viewRoot.add(P.bottle);
    P.drinkT = DRINK_DURATION;
    P.reloading = 0;
    P.burst = 0;
    P.inspectT = 0;
  };

  P.switchTo = function (slot, force = false) {
    if (slot === P.cur && !force) return;
    if (P.reloading > 0) { P.reloading = 0; P.curWeapon().model.visible = false; }
    if (!P.slots[slot]) return;
    P.switching = 0.32;
    P._switchTarget = slot;
    P.reloading = 0;
    P.burst = 0;
    P.inspectT = 0;
    UP.Audio.weaponSwitch();
  };

  P.curWeapon = function () { return P.slots[P.cur]; };

  /* ---------------- lifecycle ---------------- */
  P.init = function (camera, scene) {
    P.camera = camera; P.scene = scene;
    P.viewRoot = new T.Group();
    camera.add(P.viewRoot);

    // effects pools
    initFX();

    document.addEventListener('keydown', e => {
      keys[e.code] = true;
      if (hasInput()) {
        if (e.code === 'KeyR') startReload();
        if (e.code === 'Digit1') P.switchTo(0);
        if (e.code === 'Digit2') P.switchTo(1);
        if (e.code === 'KeyQ') P.switchTo(P.cur === 0 ? 1 : 0);
        if (e.code === 'KeyI' && !e.repeat && P.reloading <= 0 && P.switching <= 0 && P.busy <= 0 && P.drinkT <= 0) {
          P.inspectT = P.inspectT > 0 ? 0 : 1.22;
        }
        if (e.code === 'KeyC' && !e.repeat && P.sprinting && P.onGround && P.slideT <= 0 &&
            !P.dead && Math.hypot(P.vel.x, P.vel.z) > 3.5) {
          P.slideDirection.set(P.vel.x, P.vel.z).normalize();
          P.slideT = SLIDE_DURATION;
          P.stamina = Math.max(0, P.stamina - 0.38);
        }
        if (e.code === 'Space' && P.onGround) { P.vel.y = 4.9; P.onGround = false; UP.Audio.jump(); }
      }
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    document.addEventListener('keyup', e => { keys[e.code] = false; });
    document.addEventListener('mousedown', e => {
      if (!hasInput() || !document.pointerLockElement) return;
      if (e.button === 0) { P.fireHeld = true; P.semiLatch = false; }
      if (e.button === 2) P.adsHeld = true;
    });
    document.addEventListener('mouseup', e => {
      if (e.button === 0) P.fireHeld = false;
      if (e.button === 2) P.adsHeld = false;
    });
    document.addEventListener('mousemove', e => {
      if (!document.pointerLockElement || !hasInput()) return;
      const s = 0.0022 * UP.Settings.values.sens * (P.ads > 0.5 ? 0.65 : 1);
      mouseDX += e.movementX * s;
      mouseDY += e.movementY * s;
    });
    document.addEventListener('wheel', () => {
      if (hasInput()) P.switchTo(P.cur === 0 ? 1 : 0);
    });
    document.addEventListener('contextmenu', e => e.preventDefault());
  };

  P.reset = function () {
    P.clearInput();
    P.placeOnFloor();
    P.yaw = Math.PI; P.pitch = 0;
    P.health = 100; P.maxHealth = 100; P.armor = 0;
    P.coldReady = 0;
    P.perks = {}; P.reviveUsed = false;
    P.points = 500; P.pointsEarned = 0;
    P.kills = 0; P.headshots = 0;
    P.staminaMax = 4; P.stamina = 4;
    P.dead = false;
    P.bleed = P.reviveProgress = 0;
    P.viewRoot.visible = true;
    P.reloading = 0; P.switching = 0; P.ads = 0; P.fireHeld = false; P.busy = 0;
    P.drinkT = 0; P.burst = 0; P.inspectT = 0;
    if (P.bottle) { P.viewRoot.remove(P.bottle); P.bottle = null; }
    UP.HUD.resetHitPoints();
    P.lastHurt = -10;
    P.crouch = false; P.crouchT = 0;
    for (let i = 0; i < 2; i++) {
      if (P.slots[i]) { removeWeaponModel(P.slots[i].model); P.slots[i] = null; }
    }
    P.cur = 0;
    P.giveWeapon('m1911', 0);
    clearProjectiles();
  };

  /* ---------------- points ---------------- */
  P.addPoints = function (n, silent = false) {
    const mult = UP.Game.effects.DOUBLE > 0 ? 2 : 1;
    const earned = n * mult;
    this.points += earned;
    this.pointsEarned += earned;
    if (!silent && this === P) UP.HUD.floatPoints(earned);
    return earned;
  };
  P.spend = function (n) {
    if (this.points < n) return false;
    this.points -= n;
    if (this === P) UP.HUD.floatPoints(-n);
    return true;
  };
  P.announce = (message, seconds) => UP.HUD.announce(message, seconds);
  P.deny = () => { UP.Audio.deny(); UP.HUD.promptDeny(); };
  P.refill = function (w, limit = w.stats.reserve) {
    w.reserve = Math.min(w.stats.reserve, limit);
  };
  P.canAfford = n => P.points >= n;

  /* ---------------- health ---------------- */
  P.damage = function (amount, from) {
    if (P.dead || !inGame()) return;
    if (P.armor > 0) {
      const absorbed = Math.min(P.armor, amount * 0.6);
      P.armor -= absorbed;
      amount -= absorbed;
    }
    P.health -= amount;
    if (amount > 0 && P.health > 0) UP.Game.coldSnap(P);
    P.lastHurt = P.time;
    UP.Audio.hurt();
    UP.HUD.damageFlash(Math.min(0.9, amount / 40 + 0.25));
    if (P.health <= 0) {
      if (P.perks.revive && !P.reviveUsed) {
        P.reviveUsed = true;
        P.perks.revive = false;
        P.health = P.maxHealth * 0.5;
        UP.HUD.refreshPerks();
        UP.HUD.announce('SECOND WIND', 1.6);
        UP.Audio.heal();
        UP.Game && UP.Game.powerupBlast && UP.Game.powerupBlast(from);
      } else {
        if (UP.Coop?.isHost()) UP.Coop.down(P);
        else {
          P.health = 0;
          P.dead = true;
          UP.Game.gameOver();
        }
      }
    }
  };

  /* ---------------- reload ---------------- */
  function startReload() {
    const w = P.curWeapon();
    if (!w || P.reloading > 0 || P.switching > 0 || P.drinkT > 0 || P.busy > 0) return;
    if (w.mag >= w.stats.mag || w.reserve <= 0) return;
    P.reloading = w.def.reload * (P.perks.quick ? 0.55 : 1);
    P.reloadDur = P.reloading;
    P.reloadRounds = Math.min(w.stats.mag - w.mag, w.reserve);
    P.burst = 0;
    P.inspectT = 0;
    UP.Audio.reload(w.def.sound);
  }
  function finishReload(w) {
    const need = w.stats.mag - w.mag;
    const take = Math.min(need, w.reserve);
    w.mag += take; w.reserve -= take;
  }

  /* ---------------- firing ---------------- */
  const _ray = new T.Raycaster();
  const _dir = new T.Vector3();
  const _origin = new T.Vector3();
  const _spreadV = new T.Vector3();

  P.tryFire = function (dt) {
    const w = P.curWeapon();
    if (!w || P.reloading > 0 || P.switching > 0 || P.dead || P.busy > 0 || P.drinkT > 0) return;
    const guest = UP.Coop?.isGuest();
    if (guest && w.roomWeapon === undefined) return;
    const st = w.stats;
    if (!P.burst && (!P.fireHeld || (!w.def.auto && P.semiLatch))) return;
    if (P.time < P.nextShot) return;
    if (w.mag <= 0) {
      P.burst = 0;
      UP.Audio.dry();
      P.nextShot = P.time + 0.25;
      P.semiLatch = true;
      startReload();
      return;
    }
    if (w.def.burst) P.burst = P.burst ? P.burst - 1 : Math.min(w.def.burst - 1, w.mag - 1);
    P.semiLatch = true;
    const rpm = st.rpm * (P.perks.rapid ? 1.3 : 1);
    P.nextShot = P.time + 60 / rpm + (w.def.burst && P.burst === 0 ? 0.19 : 0);
    w.mag--;

    const pellets = guest ? 1 : w.def.pellets || 1;
    const muzzleWorld = w.muzzle.getWorldPosition(new T.Vector3());

    for (let i = 0; i < pellets; i++) {
      const spread = w.def.spread * (P.ads > 0.6 ? w.def.adsSpread : 1) *
        (P.sprinting ? 1.6 : 1) * (P.movingFast ? 1.35 : 1);
      P.camera.getWorldDirection(_dir);
      // random cone
      _spreadV.set(UP.rand(-1, 1), UP.rand(-1, 1), UP.rand(-1, 1)).normalize().multiplyScalar(spread * Math.random());
      _dir.add(_spreadV).normalize();
      _origin.copy(P.camera.getWorldPosition(new T.Vector3()));

      if (guest) {
        UP.Coop.queueShot(w.roomWeapon, _origin, _dir);
        if (!w.def.projectile) tracer(_origin, _spreadV.copy(_dir).multiplyScalar(35).add(_origin));
      } else if (w.def.projectile) {
        fireProjectile(w, _origin, _dir, muzzleWorld);
      } else {
        castShot(_origin, _dir, w);
      }
    }
    // feedback
    const kick = w.def.recoil * (P.ads > 0.6 ? 0.6 : 1);
    P.recoilP += kick * UP.rand(0.8, 1.3);
    P.recoilY += kick * UP.rand(-0.4, 0.4);
    P.kickBack = Math.min(P.kickBack + 0.045, 0.09);
    P.inspectT = 0;
    UP.Equipment.startShot(w.model);
    UP.Audio.shoot(w.def.sound);
    muzzleFlash(muzzleWorld);
    muzzleAftermath(w, muzzleWorld);
    if (!guest) UP.Zombies.alert(P.pos.x, P.pos.z, 28);
  };

  const remotePellet = new T.Vector3(), remoteMuzzle = new T.Vector3();
  P.fireFromPartner = function (origin, dir, w, source) {
    const def = w.def;
    UP.Audio.shoot(def.sound, origin);
    UP.Zombies.alert(origin.x, origin.z, 28);
    if (def.projectile) {
      remoteMuzzle.copy(origin).addScaledVector(dir, 0.28);
      fireProjectile(w, origin, dir, remoteMuzzle, source);
      return;
    }
    for (let i = 0; i < (def.pellets || 1); i++) {
      remotePellet.set(UP.rand(-1, 1), UP.rand(-1, 1), UP.rand(-1, 1)).multiplyScalar(i ? def.spread : 0);
      castShot(origin, remotePellet.add(dir).normalize(), w, source);
    }
  };

  function showHit(source, part, killed) {
    const awarded = source.addPoints(10, true);
    if (source !== P) { source.hit(part, killed, awarded); return; }
    UP.Audio.hitTick(part === 'head');
    UP.HUD.hitmarker(part === 'head', killed);
    if (part === 'head' && killed) UP.HUD.headshotPop();
    UP.HUD.hitPoints(awarded);
  }

  function castShot(origin, dir, w, source = P) {
    _ray.set(origin, dir);
    _ray.far = 300;
    const targets = UP.Zombies.hitMeshes().concat(UP.Map.raycastStatics);
    const hits = _ray.intersectObjects(targets, false);
    const pierce = w.def.pierce ? w.def.pierce + Number(w.tier > 0) : 1;
    const hitZombies = pierce > 1 ? [] : null;
    let end = null;
    for (const h of hits) {
      const ud = h.object.userData;
      if (ud && ud.z) {
        const z = ud.z;
        if (z.dead || z.state === 'die' || hitZombies?.includes(z)) continue;
        const dist = h.distance;
        let dmg = w.stats.dmg * 0.68 ** (hitZombies?.length || 0);
        // damage falloff by range
        const range = w.def.range || 25;
        if (dist > range) dmg *= Math.max(0.35, 1 - (dist - range) / (range * 2));
        if (source.perks.dblDmg) dmg *= 1.5;
        let headMult = w.def.head;
        if (source.perks.deadeye && ud.part === 'head') headMult *= 1.5;
        const killed = UP.Zombies.damage(z, dmg, ud.part, headMult);
        // feedback & points
        showHit(source, ud.part, killed);
        impactFX(h.point, true, ud.part === 'head');
        if (killed) UP.Game.onZombieKilled(z, ud.part === 'head', false, source);
        end = h.point;
        if (!hitZombies || hitZombies.push(z) >= pierce) break;
      } else {
        // wall / prop hit
        impactFX(h.point, false, false);
        end = h.point;
        break;
      }
    }
    tracer(origin, end || _spreadV.copy(dir).multiplyScalar(80).add(origin));
  }

  /* ---------------- projectiles ---------------- */
  const projectiles = [];
  const projectileLimit = 48;
  const projectileModels = new Map();
  const projectileRay = new T.Raycaster();
  const projectileStep = new T.Vector3(), projectileDirection = new T.Vector3();
  const projectileHits = [];
  const Y_AXIS = new T.Vector3(0, 1, 0);

  function takeProjectileMesh(def) {
    if (!projectileModels.has(def.id)) {
      let geometry;
      if (def.rocket || def.fuse) geometry = new T.CylinderGeometry(def.fuse ? 0.094 : 0.05, 0.065, 0.25, 8);
      else if (def.chain) geometry = new T.OctahedronGeometry(0.12);
      else geometry = new T.SphereGeometry(0.085, 8, 6);
      const material = new T.MeshStandardMaterial({ color: def.rocket || def.fuse ? 0x565455 : def.projColor,
        emissive: def.projColor, emissiveIntensity: def.fuse ? 0.36 : 0.7 });
      projectileModels.set(def.id, { geometry, material, spare: [] });
    }
    const { geometry, material, spare } = projectileModels.get(def.id);
    const mesh = spare.pop() || new T.Mesh(geometry, material);
    P.scene.add(mesh);
    return mesh;
  }

  function fireProjectile(w, origin, dir, muzzleWorld, source = P) {
    if (projectiles.length === projectileLimit) releaseProjectile(projectiles.shift());
    const def = w.def, mesh = takeProjectileMesh(def);
    mesh.position.copy(muzzleWorld);
    const vel = dir.clone().multiplyScalar(22).add(origin).sub(muzzleWorld).normalize().multiplyScalar(def.projSpeed);
    if (def.fuse) vel.y += 3.65;
    if (def.rocket || def.fuse) mesh.quaternion.setFromUnitVectors(Y_AXIS, vel.clone().normalize());
    projectiles.push({ mesh, source, def, vel, t: def.fuse || 4,
      damage: w.stats.dmg * (source.perks.dblDmg ? 1.5 : 1), tier: w.tier });
  }

  function projectileHit(p, zombie, part, damage) {
    const killed = UP.Zombies.damage(zombie, damage, part, 1);
    showHit(p.source, part, killed);
    if (p.def.chill) UP.Zombies.chill(zombie, p.def.chill + p.tier * 0.35);
    if (killed) UP.Game.onZombieKilled(zombie, part === 'head', false, p.source);
  }

  function arcChain(p, zombie, point) {
    const visited = new Set([zombie]);
    for (let i = 0; i < p.def.chain; i++) {
      let nearest = null, best = 4.9;
      for (const next of UP.Zombies.alive) {
        if (next.dead || visited.has(next) || Math.abs(next.y - zombie.y) > 1.65) continue;
        const d = Math.hypot(next.x - point.x, next.zc - point.z);
        const y = next.y + (next.cfg.low ? 0.43 : 1.08);
        if (d < best && !UP.Map.segmentBlocked(point.x, point.z, next.x, next.zc, point.y, y)) {
          best = d;
          nearest = next;
        }
      }
      if (!nearest) break;
      const end = new T.Vector3(nearest.x, nearest.y + (nearest.cfg.low ? 0.43 : 1.08), nearest.zc);
      tracer(point, end, p.def.projColor);
      projectileHit(p, nearest, 'body', p.damage * 0.67 ** (i + 1));
      visited.add(nearest);
      zombie = nearest;
      point = end;
    }
  }

  function updateProjectiles(dt) {
    if (!projectiles.length) return;
    const targets = UP.Zombies.hitMeshes().concat(UP.Map.raycastStatics);
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.t -= dt;
      if (p.def.gravity) p.vel.y -= p.def.gravity * dt;
      const pos = p.mesh.position;
      projectileStep.copy(p.vel).multiplyScalar(dt);
      projectileRay.set(pos, projectileDirection.copy(projectileStep).normalize());
      projectileRay.far = projectileStep.length();
      projectileHits.length = 0;
      const hit = projectileRay.intersectObjects(targets, false, projectileHits).find(entry => !entry.object.userData.z?.dead);
      let finish = p.t <= 0;
      if (hit) {
        pos.copy(hit.point);
        const { z, part } = hit.object.userData;
        if (z) {
          projectileHit(p, z, part, p.damage);
          if (p.def.chain) arcChain(p, z, pos.clone());
          finish = true;
        } else if (p.def.fuse && hit.face && !finish) {
          const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
          pos.addScaledVector(normal, 0.018);
          p.vel.reflect(normal).multiplyScalar(0.60);
        } else finish = true;
      } else {
        pos.add(projectileStep);
        if (pos.y < UP.Map.floorHeightAt(pos.x, pos.z, pos.y - 1.15)) {
          finish = true;
        }
      }
      if (p.def.rocket || p.def.fuse) p.mesh.quaternion.setFromUnitVectors(Y_AXIS, p.vel.clone().normalize());
      if (finish) {
        projectiles.splice(i, 1);
        releaseProjectile(p);
        if (p.def.chill && p.tier > 0 && hit) {
          UP.Zombies.chillNear(pos, 2.1 + p.tier * 0.2, 1.6);
          UP.Audio.energyImpact(pos);
        }
        if (p.def.splash) {
          UP.Game.explosion(pos, p.def.splash.r, p.def.splash.dmg * (p.tier >= 1 ? 1.5 : 1), false, p.def.projColor, p.source);
        }
      }
    }
  }
  function releaseProjectile(p) {
    P.scene.remove(p.mesh);
    projectileModels.get(p.def.id).spare.push(p.mesh);
  }
  const remoteProjectiles = [];
  P.coopProjectiles = () => projectiles.slice(0, 32).map(p => [p.def.id, ...p.mesh.position.toArray(), ...p.mesh.quaternion.toArray()]);
  P.syncCoopProjectiles = function (rows) {
    for (let i = 0; i < Math.min(rows.length, 32); i++) {
      const row = rows[i];
      if (!Array.isArray(row) || row.length !== 8 || !Object.hasOwn(UP.Weapons.DEFS, row[0]) ||
          !row.slice(1).every(Number.isFinite)) continue;
      const def = UP.Weapons.DEFS[row[0]];
      if (remoteProjectiles[i]?.def !== def) {
        if (remoteProjectiles[i]) releaseProjectile(remoteProjectiles[i]);
        remoteProjectiles[i] = { def, mesh: takeProjectileMesh(def) };
      }
      remoteProjectiles[i].mesh.position.fromArray(row, 1);
      remoteProjectiles[i].mesh.quaternion.fromArray(row, 4);
    }
    while (remoteProjectiles.length > rows.length) {
      const projectile = remoteProjectiles.pop();
      if (projectile) releaseProjectile(projectile);
    }
  };
  function clearProjectiles() {
    for (const p of projectiles) releaseProjectile(p);
    projectiles.length = 0;
    P.syncCoopProjectiles([]);
  }

  /* ---------------- FX (pooled) ---------------- */
  const FLASH_DURATION = 0.032;
  const FLASH_OPACITY = 0.4;
  const flashes = [], tracers = [], impacts = [], smoke = [], casings = [];
  function initFX() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const fade = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
    fade.addColorStop(0, '#fff1c8');
    fade.addColorStop(0.27, 'rgba(255, 166, 83, .77)');
    fade.addColorStop(1, 'rgba(241, 88, 22, 0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 32, 32);
    const map = new T.CanvasTexture(canvas);
    map.encoding = T.sRGBEncoding;
    const flashMat = new T.SpriteMaterial({ map, transparent: true, opacity: 0, depthWrite: false });
    for (let i = 0; i < 3; i++) {
      const m = new T.Sprite(flashMat.clone());
      m.visible = false; P.scene.add(m);
      flashes.push({ mesh: m, t: 0, fresh: false });
    }
    const hazeCanvas = document.createElement('canvas');
    hazeCanvas.width = hazeCanvas.height = 48;
    const hazeCtx = hazeCanvas.getContext('2d');
    const haze = hazeCtx.createRadialGradient(24, 24, 0, 24, 24, 24);
    haze.addColorStop(0, 'rgba(199,211,214,.52)');
    haze.addColorStop(1, 'rgba(169,187,193,0)');
    hazeCtx.fillStyle = haze;
    hazeCtx.fillRect(0, 0, 48, 48);
    const hazeMap = new T.CanvasTexture(hazeCanvas);
    const brass = new T.MeshStandardMaterial({ color: 0x8f6540, metalness: 0.57, roughness: 0.4 });
    const emptyTube = new T.CylinderGeometry(0.009, 0.010, 0.043, 8);
    for (let i = 0; i < 13; i++) {
      const puff = new T.Sprite(new T.SpriteMaterial({ map: hazeMap, opacity: 0, transparent: true, depthWrite: false }));
      const casing = new T.Mesh(emptyTube, brass);
      puff.visible = casing.visible = false;
      P.scene.add(puff, casing);
      smoke.push({ mesh: puff, t: 0 });
      casings.push({ mesh: casing, t: 0, velocity: new T.Vector3(), landed: false });
    }
    for (let i = 0; i < 10; i++) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
      const l = new T.Line(g, new T.LineBasicMaterial({ color: 0xffe9b0, transparent: true, opacity: 0 }));
      l.visible = false; P.scene.add(l);
      tracers.push({ line: l, t: 0 });
    }
    for (let i = 0; i < 14; i++) {
      const m = new T.Mesh(new T.SphereGeometry(0.06, 6, 5),
        new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }));
      m.visible = false; P.scene.add(m);
      impacts.push({ mesh: m, t: 0, vy: 0 });
    }
  }

  function muzzleFlash(pos) {
    const f = flashes.find(f => f.t <= 0) || flashes[0];
    f.t = FLASH_DURATION;
    f.fresh = true;
    f.mesh.visible = true;
    f.mesh.position.copy(pos);
    f.mesh.material.opacity = FLASH_OPACITY;
    f.mesh.material.rotation = Math.random() * Math.PI;
    const size = UP.rand(0.095, 0.13);
    f.mesh.scale.set(size, size, 1);
  }
  function muzzleAftermath(w, pos) {
    const dust = smoke.find(item => item.t <= 0);
    if (dust) {
      dust.t = 0.31;
      dust.mesh.position.copy(pos);
      dust.mesh.visible = true;
      dust.mesh.material.opacity = 0.1;
      dust.mesh.scale.set(0.074, 0.074, 1);
    }
    if (w.def.projectile) return;
    const casing = casings.find(item => item.t <= 0);
    if (!casing) return;
    casing.t = 0.72;
    casing.landed = false;
    casing.mesh.visible = true;
    casing.mesh.position.copy(w.model.localToWorld(new T.Vector3(0.046, 0.032, -0.11)));
    casing.velocity.set(1.14, 0.97, 0.33).applyQuaternion(P.camera.quaternion);
    casing.mesh.scale.setScalar(w.def.kind === 'shotgun' ? 1.54 : 1);
  }
  function tracer(from, to, color = 0xffe9b0) {
    const tr = tracers.find(t => t.t <= 0) || tracers[0];
    tr.t = 0.07;
    tr.line.visible = true;
    tr.line.material.color.setHex(color);
    tr.line.material.opacity = 0.55;
    const a = tr.line.geometry.attributes.position.array;
    a[0] = from.x; a[1] = from.y; a[2] = from.z;
    a[3] = to.x; a[4] = to.y; a[5] = to.z;
    tr.line.geometry.attributes.position.needsUpdate = true;
  }
  function impactFX(point, flesh, head) {
    const im = impacts.find(i => i.t <= 0);
    if (!im) return;
    im.t = 0.3;
    im.mesh.visible = true;
    im.mesh.position.copy(point);
    im.mesh.material.color.setHex(flesh ? (UP.Settings.values.blood ? (head ? 0xc21818 : 0x8a1010) : 0x9aa0a8) : 0xb0a488);
    im.mesh.material.opacity = 0.9;
    im.vy = UP.rand(0.5, 1.6);
    const s = flesh ? UP.rand(0.9, 1.4) : UP.rand(0.5, 0.8);
    im.mesh.scale.set(s, s, s);
  }

  function updateFX(dt) {
    for (const p of smoke) {
      if (p.t <= 0) continue;
      p.t -= dt;
      p.mesh.material.opacity = Math.max(0, p.t / 0.31) * 0.10;
      const size = 0.072 + (0.31 - p.t) * 0.19;
      p.mesh.scale.set(size, size, 1);
      p.mesh.position.y += dt * 0.15;
      if (p.t <= 0) p.mesh.visible = false;
    }
    for (const c of casings) {
      if (c.t <= 0) continue;
      c.t -= dt;
      if (!c.landed) {
        c.velocity.y -= dt * 9.8;
        const pos = c.mesh.position;
        pos.addScaledVector(c.velocity, dt);
        const floor = UP.Map.floorHeightAt(pos.x, pos.z, pos.y - 1.25);
        if (pos.y < floor + 0.018) { pos.y = floor + 0.018; c.landed = true; }
        c.mesh.rotation.set(c.t * 15, c.t * 9, c.t * 18);
      }
      if (c.t <= 0) c.mesh.visible = false;
    }
    for (const f of flashes) {
      if (f.fresh) { f.fresh = false; continue; }
      if (f.t <= 0) continue;
      f.t -= dt;
      f.mesh.material.opacity = Math.max(0, f.t / FLASH_DURATION) * FLASH_OPACITY;
      if (f.t <= 0) f.mesh.visible = false;
    }
    for (const tr of tracers) {
      if (tr.t > 0) { tr.t -= dt; tr.line.material.opacity = Math.max(0, tr.t / 0.07) * 0.55; if (tr.t <= 0) tr.line.visible = false; }
    }
    for (const im of impacts) {
      if (im.t > 0) {
        im.t -= dt;
        im.mesh.material.opacity = Math.max(0, im.t / 0.3) * 0.9;
        im.mesh.position.y += im.vy * dt;
        im.vy -= 3 * dt;
        if (im.t <= 0) im.mesh.visible = false;
      }
    }
  }

  /* ---------------- movement + collision ---------------- */
  P.placeOnFloor = function (x = 0, y = 0, z = 2) {
    P.pos.set(x, y, z);
    P.vel.set(0, 0, 0);
    P.onGround = true;
    P.slideT = 0;
    P.safeX = x; P.safeY = y; P.safeZ = z;
  };

  function recoverFooting() {
    const { safeX: x, safeY: y, safeZ: z } = P;
    const floor = y === undefined ? null : UP.Map.playableFloorAt(x, z, y + 0.03, y - 0.03);
    if (floor !== null && !boxBlocked(x, z, floor, STAND_HEIGHT)) P.placeOnFloor(x, floor, z);
    else P.placeOnFloor();
  }

  function canMoveTo(x, z, feet, h) {
    const floor = UP.Map.playableFloorAt(x, z, feet + STEP_HEIGHT);
    if (floor === null || boxBlocked(x, z, feet, h)) return false;
    // Accessories and railings are obstacles throughout a jump, including
    // when the player's feet briefly clear their tops.
    return !boxBlocked(x, z, floor, h);
  }

  function collideMove(dt) {
    const Map = UP.Map;
    P.slideT = P.onGround ? Math.max(0, P.slideT - dt) : 0;
    const sliding = P.slideT > 0;
    let speed = 4.3;
    if (P.crouch) speed = 2.1;
    else if (P.sprinting && P.stamina > 0) speed = 6.6;
    if (P.perks.stamin) speed *= 1.15;
    if (P.ads > 0.5) speed *= 0.62;

    let ix = 0, iz = 0;
    if (keys['KeyW']) iz -= 1;
    if (keys['KeyS']) iz += 1;
    if (keys['KeyA']) ix -= 1;
    if (keys['KeyD']) ix += 1;
    const moving = ix !== 0 || iz !== 0;
    P.movingFast = moving && !P.crouch;
    const len = Math.hypot(ix, iz) || 1;

    // sprint state
    P.sprinting = !sliding && !!keys['ShiftLeft'] && iz < 0 && !P.crouch && P.stamina > 0.05 && !P.adsHeld;
    if (P.sprinting) { P.stamina -= dt; if (P.stamina <= 0) { P.stamina = 0; P.sprinting = false; } }
    else if (!sliding) P.stamina = Math.min(P.staminaMax, P.stamina + dt * 1.2);

    const sin = Math.sin(P.yaw), cos = Math.cos(P.yaw);
    // forward = (-sin(yaw), -cos(yaw)), right = (cos(yaw), -sin(yaw))
    // move = forward * (-iz) + right * ix   [iz is -1 when W is held]
    const wx = (iz * sin + ix * cos) / len * speed;
    const wz = (iz * cos - ix * sin) / len * speed;

    // desired velocity damping
    if (sliding) {
      const slideSpeed = UP.lerp(2.8, 9.4, P.slideT / SLIDE_DURATION);
      P.vel.x = P.slideDirection.x * slideSpeed;
      P.vel.z = P.slideDirection.y * slideSpeed;
    } else {
      P.vel.x = UP.damp(P.vel.x, moving ? wx : 0, 12, dt);
      P.vel.z = UP.damp(P.vel.z, moving ? wz : 0, 12, dt);
    }
    P.vel.y -= 15 * dt;

    // crouch height
    const wantsCrouch = sliding || keys['KeyC'] || keys['ControlLeft'] || keys['ControlRight'];
    const crouchT = UP.damp(P.crouchT, wantsCrouch ? 1 : 0, sliding ? 18 : 10, dt);
    if (wantsCrouch || !boxBlocked(P.pos.x, P.pos.z, P.pos.y, STAND_HEIGHT - crouchT * 0.65)) P.crouchT = crouchT;
    P.crouch = wantsCrouch || P.crouchT > 0.5;

    // horizontal collision (axis separated)
    const h = STAND_HEIGHT - P.crouchT * 0.65;
    const feet = P.pos.y;
    const nx = P.pos.x + P.vel.x * dt;
    if (canMoveTo(nx, P.pos.z, feet, h)) P.pos.x = nx;
    else P.vel.x *= 0.1;
    const nz = P.pos.z + P.vel.z * dt;
    if (canMoveTo(P.pos.x, nz, feet, h)) P.pos.z = nz;
    else P.vel.z *= 0.1;
    if (sliding && Math.hypot(P.vel.x, P.vel.z) < 2) P.slideT = 0;

    // Vertical collision uses only authored floors. Keep a grounded checkpoint
    // so a drop into a wall or prop cannot rewind to the same airborne pose.
    const { x, z } = P.pos;
    const floor = Map.playableFloorAt(x, z, feet + STEP_HEIGHT);
    const nextY = feet + P.vel.y * dt;
    const lands = P.vel.y <= 0 && floor !== null &&
      nextY <= floor + (P.onGround ? STEP_HEIGHT : 0.02);
    let targetY = lands ? floor : nextY;
    if (floor === null) {
      recoverFooting();
      return;
    }
    const blocked = boxBlocked(x, z, targetY, h);
    if (blocked && P.vel.y > 0 && !boxBlocked(x, z, feet, h)) {
      // Stop a jump at the ceiling and let gravity take over.
      P.vel.y = 0;
      targetY = feet;
    } else if (blocked) {
      recoverFooting();
      return;
    }
    P.pos.y = targetY;
    if (lands && !P.onGround && P.vel.y < -3) UP.Audio.land();
    if (lands) P.vel.y = 0;
    P.onGround = lands;

    if (lands && !boxBlocked(x, z, floor, STAND_HEIGHT)) {
      P.safeX = x; P.safeY = floor; P.safeZ = z;
    }

    // footsteps
    const spd2 = Math.hypot(P.vel.x, P.vel.z);
    if (P.onGround && spd2 > 1.2) {
      P.bobPhase += dt * spd2 * 1.9;
      P.stepT -= dt;
      if (P.stepT <= 0) { P.stepT = 0.38; UP.Audio.step(P.sprinting); }
    }
  }

  function boxBlocked(x, z, feet, h) {
    const b = { x1: x - RADIUS, y1: feet + 0.25, z1: z - RADIUS, x2: x + RADIUS, y2: feet + h, z2: z + RADIUS };
    for (const c of UP.Map.colliders) if (UP.boxOverlap(b, c)) return true;
    if (UP.Machines.box && UP.boxOverlap(b, UP.Machines.box.collider)) return true;
    return false;
  }

  P.canStandAt = (x, y, z) => !boxBlocked(x, z, y, STAND_HEIGHT);

  /* ---------------- main update ---------------- */
  P.update = function (dt) {
    P.time += dt;
    const active = hasInput();
    // mouse look
    P.yaw -= mouseDX;
    P.pitch = UP.clamp(P.pitch - mouseDY, -1.45, 1.45);
    mouseDX = 0; mouseDY = 0;
    // recoil recovery
    P.recoilP = UP.damp(P.recoilP, 0, 8, dt);
    P.recoilY = UP.damp(P.recoilY, 0, 8, dt);
    P.kickBack = UP.damp(P.kickBack, 0, 10, dt);

    if (active && !P.dead) collideMove(dt);

    // ADS
    const wantAds = P.adsHeld && P.reloading <= 0 && P.switching <= 0 && P.drinkT <= 0 &&
      P.inspectT <= 0 && !P.sprinting && P.slideT <= 0;
    P.ads = UP.damp(P.ads, wantAds ? 1 : 0, 12, dt);

    // reload timer
    P.busy = Math.max(0, P.busy - dt);
    if (P.drinkT > 0) P.drinkT = Math.max(0, P.drinkT - dt);
    if (P.inspectT > 0) P.inspectT = Math.max(0, P.inspectT - dt);
    if (P.reloading > 0) {
      P.reloading -= dt;
      if (P.reloading <= 0) { P.reloading = 0; finishReload(P.curWeapon()); }
    }
    if (P.switching > 0) {
      P.switching -= dt;
      if (P.switching <= 0.16 && P._switchTarget !== undefined) {
        const w = P.curWeapon();
        if (w) {
          w.model.userData.shot = 10;
          UP.Equipment.animateWeapon(w.model, 0);
          w.model.visible = false;
        }
        P.cur = P._switchTarget;
        const nw = P.curWeapon();
        if (nw) nw.model.visible = true;
        P._switchTarget = undefined;
      }
    }

    // firing
    if (active && !P.dead) P.tryFire(dt);

    // health regen
    if (!UP.Coop?.isGuest() && P.time - P.lastHurt > 4 && P.health < P.maxHealth && !P.dead) {
      P.health = Math.min(P.maxHealth, P.health + 14 * dt);
    }

    /* camera transform */
    const eye = UP.lerp(EYE, EYE_CROUCH, P.crouchT);
    const bobY = Math.sin(P.bobPhase * 2) * 0.028 * (P.ads > 0.5 ? 0.25 : 1);
    const bobX = Math.cos(P.bobPhase) * 0.02 * (P.ads > 0.5 ? 0.25 : 1);
    P.camera.position.set(P.pos.x + bobX, P.pos.y + eye + bobY, P.pos.z);
    P.camera.rotation.set(0, 0, 0);
    P.camera.rotateY(P.yaw + P.recoilY);
    P.camera.rotateX(P.pitch + P.recoilP);

    /* weapon model animation */
    const w = P.curWeapon();
    const sip = P.drinkT > 0 ? Math.sin(Math.PI * (1 - P.drinkT / DRINK_DURATION)) : 0;
    if (P.bottle) {
      P.bottle.visible = P.drinkT > 0;
      P.bottle.position.set(0.27 - sip * 0.17, -0.40 + sip * 0.30, -0.38 + sip * 0.13);
      P.bottle.rotation.set(-sip * 1.72, sip * 0.3, -sip * 0.42);
      P.bottle.scale.setScalar(0.82);
    }
    if (w) {
      const target = P.ads > 0.5 ? w.adsPos : w.basePos;
      const lower = P.switching > 0 ? Math.min(P.switching * 2.2, 1) : 0;
      const busyDip = P.busy > 0 ? 0.22 : 0;
      const reload = P.reloading > 0 ? 1 - P.reloading / P.reloadDur : 0;
      const reloadDip = Math.sin(reload * Math.PI);
      const inspection = P.inspectT > 0 ? Math.sin(Math.PI * P.inspectT / 1.22) : 0;
      w.model.position.set(
        UP.damp(w.model.position.x, target.x - inspection * 0.13, 12, dt),
        UP.damp(w.model.position.y, target.y - lower * 0.35 - busyDip - reloadDip * 0.085 - sip * 0.24 + inspection * 0.067 + bobY * 0.6, 12, dt),
        UP.damp(w.model.position.z, target.z + P.kickBack, 12, dt)
      );
      const moving = Math.min(1, Math.hypot(P.vel.x, P.vel.z));
      const sway = Math.sin(P.bobPhase) * 0.011 * moving * (1 - P.ads * 0.8);
      w.model.rotation.z = UP.damp(w.model.rotation.z, sway + (busyDip ? 0.3 : 0) + reloadDip * 0.5 + inspection * 0.36, 10, dt);
      w.model.rotation.x = UP.damp(w.model.rotation.x, reloadDip * 0.6 - P.kickBack * 0.5, 10, dt);
      w.model.rotation.y = UP.damp(w.model.rotation.y, inspection * -0.73, 10, dt);
      UP.Equipment.animateWeapon(w.model, dt, reload, P.reloadRounds);
    }

    /* FOV */
    const baseFov = UP.Settings.values.fov;
    const w0 = P.curWeapon();
    const adsFov = w0 ? (w0.def.scope ? 26 : (w0.def.adsFov || 58)) : baseFov;
    const sprintFov = P.sprinting ? 6 : 0;
    const targetFov = UP.lerp(baseFov, adsFov, P.ads) + sprintFov * (1 - P.ads);
    P.camera.fov = UP.damp(P.camera.fov, targetFov, 10, dt);
    P.camera.updateProjectionMatrix();

    // scope: hide the view model so the player actually sees THROUGH the scope
    const scopeOn = w0 && w0.def.scope && P.ads > 0.82;
    UP.HUD.setScope(scopeOn);
    if (w) w.model.visible = !scopeOn;
    // crosshair spread
    const chSpread = 5 + (P.movingFast ? 8 : 0) + (1 - P.ads) * 5 + (P.sprinting ? 10 : 0);
    UP.HUD.setCrosshair(scopeOn ? 0 : chSpread);

    updateFX(dt);
    updateProjectiles(dt);

    // audio listener
    const fwd = new T.Vector3(); P.camera.getWorldDirection(fwd);
    UP.Audio.updateListener(P.camera.position, fwd);
  };

  P.isSprinting = () => P.sprinting;

  window.UP.Player = P;
})();
