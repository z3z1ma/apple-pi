import "./motion-catalog.css";
import { asset } from "./motion-assets.js";
import { cast } from "./motion-cast.js";
import { scenes, props } from "./motion-scenery.js";
import { pose } from "./motion-model.js";

function node(tag, cls, text = "") {
  const e = document.createElement(tag);
  e.className = `moc-${cls}`;
  e.textContent = text;
  return e;
}
function button(label, action, cls = "action") {
  const b = node("button", cls, label);
  b.type = "button";
  b.onclick = action;
  return b;
}
function pressed(button, on) {
  button.setAttribute("aria-pressed", String(on));
}

// Only built-in illustrations enter markup. A title always uses a text node.
function stamp({ id, w, h, svg }) {
  const frame = node("span", "stamp");
  if (id === "text") {
    frame.classList.add("moc-monogram");
    frame.setAttribute("aria-hidden", "true");
    return frame;
  }
  const view = w ? `${-w / 2} ${-h / 2} ${w} ${h}` : "0 0 960 540";
  frame.innerHTML = `<svg aria-hidden="true" viewBox="${view}" preserveAspectRatio="xMidYMid ${w ? "meet" : "slice"}">${svg(0)}</svg>`;
  return frame;
}
function gallery(panel, api, focusText) {
  const heading = (text) => panel.append(node("h3", "heading", text));
  function group(items, add, cls) {
    const grid = node("div", cls);
    panel.append(grid);
    return items.map((item) => {
      const card = button("", () => add(item.id), "card");
      card.title = item.label;
      card.setAttribute("aria-label", item.label);
      card.append(stamp(item), node("span", "caption", item.label));
      grid.append(card);
      return card;
    });
  }
  const type = button(
    "Add text",
    () => {
      if (api.add("text")) focusText();
    },
    "type",
  );
  panel.append(type);
  heading("Cast");
  group(cast, api.add, "grid");
  heading("Props");
  group(props, api.add, "grid");
  heading("Backdrops");
  const cards = group(
    scenes,
    (bg) => {
      api.edit({ ...api.movie(), bg });
      api.catalog(false);
    },
    "scenes",
  );
  return () => cards.forEach((card, i) => pressed(card, scenes[i].id === api.movie().bg));
}

// Keep the control under the pointer (and the insertion point inside a title)
// while edits synchronously redraw the rest of the studio.
function field(api, type, label, key, options = {}, unit = 1) {
  const input = node("input", type);
  Object.assign(input, { type, ...options });
  input.setAttribute("aria-label", label);
  let gesture,
    writing = false;
  const numeric = type === "number" || type === "range";
  input.onfocus = () => api.pause();
  input.oninput = () => {
    if (numeric && !Number.isFinite(input.valueAsNumber)) return;
    const value = numeric ? Math.min(options.max, Math.max(options.min, input.valueAsNumber)) / unit : input.value;
    writing = true;
    try {
      api.patch({ [key]: value }, (gesture ??= Symbol()));
    } finally {
      writing = false;
    }
  };
  input.onchange = input.onblur = () => {
    gesture = undefined;
    if (!api.selected()) return;
    sync(numeric ? pose(api.selected(), api.time()) : api.selected());
  };
  input.onkeydown = (e) => {
    if (e.key !== "Enter" || e.isComposing || type === "color") return;
    e.preventDefault();
    input.blur();
    if (type === "text") api.catalog(false);
  };
  function sync(values) {
    const next = numeric ? String(Math.round(values[key] * unit * 10) / 10) : values[key];
    if (!writing && input.value !== next) input.value = next;
  }
  return { input, sync };
}
function lettering(panel, api) {
  const title = field(api, "text", "Title text", "text", { maxLength: 120, placeholder: "Type a title", dir: "auto" });
  const ink = field(api, "color", "Custom ink", "color");
  const palette = node("div", "palette");
  const swatches = new Map();
  for (const [name, color] of Object.entries({
    Cream: "#fff3d6",
    Gold: "#ffcb72",
    Coral: "#ff7860",
    Rose: "#ffb9cf",
    Mint: "#81dbcb",
    Sky: "#95dfff",
  })) {
    const dot = button("", () => api.patch({ color }), "ink");
    dot.style.backgroundColor = color;
    dot.title = name;
    dot.setAttribute("aria-label", name + " ink");
    swatches.set(color, dot);
    palette.append(dot);
  }
  palette.append(ink.input);
  panel.append(title.input, palette);
  return {
    sync(object) {
      title.sync(object);
      ink.sync(object);
      for (const [color, dot] of swatches) pressed(dot, color === object.color.toLowerCase());
    },
    focus() {
      title.input.focus();
      title.input.select();
    },
  };
}

function transforms(panel, api) {
  const fields = [];
  function control(type, label, key, min, max, unit = 1) {
    const f = field(api, type, label, key, { min, max, step: type === "range" ? 1 : "any" }, unit);
    fields.push(f);
    return f.input;
  }
  function percent(key, label, min, max) {
    const row = node("div", "percent", label);
    row.append(control("number", label + " (%)", key, min, max, 100), node("span", "unit", "%"));
    const meter = node("div", "meter");
    meter.append(row, control("range", label, key, min, max, 100));
    panel.append(meter);
  }
  const position = node("div", "position");
  position.append(
    "X",
    control("number", "X position", "x", -1920, 2880),
    "Y",
    control("number", "Y position", "y", -1080, 1620),
    button("Center", () => api.patch({ x: 480, y: 270 })),
  );
  const angle = node("div", "angle", "Angle");
  const turn = (by) => api.patch({ r: pose(api.selected(), Math.round(api.time() * 10) / 10).r + by });
  const minus = button("−360°", () => turn(-360));
  const plus = button("+360°", () => turn(360));
  angle.append(control("number", "Angle (degrees)", "r", -3600, 3600), "°", minus, plus);
  panel.append(position, angle);
  percent("s", "Scale", 5, 800);
  percent("opacity", "Opacity", 0, 100);
  return (values) => {
    for (const f of fields) f.sync(values);
    minus.disabled = values.r < -3240;
    plus.disabled = values.r > 3240;
  };
}
function inspector(panel, api) {
  panel.classList.add("moc-inspector");
  const head = node("div", "subject");
  const copy = node("div", "lettering");
  const type = lettering(copy, api);
  const key = node("div", "key");
  panel.append(head, copy, key);
  const sync = transforms(panel, api);
  const actions = node("div", "actions");
  actions.append(button("Duplicate", api.duplicate), button("Remove", api.remove, "remove"));
  panel.append(actions);
  let last;
  function tick() {
    const object = api.selected();
    if (!object) return;
    const t = Math.round(api.time() * 10) / 10;
    if (t === last) return;
    last = t;
    const existing = object.keys.some((frame) => frame.t === t);
    key.textContent = `${existing ? "◆ Key" : "◇ Edits add a key"} at ${t.toFixed(1)} s`;
    sync(pose(object, t));
  }
  function refresh() {
    const object = api.selected();
    if (!object) return;
    if (head.dataset.asset !== object.asset) {
      const item = asset(object.asset);
      head.dataset.asset = item.id;
      head.replaceChildren(stamp(item), node("h3", "name", item.label));
      copy.hidden = item.id !== "text";
    }
    if (!copy.hidden) type.sync(object);
    last = undefined;
    tick();
  }
  return { refresh, tick, focus: () => type.focus() };
}
function layers(panel, api) {
  panel.classList.add("moc-layers");
  const controls = node("div", "actions");
  const up = button("↑ Raise", () => api.move(1));
  const down = button("↓ Lower", () => api.move(-1));
  controls.append(up, down);
  const list = node("div", "stack");
  panel.append(controls, list);
  function row(object) {
    const item = asset(object.asset);
    const name = object.asset === "text" ? object.text || "Empty title" : item.label;
    const b = button("", () => api.select(object.id), "layer");
    b.append(stamp(item), node("span", "label", name));
    return b;
  }
  let previous, active;
  return () => {
    const objects = api.movie().objects.toReversed();
    const index = objects.indexOf(api.selected());
    up.disabled = index <= 0;
    down.disabled = index < 0 || index === objects.length - 1;

    const order = JSON.stringify(objects.map((o) => [o.id, o.asset, o.text]));
    if (previous !== order) {
      list.replaceChildren(...objects.map(row));
      if (!objects.length) list.append(node("p", "empty", "Add a cut-out or text to start a layer."));
    }
    objects.forEach((_, i) => pressed(list.children[i], i === index));
    if (previous !== order || index !== active) list.children[index]?.scrollIntoView({ block: "nearest" });
    previous = order;
    active = index;
  };
}
export function catalog(root, api) {
  const tray = node("div", "tray");
  const tabs = node("div", "tabs");
  tray.append(tabs);
  root.append(tray);
  const pages = ["Add", "Edit", "Layers"].map((label, index) => {
    const tab = button(label, () => show(index), "tab");
    const panel = node("div", "panel");
    tabs.append(tab);
    tray.append(panel);
    return { tab, panel };
  });
  const edit = inspector(pages[1].panel, api);
  const refreshPage = [gallery(pages[0].panel, api, edit.focus), edit.refresh, layers(pages[2].panel, api)];
  let current = 0,
    selected = api.selected()?.id;
  function show(index) {
    current = index;
    pages.forEach(({ tab, panel }, i) => {
      pressed(tab, i === current);
      panel.hidden = i !== current;
    });
    refreshPage[current]();
  }
  function refresh() {
    const id = api.selected()?.id;
    pages[1].tab.disabled = !id;
    if (id !== selected && current !== 2) {
      pages[1].panel.scrollTop = 0;
      current = id ? 1 : 0;
    }
    selected = id;
    show(current);
  }
  refresh();
  return {
    refresh,
    tick() {
      if (current === 1) edit.tick();
    },
    destroy() {
      tray.remove();
    },
  };
}
