import "./guide.css";
import { places, locate } from "./places.js";

// Ten drawing units per metre. Keep the roof prints and the moving layer in
// exactly the same projection, including at the edges of the garden.
const ink = "#283f40",
  paper = "#fff6d9",
  vermilion = "#cb4526",
  both = [-1, 1];
function oval(c, color, x, y, w, h = w, a = 0) {
  c.beginPath();
  c.ellipse(x, y, w, h, a, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
}
function rect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function shape(c, color, ...points) {
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}
function stroke(c, color, width) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
function tree(c, r, x, y, s, pink = false) {
  const leaves = pink
    ? ["#844f4c", "#ce7370", "#f5a391", "#ffcbb5", "#ffebcc"]
    : ["#244a44", "#467660", "#7c9e57", "#b1bd5c", "#e0db83"];
  oval(c, "#35493155", x + s * 0.48, y + s * 0.36, s, s * 0.91);
  oval(c, leaves[0], x, y, s * 0.87, s * 0.87);
  for (let i = 0; i < 18; i++) {
    const a = 2.4 * i,
      d = s * (0.69 - i * 0.034),
      px = x + d * Math.cos(a),
      py = y + d * Math.sin(a),
      size = s * (0.25 + r() * 0.23);
    const light = py + px < x + y ? 2 : 1;
    oval(c, leaves[light - 1], px, py, size, size * 0.91);
    oval(c, leaves[light], px - 1, py - 2, size * 0.95, size * 0.8);
    for (let k = 0; k < 7; k++)
      oval(
        c,
        leaves[light + 1 + (k % 2)],
        px - size * (r() - 0.35),
        py - size * r(),
        size * 0.23,
        size * 0.12,
        -0.42 + r(),
      );
  }
}
function pond(c, r, x, y) {
  rect(c, "#4b594d", x - 36, y - 21, 72, 42);
  rect(c, "#459996", x - 34, y - 18, 68, 37);
  for (let i = 0; i < 35; i++) {
    const dx = x + r() * 60 - 30;
    rect(c, i % 2 ? "#ffffff87" : "#235d6a85", dx - 3, y + r() * 32 - 16, r() * 9, 1);
    oval(c, i % 2 ? "#7e963f" : "#a6bb68", dx, y + Math.sign(y) * (16 - r() * 6), 4, 2);
  }
  for (const a of both) {
    oval(c, paper, x + a * 12, y, 6, 2, a * 0.6);
    oval(c, vermilion, x + a * 12 + 2, y + a, 3, 2, a * 0.6);
  }
}
function border(c, r, i, j) {
  pond(c, r, i * 55, j * 44);
  rect(c, ink, i * 19 - 1, j * 46 - 25, 3, 50);
  rect(c, "#425354", i * 120 - 36, j * 170 - 23, 72, 46);
  for (let k = -7; k <= 7; k++) rect(c, "#bd9960", i * 120 + k * 4 - 1, j * 170 - 20, 2, 40);
  for (const x of [180, 300]) {
    rect(c, ink, x * i - 13, 26 * j - 4, 26, 9);
    rect(c, "#cb7945", x * i - 12, 26 * j - 4, 24, 6);
    tree(c, r, x * i, 56 * j, 29, x === 300 && i * j < 0);
  }
  tree(c, r, i * 45, j * 74, 23, true);
  for (const z of [123, 216]) tree(c, r, i * 132, j * z, 19);
}
function paths(c, r) {
  rect(c, "#c1c888", -440, -390, 880, 780);
  for (let i = 0; i < 1200; i++)
    oval(c, i % 2 ? "#ebdf842f" : "#4d96732c", r() * 840 - 420, r() * 740 - 370, 23 * r(), 17 * r());
  rect(c, "#faebc5", -440, -20, 880, 40);
  for (const j of both) {
    rect(c, "#faebc5", -365, j * 280 - 20, 730, 40);
    for (let n = -3; n <= 3; n++) rect(c, "#faebc5", 120 * n - 20, j * 160 - 165, 40, 330);
    for (let n = 2; n < 8; n++) rect(c, n % 2 ? "#b56a40" : "#cf8653", -20, n * 10 * j - 5, 40, 10);
    for (const i of both) {
      border(c, r, i, j);
    }
  }
}
const tiles = {
  library: "#49677a",
  atelier: "#396c6c",
  ops: "#376266",
  cafe: "#8e4430",
  forum: "#a45b3b",
  gallery: "#697688",
};
function gable(c, w, h, tone, hip = 0) {
  rect(c, ink, -w - 2, -h - 2, w * 2 + 4, h * 2 + 5);
  rect(c, tone, -w, -h, 2 * w, 2 * h);
  rect(c, "#ffefc042", -w, -h, w * 2, h);
  rect(c, "#0e132823", -w, 0, w * 2, h);
  for (let x = 4 - w; x < w; x += 6) {
    rect(c, "#15232d55", x, -h, 2, 2 * h);
    rect(c, "#ffffcf35", x + 2, -h, 1, 2 * h);
  }
  for (const i of both) {
    if (hip) shape(c, i > 0 ? "#19353b70" : "#ffd37842", w * i, -h, w * i, h, (w - hip) * i, 0);
    rect(c, "#f4d994", -w, i * h, 2 * w, 1.4);
  }
  rect(c, ink, hip - w, -3, 2 * (w - hip), 7);
  rect(c, "#ffd196", hip - w, -3, 2 * (w - hip), 2);
}
function crown(c, id) {
  if (id === "ops") {
    oval(c, ink, 3, 3, 48);
    oval(c, "#53858b", 0, 0, 44);
    oval(c, "#aed1c4", -7, -7, 34);
    oval(c, paper, -15, -17, 19);
    c.rotate(0.47);
    rect(c, ink, -6, -46, 14, 92);
    rect(c, paper, -6, -46, 3, 90);
  } else if (id === "atelier") {
    rect(c, ink, -64, -36, 128, 76);
    rect(c, "#98ccbe", -60, -32, 120, 64);
    rect(c, "#508c95", -60, 0, 120, 32);
    for (let i = -60; i <= 60; i += 15) rect(c, paper, i, -32, 2, 64);
    rect(c, ink, -63, -2, 126, 4);
  }
}
function print(c, p) {
  const tone = tiles[p.id];
  c.save();
  c.translate(10 * p.x, 10 * p.z);
  rect(c, "#50453145", -81, -58, 194, 154);
  rect(c, ink, -91, -68, 182, 142);
  for (let x = -88; x < 88; x += 11) {
    rect(c, "#ffd28a", x, 55, 9, 16);
    rect(c, "#d48052", x, 55, 9, 8);
  }
  c.translate(0, -13);
  if (p.id === "gallery") {
    c.translate(-64, 0);
    for (let i = 0; i < 3; i++) {
      gable(c, 31, 72, tone);
      c.translate(64, 0);
    }
  } else if (p.id === "library") {
    c.rotate(Math.PI / 2);
    gable(c, 72, 96, tone);
  } else {
    gable(c, 96, 72, tone, p.id === "forum" ? 0 : 54);
    crown(c, p.id);
  }
  c.restore();
}
function illustration(canvas) {
  canvas.width = 1920;
  canvas.height = 1680;
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  c.translate(480, 420);
  let seed = 41;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  rect(c, "#f4e8c3", -480, -420, 960, 840);
  paths(c, r);
  for (const p of places.slice(1)) print(c, p);
  for (const i of both) {
    for (let n = -12; n <= 12; n++) tree(c, r, n * 34 + r() * 14, i * (348 + r() * 21), 23 + r() * 24, n % 7 === 2);
    for (let n = -9; n <= 9; n++) tree(c, r, i * (402 + r() * 13), n * 37 + r() * 8, 24 + r() * 22, n % 6 === 1);
  }
  for (let i = 0; i < 24000; i++)
    rect(c, i % 2 ? "#461a1313" : "#fffce52d", 960 * r() - 480, 840 * r() - 420, 4 * r(), 1.4);
  // Compass rose and scale, kept clear of the building labels.
  oval(c, paper, 411, -345, 40);
  stroke(c, ink, 2);
  c.textAlign = "center";
  c.font = "bold 17px Georgia";
  c.fillStyle = ink;
  c.fillText("N", 411, -362);
  shape(c, vermilion, 411, -359, 400, -332, 411, -336, 422, -332);
  shape(c, ink, 411, -317, 400, -332, 411, -336, 422, -332);
  rect(c, paper, -455, 347, 140, 46);
  rect(c, ink, -435, 374, 100, 4);
  rect(c, "#c89555", -385, 374, 50, 4);
  c.fillStyle = ink;
  c.fillText("10 m", -385, 368);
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
function lights(c) {
  for (const i of both)
    for (const j of both) {
      for (const x of [23, 86, 162, 318]) {
        const light = c.createRadialGradient(i * x, j * 24, 1, i * x, j * 24, 23);
        light.addColorStop(0, paper);
        light.addColorStop(1, "#ffad3700");
        oval(c, light, i * x, j * 24, 23);
      }
    }
}
function weather(c, { night, rain }, time) {
  c.clearRect(-480, -420, 960, 840);
  if (night > 0.01) {
    c.globalAlpha = night;
    rect(c, "#0b224c85", -480, -420, 960, 840);
    for (const p of places.slice(1)) {
      for (let i = -8; i <= 8; i++) rect(c, "#ffda83", p.x * 10 + i * 10 - 4, p.z * 10 + 56, 8, 14);
    }
    lights(c);
    c.globalAlpha = 1;
  }
  // Blossoms drift off the cherry trees onto the crossing.
  for (let n = 0; n < 26; n++) {
    const phase = (time * 0.18 + n * 0.381) % 1;
    const x = (n % 2 ? 45 : -45) + phase * 55 + Math.sin(time * 0.84 + n) * 18;
    const y = (n % 4 < 2 ? -76 : 76) * (1 - phase) + Math.cos(time + n) * 7;
    c.globalAlpha = Math.sin(phase * Math.PI);
    oval(c, n % 2 ? "#fff8ed" : "#ffacac", x, y, 4, 2, n + time);
  }
  c.globalAlpha = 1;
  if (rain > 0.01) {
    c.globalAlpha = rain;
    rect(c, "#33537038", -480, -420, 960, 840);
    c.beginPath();
    for (let k = 0; k < 210; k++) {
      const x = ((k * 313.3 + time * 52) % 980) - 490,
        y = ((k * 177.7 + time * 334) % 864) - 432;
      c.moveTo(x, y);
      c.lineTo(x + 2, y + 14);
    }
    stroke(c, "#fffbe199", 1.4);
    c.globalAlpha = 1;
  }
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
    position(label, p.z ? p.x : -23, p.z ? Math.sign(p.z) * 27.5 : 0);
    labels.set(p, label);
  }
  chart.querySelector(".print").onclick = (e) => {
    const box = chart.getBoundingClientRect();
    select(
      locate({ x: ((e.clientX - box.left) * 96) / box.width - 48, z: ((e.clientY - box.top) * 84) / box.height - 42 }),
    );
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
  return (frame, people, points, zone, target) => {
    const { player } = frame;
    position(me, player.x, player.z);
    me.style.transform = `translate(-50%,-50%) rotate(${-player.yaw}rad)`;
    weather(air, frame, reduce.matches ? 0 : performance.now() / 1000);
    for (const [p, label] of labels) label.setAttribute("aria-pressed", String(p === zone && !target));
    for (const [id, point] of points) if (people.has(id)) mark(id, point, people.get(id), id === target);
    for (const [id, node] of marks)
      if (!points.has(id) || !people.has(id)) {
        node.remove();
        marks.delete(id);
      }
  };
}
function directory(container, input, select) {
  let previousQuery;
  const rows = new Map(),
    empty = document.createElement("small");
  container.append(empty);
  input.onkeydown = (e) => {
    if (e.key === "Enter") container.querySelector("button")?.click();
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
  return (people, points, target) => {
    const query = input.value.trim().toLowerCase();
    if (previousQuery !== query) {
      for (const { node } of rows.values()) node.remove();
      rows.clear();
      container.scrollTop = 0;
      previousQuery = query;
    }
    const shown = new Set();
    for (const [id, person] of people) {
      if (!person.name.toLowerCase().includes(query)) continue;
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
    empty.hidden = shown.size > 0;
    setText(empty, query ? "No matching names" : "No people listed");
  };
}
export function guide(root, { jump, route, close, visit, getPeople }) {
  root.classList.add("field-guide");
  root.innerHTML = `<div class="map-binding"><div class="plate"><div class="chart"><canvas class="print" aria-label="Campus map · North is up"></canvas><canvas class="air" width="1440" height="1260"></canvas><i class="bearing" title="You"></i></div></div>
 <header><h2>Campus guide</h2><button class="fold" aria-label="Close map">×</button></header>
 <section class="destination"><small class="here"></small><h3></h3><div class="notes"></div><div class="ways"><button class="route">Set waypoint</button><button class="jump">Go now ↗</button></div></section>
 <div class="finder"><input type="search" aria-label="Find a person" placeholder="Find a person…" autocomplete="off"></div><div class="names"></div></div>`;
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
    if (unavailable(person)) return;
    zone = point ? locate(point) : (zone ?? here);
    setText($(".here"), `You · ${here.name}`);
    setText($("h3"), person?.name ?? zone.name);
    setText($(".notes"), person ? `${point ? zone.name : "Off map"} · ${person.state}` : zone.hint);
    actions(person, point);
  }
  function actions(person, point) {
    way.hidden = Boolean(person && !point);
    setText(way, person ? "Follow on foot" : "Set waypoint");
    way.title = `Set waypoint · ${person?.name ?? zone.name}`;
    setText(go, person ? "Visit desk ↗" : "Go now ↗");
  }
  function update() {
    if (!frame) return;
    const people = getPeople(),
      points = new Map(frame.actors.map((a) => [a.id, a.group.position]));
    showDestination(people, points);
    map(frame, people, points, zone, target);
    if (last < 0 || performance.now() - last > 450) {
      list(people, points, target);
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
