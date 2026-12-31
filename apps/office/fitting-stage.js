import * as T from "./graphics.js";
import { avatar, dressing } from "./avatar.js";
import { movement } from "./fitting-motion.js";

function lamps(scene) {
  const key = new T.DirectionalLight("#fff0db", 2.18);
  key.position.set(2.15, 3.55, -3.45);
  key.target.position.y = 0.92;
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -0.91, right: 0.91, bottom: -1.08, top: 1.08, near: 3, far: 7 });
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 3;
  key.shadow.normalBias = 0.002;
  key.shadow.bias = -0.00024;
  key.shadow.intensity = 0.52;
  const edge = new T.DirectionalLight("#ffd292", 3.38);
  edge.position.set(-1.7, 1.73, 2.68);
  const fill = new T.HemisphereLight("#e0eeff", "#ffdcce", 1.64);
  scene.add(key, key.target, edge, fill);
}
function contact(turntable) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const c = canvas.getContext("2d");
  const wash = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  wash.addColorStop(0, "#30171bca");
  wash.addColorStop(0.52, "#30171b65");
  wash.addColorStop(1, "#30171b00");
  c.fillStyle = wash;
  c.fillRect(0, 0, 128, 128);
  const shade = new T.Mesh(
    new T.PlaneGeometry(0.71, 0.83),
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  shade.rotation.x = -Math.PI / 2;
  turntable.add(shade);
}
function release(scene) {
  scene.traverse((part) => {
    part.shadow?.dispose();
    if (!part.isMesh) return;
    part.geometry.dispose();
    part.material.map?.dispose();
    part.material.dispose();
  });
}
export function stage(root) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { display: "block", width: "100%", height: "100%", touchAction: "none", cursor: "grab" });
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Dressing mirror. Drag to turn; scroll or double-click to zoom.");
  root.append(canvas);
  renderer.shadowMap.enabled = true;
  const scene = new T.Scene();
  lamps(scene);
  const turntable = new T.Group();
  scene.add(turntable);
  contact(turntable);
  const motion = movement(turntable);
  const camera = new T.PerspectiveCamera(24, 3 / 4, 2, 9);
  let actor,
    eyeLine,
    width = 0,
    height = 0;
  function resize() {
    const ratio = Math.min(2.5, Math.max(1.5, devicePixelRatio));
    width = Math.min(1350, Math.round(canvas.clientWidth * ratio));
    height = Math.min(1800, Math.round(canvas.clientHeight * ratio));
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
  }
  function dress(look) {
    const seed = "Camellia afternoon";
    const style = dressing(seed, look ?? {});
    const next = avatar(seed, style);
    // Follow the fitted torso; leave extra room for the high ponytail.
    eyeLine = 0.879 + 0.657 * style.height + (style.cut === 4 ? 0 : -0.036);
    next.group.traverse((part) => {
      if (part.isMesh) part.receiveShadow = true;
    });
    actor?.dispose();
    actor = next;
    turntable.add(actor.group);
  }
  function paint(view, still, photo = false) {
    const { yaw, zoom, point } = view;
    turntable.rotation.y = yaw;
    motion.apply(actor, yaw, point, still, photo);
    // Hold the crown near the top of the mirror while zooming to the face.
    const target = T.MathUtils.lerp(0.902, eyeLine - 0.07, (1 - 1 / zoom) / 0.6);
    camera.zoom = zoom;
    camera.position.set(0, target + 0.43, -5.29);
    camera.lookAt(0, target, 0);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  function capture(view, still) {
    // Render a fresh plate at print resolution. No preserved drawing buffer
    // or per-frame copies, and no resize or change of pose in the live view.
    const print = document.createElement("canvas");
    print.width = 1350;
    print.height = 1800;
    const aspect = camera.aspect;
    try {
      renderer.setSize(print.width, print.height, false);
      camera.aspect = print.width / print.height;
      paint(view, still, true);
      print.getContext("2d").drawImage(canvas, 0, 0);
      return print;
    } finally {
      camera.aspect = aspect;
      renderer.setSize(width, height, false);
      paint(view, still);
    }
  }
  function dispose() {
    actor.dispose();
    release(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }
  return { canvas, resize, dress, motion, paint, capture, dispose };
}
