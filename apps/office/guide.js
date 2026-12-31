import "./guide.css";
import { experiences, places, place, locate } from "./places.js";
import { illustration, atmosphere } from "./atlas-print.js";
const rooms = new Map(Object.entries(experiences).map(([kind, room]) => [room.place, { ...room, kind }]));
function caption(p) {
  return rooms.get(p.id)?.label ?? p.hint.split(" · ")[0];
}
function position(node, x, z) {
  node.style.left = `${50 + (x * 100) / 96}%`;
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
  air.translate(480, 420);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const labels = new Map(),
    marks = new Map(),
    me = chart.querySelector(".bearing");
  for (const p of places) {
    const label = button(chart, "landmark", p.name, () => select(p));
    label.title = caption(p);
    labels.set(p, label);
  }
  chart.querySelector(".print").onclick = (e) => {
    const box = chart.getBoundingClientRect();
    const x = ((e.clientX - box.left) * 96) / box.width - 48,
      z = ((e.clientY - box.top) * 84) / box.height - 42;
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
    if (z < 20.5 || z > 37.5) return 29;
    return z < 28 ? 36.5 : z - 8.5;
  }
  function captions(player, zone, target) {
    chart.classList.toggle("compass-left", player.x > 27 && player.z < -23);
    chart.classList.toggle("scale-right", player.x < -27 && player.z > 23);
    for (const [p, label] of labels) {
      label.setAttribute("aria-pressed", String(p === zone && !target));
      // A courtyard label belongs on open ground; move it to the opposite
      // side of the crossing when the reader passes underneath.
      if (!p.z) position(label, player.x > 0 ? -24 : 24, 0);
      else {
        const side = Math.sign(p.z);
        position(label, p.x, side * captionDepth(side * player.z));
      }
    }
  }
  return (frame, people, points, zone, target) => {
    const { player } = frame;
    position(me, player.x, player.z);
    me.style.transform = `translate(-50%,-50%) rotate(${-player.yaw}rad)`;
    atmosphere(air, frame, reduce.matches, zone?.id === "library" && !target);
    captions(player, zone, target);
    for (const [id, point] of points) if (people.has(id)) mark(id, point, people.get(id), id === target);
    for (const [id, node] of marks)
      if (!points.has(id) || !people.has(id)) {
        node.remove();
        marks.delete(id);
      }
  };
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
    for (const p of places) {
      const haystack = fold(`${p.name} ${p.hint} ${caption(p)} ${rooms.get(p.id)?.kind ?? ""} ${features[p.id]}`);
      if (!query.split(/\s+/).every((q) => haystack.includes(q))) continue;
      const node = button(container, "person place-result", p.name, () => select(p));
      node.title = p.hint;
      node.dataset.place = p.id;
      const detail = document.createElement("small");
      detail.textContent = caption(p);
      node.append(detail);
    }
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
      node.setAttribute("aria-pressed", String(node.dataset.place === zone));
  }
  return (people, points, target, zone) => {
    const query = fold(input.value.trim());
    refreshPlaces(query, people.size === 0, zone);
    const shown = new Set();
    for (const [id, person] of people) {
      if (!fold(person.name).includes(query)) continue;
      const { node, name, location } = rows.get(id) ?? row(id);
      const where = points.has(id) ? locate(points.get(id)).name : "Off map";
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
const features = {
  library: "Follow the water path to a reading desk beneath the copper vaults.",
  garden: "Cross the cedar bridge or ring the chimes between the halls.",
  atelier: "Sketch ideas beside the team desks under the sawtooth roof.",
  ops: "Replay the history of the workspace beneath the telescope.",
  forum: "Trace the debate behind a decision under the lantern roof.",
  cafe: "Drop the needle on a record at Koharu, under the striped awnings.",
  gallery: "Look for the winged roof. Compare two images under the skylight.",
};
function placeDistance(player, zone, here) {
  if (zone === here && zone.id !== "garden") return "Here";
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
export function guide(root, { jump, route, close, visit, getPeople, stroll, explore }) {
  root.classList.add("field-guide");
  root.innerHTML = `<div class="map-binding">
  <header><h2>Campus atlas</h2><button class="fold" aria-label="Close map">×</button></header>
  <div class="plate">
    <div class="chart">
      <canvas class="print" aria-label="Campus map · North is up"></canvas>
      <canvas class="air" width="1440" height="1260" aria-hidden="true"></canvas>
      <i class="bearing" title="You"></i><b class="north">N</b><span class="scale">10 m</span>
    </div>
    <div class="key"><button class="here"></button><button class="people-key">People</button><button class="water-key" title="Preview the walk from Atelier to Library">Water path ↗</button></div>
  </div>
  <section class="destination">
    <div class="headings"><h3 aria-live="polite"></h3><small class="distance" title="Straight-line distance and compass bearing"></small></div>
    <div class="notes"></div><p class="feature"></p>
    <div class="ways"><button class="route">Set waypoint</button><button class="jump">Go now ↗</button></div>
    <div class="ways experiences"><button class="stroll" title="From Atelier to the Library reading desk">Walk the water path</button><button class="enter-room"></button></div>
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
  $(".fold").onclick = close;
  $(".here").onclick = () => select(locate(frame.player));
  $(".people-key").onclick = () => {
    input.focus();
    input.select();
  };
  $(".water-key").onclick = () => select(place("library"));
  $(".stroll").onclick = () => stroll();
  $(".enter-room").onclick = () => explore(rooms.get(zone.id).kind);
  input.oninput = () => {
    last = -Infinity;
    update();
  };
  way.onclick = () => route(zone.id, target);
  go.onclick = () => (target ? visit(target) : jump(zone.id));
  function unavailable(person) {
    const missing = Boolean(target && !person);
    if (go.disabled !== missing) way.disabled = go.disabled = missing;
    if (missing) {
      $(".experiences").hidden = true;
      setText($(".feature"), "");
      setText($(".notes"), "No longer listed · Choose another destination");
    }
    return missing;
  }
  function showDestination(people, points) {
    const person = people.get(target),
      point = points.get(target),
      here = locate(frame.player);
    if (unavailable(person)) {
      setText($(".distance"), "");
      return;
    }
    zone = point ? locate(point) : (zone ?? here);
    setText($(".here"), `You · ${here.name}`);
    setText($("h3"), person?.name ?? zone.name);
    $("h3").title = person ? person.name : "";
    setText($(".notes"), person ? `${point ? zone.name : "Off map"} · ${person.state}` : zone.hint);
    setText($(".distance"), person ? distance(frame.player, point) : placeDistance(frame.player, zone, here));
    actions(person, point);
  }
  function roomActions() {
    const room = target ? null : rooms.get(zone.id);
    const reading = room?.kind === "study";
    $(".experiences").hidden = !room;
    $(".stroll").hidden = !reading;
    if (room) {
      const enter = $(".enter-room");
      setText(enter, reading ? "Read now" : `Open ${room.label} ↗`);
      enter.title = `From campus · ${room.key.toUpperCase()}`;
    }
    $(".water-key").setAttribute("aria-pressed", String(reading));
  }
  function actions(person, point) {
    roomActions();
    setText($(".feature"), person ? "" : features[zone.id]);

    way.hidden = Boolean(person && !point);
    setText(way, person ? "Follow on foot" : "Set waypoint");
    way.title = `Set waypoint · ${person?.name ?? zone.name}`;
    setText(go, person ? "Visit desk ↗" : "Go now ↗");
  }
  function update() {
    if (!frame) return;
    const people = getPeople(),
      points = new Map(frame.actors.map((a) => [a.id, a.group.position]));
    setText($(".people-key"), people.size ? "People" : "Places");
    showDestination(people, points);
    map(frame, people, points, zone, target);
    if (last < 0 || performance.now() - last > 450) {
      list(people, points, target, target ? null : zone?.id);
      last = performance.now();
    }
  }
  let tick = -Infinity,
    drawn = false;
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
      if (!drawn) {
        illustration($(".print"));
        drawn = true;
      }
      zone = locate(next.player);
      $(".fold").focus({ preventScroll: true });
    }
    const now = performance.now();
    if (now - tick < 40) return;
    tick = now;
    update();
  };
}
