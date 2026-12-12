/* Flush architectural details, batched by finish to keep the facility light. */
'use strict';
(function () {
  const T = window.THREE;
  const impellers = [];

  function pumpAssemblies(scene) {
    impellers.length = 0;
    const positions = [3.4, 8, 12.6];
    const cast = new T.MeshStandardMaterial({ color: 0x50616b, roughness: 0.44, metalness: 0.46 });
    const iron = new T.MeshStandardMaterial({ color: 0x212f38, roughness: 0.6, metalness: 0.34 });
    const seal = new T.MeshStandardMaterial({ color: 0xb47735, roughness: 0.54, metalness: 0.33 });
    const indicator = new T.MeshStandardMaterial({ color: 0x396663, emissive: 0x58b3a9, emissiveIntensity: 0.12 });
    const matrix = new T.Matrix4(), vector = new T.Vector3();
    const lengthwise = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2);
    const upright = new T.Quaternion();
    const unit = new T.Vector3(1, 1, 1);
    const shells = [];
    function bank(geometry, material, entries, ray = false) {
      const mesh = new T.InstancedMesh(geometry, material, entries.length);
      entries.forEach(([x, y, z, turn], i) => mesh.setMatrixAt(i, matrix.compose(vector.set(x, y, z), turn || upright, unit)));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      if (ray) shells.push(mesh);
    }
    bank(new T.CylinderGeometry(0.59, 0.59, 2.32, 20), cast,
      positions.map(x => [x, -1.96, 41.2, lengthwise]), true);
    bank(new T.TorusGeometry(0.56, 0.075, 7, 20), seal,
      positions.flatMap(x => [40.02, 40.52, 41.96, 42.37].map(z => [x, -1.96, z])), true);
    bank(new T.CylinderGeometry(0.47, 0.61, 0.22, 18), iron,
      positions.map(x => [x, -1.96, 40.0, lengthwise]), true);
    bank(new T.CylinderGeometry(0.19, 0.19, 1.39, 12), cast,
      positions.map(x => [x + 0.31, -1.13, 41.41]));
    bank(new T.TorusGeometry(0.40, 0.027, 6, 16), indicator,
      positions.map(x => [x, -1.96, 39.876]));

    const blade = new T.BoxGeometry(0.33, 0.064, 0.04);
    const hub = new T.CylinderGeometry(0.102, 0.102, 0.06, 12);
    for (const x of positions) {
      const rotor = new T.Group();
      rotor.position.set(x, -1.96, 39.85);
      const center = new T.Mesh(hub, cast);
      center.rotation.x = Math.PI / 2;
      rotor.add(center);
      for (let i = 0; i < 5; i++) {
        const vane = new T.Mesh(blade, cast);
        const angle = i * Math.PI * 0.4;
        vane.position.set(Math.cos(angle) * 0.22, Math.sin(angle) * 0.22, 0);
        vane.rotation.z = angle + 0.30;
        rotor.add(vane);
      }
      impellers.push({ rotor, indicator });
      scene.add(rotor);
    }
    return shells;
  }

  function build(scene, crates) {
    const steel = [], enamel = [], amber = [], cyan = [], burgundy = [];
    const box = (batch, x, y, z, w, h, d) => batch.push([x, y, z, w, h, d]);

    for (const { x, y, z, w, h, d } of crates) {
      for (const side of [-1, 1]) {
        for (const end of [-1, 1]) {
          box(steel, x + side * w * 0.467, y + h * 0.50, z + end * d * 0.487, 0.091, h, 0.071);
        }
        box(steel, x + side * w * 0.34, y + h + 0.003, z, 0.084, 0.020, d);
      }
      box(enamel, x, y + h * 0.72, z + d * 0.506, w * 0.33, 0.073, 0.025);
    }

    // Security checkpoint and guide strips to each exit.
    for (const x of [-5.69, 5.69]) {
      for (const z of [-4.1, -2.1, 2.0]) {
        box(steel, x, 1.55, z, 0.16, 3.07, 0.19);
        box(cyan, x * 0.988, 2.56, z, 0.06, 0.58, 0.085);
      }
    }
    for (const x of [-1.08, 1.08]) {
      box(amber, x, 0.014, -3.75, 0.095, 0.025, 4.20);
      box(cyan, x, 0.014, 3.30, 0.095, 0.025, 5.15);
    }
    for (const z of [-0.60, 0.60]) {
      box(enamel, 3.8, 0.013, z, 4.1, 0.022, 0.069);
      box(enamel, -3.8, 0.013, z, 4.1, 0.022, 0.069);
    }
    box(steel, 0, 2.94, -2.25, 3.1, 0.13, 0.60);
    box(cyan, 0, 2.87, -2.25, 2.58, 0.047, 0.18);

    // Laboratory tank housings and a lit ceiling service spine.
    for (const x of [0.6, 3, 11]) {
      box(steel, x, 0.05, -26.3, 1.21, 0.09, 1.21);
      box(steel, x, 2.26, -26.3, 1.18, 0.15, 1.17);
      for (const dx of [-0.57, 0.57]) {
        box(steel, x + dx, 1.21, -26.3, 0.075, 2.03, 0.13);
        box(cyan, x + dx, 1.77, -25.76, 0.065, 0.43, 0.065);
      }
    }
    for (const x of [-10, -5, 0, 5, 10]) {
      box(steel, x, 3.48, -20.4, 0.52, 0.25, 9.6);
      box(enamel, x, 3.32, -20.4, 0.26, 0.08, 1.36);
    }
    box(cyan, 10.4, 0.014, -15.0, 3.9, 0.021, 0.094);

    // Service shortcut, storage, and medical firebreaks.
    for (const z of [-13, -10.6, -8.2, -5.8, -3.45]) {
      box(steel, 12.25, 2.52, z, 2.88, 0.22, 0.29);
      box(cyan, 12.25, 2.39, z, 0.56, 0.061, 0.11);
    }
    box(cyan, 12.25, 0.015, -8.5, 0.11, 0.027, 10.85);
    for (const x of [14.19, 17.79]) {
      box(steel, x, 2.58, -2.80, 0.58, 0.47, 0.13);
      box(amber, x, 2.58, -2.716, 0.39, 0.071, 0.041);
    }
    for (const x of [-18.7, -16.5, -12.2, -10.5]) {
      box(enamel, x, 1.53, 2.77, 0.99, 2.52, 0.14);
      box(burgundy, x, 1.51, 2.681, 0.89, 0.13, 0.050);
    }

    // Emergency lighting and lane strips in the lower service tunnel.
    for (const z of [14.4, 18.2, 22.1, 25.8, 29.7]) {
      box(steel, 0, -0.57, z, 19.58, 0.24, 0.31);
      box(amber, -7.6, -0.71, z, 1.25, 0.067, 0.13);
      box(amber, 7.6, -0.71, z, 1.25, 0.067, 0.13);
    }
    for (const x of [-1.36, 1.36]) box(amber, x, -2.987, 21.5, 0.09, 0.024, 18.2);
    for (let z = 6.65; z < 12; z += 0.82) {
      const y = -(z - 6) * 0.5;
      for (const x of [-1.82, 1.82]) box(amber, x, y + 0.28, z, 0.11, 0.10, 0.30);
    }
    box(steel, 14.7, -0.36, 20, 0.33, 0.22, 3.78);
    box(cyan, 14.66, -0.51, 20, 0.19, 0.067, 2.22);

    // Marker posts on the rooftop rail and equipment bays in the generator room.
    for (const x of [-9, -4, 1, 6, 11]) {
      box(steel, x, 5.55, -27.96, 0.17, 1.07, 0.22);
      box(cyan, x, 6.0, -27.82, 0.12, 0.11, 0.10);
    }
    for (let x = -15.1; x > -25; x -= 1.2) {
      const y = (-14 - x) * 5 / 12;
      box(cyan, x, y + 0.33, -20.21, 0.34, 0.085, 0.07);
    }
    for (const z of [-26.2, -23.8, -21.4, -19.0]) {
      box(steel, 27.77, 1.7, z, 0.18, 2.99, 0.81);
      box(amber, 27.66, 2.59, z, 0.079, 0.14, 0.55);
    }

    // Decon guidance bands and wash-head housings.
    for (const x of [18.8, 21.8, 25.2, 27.5]) {
      box(steel, x, 3.11, -9.95, 0.38, 0.25, 7.8);
      for (const z of [-12.17, -10.05, -7.99]) box(cyan, x, 2.961, z, 0.21, 0.055, 0.64);
    }
    for (const z of [-16.8, -15.4]) {
      box(enamel, 24, 2.91, z, 2.86, 0.17, 0.29);
      box(cyan, 24, 2.797, z, 1.52, 0.032, 0.18);
    }
    for (const z of [-8.5, -9.17, -10.0, -10.83, -11.5]) {
      box(enamel, 17.273, 1.62, z, 0.21, 2.45, 0.52);
      box(cyan, 17.39, 2.4, z, 0.042, 0.065, 0.42);
    }
    for (const x of [18.93, 20.56]) box(cyan, x, 0.014, -4.1, 0.075, 0.024, 4.1);
    box(burgundy, 20.95, 0.694, -10.078, 1.38, 0.18, 0.04);

    // Floor markings trace the stockroom exit and the turn up to Decon.
    for (const x of [24.38, 26.61]) box(cyan, x, 0.015, -4.51, 0.075, 0.023, 2.65);
    for (const z of [-0.9, 0.9]) box(enamel, 23.58, 0.014, z, 2.75, 0.020, 0.075);
    for (const x of [23.8, 25.5, 27.1]) box(steel, x, 2.80, 0.82, 0.25, 0.24, 3.0);

    // The pump room uses an amber access lane and a contrasting return lane.
    for (const x of [-1.4, 1.4]) box(amber, x, -2.986, 34.0, 0.089, 0.024, 4.1);
    for (const z of [38.55, 43.38]) {
      box(amber, 7.4, -2.986, z, 18.9, 0.026, 0.09);
      for (const x of [3.5, 8.0, 12.5]) box(steel, x, -2.982, z + 0.32, 1.7, 0.024, 0.47);
    }
    for (const x of [0.2, 4.92, 9.64, 14.36]) {
      box(steel, x, -0.42, 41.07, 0.32, 0.24, 9.25);
      box(amber, x, -0.557, 38.25, 0.17, 0.075, 0.93);
      box(cyan, x, -0.557, 43.3, 0.15, 0.075, 1.42);
    }
    for (const x of [18.62, 21.43]) box(cyan, x, -2.986, 33.58, 0.068, 0.024, 14.4);

    const geometry = new T.BoxGeometry(1, 1, 1);
    const matrix = new T.Matrix4(), rotation = new T.Quaternion();
    const pos = new T.Vector3(), scale = new T.Vector3();
    for (const [finish, color, brightness] of [[steel, 0x34434b, 0], [enamel, 0xabb7b0, 0.035],
      [amber, 0xa67736, 0.36], [cyan, 0x458d8b, 0.40], [burgundy, 0x783d42, 0.055]]) {
      const material = new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: brightness, roughness: 0.78 });
      const batch = new T.InstancedMesh(geometry, material, finish.length);
      finish.forEach(([x, y, z, w, h, d], i) => batch.setMatrixAt(i, matrix.compose(pos.set(x, y, z), rotation, scale.set(w, h, d))));
      batch.instanceMatrix.needsUpdate = true;
      batch.receiveShadow = true;
      scene.add(batch);
    }
    return pumpAssemblies(scene);
  }

  function update(dt, powered) {
    if (!impellers.length) return;
    const speed = powered ? 2.9 : 0.23;
    for (const item of impellers) item.rotor.rotation.z -= dt * speed;
    impellers[0].indicator.emissiveIntensity = powered ? 0.55 : 0.12;
  }

  UP.MapDetails = { build, update };
})();
