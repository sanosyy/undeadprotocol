/* Blender-authored rigid parts, shared geometry and first-person animation. */
'use strict';
(function () {
  const T = window.THREE;
  const data = UP.EquipmentModelData;
  const palette = data.palette.map(hex => new T.Color(hex).convertSRGBToLinear());
  const geometryCache = new Map();
  const weaponFinishes = new Map();
  const lodCache = new Map();
  const glowCache = new Map();
  const crewMetal = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.18 });
  const upgradeGeometry = new T.BoxGeometry(0.008, 0.012, 0.067);
  const frostCrystal = new T.OctahedronGeometry(0.15);
  const plateTextures = new Map();
  const glazing = new T.MeshPhysicalMaterial({ color: 0x89b6bf, roughness: 0.16, metalness: 0,
    clearcoat: 0.9, opacity: 0.22, transparent: true, depthWrite: false });
  let wornMetal;

  function unpack(base64) {
    return new DataView(Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer);
  }

  function geometryFor(part) {
    if (geometryCache.has(part)) return geometryCache.get(part);
    const vertices = unpack(part[1]), packedIndex = unpack(part[2]);
    const position = [], normal = [], colors = [], index = [], uv = [], bareMetal = [];
    for (let i = 0; i < vertices.byteLength; i += 10) {
      const x = vertices.getInt16(i, true) / 2000, y = vertices.getInt16(i + 2, true) / 2000;
      const z = vertices.getInt16(i + 4, true) / 2000;
      const nx = vertices.getInt8(i + 6) / 127, ny = vertices.getInt8(i + 7) / 127, nz = vertices.getInt8(i + 8) / 127;
      position.push(x, y, z);
      normal.push(nx, ny, nz);
      uv.push((Math.abs(nx) > 0.66 ? z : x) * 4.4, (Math.abs(ny) > 0.66 ? z : y) * 4.4);
      const swatch = vertices.getUint8(i + 9), color = palette[swatch];
      bareMetal.push(data.bareMetal[swatch] ? 1 : 0);
      colors.push(color.r, color.g, color.b);
    }
    for (let i = 0; i < packedIndex.byteLength; i += 2) index.push(packedIndex.getUint16(i, true));
    const mesh = new T.BufferGeometry();
    mesh.setIndex(index);
    mesh.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    mesh.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
    mesh.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    mesh.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    mesh.setAttribute('uv2', mesh.attributes.uv);
    mesh.setAttribute('bareMetal', new T.Float32BufferAttribute(bareMetal, 1));
    geometryCache.set(part, mesh);
    return mesh;
  }

  function farGeometry(id, full) {
    if (!lodCache.has(id)) {
      const geometry = new T.BufferGeometry();
      for (const [name, attribute] of Object.entries(full.attributes)) geometry.setAttribute(name, attribute);
      const compact = unpack(data[id].bodyLod), index = [];
      for (let i = 0; i < compact.byteLength; i += 2) index.push(compact.getUint16(i, true));
      geometry.setIndex(index);
      lodCache.set(id, geometry);
    }
    return lodCache.get(id);
  }

  function glow(color, intensity) {
    const tint = new T.Color(color).convertSRGBToLinear();
    return new T.MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: intensity, roughness: 0.5 });
  }

  function sharedGlow(color) {
    if (!glowCache.has(color)) glowCache.set(color, glow(color, 0.52));
    return glowCache.get(color);
  }

  function assemble(id, materials = {}, skip = null, distance = 0) {
    const root = new T.Group();
    const parts = {};
    for (const [name, source] of Object.entries(data[id].parts)) {
      if (name === skip) continue;
      const base = data[id].polished ? (wornMetal ||= UP.Finishes.equipmentMaterial()) : crewMetal;
      const mesh = new T.Mesh(geometryFor(source), materials[name] || base);
      mesh.position.set(...source[0]);
      mesh.name = name;
      if (name === 'body' && distance && data[id].bodyLod) {
        const low = new T.Mesh(farGeometry(id, mesh.geometry), mesh.material);
        const lod = new T.LOD();
        lod.addLevel(mesh, 0);
        lod.addLevel(low, distance);
        root.add(lod);
      } else root.add(mesh);
      parts[name] = mesh;
    }
    return { root, parts };
  }

  function stampMark(root, mark) {
    if (!mark || typeof document === 'undefined') return;
    const [label, width, height, x, y, z] = mark;
    if (!plateTextures.has(label)) {
      const map = UP.Tex.text(label, { size: 53, font: 'Consolas', color: '#bfc8c7', bg: null, glow: 'transparent' });
      plateTextures.set(label, { geometry: new T.PlaneGeometry(width, height),
        material: new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }) });
    }
    const plate = plateTextures.get(label);
    const mesh = new T.Mesh(plate.geometry, plate.material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = -Math.PI / 2;
    root.add(mesh);
  }

  function buildWeapon(def, tierColor, animated) {
    const modelId = def.modelId || def.id;
    const model = data[modelId];
    if (def.finish && !weaponFinishes.has(def.finish)) {
      const base = model.polished ? (wornMetal ||= UP.Finishes.equipmentMaterial()) : crewMetal;
      const coat = base.clone();
      coat.onBeforeCompile = base.onBeforeCompile;
      const color = new T.Color(def.finish).convertSRGBToLinear();
      coat.color.setRGB(0.28 + color.r * 0.72, 0.28 + color.g * 0.72, 0.28 + color.b * 0.72);
      weaponFinishes.set(def.finish, coat);
    }
    const finish = weaponFinishes.get(def.finish);
    const energyColor = tierColor || def.projColor;
    const dynamicEmitter = animated && model.parts.emitter ? glow(energyColor, 0.48) : null;
    const { root, parts } = assemble(modelId, {
      body: finish,
      emitter: dynamicEmitter || (energyColor && sharedGlow(energyColor)),
    }, animated ? null : 'load', animated ? 0 : 13);
    if (def.profile) root.scale.set(...def.profile);
    const muzzle = new T.Object3D();
    muzzle.position.set(...model.muzzle);
    root.add(muzzle);
    stampMark(root, def.modelId && model.mark ? [def.name, ...model.mark.slice(1)] : model.mark);
    if (tierColor || def.finish) {
      const strip = new T.Mesh(upgradeGeometry, sharedGlow(tierColor || def.finish));
      strip.position.set(def.kind === 'pistol' ? -0.032 : -0.047, 0.025, -0.086);
      root.add(strip);
    }
    if (!animated) parts.body.castShadow = true;
    root.userData = { parts, muzzle, sightY: model.sight * (def.profile?.[1] || 1), motion: model.motion,
      home: Object.fromEntries(Object.entries(parts).map(([name, mesh]) => [name, mesh.position.clone()])),
      shot: 10, emitterMaterial: dynamicEmitter };
    if (parts.load) parts.load.visible = false;
    return root;
  }

  function startShot(model) { model.userData.shot = 0; }

  function phase(t, start, end) {
    const x = UP.clamp((t - start) / (end - start), 0, 1);
    return x * x * (3 - 2 * x);
  }

  function animateWeapon(model, dt, reload = 0, rounds = 0) {
    const state = model.userData;
    const { parts, home, motion } = state;
    const age = state.shot;
    state.shot = Math.min(10, age + dt);
    const action = parts.action;
    if (action) {
      let stroke;
      if (motion === 'pump') stroke = phase(age, 0.045, 0.16) - phase(age, 0.17, 0.34);
      else if (motion === 'lever') stroke = phase(age, 0.14, 0.28) - phase(age, 0.33, 0.55);
      else if (motion === 'slide') stroke = phase(age + dt, 0, 0.013) - phase(age, 0.022, 0.083);
      else stroke = phase(age + dt, 0, 0.012) - phase(age, 0.02, 0.058);
      if (motion === 'charge') {
        action.rotation.z = stroke * 0.22;
        action.position.z = home.action.z + stroke * 0.024;
      } else {
        action.position.z = home.action.z + (motion === 'pump' ? 0.092 : motion === 'lever' ? 0.074 : 0.036) * stroke;
        if (motion === 'lever') action.rotation.z = (phase(age, 0.06, 0.18) - phase(age, 0.47, 0.61)) * 0.76;
      }
    }
    if (parts.mag) {
      const out = phase(reload, 0.07, 0.33) - phase(reload, 0.48, 0.9);
      parts.mag.position.copy(home.mag);
      parts.mag.position.y -= out * 0.23;
      parts.mag.position.x += out * 0.085;
      parts.mag.rotation.z = out * 0.35;
      parts.mag.visible = reload < 0.34 || reload > 0.54;
    }
    if (parts.load) {
      const cycle = ((UP.clamp((reload - 0.15) / 0.72, 0, 0.999) * Math.max(1, rounds)) % 1);
      const seat = phase(cycle, 0.1, 0.74);
      parts.load.visible = reload > 0.15 && reload < 0.87 && rounds > 0;
      parts.load.position.copy(home.load);
      parts.load.position.x += (1 - seat) * 0.128;
      parts.load.position.y -= (1 - seat) * 0.088;
      parts.load.rotation.y = (1 - seat) * 0.8;
    }
    if (state.emitterMaterial) {
      state.emitterMaterial.emissiveIntensity = 0.46 + phase(age, 0.01, 0.18) * 0.25;
    }
  }

  function buildCabinet(perk, color) {
    const glowMat = glow(color, 0.07);
    const paint = new T.MeshStandardMaterial({ color: new T.Color(color).convertSRGBToLinear(), roughness: 0.67, metalness: 0.14 });
    const selected = perk === 'revive' ? 'trauma' : perk === 'cold' ? 'deadeye' : perk;
    const { root, parts } = assemble(selected, { accent: paint, light: glowMat, vial: sharedGlow(color), glass: glazing }, null, 22);
    if (perk === 'cold') {
      const crystal = new T.Mesh(frostCrystal, sharedGlow(color));
      crystal.position.set(0, 2.12, 0.04);
      crystal.scale.y = 1.42;
      root.add(crystal);
    }
    parts.body.castShadow = true;
    parts.body.receiveShadow = true;
    parts.vial.visible = false;
    return { root, parts, glowMat, perk, readiness: 0, dispense: -1 };
  }

  function buildDrink(color) {
    return new T.Mesh(geometryFor(data.trauma.parts.vial), sharedGlow(color));
  }

  function buildReward(id, color) {
    const accent = glow(color, 0.34);
    const { root, parts } = assemble(id, { accent });
    parts.body.castShadow = true;
    return { root, parts, accent };
  }

  function animateCabinet(cabinet, powered, dt, time) {
    const { parts, glowMat } = cabinet;
    cabinet.readiness = UP.damp(cabinet.readiness, powered ? 1 : 0, 6, dt);
    if (cabinet.dispense >= 0) {
      cabinet.dispense += dt;
      if (cabinet.dispense > 1.18) cabinet.dispense = -1;
    }
    const t = cabinet.dispense;
    const open = phase(t, 0, 0.22) - phase(t, 0.84, 1.15);
    const fall = phase(t, 0.21, 0.63);
    parts.hatch.position.y = 0.52 + open * 0.235;
    if (cabinet.perk === 'deadeye') parts.rotor.rotation.z = Math.sin(time * 1.9) * cabinet.readiness * 0.92;
    else parts.rotor.rotation.z -= dt * cabinet.readiness * (cabinet.perk === 'quick' ? 2.0 : 0.8) * (1 + open * 6);
    parts.vial.visible = t >= 0.21 && t < 0.95;
    parts.vial.position.set(0, 0.63 - fall * 0.225 + Math.sin(phase(t, 0.63, 0.8) * Math.PI) * 0.032, 0.562 + fall * 0.042);
    parts.vial.rotation.z = -0.46 * (1 - fall);
    const charge = cabinet.perk === 'overcharge' ? Math.sin(time * 3.1) * 0.19 : Math.sin(time * 1.9) * 0.055;
    glowMat.emissiveIntensity = 0.07 + cabinet.readiness * (0.49 + charge) + open * 0.24;
  }

  UP.Equipment = { buildWeapon, startShot, animateWeapon, buildCabinet, animateCabinet, buildDrink, buildReward };
})();
