import { wallpaper } from "./wallpaper.js";
export const names = {
  chat: "Chat",
  files: "Files",
  sources: "Sources",
  terminal: "Terminal",
  notes: "Notes",
  photos: "Photos",
  settings: "System Preferences",
  trash: "Trash",
};
const sessions = new Map(),
  pictures = new Map();
export const album = [];
const defaults = {
  chat: [0.234, 0.16, 0.564, 0.708],
  terminal: [0.057, 0.072, 0.42, 0.51],
  sources: [0.15, 0.095, 0.63, 0.73],
  files: [0.11, 0.11, 0.55, 0.68],
  notes: [0.49, 0.26, 0.28, 0.47],
  photos: [0.08, 0.066, 0.66, 0.72],
  settings: [0.21, 0.135, 0.48, 0.57],
  trash: [0.13, 0.23, 0.4, 0.48],
};
export function initial(id) {
  const [x, y, w, h] = defaults[id];
  return { x, y, w, h };
}
function style(seed) {
  let n = 0;
  for (const letter of seed) n = (Math.imul(n, 31) + letter.charCodeAt(0)) >>> 0;
  return n % 3;
}
function fresh(id) {
  return {
    id,
    variant: style(id),
    order: ["terminal", "chat"],
    windows: { terminal: initial("terminal"), chat: initial("chat") },
    icons: {},
  };
}
export function session(id) {
  if (!sessions.has(id)) sessions.set(id, fresh(id));
  return sessions.get(id);
}
// Private to this revision and shell session. Keep desk geometry separate
// from the Library bookmark. Neither is part of a shared layout publication.
const layout = ({ id, variant, order, windows, icons, pair }) => ({ id, variant, order, windows, icons, pair });
let saveTimer, bookmark, starting;
const host = window.applePi?.app;
export function resume() {
  return (starting ??= restore());
}
async function restore() {
  try {
    const memory = await host?.resume?.();
    if (memory?.version !== 1) return;
    bookmark ??= memory.reading;
    for (const s of memory.sessions) if (!sessions.has(s.id)) sessions.set(s.id, layout(s));
  } catch {
    /* A desk can be used without a session cache. */
  }
}
export function remember(s) {
  sessions.delete(s.id);
  sessions.set(s.id, s);
  schedule();
}
export async function recallReading() {
  await resume();
  return bookmark;
}
export function rememberReading(value) {
  bookmark = value;
  schedule();
}
function schedule() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await resume();
    void host
      ?.remember?.({ version: 1, reading: bookmark, sessions: [...sessions.values()].slice(-60).map(layout) })
      .catch(() => {});
  }, 180);
}
export function landscape(id, variant, size) {
  const key = `${id}:${variant}:${size}`;
  if (!pictures.has(key)) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = (size * 9) / 16;
    wallpaper(canvas, id, variant);
    pictures.set(key, canvas);
    if (pictures.size > 12) pictures.delete(pictures.keys().next().value);
  }
  return pictures.get(key);
}
export function background(canvas, s) {
  const ctx = canvas.getContext("2d"),
    src = s.photo?.canvas ?? landscape(s.id, s.variant, canvas.width === 1440 ? 1440 : 768);
  const k = Math.max(canvas.width / src.width, canvas.height / src.height),
    w = src.width * k,
    h = src.height * k;
  ctx.drawImage(src, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
}
// Unvisited displays show the occupant, not invented correspondence. Once
// visited they show an actual local snapshot of the windows instead.
export function monitor(texture, agent) {
  const a = agent ?? { name: "Available", id: "studio", state: "Studio" };
  const canvas = texture.image,
    ctx = canvas.getContext("2d");
  background(canvas, session(a.id));
  ctx.save();
  ctx.scale(canvas.width / 1280, canvas.height / 720);
  const shade = ctx.createLinearGradient(0, 0, 0, 720);
  shade.addColorStop(0, "#121a2e15");
  shade.addColorStop(1, "#09132890");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1280, 720);
  ctx.shadowColor = "#0006";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = "#ffffffde";
  ctx.beginPath();
  ctx.arc(640, 288, 74, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = agent?.working ? "#16614e" : "#233255";
  ctx.font = "bold 80px Georgia";
  ctx.textAlign = "center";
  ctx.fillText([...a.name][0] ?? "π", 640, 314, 110);
  ctx.fillStyle = "white";
  ctx.font = "bold 47px system-ui";
  ctx.shadowColor = "#0009";
  ctx.fillText(a.name, 640, 430, 960);
  ctx.font = "28px system-ui";
  ctx.fillText(a.state, 640, 480, 960);
  ctx.restore();
  texture.needsUpdate = true;
}
// A published arrangement is a template, never a screenshot or an instruction
// to launch a host app. Decode shared state into a closed set of local panes.
const fraction = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
function geometry(g) {
  if (!g || ![g.x, g.y, g.w, g.h].every(fraction)) throw Error("Invalid window position");
  return { x: g.x, y: g.y, w: g.w, h: g.h, min: !!g.min, max: !!g.max };
}
function template(data) {
  if (![0, 1, 2].includes(data.variant) || !Array.isArray(data.order)) throw Error("Unknown desktop");
  const windows = {},
    order = [];
  for (const id of data.order) {
    if (typeof id !== "string" || !Object.hasOwn(names, id) || order.includes(id)) throw Error("Unknown window");
    if (id === "settings") continue;
    windows[id] = geometry(data.windows[id]);
    order.push(id);
  }
  const result = { windows, order, icons: iconPositions(data), variant: data.variant };
  if (data.pair) restorePair(result, data.pair);
  return result;
}
function restorePair(result, { first, second, ratio }) {
  const visible = (id) => result.order.includes(id) && !result.windows[id].min;
  if (first !== second && visible(first) && visible(second) && fraction(ratio)) result.pair = { first, second, ratio };
}
function iconPositions(data) {
  const icons = {};
  for (let i = 0; i < 4; i++) {
    const xy = data.icons?.[i];
    if (Array.isArray(xy) && xy.length === 2 && xy.every(fraction)) icons[i] = [...xy];
  }
  return icons;
}
const shared = new Map();
export async function loadDesktop(id) {
  if (!host?.state || shared.has(id)) return;
  try {
    const { value, revision } = await host.state.read(`desktop/${id}`);
    if (shared.has(id)) return;
    const layout = value ? template(value) : null;
    shared.set(id, revision);
    if (layout && !sessions.has(id)) sessions.set(id, { id, ...layout });
  } catch {
    /* Leave the workstation local if the template cannot be read. */
  }
}
export async function publish(s) {
  const arrangement = template(s);
  await loadDesktop(s.id);
  if (!shared.has(s.id)) throw Error("Shared layout unavailable.");
  try {
    const revision = await host.state.set(`desktop/${s.id}`, arrangement, shared.get(s.id));
    shared.set(s.id, revision);
  } catch (e) {
    if (e.status === 409) throw Error("This desk changed elsewhere. Reopen Office to review the new layout.");
    throw e;
  }
}
