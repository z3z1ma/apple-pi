import "./guide.css";
import { panorama, uplands, mountainAir } from "./atlas-mountain.js";
import { waterfront, harbour, coastAir } from "./atlas-coast.js";
import {
  coastStops,
  coastAt,
  coastName,
  experiences,
  places,
  place,
  locate,
  mountain,
  mountainAt,
  mountainName,
} from "./places.js";
import { illustration, atmosphere } from "./atlas-print.js";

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
const destinations = [...places, news, glasshouse, ...mountain, ...coastStops];
const [gate, falls, tea, , summit] = mountain;
const [south, nets, press, , , pier, headland] = coastStops;

// A sheet owns a survey, an original print and a set of bookmarks. Its
// coordinate system is shared with the cropped locator in Spotlight.
export const campus = {
  left: -60,
  top: -42,
  width: 132,
  height: 84,
  name: "Campus",
  paint: illustration,
  hit: campusHit,
  start: place("garden"),
};
const heights = { ...uplands, name: "Mountain", paint: panorama, hit: mountainHit, start: falls };
const coast = { ...waterfront, name: "Coast", paint: harbour, hit: coastHit, start: nets };
export function sheetOf(p) {
  if (mountain.includes(p)) return heights;
  return coastStops.includes(p) ? coast : campus;
}
const prints = new Map();
export function printAtlas(sheet, paint = true) {
  if (!prints.has(sheet) && paint) {
    const canvas = document.createElement("canvas");
    canvas.className = "print";
    canvas.setAttribute("aria-label", `${sheet.name} map · North is up`);
    sheet.paint(canvas);
    prints.set(sheet, canvas);
  }
  return prints.get(sheet);
}
const counters = new Map([
  ["gazette", news],
  ["cruise", ferry],
  ["wardrobe", market.find((p) => p.tag === "Tailor")],
  ["herbarium", glasshouse],
  ["tea", tea],
  ["voyage", headland],
  ["bell", headland],
  ["dive", headland],
  ["fishing", pier],
  ["press", press],
  ["telescope", summit],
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
for (const stop of [...market, ...mountain, ...coastStops])
  if (!rooms.has(stop)) rooms.set(stop, ["camera", "darkroom"]);
function stopAt(z) {
  return market.reduce((a, b) => (Math.abs(z - a.z) <= Math.abs(z - b.z) ? a : b));
}
function hereAt(point) {
  const trail = mountainAt(point) ?? coastAt(point);
  if (trail) return trail;
  if (Math.abs(point.x - 55) <= 9 && Math.abs(point.z) <= 15) return glasshouse;
  return point.x <= -44 ? stopAt(point.z) : locate(point);
}
function whereAt(point) {
  return mountainName(point) ?? coastName(point) ?? hereAt(point).name;
}
function caption(p, query = "") {
  if (p.short) {
    const action = rooms.get(p)[0];
    return action !== "camera" && experiences[action].label !== p.name
      ? experiences[action].label
      : p.hint.split(" · ")[0];
  }
  const kinds = rooms.get(p);
  const match = kinds.find((k) => fold(experiences[k].label).includes(query));
  return experiences[match ?? kinds[0]].label;
}
function position(node, x, z, sheet = campus) {
  node.style.left = `${((x - sheet.left) * 100) / sheet.width}%`;
  node.style.top = `${((z - sheet.top) * 100) / sheet.height}%`;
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
function campusHit(x, z) {
  if (Math.abs(x - 55) <= 10 && Math.abs(z) < 16) return glasshouse;
  if (x < -39 && z < 32) return stopAt(z);
  if (Math.abs(x) < 8 && Math.abs(z) > 33) return z < 0 ? gate : south;
  // Include the eaves in the hit area, but not when locating a visitor.
  return places.find((p) => p.z && Math.abs(p.x - x) < 10.25 && Math.abs(p.z - z) < 8.3) ?? place("garden");
}
function mountainHit(x, z) {
  if (z > -31) return place("garden");
  if (Math.abs(x) < 11 && z > -83 && z < -55) return falls;
  return mountainAt({ x, z }) ?? gate;
}
function coastHit(x, z) {
  if (z < 30) return place("garden");
  return (
    coastAt({ x, z }) ??
    coastStops.reduce((a, b) => (Math.hypot(a.x - x, a.z - z) <= Math.hypot(b.x - x, b.z - z) ? a : b))
  );
}
function overlay(chart, select) {
  const air = chart.querySelector(".air").getContext("2d");
  let sheet;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const labels = new Map(),
    marks = new Map(),
    me = chart.querySelector(".bearing");
  const pin = chart.querySelector(".market-pin");
  for (const p of destinations) {
    const label = button(chart, "landmark", p.tag ? "Market" : (p.short ?? p.name), () => select(p));
    label.dataset.place = p.id;
    label.title = p.short ? p.name : caption(p);
    labels.set(p, label);
  }
  function open(next) {
    if (sheet === next) return;
    sheet = next;
    chart.querySelector(".print")?.remove();
    chart.prepend(printAtlas(sheet));
    chart.style.setProperty("--metres", sheet.width);
    const scale = air.canvas.width / (10 * sheet.width);
    air.setTransform(scale, 0, 0, scale, 0, 0);
    air.translate(-sheet.left * 10, -sheet.top * 10);
    for (const [p, label] of labels) {
      label.hidden = sheetOf(p) !== sheet;
      if (p.label) position(label, p.label[0], p.label[1], sheet);
    }
  }
  chart.onclick = (e) => {
    if (e.target !== prints.get(sheet)) return;
    const box = chart.getBoundingClientRect();
    const x = ((e.clientX - box.left) * sheet.width) / box.width + sheet.left,
      z = ((e.clientY - box.top) * sheet.height) / box.height + sheet.top;
    select(sheet.hit(x, z));
  };
  function visitors(people, points, target) {
    for (const [id, point] of points) if (people.has(id)) mark(id, point, people.get(id), id === target);
    for (const [id, node] of marks)
      if (!points.has(id) || !people.has(id)) {
        node.remove();
        marks.delete(id);
      }
  }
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
    node.hidden = sheetOf(hereAt(point)) !== sheet;
    if (node.hidden) return;
    position(node, point.x, point.z, sheet);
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
    chart.classList.toggle("compass-left", sheet === campus && player.x > 27 && player.z < -23);
    chart.classList.toggle("scale-right", sheet === coast || (player.x < -27 && player.z > 23));
    pin.hidden = Boolean(target || !zone?.tag);
    if (!pin.hidden) position(pin, zone.x, zone.z);
  }
  function marketDepth({ x, z }) {
    if (x >= -42 || Math.abs(z) >= 16) return 0;
    return z < 0 ? 17 : -17;
  }
  function campusLabel(p, label, player) {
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
  function captions(player, zone, target) {
    orient(player, zone, target);
    for (const [p, label] of labels) {
      if (label.hidden) continue;
      label.setAttribute("aria-pressed", String(p.id === zone?.id && !target));
      if (p.label) continue;
      campusLabel(p, label, player);
    }
  }
  return (frame, people, points, zone, target) => {
    const { player } = frame;
    open(sheetOf(zone));
    me.hidden = sheet !== sheetOf(hereAt(player));
    if (!me.hidden) position(me, player.x, player.z, sheet);
    me.style.transform = `translate(-50%,-50%) rotate(${-player.yaw}rad)`;
    const selected = target ? null : zone;
    if (sheet === heights) mountainAir(air, frame, reduce.matches, selected);
    else if (sheet === coast) coastAir(air, frame, reduce.matches, selected);
    else atmosphere(air, frame, reduce.matches, zone?.id === "library" && !target, zone === ferry && !target);
    captions(me.hidden ? place("garden") : player, zone, target);
    visitors(people, points, target);
  };
}
function matches(p, query) {
  const terms = p.tag ? `West market ${p.tag} ${p === news ? "newspaper gazette" : ""}` : features[p.id];
  const area = p.short ? `${sheetOf(p).name} ${p.short} ${mountain.includes(p) ? "trail" : "harbour"}` : "";
  const actions = (rooms.get(p) ?? []).filter((k) => roomPoint(k) === p);
  const haystack = fold(
    `${p.name} ${area} ${p.hint} ${actions.map((k) => `${k} ${experiences[k].label}`).join(" ")} ${terms}`,
  );
  return query.split(/\s+/).every((q) => haystack.includes(q));
}
// A place named in the prose is not the destination. In particular,
// “telescope” should land on the summit, not at the fork pointing to it.
function relevance(p, query) {
  if (fold(p.name) === query || fold(p.short ?? "") === query) return 4;
  if (fold(p.name).startsWith(query)) return 3;
  if (rooms.get(p).some((k) => roomPoint(k) === p && fold(experiences[k].label).includes(query))) return 2;
  return Number(fold(p.name).includes(query) || fold(p.hint).includes(query));
}
function directory(container, input, select) {
  let previousQuery, placesOnly, sheet;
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
    const options = query
      ? [...places, ...market, glasshouse, ...mountain, ...coastStops]
      : destinations.filter((p) => sheetOf(p) === sheet);
    if (query) options.sort((a, b) => relevance(b, query) - relevance(a, query));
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
    const local = !query && noPeople && sheetOf(zone);
    if (previousQuery !== query || placesOnly !== noPeople || sheet !== local) {
      sheet = local;
      placesOnly = noPeople;
      for (const { node } of rows.values()) node.remove();
      rows.clear();
      results(query);
      container.scrollTop = 0;
      previousQuery = query;
    }
    const active = zone?.[query ? "name" : "id"];
    for (const node of container.querySelectorAll(".place-result"))
      node.setAttribute("aria-pressed", String(node.dataset.place === active));
  }
  return (people, points, target, zone) => {
    const query = fold(input.value.trim());
    refreshPlaces(query, people.size === 0, zone);
    const shown = new Set();
    for (const [id, person] of people) {
      if (!fold(person.name).includes(query)) continue;
      const { node, name, location } = rows.get(id) ?? row(id);
      const point = points.get(id);
      const where = point ? whereAt(point) : "Off map";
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
const fold = (text) =>
  text
    .normalize("NFD")
    .replace(/[\p{M}’']/gu, "")
    .toLowerCase();
export const features = {
  south: "Follow the flagstones south from the Forum. Look for the fish windsocks above the market.",
  nets: "Slip between the market stalls towards the sea. Turn west at the waterfront for the print shop.",
  saltworks: "Look for two red flywheels under the blue sign. Set type, proof a poster and print it to Photos.",
  boardwalk:
    "Walk the length of the harbour on timber boards, from the lighthouse in the west to the pine on the point.",
  beacon: "Follow the stone breakwater to the striped tower. Ring the brass bell beside the door.",
  pier: "Cast from the wooden pier east of the market. Check your catchbook for species and bottles.",
  point:
    "Take the boardwalk east to the compass mosaic. Take the wheel to sail the archipelago. Play bells on Bellflower Cay or dive at Sea Glass Atoll.",

  gate: "Follow the flagstones north to the waterfall. The trail splits at the pool.",
  falls: "Face the falls. Turn left for tea or right for the long climb to the telescope.",
  teahouse: "Take the west fork at the falls. Through the indigo curtains, look for the steaming kettle on the right.",
  summit: "Climb the switchbacks east of the falls. Turn south from the brass telescope for a view all the way home.",
  ridge: "Cross above the waterfall from the teahouse to the summit. Follow the ropes up to the cedar deck.",
  glasshouse: "Trace an idea from seed to bloom under the wisteria beside the lily pool.",
  library: "Follow the water path to the research table, or bind a book of your own.",
  garden: "Cross the cedar bridge or ring the chimes between the halls.",
  atelier: "Open a computer and press F2 for Spaces, F3 for Mission Control or F4 to switch apps.",
  ops: "Check on a team at Dispatch, trace handoffs at the Switchboard or replay the workspace timeline.",
  forum: "Trace a decision or gather a group’s correspondence at the Roundtable.",
  cafe: "Drop the needle on a record at Koharu, under the striped awnings.",
  gallery: "Animate a short film, compare images at the Lightbox or present a talk at the projector.",
};
export function approachOf(point, kind) {
  const stop = fixtures.get(kind) ?? point;
  if (places.includes(stop)) return null;
  const { x, z, name, yaw, pitch } = stop;
  return { x, z, name, yaw, pitch };
}
function placeDistance(player, zone, here) {
  if (zone === here && zone.id !== "garden" && !zone.tag && !zone.short) return "Here";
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
    const node = button(container, "enter-room", kind === "cruise" ? "Board canal ferry" : room.label, () =>
      explore(kind),
    );
    const key = document.createElement("kbd");
    key.textContent = room.key.toUpperCase();
    node.title = `${room.label} · ${key.textContent}`;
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
  <header><h2>Atlas</h2><div class="sheets" role="group" aria-label="Atlas sheets"><button class="campus-key">Campus</button><button class="mountain-key" title="Explore the north trails, waterfall, teahouse and summit">Mountain</button><button class="coast-key" title="Explore the south harbour, fishing pier and print shop">Coast</button></div><button class="fold" aria-label="Close map">×</button></header>
  <div class="plate">
    <div class="chart">
      <canvas class="air" width="1980" height="1260" aria-hidden="true"></canvas>
      <i class="market-pin" hidden></i><i class="bearing" title="You"></i><b class="north">N</b><span class="scale">10 m</span>
    </div>
    <div class="key"><button class="here"></button><button class="people-key">People</button><button class="ferry-key" title="Preview the Seto River Line at West Market">Canal ferry ↗</button><button class="water-key" title="Preview the walk from Atelier to Library">Water path ↗</button><button class="tea-key" hidden>Mistfall Tea ↗</button><button class="summit-key" hidden>Telescope ↗</button><button class="press-key" hidden>Letterpress ↗</button><button class="pier-key" hidden>Fishing Pier ↗</button></div>
  </div>
  <section class="destination">
    <div class="headings"><h3 aria-live="polite"></h3><small class="distance" title="Straight-line distance and compass bearing"></small></div>
    <div class="notes"></div><div class="stops" role="group" aria-label="West Market" hidden></div><p class="feature"></p>
    <div class="ways"><button class="route">Set waypoint</button><button class="jump">Go now ↗</button></div>
    <div class="ways experiences"><button class="stroll" title="From Atelier to the Library research table" aria-label="Walk the water path">Walk path</button></div>

  </section>
  <div class="finder"><input type="search" aria-label="Find people, places or rooms" placeholder="Person, place or trail…" autocomplete="off"></div><div class="names"></div></div>`;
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
  const pages = [
    {
      sheet: campus,
      links: [
        ["ferry", ferry],
        ["water", place("library")],
      ],
    },
    {
      sheet: heights,
      links: [
        ["tea", tea],
        ["summit", summit],
      ],
    },
    {
      sheet: coast,
      links: [
        ["press", press],
        ["pier", pier],
      ],
    },
  ];
  for (const page of pages) {
    const { sheet, links } = page;
    page.tab = $(`.${sheet.name.toLowerCase()}-key`);
    page.tab.onclick = () => {
      const here = hereAt(frame.player);
      select(page.bookmark ?? (sheetOf(here) === sheet ? here : sheet.start));
    };
    page.buttons = links.map(([key, stop]) => {
      const node = $(`.${key}-key`);
      node.onclick = () => select(stop);
      return { node, stop };
    });
  }
  $(".fold").onclick = close;
  $(".here").onclick = () => select(hereAt(frame.player));
  $(".people-key").onclick = () => {
    input.focus();
    input.select();
  };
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
  function sheetKeys(here) {
    for (const page of pages) {
      const active = sheetOf(zone) === page.sheet;
      if (active && !target) page.bookmark = zone;
      page.tab.setAttribute("aria-pressed", String(active));
      for (const { node, stop } of page.buttons) {
        node.hidden = !active;
        node.setAttribute("aria-pressed", String(!target && zone === stop));
      }
    }
    const local = here.tag ? "Market" : (here.short ?? here.name);
    setText($(".here"), `You · ${local}`);
    $(".here").title = `Return to your position · ${whereAt(frame.player)}`;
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
    sheetKeys(here);
    setText($("h3"), person?.name ?? zone.name);

    setText($(".notes"), person ? `${point ? whereAt(point) : "Off map"} · ${person.state}` : zone.hint);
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
      for (const page of pages) page.bookmark = null;
      zone = hereAt(next.player);
      $(".fold").focus({ preventScroll: true });
    }
    const now = performance.now();
    if (now - tick < 40) return;
    tick = now;
    update();
  };
}
