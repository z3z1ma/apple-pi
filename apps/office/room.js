import * as T from "./graphics.js";
import { skyline } from "./skyline.js";
import { studio } from "./studio.js";
import { furniture } from "./furniture.js";
import { avatar } from "./avatar.js";

const axis = new T.Vector3(0, 1, 0);
function lighting(scene) {
  const hemi = new T.HemisphereLight(0xfff2e1, 0xc9b6df, 1.85);
  const sun = new T.DirectionalLight(0xffd497, 2.1);
  sun.position.set(-6, 8, -10);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 7, bottom: -7, near: 0.5, far: 30 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.0002;
  sun.shadow.radius = 3;
  scene.add(hemi, sun);
  return (rain) => {
    hemi.color.set(rain ? 0xb1c3ff : 0xfff2e1);
    hemi.intensity = rain ? 1.3 : 1.85;
    sun.intensity = rain ? 0.45 : 2.1;
  };
}
function display() {
  const c = document.createElement("canvas");
  c.width = 768;
  c.height = 432;
  const texture = new T.CanvasTexture(c);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
function screen(texture, agent = { name: "Available", state: "Studio" }) {
  const c = texture.image.getContext("2d");
  c.fillStyle = "#14282e";
  c.fillRect(0, 0, 768, 432);
  c.fillStyle = agent.working ? "#83edb7" : "#c1b1a9";
  c.beginPath();
  c.arc(52, 53, 11, 0, 7);
  c.fill();
  c.fillStyle = "#fff6dd";
  c.font = "bold 32px system-ui";
  c.fillText(agent.name, 85, 65, 620);
  c.fillStyle = "#233a40";
  c.fillRect(0, 108, 768, 324);
  c.font = "24px system-ui";
  c.fillStyle = "#aac9c4";
  c.fillText(agent.state.toUpperCase(), 44, 172);
  c.font = "500 44px system-ui";
  c.fillStyle = "#ffba88";
  c.fillText(agent.activity ? `Last tool  /  ${agent.activity}` : "Conversation", 44, 250, 680);
  c.fillStyle = "#e7ded0";
  c.font = "22px system-ui";
  c.fillText("Chat      /      Transcript      /      Shell", 44, 380);
  texture.needsUpdate = true;
}
function dispose(group) {
  group.removeFromParent();
  group.traverse((m) => {
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of [m.material].flat()) {
      mat.map?.dispose();
      mat.dispose();
    }
  });
}
function station(scene, index, agent, style) {
  const group = new T.Group();

  scene.add(group);
  const texture = display();
  screen(texture, agent);
  const seed = style ? `${agent.id}:${style}` : agent?.id;
  const desk = furniture(seed ?? `desk${index}`, texture);
  group.add(desk.group);
  const person = agent ? avatar(seed) : null;
  if (person) group.add(person.group);
  const point = { center: new T.Vector3(), yaw: 0, width: 0.78, height: 0.43875, index };
  const tag = new T.Vector3();
  function place([x, z, yaw]) {
    group.position.set(x, 0, z);
    group.rotation.y = yaw;
    point.yaw = yaw;
    point.center.set(0, 1.19, -0.23).applyAxisAngle(axis, yaw).add(group.position);
  }
  const obj = { point, group, agent, tag, texture, style, place };
  obj.tick = (t) => {
    const working = !!obj.agent?.working;
    const { x, z, yaw, away, stride } = obj.pose ?? { x: 0, z: 0.7, yaw: 0, away: 0, stride: 0 };
    desk.update(t, working, away);
    tag
      .set(x, 1.55 + away * 0.34, z)
      .applyAxisAngle(axis, point.yaw)
      .add(group.position);
    if (!person) return;
    person.group.position.set(x, 0, z);
    person.group.rotation.y = yaw;
    person.update(t, working, away, stride);
  };
  return obj;
}
function wall(scene) {
  const group = new T.Group();
  scene.add(group);
  group.position.set(-5.2, 1.55, 0);
  group.rotation.y = Math.PI / 2;
  const frame = new T.Mesh(new T.BoxGeometry(3.1, 1.9, 0.09), new T.MeshLambertMaterial({ color: 0x935537 }));
  frame.position.z = -0.05;
  frame.castShadow = true;
  group.add(frame);
  for (const x of [-1.27, 1.27]) {
    const leg = new T.Mesh(new T.BoxGeometry(0.068, 1.3, 0.067), frame.material);
    leg.position.set(x, -0.91, -0.05);
    group.add(leg);
  }
  const texture = display();
  const surface = new T.Mesh(new T.PlaneGeometry(3, 1.8), new T.MeshBasicMaterial({ map: texture }));
  group.add(surface);
  return {
    point: { center: group.position, yaw: Math.PI / 2, width: 3, height: 1.8, index: -1 },
    group,
    texture,
    tag: new T.Vector3(-5.2, 2.68, 0),
  };
}
export function room(canvas, camera) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(),
    lit = lighting(scene),
    city = skyline(scene),
    interior = studio(scene);
  const board = wall(scene),
    desks = [];
  const pickRay = new T.Raycaster();
  function populate(agents, poses, styles) {
    agents.forEach((agent, i) => {
      const old = desks[i];
      const style = agent ? styles[agent.id] : 0;
      if (old && old.agent?.id === agent?.id && old.style === style) {
        if (JSON.stringify(old.agent) !== JSON.stringify(agent)) screen(old.texture, agent);
        old.agent = agent;
      } else {
        if (old) dispose(old.group);
        desks[i] = station(scene, i, agent, style);
      }
      desks[i].place(poses[i]);
    });
  }
  const ground = new T.Plane(axis, -0.74);
  function tabletop(x, y) {
    pickRay.setFromCamera(new T.Vector2((2 * x) / canvas.clientWidth - 1, 1 - (2 * y) / canvas.clientHeight), camera);
    return pickRay.ray.intersectPlane(ground, new T.Vector3());
  }
  function paint(canvas) {
    board.texture.image = canvas;
    board.texture.needsUpdate = true;
  }
  function pick(x, y) {
    pickRay.setFromCamera(new T.Vector2((2 * x) / canvas.clientWidth - 1, 1 - (2 * y) / canvas.clientHeight), camera);
    const objects = [board, ...desks];
    const hit = pickRay.intersectObjects(objects.map((o) => o.group))[0];
    for (let m = hit?.object; m; m = m.parent) {
      const obj = objects.find((o) => o.group === m);
      if (obj) return obj;
    }
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    const d = Math.min(devicePixelRatio, 2, Math.sqrt(3200000 / (w * h)));
    renderer.setPixelRatio(d);
    renderer.setSize(w, h, false);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  function draw(t, dt, rain) {
    lit(rain);
    city(t, rain);
    interior(t);
    for (const desk of desks) desk.tick(t, dt);
    renderer.render(scene, camera);
  }
  return { populate, paint, draw, pick, tabletop, board, desks };
}
