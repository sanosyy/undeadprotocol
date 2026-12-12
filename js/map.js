/* UNDEAD PROTOCOL — map.js
   The Blacksite-7 research facility: geometry, doors, barricaded windows,
   ramps, collision, lights and atmosphere. */
'use strict';
window.UP = window.UP || {};
(function () {
  const T = window.THREE;

  const M = {
    scene: null,
    colliders: [],       // {x1,y1,z1,x2,y2,z2}
    losBlockers: [],     // subset used for AI line-of-sight
    raycastStatics: [],  // meshes bullets can hit
    floors: [],          // {x1,z1,x2,z2,y} | {x1,z1,x2,z2,axis,from,to,y0,y1}
    doors: [],
    windows: [],
    splinters: [],
    crates: [],
    vents: [],
    walkSurfaces: [],
    stations: {
      forge: { x: 27.9, y: 0, z: -12.55, yaw: -Math.PI / 2 },
      quick: { x: 27.95, y: 0, z: -7.35, yaw: -Math.PI / 2 },
      stamin: { x: 5.7, y: -3, z: 45.18, yaw: Math.PI },
      cold: { x: 27.91, y: 0, z: -1.67, yaw: -Math.PI / 2 },
    },
    doorRevision: 0,
    rooms: {},
    lights: [],
    blackout: false,
    powerOn: false,
    flickerT: 0,
  };

  /* -------------------------------------------------- helpers */
  let _wallMatA, _wallMatB, _wallMatC, _floorA, _floorB, _floorC, _floorD, _ceilMat;

  function addBoxCollider(x1, y1, z1, x2, y2, z2, los = true) {
    const c = { x1: Math.min(x1, x2), y1: Math.min(y1, y2), z1: Math.min(z1, z2),
                x2: Math.max(x1, x2), y2: Math.max(y1, y2), z2: Math.max(z1, z2) };
    M.colliders.push(c);
    if (los) M.losBlockers.push(c);
    return c;
  }

  /* Solid wall chunk. */
  function wallBox(x1, z1, x2, z2, y1, y2, mat) {
    const w = Math.max(Math.abs(x2 - x1), 0.3), d = Math.max(Math.abs(z2 - z1), 0.3);
    const g = new T.BoxGeometry(w, y2 - y1, d);
    const m = new T.Mesh(g, mat);
    m.position.set((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    m.castShadow = true; m.receiveShadow = true;
    M.scene.add(m);
    M.raycastStatics.push(m);
    addBoxCollider(x1 - 0.15, y1, z1 - 0.15, x2 + 0.15, y2, z2 + 0.15);
    return m;
  }

  function slab(x1, z1, x2, z2, y1, y2, mat, collide = false, ray = true) {
    const m = new T.Mesh(new T.BoxGeometry(Math.abs(x2 - x1), y2 - y1, Math.abs(z2 - z1)), mat);
    m.position.set((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    m.receiveShadow = true;
    M.scene.add(m);
    if (ray) M.raycastStatics.push(m);
    if (collide) addBoxCollider(x1, y1, z1, x2, y2, z2);
    return m;
  }

  function roomFloor(x1, z1, x2, z2, y, mat, thickness = 0.1) {
    const surface = { x1, z1, x2, z2, y };
    M.floors.push(surface);
    M.walkSurfaces.push(surface);
    const m = slab(x1, z1, x2, z2, y - thickness, y, mat, false, true);
    if (mat.map) {
      const uv = m.geometry.getAttribute('uv');
      const tileX = (x2 - x1) / 4, tileZ = (z2 - z1) / 4;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * tileX, uv.getY(i) * tileZ);
    }
    return m;
  }

  function rampFloor(x1, z1, x2, z2, axis, from, to, y0, y1, mat) {
    const surface = { x1, z1, x2, z2, axis, from, to, y0, y1 };
    M.floors.push(surface);
    M.walkSurfaces.push(surface);
    return slopedSlab(surface, mat);
  }

  function slopedSlab({ x1, z1, x2, z2, axis, from, to, y0, y1 }, mat) {
    const mesh = new T.BoxGeometry(x2 - x1, 0.22, z2 - z1);
    const vertices = mesh.getAttribute('position');
    const midX = (x1 + x2) / 2, midZ = (z1 + z2) / 2;
    for (let i = 0; i < vertices.count; i++) {
      const at = axis === 'x' ? midX + vertices.getX(i) : midZ + vertices.getZ(i);
      const height = UP.lerp(y0, y1, (at - from) / (to - from));
      vertices.setY(i, vertices.getY(i) - 0.11 + height);
    }
    mesh.computeVertexNormals();
    const m = new T.Mesh(mesh, mat);
    m.position.set(midX, 0, midZ);
    m.receiveShadow = true;
    M.scene.add(m);
    M.raycastStatics.push(m);
    return m;
  }

  /* Opaque plaques keep world text in the depth pass and readable in dark rooms. */
  function sign(text, x, y, z, ry, scale = 1, opts = {}) {
    const tex = UP.Tex.text(text, { ...opts, font: 'Arial', bg: '#12202a', glow: 'transparent' });
    const group = new T.Group();
    group.position.set(x, y, z);
    group.rotation.y = ry;
    const width = 2.2 * scale, height = 0.39 * scale;
    const backing = new T.Mesh(new T.BoxGeometry(width + 0.055, height + 0.065, 0.060), _wallMatC);
    const face = new T.Mesh(new T.PlaneGeometry(width, height), new T.MeshBasicMaterial({ map: tex, toneMapped: false }));
    face.position.z = 0.032;
    group.add(backing, face);
    M.scene.add(group);
    return group;
  }

  /* Room point light with lamp mesh. */
  function roomLight(x, y, z, colorOn = 0xffd9a0, intensityOn = 0.9, flicker = false) {
    const offColor = 0xbccaca;
    const l = new T.PointLight(offColor, 0.42, 16, 2);
    l.position.set(x, y, z);
    M.scene.add(l);
    const lamp = new T.Mesh(new T.BoxGeometry(0.5, 0.12, 0.5),
      new T.MeshStandardMaterial({ color: 0x222222, emissive: 0xff2211, emissiveIntensity: 0.7 }));
    lamp.position.set(x, y + 0.1, z);
    M.scene.add(lamp);
    M.lights.push({ light: l, lamp, colorOn, offColor, intensityOn, flicker });
    return l;
  }

  /* -------------------------------------------------- doors */
  /* The frame and lift share the same doorway, with mirrored plaques on the moving panel. */
  function makeDoor(id, name, cost, needsPower, x, z, along, yBase, roomId, roomsOpen, w, h, wallTop) {
    const group = new T.Group();
    const mat = new T.MeshStandardMaterial({ color: 0x657c87, emissive: 0x344954, emissiveIntensity: 0.56,
      roughness: 0.73, metalness: 0.13 });
    const panel = new T.Mesh(new T.BoxGeometry(along === 'z' ? w : 0.24, h, along === 'z' ? 0.24 : w), mat);
    panel.position.set(x, yBase + h / 2, z);
    panel.castShadow = true;
    group.add(panel);
    const stripeMat = new T.MeshBasicMaterial({ map: UP.Tex.hazard(4, 1), color: 0xc9bf8b });
    const stripe = new T.Mesh(new T.BoxGeometry(along === 'z' ? w : 0.26, 0.16, along === 'z' ? 0.26 : w), stripeMat);
    stripe.position.y = -h * 0.29;
    panel.add(stripe);
    const spineMat = new T.MeshStandardMaterial({ color: 0x28373d, roughness: 0.68 });
    for (const position of [-0.33, 0, 0.33]) {
      const rib = new T.Mesh(new T.BoxGeometry(along === 'z' ? 0.10 : 0.31, h * 0.5, along === 'z' ? 0.31 : 0.10), spineMat);
      rib.position.set(along === 'z' ? w * position : 0, h * 0.03, along === 'z' ? 0 : w * position);
      panel.add(rib);
    }
    // frame
    const fMat = new T.MeshStandardMaterial({ color: 0x39464d, roughness: 0.66, metalness: 0.28 });
    const lamps = { locked: 0xf0776b, ready: 0xf3bb63, open: 0x85dfb5 };
    const lampMat = new T.MeshBasicMaterial({ color: needsPower ? lamps.locked : lamps.ready, toneMapped: false });
    for (const s of [-1, 1]) {
      const post = new T.Mesh(new T.BoxGeometry(along === 'z' ? 0.28 : 0.5, h + 0.5, along === 'z' ? 0.5 : 0.28), fMat);
      post.position.set(along === 'z' ? x + s * (w / 2 + 0.14) : x, yBase + (h + 0.5) / 2,
                        along === 'z' ? z : z + s * (w / 2 + 0.14));
      group.add(post);
      M.raycastStatics.push(post);
      for (const face of [-1, 1]) {
        const edge = new T.Mesh(new T.BoxGeometry(along === 'z' ? 0.085 : 0.040, h * 0.56, along === 'z' ? 0.040 : 0.085), lampMat);
        edge.position.copy(post.position);
        edge.position.y = yBase + h * 0.54;
        if (along === 'z') edge.position.z += face * 0.263;
        else edge.position.x += face * 0.263;
        group.add(edge);
      }
    }
    const doorText = (label, color) => UP.Tex.text([name, label], { font: 'Arial', size: 38, color, bg: '#12202a', glow: 'transparent' });
    const readySign = doorText(`${cost} POINTS`, '#ffdf99');
    const lockedSign = needsPower ? doorText('REQUIRES POWER', '#ffc5b7') : readySign;
    const plaque = new T.MeshBasicMaterial({ map: lockedSign, toneMapped: false });
    const plaqueGeo = new T.PlaneGeometry(Math.min(w * 0.84, 2.2), 0.59);
    for (const face of [-1, 1]) {
      const plate = new T.Mesh(plaqueGeo, plaque);
      if (along === 'z') { plate.position.z = face * 0.167; plate.rotation.y = face > 0 ? 0 : Math.PI; }
      else { plate.position.x = face * 0.167; plate.rotation.y = face > 0 ? Math.PI / 2 : -Math.PI / 2; }
      plate.position.y = h * 0.15;
      panel.add(plate);
    }
    // lintel: fill the gap between the top of the door opening and the top
    // of the wall it sits in (otherwise there's a see-through slot)
    if (wallTop > yBase + h + 0.01) {
      const lh = wallTop - (yBase + h);
      const lintel = new T.Mesh(new T.BoxGeometry(along === 'z' ? w + 0.3 : 0.3, lh, along === 'z' ? 0.3 : w + 0.3), fMat);
      lintel.position.set(x, yBase + h + lh / 2, z);
      group.add(lintel);
      M.raycastStatics.push(lintel);
      addBoxCollider(along === 'z' ? x - w / 2 - 0.15 : x - 0.15, yBase + h,
                     along === 'z' ? z - 0.15 : z - w / 2 - 0.15,
                     along === 'z' ? x + w / 2 + 0.15 : x + 0.15,
                     wallTop,
                     along === 'z' ? z + 0.15 : z + w / 2 + 0.15);
    }
    M.scene.add(group);

    const collider = { x1: x - (along === 'z' ? w / 2 : 0.25), y1: yBase, z1: z - (along === 'z' ? 0.25 : w / 2),
                       x2: x + (along === 'z' ? w / 2 : 0.25), y2: yBase + h, z2: z + (along === 'z' ? 0.25 : w / 2) };
    M.colliders.push(collider);
    M.losBlockers.push(collider);
    M.raycastStatics.push(panel);

    const door = { id, name, cost, needsPower, x, z, yBase, h, roomId,
      roomsOpen: roomsOpen || [], panel, lampMat, lamps, collider, plaque, lockedSign, readySign,
      opened: false, passable: false, anim: 0, dir: 0 };
    M.doors.push(door);
    return door;
  }

  function windowHole(cx, cz, along, width, sillH = 1.2) {
    // sill collider (player can't climb out; zombies vault scripted)
    const half = width / 2;
    if (along === 'z') { // wall runs along x
      addBoxCollider(cx - half, 0, cz - 0.15, cx + half, sillH, cz + 0.15);
      const sill = slab(cx - half, cz - 0.15, cx + half, cz + 0.15, 0, sillH, _wallMatA, false, true);
      sill.castShadow = true;
    } else {
      addBoxCollider(cx - 0.15, 0, cz - half, cx + 0.15, sillH, cz + half);
      const sill = slab(cx - 0.15, cz - half, cx + 0.15, cz + half, 0, sillH, _wallMatA, false, true);
      sill.castShadow = true;
    }
  }

  /* Barricaded window (zombies spawn outside, break planks, vault in). */
  function makeWindow(id, roomId, cx, cz, along, outX, outZ, width) {
    windowHole(cx, cz, along, width);
    const win = { id, roomId, cx, cz, along, outX, outZ, width, count: 5, queue: 0, planks: [] };
    const plankMat = new T.MeshStandardMaterial({ map: UP.Tex.wood(1, 1), roughness: 0.9 });
    for (let i = 0; i < 5; i++) {
      const long = width + 0.7;
      const p = new T.Mesh(new T.BoxGeometry(along === 'z' ? long : 0.1, 0.22, along === 'z' ? 0.1 : long), plankMat);
      p.position.set(cx - outX * 0.12, 0.55 + i * 0.34, cz - outZ * 0.12);
      p.rotation.z = (Math.random() - 0.5) * 0.12;
      p.rotation.x = (Math.random() - 0.5) * 0.08;
      p.castShadow = true;
      M.scene.add(p);
      win.planks.push({ mesh: p, broken: false, homeY: p.position.y, homeX: p.position.x, homeZ: p.position.z });
    }
    // outside spawn position
    win.spawnX = cx + outX * 3.2;
    win.spawnZ = cz + outZ * 3.2;
    M.windows.push(win);
    return win;
  }

  /* Open vent — zombies crawl out directly (no barricade). */
  function makeVent(id, roomId, x, y, z) {
    const m = new T.Mesh(new T.BoxGeometry(1.0, 0.7, 1.0),
      new T.MeshStandardMaterial({ color: 0x14171a, roughness: 0.8, metalness: 0.5 }));
    m.position.set(x, y + 0.35, z);
    M.scene.add(m);
    const glow = new T.Mesh(new T.PlaneGeometry(0.8, 0.5),
      new T.MeshBasicMaterial({ color: 0x050607 }));
    glow.position.set(x, y + 0.36, z + 0.51);
    M.scene.add(glow);
    M.vents.push({ id, roomId, x, y, z });
  }

  /* -------------------------------------------------- build */
  M.build = function (scene) {
    M.scene = scene;
    const normalMap = UP.Finishes.wallDetail();
    _wallMatA = new T.MeshStandardMaterial({ map: UP.Tex.wallPanel(2, 1), normalMap, normalScale: new T.Vector2(0.18, 0.19), roughness: 0.81 });
    _wallMatB = new T.MeshStandardMaterial({ map: UP.Tex.concrete(3, 1), normalMap, normalScale: new T.Vector2(0.28, 0.28), roughness: 0.87 });
    _wallMatC = new T.MeshStandardMaterial({ map: UP.Tex.rust(2, 1), normalMap, normalScale: new T.Vector2(0.32, 0.32), roughness: 0.9 });
    _floorA = new T.MeshStandardMaterial({ map: UP.Tex.labTile(1, 1), roughness: 0.6 });
    _floorB = new T.MeshStandardMaterial({ map: UP.Tex.concrete(1, 1), roughness: 0.9 });
    _floorC = new T.MeshStandardMaterial({ map: UP.Tex.metal(1, 1), roughness: 0.55, metalness: 0.6 });
    _floorD = new T.MeshStandardMaterial({ map: UP.Tex.wood(1, 1), color: 0x8d8075, normalMap,
      normalScale: new T.Vector2(0.3, 0.3), roughness: 0.91 });
    _ceilMat = new T.MeshStandardMaterial({ map: UP.Tex.wallPanel(4, 4), roughness: 0.9, color: 0x8a8f96 });

    scene.background = new T.Color(0x05070c);
    scene.fog = new T.FogExp2(0x05070c, 0.018);

    /* rooms registry */
    M.rooms = { A: { name: 'SECURITY QUARTERS', accessible: true }, AB: { name: '', accessible: false },
      B: { name: 'MAIN LABORATORY', accessible: false }, AC: { name: '', accessible: false },
      C: { name: 'WEAPON STORAGE', accessible: false }, AD: { name: '', accessible: false },
      D: { name: 'MEDICAL BAY', accessible: false }, BE: { name: '', accessible: false },
      E: { name: 'GENERATOR ROOM', accessible: false }, AF: { name: '', accessible: false },
      F: { name: 'MAINTENANCE TUNNELS', accessible: false }, FG: { name: '', accessible: false },
      G: { name: 'CONTAINMENT VAULT', accessible: false }, S: { name: 'WEST STAIRWELL', accessible: false },
      H: { name: 'DECONTAMINATION', accessible: false }, J: { name: 'PUMP GALLERY', accessible: false },
      R: { name: 'ROOFTOP', accessible: false }, K: { name: 'SUPPLY ANNEX', accessible: false } };

    buildGroundAndSky();
    buildSpawn();
    buildLab();
    buildStorage();
    buildServiceLink();
    buildMedical();
    buildGenerator();
    buildDecontamination();
    buildSupplyAnnex();
    buildTunnels();
    buildPumpGallery();
    buildStairwellAndRoof();
    buildDoors();
    M.raycastStatics.push(...UP.MapDetails.build(scene, M.crates));
    UP.Navigation.build(M);
    const chip = new T.BoxGeometry(0.16, 0.043, 0.035);
    const wood = new T.MeshStandardMaterial({ color: 0x906a45, roughness: 0.93 });
    for (let i = 0; i < 36; i++) {
      const mesh = new T.Mesh(chip, wood);
      mesh.visible = false;
      scene.add(mesh);
      M.splinters.push({ mesh, t: 0, vx: 0, vy: 0, vz: 0 });
    }
  };

  /* ---------- outdoor ---------- */
  function buildGroundAndSky() {
    const gMat = new T.MeshStandardMaterial({ map: UP.Tex.grass(30, 30), roughness: 1 });
    const rects = [ [-70, -70, 70, -26], [-14, -26, 70, 6], [-70, -26, -26, 6],
                    [-26, -20, -14, 6], [-70, 6, -2, 70], [2, 6, 70, 70] ];
    for (const r of rects) slab(r[0], r[1], r[2], r[3], -0.065, -0.035, gMat, false, true);

    // moonlight
    const moon = new T.DirectionalLight(0x8fa3cc, 0.4);
    moon.position.set(40, 70, -60);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.camera.left = -50; moon.shadow.camera.right = 50;
    moon.shadow.camera.top = 50; moon.shadow.camera.bottom = -50;
    moon.shadow.camera.far = 200;
    moon.shadow.bias = -0.0005;
    scene().add(moon);
    M.moonLight = moon;
    scene().add(new T.HemisphereLight(0x232f45, 0x0a0c10, 0.35));

    // moon disc
    const md = new T.Mesh(new T.CircleGeometry(7, 24),
      new T.MeshBasicMaterial({ color: 0xdde4f0, fog: false }));
    md.position.set(80, 100, -140);
    md.lookAt(0, 0, 0);
    scene().add(md);

    // stars
    const starGeo = new T.BufferGeometry();
    const pos = [];
    for (let i = 0; i < 320; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI * 0.48;
      const r = 230;
      pos.push(r * Math.cos(b) * Math.cos(a), r * Math.sin(b) + 8, r * Math.cos(b) * Math.sin(a));
    }
    starGeo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    scene().add(new T.Points(starGeo, new T.PointsMaterial({ color: 0x99a5c0, size: 0.8, fog: false })));

    // instanced forest
    const trunkGeo = new T.CylinderGeometry(0.25, 0.4, 3.2, 6);
    const crownGeo = new T.ConeGeometry(1.7, 5.5, 7);
    const trunkMat = new T.MeshStandardMaterial({ color: 0x2a2018, roughness: 1 });
    const crownMat = new T.MeshStandardMaterial({ color: 0x121e12, roughness: 1 });
    const N = 130;
    const trunks = new T.InstancedMesh(trunkGeo, trunkMat, N);
    const crowns = new T.InstancedMesh(crownGeo, crownMat, N);
    const m4 = new T.Matrix4();
    let placed = 0, guard = 0;
    while (placed < N && guard++ < 800) {
      const a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 38;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (x > -30 && x < 34 && z > -33 && z < 36) continue; // facility footprint
      const s = 0.8 + Math.random() * 1.1;
      m4.makeScale(s, s, s); m4.setPosition(x, 1.6 * s, z);
      trunks.setMatrixAt(placed, m4);
      m4.makeScale(s, s, s); m4.setPosition(x, (3.2 + 2.7) * s, z);
      crowns.setMatrixAt(placed, m4);
      placed++;
    }
    trunks.count = crowns.count = placed;
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    trunks.castShadow = crowns.castShadow = true;
    scene().add(trunks); scene().add(crowns);
  }
  function scene() { return M.scene; }

  /* ---------- spawn room A ---------- */
  function buildSpawn() {
    const H = 3.2;
    roomFloor(-6, -6, 6, 6, 0, _floorB);
    slab(-6, -6, 6, 6, H, H + 0.2, _ceilMat, false, true);
    wallBox(-6, -6, -2, -6, 0, H, _wallMatA); wallBox(2, -6, 6, -6, 0, H, _wallMatA);
    wallBox(-6, 6, -2, 6, 0, H, _wallMatA); wallBox(2, 6, 6, 6, 0, H, _wallMatA);
    // west/east walls: door hole z[-1,1], window hole z[3.5,5.5] (moved north so
    // outside spawn points can't wedge zombies into the medical bay's south wall)
    wallBox(-6, -6, -6, -1, 0, H, _wallMatA); wallBox(-6, 1, -6, 3.5, 0, H, _wallMatA); wallBox(-6, 5.5, -6, 6, 0, H, _wallMatA);
    wallBox(6, -6, 6, -1, 0, H, _wallMatA); wallBox(6, 1, 6, 3.5, 0, H, _wallMatA); wallBox(6, 5.5, 6, 6, 0, H, _wallMatA);
    makeWindow('w0a', 'A', -6, 4.5, 'x', -1, 0, 2);
    makeWindow('w0b', 'A', 6, 4.5, 'x', 1, 0, 2);
    roomLight(0, 3.0, 0, 0xffd9a0, 0.9, false);
    sign('SECURITY QUARTERS', -3.9, 2.68, -5.81, 0, 1.04, { size: 40, color: '#cfd6de' });
    sign('TO MAINTENANCE', 3.77, 2.66, 5.81, Math.PI, 0.94, { size: 39, color: '#f3cd89' });
    // AB corridor
    wallBox(-2, -14, -2, -6, 0, 2.4, _wallMatB);
    wallBox(2, -14, 2, -6, 0, 2.4, _wallMatB);
    roomFloor(-2, -14, 2, -6, 0, _floorB);
    slab(-2, -14, 2, -6, 2.4, 2.6, _ceilMat, false, true);
    // AD corridor
    wallBox(-8, -1, -6, -1, 0, 2.4, _wallMatB); wallBox(-8, 1, -6, 1, 0, 2.4, _wallMatB);
    roomFloor(-8, -1, -6, 1, 0, _floorB);
    slab(-8, -1, -6, 1, 2.4, 2.6, _ceilMat, false, true);
    // AC corridor
    wallBox(6, -1, 10, -1, 0, 2.4, _wallMatB); wallBox(6, 1, 10, 1, 0, 2.4, _wallMatB);
    roomFloor(6, -1, 10, 1, 0, _floorB);
    slab(6, -1, 10, 1, 2.4, 2.6, _ceilMat, false, true);
    // BE corridor ceiling
    slab(14, -24, 18, -20, 2.6, 2.8, _ceilMat, false, true);
    // props: crates + lockers (kept clear of window vault landing zones)
    propBox(-4.5, 0, -4.5, 1.2, 0.9, 1.2, _floorD);
    propBox(-3.05, 0, -4.7, 0.9, 1.6, 0.9, _wallMatC);
    propBox(3.85, 0, 2.55, 1.0, 1.0, 1.6, _floorD);
    propBox(3.9, 0, -5.5, 1.4, 1.9, 0.6, _wallMatC); // lockers against north wall
  }

  /* ---------- lab B ---------- */
  function buildLab() {
    const H = 3.8;
    roomFloor(-14, -28, 14, -14, 0, _floorA);
    // south wall with two windows + corridor mouth lintel
    wallBox(-14, -14, -2, -14, 0, H, _wallMatA);
    wallBox(2, -14, 10.8, -14, 0, H, _wallMatA);
    wallBox(13.7, -14, 14, -14, 0, H, _wallMatA);
    wallBox(-2, -14, 2, -14, 2.6, H, _wallMatA); // lintel over the AB corridor mouth
    // north wall with two windows
    wallBox(-14, -28, -8, -28, 0, H, _wallMatA); wallBox(-4, -28, 4, -28, 0, H, _wallMatA); wallBox(8, -28, 14, -28, 0, H, _wallMatA);
    makeWindow('w1', 'B', -6, -28, 'z', 0, -1, 4);
    makeWindow('w2', 'B', 6, -28, 'z', 0, -1, 4);
    // east wall (BE hole)
    wallBox(14, -28, 14, -24, 0, H, _wallMatA); wallBox(14, -20, 14, -14, 0, H, _wallMatA);
    // west wall (tall, stairwell doors)
    wallBox(-14, -28, -14, -26, 0, 6.4, _wallMatA);
    wallBox(-14, -26, -14, -24, 0, 4.98, _wallMatA);  // below roof door, recessed under the deck
    wallBox(-14, -26, -14, -24, 7.2, 8.5, _wallMatA); // above roof door
    wallBox(-14, -24, -14, -23, 0, 8.5, _wallMatA);
    wallBox(-14, -21, -14, -20, 0, 8.5, _wallMatA);
    wallBox(-14, -20, -14, -14, 0, H, _wallMatA);
    // One slab serves as the lab ceiling and the rooftop's walkable floor.
    roomFloor(-14, -28, 14, -14, 5, _wallMatC, 1.2);
    // BE corridor
    wallBox(14, -24, 18, -24, 0, 2.6, _wallMatB); wallBox(14, -20, 18, -20, 0, 2.6, _wallMatB);
    roomFloor(14, -24, 18, -20, 0, _floorB);
    sign('MAIN LABORATORY', 0, 3.3, -14.19, Math.PI, 1.3, { size: 40, color: '#9fd0a0' });
    // lights
    roomLight(0, 3.5, -18, 0xd8f0e0, 0.8, true);
    roomLight(-9, 3.5, -24, 0xffd9a0, 0.8, false);
    roomLight(9, 3.5, -24, 0xffd9a0, 0.8, true);
    // props: lab tables, tanks, racks
    propBox(-6, 0, -18, 5, 0.9, 1.6, _floorC);          // bench — kept clear of the
    // nav corridor (n2->n3 runs through x=0; a bench at (0,-18) made zombies
    // grind into it forever when the player stood on the far side)
    propBox(-10, 0, -20, 1.5, 1.8, 1.0, _wallMatC);     // server rack
    propBox(-10, 0, -22.2, 1.5, 1.8, 1.0, _wallMatC);
    propBox(-10, 0, -24.4, 1.5, 1.8, 1.0, _wallMatC);
    propBox(9.5, 0, -16.2, 1.2, 1.2, 1.2, _floorD);
    propBox(8.5, 0, -17.5, 1.2, 0.9, 1.2, _floorD);
    // specimen tanks (glass) — placed between the windows, never under the
    // vault-in landing points (-6,-26.7) and (6,-26.7)
    for (const [tx, tz] of [[0.6, -26.3], [3, -26.3], [11, -26.3]]) {
      const glass = new T.Mesh(new T.CylinderGeometry(0.55, 0.55, 2.2, 12),
        new T.MeshStandardMaterial({ color: 0x8fd0b8, transparent: true, opacity: 0.25, roughness: 0.1, metalness: 0.2 }));
      glass.position.set(tx, 1.1, tz); glass.castShadow = true;
      scene().add(glass);
      const fluid = new T.Mesh(new T.CylinderGeometry(0.48, 0.48, 1.7, 10),
        new T.MeshStandardMaterial({ color: 0x1a4a38, emissive: 0x1a4a38, emissiveIntensity: 0.5, transparent: true, opacity: 0.55 }));
      fluid.position.set(tx, 0.85, tz);
      scene().add(fluid);
      M.raycastStatics.push(glass);
      addBoxCollider(tx - 0.6, 0, tz - 0.6, tx + 0.6, 2.2, tz + 0.6);
    }
    // dust motes
    const dg = new T.BufferGeometry();
    const dp = [];
    for (let i = 0; i < 70; i++) dp.push(UP.rand(-13, 13), UP.rand(0.4, 3.4), UP.rand(-27, -15));
    dg.setAttribute('position', new T.Float32BufferAttribute(dp, 3));
    const dust = new T.Points(dg, new T.PointsMaterial({ color: 0x889070, size: 0.03, transparent: true, opacity: 0.5 }));
    scene().add(dust);
  }

  /* ---------- storage C ---------- */
  function buildStorage() {
    const H = 3;
    roomFloor(10, -3, 22, 3, 0, _floorC);
    slab(10, -3, 22, 3, H, H + 0.2, _ceilMat, false, true);
    wallBox(10, -3, 10.8, -3, 0, H, _wallMatB);
    wallBox(13.7, -3, 18.2, -3, 0, H, _wallMatB);
    wallBox(21.3, -3, 22, -3, 0, H, _wallMatB);
    wallBox(10.8, -3, 13.7, -3, 2.65, H, _wallMatB);
    wallBox(10, 3, 14, 3, 0, H, _wallMatB); wallBox(18, 3, 22, 3, 0, H, _wallMatB);
    makeWindow('w3', 'C', 16, 3, 'z', 0, 1, 4);
    wallBox(22, -3, 22, -1.45, 0, H, _wallMatB);
    wallBox(22, 1.45, 22, 3, 0, H, _wallMatB);
    wallBox(10, -3, 10, -1, 0, H, _wallMatB); wallBox(10, 1, 10, 3, 0, H, _wallMatB);
    wallBox(10, -1, 10, 1, 2.6, H, _wallMatB); // lintel over the AC corridor mouth
    roomLight(16, 2.8, 0, 0xffd9a0, 0.85, false);
    sign('WEAPON STORAGE', 16, 2.6, -2.8, 0, 1.1, { size: 38, color: '#d8c892' });
    propBox(15.65, 0, -2.42, 2.65, 2.2, 0.5, _wallMatC);
    propBox(19, 0, 2.2, 1.0, 1.1, 1.0, _floorD);
    propBox(20.8, 0, 2.0, 1.2, 0.8, 1.2, _floorD);
  }

  /* ---------- medical D ---------- */
  function buildServiceLink() {
    roomFloor(10.8, -14, 13.7, -3, 0, _floorC);
    slab(10.8, -14, 13.7, -3, 2.7, 2.9, _ceilMat, false, true);
    wallBox(10.8, -14, 10.8, -3, 0, 2.7, _wallMatB);
    wallBox(13.7, -14, 13.7, -3, 0, 2.7, _wallMatB);
    roomLight(12.25, 2.45, -8, 0x77ded1, 0.65, true);
  }

  function buildMedical() {
    const H = 3;
    roomFloor(-20, -3, -8, 3, 0, _floorA);
    slab(-20, -3, -8, 3, H, H + 0.2, _ceilMat, false, true);
    wallBox(-20, -3, -20, 3, 0, H, _wallMatA);
    wallBox(-20, -3, -16, -3, 0, H, _wallMatA); wallBox(-12, -3, -8, -3, 0, H, _wallMatA);
    makeWindow('w4', 'D', -14, -3, 'z', 0, -1, 4);
    wallBox(-20, 3, -8, 3, 0, H, _wallMatA);
    wallBox(-8, -3, -8, -1, 0, H, _wallMatA); wallBox(-8, 1, -8, 3, 0, H, _wallMatA);
    wallBox(-8, -1, -8, 1, 2.6, H, _wallMatA); // lintel over the AD corridor mouth
    roomLight(-14, 2.8, 0, 0xd8e8f0, 0.8, true);
    sign('MEDICAL BAY', -14, 2.6, -2.8, 0, 1.0, { size: 38, color: '#9fc0d0' });
    // beds
    for (const bx of [-18, -15.5]) {
      propBox(bx, 0, 1.34, 1.1, 0.55, 2.4, new T.MeshStandardMaterial({ color: 0x9aa4ac, roughness: 0.7 }));
    }
    propBox(-19.2, 0, -1.6, 1.0, 1.8, 0.6, _wallMatC); // cabinet
  }

  /* ---------- generator E ---------- */
  function buildGenerator() {
    const H = 3.6;
    roomFloor(18, -28, 28, -18, 0, _floorC);
    slab(18, -28, 28, -18, H, H + 0.2, _ceilMat, false, true);
    wallBox(18, -28, 21, -28, 0, H, _wallMatB); wallBox(25, -28, 28, -28, 0, H, _wallMatB);
    makeWindow('w5', 'E', 23, -28, 'z', 0, -1, 4);
    wallBox(18, -18, 22.45, -18, 0, H, _wallMatB);
    wallBox(25.55, -18, 28, -18, 0, H, _wallMatB);
    wallBox(28, -28, 28, -18, 0, H, _wallMatB);
    wallBox(18, -28, 18, -24, 0, H, _wallMatB); wallBox(18, -20, 18, -18, 0, H, _wallMatB);
    wallBox(18, -24, 18, -20, 2.8, H, _wallMatB); // lintel over the BE corridor mouth
    roomLight(23, 3.2, -23, 0xffc890, 0.75, true);
    sign('GENERATOR ROOM', 20.35, 2.96, -18.32, Math.PI, 1.02, { size: 38, color: '#d8a878' });
    makeVent('v4', 'E', 26.4, 0, -20);
    propBox(26.5, 0, -26.5, 1.2, 1.2, 1.2, _floorD);
    propBox(19.2, 0, -26.8, 1.0, 0.9, 1.0, _wallMatC);
    // pipes along south wall (with colliders so the player doesn't clip through)
    const pipeMat = new T.MeshStandardMaterial({ color: 0x3a4148, roughness: 0.5, metalness: 0.7 });
    for (let i = 0; i < 3; i++) {
      const p = new T.Mesh(new T.CylinderGeometry(0.09, 0.09, 3.8, 8), pipeMat);
      p.rotation.z = Math.PI / 2;
      p.position.set(20.2, 1.2 + i * 0.35, -17.6);
      scene().add(p);
      addBoxCollider(18.3, 1.1 + i * 0.35, -17.72, 22.1, 1.32 + i * 0.35, -17.48, false);
    }
  }

  /* ---------- decontamination H ---------- */
  function buildDecontamination() {
    const top = 3.35;
    const deck = new T.MeshStandardMaterial({ map: UP.Tex.labTile(2.3, 2.3), color: 0x9cb7bc, roughness: 0.76 });
    for (const [x1, z1, x2, z2] of [[17, -14, 29, -6], [22.45, -18, 25.55, -14], [18.2, -6, 21.3, -3]]) {
      roomFloor(x1, z1, x2, z2, 0, deck);
      slab(x1, z1, x2, z2, top, top + 0.19, _ceilMat);
    }
    const partitions = [
      [17, -14, 17, -6], [17, -14, 22.45, -14], [25.55, -14, 29, -14],
      [17, -6, 18.2, -6], [21.3, -6, 24, -6], [27, -6, 29, -6],
      [29, -14, 29, -11.65], [29, -8.35, 29, -6],
      [22.45, -18, 22.45, -14], [25.55, -18, 25.55, -14],
      [18.2, -6, 18.2, -3], [21.3, -6, 21.3, -3],
    ];
    for (const line of partitions) wallBox(...line, 0, top, _wallMatA);
    wallBox(29, -11.65, 29, -8.35, 2.67, top, _wallMatA);
    makeWindow('decon-east', 'H', 29, -10, 'x', 1, 0, 3.3);
    makeVent('decon-supply', 'H', 23.8, 0, -7.0);
    propBox(21.05, 0, -10.65, 1.65, 1.05, 1.0, _wallMatB);
    propBox(17.7, 0, -12.75, 0.75, 1.7, 1.0, _wallMatC);
    roomLight(20.1, 3.03, -10.8, 0x6ccfcd, 0.87, false);
    roomLight(25.75, 3.02, -10.2, 0xbbd9f2, 1.04, false);
    roomLight(24, 2.84, -15.65, 0x76b8d1, 0.7, false);
    sign('DECONTAMINATION', 20.1, 2.65, -13.79, 0, 1.07, { size: 39, color: '#b2e9ed' });
    sign('WEAPON FORGE', 28.77, 2.5, -12.57, -Math.PI / 2, 0.72, { size: 43, color: '#efbcd9' });
    sign('TO WEAPON STORAGE', 23.1, 2.63, -6.19, Math.PI, 0.86, { size: 42, color: '#f4c777' });
    stationFootprint(M.stations.forge, 1.62, 1.08, 1.7);
    stationFootprint(M.stations.quick, 1.03, 0.9, 1.9);
  }

  function stationFootprint(station, width, depth, height) {
    const rotated = Math.abs(Math.sin(station.yaw)) > 0.5;
    const sx = (rotated ? depth : width) / 2;
    const sz = (rotated ? width : depth) / 2;
    const { x, y, z } = station;
    addBoxCollider(x - sx, y, z - sz, x + sx, y + height, z + sz);
  }

  /* ---------- tunnels F + vault G ---------- */
  function buildSupplyAnnex() {
    const top = 3;
    for (const [x1, z1, x2, z2] of [[22, -3, 29, 3], [24, -6, 27, -3]]) {
      roomFloor(x1, z1, x2, z2, 0, _floorC);
      slab(x1, z1, x2, z2, top, top + 0.18, _ceilMat);
    }
    for (const line of [
      [22, -3, 24, -3], [27, -3, 29, -3], [24, -6, 24, -3], [27, -6, 27, -3],
      [29, -3, 29, 3], [22, 3, 29, 3],
    ]) wallBox(...line, 0, top, _wallMatB);
    roomLight(25.9, 2.72, -0.4, 0x96d7eb, 0.76, false);
    sign('SUPPLY ANNEX', 25.5, 2.51, 2.8, Math.PI, 1.03, { size: 40, color: '#9ddbec' });
    sign('DECONTAMINATION ↑', 26.81, 2.48, -4.48, -Math.PI / 2, 0.79, { size: 40, color: '#96d7eb' });
    propBox(23.13, 0, -2.33, 0.94, 0.77, 0.58, _floorD);
    stationFootprint(M.stations.cold, 1.03, 0.91, 1.95);
    makeVent('annex-duct', 'K', 27.8, 0, 2.23);
  }

  function buildTunnels() {
    rampFloor(-2, 6, 2, 12, 'z', 6, 12, 0, -3, _floorB);
    wallBox(-2, 6, -2, 12, -3.2, 2.8, _wallMatC);
    wallBox(2, 6, 2, 12, -3.2, 2.8, _wallMatC);
    slopedSlab({ x1: -2, z1: 6, x2: 2, z2: 12, axis: 'z', from: 6, to: 12, y0: 2.82, y1: -0.18 }, _ceilMat);
    roomLight(0, 1.95, 6.95, 0xffae70, 0.61, false);
    roomLight(0, 0.14, 10.6, 0xffc478, 0.75, false);
    sign('MAINTENANCE ↓', 1.82, 1.15, 7.72, -Math.PI / 2, 0.72, { size: 40, color: '#f1c98e' });

    // tunnels proper
    roomFloor(-10, 12, 10, 32, -3, _floorB);
    wallBox(-10, 12, -10, 32, -3, -0.4, _wallMatC); // west wall — SOLID (was wrongly
    // copy-pasted from the east wall with a phantom hole at z[18,22] that let
    // players walk out under the map and snap to the surface)
    wallBox(10, 12, 10, 18, -3, -0.4, _wallMatC); wallBox(10, 22, 10, 32, -3, -0.4, _wallMatC);
    wallBox(-10, 32, -2, 32, -3, -0.4, _wallMatC);
    wallBox(2, 32, 10, 32, -3, -0.4, _wallMatC);
    // north wall of the tunnel pit (ramp opening x[-2,2] stays open)
    wallBox(-10, 12, -2, 12, -3, -0.4, _wallMatC);
    wallBox(2, 12, 10, 12, -3, -0.4, _wallMatC);
    slab(-10, 12, 10, 32, -0.4, -0.2, _wallMatC, false, true);
    roomLight(0, -0.7, 17, 0xffa050, 0.5, true);
    roomLight(-2, -0.7, 26, 0xffa050, 0.4, true);
    roomLight(6, -0.7, 29, 0x88ff99, 0.4, false);
    sign('MAINTENANCE TUNNELS', -9.81, -0.89, 16.15, Math.PI / 2, 1.1, { size: 34, color: '#d8a060' });
    makeVent('v1', 'F', -8.8, -3, 19);
    makeVent('v2', 'F', -8.8, -3, 27);
    // supports (along the east side, clear of the nav path down the middle)
    for (const sz of [16, 22, 28]) propBox(4, -3, sz, 0.35, 2.4, 0.35, _wallMatC);
    // pipes
    const pipeMat = new T.MeshStandardMaterial({ color: 0x40423a, roughness: 0.6, metalness: 0.6 });
    for (let i = 0; i < 2; i++) {
      const p = new T.Mesh(new T.CylinderGeometry(0.12, 0.12, 19, 8), pipeMat);
      p.rotation.z = Math.PI / 2; // axis along x
      p.position.set(0, -0.8 + i * 0.35, 12.8 + i);
      scene().add(p);
    }

    // FG corridor + vault G
    wallBox(10, 18, 14, 18, -3, -0.2, _wallMatC); wallBox(10, 22, 14, 22, -3, -0.2, _wallMatC);
    roomFloor(10, 18, 14, 22, -3, _floorB);
    roomFloor(14, 16, 24, 26, -3, _floorA);
    slab(14, 16, 24, 26, -0.2, 0, _wallMatC, false, true);
    wallBox(14, 16, 24, 16, -3, -0.2, _wallMatA);
    wallBox(14, 26, 18, 26, -3, -0.2, _wallMatA);
    wallBox(22, 26, 24, 26, -3, -0.2, _wallMatA);
    wallBox(24, 16, 24, 26, -3, -0.2, _wallMatA);
    wallBox(14, 16, 14, 18, -3, -0.2, _wallMatA); wallBox(14, 22, 14, 26, -3, -0.2, _wallMatA);
    roomLight(19, -0.6, 21, 0xb090ff, 0.7, true);
    sign('CONTAINMENT VAULT', 19, -0.7, 16.3, 0, 1.1, { size: 34, color: '#b090ff' });
    propBox(22.8, -3, 24.6, 1.0, 1.4, 1.0, _wallMatC);
  }

  /* ---------- pump gallery J ---------- */
  function buildPumpGallery() {
    const base = -3, top = -0.23;
    const deck = new T.MeshStandardMaterial({ map: UP.Tex.metal(2.4, 2.4), color: 0x84939a, roughness: 0.59, metalness: 0.31 });
    for (const [x1, z1, x2, z2] of [[-4.5, 36, 17.5, 46], [-2, 32, 2, 36], [17.5, 38.5, 22, 42.5], [18, 26, 22, 38.5]]) {
      roomFloor(x1, z1, x2, z2, base, deck);
      slab(x1, z1, x2, z2, top, -0.07, _wallMatC);
    }
    const partitions = [
      [-4.5, 36, -2, 36], [2, 36, 17.5, 36], [-4.5, 36, -4.5, 46], [-4.5, 46, 17.5, 46],
      [17.5, 36, 17.5, 38.5], [17.5, 42.5, 17.5, 46], [-2, 32, -2, 36], [2, 32, 2, 36],
      [17.5, 38.5, 18, 38.5], [17.5, 42.5, 22, 42.5], [18, 26, 18, 38.5], [22, 26, 22, 42.5],
    ];
    for (const line of partitions) wallBox(...line, base, top, _wallMatC);
    for (const x of [3.4, 8, 12.6]) {
      propBox(x, base, 41.2, 1.75, 0.32, 2.9, _wallMatB);
      addBoxCollider(x - 0.69, -2.68, 40.0, x + 0.69, -0.98, 42.4);
    }
    stationFootprint(M.stations.stamin, 0.91, 0.76, 2.06);
    roomLight(0, -0.61, 34.0, 0xffae61, 0.82, false);
    roomLight(1.7, -0.61, 40.0, 0xebad68, 1.1, false);
    roomLight(11.7, -0.59, 42.85, 0x80c5ce, 1.05, false);
    roomLight(19.75, -0.63, 32.1, 0x81b9dc, 0.82, false);
    sign('PUMP GALLERY', 5.15, -0.69, 36.2, 0, 1.13, { size: 42, color: '#f4c773' });
    sign('VAULT RETURN', 17.30, -0.72, 37.2, -Math.PI / 2, 0.90, { size: 42, color: '#b5dfee' });
    makeVent('pump-west', 'J', -3.26, base, 44.25);
    makeVent('pump-east', 'J', 15.83, base, 44.4);
  }

  /* ---------- stairwell S + roof R ---------- */
  function buildStairwellAndRoof() {
    const SH = 8.5;
    // stairwell shell
    wallBox(-26, -20, -14, -20, 0, SH, _wallMatB);
    wallBox(-26, -26, -26, -20, 0, SH, _wallMatB);
    wallBox(-26, -26, -14, -26, 0, SH, _wallMatB);
    slab(-26, -26, -14, -20, SH, SH + 0.2, _wallMatB, false, true);
    // ramp (x -14 y0 -> x -26 y5) over z[-24,-20]
    rampFloor(-26, -24, -14, -20, 'x', -26, -14, 5, 0, _wallMatC);
    // solid base under the y5 landing — nobody can fall/walk underneath it,
    // and it blocks AI line-of-sight so zombies route around the corner, not across
    slab(-25.85, -25.85, -14.15, -24, -0.015, 4.5, _wallMatB).castShadow = true;
    addBoxCollider(-26, 0, -26, -14, 4.5, -24);
    // guard along the ramp's north edge, continuous with the block face so
    // there is no pocket to wedge into. It stops 1m short of the lab wall
    // (no visual overlap, roof door stays clear) and its top (5.2) keeps
    // walkers on the landing funnelled through the roof door — the ramp
    // exit is at the high west end (x < -24.74), where they cross over it.
    // The south edge needs nothing — the stairwell's own south wall covers it.
    wallBox(-24.4, -24.1, -15.2, -23.9, 0, 5.2, _wallMatB);
    // landing floor at y5 over z[-26,-24]
    roomFloor(-26, -26, -14, -24, 5, _wallMatC);
    roomLight(-17.5, 3.60, -22, 0xc0e0f5, 0.75, false);
    roomLight(-23.9, 6.45, -22.9, 0xc0e0f5, 0.86, false);
    sign('ROOFTOP ↑', -17.7, 2.98, -20.19, Math.PI, 0.82, { size: 40, color: '#acdce9' });
    // Existing lab walls guard part of the roof's west edge.
    const railMat = new T.MeshStandardMaterial({ color: 0x2c3238, roughness: 0.6, metalness: 0.5 });
    const rail = (x1, z1, x2, z2) => {
      wallBox(x1, z1, x2, z2, 5, 6.1, railMat);
    };
    rail(-14, -23, -14, -21); rail(-14, -20, -14, -14);
    rail(14, -28, 14, -14);
    rail(-14, -28, 14, -28);
    rail(-14, -14, 14, -14);
    // roof props: AC units
    propBox(-6, 5, -24, 2.2, 1.4, 2.2, _wallMatC);
    propBox(6, 5, -18, 1.6, 1.1, 1.6, _wallMatC);
    makeVent('v3', 'R', 10, 5, -16);
    sign('ROOFTOP', -10, 6.4, -27.7, 0, 1.0, { size: 40, color: '#cfd6de' });
    // floodlight on roof aimed at spawn area
    roomLight(0, 6.4, -20, 0x8fb0ff, 0.5, false);
  }

  function propBox(x, y, z, w, h, d, mat, los = true) { // center x,z; y = base height
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = true; m.receiveShadow = true;
    scene().add(m);
    M.raycastStatics.push(m);
    addBoxCollider(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, los);
    if (mat === _floorD) M.crates.push({ x, y, z, w, h, d });
    // the top of a prop is a standable surface — players who jump onto it
    // land ON it instead of sinking inside the collider and getting stuck
    M.floors.push({ x1: x - w / 2, z1: z - d / 2, x2: x + w / 2, z2: z + d / 2, y: y + h });
    return m;
  }

  function buildDoors() {
    // (id, name, cost, power, x, z, along, yBase, roomId, roomsOpen, w, h, wallTop)
    const defs = [
      ['d1', 'LABORATORY', 750, false, 0, -6, 'z', 0, 'B', ['AB', 'B'], 4, 2.6, 3.2],
      ['d2', 'WEAPON STORAGE', 1000, false, 6, 0, 'x', 0, 'C', ['AC', 'C'], 2, 2.6, 3.2],
      ['d3', 'MEDICAL BAY', 750, false, -6, 0, 'x', 0, 'D', ['AD', 'D'], 2, 2.6, 3.2],
      ['d4', 'TUNNELS', 500, false, 0, 6, 'z', 0, 'F', ['AF', 'F'], 4, 2.6, 3.2],
      ['pd1', 'GENERATOR', 1250, false, 14, -22, 'x', 0, 'E', ['BE', 'E'], 4, 2.6, 3.8],
      ['d5', 'STAIRWELL', 1250, true, -14, -22, 'x', 0, 'S', ['S'], 2, 2.6, 8.5],
      ['pd3', 'ROOFTOP', 1500, true, -14, -25, 'x', 5, 'R', ['R'], 2, 2.2, 7.2],
      ['pd2', 'CONTAINMENT VAULT', 1000, true, 14, 20, 'x', -3, 'G', ['FG', 'G'], 4, 2.6, -0.2],
      ['service', 'SERVICE SHORTCUT', 750, true, 12.25, -14, 'z', 0, 'B', ['B', 'C'], 2.9, 2.65, 3.8],
      ['decon-storage', 'DECONTAMINATION', 700, false, 19.75, -3, 'z', 0, 'H', ['C', 'H'], 3.1, 2.62, 3.0],
      ['decon-generator', 'FORGE BULKHEAD', 750, true, 24, -18, 'z', 0, 'H', ['E', 'H'], 3.1, 2.65, 3.6],
      ['pump-access', 'PUMP GALLERY', 800, false, 0, 32, 'z', -3, 'J', ['F', 'J'], 4, 2.48, -0.4],
      ['pump-return', 'VAULT RETURN', 900, true, 20, 26, 'z', -3, 'G', ['G', 'J'], 4, 2.5, -0.2],
      ['annex-entry', 'SUPPLY ANNEX', 650, false, 22, 0, 'x', 0, 'K', ['C', 'K'], 2.9, 2.6, 3.0],
      ['annex-return', 'ANNEX LINK', 850, true, 25.5, -6, 'z', 0, 'K', ['H', 'K'], 3, 2.65, 3.35],
    ];
    for (const d of defs) makeDoor(...d);
  }

  /* -------------------------------------------------- runtime API */
  function surfaceHeight(f, x, z) {
    if (!f.axis) return f.y;
    const at = f.axis === 'x' ? x : z;
    return UP.lerp(f.y0, f.y1, UP.clamp((at - f.from) / (f.to - f.from), 0, 1));
  }

  M.playableFloorAt = function (x, z, maxY, minY = -Infinity) {
    let best = null;
    for (const f of M.walkSurfaces) {
      if (x < f.x1 || x > f.x2 || z < f.z1 || z > f.z2) continue;
      const height = surfaceHeight(f, x, z);
      if (height >= minY && height <= maxY && (best === null || height > best)) best = height;
    }
    return best;
  };

  M.hasPlayableFloor = function (x, z, feet, step) {
    return M.playableFloorAt(x, z, feet + step, feet - 3.1) !== null;
  };

  M.floorHeightAt = function (x, z, refY = 5, step = 1.5) {
    let best = 0; // outdoor ground
    let bestY = -100;
    for (const f of M.floors) {
      if (x < f.x1 || x > f.x2 || z < f.z1 || z > f.z2) continue;
      const y = surfaceHeight(f, x, z);
      if (y <= refY + step && y > bestY) { bestY = y; best = y; }
    }
    return best;
  };

  M.segmentBlocked = function (x1, z1, x2, z2, y1 = 1.5, y2 = 1.5, ignore = null) {
    for (const c of M.losBlockers) if (c !== ignore && UP.segHitsAABB3D(x1, y1, z1, x2, y2, z2, c)) return true;
    return false;
  };

  M.setPower = function (on) {
    M.powerOn = on;
    for (const L of M.lights) {
      L.light.color.setHex(on ? L.colorOn : L.offColor);
      L.lamp.material.emissive.setHex(on ? L.colorOn : L.offColor);
    }
    for (const d of M.doors) {
      if (d.needsPower && !d.opened) {
        d.lampMat.color.setHex(on ? d.lamps.ready : d.lamps.locked);
        d.plaque.map = on ? d.readySign : d.lockedSign;
      }
    }
    if (window.UP.Audio && on) { /* surge sound handled by caller */ }
  };

  M.setBlackout = function (on) {
    M.blackout = on;
    for (const L of M.lights) {
      L.light.color.setHex(on ? 0xff2211 : M.powerOn ? L.colorOn : L.offColor);
    }
  };

  function knockOutPlank(window, plank) {
    plank.broken = true;
    plank.repairT = 0;
    plank.fallT = 0.42;
    plank.mesh.visible = true;
    plank.mesh.position.set(plank.homeX, plank.homeY, plank.homeZ);
    UP.Audio.plankBreak({ x: window.cx, y: plank.homeY, z: window.cz });
    for (let i = 0; i < 5; i++) {
      const shard = M.splinters.find(s => s.t <= 0);
      if (!shard) break;
      const drift = UP.rand(-0.75, 0.75), speed = UP.rand(0.55, 2.1);
      shard.vx = -window.outX * speed - window.outZ * drift;
      shard.vz = -window.outZ * speed + window.outX * drift;
      shard.vy = UP.rand(0.6, 2.8);
      shard.t = UP.rand(0.4, 0.69);
      const lateral = UP.rand(-window.width * 0.37, window.width * 0.37);
      shard.mesh.position.set(plank.homeX - window.outZ * lateral, plank.homeY, plank.homeZ + window.outX * lateral);
      shard.mesh.rotation.set(UP.rand(-1, 1), UP.rand(-2, 2), UP.rand(-1, 1));
      shard.mesh.scale.setScalar(UP.rand(0.45, 1.3));
      shard.mesh.visible = true;
    }
  }

  M.breakBarricade = function (window) {
    const plank = window.planks.findLast(p => !p.broken);
    if (!plank) return;
    knockOutPlank(window, plank);
    window.count--;
  };

  M.restorePlank = function (w, p, animated = true) {
    p.broken = false;
    p.fallT = 0;
    p.repairT = animated ? 0.28 : 0;
    p.mesh.visible = true;
    p.mesh.rotation.set(0, 0, 0);
    const shift = animated ? 0.29 : 0;
    p.mesh.position.set(p.homeX - w.outX * shift, p.homeY - (animated ? 0.32 : 0), p.homeZ - w.outZ * shift);
  };

  M.update = function (dt, time) {
    UP.MapDetails.update(dt, M.powerOn && !M.blackout);
    for (const w of M.windows) {
      for (const p of w.planks) {
        if (p.fallT > 0) {
          p.fallT = Math.max(0, p.fallT - dt);
          const age = 0.42 - p.fallT;
          p.mesh.position.set(p.homeX - w.outX * age * 2.55, p.homeY + age * 0.56 - age ** 2 * 7.4,
            p.homeZ - w.outZ * age * 2.55);
          p.mesh.rotation.set(age * 3.6, age * 1.45, age * -2.4);
          if (!p.fallT || p.mesh.position.y < 0.025) { p.fallT = 0; p.mesh.visible = false; }
        } else if (p.repairT > 0) {
          p.repairT = Math.max(0, p.repairT - dt);
          const settle = p.repairT / 0.28;
          p.mesh.position.set(p.homeX - w.outX * settle * 0.29, p.homeY - settle ** 2 * 0.32, p.homeZ - w.outZ * settle * 0.29);
          p.mesh.rotation.z = settle * 0.12;
        }
      }
    }
    for (const s of M.splinters) {
      if (s.t <= 0) continue;
      s.t -= dt;
      s.vy -= dt * 9.8;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mesh.rotation.x += dt * 13;
      s.mesh.rotation.y += dt * 7;
      if (s.t <= 0 || s.mesh.position.y < 0) { s.t = 0; s.mesh.visible = false; }
    }
    // light flicker
    M.flickerT -= dt;
    const flick = M.flickerT <= 0;
    if (flick) M.flickerT = 0.05 + Math.random() * 0.1;
    for (const L of M.lights) {
      const base = (M.powerOn && !M.blackout) ? L.intensityOn : 0.45;
      if (L.flicker || !M.powerOn || M.blackout) {
        if (flick) L.light.intensity = base * (0.55 + Math.random() * 0.8);
      } else if (Math.abs(L.light.intensity - base) > 0.05) L.light.intensity = UP.damp(L.light.intensity, base, 6, dt);
      else L.light.intensity = base;
      L.lamp.material.emissiveIntensity = 0.3 + L.light.intensity;
    }
    // door animation
    for (const d of M.doors) {
      if (d.dir !== 0) {
        d.anim = Math.min(1, d.anim + dt / 1.15);
        const ease = d.anim * d.anim * (3 - 2 * d.anim);
        const lift = ease * (d.h + 0.15);
        d.panel.position.y = d.yBase + d.h / 2 + lift;
        d.panel.updateMatrixWorld(true);
        d.collider.y1 = d.yBase + lift;
        d.collider.y2 = d.collider.y1 + d.h;
        if (!d.passable && lift >= 1.8) {
          d.passable = true;
          M.doorRevision++;
          d.lampMat.color.setHex(d.lamps.open);
        }
        if (d.anim >= 1) {
          d.dir = 0;
          d.panel.visible = false;
          const rayIndex = M.raycastStatics.indexOf(d.panel);
          if (rayIndex >= 0) M.raycastStatics.splice(rayIndex, 1);
        }
      }
    }
  };

  M.openDoor = function (door) {
    if (door.opened) return;
    door.opened = true;
    door.dir = 1;
    door.lampMat.color.setHex(door.lamps.ready);
    for (const rid of door.roomsOpen) M.rooms[rid].accessible = true;
    if (door.roomId) M.rooms[door.roomId].accessible = true;
  };

  M.syncBarricade = function (w, mask, animated = true) {
    w.count = 0;
    w.planks.forEach((p, i) => {
      const broken = !(mask & (1 << i));
      if (!broken) w.count++;
      if (p.broken === broken) return;
      if (!broken) M.restorePlank(w, p, animated);
      else if (animated) knockOutPlank(w, p);
      else {
        p.broken = true;
        p.repairT = p.fallT = 0;
        p.mesh.visible = false;
      }
    });
  };

  M.resetDynamic = function () {
    M.doorRevision++;
    for (const d of M.doors) {
      d.opened = false; d.passable = false; d.anim = 0; d.dir = 0;
      d.panel.position.y = d.yBase + d.h / 2;
      d.panel.visible = true;
      if (!M.raycastStatics.includes(d.panel)) M.raycastStatics.push(d.panel);
      d.collider.y1 = d.yBase;
      d.collider.y2 = d.yBase + d.h;
      d.lampMat.color.setHex(d.needsPower ? d.lamps.locked : d.lamps.ready);
      d.plaque.map = d.lockedSign;
    }
    for (const w of M.windows) {
      w.count = 5; w.queue = 0;
      for (const p of w.planks) {
        p.broken = false;
        p.repairT = p.fallT = 0;
        p.mesh.visible = true;
        p.mesh.position.set(p.homeX, p.homeY, p.homeZ);
        p.mesh.rotation.set(0, 0, (Math.random() - 0.5) * 0.12);
      }
    }
    for (const s of M.splinters) { s.t = 0; s.mesh.visible = false; }
    for (const id in M.rooms) M.rooms[id].accessible = (id === 'A');
    M.powerOn = false;
    M.blackout = false;
    M.setPower(false);
  };

  window.UP.Map = M;
})();
