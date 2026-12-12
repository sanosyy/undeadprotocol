/* Host-side rules for the co-op break between waves. */
'use strict';
(function () {
  const duration = 18;

  function create(round) {
    return { round, kit: 0, repairs: 0 };
  }

  function nearby(a, b) {
    const p = a.pos, q = b.pos;
    return Math.abs(p.y - q.y) < 0.95 && Math.hypot(p.x - q.x, p.z - q.z) < 3.5 &&
      !UP.Map.segmentBlocked(p.x, p.z, q.x, q.z, p.y + 1.1, q.y + 1.1);
  }

  function supply(state, a, b, choice, secondChoice) {
    if (state.kit || a.dead || !b || b.dead || choice !== secondChoice ||
        (choice !== 1 && choice !== 2) || !nearby(a, b)) return;
    state.kit = choice;
    const label = choice === 1 ? 'TEAM AMMO SUPPLIED' : 'TEAM ARMOR PATCHED';
    for (const player of [a, b]) {
      if (choice === 1) {
        for (const w of player.slots) {
          if (w && w.reserve < w.stats.reserve) player.refill(w, w.reserve + Math.ceil(w.stats.reserve * 0.3));
        }
      } else player.armor = Math.min(100, player.armor + 25);
      player.announce(label, 1.4);
    }
  }

  function repair(state, a, b, player) {
    if (!b || state.repairs === 3 || (player !== a && player !== b)) return;
    state.repairs |= player === a ? 1 : 2;
    if (state.repairs === 3) {
      for (const teammate of [a, b]) {
        teammate.addPoints(75);
        teammate.announce('REPAIR RELAY COMPLETE', 1.4);
      }
    }
  }

  UP.CoopPrep = { duration, create, nearby, supply, repair };
})();
