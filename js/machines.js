/* UNDEAD PROTOCOL — machines.js
   Interactable economy: wall weapon buys, perk vending machines, mystery box,
   Pack-A-Punch, generator (power), armor station, barricade repair + doors. */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  const MAC = {
    scene: null,
    interactables: [],
    perks: [],
    wallBuys: [],
    box: null,
    pap: null,
    generator: null,
    armor: null,
    boxModels: {},
    ambientT: 0,
  };

  const _v = new T.Vector3();

  /* ===================  PERK MACHINE  =================== */
  const PERK_DEFS = [
    { id: 'revive', name: 'SECOND WIND', letter: 'V', color: 0x7fd4ff, cost: 500, idx: 0,
      desc: 'Auto-revive once' },
    { id: 'jug', name: 'JUGGER-NOG', letter: 'J', color: 0xe23b3b, cost: 2500, idx: 1,
      desc: '+150 max health' },
    { id: 'quick', name: 'QUICK HANDS', letter: 'Q', color: 0x62e262, cost: 2500, idx: 2,
      desc: 'Faster reloads' },
    { id: 'rapid', name: 'RAPID FIRE', letter: 'F', color: 0xf79348, cost: 2500, idx: 3,
      desc: '+30% fire rate' },
    { id: 'overcharge', name: 'OVERCHARGE', letter: 'O', color: 0xb03be2, cost: 3000, idx: 4,
      desc: '+50% damage' },
    { id: 'stamin', name: 'STAMIN-UP', letter: 'S', color: 0xe7b72d, cost: 2000, idx: 5,
      desc: 'Move faster' },
    { id: 'deadeye', name: 'DEADEYE', letter: 'E', color: 0x4388ed, cost: 2500, idx: 6,
      desc: '+50% headshots' },
    { id: 'scav', name: 'SCAVENGER', letter: 'G', color: 0x9cab59, cost: 1500, idx: 7,
      desc: 'More ammo drops' },
    { id: 'cold', name: 'COLD SNAP', letter: '*', color: 0x91d9ed, cost: 1850, idx: 8,
      desc: 'On damage, briefly slows nearby infected' },
  ];

  function buildPerkMachine(def, x, y, z, ry, needsPower = true) {
    const cabinet = UP.Equipment.buildCabinet(def.id, def.color);
    const g = cabinet.root;
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const nameSign = new T.Mesh(new T.PlaneGeometry(0.80, 0.20),
      new T.MeshBasicMaterial({ map: UP.Tex.text([def.name, `${def.cost} POINTS`], {
        size: 43, font: ['Arial','Georgia','Impact','Impact','Consolas','Georgia','Consolas','Arial','Consolas'][def.idx],
        color: '#edf6ef', bg: '#162128', glow: 'transparent',
      }) }));
    nameSign.position.set(0, 1.807, 0.445);
    g.add(nameSign);
    MAC.scene.add(g);

    const machine = { def, group: g, cabinet, needsPower };
    MAC.perks.push(machine);
    MAC.interactables.push({
      x: x + Math.sin(ry) * 0.57, y: y + 1, z: z + Math.cos(ry) * 0.57, r: 2.1,
      machine,
      label(P = UP.Player) {
        if (P.perks[def.id] && def.id !== 'revive') return `OWNED — ${def.name}`;
        if (def.id === 'revive' && P.perks.revive) return `OWNED — SECOND WIND`;
        const count = Object.keys(P.perks).length - (P.reviveUsed ? 1 : 0);
        if (count >= 4) return `PERK LIMIT REACHED`;
        if (needsPower && !UP.Map.powerOn) return `${def.name} — REQUIRES POWER`;
        return `BUY ${def.name} [${def.cost}]`;
      },
      use(P = UP.Player) {
        if (P.drinkT > 0) return;
        if (P.perks[def.id] && def.id !== 'revive') return;
        const count = Object.keys(P.perks).length - (P.reviveUsed ? 1 : 0);
        if (count >= 4 || (needsPower && !UP.Map.powerOn) || !P.spend(def.cost)) { P.deny(); return; }
        applyPerk(P, def.id);
        UP.Audio.perkJingle(def.idx);
        if (P === UP.Player) UP.HUD.refreshPerks();
        P.announce(def.name, 1.4);
        cabinet.dispense = 0;
        P.beginDrink(def.color);
      },
    });
    return machine;
  }

  function applyPerk(P, id) {
    P.perks[id] = true;
    switch (id) {
      case 'revive': P.reviveUsed = false; break;
      case 'jug': P.maxHealth = 250; P.health = 250; break;
      case 'stamin': P.staminaMax = 8; P.stamina = 8; break;
    }
  }

  /* ===================  WALL BUY  =================== */
  function buildWallBuy(defId, x, y, z, ry) {
    const def = UP.Weapons.DEFS[defId];
    const g = new T.Group();
    g.position.set(x, y + 1.35, z);
    g.rotation.y = ry;
    // chalk outline sign
    const sign = new T.Mesh(new T.PlaneGeometry(2.4, 0.85),
      new T.MeshBasicMaterial({ map: UP.Tex.text([def.name, def.cost ? `${def.cost} POINTS` : ''],
        { size: 40, color: '#ffe9b0', bg: 'rgba(20,16,8,.6)', glow: '#ffb84d' }), transparent: true }));
    g.add(sign);
    // mini weapon model — laid diagonally, pointing out into the room
    const model = UP.Weapons.buildModel(def, 0);
    model.scale.multiplyScalar(1.6);
    model.position.set(0, -0.48, 0.2);
    model.rotation.set(0.05, Math.PI - 0.45, 0.12);
    g.add(model);
    MAC.scene.add(g);
    MAC.wallBuys.push(g);

    MAC.interactables.push({
      x, y: y + 1, z, r: 2.0,
      label(P = UP.Player) {
        const owned = P.findWeapon(def.id);
        if (owned) {
          if (owned.reserve >= owned.stats.reserve) return `${def.name} — AMMO FULL`;
          return `AMMO ${def.name} [${def.cost / 2}]`;
        }
        return `BUY ${def.name} [${def.cost}]`;
      },
      use(P = UP.Player) {
        const owned = P.findWeapon(def.id);
        if (owned) {
          if (owned.reserve >= owned.stats.reserve || !P.spend(def.cost / 2)) { P.deny(); return; }
          P.refill(owned);
          UP.Audio.purchase();
        } else {
          if (!P.spend(def.cost)) { P.deny(); return; }
          P.giveWeapon(def.id, 0);
          UP.Audio.purchase();
          P.announce(def.name, 1.2);
        }
      },
    });
  }

  /* ===================  MYSTERY BOX  =================== */
  const BOX_SPOTS = [
    { x: -3.50, y: 0, z: 5.10, yaw: Math.PI, roomId: 'A' },
    { x: 3.75, y: 0, z: -15.10, yaw: Math.PI, roomId: 'B' },
    { x: 19, y: -3, z: 17.15, yaw: 0, roomId: 'G' },
    { x: 7.2, y: -3, z: 27.8, yaw: -Math.PI / 2, roomId: 'F' },
    { x: 18.18, y: 0, z: -8.25, yaw: Math.PI / 2, roomId: 'H' },
    { x: 10.35, y: -3, z: 44.83, yaw: Math.PI, roomId: 'J' },
    { x: 24.32, y: 0, z: 2.24, yaw: Math.PI, roomId: 'K' },
  ];

  function setBoxSpot(index) {
    const { x, y, z, yaw } = BOX_SPOTS[index];
    MAC.box.spotIdx = index;
    MAC.box.g.position.set(x, y, z);
    MAC.box.g.rotation.y = yaw;
    const { collider } = MAC.box;
    const [dx, dz] = Math.abs(Math.sin(yaw)) > 0.5 ? [0.48, 0.77] : [0.77, 0.48];
    Object.assign(collider, { x1: x - dx, x2: x + dx, y1: y, y2: y + 0.74, z1: z - dz, z2: z + dz });
  }

  MAC.syncBox = function (index, angle, state, offerId, shownId) {
    const b = MAC.box;
    if (BOX_SPOTS[index] && MAC.box.spotIdx !== index) setBoxSpot(index);
    b.lid.rotation.x = angle;
    b.state = state;
    b.offerId = Object.hasOwn(UP.Weapons.DEFS, offerId) ? offerId : null;
    const display = state === 'offer' ? b.offerId : state === 'spinning' ? shownId : null;
    if (b.shownId === display) return;
    for (const model of Object.values(MAC.boxModels)) model.visible = false;
    b.shownId = Object.hasOwn(UP.Weapons.DEFS, display) ? display : null;
    if (b.shownId) {
      const model = boxModel(b.shownId);
      model.visible = true;
      model.position.y = 1.0;
    }
  };

  function buildMysteryBox() {
    const model = UP.Equipment.buildReward('cache', 0x55cabb);
    const g = model.root, lid = model.parts.lid;
    // "?" sign
    const q = new T.Sprite(new T.SpriteMaterial({ map: UP.Tex.text('?', { size: 90, color: '#85e2d6', bg: null, glow: 'transparent' }), depthWrite: false }));
    q.position.set(0, 1.68, 0);
    q.scale.set(0.64, 0.64, 1);
    g.add(q);
    const beam = new T.PointLight(0x3be2c8, 0.9, 6, 2);
    beam.position.set(0, 1.4, 0);
    g.add(beam);
    MAC.scene.add(g);

    MAC.box = {
      g, lid, accent: model.accent, q, beam, spotIdx: 0, uses: 0, collider: {},
      state: 'closed', t: 0, offerId: null, cycleT: 0, cycleN: 0, offerT: 0,
    };
    setBoxSpot(0);

    MAC.interactables.push({
      dynamic: true,
      get x() { return MAC.box.g.position.x; },
      get y() { return MAC.box.g.position.y + 1; },
      get z() { return MAC.box.g.position.z; },
      r: 2.3,
      label() {
        const b = MAC.box;
        if (b.state === 'closed') {
          const cost = UP.Game.effects.FIRE > 0 ? 10 : 500;
          return `MYSTERY BOX [${cost}]`;
        }
        if (b.state === 'offer' && b.offerId) {
          const st = UP.Weapons.stats(UP.Weapons.DEFS[b.offerId], 0);
          return `TAKE ${st.name}`;
        }
        return null;
      },
      use(P = UP.Player) {
        const b = MAC.box;
        if (b.state === 'closed') {
          const cost = UP.Game.effects.FIRE > 0 ? 10 : 500;
          if (!P.spend(cost)) { P.deny(); return; }
          b.state = 'spinning';
          b.t = 0; b.cycleT = 0; b.cycleN = 0;
          b.uses++;
          b.offerId = UP.Weapons.boxRoll();
          UP.Audio.boxOpen();
        } else if (b.state === 'offer') {
          P.giveWeapon(b.offerId, 0);
          b.state = 'closing';
          b.t = 0;
          UP.Audio.purchase();
          const st = UP.Weapons.stats(UP.Weapons.DEFS[b.offerId], 0);
          P.announce(st.name, 1.4);
          hideOffer();
        }
      },
    });
  }

  function hideOffer() {
    const b = MAC.box;
    for (const model of Object.values(MAC.boxModels)) model.visible = false;
    b.offerId = b.shownId = null;
  }

  function boxModel(id) {
    if (!MAC.boxModels[id]) {
      const model = UP.Weapons.buildModel(UP.Weapons.DEFS[id], 0);
      model.position.set(0, 1.2, 0);
      model.scale.multiplyScalar(2.2);
      MAC.box.g.add(model);
      MAC.boxModels[id] = model;
    }
    return MAC.boxModels[id];
  }

  /* ===================  PACK-A-PUNCH  =================== */
  function buildPap(x, y, z, ry) {
    const model = UP.Equipment.buildReward('press', 0xdf84cb);
    const g = model.root;
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const sign = new T.Mesh(new T.PlaneGeometry(1.22, 0.215),
      new T.MeshBasicMaterial({ map: UP.Tex.text(['PACK-A-PUNCH', 'WEAPON FORGE'], { size: 42, color: '#f3caec', bg: '#1a1927', glow: 'transparent' }) }));
    sign.position.set(0, 1.649, 0.424);
    g.add(sign);
    const light = new T.PointLight(0xff5fd7, 0, 5, 2);
    light.position.set(0, 1.6, 0.5);
    g.add(light);
    MAC.scene.add(g);
    MAC.pap = { g, slotMat: model.accent, gear: model.parts.rotor, tray: model.parts.tray, light, workpiece: null };

    MAC.interactables.push({
      x: x + Math.sin(ry) * 0.63, y: y + 1, z: z + Math.cos(ry) * 0.63, r: 2.1,
      label(P = UP.Player) {
        const w = P.curWeapon();
        if (!UP.Map.powerOn) return 'PACK-A-PUNCH — REQUIRES POWER';
        if (!w) return null;
        if (MAC.papPending || MAC.remotePap) return 'UPGRADING...';
        if (w.tier >= 3) return `${w.stats.name} — MAX TIER`;
        const cost = UP.Weapons.PAP_TIERS[w.tier + 1].cost;
        return `UPGRADE ${w.stats.name} [${cost}]`;
      },
      use(P = UP.Player) {
        if (!UP.Map.powerOn) { P.deny(); return; }
        if (MAC.papPending) return;
        const w = P.curWeapon();
        if (!w || w.tier >= 3) return;
        const cost = UP.Weapons.PAP_TIERS[w.tier + 1].cost;
        if (!P.spend(cost)) { P.deny(); return; }
        MAC.papPending = { player: P, slot: P.cur, weapon: w, cost, t: 2.4 };
        const workpiece = UP.Weapons.buildModel(w.def, w.tier);
        workpiece.position.set(0, 0.13, 0);
        workpiece.rotation.y = Math.PI / 2;
        workpiece.scale.multiplyScalar(0.82);
        MAC.pap.tray.add(workpiece);
        MAC.pap.workpiece = workpiece;
        UP.Audio.papWork();
        P.beginPap(2.4);
      },
    });
  }

  function clearWorkpiece() {
    const pap = MAC.pap;
    if (pap.workpiece) pap.tray.remove(pap.workpiece);
    pap.workpiece = null;
    pap.tray.position.z = 0.42;
  }

  /* ===================  GENERATOR  =================== */
  function buildGenerator(x, y, z) {
    const g = new T.Group();
    g.position.set(x, y, z);
    const bodyMat = new T.MeshStandardMaterial({ map: UP.Tex.metal(2, 2), roughness: 0.55, metalness: 0.65 });
    const body = new T.Mesh(new T.BoxGeometry(2.6, 1.7, 1.6), bodyMat);
    body.position.y = 0.85; body.castShadow = true;
    g.add(body);
    const pipe1 = new T.Mesh(new T.CylinderGeometry(0.22, 0.22, 1.2, 10), bodyMat);
    pipe1.position.set(0.9, 2.2, 0);
    g.add(pipe1);
    const leverBase = new T.Mesh(new T.BoxGeometry(0.4, 1.0, 0.3), bodyMat);
    leverBase.position.set(-1.05, 1.9, 0);
    g.add(leverBase);
    const lever = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 0.9, 8),
      new T.MeshStandardMaterial({ color: 0xe23b3b, roughness: 0.4 }));
    lever.position.set(-1.05, 2.0, 0.35);
    lever.rotation.x = -0.9;
    g.add(lever);
    const lampMat = new T.MeshStandardMaterial({ color: 0x111111, emissive: 0xff2222, emissiveIntensity: 1 });
    const lamp = new T.Mesh(new T.SphereGeometry(0.09, 8, 6), lampMat);
    lamp.position.set(0, 1.78, 0.85);
    g.add(lamp);
    const sign = new T.Mesh(new T.PlaneGeometry(2.0, 0.55),
      new T.MeshBasicMaterial({ map: UP.Tex.text(['MAIN GENERATOR'], { size: 38, color: '#ffd76a', glow: '#ff9d2e' }), transparent: true }));
    sign.position.set(0, 1.2, 0.85);
    g.add(sign);
    MAC.scene.add(g);
    MAC.generator = { g, lever, lampMat };

    MAC.interactables.push({
      x, y: y + 1, z, r: 2.6,
      label() {
        if (UP.Map.powerOn) return 'GENERATOR ONLINE';
        return 'ACTIVATE GENERATOR';
      },
      use(P = UP.Player) {
        if (UP.Map.powerOn) return;
        UP.Map.setPower(true);
        MAC.generator.lever.rotation.x = 0.9;
        MAC.generator.lampMat.emissive.setHex(0x22ff44);
        UP.Audio.generator({ x, y, z });
        setPoweredVisuals(true);
        P.announce('POWER RESTORED', 2.2);
      },
    });
  }

  /* ===================  ARMOR STATION  =================== */
  function buildArmor(x, y, z, ry) {
    const g = new T.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const bodyMat = new T.MeshStandardMaterial({ color: 0x25303a, roughness: 0.6, metalness: 0.4 });
    const bench = new T.Mesh(new T.BoxGeometry(1.6, 0.9, 0.7), bodyMat);
    bench.position.y = 0.45; bench.castShadow = true;
    g.add(bench);
    const vestMat = new T.MeshStandardMaterial({ color: 0x2c4a66, emissive: 0x1c3a55, emissiveIntensity: 0.5, roughness: 0.5 });
    const vest = new T.Mesh(new T.BoxGeometry(0.55, 0.6, 0.3), vestMat);
    vest.position.y = 1.05;
    g.add(vest);
    const sign = new T.Mesh(new T.PlaneGeometry(1.7, 0.55),
      new T.MeshBasicMaterial({ map: UP.Tex.text(['BODY ARMOR', '500 — FULL PLATE'], { size: 34, color: '#7ecbff', glow: '#7ecbff' }), transparent: true }));
    sign.position.set(0, 1.75, 0);
    g.add(sign);
    MAC.scene.add(g);
    MAC.armor = { g, vestMat };

    MAC.interactables.push({
      x, y: y + 1, z, r: 2.0,
      label(P = UP.Player) {
        if (P.armor >= 100) return 'ARMOR AT FULL';
        return `BODY ARMOR [500]`;
      },
      use(P = UP.Player) {
        if (P.armor >= 100 || !P.spend(500)) { P.deny(); return; }
        P.armor = 100;
        UP.Audio.purchase();
        P.announce('ARMOR EQUIPPED', 1.2);
      },
    });
  }

  /* ===================  DOORS + BARRICADES (prompts)  =================== */
  function registerDoors() {
    for (const door of UP.Map.doors) {
      MAC.interactables.push({
        x: door.x, y: door.yBase + 1, z: door.z, r: 2.4,
        door,
        label() {
          if (door.opened) return null;
          if (door.needsPower && !UP.Map.powerOn) return `${door.name} — REQUIRES POWER`;
          return `OPEN ${door.name} [${door.cost}]`;
        },
        use(P = UP.Player) {
          if (door.opened) return;
          if ((door.needsPower && !UP.Map.powerOn) || !P.spend(door.cost)) { P.deny(); return; }
          UP.Map.openDoor(door);
          UP.Audio.door({ x: door.x, y: door.yBase + 1, z: door.z });
          P.announce(door.name, 1.2);
        },
      });
    }
  }

  /* Barricade repair is a hold-interaction handled by game, expose helper */
  MAC.nearestWindow = function (px, py, pz) {
    let best = null, bd = 3.2;
    if (Math.abs(py) > 1.15) return null;
    for (const w of UP.Map.windows) {
      if ((px - w.cx) * w.outX + (pz - w.cz) * w.outZ >= 0) continue;
      const d = Math.hypot(w.cx - px, w.cz - pz);
      if (d < bd) { bd = d; best = w; }
    }
    return best;
  };
  MAC.repairPlank = function (win, P = UP.Player) {
    // find first broken plank from top
    for (let i = 4; i >= 0; i--) {
      const p = win.planks[i];
      if (p.broken) {
        UP.Map.restorePlank(win, p);
        win.count++;
        UP.Audio.plank({ x: win.cx, y: 1, z: win.cz });
        P.addPoints(10);
        UP.Coop?.recordRepair(P);
        return true;
      }
    }
    return false;
  };

  /* ===================  build all  =================== */
  MAC.build = function (scene) {
    MAC.scene = scene;
    const { forge, quick, stamin, cold } = UP.Map.stations;
    buildPerkMachine(PERK_DEFS[0], 4.45, 0, -5.32, 0, false);     // revive — spawn (works w/o power)
    buildPerkMachine(PERK_DEFS[1], 12.5, 0, -27.1, 0);         // jug — lab
    buildPerkMachine(PERK_DEFS[2], quick.x, quick.y, quick.z, quick.yaw);
    buildPerkMachine(PERK_DEFS[3], 27.0, 0, -19.4, -Math.PI / 2); // rapid — generator
    buildPerkMachine(PERK_DEFS[4], 23.2, -3, 17.2, 0);      // overcharge — vault
    buildPerkMachine(PERK_DEFS[5], stamin.x, stamin.y, stamin.z, stamin.yaw);
    buildPerkMachine(PERK_DEFS[6], 12.0, 5, -26.8, 0);          // deadeye — roof
    buildPerkMachine(PERK_DEFS[7], -17.6, 0, -2.2, 0);          // scav — medical
    buildPerkMachine(PERK_DEFS[8], cold.x, cold.y, cold.z, cold.yaw);

    buildWallBuy('smg', 12.5, 0, -2.8, 0);
    buildWallBuy('shotgun', 12.5, 0, 2.8, Math.PI);
    buildWallBuy('lmg', 21.76, 0, -2.16, -Math.PI / 2);
    buildWallBuy('dmr', -13.8, 0, -16, Math.PI / 2);
    buildWallBuy('ak', 13.8, 0, -26, -Math.PI / 2);
    buildWallBuy('sniper', 27.8, 0, -23, -Math.PI / 2);
    buildWallBuy('sentinel', 13.48, 0, -7.6, -Math.PI / 2);
    buildWallBuy('smg', -9.7, -3, 24, Math.PI / 2);
    buildWallBuy('lmg', -4.22, -3, 38.8, Math.PI / 2);
    buildWallBuy('sidewinder', 2.76, 0, -5.77, 0);
    buildWallBuy('ranger', -5.75, 0, -2.88, Math.PI / 2);
    buildWallBuy('rivet', 28.78, 0, 1.32, -Math.PI / 2);

    buildMysteryBox();
    buildPap(forge.x, forge.y, forge.z, forge.yaw);
    buildGenerator(23, 0, -23);
    buildArmor(-16.5, 0, 2.3, Math.PI);
    registerDoors();
  };

  function setPoweredVisuals(on) {
    if (MAC.pap) {
      MAC.pap.light.intensity = on ? 1.1 : 0;
      MAC.pap.slotMat.emissiveIntensity = on ? 1.0 : 0.15;
    }
  }
  MAC.setPoweredVisuals = setPoweredVisuals;
  MAC.syncPower = function (on) {
    MAC.generator.lever.rotation.x = on ? 0.9 : -0.9;
    MAC.generator.lampMat.emissive.setHex(on ? 0x22ff44 : 0xff2222);
    setPoweredVisuals(on);
  };

  MAC.reset = function () {
    const b = MAC.box;
    b.state = 'closed'; b.t = 0; b.uses = 0; b.offerId = null; b.spotIdx = 0;
    hideOffer();
    setBoxSpot(0);
    b.lid.rotation.x = 0;
    b.beam.intensity = 0.9;
    MAC.ambientT = 0;
    MAC.papPending = null;
    MAC.remotePap = false;
    clearWorkpiece();
    MAC.generator.lever.rotation.x = -0.9;
    MAC.generator.lampMat.emissive.setHex(0xff2222);
    for (const m of MAC.perks) {
      m.cabinet.readiness = m.needsPower ? 0 : 1;
      m.cabinet.dispense = -1;
      m.cabinet.parts.rotor.rotation.z = 0;
      UP.Equipment.animateCabinet(m.cabinet, !m.needsPower, 0, 0);
    }
    MAC.pap.light.intensity = 0;
    MAC.pap.slotMat.emissiveIntensity = 0.15;
    if (MAC.armor) MAC.armor.vestMat.emissiveIntensity = 0.5;
  };

  /* ===================  per-frame  =================== */
  MAC.animateFixtures = function (dt, time) {
    const p = UP.Player.pos;
    MAC.ambientT -= dt;
    for (const m of MAC.perks) {
      const powered = !m.needsPower || UP.Map.powerOn;
      UP.Equipment.animateCabinet(m.cabinet, powered, dt, time + m.def.idx * 0.6);
      const at = m.group.position;
      if (powered && MAC.ambientT <= 0 && Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z) < 3.4) {
        UP.Audio.perkIdle(m.def.idx, { x: at.x, y: at.y + 1.1, z: at.z });
        MAC.ambientT = 2.3;
      }
    }
    // pap gear spin
    if (UP.Map.powerOn) MAC.pap.gear.rotation.z += dt * (MAC.papPending || MAC.remotePap ? 6.2 : 1.2);
  };

  MAC.update = function (dt, time) {
    MAC.animateFixtures(dt, time);
    const b = MAC.box;

    // mystery box animation
    if (b.state === 'spinning') {
      b.t += dt;
      b.lid.rotation.x = -Math.min(b.t * 3, 1.9); // negative = lid swings up and back
      b.beam.intensity = 1.4 + Math.sin(b.t * 12) * 0.5;
      b.cycleT -= dt;
      if (b.cycleT <= 0) {
        b.cycleT = 0.13;
        b.cycleN++;
        const ids = Object.keys(UP.Weapons.DEFS);
        const id = ids[b.cycleN % ids.length];
        for (const k in MAC.boxModels) MAC.boxModels[k].visible = false;
        boxModel(id).visible = true;
        b.shownId = id;
        b.offerId2 = id;
        UP.Audio.boxTick();
      }
      if (b.t > 2.6) {
        b.state = 'offer';
        b.offerT = 8;
        for (const k in MAC.boxModels) MAC.boxModels[k].visible = false;
        const offer = boxModel(b.offerId);
        offer.visible = true;
        offer.position.y = 1.0;
        const def = UP.Weapons.DEFS[b.offerId];
        if (def.boxWeight <= 1) UP.Audio.boxRare(); // legendary!
        UP.HUD.announce(UP.Weapons.stats(def, 0).name, 1.6);
      }
    } else if (b.state === 'offer') {
      b.offerT -= dt;
      const m = MAC.boxModels[b.offerId];
      if (m) {
        m.position.y = 1.0 + Math.sin(time * 2) * 0.1;
        m.rotation.y += dt * 0.8;
      }
      b.beam.intensity = 1.2 + Math.sin(time * 6) * 0.3;
      if (b.offerT <= 0) {
        b.state = 'closing';
        b.t = 0;
        hideOffer();
      }
    } else if (b.state === 'closing') {
      b.t += dt;
      b.lid.rotation.x = -Math.max(0, 1.9 - b.t * 3);
      b.beam.intensity = Math.max(0.9, 1.4 - b.t);
      if (b.t > 0.8) {
        b.state = 'closed';
        b.lid.rotation.x = 0;
        b.beam.intensity = 0.9;
        // relocate?
        if (b.uses > 0 && b.uses % 8 === 0) relocateBox();
      }
    } else {
      b.beam.intensity = 0.9 + Math.sin(time * 2) * 0.15;
      b.q.position.y = 1.68 + Math.sin(time * 2) * 0.045;
    }
    b.accent.emissiveIntensity = 0.4 + b.beam.intensity * 0.33;

    // pack-a-punch pending
    if (MAC.papPending) {
      MAC.papPending.t -= dt;
      const t = UP.clamp(MAC.papPending.t / 2.4, 0, 1);
      MAC.pap.slotMat.emissiveIntensity = 0.64 + Math.sin(time * 6) * 0.2;
      MAC.pap.tray.position.z = 0.42 - Math.sin(t * Math.PI) * 0.33;
      if (MAC.papPending.t <= 0) {
        const { player: P, slot, weapon, cost } = MAC.papPending;
        const upgraded = P.slots[slot] === weapon ? P.upgradeWeapon(slot) : null;
        if (!upgraded) P.points += cost;
        clearWorkpiece();
        MAC.papPending = null;
        MAC.pap.slotMat.emissiveIntensity = 1.0;
        UP.Audio.papDone();
        P.announce(upgraded ? 'WEAPON UPGRADED' : 'UPGRADE REFUNDED', 1.8);
      }
    }
  };

  function relocateBox() {
    const b = MAC.box;
    const rooms = UP.Map.rooms;
    const choices = BOX_SPOTS.flatMap((spot, index) => index !== b.spotIdx && rooms[spot.roomId].accessible ? [index] : []);
    if (!choices.length) return false;
    const index = UP.choice(choices);
    setBoxSpot(index);
    UP.Audio.boxMoved();
    UP.HUD.announce(`MYSTERY BOX → ${rooms[BOX_SPOTS[index].roomId].name}`, 2);
    return true;
  }
  MAC.forceRelocate = () => MAC.box.state === 'closed' && relocateBox();

  MAC.PERK_DEFS = PERK_DEFS;
  window.UP.Machines = MAC;
})();
