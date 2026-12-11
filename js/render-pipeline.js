/* High and Ultra add depth-aware contact shading, bloom, and edge smoothing. */
'use strict';
(function () {
  const T = window.THREE;

  function make(renderer) {
    const depthSupported = renderer.capabilities.isWebGL2 || renderer.extensions.has('WEBGL_depth_texture');
    const floatColor = renderer.capabilities.isWebGL2 && renderer.extensions.has('EXT_color_buffer_float');
    const size = new T.Vector2();
    let target = null, screen = null, camera = null, effect = null, level = 0;

    function initialize() {
      target = new T.WebGLRenderTarget(1, 1, { type: floatColor ? T.HalfFloatType : T.UnsignedByteType,
        stencilBuffer: false, generateMipmaps: false });
      target.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
      target.depthTexture.minFilter = target.depthTexture.magFilter = T.NearestFilter;
      effect = new T.ShaderMaterial({
        uniforms: {
          colorMap: { value: target.texture }, depthMap: { value: target.depthTexture },
          texel: { value: new T.Vector2(1, 1) }, inverseProjection: { value: new T.Matrix4() },
          strength: { value: 0.5 },
        },
        depthTest: false, depthWrite: false,
        extensions: { derivatives: true },
        vertexShader: `varying vec2 screenUv;
          void main() { screenUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `
          uniform sampler2D colorMap, depthMap;
          uniform vec2 texel;
          uniform mat4 inverseProjection;
          uniform float strength;
          varying vec2 screenUv;

          vec3 viewPosition(vec2 uv, float d) {
            vec4 p = inverseProjection * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
            return p.xyz / p.w;
          }
          float contact(vec2 offset, vec3 center, vec3 normal) {
            vec2 uv = screenUv + offset * texel;
            vec3 samplePosition = viewPosition(uv, texture2D(depthMap, uv).r);
            vec3 delta = samplePosition - center;
            float reach = length(delta);
            float above = dot(delta / max(reach, 0.0001), normal);
            return smoothstep(0.16, 0.71, above) * (1.0 - smoothstep(0.05, 0.82, reach));
          }
          float luma(vec3 v) { return dot(v, vec3(0.2126, 0.7152, 0.0722)); }
          vec3 highlight(vec2 offset) {
            vec3 c = texture2D(colorMap, screenUv + offset * texel).rgb;
            return c * smoothstep(0.78, 1.55, luma(c));
          }
          void main() {
            vec3 color = texture2D(colorMap, screenUv).rgb;
            vec3 left = texture2D(colorMap, screenUv - vec2(texel.x, 0.0)).rgb;
            vec3 right = texture2D(colorMap, screenUv + vec2(texel.x, 0.0)).rgb;
            vec3 down = texture2D(colorMap, screenUv - vec2(0.0, texel.y)).rgb;
            vec3 up = texture2D(colorMap, screenUv + vec2(0.0, texel.y)).rgb;
            float dx = abs(luma(right) - luma(left));
            float dy = abs(luma(up) - luma(down));
            color = mix(color, dx > dy ? (up + down) * 0.5 : (left + right) * 0.5,
              smoothstep(0.025, 0.40, max(dx, dy)) * 0.35);
            float d = texture2D(depthMap, screenUv).r;
            vec3 point = viewPosition(screenUv, d);
            vec3 n = cross(dFdx(point), dFdy(point));
            n /= max(length(n), 0.00001);
            if (dot(n, -point) < 0.0) n = -n;
            if (d < 0.9997) {
              float a = contact(vec2(-4.0,-3.0),point,n) + contact(vec2(3.0,-4.0),point,n)
                + contact(vec2(4.0,3.0),point,n) + contact(vec2(-3.0,4.0),point,n);
              if (strength > 0.7) {
                a += contact(vec2(-11.0,2.0),point,n) + contact(vec2(-2.0,-11.0),point,n)
                  + contact(vec2(11.0,-2.0),point,n) + contact(vec2(2.0,11.0),point,n);
              }
              color *= 1.0 - min(0.27, a * 0.075 * strength);
            }
            vec3 bloom = (highlight(vec2(4.0,1.0)) + highlight(vec2(-1.0,4.0)) +
              highlight(vec2(-4.0,-1.0)) + highlight(vec2(1.0,-4.0))) * 0.25;
            color = color * vec3(0.993, 1.016, 1.028) + min(bloom, vec3(2.0)) * 0.08;
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <encodings_fragment>
          }`,
      });
      screen = new T.Scene();
      camera = new T.Camera();
      const quad = new T.Mesh(new T.PlaneGeometry(2, 2), effect);
      quad.frustumCulled = false;
      screen.add(quad);
      resize();
    }

    function resize() {
      if (!target) return;
      renderer.getDrawingBufferSize(size);
      target.setSize(Math.max(1, size.x), Math.max(1, size.y));
      effect.uniforms.texel.value.set(1 / target.width, 1 / target.height);
    }

    function setQuality(quality) {
      level = depthSupported ? quality === 'ultra' ? 1 : quality === 'high' ? 0.62 : 0 : 0;
      if (level && !target) initialize();
      if (!level && target) {
        for (const mesh of screen.children) mesh.geometry.dispose();
        effect.dispose();
        target.dispose();
        target = screen = effect = camera = null;
      }
    }

    function draw(scene, view) {
      if (!target) { renderer.render(scene, view); return; }
      effect.uniforms.inverseProjection.value.copy(view.projectionMatrixInverse);
      effect.uniforms.strength.value = level;
      renderer.setRenderTarget(target);
      renderer.render(scene, view);
      renderer.setRenderTarget(null);
      renderer.render(screen, camera);
    }

    return { setQuality, resize, draw };
  }

  UP.RenderPipeline = { make };
})();
