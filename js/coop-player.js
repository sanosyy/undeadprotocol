/* Host-side partner inventory and shared rules for downed players. */
'use strict';
(function () {
  const T = window.THREE;
  const bleedTime = 25, reviveTime = 2;

  function down(player) {
    player.dead = true;
    player.health = 0;
    player.bleed = bleedTime;
    player.reviveProgress = 0;
    if (player === UP.Player) {
      player.clearInput();
      player.vel.set(0, 0, 0);
    }
  }

  function revive(player, health) {
    player.dead = false;
    player.health = health;
    player.bleed = player.reviveProgress = 0;
    player.lastHurt = player === UP.Player ? player.time : UP.Game.time;
  }

  function canRevive(helper, player) {
    if (!helper || helper.dead || !player?.dead || player.bleed <= 0) return false;
    const a = helper.pos, b = player.pos;
    return Math.abs(a.y - b.y) < 0.95 && Math.hypot(a.x - b.x, a.z - b.z) < 2.25 &&
      !UP.Map.segmentBlocked(a.x, a.z, b.x, b.z, a.y + 1.05, b.y + 0.55);
  }

  function tickDowned(player, helper, holding, dt) {
    if (!player.dead || player.bleed <= 0) return;
    player.reviveProgress = holding && canRevive(helper, player) ? player.reviveProgress + dt : 0;
    if (player.reviveProgress >= reviveTime) {
      revive(player, Math.max(50, Math.round(player.maxHealth * 0.5)));
      player.announce('REVIVED', 1.4);
      helper.announce('PARTNER REVIVED', 1.4);
      return;
    }
    player.bleed = Math.max(0, player.bleed - dt);
    if (player.bleed === 0) player.reviveProgress = 0;
  }

  function floorNear(pos) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
      const x = pos.x + dx, z = pos.z + dz;
      const y = UP.Map.playableFloorAt(x, z, pos.y + 0.3, pos.y - 1.5);
      if (y !== null && UP.Player.canStandAt(x, y, z) &&
          !UP.Map.segmentBlocked(pos.x, pos.z, x, z, pos.y + 1.05, y + 1.05)) return [x, y, z];
    }
    return [0, 0, 2];
  }

  function create() {
    const P = UP.Player;
    let nextWeapon = 0, nextNote = 0, nextHit = 0;

    function weapon(name, tier) {
      const def = UP.Weapons.DEFS[name], stats = UP.Weapons.stats(def, tier);
      return { def, tier, stats, mag: stats.mag, reserve: stats.reserve, roomWeapon: ++nextWeapon, roomAmmo: 0 };
    }

    return {
      pos: new T.Vector3(1.15, 0, 2), crouch: false, yaw: 0, health: 100, maxHealth: 100, armor: 0,
      perks: {}, dead: false, bleed: 0, reviveProgress: 0, lastHurt: -10,
      points: 500, pointsEarned: 0, kills: 0, headshots: 0,
      notify: null, hitFeedback: null,
      cur: 1, selectedId: null, slots: [weapon('m1911', 0), weapon('ranger', 0)],
      held: false, action: null, repairT: 0, drinkT: 0, busy: 0, spawnId: 0, spawn: null,
      addPoints: P.addPoints, spend: P.spend,
      curWeapon() { return this.slots[this.cur]; },
      findWeapon: P.findWeapon,
      giveWeapon(name, tier = 0) {
        const empty = this.slots.indexOf(null), slot = empty >= 0 ? empty : this.cur;
        const w = this.slots[slot] = weapon(name, tier);
        this.cur = slot;
        this.selectedId = w.roomWeapon;
        return slot;
      },
      upgradeWeapon(slot) {
        const old = this.slots[slot], w = this.slots[slot] = weapon(old.def.id, old.tier + 1);
        w.reserve = Math.min(w.stats.reserve, Math.max(old.reserve, Math.round(w.stats.reserve * 0.5)));
        return w;
      },
      refill(w, limit = w.stats.reserve) {
        P.refill(w, limit);
        w.roomAmmo++;
      },
      announce(message, duration) { this.notify = [++nextNote, 'announce', message, duration]; },
      deny() { this.notify = [++nextNote, 'deny']; },
      beginDrink(color) {
        const [ , , message, duration] = this.notify;
        this.notify = [++nextNote, 'drink', message, duration, color];
        this.drinkT = 1.05;
      },
      beginPap(duration) {
        this.notify = [++nextNote, 'pap', '', duration];
        this.busy = duration;
      },
      hit(part, killed, points) { this.hitFeedback = [++nextHit, part === 'head', killed, points]; },
      damage(amount) {
        if (this.dead) return;
        const absorbed = Math.min(this.armor, amount * 0.6);
        this.armor -= absorbed;
        this.health = Math.max(0, this.health - (amount - absorbed));
        this.lastHurt = UP.Game.time;
        if (this.health !== 0) {
          if (amount > absorbed) UP.Game.coldSnap(this);
          return;
        }
        if (this.perks.revive && !this.reviveUsed) {
          this.perks.revive = false;
          this.reviveUsed = true;
          revive(this, this.maxHealth * 0.5);
          this.announce('SECOND WIND', 1.6);
        } else down(this);
      },
    };
  }

  UP.CoopPlayer = { create, down, revive, canRevive, tickDowned, floorNear, reviveTime };
})();
