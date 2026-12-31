import { companionWalk } from "./promenade-companion.js";
import { fishing } from "./fishing.js";
import { press as letterpress } from "./press.js";
import { telescope } from "./telescope.js";
import { tea } from "./tea.js";
import { dispatch } from "./dispatch.js";
import { motion } from "./motion.js";
import { roundtable } from "./roundtable.js";
import { dive } from "./dive.js";
import { switchboard } from "./switchboard.js";
import { wardrobe } from "./wardrobe.js";
import "./office.css";
import { buttons, $, directory, pointer } from "./controls.js";
import { campus } from "./campus.js";
import { traffic } from "./traffic.js";
import { navigation } from "./camera.js";
import { roster } from "./roster.js";
import { sound } from "./sound.js";
import { editor } from "./editor.js";
import { board } from "./board.js";
import { system } from "./system.js";
import { album } from "./workspace.js";
import { records } from "./records.js";
import { collections } from "./collections.js";
import { paper } from "./paper.js";
import { guide } from "./guide.js";
import { replay } from "./orrery.js";
import { deliberation } from "./deliberation.js";
import { vinyl } from "./vinyl.js";
import { lightbox } from "./lightbox.js";
import { spotlight } from "./spotlight.js";
import { bell } from "./bell.js";
import { voyage } from "./voyage.js";
import { cruise } from "./cruise.js";
import { ferryPose } from "./ferry.js";
import { bindery } from "./bindery.js";
import { coffee } from "./coffee.js";
import { herbarium } from "./herbarium.js";
import { post } from "./post.js";
import { fieldCamera } from "./field-camera.js";
import { darkroom } from "./darkroom.js";
import { gazette } from "./gazette.js";
import { encounter } from "./encounter.js";
import { theatre } from "./theatre.js";
import { chalk } from "./chalk.js";
import { experiences, locate, coastName, mountainName, place, titles } from "./places.js";

import { waterWalk } from "./water-walk.js";
import { studyRoom } from "./study-room.js";
buttons();
const canvas = $("scene"),
  roads = traffic(),
  audio = sound();
const data = Object.fromEntries(Object.keys(titles).map((k) => [k, []]));
let mode = "",
  selected,
  hover,
  goal,
  timer,
  world,
  frameData;
let rain = 0,
  night = 0,
  raining = false,
  sunset = 0,
  track = "local",
  names = false;
function notice(text) {
  $("notice").textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => ($("notice").textContent = ""), 4900);
}
function fade(n) {
  $("shade").style.opacity = String(n);
}
const tap = (x, y) => choose(world.pick(x, y));
const nav = navigation(canvas, {
  ...roads,
  onFoot: (id) => audio.play(id, nav.player),
  onWalk,
  tap,
  arrived,
  lean,
  fade,
});
nav.camera.far = 510;
const model = roster(update, notice);
const search = directory(model, visit, meet, (id) => walk.start(id));
const find = () => {
  nav.release();
  nav.resetInput();
  search();
};
const getPeople = () => model.people;
const zone = () => selected?.zone ?? locate(nav.player).id;
const getData = () => data;
const bag = () => browse("bag", null, selected);
const items = collections({ getData, zone, notice, changed });
function tune(id, volume) {
  track = id;
  $("radio").value = volume;
  mix();
}
let fieldOfView, exposure;
function meet(id) {
  if (!model.people.has(id)) return notice("Not in the active directory");
  start("encounter", { id }, () => panels.encounter(true, id));
}
let passage;
function ride(seat, pan = 0, tilt = 0) {
  if (mode !== "cruise") return;
  if (!passage) audio.play("board-ferry");
  passage = { seat, pan, tilt };
}
function aboard(time) {
  const { seat, pan, tilt } = passage;
  const pose = ferryPose(time, seat);
  pose.yaw += pan;
  pose.pitch = Math.min(1.35, Math.max(-1.35, pose.pitch + tilt));
  return pose;
}
function onIsland() {
  return mode === "bell" || mode === "dive";
}
function roaming() {
  return mode === "voyage" || onIsland();
}
function locationName() {
  if (mode === "dive") return "Sea Glass Atoll";
  if (mode === "bell") return "Bellflower Cay";
  if (mode === "voyage") return "Aboard Petrel";
  if (passage) return "Canal ferry";
  const p = nav.player;
  const mountain = mountainName(p) ?? coastName(p);
  if (mountain) return mountain;
  if (p.x <= -44) return "West Market";
  if (Math.abs(p.x - 55) <= 9 && Math.abs(p.z) <= 15) return "Glasshouse";
  return locate(p).name;
}
function seek() {
  if (layout.active || (mode && $(mode).inert)) return;
  nav.release();
  nav.resetInput();
  $("mix").hidden = true;
  openSearch();
}
function project(id) {
  start("board", world.board, () => showBoard(true, id));
}
let returnTrip;
function ashore(trip, island) {
  if (mode !== "voyage") return;
  explore(island === "glass" ? "dive" : "bell");
  returnTrip = trip;
}
const api = {
  ashore,
  wear: (look) => world.wear(look),
  ride,
  snap: () => {
    if (passage || roaming()) shutter = true;
  },
  sky: (id) => $(id).click(),
  rain: (on) => {
    if (on !== raining) $("weather").click();
  },
  worldSound: (on) => {
    if (on !== !!volume("ambient")) $("soundwalk").click();
  },
  getSky: () => ({ sky: sunset === 1 ? "dusk" : sunset ? "golden" : "day", rain: raining, sound: !!volume("ambient") }),
  locationName,
  search: seek,
  project,
  jump,
  route,
  jumpTo,
  routeTo,
  openCard: (card) => browse(card.kind, card),
  meet,
  canvas,
  getStyle: (id) => model.styles[id] ?? 0,
  getDesk: (id) => model.seats.indexOf(id),
  getReduced: () => nav.reduced,
  lens: (fov) => {
    fieldOfView = fov;
  },
  look: nav.drag,
  shutter: (fn) => {
    exposure = fn;
  },
  sound: (id) => audio.play(id),
  fieldCamera: () => explore("camera"),
  darkroom: (shot) => explore("darkroom", null, shot),
  lightbox: (a, b) => explore("lightbox", null, a, b),
  close,
  visit,
  bag,
  getPeople,
  getData,
  zone,
  ...items,
  notice,
  explore,
  tune,
  transport: audio.transport,
  seek: audio.seek,
  layOut: (cards) => explore("chalk", null, cards),
  decision: (id, revision) => explore("deliberation", null, id, revision),
};
const openSearch = spotlight($("spotlight"), api);
const machine = system($("desk"), {
  ...api,
  find,
  inspect: () => inspect(true),
  paint: (id, image) => world.desktop(id, image),
});
const showDesk = machine.show;
function inspect(on) {
  if (!nav.inspect(on)) return;
  if (on) machine.snapshot();
  hover = null;
  $("desk").inert = true;
  $("perch").hidden = !on;
  canvas.focus();
}
function snapshot() {
  if (mode === "desk" && !$("desk").inert) machine.snapshot();
}
let shutter = false;
function photo() {
  if (!shutter) return;
  shutter = false;
  if (album.length >= 24) return notice("Camera full · Empty Trash in Photos");
  if (passage || roaming()) audio.play("camera");
  const shot = document.createElement("canvas");
  shot.width = Math.max(1, Math.min(960, Math.round((1200 * canvas.width) / canvas.height)));
  shot.height = Math.max(1, Math.round((shot.width * canvas.height) / canvas.width));
  shot.getContext("2d").drawImage(canvas, 0, 0, shot.width, shot.height);
  album.unshift({ canvas: shot, title: locationName(), date: new Date(), deleted: false });
  document.dispatchEvent(new CustomEvent("shoeboxchange"));
  notice("Photo taken · Open Photos on a computer");
}
const showPaper = paper($("papers"), api);
const showMap = guide($("atlas"), { jump, route, jumpTo, routeTo, close, visit, getPeople, stroll, explore });
function take(card) {
  if (!items.getBag().some((c) => card.ref === c.ref)) items.carry(card);
  else notice(`Already carrying ${card.title}`);
}
try {
  world = campus(canvas, nav.camera, { ...api, traffic: roads, carry: take });
} catch (err) {
  $("notice").textContent = `Could not load campus · ${err.message}`;
  throw err;
}
const book = world.actions.find((a) => a.kind === "study");
const showStudy = studyRoom($("study"), api, book);
const showBoard = board($("board"), { ...api, find, paint: world.paint });
const rooms = {
  telescope,
  fishing,
  press: letterpress,
  tea,
  dispatch,
  motion,
  roundtable,
  dive,
  switchboard,
  wardrobe,
  cruise,
  voyage,
  bell,
  bindery,
  herbarium,
  coffee,
  post,
  camera: fieldCamera,
  darkroom,
  encounter,
  gazette,
  chalk,
  theatre,
  replay,
  deliberation,
  vinyl,
  lightbox,
};
const panels = Object.fromEntries(Object.entries(rooms).map(([id, create]) => [id, create($(id), api)]));
function explore(kind, item, ...args) {
  if (kind === "study") return study();
  const target = item ?? world.actions.find((a) => a.kind === kind);
  start(kind, target, () => panels[kind](true, ...args));
}
const layout = editor(model, world, nav, search, notice);
const walk = companionWalk({ ...api, nav, roads, returnToWalk });
const tags = [];
function changed(patch) {
  Object.assign(data, patch);
  data.gallery = data.apps;
  if (data.errors) data.errors.gallery = data.errors.apps;
  data.meeting = items.getPins("forum");
  const n = items.getBag().length;
  $("bag").lastChild.textContent = n ? `Bag · ${n}` : "Bag";
  world.refresh(data);
  showStudy.refresh();
}
function personCard(a) {
  return {
    ref: `agent:${a.id}`,
    kind: "people",
    title: a.name,
    subtitle: a.state,
    agents: [a.id],
    body: a.activity ? `Last recorded tool: ${a.activity}` : a.state,
  };
}
function update(agents, poses, styles) {
  search.populate();
  world.populate(agents, poses, styles, model.people);
  const people = [...model.people.values()].map(personCard);
  changed({ people, agents: people.filter((a) => a.subtitle === "running") });
  for (const desk of [world.board, ...world.desks]) {
    const i = desk.point.index;
    if (!tags[i]) {
      const el = document.createElement("button");
      tags[i] = el;
      $("labels").append(el);
      el.onclick = () => choose(i < 0 ? world.board : world.desks[i]);
    }
    const el = tags[i];
    el.classList.toggle("active", !!desk.agent?.working);
    el.textContent = i < 0 ? "Board" : (desk.agent?.name ?? `Desk ${i + 1}`);
  }
}
function volume(id) {
  return +$(id).value / 100;
}
function listener(time) {
  if (roaming()) return { ...nav.camera.position, yaw: nav.camera.rotation.y };
  if (passage) return aboard(time);
  if (mode === "fishing") return { x: 21, y: 0, z: 109, yaw: Math.PI };
  if (mode === "press") return { x: -21, y: 0, z: 63.2, yaw: 0 };
  if (mode === "tea") return { x: -24, y: 15, z: -87, yaw: 0 };
  if (mode === "telescope") return { x: 24, y: 30, z: -109, yaw: 0 };
  return mode === "vinyl" || mode === "coffee"
    ? { x: -30.4, z: 18, yaw: Math.PI }
    : mode === "study"
      ? book
      : nav.player;
}
function radioLevel() {
  return onIsland() ? 0 : volume("radio");
}
function mix(time = performance.now() / 1000) {
  const p = listener(time),
    zone = locate(p).id;
  audio.mix({
    activity: mode,
    ...p,
    ferry: passage?.seat,
    voyage: panels.voyage.boat,
    time,
    zone,
    track,
    indoors: zone !== "garden",
    rain,
    night,
    music: radioLevel(),
    ambient: volume("ambient"),
    working: data.agents.length,
    speed: mode ? 0 : p.speed,
  });
}
function visit(id) {
  if (!model.people.has(id)) {
    notice("Not in the active directory");
    return;
  }
  let i = model.seats.indexOf(id);
  if (i < 0) {
    i = 7;
    model.seat(id, i);
  }
  const obj = world.desks[i];
  start("desk", obj, () => showDesk(obj.agent));
}
function read(item) {
  const { kind, index } = item;
  if (item.paper) return browse("table", item.paper, item);
  const ref = typeof item.ref === "function" ? item.ref() : item.ref;
  if (kind === "inbox" && item.zone === "forum") return explore("post", item, ref);
  if (kind === "exhibit") return browse("gallery", data.gallery[index], item);
  if (kind === "meeting") return browse("table", null, item);
  browse(kind, ref ? items.find(ref) : null, item);
}
function localAction(item) {
  const response = item.run();
  if (typeof response === "string") notice(response);
}
function sit(item) {
  if (nav.player.seated) return nav.stand();
  if (world.actors.some((a) => Math.hypot(a.group.position.x - item.x, a.group.position.z - item.z) < 0.41))
    return notice("This seat is taken");
  nav.sit(item.seat);
  notice(standHint());
}
const handlers = {
  music: (item) => explore("vinyl", item),
  desk: (o) => (o.target.agent ? visit(o.target.agent.id) : find()),
  map: openMap,
  board: (o) => start("board", o?.kind === "board" ? o : world.board, () => showBoard(true)),
  people: find,
  ...Object.fromEntries(Object.keys(experiences).map((kind) => [kind, (item) => explore(kind, item)])),
  dispatch: (item) => explore("dispatch", item, item?.state),
  herbarium: (o) => explore("herbarium", o, o.ref?.()),
  sit,
};
function useProp(obj) {
  if (obj.id === "lamp") return notice(obj.desk.toggle() ? "Lamp on" : "Lamp off");
  machine.use(obj);
  hover = null;
  inspect(false);
}

function choose(obj) {
  if (!obj) return;
  if (nav.inspecting) return useProp(obj);
  if (nav.busy || mode) return;
  const item = obj.target ?? obj;
  if (layout.active) {
    if (item.point?.index >= 0) layout.select(item.point.index);
    return;
  }
  interact(item, obj);
}
function interactionSound(kind = "inspect") {
  if (kind !== "telescope" && kind !== "press") audio.play(kind === "tea" ? "set-tea" : kind);
}
function interact(item, obj) {
  $("mix").hidden = true;
  hover = null;
  nav.resetInput();
  if (item.run) return localAction(item);
  interactionSound(obj.kind);
  if (obj.kind === "person") return meet(obj.actor.id);
  if (item === world.board) return handlers.board();
  if (item.agent) return visit(item.agent.id);
  if (item.point?.index >= 0) return find();
  (handlers[obj.kind] ?? read)(obj);
}
function browse(kind, card, item) {
  start("papers", item, () => showPaper(kind, card));
}
function openMap() {
  start("atlas", null, () => showMap(frameData));
}
function study() {
  if (!book) return notice("The research table is unavailable.");
  start("study", book, () => showStudy.open());
}
function onWalk(progress) {
  $("journey").hidden = progress === null;
  $("journey").style.setProperty("--distance", String(progress ?? 0));
  hover = null;
}
function stroll() {
  if (!book) return;
  const path = waterWalk(roads, book);
  if (!path) return notice("The path is blocked. Press R to open the research table.");
  if (mode) hide();
  $("floor").classList.remove("clear");
  $("mix").hidden = $("learn").hidden = true;
  goal = null;
  notice("");
  canvas.focus();
  press("soundwalk", !!volume("ambient"));
  nav.stroll(path);
  press("walk", false);
}
function start(next, obj, open) {
  nav.release();
  snapshot();
  const replace = !!mode;
  hover = null;
  notice("");
  if (mode) hide();
  if (nav.busy && !obj?.point) {
    nav.back(true);
    nav.tick(0);
  }
  nav.resetInput();
  $("mix").hidden = true;
  $("floor").hidden = true;
  mode = next;
  selected = obj;
  const panel = $(mode);
  panel.hidden = false;
  panel.inert = !!obj?.point;
  panel.style.opacity = panel.inert ? "0" : "1";
  if (panel.inert) nav.go(obj.point, nav.reduced || replace);
  open();
  if (!panel.inert) arrived();
}
function lean(point, t) {
  if (!mode) return;
  $(mode).style.opacity = String(Math.max(0, (t - 0.86) / 0.14));
  if (!nav.busy) hide();
}
function arrived() {
  const root = $(mode);
  root.inert = false;
  if (mode === "study")
    return (root.querySelector(".rd-scroll") ?? root.querySelector("button"))?.focus({ preventScroll: true });
  if (mode === "desk") return root.focus({ preventScroll: true });
  if (!root.contains(document.activeElement)) root.querySelector("button")?.focus({ preventScroll: true });
}
function hide() {
  if (!mode) return;
  const views = { desk: showDesk, board: showBoard, papers: showPaper, atlas: showMap, study: showStudy.dismiss };
  $("perch").hidden = true;
  if (roaming()) shutter = false;
  if (onIsland()) returnTrip = null;
  if (panels[mode]) panels[mode](false);
  else views[mode](null);
  exposure = null;
  if (passage) {
    passage = null;
    shutter = false;
    audio.play("land-ferry");
  }
  $(mode).hidden = true;
  mode = "";
  selected = null;
  fade(0);
  $("floor").hidden = false;
  canvas.focus();
}
function close() {
  if (!mode) return;
  if (onIsland() && returnTrip) return explore("voyage", null, returnTrip);
  snapshot();
  $("perch").hidden = true;
  if (nav.busy) {
    $(mode).inert = true;
    nav.back(nav.reduced);
    canvas.focus();
  } else hide();
}
// Keep the doorway and the first few steps in view, even if a passer-by
// is standing on the normal arrival point. Never shift into furniture.
function landingRow(p, depth) {
  const sign = p.yaw ? -1 : 1;
  let best,
    score = -Infinity;
  for (const offset of [0, -0.82, 0.82, -1.46, 1.46]) {
    if (!nav.onFoot && offset > 1) continue;
    const dx = sign * offset;
    const x = p.x + dx,
      z = p.z + sign * depth;
    if (!roads.free(x, z)) continue;
    let space = 1.48;
    for (const { group } of world.actors) {
      const across = group.position.x - x;
      const ahead = (z - group.position.z) * sign;
      space = Math.min(space, Math.hypot(across, ahead), Math.hypot(across, ahead - 0.93));
    }
    if (space > score) {
      best = { x, z };
      score = space;
    }
  }
  return score >= 0.75 ? best : null;
}
function arrival(p) {
  for (const depth of [5.4, 4.45, 6.36, 3.5]) {
    const clear = landingRow(p, depth);
    if (clear) return clear;
  }
  return null;
}
function returnToWalk() {
  snapshot();
  hide();
  if (nav.busy) {
    nav.back(true);
    nav.tick(0);
  }
}
function jump(id) {
  const p = place(id);
  returnToWalk();
  goal = null;
  const to = arrival(p);
  if (!to) {
    goal = p;
    return notice(`Entrance crowded · Follow the waypoint to ${p.name}`);
  }
  nav.teleport(to.x, to.z, p.yaw);
}
function jumpTo(p) {
  returnToWalk();
  for (const step of [0, 0.82, -0.82, 1.52, -1.52]) {
    const x = p.x + Math.cos(p.yaw) * step,
      z = p.z - Math.sin(p.yaw) * step;
    if (!roads.free(x, z)) continue;
    if (world.actors.some(({ group: { position: a } }) => Math.hypot(a.x - x, a.z - z) < 0.8)) continue;
    goal = null;
    return nav.teleport(x, z, p.yaw, p.pitch);
  }
  routeTo(p);
  notice("Crowded · Follow the waypoint");
}
function routeTo(p) {
  returnToWalk();
  goal = p;
}
function route(id, person) {
  routeTo(person ? { person } : place(id));
}
function destination() {
  if (!goal?.person) return goal;
  const actor = world.actors.find((a) => a.id === goal.person);
  const person = model.people.get(goal.person);
  if (actor && person) return { x: actor.group.position.x, z: actor.group.position.z, name: person.name };
  goal = null;
  notice("No longer on the map · Press / for the directory");
}
function waypoint() {
  const p = nav.player,
    here = locate(p);
  $("here").textContent = locationName();
  const b = $("goal");
  const to = destination();
  b.hidden = !to;
  if (!to) return;
  const dx = to.x - p.x,
    dz = to.z - p.z;
  const distance = Math.hypot(dx, dz);
  if (!goal.id ? distance < 1.8 : here === goal && (goal.id !== "garden" || distance < 3)) {
    goal = null;
    return;
  }
  const aim = roads.waypoint(p, to, goal.person);
  const angle = Math.atan2(aim.dx, -aim.dz) + p.yaw;
  const i = (Math.round((angle * 4) / Math.PI) + 16) % 8;
  b.textContent = `${"↑↗→↘↓↙←↖"[i]} ${to.name} · ${Math.round(aim.distance)} m`;
}
function standHint() {
  return matchMedia("(pointer:coarse)").matches ? "Move to stand" : "Space to stand";
}
function offscreen(p) {
  return p.z > 1 || p.z < 0 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1;
}
function away(desk) {
  return (
    !layout.active && (locate(nav.player).id !== "atelier" || (desk.agent && desk.agent.id === frameData.companion?.id))
  );
}
function labels() {
  $("labels").hidden = !layout.active && !names;
  if ($("labels").hidden) return;
  for (const desk of [world.board, ...world.desks]) {
    const tag = tags[desk.point.index];
    if (!tag) continue;
    const p = desk.tag.clone().project(nav.camera);
    tag.hidden = away(desk) || offscreen(p);
    if (!tag.hidden)
      tag.style.transform = `translate(${((p.x + 1) * canvas.clientWidth) / 2}px,${((1 - p.y) * canvas.clientHeight) / 2}px) translate(-50%,-100%)`;
  }
}
function aimed() {
  return hover ?? world.pick(canvas.clientWidth / 2, canvas.clientHeight / 2);
}
function prompt() {
  if (nav.strolling) return;
  const hit = aimed(),
    b = $("act");
  b.hidden = !hit;
  if (!hit) return;
  const label = typeof hit.label === "function" ? hit.label() : hit.label;
  b.textContent = hit.kind === "sit" && nav.player.seated ? "Stand up" : label || titles[hit.kind] || "Inspect";
}
function press(id, on) {
  $(id).setAttribute("aria-pressed", String(on));
}
function toggle(id, key, run) {
  $(id).onclick = () => {
    run();
    press(id, key());
  };
}
function bind() {
  pointer(
    canvas,
    nav,
    world,
    choose,
    (d) => {
      hover = d;
    },
    layout,
  );
  canvas.addEventListener("pointerdown", nav.release, true);
  $("soundwalk").onclick = () => {
    const on = !volume("ambient");
    $("ambient").value = on ? 42 : 0;
    press("soundwalk", on);
    mix();
  };
  $("breakaway").onclick = () => {
    nav.release();
    canvas.focus();
  };
  $("skipwalk").onclick = study;
  $("resume").onclick = () => inspect(false);
  $("leave").onclick = close;
  $("seek").onclick = seek;
  $("find").onclick = find;
  $("tasks").onclick = handlers.board;
  $("bag").onclick = bag;
  $("guide").onclick = openMap;
  $("act").onclick = () => choose(aimed());
  $("goal").onclick = () => {
    goal = null;
  };
  toggle("walk", () => !nav.onFoot, nav.walking);
  toggle(
    "names",
    () => names,
    () => (names = !names),
  );
  for (const [id, level] of [
    ["day", 0],
    ["golden", 0.52],
    ["dusk", 1],
  ]) {
    $(id).onclick = () => {
      sunset = level;
      for (const name of ["day", "golden", "dusk"]) press(name, name === id);
    };
  }
  $("listen").onclick = () => explore("vinyl");
  toggle(
    "weather",
    () => raining,
    () => (raining = !raining),
  );
  $("settings").onclick = () => {
    $("mix").hidden = !$("mix").hidden;
  };
  $("ambient").oninput = $("radio").oninput = () => mix();
  $("instant").checked = nav.reduced;
  $("instant").onchange = () => (nav.reduced = $("instant").checked);
  $("sense").oninput = () => (nav.sensitivity = volume("sense"));
  nav.sensitivity = volume("sense");
  window.onkeydown = keyboard;
  window.onkeyup = (e) => {
    nav.keys.delete(e.key.toLowerCase());
  };
  if (matchMedia("(pointer:coarse)").matches)
    $("learn").textContent = "Left thumb to walk · Drag right to look · Tap to interact";
  setTimeout(() => ($("learn").hidden = true), 8500);
}
const shortcuts = {
  l: stroll,
  ...Object.fromEntries(Object.entries(experiences).map(([kind, { key }]) => [key, () => explore(kind)])),
  c: () => {
    shutter = true;
  },
  h: () => {
    nav.home();
    press("walk", false);
  },
  v: () => $("walk").click(),
  e: () => choose(aimed()),
  n: () => $("names").click(),
  m: openMap,
  b: bag,
  p: () => $("floor").classList.toggle("clear"),
};
function reserved(e) {
  return e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || document.querySelector("dialog[open]");
}
function escape() {
  if (mode) close();
  else if (layout.active) layout.cancel();
  else if (nav.player.seated) nav.stand();
  else {
    $("mix").hidden = true;
    $("floor").classList.remove("clear");
  }
}
function keyboard(e) {
  if (reserved(e)) return;
  if (e.key === "`" && !e.target.matches("input,textarea,select,[contenteditable]")) {
    e.preventDefault();
    return seek();
  }
  if (nav.strolling && !["c", "shift"].includes(e.key.toLowerCase())) {
    nav.release();
    if (e.key === "Escape") return;
  }
  handleKey(e);
}
function handleKey(e) {
  if (e.key === "Escape") return escape();
  if (layout.active || panels[mode] || e.target.matches("input,textarea,select,[contenteditable]")) return;
  if (e.key === "/") {
    e.preventDefault();
    find();
    return;
  }
  if (nav.inspecting && e.key === "Enter") return inspect(false);
  if (mode) return;
  motionKey(e);
}
function motionKey(e) {
  const key = e.key.toLowerCase();
  if (key === " ") {
    e.preventDefault();
    if (!e.repeat) nav.jump();
    return;
  }
  if (shortcuts[key]) {
    e.preventDefault();
    if (!e.repeat) shortcuts[key]();
    return;
  }
  hover = null;
  nav.keys.add(key);
}
let previous = performance.now(),
  lastSound = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - previous) / 1000),
    time = now / 1000;
  previous = now;
  if (!document.hidden && canvas.clientHeight) render(time, dt);
  requestAnimationFrame(frame);
}
function perchHint() {
  if (nav.inspecting)
    $("perch").querySelector("span").textContent =
      { glass: "Click a window or Dock icon", lamp: "Switch lamp", notes: "Open notebook", keyboard: "Use keyboard" }[
        hover?.id
      ] ?? "Drag to look · Scroll to zoom";
}
function atmosphere(dt) {
  rain += (Number(raining) - rain) * (nav.reduced ? 1 : 1 - Math.exp(-3 * dt));
  night += (sunset - night) * (nav.reduced ? 1 : 1 - Math.exp(-0.45 * dt));
}
function view(dt, time) {
  nav.tick(dt);
  if (passage || roaming()) {
    const pose = passage ? aboard(time) : panels[mode].tick(time, dt),
      { camera } = nav;
    camera.position.copy(pose);
    camera.rotation.set(pose.pitch, pose.yaw, pose.roll ?? 0, "YXZ");
    camera.fov = pose.fov ?? 70 + Math.max(0, 1 - camera.aspect) * 20;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return;
  }
  if (fieldOfView != null) {
    nav.camera.fov = fieldOfView;
    nav.camera.updateProjectionMatrix();
  }
}
function expose() {
  const fn = exposure;
  exposure = null;
  fn?.(canvas);
  photo();
}
function paused() {
  return !passage && !roaming() && mode && !$(mode).inert && mode !== "encounter" && mode !== "camera";
}
function sceneFrame(time, dt) {
  return {
    ferry: passage?.seat,
    voyage: panels.voyage.boat,
    bell: mode === "bell",
    dive: mode === "dive" ? panels.dive.draw : null,
    score: panels.bell.music(),
    time,
    dt,
    night,
    rain,
    companion: walk.tick({ mode, editing: layout.active, time }),
    dispatch: mode === "dispatch" ? selected?.id : null,
    encounter: mode === "encounter" ? selected.id : null,
    editing: layout.active,
    reduced: nav.reduced,
    music: radioLevel(),
    data,
    station: nav.station,
    player: nav.player,
  };
}
function render(time, dt) {
  if (time - lastSound > 0.2) {
    mix(time);
    lastSound = time;
  }
  if (mode === "atlas") {
    showMap(frameData);
    return;
  }
  if (paused()) return;
  atmosphere(dt);
  view(dt, time);
  if (!nav.player.seated && $("notice").textContent === standHint()) notice("");
  frameData = sceneFrame(time, dt);
  world.draw(frameData);
  expose();
  perchHint();
  frameData.actors = world.actors;
  if (!mode) {
    labels();
    $("compass").hidden = layout.active;
    if (layout.active) {
      $("act").hidden = true;
      return;
    }
    waypoint();
    prompt();
  }
}
bind();
items.start();
records(changed);
void model.start();
requestAnimationFrame(frame);
