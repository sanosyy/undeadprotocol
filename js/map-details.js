/* Flush architectural details, batched by finish to keep the facility light. */
'use strict';
(function () {
  const T = window.THREE;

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
    for (const x of [15.4, 17.65, 19.9]) {
      box(steel, x, 2.58, -2.80, 1.62, 0.47, 0.13);
      box(amber, x, 2.58, -2.716, 1.07, 0.071, 0.041);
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
    box(steel, 14.7, -0.36, 20, 0.33, 0.22, 3.78);
    box(cyan, 14.66, -0.51, 20, 0.19, 0.067, 2.22);

    // Marker posts on the rooftop rail and equipment bays in the generator room.
    for (const x of [-9, -4, 1, 6, 11]) {
      box(steel, x, 5.55, -27.96, 0.17, 1.07, 0.22);
      box(cyan, x, 6.0, -27.82, 0.12, 0.11, 0.10);
    }
    for (const z of [-26.2, -23.8, -21.4, -19.0]) {
      box(steel, 27.77, 1.7, z, 0.18, 2.99, 0.81);
      box(amber, 27.66, 2.59, z, 0.079, 0.14, 0.55);
    }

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
  }

  UP.MapDetails = { build };
})();
