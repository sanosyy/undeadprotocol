/* UNDEAD PROTOCOL — powerups.js
   Floating power-up drops from kills, timed effects, ammo drops (scavenger). */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  const KINDS = {
    INSTA:    { color: 0xff3b3b, label: 'INSTA-KILL',  icon: 'X' },
    DOUBLE:   { color: 0xffd73b, label: 'DOUBLE POINTS', icon: '$' },
    MAXAMMO:  { color: 0x7fd4ff, label: 'MAX AMMO',    icon: 'A' },
    NUKE:     { color: 0x9aff5a, label: 'NUKE',         icon: 'N' },
    HEALTH:   { color: 0xff7ad4, label: 'FULL HEALTH', icon: '+' },
    FIRE:     { color: 0x3be2c8, label: 'FIRE SALE',   icon: 'F' },
    CARPENTER:{ color: 0xd4893b, label: 'CARPENTER',   icon: 'C' },
    AMMO:     { color: 0x9aa4ac, label: 'AMMO',        icon: 'r' },
  };

  const PU = {
    drops: [], time: 0, dropCooldown: 0,
  };

  const available = new Map();
  let nextDrop = 0;
  PU.init = function (scene) {
    const powerShape = new T.OctahedronGeometry(0.28, 0);
    const ammoShape = new T.BoxGeometry(0.34, 0.2, 0.24);
    const labelShape = new T.PlaneGeometry(0.66, 0.33);
    for (const [kind, info] of Object.entries(KINDS)) {
      const ammo = kind === 'AMMO';
      const finish = new T.MeshStandardMaterial({ color: ammo ? 0x4a5a3a : info.color,
        emissive: ammo ? 0x486632 : info.color, emissiveIntensity: ammo ? 0.58 : 1.4, roughness: 0.48 });
      const labelFinish = ammo ? null : new T.MeshBasicMaterial({
        map: UP.Tex.text(info.label, { size: 44, color: '#fff', bg: null, glow: '#' + new T.Color(info.color).getHexString() }),
        transparent: true, depthWrite: false,
      });
      const spare = [];
      for (let i = 0; i < (ammo ? 12 : 3); i++) {
        const g = new T.Group();
        const core = new T.Mesh(ammo ? ammoShape : powerShape, finish);
        core.position.y = ammo ? 0.35 : 0.50;
        g.add(core);
        const label = labelFinish ? new T.Mesh(labelShape, labelFinish) : null;
        if (label) { label.position.y = 1.05; g.add(label); }
        g.visible = false;
        scene.add(g);
        spare.push({ kind, g, core, label, t: 0, x: 0, y: 0, z: 0 });
      }
      available.set(kind, spare);
    }
  };

  /* Weighted random roll for kill drops. */
  PU.rollTable = [
    ['INSTA', 3], ['DOUBLE', 3], ['MAXAMMO', 3], ['NUKE', 2], ['HEALTH', 2],
    ['FIRE', 1.2], ['CARPENTER', 1.4],
  ];

  PU.maybeDrop = function (x, y, z) {
    if (PU.dropCooldown > 0) return false;
    if (PU.drops.length >= 2) return false;
    const kind = UP.weightedChoice(PU.rollTable);
    if (!PU.spawn(kind, x, y + 1.1, z)) return false;
    PU.dropCooldown = 14; // fairness pacing
    return true;
  };

  PU.spawn = function (kind, x, y, z, quiet = false) {
    const drop = available.get(kind)?.pop();
    if (!drop) return false;
    Object.assign(drop, { x, y, z, t: kind === 'AMMO' ? 30 : 25, id: ++nextDrop });
    drop.g.position.set(x, y, z);
    drop.g.visible = true;
    drop.core.rotation.y = 0;
    PU.drops.push(drop);
    if (!quiet && kind !== 'AMMO') UP.Audio.powerupDrop();
    return true;
  };

  PU.spawnAmmo = (x, y, z) => PU.spawn('AMMO', x, y, z);

  function release(drop) {
    drop.g.visible = false;
    available.get(drop.kind).push(drop);
  }

  PU.snapshot = () => PU.drops.map(d => [d.id, d.kind, d.x, d.y, d.z, d.t]);
  PU.syncSnapshot = function (rows) {
    const active = new Map();
    for (const row of rows.slice(0, 33)) {
      if (Array.isArray(row) && row.length === 6 && available.has(row[1]) &&
          [row[0], ...row.slice(2)].every(Number.isFinite)) active.set(row[0], row);
    }
    for (let i = PU.drops.length - 1; i >= 0; i--) {
      const d = PU.drops[i];
      if (!active.has(d.id)) { PU.drops.splice(i, 1); release(d); }
      else {
        d.t = active.get(d.id)[5];
        active.delete(d.id);
      }
    }
    for (const [id, kind, x, y, z, t] of active.values()) {
      if (PU.spawn(kind, x, y, z, true)) Object.assign(PU.drops[PU.drops.length - 1], { id, t });
    }
  };

  PU.apply = function (kind, P = UP.Player) {
    const G = UP.Game;
    UP.Audio.powerupPick(kind);
    switch (kind) {
      case 'INSTA':
        G.effects.INSTA = 30; UP.Zombies.instaKill = true;
        UP.Audio.instaSting();
        document.body.classList.add('insta');
        break;
      case 'DOUBLE': G.effects.DOUBLE = 30; break;
      case 'MAXAMMO':
        for (const recipient of new Set([P, UP.Player, UP.Coop?.partner()])) {
          if (recipient) for (const w of recipient.slots) if (w) recipient.refill(w);
        }
        break;
      case 'NUKE':
        G.nuke(P);
        break;
      case 'HEALTH':
        P.health = P.maxHealth;
        UP.Audio.heal();
        break;
      case 'FIRE':
        G.effects.FIRE = 60;
        break;
      case 'CARPENTER':
        for (const w of UP.Map.windows) {
          w.count = 5;
          for (const p of w.planks) { p.broken = false; p.mesh.visible = true; p.mesh.position.set(p.homeX, p.homeY, p.homeZ); }
        }
        P.addPoints(200);
        break;
      case 'AMMO':
        for (const w of P.slots) if (w) P.refill(w, w.reserve + Math.ceil(w.stats.mag * 1.5));
        UP.Audio.purchase();
        break;
    }
    UP.HUD.refreshPowerupHUD();
  };

  function animate(d, dt, i) {
    d.core.rotation.y += dt * 2.5;
    d.g.position.y = d.y + Math.sin(PU.time * 2.2 + i) * 0.14;
    if (d.label) d.label.lookAt(UP.Player.camera.position);
    d.g.visible = !(d.t < 5 && Math.sin(PU.time * 10) < 0);
  }

  PU.animateRemote = function (dt) {
    PU.time += dt;
    PU.drops.forEach((d, i) => animate(d, dt, i));
  };

  PU.update = function (dt) {
    PU.time += dt;
    PU.dropCooldown = Math.max(0, PU.dropCooldown - dt);
    const P = UP.Player, other = UP.Coop?.partner();
    const players = other ? [P, other] : [P];
    for (let i = PU.drops.length - 1; i >= 0; i--) {
      const d = PU.drops[i];
      d.t -= dt;
      animate(d, dt, i);
      let picker = null, best = 1.6;
      for (const player of players) {
        const { x, y, z } = player.pos, distance = Math.hypot(x - d.x, z - d.z);
        if (!player.dead && distance < best && Math.abs(y - d.y) < 2.2) {
          picker = player;
          best = distance;
        }
      }
      if (picker || d.t <= 0) {
        PU.drops.splice(i, 1);
        release(d);
        if (picker) PU.apply(d.kind, picker);
      }
    }
  };

  PU.clear = function () {
    for (const d of PU.drops) release(d);
    PU.drops.length = 0;
    PU.dropCooldown = 0;
    document.body.classList.remove('insta');
  };

  PU.KINDS = KINDS;
  window.UP.Powerups = PU;
})();
