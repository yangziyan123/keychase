import * as THREE from "three";

export const FOREGROUND_LAYER = 1;
export const STREET_BUILDING_LAYER = 2;
const WINDOW_RADIUS = 6.1875;
const PEDESTRIAN_WINDOW_RADIUS = 3.5;

export function createCutaway(renderer) {
  const gl = renderer.getContext();
  const hdr = renderer.extensions.has("EXT_color_buffer_float");
  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES);
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    samples: samples.find((count) => count <= 4) ?? 0,
  });
  target.scissorTest = true;

  const windows = [new THREE.Vector4(), new THREE.Vector4()];
  const windowCount = { value: 0 };
  const pixelSize = new THREE.Vector2();
  const point = new THREE.Vector3();
  const screen = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const overlay = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: {
      uStreet: { value: target.texture },
      uWindows: { value: windows },
      uWindowCount: windowCount,
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uStreet;
      uniform vec4 uWindows[2];
      uniform int uWindowCount;
      varying vec2 vUv;

      void main() {
        float reveal = 0.0;
        for (int i = 0; i < 2; i++) {
          if (i >= uWindowCount) break;
          vec4 windowShape = uWindows[i];
          float distance = length((vUv - windowShape.xy) / windowShape.zw);
          reveal = max(reveal, 1.0 - smoothstep(.72, 1.0, distance));
        }
        if (reveal <= 0.0) discard;
        gl_FragColor = vec4(texture2D(uStreet, vUv).rgb, reveal * .98);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  overlay.frustumCulled = false;
  screen.add(overlay);

  function renderWindows(scene, camera, actors, worldRadius, centerHeight, hideStreetBuildings) {
    const radiusX = worldRadius / (camera.right - camera.left);
    const radiusY = worldRadius / (camera.top - camera.bottom);
    const { x: width, y: height } = pixelSize;
    let left = width, bottom = height, right = 0, top = 0;
    let count = 0;
    for (const actor of actors) {
      if (!actor?.visible) continue;
      point.copy(actor.position).y += centerHeight;
      point.project(camera);
      if (hideStreetBuildings && (Math.abs(point.x) > 1 || Math.abs(point.y) > 1)) continue;
      const x = .5 + point.x / 2;
      const y = .5 + point.y / 2;
      if (x + radiusX <= 0 || x - radiusX >= 1 || y + radiusY <= 0 || y - radiusY >= 1) continue;
      windows[count++].set(x, y, radiusX, radiusY);
      left = Math.min(left, Math.floor((x - radiusX) * width) - 1);
      bottom = Math.min(bottom, Math.floor((y - radiusY) * height) - 1);
      right = Math.max(right, Math.ceil((x + radiusX) * width) + 1);
      top = Math.max(top, Math.ceil((y + radiusY) * height) + 1);
    }
    if (!count) return;
    windowCount.value = count;

    // Restrict the unobstructed pass to pixels that the feathered windows can reveal.
    left = Math.max(0, left);
    bottom = Math.max(0, bottom);
    target.scissor.set(left, bottom, Math.min(width, right) - left, Math.min(height, top) - bottom);
    const layers = camera.layers.mask;
    camera.layers.disable(FOREGROUND_LAYER);
    if (hideStreetBuildings) camera.layers.disable(STREET_BUILDING_LAYER);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    camera.layers.mask = layers;

    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(screen, screenCamera);
    renderer.autoClear = autoClear;
  }

  return {
    resize() {
      renderer.getDrawingBufferSize(pixelSize);
      target.setSize(pixelSize.x, pixelSize.y);
    },

    render(scene, camera, thief, upcoming, recent) {
      renderer.render(scene, camera);
      renderWindows(scene, camera, [thief], WINDOW_RADIUS, 1.02, false);
      renderWindows(scene, camera, [upcoming, recent], PEDESTRIAN_WINDOW_RADIUS, 1.12, true);
    },
  };
}
