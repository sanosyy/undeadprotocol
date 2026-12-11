/* Shared worn finish maps. They are generated once and require no network. */
'use strict';
(function () {
  const T = window.THREE;
  let finish;

  function configure(tex, color) {
    tex.encoding = color ? T.sRGBEncoding : T.LinearEncoding;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    return tex;
  }

  function texture(bytes, width, height, color = false) {
    const tex = configure(new T.DataTexture(bytes, width, height, T.RGBAFormat), color);
    tex.needsUpdate = true;
    return tex;
  }

  function storedTexture(base64, color = false) {
    const image = new Image();
    const tex = configure(new T.Texture(image), color);
    image.onload = () => { tex.needsUpdate = true; };
    image.src = 'data:image/png;base64,' + base64;
    return tex;
  }

  function maps() {
    if (finish) return finish;
    const packed = UP.EquipmentAtlases;
    if (packed && typeof Image !== 'undefined') {
      finish = { map: storedTexture(packed.map, true), normalMap: storedTexture(packed.normal), orm: storedTexture(packed.orm) };
      return finish;
    }
    const size = 256, count = size * size;
    const height = new Float32Array(count), wear = new Float32Array(count);
    const albedo = new Uint8Array(count * 4), normal = new Uint8Array(count * 4), orm = new Uint8Array(count * 4);
    let seed = 91023;
    const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const grain = (random() - 0.5) * 0.067;
        wear[i] = 0.4 + Math.sin(x / 9 + Math.cos(y / 11)) * 0.12 + grain;
        height[i] = grain * 0.12 + Math.sin((x + y * 0.28) * 0.71) * 0.015;
      }
    }
    for (let mark = 0; mark < 85; mark++) {
      const x = Math.floor(random() * size), y = Math.floor(random() * size);
      const span = 7 + Math.floor(random() * 39), slope = (random() - 0.5) * 1.4;
      for (let s = 0; s < span; s++) {
        const edge = Math.sin(Math.PI * s / span);
        const i = ((y + Math.round(s * slope) + size) % size) * size + (x + s) % size;
        height[i] -= edge * 0.037;
        wear[i] += edge * 0.36;
      }
    }
    const surface = (x, y) => height[((y + size) % size) * size + (x + size) % size];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x, out = i * 4;
        const shade = 194 + Math.min(1, wear[i]) * 55;
        albedo.set([shade, shade - 2, shade - 3, 255], out);
        const dx = (surface(x - 1, y) - surface(x + 1, y)) * 4.8;
        const dy = (surface(x, y - 1) - surface(x, y + 1)) * 4.8;
        const n = 127 / Math.hypot(dx, dy, 1);
        normal.set([128 + dx * n, 128 + dy * n, 128 + n, 255], out);
        orm.set([205 + Math.min(1, wear[i]) * 45, 165 + Math.min(1, wear[i]) * 67, 246, 255], out);
      }
    }
    finish = { map: texture(albedo, size, size, true), normalMap: texture(normal, size, size), orm: texture(orm, size, size) };
    return finish;
  }

  function wallDetail() { return maps().normalMap; }

  function equipmentMaterial() {
    const { map, normalMap, orm } = maps();
    const material = new T.MeshStandardMaterial({ vertexColors: true, map, normalMap, roughnessMap: orm,
      metalnessMap: orm, aoMap: orm, normalScale: new T.Vector2(0.48, 0.48), aoMapIntensity: 0.58,
      roughness: 1, metalness: 1, envMapIntensity: 0.78 });
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float bareMetal; varying float vBareMetal;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\nvBareMetal = bareMetal;');
      shader.fragmentShader = 'varying float vBareMetal;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor *= mix(0.87, 0.56, vBareMetal);');
      shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor *= mix(0.06, 0.74, vBareMetal);');
    };
    return material;
  }

  function reflectFacility(renderer, scene) {
    const w = 192, h = 96;
    const bytes = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ceiling = Math.max(0, 1 - y / 64);
        const strip = Math.exp(-((x - 53) ** 2 / 455) - ((y - 31) ** 2 / 70));
        const side = Math.exp(-((x - 149) ** 2 / 234) - ((y - 48) ** 2 / 201));
        bytes.set([24 + ceiling * 35 + strip * 123 + side * 39, 30 + ceiling * 37 + strip * 126 + side * 51,
          33 + ceiling * 49 + strip * 148 + side * 89, 255], (y * w + x) * 4);
      }
    }
    const source = new T.DataTexture(bytes, w, h, T.RGBAFormat);
    source.mapping = T.EquirectangularReflectionMapping;
    source.needsUpdate = true;
    const generator = new T.PMREMGenerator(renderer);
    const filtered = generator.fromEquirectangular(source);
    scene.environment = filtered.texture;
    source.dispose();
    generator.dispose();
    return filtered;
  }

  UP.Finishes = { equipmentMaterial, reflectFacility, wallDetail, characterMaps: maps };
})();
