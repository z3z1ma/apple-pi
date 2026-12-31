import "./guide.css";
import { places, place, locate } from "./places.js";

import { illustration, atmosphere } from "./atlas-print.js";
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
    label.title = p.hint;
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
  }
  function captions(player, zone, target) {
    for (const [p, label] of labels) {
      label.setAttribute("aria-pressed", String(p === zone && !target));
      // A courtyard label belongs on open ground; move it to the opposite
      // side of the crossing when the reader passes underneath.
      if (!p.z) position(label, player.x > 11 ? -24 : 24, 0);
      else position(label, p.x, Math.sign(p.z) * (Math.abs(player.z - Math.sign(p.z) * 29) < 5 ? 35 : 29));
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
      const haystack = fold(`${p.name} ${p.hint} ${features[p.id]}`);
      if (!query.split(/\s+/).every((q) => haystack.includes(q))) continue;
      const node = button(container, "person place-result", p.name, () => select(p));
      node.title = p.hint;
      node.dataset.place = p.id;
      const caption = document.createElement("small");
      caption.textContent = p.hint.split(" · ")[0];
      node.append(caption);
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
  atelier: "Look for the sawtooth roof. Inside, pull up a chair at a teammate’s desk.",
  ops: "Find the telescope above the dome and the working orrery below.",
  forum: "Meet under the moon window to read and compare papers.",
  cafe: "Step under the striped awnings for a record and a cup of coffee.",
  gallery: "Three gables mark the way to the exhibition and app collection.",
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
export function guide(root, { jump, route, close, visit, getPeople, stroll, study }) {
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
    <div class="ways reading"><button class="stroll" title="From Atelier to the Library reading desk">Walk the water path</button><button class="study">Read now</button></div>
  </section>
  <div class="finder"><input type="search" aria-label="Find a person or place" placeholder="Find a person or place…" autocomplete="off"></div><div class="names"></div></div>`;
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
  $(".study").onclick = () => study();
  input.oninput = () => {
    last = -Infinity;
    update();
  };
  way.onclick = () => route(zone.id, target);
  go.onclick = () => (target ? visit(target) : jump(zone.id));
  function unavailable(person) {
    const missing = Boolean(target && !person);
    if (go.disabled !== missing) way.disabled = go.disabled = missing;
    if (missing) setText($(".notes"), "No longer listed · Choose another destination");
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
    setText($(".notes"), person ? `${point ? zone.name : "Off map"} · ${person.state}` : zone.hint);
    setText($(".distance"), person ? distance(frame.player, point) : placeDistance(frame.player, zone, here));
    actions(person, point);
  }
  function actions(person, point) {
    const reading = zone.id === "library" && !target;
    $(".reading").hidden = !reading;
    $(".water-key").setAttribute("aria-pressed", String(reading));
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
