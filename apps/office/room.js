import * as T from "./graphics.js";
import { breaks } from "./break.js";

import { furniture } from "./furniture.js";
import { monitor, loadDesktop } from "./workspace.js";
import { approach, bearing, greeting, inLens, notice, regard, response } from "./life-attention.js";
import { avatar, appearance, wardrobe } from "./avatar.js";

const axis = new T.Vector3(0, 1, 0);
function display(width = 768) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = (width * 9) / 16;
  const texture = new T.CanvasTexture(c);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
function dispose(group) {
  group.removeFromParent();
  group.traverse((m) => {
    if (!m.isMesh || m.userData.shared) return;
    m.geometry.dispose();
    for (const mat of [m.material].flat()) {
      mat.map?.dispose();
      mat.dispose();
    }
  });
}
// The head leads; leave the hands time to clear the keyboard before the
// chair follows. On return, align the seat before reaching forward again.
function swivel(obj, frame, feet) {
  if (!obj.reaction) return;
  const r = obj.reaction;
  const side = bearing(feet, obj.point.yaw, frame.player, obj.turn);
  const ready = !obj.walking && !obj.pose && !frame.reduced && r.pose.attention > 0.77;
  const target = ready ? T.MathUtils.clamp(side * 0.69, -1.47, 1.47) : 0;
  obj.turn = T.MathUtils.damp(obj.turn, target, 5.7, frame.dt);
  obj.desk.seat.rotation.y += obj.turn;
  // The outside cuff sweeps wider than the cushion. Roll back a palm's
  // width when turning so even the lowered elbow clears the desk edge.
  obj.desk.seat.position.z += 0.105 * T.MathUtils.smoothstep(Math.abs(obj.turn), 0, 0.79);
}
function atKeyboard(obj, working, away) {
  return working && !away && !obj.reaction.held && Math.abs(obj.turn) < 0.025;
}
function station(scene, index, agent, style) {
  const group = new T.Group();

  scene.add(group);
  const texture = display(1280);
  // Stagger cold artwork generation. Keep first-frame input available while
  // the other stations are coming online.
  function warm() {
    if (!group.parent || texture.userData.painted) return;
    monitor(texture, obj.agent);
  }
  if (agent) void loadDesktop(agent.id).then(() => setTimeout(warm, 40 * index));
  else setTimeout(warm, 40 * index);
  const seed = appearance(agent?.id, style);
  const desk = furniture(seed ?? `desk${index}`, texture);
  group.add(desk.group);
  const person = agent ? avatar(seed) : null;
  if (person) group.add(person.group);
  const point = { center: new T.Vector3(), yaw: 0, width: 0.78, height: 0.43875, index };
  const tag = new T.Vector3(),
    chair = new T.Vector3();
  function place([x, z, yaw]) {
    group.position.set(x, 0, z);
    group.rotation.y = yaw;
    point.yaw = yaw;
    feet
      .set(obj.pose?.x ?? 0, 0, obj.pose?.z ?? desk.seat.position.z)
      .applyAxisAngle(axis, yaw)
      .add(group.position)
      .add(scene.position);
    tag.copy(feet).setY(1.55);
    point.center.set(0, 1.19, -0.23).applyAxisAngle(axis, yaw).add(group.position).add(scene.position);
  }
  const reaction = agent ? response(wardrobe(seed)) : null;
  const feet = new T.Vector3();
  const obj = { zone: "atelier", point, group, agent, tag, chair, texture, style, place, desk, reaction, turn: 0 };
  obj.tick = (frame) => {
    const t = frame.time;
    const working = !!obj.agent?.working;
    const { x, z, yaw, away, stride } = obj.pose ?? { x: 0, z: 0.7, yaw: 0, away: 0, stride: 0 };
    desk.update(t, working, away);
    swivel(obj, frame, feet);
    const depth = obj.pose ? z : desk.seat.position.z;
    chair.copy(desk.seat.position).applyAxisAngle(axis, point.yaw).add(group.position).add(scene.position);
    tag
      .set(x, 1.55 + away * 0.34, depth)
      .applyAxisAngle(axis, point.yaw)
      .add(group.position)
      .add(scene.position);
    if (!person) return;
    feet.copy(tag).setY(0);
    person.group.visible = !obj.walking && frame.station !== index && !inLens(frame.eye, feet, person.group.visible);
    obj.personVisible = person.group.visible;
    person.group.position.set(x, 0, depth);
    person.group.rotation.y = yaw + obj.turn;
    reaction.pose.beat = obj.pose?.beat;
    regard(reaction, frame, feet, point.yaw + yaw + obj.turn, 1 - away, 0, 0);
    greeting(reaction, 1 - away, 1 - 4 * away * (1 - away));
    const typing = atKeyboard(obj, working, away);
    person.update(t, typing, away, stride, reaction.pose);
  };
  return obj;
}
function refreshStation(old, agent) {
  const changed = old.agent?.state !== agent?.state || old.agent?.name !== agent?.name;
  old.agent = agent;
  if (changed && !old.texture.userData.painted) monitor(old.texture, agent);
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
        refreshStation(old, agent);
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
  function tick(frame, actors) {
    const who = approach(frame, actors, desks, traffic.clip);
    for (const d of desks) {
      if (!d.agent) continue;
      d.walking = d.agent.id === frame.companion?.id;
      notice(d.reaction, d.agent.id, d.tag, frame, who);
    }
    wander(desks, frame, actors);
    for (const d of desks) d.tick(frame);
    return who;
  }
  function desktop(id, image) {
    const d = desks.find((d) => d.agent?.id === id);
    if (!d) return;
    d.texture.userData.painted = true;
    if (!image) return monitor(d.texture, d.agent);
    d.texture.image.getContext("2d").drawImage(image, 0, 0, 1280, 720);
    d.texture.needsUpdate = true;
  }
  return { desktop, desks, board, tick, paint, populate, walls };
}
