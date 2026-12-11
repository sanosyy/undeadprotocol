/* UNDEAD PROTOCOL — weapons.js
   Weapon definitions, 3D view models, Pack-A-Punch upgrade math. */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  /* dmg, rpm, mag, reserve, reload(s), head = headshot mult, range = full-dmg range */
  const DEFS = {
    m1911: { id:'m1911', name:'M1911', kind:'pistol', sound:'pistol', dmg:25, head:2.2, rpm:400, auto:false,
      mag:8, reserve:64, reload:1.5, spread:0.016, adsSpread:0.30, recoil:0.022, range:22, adsFov:62,
      boxWeight:2, cost:0 },
    ranger: { id:'ranger', name:'RANGER CARBINE', kind:'rifle', sound:'rifle', dmg:24, head:2.0, rpm:540, auto:true,
      mag:30, reserve:180, reload:2.3, spread:0.02, adsSpread:0.35, recoil:0.016, range:30, adsFov:58,
      boxWeight:3, cost:0 },
    smg: { id:'smg', name:'KOMPAKT-9 SMG', kind:'smg', sound:'smg', dmg:16, head:1.8, rpm:900, auto:true,
      mag:32, reserve:224, reload:1.9, spread:0.028, adsSpread:0.45, recoil:0.012, range:18, adsFov:60,
      boxWeight:5, cost:1000 },
    shotgun: { id:'shotgun', name:'BRECHER-12', kind:'shotgun', sound:'shotgun', dmg:13, head:1.6, rpm:75, auto:false,
      pellets:8, mag:6, reserve:48, reload:2.8, spread:0.05, adsSpread:0.70, recoil:0.055, range:10, adsFov:62,
      boxWeight:4, cost:1200 },
    dmr: { id:'dmr', name:'MARKSMAN DMR', kind:'dmr', sound:'dmr', dmg:62, head:3.0, rpm:260, auto:false,
      mag:12, reserve:96, reload:2.2, spread:0.012, adsSpread:0.15, recoil:0.03, range:45, adsFov:42, scope:true,
      boxWeight:4, cost:1400 },
    ak: { id:'ak', name:'AK-74 "FANG"', kind:'rifle', sound:'rifle', dmg:30, head:2.0, rpm:600, auto:true,
      mag:30, reserve:240, reload:2.5, spread:0.024, adsSpread:0.40, recoil:0.02, range:28, adsFov:58,
      boxWeight:4, cost:1500 },
    sniper: { id:'sniper', name:'LONGSHOT .50', kind:'sniper', sound:'sniper', dmg:190, head:2.5, rpm:45, auto:false,
      mag:5, reserve:40, reload:3.2, spread:0.004, adsSpread:0.0, recoil:0.09, range:200, adsFov:26, scope:true,
      boxWeight:2, cost:1800 },
    lmg: { id:'lmg', name:'BRUISER LMG', kind:'lmg', sound:'lmg', dmg:27, head:1.9, rpm:650, auto:true,
      mag:75, reserve:300, reload:4.6, spread:0.03, adsSpread:0.5, recoil:0.018, range:32, adsFov:60,
      boxWeight:3, cost:2400 },
    raygun: { id:'raygun', name:'RAY BLASTER', kind:'energy', sound:'energy', dmg:180, head:1.0, rpm:180, auto:false,
      mag:20, reserve:120, reload:2.8, spread:0.01, adsSpread:0.5, recoil:0.03, range:100, adsFov:60,
      projectile:true, projSpeed:38, splash:{ r:3.2, dmg:90 }, projColor:0x39ff6a, glow:true,
      boxWeight:1, cost:0 },
    plasma: { id:'plasma', name:'PLASMA RIFLE', kind:'energy', sound:'energy', dmg:42, head:1.6, rpm:700, auto:true,
      mag:45, reserve:225, reload:2.6, spread:0.02, adsSpread:0.4, recoil:0.012, range:40, adsFov:60,
      projectile:true, projSpeed:55, splash:{ r:1.6, dmg:30 }, projColor:0x55c8ff, glow:true,
      boxWeight:3, cost:0 },
    launcher: { id:'launcher', name:'WARHEAD MK-II', kind:'launcher', sound:'launcher', dmg:200, head:1.0, rpm:32, auto:false,
      mag:1, reserve:12, reload:3.4, spread:0.004, adsSpread:0.5, recoil:0.07, range:200, adsFov:62,
      projectile:true, projSpeed:26, gravity:6, splash:{ r:5.0, dmg:300 }, projColor:0xff7733, glow:true, rocket:true,
      boxWeight:2, cost:0 },
    sentinel: { id:'sentinel', name:'SENTINEL BURST', kind:'rifle', sound:'rifle', dmg:34, head:2.0, rpm:750, auto:false,
      burst:3, mag:24, reserve:168, reload:2.25, spread:0.014, adsSpread:0.34, recoil:0.015, range:35, adsFov:58,
      boxWeight:4, cost:1600 },
    arc: { id:'arc', name:'ARC RELAY', kind:'energy', sound:'energy', dmg:145, head:1.0, rpm:130, auto:false,
      mag:10, reserve:70, reload:2.8, spread:0.009, adsSpread:0.52, recoil:0.033, range:40, adsFov:60,
      projectile:true, projSpeed:29, chain:3, projColor:0xc4a6ff, boxWeight:1, cost:0 },
    mortar: { id:'mortar', name:'CINDER LOBBER', kind:'launcher', sound:'launcher', dmg:125, head:1.0, rpm:80, auto:false,
      mag:4, reserve:24, reload:3.1, spread:0.017, adsSpread:0.57, recoil:0.062, range:40, adsFov:62,
      projectile:true, projSpeed:12, gravity:10, fuse:1.65, splash:{r:3.8,dmg:190}, projColor:0xffbc5b, boxWeight:2, cost:0 },
  };

  /* Pack-A-Punch tiers. tier 0 = stock. */
  const PAP_TIERS = [
    { name: '', dmg: 1.0, mag: 1.0, rpm: 1.0, cost: 0 },
    { name: '', dmg: 1.6, mag: 1.5, rpm: 1.08, cost: 2500 },
    { name: ' Mk.II', dmg: 2.4, mag: 1.75, rpm: 1.15, cost: 5000 },
    { name: ' X-TREME', dmg: 3.5, mag: 2.0, rpm: 1.22, cost: 7500 },
  ];
  const PAP_COLORS = [0x000000, 0x63ff7d, 0xffb347, 0xff5fd7];
  const PAP_NAMES = { // first upgrade renames the weapon entirely
    m1911: 'GRUMMEL', ranger: 'HORNET', smg: 'MUTATION', shotgun: 'GRAVEKEEPER',
    dmr: 'VERDICT', ak: 'RETRIBUTION', sniper: 'GALE', lmg: 'JUGGERNAUT',
    raygun: 'PORTALIFIER', plasma: 'IONSTORM', launcher: 'APOCALYPSE',
    sentinel: 'SENTRY ARRAY', arc: 'CHAIN REACTION', mortar: 'ASHFALL',
  };

  /* Resolve effective stats for a weapon instance {def, tier}. */
  function stats(def, tier) {
    const t = PAP_TIERS[tier || 0];
    return {
      name: tier ? (PAP_NAMES[def.id] || def.name) + (tier > 1 ? t.name : '') : def.name,
      dmg: def.dmg * t.dmg,
      head: def.head,
      rpm: def.rpm * t.rpm,
      mag: Math.round(def.mag * t.mag),
      reserve: Math.round(def.reserve * (1 + (tier || 0) * 0.4)),
      tier: tier || 0,
      color: PAP_COLORS[tier || 0],
    };
  }

  function buildModel(def, tier = 0, animated = false) {
    return UP.Equipment.buildWeapon(def, PAP_COLORS[tier] || 0, animated);
  }

  /* Mystery box roll table: [weaponId, weight] */
  function boxRoll() {
    const entries = [
      ['raygun', 3], ['plasma', 4], ['launcher', 3],
      ['smg', 5], ['shotgun', 4], ['dmr', 4], ['ak', 4], ['sniper', 2], ['lmg', 3],
      ['ranger', 3], ['m1911', 2],
      ['sentinel', 4], ['arc', 2], ['mortar', 3],
    ];
    return UP.weightedChoice(entries);
  }

  /* ---------------- Fortnite-style rarity ---------------- */
  const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
  const RARITY_HEX = { common: '#9aa4ac', uncommon: '#38c832', rare: '#2f9bff', epic: '#b03fe0', legendary: '#ff9d2e' };
  const RARITY_BASE = { m1911: 'common', ranger: 'common', smg: 'common', shotgun: 'uncommon',
    ak: 'uncommon', dmr: 'rare', sniper: 'rare', lmg: 'rare', raygun: 'legendary',
    plasma: 'epic', launcher: 'epic', sentinel: 'rare', arc: 'legendary', mortar: 'epic' };

  function rarity(def, tier = 0) {
    const idx = Math.max(RARITY_ORDER.indexOf(RARITY_BASE[def.id] || 'common'), tier);
    return RARITY_ORDER[Math.min(idx, 4)];
  }

  /* ---------------- offscreen weapon icons (loadout UI) ---------------- */
  let _iconR = null, _iconScene = null, _iconCam = null;
  const _iconCache = new Map();

  function iconFor(defId, tier = 0) {
    const key = defId + ':' + tier;
    if (_iconCache.has(key)) return _iconCache.get(key);
    try {
      if (!_iconR) {
        _iconR = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        _iconR.setSize(190, 76);
        _iconR.outputEncoding = T.sRGBEncoding;
        _iconScene = new T.Scene();
        _iconScene.add(new T.AmbientLight(0xffffff, 0.85));
        const d1 = new T.DirectionalLight(0xffffff, 1.1); d1.position.set(1, 2, 3); _iconScene.add(d1);
        const d2 = new T.DirectionalLight(0x99b7ff, 0.45); d2.position.set(-2, -1, -2); _iconScene.add(d2);
        _iconCam = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 12);
      }
      const def = DEFS[defId];
      const model = buildModel(def, tier);
      model.rotation.y = 1.18; // angled profile like Fortnite item icons
      model.rotation.z = 0.06;
      model.updateMatrixWorld(true);
      _iconScene.add(model);
      const wb = new T.Box3().setFromObject(model);
      const ws = wb.getSize(new T.Vector3());
      const wc = wb.getCenter(new T.Vector3());
      let hw = ws.x / 2 * 1.1 + 0.05, hh = ws.y / 2 * 1.1 + 0.05;
      const aspect = 190 / 76;
      if (hw / hh > aspect) hh = hw / aspect; else hw = hh * aspect;
      _iconCam.left = -hw; _iconCam.right = hw; _iconCam.top = hh; _iconCam.bottom = -hh;
      _iconCam.position.set(wc.x, wc.y, 4);
      _iconCam.lookAt(wc.x, wc.y, 0);
      _iconCam.updateProjectionMatrix();
      _iconR.render(_iconScene, _iconCam);
      const url = _iconR.domElement.toDataURL('image/png');
      _iconScene.remove(model);
      _iconCache.set(key, url);
      return url;
    } catch (e) {
      return '';
    }
  }

  window.UP.Weapons = { DEFS, stats, buildModel, boxRoll, PAP_TIERS, PAP_COLORS, PAP_NAMES,
    rarity, iconFor, RARITY_HEX };
})();
