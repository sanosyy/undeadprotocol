/* Shared Blender geometry with a lightweight rigid-weighted character rig. */
'use strict';
(function () {
  const T = window.THREE;
  const data = UP.ZombieModelData;
  const geometries = new Map();
  const hitboxes = [
    [1, 0.275, 0.32, 0.23, 0, 0.126, 0.024, 'head'],
    [0, 0.55, 0.69, 0.34, 0, 0.335, 0.01, 'body'],
    [4, 0.21, 0.4, 0.25, 0, -0.17, 0, 'body'],
    [5, 0.21, 0.4, 0.25, 0, -0.17, 0, 'body'],
    [8, 0.18, 0.41, 0.24, 0, -0.178, 0.03, 'body'],
    [9, 0.18, 0.41, 0.24, 0, -0.178, 0.03, 'body'],
  ].map(([bone, width, height, depth, x, y, z, part]) =>
    ({ bone, geometry: new T.BoxGeometry(width, height, depth), x, y, z, part }));
  const hitMaterial = new T.MeshBasicMaterial();

  function unpack(encoded) {
    return new DataView(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
  }

  function geometryFor(style) {
    if (geometries.has(style)) return geometries.get(style);
    const position = [], normal = [], color = [], skinIndex = [], skinWeight = [], tint = [], index = [], uv = [];
    const swatch = new T.Color();
    const sections = style === 'base' ? [data.base] : [data.base, data[style]];
    for (const [packedVertices, packedIndices] of sections) {
      const offset = tint.length;
      const vertices = unpack(packedVertices), indices = unpack(packedIndices);
      for (let i = 0; i < vertices.byteLength; i += 14) {
        const x = vertices.getInt16(i, true) / 1000, y = vertices.getInt16(i + 2, true) / 1000;
        const z = vertices.getInt16(i + 4, true) / 1000;
        const nx = vertices.getInt8(i + 6) / 127, ny = vertices.getInt8(i + 7) / 127;
        position.push(x, y, z);
        normal.push(nx, ny, vertices.getInt8(i + 8) / 127);
        uv.push((Math.abs(nx) > 0.67 ? z : x) * 2.8, (Math.abs(ny) > 0.67 ? z : y) * 2.8);
        const slot = vertices.getUint8(i + 13);
        swatch.setRGB(vertices.getUint8(i + 9) / 255, vertices.getUint8(i + 10) / 255, vertices.getUint8(i + 11) / 255);
        if (slot >= 2) swatch.convertSRGBToLinear();
        color.push(swatch.r, swatch.g, swatch.b);
        skinIndex.push(vertices.getUint8(i + 12), 0, 0, 0);
        skinWeight.push(1, 0, 0, 0);
        tint.push(slot);
      }
      for (let i = 0; i < indices.byteLength; i += 2) index.push(indices.getUint16(i, true) + offset);
    }
    const geometry = new T.BufferGeometry();
    geometry.setIndex(index);
    geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geometry.setAttribute('skinIndex', new T.Uint8BufferAttribute(skinIndex, 4));
    geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(skinWeight, 4));
    geometry.setAttribute('modelTint', new T.Float32BufferAttribute(tint, 1));
    geometry.boundingSphere = new T.Sphere(new T.Vector3(0, 0.88, 0), 1.3);
    geometries.set(style, geometry);
    return geometry;
  }

  function infectedMaterial() {
    const { map, normalMap, orm } = UP.Finishes.characterMaps();
    const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.98, skinning: true,
      map, normalMap, normalScale: new T.Vector2(0.22, 0.22), roughnessMap: orm });
    const paint = {
      skinTint: { value: new T.Color() }, clothTint: { value: new T.Color() },
      eyeColor: { value: new T.Color() }, eyeLevel: { value: 1 },
      flashColor: { value: new T.Color() }, flashLevel: { value: 0 },
    };
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, paint);
      shader.vertexShader = 'attribute float modelTint;\nvarying float vModelTint;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>',
        '#include <color_vertex>\nvModelTint = modelTint;');
      shader.fragmentShader = `varying float vModelTint;
        uniform vec3 skinTint, clothTint, eyeColor, flashColor;
        uniform float eyeLevel, flashLevel;\n` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
        `#include <color_fragment>
        if (vModelTint < 0.5) diffuseColor.rgb *= skinTint;
        else if (vModelTint < 1.5) diffuseColor.rgb *= clothTint;`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (vModelTint > 2.5) totalEmissiveRadiance += eyeColor * eyeLevel;
        else if (vModelTint < 0.5) totalEmissiveRadiance += flashColor * flashLevel;`);
    };
    return { material, paint };
  }

  function build(z) {
    const { material, paint } = infectedMaterial();
    const mesh = new T.SkinnedMesh(geometryFor('base'), material);
    const bones = [];
    const rest = [];
    for (const [name, parent, point] of data.rig) {
      const bone = new T.Bone();
      bone.name = name;
      const p = new T.Vector3(...point);
      bone.position.copy(p);
      if (parent >= 0) bone.position.sub(rest[parent]);
      (parent >= 0 ? bones[parent] : mesh).add(bone);
      bones.push(bone);
      rest.push(p);
    }
    mesh.bind(new T.Skeleton(bones));
    mesh.castShadow = true;
    const hits = hitboxes.map(({ bone, geometry, x, y, z: depth, part }) => {
      const box = new T.Mesh(geometry, hitMaterial);
      box.position.set(x, y, depth);
      box.visible = false;
      box.userData = { z, part };
      bones[bone].add(box);
      return box;
    });
    z.group.add(mesh);
    z.model = { mesh, bones, paint, hits };
  }

  function setStyle(z, style, skin, cloth, eye) {
    const { mesh, bones, paint } = z.model;
    mesh.geometry = geometryFor(style);
    for (const bone of bones) bone.rotation.set(0, 0, 0);
    paint.skinTint.value.setHex(skin).convertSRGBToLinear();
    paint.clothTint.value.setHex(cloth).convertSRGBToLinear();
    paint.eyeColor.value.setHex(eye).convertSRGBToLinear();
    paint.eyeLevel.value = 0.61;
    paint.flashLevel.value = 0;
  }

  UP.ZombieModel = { build, setStyle };
})();
