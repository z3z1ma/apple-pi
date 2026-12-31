import * as T from "./graphics.js";
import { breaks } from "./break.js";

import { furniture } from "./furniture.js";
import { avatar } from "./avatar.js";

const axis = new T.Vector3(0, 1, 0);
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
    point.center.set(0, 1.19, -0.23).applyAxisAngle(axis, yaw).add(group.position).add(scene.position);
  }
  const obj = { zone: "atelier", point, group, agent, tag, texture, style, place };
  obj.tick = (t) => {
    const working = !!obj.agent?.working;
    const { x, z, yaw, away, stride } = obj.pose ?? { x: 0, z: 0.7, yaw: 0, away: 0, stride: 0 };
    desk.update(t, working, away);
    tag
      .set(x, 1.55 + away * 0.34, z)
      .applyAxisAngle(axis, point.yaw)
      .add(group.position)
      .add(scene.position);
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
  group.position.set(-6.8, 1.55, -3.25);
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
    tag: new T.Vector3(-6.8, 2.68, -3.25),
  };
}
export function office(kit, traffic) {
  const scene = kit.group,
    wander = breaks();
  const board = wall(scene),
    desks = [];
  board.zone = kit.zone;
  board.point.center = board.point.center.clone().add(scene.position);
  board.tag.add(scene.position);
  kit.block(-6.8, -3.25, 0.15, 3.1, 0, 2.55);
  kit.action({
    id: "projects",
    kind: "board",
    x: -6.8,
    y: 1.55,
    z: -3.25,
    w: 0.15,
    h: 1.9,
    d: 3.1,
    label: "Project board",
    target: board,
  });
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
  function walls() {
    traffic.clearDesks();
    for (const { group, point } of desks) {
      const { x, z } = group.position;
      traffic.block(x, z + scene.position.z, 1.9, 0.87, point.yaw, 1.43, true);
      traffic.block(
        x + 0.7 * Math.sin(point.yaw),
        z + scene.position.z + 0.7 * Math.cos(point.yaw),
        0.52,
        0.52,
        point.yaw,
        1.28,
        true,
      );
    }
  }
  function paint(canvas) {
    board.texture.image = canvas;
    board.texture.needsUpdate = true;
  }
  function tick({ time, dt, editing, reduced }) {
    wander(desks, time, dt, editing || reduced);
    for (const d of desks) d.tick(time);
  }
  return { desks, board, tick, paint, populate, walls };
}
