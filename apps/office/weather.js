import * as T from "./graphics.js";
import { locate } from "./places.js";
function drops(scene) {
  const count = 1650;
  const positions = new Float32Array(count * 6);
  const geo = new T.BufferGeometry();
  const attr = new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  const lines = new T.LineSegments(
    geo,
    new T.LineBasicMaterial({ transparent: true, opacity: 0.23, depthWrite: false, color: 0xd0e8ff }),
  );
  lines.frustumCulled = false;
  scene.add(lines);
  const seeds = Array.from({ length: count }, () => [
    Math.random() * 36 - 18,
    Math.random() * 36 - 18,
    Math.random() * 14,
  ]);
  return ({ eye, rain, time }) => {
    lines.visible = rain > 0.03;
    if (!lines.visible) return;
    lines.material.opacity = 0.22 * rain;
    for (let i = 0; i < count; i++) {
      const [u, v, t] = seeds[i];
      const x = u + Math.round(eye.x / 3) * 3,
        z = v + Math.round(eye.z / 3) * 3;
      const cover = Math.abs(Math.abs(x) - 12) < 3 && Math.abs(Math.abs(z) - 17) < 2.24;
      const y = !cover && locate({ x, z }).id === "garden" ? (t + time * 10) % 14 : -5;
      attr.setXYZ(2 * i, x, 14 - y, z);
      attr.setXYZ(2 * i + 1, x + 0.045, 13.71 - y, z);
    }
    attr.needsUpdate = true;
  };
}
export function weather(scene, renderer) {
  const hemi = new T.HemisphereLight(0xfff2e1, 0xc9b6df, 1.85);
  const sun = new T.DirectionalLight(0xffd497, 2.1);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 20, bottom: -20, near: 1, far: 113 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.026;
  sun.shadow.bias = -0.00014;
  sun.shadow.radius = 2;
  scene.add(hemi, sun, sun.target);
  const rainField = drops(scene);
  const warm = new T.Color(0xfff3dd),
    blue = new T.Color(0x9db6ff),
    light = new T.Color(0xffd69b);
  const bounce = new T.PointLight(0xffca85, 0, 12, 1.6);
  scene.add(bounce);
  renderer.shadowMap.autoUpdate = false;
  let last = -5;
  return (frame) => {
    const { time, rain, night, eye, indoors } = frame;
    const wet = Math.max(night, 0.78 * rain);
    hemi.color.copy(warm).lerp(blue, wet);
    hemi.intensity = 1.88 - 0.98 * night - 0.33 * rain;
    sun.color.copy(light).lerp(blue, wet);
    sun.intensity = 2.24 * (1 - 0.9 * night) * (1 - 0.75 * rain);
    bounce.position.set(eye.x, 3.3, eye.z);
    bounce.intensity = indoors ? 2 + night * 5 : 0;
    if (time - last > 0.06) {
      const x = Math.round(eye.x),
        z = Math.round(eye.z);
      sun.position.set(x - 22, 36, z - 28);
      sun.target.position.set(x, 0, z);
      renderer.shadowMap.needsUpdate = true;
      last = time;
    }
    rainField(frame);
  };
}
