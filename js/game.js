/* UNDEAD PROTOCOL — game.js
   Game state machine: rounds, zombie spawning, boss rounds, random events,
   timed effects, interactions, explosions, game over + stats. */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  const G = {
    state: 'menu', // menu | intermission | playing | paused | over
    round: 0,
    kills: 0,
    startTime: 0,
    intermission: 0,
    toSpawn: 0,
    aliveCap: 20,
    spawnTimer: 0,
    spawnInterval: 2,
    effects: { INSTA: 0, DOUBLE: 0, FIRE: 0 },
    hordeT: 0,
    eventTimer: 45,
    pendingLoot: false,
    bossRound: false,
    time: 0,
    _timeouts: [],
    _explosions: [],
    _keyF: false,
    _supply: null,
    localPaused: false,
  };

  /* ---------------- helpers ---------------- */
  G.after = function (t, fn) { G._timeouts.push({ t, fn }); };
  G.remainingZombies = function () {
    return G.toSpawn + UP.Zombies.countAlive();
  };
  G.isRunning = () => G.state === 'playing' || G.state === 'intermission';
  const frostCenter = new T.Vector3();
  G.coldSnap = function (player) {
    if (!player.perks.cold || G.time < (player.coldReady || 0)) return;
    player.coldReady = G.time + 8;
    frostCenter.copy(player.pos);
    frostCenter.y += 0.8;
    UP.Zombies.chillNear(frostCenter, 3.7, 2.35);
    UP.Audio.energyImpact(frostCenter);
    player.announce('COLD SNAP', 1.1);
  };

  /* ---------------- explosions ---------------- */
  const explosions = [];
  function initExplosions() {
    const shape = new T.SphereGeometry(1, 10, 8);
    for (let i = 0; i < 8; i++) {
      const mesh = new T.Mesh(shape, new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
      mesh.visible = false;
      UP.Main.scene.add(mesh);
      explosions.push({ mesh, t: 0, duration: 0, r: 0, opacity: 0 });
    }
  }

  /* Splash damage + visual. hurtPlayer also applies falloff damage to player. */
  G.explosion = function (pos, radius, dmg, hurtPlayer, color = 0xffaa44, source = UP.Player) {
    const compact = radius < 2;
    const effect = explosions.find(e => e.t <= 0);
    if (effect) {
      effect.duration = compact ? 0.16 : 0.45;
      effect.t = effect.duration;
      effect.r = compact ? radius * 0.46 : radius;
      effect.opacity = compact ? 0.34 : 0.64;
      effect.mesh.visible = true;
      effect.mesh.position.copy(pos);
      effect.mesh.scale.setScalar(0.17);
      effect.mesh.material.color.setHex(color);
      effect.mesh.material.opacity = effect.opacity;
    }
    if (compact) UP.Audio.energyImpact(pos);
    else UP.Audio.explosion(pos, radius > 4);

    const P = UP.Player;
    for (const z of [...UP.Zombies.alive]) {
      if (z.dead) continue;
      const d = Math.hypot(z.x - pos.x, z.zc - pos.z);
      if (d < radius && Math.abs(z.y + 1 - pos.y) < radius + 1.5) {
        const fall = 1 - d / radius * 0.7;
        const killed = UP.Zombies.damage(z, dmg * fall, 'body', 1);
        if (killed) G.onZombieKilled(z, false, false, source);
      }
    }
    if (hurtPlayer) {
      const partner = UP.Coop?.partner();
      for (const target of partner ? [P, partner] : [P]) {
        const y = target.pos.y + 0.9;
        const d = Math.hypot(target.pos.x - pos.x, y - pos.y, target.pos.z - pos.z);
        if (d < radius && !UP.Map.segmentBlocked(pos.x, pos.z, target.pos.x, target.pos.z, pos.y, y)) {
          target.damage(Math.min(30, dmg * 0.25 * (1 - d / radius)), pos);
        }
      }
    }
  };

  /* Knockback burst (Second Wind revive). */
  G.powerupBlast = function (from) {
    const P = UP.Player;
    G.explosion(new T.Vector3(P.pos.x, P.pos.y + 1, P.pos.z), 6, 200, false, 0x7fd4ff);
  };

  /* ---------------- kill handling ---------------- */
  G.onZombieKilled = function (z, headshot, exploded, P = UP.Player) {
    P.kills++;
    if (headshot) P.headshots++;
    P.addPoints(100 + (headshot ? 50 : 0));
    // boss reward
    if (z.cfg.boss) {
      P.addPoints(500);
      UP.Powerups.spawn('MAXAMMO', z.x, z.y, z.zc);
      UP.HUD.announce('BOSS DEFEATED', 2.4);
      UP.HUD.bossBar(false, 0);
      G.bossRound = false;
    }
    if (z.loot) {
      P.addPoints(300);
      UP.Powerups.spawn(UP.choice(['MAXAMMO', 'NUKE', 'DOUBLE', 'INSTA']), z.x, z.y, z.zc);
      UP.HUD.announce('LOOT RECOVERED', 1.6);
      G.pendingLoot = false;
    }
    if (!exploded) {
      // drops
      const roll = Math.random();
      const ammoChance = P.perks.scav ? 0.22 : 0.07;
      if (roll < ammoChance) UP.Powerups.spawnAmmo(z.x, z.y, z.zc);
      else if (roll < ammoChance + 0.035) UP.Powerups.maybeDrop(z.x, z.y, z.zc);
    }
  };

  /* ---------------- nuke ---------------- */
  G.nuke = function (P = UP.Player) {
    UP.HUD.nukeFlash();
    UP.Audio.nuke();
    let n = 0;
    for (const z of [...UP.Zombies.alive]) {
      if (z.dead || z.cfg.boss) continue;
      n++;
      z.dead = true;
      z.state = 'die'; z.stateT = 0.6 + Math.random() * 0.4;
      if (z.stateT < 0.35) z.group.rotation.x = -Math.PI / 2;
    }
    P.addPoints(400);
    UP.HUD.announce('NUKE', 2);
  };

  /* ---------------- rounds ---------------- */
  G.startRound = function (r) {
    G.round = r;
    G.state = 'playing';
    UP.Coop?.startRound();
    const isBoss = r % 10 === 0;
    let count = Math.round(4 + r * 2.2 + r * r * 0.08);
    count = Math.min(count, 50);
    if (isBoss) {
      count = Math.max(6, Math.round(count * 0.5));
      G.bossRound = true;
      UP.HUD.announce(`ROUND ${r}`, 2.4);
      G.after(1.2, () => {
        UP.HUD.announce('PATIENT ZERO APPROACHES', 2.6);
        spawnBoss();
      });
    } else if (r % 5 === 0) {
      UP.HUD.announce(`ROUND ${r} — HEAVY ASSAULT`, 2.4);
    } else {
      UP.HUD.announce(`ROUND ${r}`, 2.2);
    }
    G.toSpawn = count;
    G.spawnInterval = Math.max(0.55, 1.85 - r * 0.075);
    G.spawnTimer = 0.55;
    UP.Audio.roundStart();
  };

  G.endRound = function () {
    G.state = 'intermission';
    G.intermission = UP.Coop?.beginPrep() || 7;
    UP.Audio.roundClear();
    UP.HUD.announce('AREA CLEAR', 2);
  };

  /* ---------------- spawning ---------------- */
  function pickSpawnPoint() {
    const Map = UP.Map, P = UP.Coop?.target() || UP.Player;
    const entries = [];
    for (const w of Map.windows) {
      if (!Map.rooms[w.roomId].accessible) continue;
      const d = UP.dist2(w.cx, w.cz, P.pos.x, P.pos.z);
      let weight = 2 / (1 + Math.abs(d - 14) * 0.14);
      if (w.queue >= 2) weight *= 0.14;
      if (w.count === 0) weight *= 1.28;
      entries.push([{ win: w }, weight]);
    }
    for (const v of Map.vents) {
      if (!Map.rooms[v.roomId].accessible) continue;
      if (Math.abs(v.y - P.pos.y) > 2) continue;
      const d = UP.dist2(v.x, v.z, P.pos.x, P.pos.z);
      entries.push([{ vent: v }, d < 6 ? 0.12 : 0.55]);
    }
    if (!entries.length) return null;
    return UP.weightedChoice(entries);
  }

  function spawnOne() {
    const Z = UP.Zombies;
    if (Z.countAlive() >= G.aliveCap) return false;
    const pt = pickSpawnPoint();
    if (!pt) return false;
    const type = Z.rollType(G.round);
    const z = pt.win ? Z.spawnAtWindow(pt.win, type, G.round, G.pendingLoot) :
      Z.spawnAtVent(pt.vent, type, G.round, G.pendingLoot);
    if (z) G.pendingLoot = false;
    return !!z;
  }

  function spawnBoss() {
    const Map = UP.Map, P = UP.Coop?.target() || UP.Player;
    const vents = Map.vents.filter(v => Map.rooms[v.roomId].accessible);
    const distance = (x, y, z) => Math.hypot(x - P.pos.x, z - P.pos.z, 4 * (y - P.pos.y));
    const sources = vents.map(vent => ({ vent, distance: distance(vent.x, vent.y, vent.z) }));
    for (const win of Map.windows) {
      if (Map.rooms[win.roomId].accessible) sources.push({ win, distance: distance(win.cx, 0, win.cz) });
    }
    // Give the player room to react while keeping the boss in the current area.
    sources.sort((a, b) => Math.abs(a.distance - 14) - Math.abs(b.distance - 14));
    const z = UP.Zombies.spawnBoss(sources[0], G.round);
    if (z) {
      UP.Audio.bossRoar({ x: z.x, y: z.y + 1, z: z.zc });
      UP.HUD.eventBanner('WARNING: CONTAINMENT BREACH — PATIENT ZERO ACTIVE', 4);
    }
  }

  /* ---------------- random events ---------------- */
  function rollEvent() {
    const events = ['blackout', 'horde', 'loot', 'supply', 'bonus', 'boxmove'];
    const e = UP.choice(events);
    switch (e) {
      case 'blackout':
        UP.Map.setBlackout(true);
        UP.HUD.eventBanner('EVENT: POWER FLUCTUATION — LIGHTS FAILING', 3);
        G.after(12, () => UP.Map.setBlackout(false));
        break;
      case 'horde':
        G.hordeT = 22;
        UP.HUD.eventBanner('EVENT: HORDE DETECTED — SPAWN RATE SURGE', 3);
        break;
      case 'loot':
        G.pendingLoot = true;
        UP.HUD.eventBanner('EVENT: SPECIAL CARRIER SPOTTED — GOLDEN ZOMBIE', 3);
        break;
      case 'supply':
        spawnSupplyCrate();
        break;
      case 'bonus':
        UP.Player.addPoints(200);
        UP.HUD.eventBanner('EVENT: BONUS SUPPLY DROP — +200 POINTS', 3);
        break;
      case 'boxmove':
        if (UP.Machines.box.uses > 0 && UP.Machines.forceRelocate()) {
          UP.HUD.eventBanner('EVENT: ANOMALY — THE BOX HAS MOVED', 3);
        } else {
          UP.Player.addPoints(150);
          UP.HUD.eventBanner('EVENT: SECURITY REFUND — +150 POINTS', 3);
        }
        break;
    }
  }

  function supplyMesh() {
    if (!G._supplyMesh) {
      G._supplyMesh = new T.Mesh(new T.BoxGeometry(0.8, 0.6, 0.6),
        new T.MeshStandardMaterial({ color: 0x3a4a35, emissive: 0x41622b, emissiveIntensity: 0.7, roughness: 0.8 }));
      UP.Main.scene.add(G._supplyMesh);
    }
    return G._supplyMesh;
  }

  function setSupply(g) {
    g.visible = true;
    G._supply = {
      group: g,
      interactable: {
        x: g.position.x, y: g.position.y + 0.5, z: g.position.z, r: 2.2,
        label() { return 'FREE AMMO SUPPLY'; },
        use(P) {
          for (const w of P.slots) if (w) P.refill(w);
          UP.Audio.purchase();
          P.announce('AMMO REPLENISHED', 1.4);
          g.visible = false;
          G._supply = null;
        },
      },
    };
  }

  function spawnSupplyCrate() {
    const P = UP.Player, g = supplyMesh();
    const fwd = new T.Vector3(); UP.Main.camera.getWorldDirection(fwd);
    const x = P.pos.x + fwd.x * 1.8, z = P.pos.z + fwd.z * 1.8;
    if (UP.Map.hasPlayableFloor(x, z, P.pos.y, 0.45) && !UP.Map.segmentBlocked(P.pos.x, P.pos.z, x, z, P.pos.y + 0.5, P.pos.y + 0.5)) {
      g.position.set(x, UP.Map.floorHeightAt(x, z, P.pos.y, 0.45) + 0.3, z);
    } else g.position.copy(P.pos).add(new T.Vector3(0, 0.3, 0));
    setSupply(g);
    UP.HUD.eventBanner('EVENT: AMMUNITION SUPPLY DROP INBOUND', 3);
  }

  G.syncSupply = function (position) {
    if (Array.isArray(position) && position.length === 3 && position.every(Number.isFinite)) {
      const g = supplyMesh();
      const [x, y, z] = position;
      if (G._supply && g.position.x === x && g.position.y === y && g.position.z === z) return;
      g.position.set(x, y, z);
      setSupply(g);
    } else if (G._supply) {
      G._supply.group.visible = false;
      G._supply = null;
    }
  };

  /* ---------------- interactions ---------------- */
  function targetInteraction(P) {
    if (P.dead) return null;
    if (UP.Coop?.canRevive(P)) return { revive: true, label: 'REVIVE PARTNER' };
    const M = UP.Machines;
    // find nearest interactable
    let best = null, bestD = 1e9;
    const all = M.interactables.concat(G._supply ? [G._supply.interactable] : []);
    for (const it of all) {
      const { x: ix, y: iy, z: iz } = it;
      const d = Math.hypot(ix - P.pos.x, iz - P.pos.z);
      if (d < (it.r || 2.2) && d < bestD && Math.abs(P.pos.y + 1 - iy) < 1.6) {
        if (UP.Map.segmentBlocked(P.pos.x, P.pos.z, ix, iz, P.pos.y + 1.35, iy, it.door?.collider)) continue;
        const label = it.label(P);
        if (label !== null && label !== undefined) { best = { it, label }; bestD = d; }
      }
    }
    // barricade repair check
    const win = M.nearestWindow(P.pos.x, P.pos.y, P.pos.z);
    const canRepair = win && win.count < 5 && P.pos.y < 3;

    if (best && (!canRepair || bestD < 2.0)) return best;
    if (canRepair) return { window: win, label: win.count === 0 ? 'REBUILD BARRICADE' : `REINFORCE BARRICADE [${win.count}/5] +10` };
    return null;
  }

  function interactionId(it) {
    return it === G._supply?.interactable ? 'supply' : UP.Machines.interactables.indexOf(it);
  }

  G.updateInteractions = function (dt, P, held, show = false, request = null) {
    const target = show && G.localPaused ? null : targetInteraction(P);
    if (show) {
      if (target) {
        const { label, revive, window: win } = target;
        const progress = revive ? UP.Coop.revivePercent(P) : 0;
        const prefix = revive || win ? 'Hold «F»' : '«F»';
        UP.HUD.prompt(`<b>${prefix}</b>&nbsp; ${label}${progress ? ' ' + progress + '%' : ''}`,
          /(REQUIRES POWER|LIMIT|FULL|OWNED)/.test(label) && !label.includes('['));
      } else UP.HUD.hidePrompt();
    }
    if (show && UP.Coop?.isGuest()) return;
    if (target?.it && request !== null && request === interactionId(target.it)) target.it.use(P);
    if (target?.window && held) {
      P.repairT = (P.repairT || 0) - dt;
      if (P.repairT <= 0) {
        P.repairT = 0.42;
        UP.Machines.repairPlank(target.window, P);
      }
    } else P.repairT = 0;
  };

  function pressInteract() {
    const P = UP.Player, it = targetInteraction(P)?.it;
    if (it) {
      if (UP.Coop?.isGuest()) UP.Coop.queueUse(interactionId(it));
      else it.use(P);
    }
  }

  G.init = function () {
    initExplosions();
    G.unstuckCd = 0;
    document.addEventListener('keydown', e => {
      if (e.code === 'KeyF' && G.isRunning() && !G.localPaused && !UP.Player.dead) {
        G._keyF = true;
        if (!e.repeat) pressInteract();
      }
      if (e.code === 'KeyK' && !e.repeat && G.isRunning() && !G.localPaused) {
        G.tryUnstuck();
      }
    });
    document.addEventListener('keyup', e => { if (e.code === 'KeyF') G._keyF = false; });
  };

  /* Emergency unstuck: teleport the player to the spawn room.
     120 second cooldown, shown on the HUD. */
  G.tryUnstuck = function () {
    const P = UP.Player;
    if (G.unstuckCd > 0 || P.dead) return;
    P.placeOnFloor();
    G.unstuckCd = 120;
    UP.Audio.door({ x: 0, y: 1, z: 2 });
    UP.HUD.announce('RETURNED TO SPAWN', 1.6);
  };

  /* ---------------- run lifecycle ---------------- */
  G.start = function () {
    if (G._supplyMesh) G._supplyMesh.visible = false;
    G._supply = null;
    G._keyF = false;
    G.localPaused = false;
    for (const effect of explosions) { effect.t = 0; effect.mesh.visible = false; }
    UP.Map.resetDynamic();
    UP.Machines.reset();
    UP.Zombies.clear();
    UP.Powerups.clear();
    UP.Player.reset();
    G.state = 'intermission';
    G.intermission = 3;
    G.round = 0;
    G.toSpawn = 0;
    G.hordeT = 0;
    G.eventTimer = 55;
    G.pendingLoot = false;
    G.bossRound = false;
    G.unstuckCd = 0;
    G.effects = { INSTA: 0, DOUBLE: 0, FIRE: 0 };
    G._timeouts.length = 0;
    G.startTime = G.time;
    document.body.classList.remove('insta');
    UP.Zombies.instaKill = false;
    UP.HUD.refreshPerks();
    UP.HUD.announce('SURVIVE', 2.5);
    UP.Audio.startAmbience();
  };

  G.gameOver = function () {
    if (G.state === 'over') return;
    G.state = 'over';
    const P = UP.Player;
    const stats = {
      round: G.round, kills: P.kills, points: P.pointsEarned,
      headshots: P.headshots, time: G.time - G.startTime,
    };
    const improved = !UP.Coop?.isActive() && UP.Settings.saveBest({
      round: stats.round, kills: stats.kills, points: stats.points,
      headshots: stats.headshots, time: Math.floor(stats.time),
    });
    document.exitPointerLock && document.exitPointerLock();
    UP.Audio.stopAmbience();
    // fill game over screen
    document.getElementById('go-round').textContent = stats.round;
    document.getElementById('go-kills').textContent = stats.kills;
    document.getElementById('go-hs').textContent = stats.headshots;
    document.getElementById('go-points').textContent = stats.points;
    document.getElementById('go-time').textContent = UP.fmtTime(stats.time);
    document.getElementById('go-best').textContent = improved ? 'NEW PERSONAL BEST!' : '';
    document.getElementById('menu-root').hidden = false;
    UP.HUD.show(false);
    const goMenu = document.getElementById('gameover-menu');
    for (const id of ['main-menu', 'settings-menu', 'pause-menu']) {
      document.getElementById(id).hidden = true;
    }
    goMenu.hidden = false;
  };

  /* ---------------- main update ---------------- */
  G.update = function (dt) {
    if (G.state === 'menu' || G.state === 'over' || G.state === 'paused') return;
    if (UP.Coop?.isGuest()) {
      UP.Coop.updateGuest(dt);
      return;
    }
    G.time += dt;

    // timeouts
    for (let i = G._timeouts.length - 1; i >= 0; i--) {
      G._timeouts[i].t -= dt;
      if (G._timeouts[i].t <= 0) { const fn = G._timeouts[i].fn; G._timeouts.splice(i, 1); fn(); }
    }

    // effects timers
    for (const k of ['INSTA', 'DOUBLE', 'FIRE']) {
      if (G.effects[k] > 0) G.effects[k] = Math.max(0, G.effects[k] - dt);
    }
    if (G.effects.INSTA <= 0 && UP.Zombies.instaKill) {
      UP.Zombies.instaKill = false;
      document.body.classList.remove('insta');
    }
    if (G.unstuckCd > 0) G.unstuckCd = Math.max(0, G.unstuckCd - dt);
    if (G.hordeT > 0) G.hordeT -= dt;

    // intermission countdown
    if (G.state === 'intermission') {
      G.intermission -= dt;
      if (G.intermission <= 0) G.startRound(G.round + 1);
    }

    // spawner
    if (G.state === 'playing' && G.toSpawn > 0) {
      G.spawnTimer -= dt * (G.hordeT > 0 ? 2.2 : 1);
      if (G.spawnTimer <= 0) {
        if (spawnOne()) G.toSpawn--;
        G.spawnTimer = G.spawnInterval;
      }
    }

    // round complete
    if (G.state === 'playing' && G.toSpawn === 0 && UP.Zombies.countAlive() === 0) {
      G.endRound();
    }

    // random events
    if (G.round >= 3 && G.state === 'playing') {
      G.eventTimer -= dt;
      if (G.eventTimer <= 0) {
        G.eventTimer = UP.rand(50, 95);
        rollEvent();
      }
    }

    // systems
    const P = UP.Player;
    P.update(dt);
    UP.Coop?.updateHost(dt);
    if (G.state === 'over') return;
    UP.Zombies.update(dt, P, G, UP.Coop?.partner());
    UP.Machines.update(dt, G.time);
    UP.Powerups.update(dt);
    UP.Map.update(dt, G.time);
    G.updateInteractions(dt, P, G._keyF, true);
    UP.HUD.update(dt);
    UP.Audio.updateAmbience(dt, G.round);

    // explosions anim
    for (const e of explosions) {
      if (e.t > 0) {
        e.t -= dt;
        const f = 1 - Math.max(0, e.t) / e.duration;
        e.mesh.scale.setScalar(0.2 + f * e.r);
        e.mesh.material.opacity = e.opacity * (1 - f);
        if (e.t <= 0) e.mesh.visible = false;
      }
    }
  };

  window.UP.Game = G;
})();
