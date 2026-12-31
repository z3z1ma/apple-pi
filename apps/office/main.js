import "./office.css";
import { breaks } from "./break.js";
import { editor } from "./editor.js";
import { buttons, $, directory, pointer } from "./controls.js";
import { room } from "./room.js";
import { navigation } from "./camera.js";
import { roster } from "./roster.js";
import { sound } from "./sound.js";
import { board } from "./board.js";
import { desktop } from "./desktop.js";

const wander = breaks();
buttons();
const canvas = $("scene"),
  notice = (text) => {
    $("notice").textContent = text;
  };
let inside = false,
  selected,
  rain = false,
  names = true,
  hover;
const nav = navigation(canvas, { arrived, lean });
const audio = sound();
const model = roster(update, notice);
const search = directory(model, visit);
const find = () => search();
const showDesk = desktop($("desk"), { close, visit, find });
let world;
try {
  world = room(canvas, nav.camera);
} catch (error) {
  notice("Could not open the 3D floor · WebGL 2 required");
  throw error;
}
const showBoard = board($("board"), { close, visit, find, paint: world.paint });
const tags = [];
const layout = editor(model, world, nav, search, notice);
function update(agents, poses, styles) {
  world.populate(agents, poses, styles);
  mix();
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
    el.title = desk.agent ? `${desk.agent.name} · ${desk.agent.state}` : "";
    el.textContent = i < 0 ? "Board" : (desk.agent?.name ?? `Desk ${i + 1}`);
  }
}
function mix() {
  audio(+$("radio").value / 100, +$("ambient").value / 100, rain, world.desks.filter((d) => d.agent?.working).length);
}
function visit(id) {
  const agent = model.people.get(id);
  if (!agent) {
    notice("Not in the live directory");
    return;
  }
  let i = model.seats.indexOf(id);
  if (i < 0) {
    i = 7;
    model.seat(id, i);
  }
  start(world.desks[i]);
}
function choose(obj) {
  if (!obj || nav.busy) return;
  const index = obj.point.index;
  if (layout.active) {
    if (index >= 0) layout.select(index);
    return;
  }
  if (index < 0 || obj.agent) start(obj);
  else find();
}
function start(obj) {
  if (selected) hide();
  selected = obj;
  $("mix").hidden = true;
  $("floor").hidden = true;
  nav.go(obj.point, $("instant").checked || inside);
  inside = false;
  const panel = surface();
  panel.inert = true;
  panel.style.opacity = "0";
  panel.hidden = false;
  if (obj === world.board) showBoard(true);
  else showDesk(obj.agent);
}
function surface() {
  return selected === world.board ? $("board") : $("desk");
}
function lean(point, t) {
  if (!selected) return;
  surface().style.opacity = String(Math.max(0, (t - 0.87) / 0.13));
  if (!nav.busy) hide();
}
function arrived() {
  inside = true;
  const panel = surface();
  panel.inert = false;
  panel.querySelector("button")?.focus({ preventScroll: true });
}
function hide() {
  selected = null;
  showDesk(null);
  showBoard(false);
  $("desk").hidden = true;
  $("board").hidden = true;
}
function close() {
  surface().inert = true;
  inside = false;
  nav.back($("instant").checked);
  canvas.focus();
}
function labels() {
  if (!nav.busy) {
    if (selected) hide();
    $("floor").hidden = false;
  }
  if ($("floor").hidden) return;
  const taken = [];
  for (const desk of [world.board, ...world.desks]) {
    const tag = tags[desk.point.index];
    if (!tag) continue;
    const p = desk.tag.clone().project(nav.camera);
    tag.hidden = hideTag(desk, p);
    if (!tag.hidden) placeLabel(tag, p, taken);
  }
}
function placeLabel(tag, p, taken) {
  const x = ((p.x + 1) * canvas.clientWidth) / 2;
  let y = ((1 - p.y) * canvas.clientHeight) / 2;
  const r = tag.offsetWidth / 2 + 3;
  while (taken.some((b) => Math.abs(b.x - x) < b.r + r && Math.abs(b.y - y) < 27)) y -= 28;
  taken.push({ x, y, r });
  tag.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
}
function hideTag(desk, p) {
  if (p.z > 1 || p.z < 0 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return true;
  if (layout.active) return desk === world.board;
  return (!names && hover !== desk) || (!desk.agent && desk !== world.board);
}
function press(id, on) {
  $(id).setAttribute("aria-pressed", String(on));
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
  $("find").onclick = find;
  $("tasks").onclick = () => choose(world.board);
  $("home").onclick = () => {
    nav.home();
    press("walk", false);
    $("mix").hidden = true;
  };
  $("walk").onclick = () => {
    nav.walking();
    press("walk", nav.onFoot);
  };
  $("names").onclick = () => {
    names = !names;
    press("names", names);
  };
  press("names", names);
  $("settings").onclick = () => {
    $("mix").hidden = !$("mix").hidden;
  };
  $("weather").onclick = () => {
    rain = !rain;
    press("weather", rain);
    mix();
  };

  $("ambient").oninput = mix;
  $("radio").oninput = mix;
  $("instant").checked = matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.onkeydown = keyboard;
  window.onkeyup = (e) => nav.keys.delete(e.key.toLowerCase());
  window.onblur = () => nav.keys.clear();
}
function reserved(e) {
  return e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || document.querySelector("dialog[open]");
}
function escape() {
  if (nav.busy) close();
  else if (layout.active) layout.cancel();
  else $("mix").hidden = true;
}
function keyboard(e) {
  if (reserved(e)) return;
  if (e.key === "Escape") return escape();
  if (layout.active) return;
  if (e.target.matches("input,textarea,[contenteditable]")) return;
  if (e.key === "/") {
    e.preventDefault();
    find();
    return;
  }
  if (nav.busy) return;
  const key = e.key.toLowerCase();
  if (key === "h") $("home").click();
  else if (key === "n") $("names").click();
  else nav.keys.add(key);
}
let previous = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  if (inside || document.hidden || !canvas.clientHeight) return;
  nav.tick(dt);
  wander(world.desks, now / 1000, dt, layout.active || $("instant").checked);
  world.draw(now / 1000, dt, rain);
  labels();
}
bind();
void model.start();
requestAnimationFrame(frame);
