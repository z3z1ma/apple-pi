import "./guide.css";
import { experiences, places, place, locate } from "./places.js";
import { illustration, atmosphere } from "./atlas-print.js";

// One original for the atlas and its thumbnails. Consumers can sample
// this canvas with drawImage; only the map mounts it or adds live marks.
let original;
export function printAtlas(paint = true) {
  if (!original && paint) {
    const canvas = document.createElement("canvas");
    canvas.className = "print";
    canvas.setAttribute("aria-label", "Campus map · North is up");
    illustration(canvas);
    original = canvas;
  }
  return original;
}

// These stops belong to the garden, not the architectural coordinate system.
// Their points are on the public side of each counter, facing the action.
const benchView = [-Math.atan2(1, 0.45), -0.72];
export const market = [
  [
    "Ferry",
    "Ferry landing",
    -46.4,
    -24.9,
    "Board the Seto canal boat at the sun sign by the north ramp. Try the view from the bow.",
    Math.PI / 2,
    -0.08,
  ],
  ["News", "Newsstand", -47.85, -5.65, "Read the Campus Gazette under the awning on the west promenade."],
  ["Tea", "Tea stall", -47.85, 5.25, "Take the middle ramp, then turn south for riverside matcha."],
  ["Dango", "Dango stall", -47.85, 10.7, "Try the three-colour dumplings on the way to the south lookout."],
  [
    "Sunset",
    "Sunset frame",
    -48.4,
    0.43,
    "Aim west through the round frame at golden hour for a sunset portrait.",
    1.426,
    0.15,
  ],
  [
    "Seats",
    "North bench",
    -50.1,
    -17.1,
    "Sit on the north lookout above the river and watch the sun go down.",
    ...benchView,
  ],
  [
    "Seats",
    "South bench",
    -50.1,
    17,
    "Sit on the south lookout above the river and watch the sun go down.",
    ...benchView,
  ],
  [
    "Tailor",
    "Tailor shop",
    -44.6,
    24.55,
    "Look for the indigo awning at the south ramp. Try on a coat or change your hairstyle in the mirror.",
    Math.PI / 2,
    0.015,
  ],
]
  .map(([tag, name, x, z, hint, yaw = -Math.PI / 2, pitch = 0]) => ({
    id: "market",
    tag,
    name,
    x,
    z,
    hint,
    yaw,
    pitch,
  }))
  .sort((a, b) => a.z - b.z);
export const glasshouse = {
  id: "glasshouse",
  name: "Glasshouse",
  x: 48,
  z: 0,
  yaw: -Math.PI / 2,
  pitch: 0.1,
  hint: "Glasshouse of Ideas · East terrace",
};
const news = market.find((p) => p.tag === "News");
const ferry = market.find((p) => p.tag === "Ferry");
const destinations = [...places, news, glasshouse];
const counters = new Map([
  ["gazette", news],
  ["cruise", ferry],
  ["wardrobe", market.find((p) => p.tag === "Tailor")],
  ["herbarium", glasshouse],
]);
export function roomPoint(kind) {
  return counters.get(kind) ?? place(experiences[kind].place);
}
// A hall name takes you to its door. Looking up a specific fixture can
// take you right to its controls without redefining which hall owns it.
const fixtures = new Map();
const rooms = new Map();
for (const kind of Object.keys(experiences)) {
  const p = roomPoint(kind);
  if (!rooms.has(p)) rooms.set(p, []);
  rooms.get(p).push(kind);
  const { approach, label } = experiences[kind];
  if (approach) {
    const stop = { ...approach, id: p.id, name: label, hint: p.name };
    fixtures.set(kind, stop);
    rooms.set(stop, [kind]);
  }
}
// Photo tools are useful at the lookouts, but they're not located there.
for (const stop of market) if (!rooms.has(stop)) rooms.set(stop, ["camera", "darkroom"]);
function stopAt(z) {
  return market.reduce((a, b) => (Math.abs(z - a.z) <= Math.abs(z - b.z) ? a : b));
}
function hereAt(point) {
  if (Math.abs(point.x - 55) <= 9 && Math.abs(point.z) <= 15) return glasshouse;
  return point.x <= -44 ? stopAt(point.z) : locate(point);
}
function caption(p, query = "") {
  const kinds = rooms.get(p);
  const match = kinds.find((k) => fold(experiences[k].label).includes(query));
  return experiences[match ?? kinds[0]].label;
}
function position(node, x, z) {
  node.style.left = `${((x + 60) * 100) / 132}%`;
  node.style.top = `${50 + (z * 100) / 84}%`;
}
function button(parent, cls, label, run) {
  const element = document.createElement("button");
  element.className = cls;
  element.textContent = label;
  element.onclick = run;
  parent.append(element);
  return element;
}
function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}
function overlay(chart, select) {
  const air = chart.querySelector(".air").getContext("2d");
  air.scale(1.5, 1.5);
  air.translate(600, 420);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const labels = new Map(),
    marks = new Map(),
    me = chart.querySelector(".bearing");
  const pin = chart.querySelector(".market-pin");
  for (const p of destinations) {
    const label = button(chart, "landmark", p.tag ? "Market" : p.name, () => select(p));
    label.dataset.place = p.id;
    label.title = caption(p);
    labels.set(p, label);
  }
  chart.onclick = (e) => {
    if (e.target !== original) return;
    const box = chart.getBoundingClientRect();
    const x = ((e.clientX - box.left) * 132) / box.width - 60,
      z = ((e.clientY - box.top) * 84) / box.height - 42;
    if (Math.abs(x - 55) <= 10 && Math.abs(z) < 16) return select(glasshouse);
    if (x < -39 && z < 32) return select(stopAt(z));
    // The overhanging eaves are part of the illustrated hit area, not
    // part of the building for purposes of locating a person.
    select(places.find((p) => p.z && Math.abs(p.x - x) < 10.25 && Math.abs(p.z - z) < 8.3) ?? place("garden"));
  };
  function mark(id, point, person, active) {
    let node = marks.get(id);
    if (!node) {
      node = button(chart, "visitor", "", () => select(null, id));
      marks.set(id, node);
    }
    if (node.title !== person.name) {
      node.title = person.name;
      node.setAttribute("aria-label", person.name);
    }
    if (node.getAttribute("aria-pressed") !== String(active)) node.setAttribute("aria-pressed", String(active));
    position(node, point.x, point.z);
    // Anchor the name at the same fraction of its width as the dot on
    // the chart, so even the two distant overlooks have room for a label.
    node.style.setProperty("--anchor", node.style.left);
  }
  // Keep the player's arrow visible even on the narrowest sheet. The
  // reader can stand anywhere along the outer walks, behind the captions.
  function captionDepth(z) {
    if (z < 18) return 29;
    return z < 24 ? 35 : z - 11;
  }
  function orient(player, zone, target) {
    chart.classList.toggle("compass-left", player.x > 27 && player.z < -23);
    chart.classList.toggle("scale-right", player.x < -27 && player.z > 23);
    pin.hidden = Boolean(target || !zone?.tag);
    if (!pin.hidden) position(pin, zone.x, zone.z);
  }
  function marketDepth({ x, z }) {
    if (x >= -42 || Math.abs(z) >= 16) return 0;
    return z < 0 ? 17 : -17;
  }
  function captions(player, zone, target) {
    orient(player, zone, target);
    for (const [p, label] of labels) {
      label.setAttribute("aria-pressed", String(p.id === zone?.id && !target));
      // A courtyard label belongs on open ground; move it to the opposite
      // side of the crossing when the reader passes underneath.
      if (p.tag) position(label, -54, marketDepth(player));
      else if (p === glasshouse) position(label, 53, player.x > 28 && player.z > 8 ? -14 : 21);
      else if (!p.z) position(label, player.x > 0 ? -24 : 24, 0);
      else {
        const side = Math.sign(p.z);
        position(label, p.x * 1.1 - 1.5, side * captionDepth(side * player.z));
      }
    }
  }
  return (frame, people, points, zone, target) => {
    const { player } = frame;
    position(me, player.x, player.z);
    me.style.transform = `translate(-50%,-50%) rotate(${-player.yaw}rad)`;
    atmosphere(air, frame, reduce.matches, zone?.id === "library" && !target, zone === ferry && !target);
    captions(player, zone, target);
    for (const [id, point] of points) if (people.has(id)) mark(id, point, people.get(id), id === target);
    for (const [id, node] of marks)
      if (!points.has(id) || !people.has(id)) {
        node.remove();
        marks.delete(id);
      }
  };
}
function matches(p, query) {
  const terms = p.tag ? `West market ${p.tag} ${p === news ? "newspaper gazette" : ""}` : features[p.id];
  const actions = (rooms.get(p) ?? []).filter((k) => roomPoint(k) === p);
  const haystack = fold(`${p.name} ${p.hint} ${actions.map((k) => `${k} ${experiences[k].label}`).join(" ")} ${terms}`);
  return query.split(/\s+/).every((q) => haystack.includes(q));
}
function directory(container, input, select) {
  let previousQuery, placesOnly;
  const rows = new Map(),
    empty = document.createElement("small");
  empty.textContent = "No matches";
  container.append(empty);
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) container.querySelector("button")?.click();
  };
  function row(id) {
    const node = button(container, "person", "", () => select(null, id));
    const name = document.createElement("span"),
      location = document.createElement("small");
    node.append(name, location);
    const result = { node, name, location };
    rows.set(id, result);
    return result;
  }
  function results(query) {
    for (const node of container.querySelectorAll(".place-result")) node.remove();
    if (!query && !placesOnly) return;
    const options = query ? [...places, ...market, glasshouse] : destinations;
    if (query) options.sort((a, b) => Number(fold(b.name).startsWith(query)) - Number(fold(a.name).startsWith(query)));
    for (const p of options) {
      if (!matches(p, query)) continue;
      result(p, query);
    }
  }
  function result(p, query) {
    const fixture = query && rooms.get(p).find((k) => fixtures.has(k) && fold(experiences[k].label).startsWith(query));
    const stop = fixtures.get(fixture) ?? p;
    const node = button(container, "person place-result", !query && p.tag ? "West Market" : p.name, () => select(stop));
    node.title = p.hint;
    node.dataset.place = query ? stop.name : p.id;
    const detail = document.createElement("small");
    detail.textContent = query && p.tag ? "West Market" : caption(p, query);
    node.append(detail);
  }
  function refreshPlaces(query, noPeople, zone) {
    if (previousQuery !== query || placesOnly !== noPeople) {
      placesOnly = noPeople;
      for (const { node } of rows.values()) node.remove();
      rows.clear();
      results(query);
      container.scrollTop = 0;
      previousQuery = query;
    }
    for (const node of container.querySelectorAll(".place-result"))
      node.setAttribute("aria-pressed", String(node.dataset.place === (query ? zone?.name : zone?.id)));
  }
  return (people, points, target, zone) => {
    const query = fold(input.value.trim());
    refreshPlaces(query, people.size === 0, zone);
    const shown = new Set();
    for (const [id, person] of people) {
      if (!fold(person.name).includes(query)) continue;
      const { node, name, location } = rows.get(id) ?? row(id);
      const where = points.has(id) ? hereAt(points.get(id)).name : "Off map";
      setText(name, person.name);
      setText(location, where);
      node.title = `${person.name} · ${person.state} · ${where}`;
      node.setAttribute("aria-pressed", String(id === target));
      shown.add(id);
    }
    for (const [id, { node }] of rows)
      if (!shown.has(id)) {
        node.remove();
        rows.delete(id);
      }
    empty.hidden = Boolean(container.querySelector("button"));
  };
}
const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const features = {
  glasshouse: "Trace an idea from seed to bloom under the wisteria beside the lily pool.",
  library: "Follow the water path to the reading desk, or bind a book of your own.",
  garden: "Cross the cedar bridge or ring the chimes between the halls.",
  atelier: "Open a computer and press F2 for Spaces, F3 for Mission Control or F4 to switch apps.",
  ops: "Trace handoffs at the switchboard by the west server bank, or replay the workspace timeline.",
  forum: "Trace the debate behind a decision under the lantern roof.",
  cafe: "Drop the needle on a record at Koharu, under the striped awnings.",
  gallery: "Look for the winged roof. Compare two images under the skylight.",
};
export function approachOf(point, kind) {
  const stop = fixtures.get(kind) ?? point;
  if (places.includes(stop)) return null;
  const { x, z, name, yaw, pitch } = stop;
  return { x, z, name, yaw, pitch };
}
function placeDistance(player, zone, here) {
  if (zone === here && zone.id !== "garden" && !zone.tag) return "Here";
  return distance(player, zone);
}
function distance(from, to) {
  if (!to) return "";
  const x = to.x - from.x,
    z = to.z - from.z;
  const d = Math.round(Math.hypot(x, z));
  if (!d) return "Here";
  const bearing = Math.round((Math.atan2(x, -z) * 4) / Math.PI);
  return `${d} m ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][(bearing + 8) % 8]}`;
}
function entrances(container, explore) {
  const stroll = container.querySelector(".stroll");
  const buttons = Object.entries(experiences).map(([kind, room]) => {
    const node = button(
      container,
      "enter-room",
      kind === "study" ? "Read" : kind === "cruise" ? "Board canal ferry" : room.label,
      () => explore(kind),
    );
    const key = document.createElement("kbd");
    key.textContent = room.key.toUpperCase();
    node.title = `${room.label} · From campus · ${key.textContent}`;
    key.setAttribute("aria-hidden", "true");
    node.append(key);
    return { node, kind };
  });
  let current;
  return (p) => {
    if (p === current) return;
    current = p;
    const kinds = rooms.get(p) ?? [];
    stroll.hidden = !kinds.includes("study");
    container.hidden = !kinds.length;
    for (const { node, kind } of buttons) node.hidden = !kinds.includes(kind);
  };
}
export function guide(root, { jump, route, close, visit, getPeople, stroll, explore, jumpTo, routeTo }) {
  root.classList.add("field-guide");
  root.innerHTML = `<div class="map-binding">
  <header><h2>Campus atlas</h2><button class="fold" aria-label="Close map">×</button></header>
  <div class="plate">
    <div class="chart">
      <canvas class="air" width="1980" height="1260" aria-hidden="true"></canvas>
      <i class="market-pin" hidden></i><i class="bearing" title="You"></i><b class="north">N</b><span class="scale">10 m</span>
    </div>
    <div class="key"><button class="here"></button><button class="people-key">People</button><button class="ferry-key" title="Preview the Seto River Line at West Market">Canal ferry ↗</button><button class="water-key" title="Preview the walk from Atelier to Library">Water path ↗</button></div>
  </div>
  <section class="destination">
    <div class="headings"><h3 aria-live="polite"></h3><small class="distance" title="Straight-line distance and compass bearing"></small></div>
    <div class="notes"></div><div class="stops" role="group" aria-label="West Market" hidden></div><p class="feature"></p>
    <div class="ways"><button class="route">Set waypoint</button><button class="jump">Go now ↗</button></div>
    <div class="ways experiences"><button class="stroll" title="From Atelier to the Library reading desk" aria-label="Walk the water path">Walk path</button></div>

  </section>
  <div class="finder"><input type="search" aria-label="Find people, places or rooms" placeholder="Person, place or room…" autocomplete="off"></div><div class="names"></div></div>`;
  const $ = (s) => root.querySelector(s);
  const input = $("input"),
    way = $(".route"),
    go = $(".jump");
  let frame,
    zone,
    target,
    last = -Infinity;
  function select(p, id) {
    zone = p;
    target = id;
    last = -Infinity;
    update();
    $(".destination").scrollIntoView({ block: "nearest" });
  }
  const map = overlay($(".chart"), select),
    list = directory($(".names"), input, select);
  const stops = market.map((p) => {
    const tag = p.tag === "Seats" ? `${p.name[0]} seat` : p.tag;
    const node = button($(".stops"), "", tag, () => select(p));
    node.title = p.name;
    return { node, p };
  });
  $(".fold").onclick = close;
  $(".here").onclick = () => select(hereAt(frame.player));
  $(".people-key").onclick = () => {
    input.focus();
    input.select();
  };
  $(".ferry-key").onclick = () => select(ferry);
  $(".water-key").onclick = () => select(place("library"));
  $(".stroll").onclick = () => stroll();
  const roomActions = entrances($(".experiences"), explore);
  input.oninput = () => {
    last = -Infinity;
    update();
  };
  way.onclick = () => {
    const stop = !target && approachOf(zone);
    if (stop) routeTo(stop);
    else route(zone.id, target);
  };
  go.onclick = () => {
    if (target) return visit(target);
    const stop = approachOf(zone);
    if (stop) jumpTo(stop);
    else jump(zone.id);
  };
  function unavailable(person) {
    const missing = Boolean(target && !person);
    if (go.disabled !== missing) way.disabled = go.disabled = missing;
    if (missing) {
      roomActions(null);
      setText($(".feature"), "");
      setText($(".notes"), "No longer listed · Choose another destination");
    }
    return missing;
  }
  function showDestination(people, points) {
    const person = people.get(target),
      point = points.get(target),
      here = hereAt(frame.player);
    marketActions();
    if (unavailable(person)) {
      setText($(".distance"), "");
      return;
    }
    zone = point ? hereAt(point) : (zone ?? here);
    setText($(".here"), `You · ${here.tag ? "Market" : here.name}`);
    setText($("h3"), person?.name ?? zone.name);

    setText($(".notes"), person ? `${point ? zone.name : "Off map"} · ${person.state}` : zone.hint);
    setText($(".distance"), person ? distance(frame.player, point) : placeDistance(frame.player, zone, here));
    actions(person, point);
  }
  function marketActions() {
    const active = !target && zone?.tag;
    $(".notes").hidden = Boolean(active);
    $(".stops").hidden = !active;

    if (active) for (const { node, p } of stops) node.setAttribute("aria-pressed", String(zone === p));
  }
  function actions(person, point) {
    $("h3").title = person ? person.name : "";
    const selected = target ? null : zone;
    roomActions(selected);
    $(".ferry-key").setAttribute("aria-pressed", String(selected === ferry));
    $(".water-key").setAttribute("aria-pressed", String(selected?.id === "library"));
    setText($(".feature"), person ? "" : zone.tag ? zone.hint : features[zone.id]);

    way.hidden = Boolean(person && !point);
    setText(way, person ? "Follow on foot" : "Set waypoint");
    way.title = `Set waypoint · ${$("h3").textContent}`;
    setText(go, person ? "Visit desk ↗" : zone === ferry ? "To landing ↗" : "Go now ↗");
  }
  function update() {
    if (!frame) return;
    const people = getPeople(),
      points = new Map(frame.actors.map((a) => [a.id, a.group.position]));
    setText($(".people-key"), people.size ? "People" : "Places");
    showDestination(people, points);
    map(frame, people, points, zone, target);
    if (last < 0 || performance.now() - last > 450) {
      list(people, points, target, target ? null : zone);
      last = performance.now();
    }
  }
  let tick = -Infinity;
  return (next) => {
    frame = next;
    if (!next) {
      target = zone = null;
      input.value = "";
      last = tick = -Infinity;
      $(".names").scrollTop = 0;
      $(".map-binding").scrollTop = 0;
      return;
    }
    if (tick < 0) {
      if (!$(".print")) $(".chart").prepend(printAtlas());
      zone = hereAt(next.player);
      $(".fold").focus({ preventScroll: true });
    }
    const now = performance.now();
    if (now - tick < 40) return;
    tick = now;
    update();
  };
}
