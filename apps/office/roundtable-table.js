import "./roundtable-table.css";
import { btn, el } from "./roundtable-ui.js";
import { miniature } from "./directory-art.js";
import { weave } from "./forum-art.js";

// Fill opposing pairs so even the smallest correspondence spans the table.
const places = [
  [-0.21, -0.3],
  [0.21, 0.3],
  [0.21, -0.3],
  [-0.21, 0.3],
  [-0.37, 0],
  [0.37, 0],
];

function pigment(c, x, y, u, v, ...colors) {
  const g = c.createLinearGradient(x, y, u, v);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}
function oval(c, x, y, w, h, color, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
}
function stroke(c, d, color, t = 1) {
  c.strokeStyle = color;
  c.lineWidth = t;
  c.stroke(new Path2D(d));
}
function paint(c, d, color) {
  c.fillStyle = color;
  c.fill(new Path2D(d));
}
function at(c, x, y, angle, scale, draw) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(scale, scale);
  draw(c);
  c.restore();
}
function rug(c, w, h, random) {
  c.save();
  c.scale(w / 1024, h / 512);
  weave(c, random);
  c.restore();
  c.fillStyle = pigment(c, -w / 2, -h / 2, w / 2, h / 2, "#2b10195c", "#efbd721c", "#26161872");
  c.fillRect(0, 0, w, h);
}
function shadow(c, x, y, u, v) {
  c.save();
  c.translate(x, y);
  c.scale(u, v);
  const shade = c.createRadialGradient(0, 0, 0.63, 0, 0, 1);
  shade.addColorStop(0, "#170f1bcc");
  shade.addColorStop(0.75, "#170f1b50");
  shade.addColorStop(1, "#170f1b00");
  oval(c, 0, 0, 1, 1, shade);
  c.restore();
}
function walnut(c, u, v, random) {
  oval(c, 0, 0, u, v, pigment(c, -u, -v * 0.4, u, v * 0.7, "#783b29", "#d5904d", "#9d5031", "#c07b43", "#79382e"));
  c.save();
  c.clip();
  c.rotate(-0.12);
  for (let i = 0; i < 900; i++) {
    const x = (random() * 2 - 1) * u,
      y = (random() * 2.4 - 1.2) * v;
    c.fillStyle = i % 2 ? "#ffecaf24" : "#3c17182e";
    c.fillRect(x, y, (random() - 0.5) * u * 0.85, random() * 1.3);
  }
  c.restore();
}
function desk(c, w, h, random) {
  const x = w * 0.414,
    y = h * 0.35,
    d = Math.min(x, y) * 0.078;
  const foil = pigment(c, -x, -y, x, y, "#a2662a", "#ffe99f", "#af6a2e", "#ffd786", "#ae6928");
  shadow(c, d, d * 2, x * 1.21, y * 1.25);
  oval(c, 0, d, x, y, "#381f22");
  oval(c, 0, d * 0.77, x, y, "#73402c");
  oval(c, 0, d * 0.56, x, y, foil);
  oval(c, 0, d * 0.4, x, y, "#542729");
  walnut(c, x, y, random);
  for (const delta of [2, d * 1.8, d * 2.07]) {
    c.beginPath();
    c.ellipse(0, 0, x - delta, y - delta, 0, 0, Math.PI * 2);
    c.strokeStyle = foil;
    c.lineWidth = delta === 2 ? 1.2 : 1;
    c.stroke();
  }
  // Gilt inlay; the compass rose remains when no message is selected.
  oval(c, 0, 0, x - d * 2.5, y - d * 2.5, "#522125");
  oval(
    c,
    0,
    d * 0.13,
    x - d * 2.57,
    y - d * 2.57,
    pigment(c, -x * 0.5, -y, x * 0.55, y, "#502724", "#80392a", "#60242a", "#491f24"),
  );
  c.save();
  c.clip();
  for (let i = 0; i < 3600; i++) {
    c.fillStyle = i % 2 ? "#32172328" : "#ffde8f0e";
    c.fillRect((random() * 2 - 1) * x, (random() * 2 - 1) * y, random() * 6, 1);
  }
  c.restore();
  c.setLineDash([2.5, 3]);
  c.lineWidth = 0.9;
  c.strokeStyle = "#ffc97788";
  c.beginPath();
  c.ellipse(0, 0, x - d * 2.9, y - d * 2.9, 0, 0, Math.PI * 2);
  c.stroke();
  c.setLineDash([]);
  at(c, 0, 0, 0, d * 0.103, compass);
}
function compass(c) {
  for (let i = 0; i < 16; i++)
    at(c, 0, 0, (i * Math.PI) / 8, i % 2 ? 0.61 : 1, () => {
      paint(c, "M-9 -25L0 -91V-48Z", "#f2ba684f");
      paint(c, "M9 -25L0 -91V-48Z", "#e59b4330");
      oval(c, 0, -98, 1.55, 1.55, "#ffc77470");
    });
  for (const r of [34, 39, 56, 59]) {
    c.beginPath();
    c.arc(0, 0, r, 0, 2 * Math.PI);
    c.lineWidth = 1;
    c.strokeStyle = "#ffd37f87";
    c.stroke();
  }
}
function chair(c) {
  shadow(c, 4, 15, 83, 81);
  oval(c, 0, 6, 66, 63, "#3e2426");
  oval(c, 0, 1, 66, 63, pigment(c, -66, -55, 66, 55, "#623129", "#ffcc75", "#a85634", "#763826"));
  oval(c, 0, 1, 62, 59, "#321f20");
  oval(c, 0, 1, 60, 57, pigment(c, -44, -54, 42, 48, "#7ca595", "#346761", "#1e383d"));
  c.beginPath();
  c.ellipse(0, 1, 55, 52, 0, 0, Math.PI * 2);
  c.setLineDash([2, 3]);
  c.strokeStyle = "#efce8baa";
  c.lineWidth = 1.2;
  c.stroke();
  c.setLineDash([]);
  const arc = "M-65 10C-78 -88 78 -88 65 10";
  stroke(c, arc, "#412328", 14);
  stroke(c, arc, pigment(c, -72, -8, 72, -8, "#ac5830", "#f4bb69", "#ce7f4a", "#9d4b2d"), 11);
  stroke(c, arc, "#ffd779cf", 1.6);
  for (const s of [-1, 1]) {
    oval(c, 65 * s, 10, 6.3, 6.3, "#693a29");
    oval(c, 65 * s, 9, 4, 4, "#ffdd8a");
  }
}
function cup(c) {
  shadow(c, 8, 15, 61, 60);
  oval(c, 0, 0, 48, 48, pigment(c, -30, -40, 31, 40, "#fffdeb", "#efd6a9", "#b88969"));
  oval(c, 0, 0, 43, 43, "#be8444");
  oval(c, 0, 0, 42, 42, "#ffebc4");
  shadow(c, 5, 6, 40, 40);
  stroke(c, "M26 -7C57 -13 57 13 26 7", "#97664f", 8);
  stroke(c, "M26 -9C57 -15 57 11 26 5", "#ffedc5", 6);
  oval(c, 0, -4, 31, 31, "#fffdf0");
  oval(c, 0, -4, 28, 28, "#b57441");
  oval(c, 0, -4, 25, 25, pigment(c, -17, -23, 14, 16, "#2b1519", "#6c2d1c", "#a95527"));
  stroke(c, "M-18 -10Q-14 -24 0 -24M5 -23L8 -22", "#fff5d6b3", 2.5);
}
function pad(c) {
  c.fillStyle = "#170f1b77";
  c.fillRect(-40, -49, 88, 117);
  c.fillStyle = "#122c32";
  c.fillRect(-43, -58, 86, 116);
  c.fillStyle = "#ead099";
  c.fillRect(-41, -54, 84, 110);
  c.fillStyle = pigment(c, -42, -55, 43, 53, "#599680", "#205a53", "#153b41");
  c.fillRect(-43, -60, 86, 112);
  c.strokeStyle = "#d4ad67";
  c.lineWidth = 1.2;
  c.strokeRect(-38, -55, 76, 102);
  c.fillStyle = "#ffebbf";
  c.fillRect(-29, -29, 42, 14);
  c.fillStyle = "#e9ae59";
  c.fillRect(24, -60, 4, 115);
  stroke(c, "M53 -47V33", "#24181d80", 10);
  stroke(c, "M51 -48V32", "#27203a", 8);
  stroke(c, "M50 -47V-19M51 30V37", "#e3ac54", 3);
}
function scenery(canvas, w, h, layout) {
  const ratio = Math.min(2, Math.max(1.5, devicePixelRatio), 1800 / Math.max(w, h));
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const c = canvas.getContext("2d");
  c.scale(canvas.width / w, canvas.height / h);
  c.lineCap = c.lineJoin = "round";
  let seed = 1851;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  rug(c, w, h, random);
  c.translate(w / 2, h / 2);
  const { width, height, size, points } = layout;
  desk(c, width, height, random);
  for (const [x, y] of points) at(c, x, y, Math.atan2(x / width, -y / height), size / 100, chair);
  at(c, -width * 0.39, -height * 0.32, -0.56, size * 0.008, cup);
  at(c, width * 0.385, height * 0.313, 0.29, size * 0.0075, pad);
}

// Keep the stamp, portraits and threads on one coordinate system even in
// the short landscape view. The room can extend beyond the furniture.
function arrange(w, h) {
  const width = Math.min(w, h * 2),
    height = Math.min(h, w * 1.35);
  const size = Math.min(136, width * 0.155, height * 0.21);
  const points = places.map(([x, y]) => [width * x, height * y]);
  return { width, height, size, points };
}
function place(view, [x, y]) {
  view.button.style.left = `calc(50% + ${x}px)`;
  view.button.style.top = `calc(50% + ${y}px)`;
  view.thread.style.width = `${Math.hypot(x, y)}px`;
  view.thread.style.transform = `rotate(${Math.atan2(y, x)}rad)`;
}
function seat(stage, api) {
  const button = btn("", null, "rt-place");
  const thread = el("div", "rt-thread"),
    tip = el("i"),
    pulse = el("i");
  thread.append(tip, pulse);
  thread.setAttribute("aria-hidden", "true");
  const badge = el("span", "rt-place-role"),
    name = el("span", "rt-place-name");
  name.dir = "auto";
  const portrait = el("span", "rt-place-art");
  button.append(portrait, badge, name);
  stage.append(thread, button);
  let sitter;
  function sit(agent) {
    if (agent?.id !== sitter?.id || agent?.style !== sitter?.style) {
      portrait.replaceChildren(...(agent ? [miniature(agent, 140)] : []));
      sitter = agent;
    }
    name.hidden = !agent;
    name.textContent = agent?.name ?? "";
  }
  function update(agent, { editing, speaker }, role) {
    sit(agent);
    const pressed = !!agent && !editing && speaker?.id === agent.id;
    badge.hidden = !role;
    badge.textContent = role;
    thread.hidden = !role;
    button.dataset.route = thread.dataset.route = role;
    button.disabled = editing;
    if (agent && !editing) button.setAttribute("aria-pressed", String(pressed));
    else button.removeAttribute("aria-pressed");
    button.onclick = () => (agent ? api.speaker(pressed ? null : agent) : api.open("crew"));
    const title = seatTitle(agent, pressed, editing);
    button.title = title;
    button.setAttribute("aria-label", role ? `${role} ${agent.name} · ${title}` : title);
  }
  let motion;
  function trace(animate) {
    motion?.cancel();
    if (thread.hidden || !animate) return;
    const from = thread.dataset.route === "From";
    motion = pulse.animate([{ left: "0%" }, { left: "100%" }], {
      duration: 490,
      delay: from ? 0 : 380,
      direction: from ? "reverse" : "normal",
      easing: "ease-in-out",
    });
  }
  return { button, thread, update, trace };
}
function seatTitle(agent, pressed, editing) {
  if (editing) return agent?.name ?? "Empty seat";
  if (!agent) return "Choose agents for this table";
  return pressed ? `Clear filter for ${agent.name}` : `Filter exchanges involving ${agent.name}`;
}
function route(agent, message) {
  if (!agent || !message) return "";
  if (message.from.type === "agent" && agent.id === message.from.id) return "From";
  return message.to.some((t) => t.id === agent.id) ? "To" : "";
}
function letter(stage, api) {
  const button = btn("", null, "rt-letter"),
    envelope = el("span", "rt-envelope");
  const tag = el("span", "rt-letter-tag");
  button.append(envelope, tag);
  stage.append(button);
  return function show(message) {
    button.hidden = !message;
    if (!message) return;
    const human = message.from.type === "human";
    tag.hidden = !human;
    tag.textContent = human ? `From ${message.from.name}` : "";
    button.title = `${message.ref} · ${new Date(message.at).toLocaleString()} · Reveal in Exchanges and clear filters`;
    button.setAttribute("aria-label", `${tag.textContent} ${button.title}`);
    button.onclick = () => api.reveal(message);
  };
}
function caption(foot) {
  const summary = el("div", "rt-route"),
    who = el("bdi"),
    to = el("bdi"),
    time = el("time"),
    more = el("span");
  const arrow = el("span", "", "→"),
    hint = el("div", "rt-table-hint");
  summary.append(time, who, arrow, to, more);
  foot.append(summary, hint);
  const stamp = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return function update(model) {
    const m = model.selected;
    hint.textContent = hint.title = instruction(model);
    if (!m) {
      summary.hidden = !model.editing;
      summary.title = "";
      time.textContent = "";
      who.textContent = "";
      to.textContent = "";
      more.textContent = `Seating preview · ${model.crew.length} of 6`;
      arrow.hidden = true;
      return;
    }
    summary.hidden = arrow.hidden = false;
    time.textContent = stamp.format(new Date(m.at));
    time.dateTime = m.at;
    who.textContent = m.from.name;
    const recipients = m.to.map((a) => a.name).join(", ");
    to.textContent = m.to.length > 2 ? `${m.to.length} seats` : recipients;
    more.textContent = m.others ? `+${m.others} other route${m.others === 1 ? "" : "s"}` : "";
    summary.title = `${new Date(m.at).toLocaleString()} · ${who.textContent} → ${recipients} ${more.textContent}`;
  };
}
function instruction({ speaker, editing, crew, selected }) {
  if (editing)
    return crew.length ? "Choose Done to read their exchanges." : "Choose agents to explore their correspondence.";
  if (speaker) return `Filtering by ${speaker.name} · Select their portrait to clear.`;
  if (!crew.length) return "Choose a seat to start.";
  return selected ? "Portraits filter · Letter jumps to the message." : "Select a portrait to filter exchanges.";
}
export function createTable(root, api) {
  const room = el("div", "rt-diorama"),
    stage = el("div", "rt-tableau"),
    canvas = el("canvas"),
    foot = el("div", "rt-table-foot");
  canvas.setAttribute("aria-hidden", "true");
  stage.append(canvas);
  room.append(stage, foot);
  root.replaceChildren(room);
  const seats = places.map(() => seat(stage, api));
  const showLetter = letter(stage, api),
    describe = caption(foot);
  const observer = new ResizeObserver(
    ([
      {
        contentRect: { width: w, height: h },
      },
    ]) => {
      if (!w || !h) return;
      const layout = arrange(w, h);
      stage.style.setProperty("--rt-face", `${layout.size}px`);
      stage.style.setProperty("--rt-span", `${layout.width}px`);
      seats.forEach((view, i) => place(view, layout.points[i]));
      scenery(canvas, w, h, layout);
    },
  );
  observer.observe(stage);
  let previous;
  function show(model) {
    if (!model.visible || !model.active) return;
    const m = model.selected;
    seats.forEach((s, i) => s.update(model.crew[i], model, route(model.crew[i], m)));
    showLetter(m);
    describe(model);
    if (previous !== m?.id || model.reduced) seats.forEach((s) => s.trace(!model.reduced));
    previous = m?.id;
  }
  function destroy() {
    observer.disconnect();
    room.remove();
  }
  return { show, destroy };
}
