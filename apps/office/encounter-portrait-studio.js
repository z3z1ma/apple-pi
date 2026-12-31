import * as T from "./graphics.js";
import { closeup } from "./avatar.js";

// The warm window on the left casts the shadows. Two much narrower kickers
// pick out the hair and shoulders against the light in the conservatory.
function lights(scene, y) {
  const key = new T.DirectionalLight("#ffefd8", 2.38);
  key.position.set(1.8, y + 1.66, -2.61);
  key.target.position.y = y;
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -0.48, right: 0.48, bottom: -0.54, top: 0.46, near: 2, far: 5 });
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.normalBias = 0.0013;
  key.shadow.bias = -0.00017;
  key.shadow.intensity = 0.59;
  key.shadow.radius = 6;
  const rim = new T.DirectionalLight("#ffda86", 7.2);
  rim.position.set(-1.8, 1.27, 3.5);
  const sky = new T.DirectionalLight("#bef2ff", 3.45);
  sky.position.set(1.26, 1.59, 3.4);
  scene.add(key, key.target, rim, sky, new T.HemisphereLight("#d1e5ff", "#ffc9b9", 1.31));
  return key.shadow;
}

// Floating flecks of pollen, in and out of focus on opposite sides of
// the sitter. One draw call; no particle timers or per-frame textures.
function pollen(scene, y) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const c = canvas.getContext("2d");
  const halo = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  halo.addColorStop(0, "#fffef4");
  halo.addColorStop(0.18, "#fff6cd");
  halo.addColorStop(0.26, "#ffedb281");
  halo.addColorStop(1, "#ffcf6900");
  c.fillStyle = halo;
  c.fillRect(0, 0, 64, 64);
  const material = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(canvas),
    transparent: true,
    depthWrite: false,
    side: T.BackSide,
  });
  material.map.colorSpace = T.SRGBColorSpace;
  const flecks = new T.InstancedMesh(new T.PlaneGeometry(), material, 32);
  flecks.frustumCulled = false;
  scene.add(flecks);
  const matrix = new T.Matrix4();
  function drift(t) {
    for (let i = 0; i < flecks.count; i++) {
      const near = i < 6;
      const phase = t * (0.39 + 0.037 * (i % 5)) + i * 7.11;
      const x = near ? 0.175 * (-1) ** i : 0.302 * Math.sin(i * 2.4);
      const v = (i * 0.38197 + t * (0.013 + (i % 3) * 0.004)) % 1;
      const size = (near ? 0.028 : 0.018) * Math.sin(v * Math.PI) * (0.81 + 0.44 * Math.sin(phase));
      matrix.makeScale(size, size, 1);
      matrix.setPosition(x + 0.032 * Math.sin(phase * 0.52), y - 0.55 + v * 0.95, near ? -0.49 : 0.41);
      flecks.setMatrixAt(i, matrix);
    }
    flecks.instanceMatrix.needsUpdate = true;
  }
  function dispose() {
    flecks.dispose();
    flecks.geometry.dispose();
    material.map.dispose();
    material.dispose();
  }
  return { drift, dispose };
}

export function studio(canvas, seed, style) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(24, 0.8, 0.5, 4);
  const y = 0.879 + 0.657 * style.height;
  const shadow = lights(scene, y);
  const motes = pollen(scene, y);
  const actor = closeup(seed);
  actor.group.traverse((mesh) => {
    if (!mesh.isMesh) return;
    mesh.receiveShadow = true;
    if (mesh.material.map) return;
    mesh.material.dispose();
    mesh.material = new T.MeshPhongMaterial({ vertexColors: true, shininess: 24, specular: 0x433643 });
  });
  scene.add(actor.group);
  function resize(w, h) {
    const ratio = Math.min(1200 / w, 1500 / h, T.MathUtils.clamp(devicePixelRatio, 1.5, 2.5));
    renderer.setSize(Math.round(w * ratio), Math.round(h * ratio), false);
    camera.aspect = w / h;
    camera.position.set(0, y, -1.65 * Math.max(1, 0.75 / camera.aspect));
    camera.lookAt(0, y - (style.cut === 4 ? 0.074 : 0.092), 0);
    camera.updateProjectionMatrix();
  }
  function paint(t, yaw, shift, pose) {
    actor.group.position.x = shift;
    actor.group.rotation.y = yaw;
    actor.update(t, false, 1, 0, pose);
    motes.drift(t + style.phase);
    renderer.render(scene, camera);
  }
  function dispose() {
    actor.dispose();
    motes.dispose();
    shadow.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return { resize, paint, dispose };
}
