import * as T from "./graphics.js";
import { architecture } from "./architecture.js";
import { garden } from "./garden.js";
import { atelier } from "./studio.js";
import { library } from "./library.js";
import { ops } from "./ops.js";
import { gallery } from "./gallery.js";
import { cafe } from "./cafe.js";
import { forum } from "./forum.js";
import { skyline } from "./skyline.js";
import { chalkDisplay } from "./chalk-display.js";
import { office } from "./room.js";
import { screen, pinboard } from "./displays.js";
import { places, relative, absolute, locate } from "./places.js";
import { avatar } from "./avatar.js";
import { life, satchel } from "./life.js";
import { ground } from "./garden-plan.js";
import { weather } from "./weather.js";

const build = { garden, atelier, library, ops, gallery, cafe, forum };
function layer(scene, p) {
  const g = new T.Group();
  g.position.set(p.x, 0, p.z);
  g.rotation.y = p.yaw;
  scene.add(g);
  return g;
}
function kitFor(scene, p, api) {
  const { actions, seats, traffic, sound, carry } = api;
  const displays = [];
  const kit = { transport: api.transport, zone: p.id, group: layer(scene, p), roof: layer(scene, p), sound, carry };
  kit.block = (x, z, w, d, yaw = 0, h) => {
    const pos = absolute(p, x, z);
    traffic.block(pos.x, pos.z, w, d, yaw + p.yaw, h);
  };
  kit.action = (spec) => {
    const { x, z } = absolute(p, spec.x, spec.z);
    const yaw = (spec.yaw ?? 0) + p.yaw;
    const center = new T.Vector3(x, spec.y, z);
    const obj = { ...spec, x, z, yaw, center, zone: p.id };
    if (spec.point) obj.point = { ...spec.point, center, yaw };
    actions.push(obj);
    return obj;
  };
  kit.seat = (id, x, y, z, yaw = 0, reserved = false) => {
    const seat = { ...absolute(p, x, z), id: `${p.id}:${id}`, y, yaw: yaw + p.yaw };
    if (!reserved) seats.push(seat);
    kit.action({ id, kind: "sit", label: "Take a seat", seat, x, y: y + 0.16, z, yaw, w: 0.57, h: 0.56, d: 0.58 });
  };
  kit.display = (spec) => {
    const surface = screen(kit, spec);
    displays.push(surface);
    return surface.mesh;
  };
  kit.refresh = (data) => {
    for (const d of displays) d.refresh(data);
  };
  return kit;
}
function pavilion(scene, p, api) {
  const kit = kitFor(scene, p, api);
  const shell = layer(scene, p);
  const outside = p.id === "garden";
  const structure = outside ? skyline({ ...kit, group: shell }) : architecture({ ...kit, group: shell });
  const detail = build[p.id](kit);
  const refreshPins = pinboard(kit, api.getPins);
  const eye = new T.Vector3();
  function tick(frame, actors) {
    const near = relative(p, frame.eye.x, frame.eye.z);
    const dist = Math.hypot(near.x, near.z);
    const planning = frame.editing && p.id === "atelier";
    kit.roof.visible = !planning;
    kit.group.visible = outside || dist < 35 || planning;
    if (!kit.group.visible) return;
    const people = actors.map((a) => relative(p, a.group.position.x, a.group.position.z));
    people.push(relative(p, frame.player.x, frame.player.z));
    eye.set(near.x, frame.eye.y, near.z);
    const local = { ...frame, eye, people };
    structure?.(local);
    detail?.(local);
  }
  return {
    kit,
    tick,
    refresh(data) {
      kit.refresh(data);
      refreshPins();
    },
  };
}
function rendererFor(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65, Math.sqrt(2150000 / (w * h))));
    renderer.setSize(w, h, false);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  return renderer;
}
function traveller(scene, getBag) {
  const carry = satchel();
  let me = avatar("Camellia afternoon", {});
  scene.add(me.group);
  me.group.add(carry.book);
  function wear(look) {
    const next = avatar("Camellia afternoon", look);
    next.group.add(carry.book);
    me.dispose();
    me = next;
    scene.add(me.group);
  }
  function tick({ player, time, editing, ferry, voyage, bell }) {
    me.group.visible = player.third && !editing && !ferry && !voyage && !bell;
    if (!me.group.visible) return;
    me.group.position.set(player.x, player.y, player.z);
    me.group.rotation.y = player.bodyYaw;
    me.update(time, false, player.seated ? 0 : 1, Math.min(1.35, player.speed * 0.65), {
      left: carry.pose(getBag().length, player, time),
      beat: player.beat,
      elevation: player.y - ground(player.x, player.z),
      look: 0,
      nod: 0,
    });
  }
  return { wear, tick };
}
function visitors(crowd, desks) {
  const actors = [...crowd.actors];
  for (const d of desks) {
    if (!d.agent || d.walking) continue;
    actors.push({ id: d.agent.id, group: { position: d.tag } });
  }
  return actors;
}
export function campus(canvas, camera, api) {
  const renderer = rendererFor(canvas),
    scene = new T.Scene();
  const sky = weather(scene, renderer),
    seats = [],
    actions = [];
  const rooms = new Map(places.map((p) => [p.id, pavilion(scene, p, { ...api, seats, actions })]));
  const studio = rooms.get("atelier").kit;
  const work = office(studio, api.traffic);
  chalkDisplay(studio);
  const crowd = life(scene, { ...api.traffic, seats });
  const me = traveller(scene, api.getBag);
  const pick = picker(canvas, camera, actions, work.desks, crowd, api);
  let edit = false,
    actors = [],
    layout = "";
  function populate(agents, poses, styles, people) {
    work.populate(agents, poses, styles);
    const key = JSON.stringify(poses);
    if (key !== layout) {
      work.walls();
      layout = key;
    }
    crowd.update(
      people,
      agents.map((a) => a?.id),
      styles,
    );
  }
  function draw(frame) {
    if (frame.dive) return frame.dive(renderer, camera, frame);
    const { editing } = frame;
    edit = editing;
    const indoor = locate(camera.position).id !== "garden";
    const params = { ...frame, eye: camera.position, indoors: indoor };
    sky(params);
    me.tick(params);
    crowd.prepare(frame.companion);
    params.approach = work.tick(params, crowd.actors);
    crowd.tick(params, work.desks);
    actors = visitors(crowd, work.desks);
    for (const room of rooms.values()) room.tick(params, actors);
    renderer.render(scene, camera);
  }
  return {
    ...work,
    ...pick,
    wear: me.wear,
    draw,
    actions,
    populate,
    get actors() {
      return actors;
    },
    refresh(data) {
      for (const room of rooms.values()) room.refresh(data);
    },
    pick: (x, y) => pick.hit(x, y, edit),
  };
}
const inv = new T.Matrix4(),
  scale = new T.Vector3(1, 1, 1),
  q = new T.Quaternion(),
  up = new T.Vector3(0, 1, 0);
const local = new T.Ray(),
  box = new T.Box3(),
  v = new T.Vector3();
function distance(ray, o) {
  const { w, h, d, yaw, center } = o;
  inv.compose(center, q.setFromAxisAngle(up, yaw), scale).invert();
  local.copy(ray).applyMatrix4(inv);
  if (o.frontOnly && local.direction.z >= 0) return Infinity;
  box.max.set(w / 2, h / 2, d / 2);
  box.min.copy(box.max).negate();
  const hit = local.intersectBox(box, v);
  return hit ? local.origin.distanceTo(v) : Infinity;
}
function movingHits(desks, crowd, api) {
  const moving = [];
  for (const desk of desks) {
    const { point, agent, tag } = desk;
    const label = agent ? `Visit ${agent.name}` : "Find someone";
    moving.push({
      center: point.center.clone().setY(0.84),
      w: 1.89,
      d: 1.23,
      h: 1.44,
      yaw: point.yaw,
      kind: "desk",
      label,
      target: desk,
      point,
    });
    if (agent && desk.personVisible !== false)
      moving.push({
        center: tag.clone().addScaledVector(up, -0.67),
        w: 0.52,
        h: 1.28,
        d: 0.54,
        yaw: 0,
        kind: "person",
        actor: agent,
        target: desk,
        label: `Meet ${agent.name}`,
      });
  }
  for (const actor of crowd.actors) {
    if (!actor.group.visible) continue;
    const center = actor.group.position.clone();
    center.y += 0.93;
    moving.push({
      center,
      w: 0.65,
      h: 1.75,
      d: 0.65,
      yaw: 0,
      kind: "person",
      actor,
      label: () => `Meet ${api.getPeople().get(actor.id)?.name ?? "someone"}`,
    });
  }
  return moving;
}
function obscured(ray, dist, traffic) {
  if (dist < 1.2) return false;
  const end = ray.at(dist, new T.Vector3());
  return traffic.clip(ray.origin, end).distanceTo(end) > 0.65;
}
function picker(canvas, camera, actions, desks, crowd, api) {
  const caster = new T.Raycaster(),
    table = new T.Plane(up, -0.74);
  function ray(x, y) {
    caster.setFromCamera({ x: (2 * x) / canvas.clientWidth - 1, y: 1 - (2 * y) / canvas.clientHeight }, camera);
    return caster.ray;
  }
  function tabletop(x, y) {
    return ray(x, y).intersectPlane(table, new T.Vector3());
  }
  function hit(x, y, editing) {
    const r = ray(x, y);
    let best = editing ? 80 : 8,
      target;
    const items = movingHits(desks, crowd, api);
    if (!editing) items.push(...actions);
    for (const o of items) {
      if (editing && !o.target) continue;
      if (r.origin.distanceToSquared(o.center) > (best + 5) ** 2) continue;
      const dist = distance(r, o);
      if (dist >= best) continue;
      if (!editing && obscured(r, dist, api.traffic)) continue;
      best = dist;
      target = o;
    }
    return resolve(target, r);
  }
  function resolve(target, r) {
    const paper = target?.paperAt?.(r);
    return paper ? { ...target, paper, label: paper.title } : target;
  }
  function inspect(index, x, y) {
    const d = desks[index];
    if (!d) return;
    const r = ray(x, y);
    const glass = caster.intersectObject(d.desk.screen, false)[0];
    if (glass) return { id: "glass", uv: glass.uv };
    for (const prop of d.desk.props) {
      const center = d.group.localToWorld(new T.Vector3(prop.x, prop.y, prop.z));
      if (Number.isFinite(distance(r, { ...prop, center, yaw: d.point.yaw }))) return { id: prop.id, desk: d.desk };
    }
  }
  return { hit, tabletop, inspect };
}
