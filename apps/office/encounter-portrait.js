import { avatar, wardrobe } from "./avatar.js";
import * as T from "./graphics.js";

const { smoothstep, damp } = T.MathUtils;
const { sin, cos, PI } = Math;

function studio() {
  const scene = new T.Scene();
  const key = new T.DirectionalLight("#fff3dd", 2.05);
  key.position.set(1.6, 2.9, -2.5);
  key.target.position.y = 1.5;
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -0.5, right: 0.5, bottom: -0.6, top: 0.6, near: 1, far: 5 });
  key.shadow.normalBias = 0.002;
  key.shadow.bias = -0.0003;
  key.shadow.intensity = 0.59;
  key.shadow.radius = 2;
  const rim = new T.DirectionalLight("#ffe0a6", 5.0);
  rim.position.set(-2, 1, 2);
  scene.add(key, key.target, rim, new T.HemisphereLight("#e6edff", "#ffddd2", 1.43));
  return scene;
}

// Curl the forearm around its elbow instead of interpolating the hand
// straight through the shoulder on its way up to a wave.
function greeting(height) {
  const wrist = new T.Vector3();
  const rotation = new T.Quaternion();
  const elbow = new T.Vector3(0.249, 1.085 + (height - 1) * 0.48, -0.18);
  const angles = new T.Euler();
  return (time) => {
    const weight = smoothstep(time, 0, 0.46) * (1 - smoothstep(time, 1.03, 1.53));
    if (!weight) return;
    const wave = sin(time * 15) * weight;
    const angle = weight * 2.92;
    wrist.copy(elbow);
    wrist.x -= weight * (0.057 + 0.012 * wave);
    wrist.y -= cos(angle) * 0.277;
    wrist.z -= sin(angle) * 0.277;
    rotation.setFromEuler(angles.set(angle + 0.18, 0.12, 0.07 + wave * 0.28, "ZXY"));
    return { weight, wrist, elbow, rotation };
  };
}

function poseFor(style) {
  const wave = greeting(style.height);
  const turn = style.part * 0.23;
  let x = 0,
    y = 0;
  return (t, dt, point, tapped) => {
    x = damp(x, point.x, 8, dt);
    y = damp(y, point.y, 8, dt);
    const entrance = 1 - smoothstep(t, 0, 0.66);
    const hello = smoothstep(tapped, 0, 0.29) * (1 - smoothstep(tapped, 1.1, 1.91));
    const nod = sin(PI * smoothstep(tapped, 0, 0.53)) + sin(PI * smoothstep(t, 0.36, 0.9));
    const twist = turn + x * 0.09 + style.part * 0.23 * entrance;
    return {
      attention: 1,
      twist,
      look: x * 0.29 - twist + style.part * 0.38 * entrance,
      tilt: style.part * (0.043 + 0.088 * hello) + x * 0.058,
      nod: 0.02 - y * 0.21 - 0.138 * nod,
      smile: Math.max(hello, 0.8 * sin(PI * smoothstep(t, 0.32, 1.75))),
      right: wave(tapped),
    };
  };
}

export function portrait(canvas, getReduced) {
  const scene = studio();
  const camera = new T.PerspectiveCamera(25, 1, 0.1, 4);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const point = new T.Vector2();
  const isStill = () => reduced.matches || getReduced?.();
  let renderer, actor, style, pose, frame, start, previous, tap, held;
  function resize() {
    if (!actor || !canvas.clientWidth || !canvas.clientHeight) return;
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const y = 0.879 + 0.657 * style.height;
    camera.position.set(0, y, -1.64 * Math.max(1, 0.71 / camera.aspect));
    camera.lookAt(0, y - 0.098, 0);
    camera.updateProjectionMatrix();
    draw(performance.now());
  }
  function draw(now) {
    cancelAnimationFrame(frame);
    if (!actor) return;
    const still = isStill();
    const t = still ? 2 : (now - start) / 1000;
    const dt = Math.max(0, (now - previous) / 1000);
    previous = now;
    const greetingTime = still ? held : (now - tap) / 1000;
    const body = pose(t, dt, point, greetingTime);
    actor.group.position.x = -0.052 * smoothstep(greetingTime, 0, 0.33) * (1 - smoothstep(greetingTime, 1.27, 1.64));
    actor.update(still ? 2 - style.phase : t, false, 1, 0, body);
    renderer.render(scene, camera);
    if (!still) frame = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(resize);
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    point.set((2 * (e.clientX - r.left)) / r.width - 1, (2 * (e.clientY - r.top)) / r.height - 1);
  });
  canvas.addEventListener("pointerleave", () => point.set(0, 0));
  canvas.title = "Wave hello";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "button");
  canvas.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (!e.repeat) canvas.click();
  });
  canvas.addEventListener("click", () => {
    const now = performance.now();
    if (isStill()) {
      // Toggle two still portraits instead of playing the gesture.
      held = held === Infinity ? 0.655 : Infinity;
      point.set(0, 0);
      draw(now);
    } else if (now - tap > 1640) tap = now;
  });
  function hide() {
    if (!actor) return;
    cancelAnimationFrame(frame);
    observer.disconnect();
    reduced.removeEventListener("change", resize);
    scene.remove(actor.group);
    actor.group.traverse(({ geometry, material }) => {
      geometry?.dispose();
      material?.map?.dispose();
      material?.dispose();
    });
    actor = null;
    renderer.renderLists.dispose();
    renderer.clear();
  }
  function show(seed) {
    hide();
    renderer ??= new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.shadowMap.enabled = true;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    style = wardrobe(seed);
    pose = poseFor(style);
    actor = avatar(seed);
    actor.group.traverse((mesh) => {
      mesh.receiveShadow = true;
      if (mesh.isMesh && !mesh.material.map) {
        mesh.material.dispose();
        mesh.material = new T.MeshPhongMaterial({ vertexColors: true, shininess: 16, specular: 0x353034 });
      }
    });
    scene.add(actor.group);
    point.set(0, 0);
    start = previous = performance.now();
    tap = -Infinity;
    held = Infinity;
    observer.observe(canvas);
    reduced.addEventListener("change", resize);
    resize();
  }
  return { show, hide };
}
