import { colourStudies, drawProof } from "./gallery-prints.js";
import { album } from "./workspace.js";
import { button, el } from "./panes.js";

const raster = /\.(png|webp|jpe?g)$/i;
const hash = /^sha256:[a-f0-9]{64}$/;
const limit = 16 * 1024 * 1024;
// A link can name an old revision. Never mark the current bytes as that one.
// The host checks the resolved path; no desktop-only caches or live HTML.
async function workspace(path, expected) {
  if (!path.startsWith("/") || !raster.test(path) || /[#\n\r]/.test(path))
    throw Error("Use an absolute PNG, JPEG or WebP path without a fragment.");
  const response = await window.applePi.api.file({ path });
  if (!response.ok) throw Error(`Cannot read image (${response.status}).`);
  const revision = response.headers.get("x-revision");
  if (!hash.test(revision)) throw Error("Image revision unavailable.");
  if (expected && expected !== revision)
    throw Error("That revision is no longer at this path. Use the path field for the current file.");
  return { file: await response.blob(), ref: `file:${path}@${revision}` };
}
async function decode(file) {
  if (file.size > limit) throw Error("Choose a file under 16 MiB.");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const start = String.fromCharCode(...bytes);
  const type = start.startsWith("\x89PNG\r\n\x1a\n")
    ? "png"
    : start.startsWith("\xff\xd8\xff")
      ? "jpeg"
      : /^RIFF[\s\S]{4}WEBP/.test(start)
        ? "webp"
        : null;
  if (!type) throw Error("Choose a PNG, JPEG or WebP image.");
  const image = new Image();
  const url = URL.createObjectURL(file.slice(0, file.size, `image/${type}`));
  try {
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 16e6) throw Error("Choose an image up to 16 megapixels.");
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
function canvas(w, h) {
  const c = el("canvas", "");
  c.width = w;
  c.height = h;
  return c;
}
function plate(info, image) {
  const w = image.width,
    h = image.height;
  const scale = Math.min(144 / w, 144 / h);
  const miniature = canvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  miniature.getContext("2d").drawImage(image, 0, 0, miniature.width, miniature.height);
  const thumb = new Image();
  thumb.src = miniature.toDataURL();
  thumb.alt = "";
  image.role = "img";
  image.setAttribute("aria-label", info.title);
  return { ...info, image, thumb, w, h, notes: [] };
}
function woodcut(info, draw) {
  const image = canvas(480, 640);
  draw(image.getContext("2d"));
  return plate(info, image);
}
export function studies() {
  return colourStudies().map(({ id, title, detail, draw }) => woodcut({ key: id, title, detail }, draw));
}
// Trash is reversible in Photos. Keep marks with that exact exposure,
// without retaining any image that was permanently discarded.
const photoPlates = new WeakMap();
function exposure(photo) {
  const { film, date, title, caption } = photo;
  const shooting = film
    ? `${film.stock} · ${film.focal} mm · ${film.format} · ${+film.ev.toFixed(2)} EV`
    : "Quick photo";
  const detail = `${date.toLocaleString()} · ${shooting}`;
  let p = photoPlates.get(photo);
  if (!p) {
    p = plate({ photo, key: `photo:${date.getTime()}`, title, detail }, photo.canvas);
    photoPlates.set(photo, p);
  }
  p.title = caption || title;
  p.detail = caption ? `${title} · ${detail}` : detail;
  return p;
}
export function refreshLocal(state, api) {
  const current = album.filter((p) => !p.deleted).map(exposure);
  state.roll = [...current, ...state.roll.filter((p) => !p.photo)];
  for (const card of api.getBag()) {
    if (!card.ref.startsWith("gallery:waterline:") || state.roll.some((p) => p.key === card.ref)) continue;
    const p = woodcut({ key: card.ref, title: card.title, detail: `${card.subtitle} · ${card.ref}` }, (c) =>
      drawProof(c, card.ref),
    );
    state.roll.unshift(p);
  }
  state.pair.forEach((p, i) => {
    if (!state.roll.includes(p)) state.pair[i] = state.roll.find((item) => !state.pair.includes(item));
  });
}
const links = `SELECT to_key path,to_revision revision,from_ref origin,relation,created_at FROM links
  WHERE to_kind='file' AND to_key GLOB '/*' AND lower(to_key) REGEXP '\\.(png|webp|jpe?g)$'
  ORDER BY id DESC LIMIT 64`;
const apps = `SELECT path,name,revision FROM extension_files WHERE kind='view' AND state='live' ORDER BY found_at DESC LIMIT 100`;
export async function appSubjects() {
  return (await window.applePi.sql(apps)).filter((r) => hash.test(r.revision));
}
function localRow(p, select) {
  const row = button("", () => select(p), "lx-entry");
  row.append(p.thumb.cloneNode(), el("strong", "", p.title), el("small", "", p.detail));
  return row;
}
function remoteRow(r, load) {
  const detail = `${r.origin} · ${r.relation} · ${r.created_at}${r.revision ? "" : " · Link not pinned; current file"}`;
  const title = r.path.split("/").at(-1);
  const row = button(
    "",
    () => load({ path: r.path, title, detail, related: r.origin, expected: r.revision }),
    "lx-entry",
  );
  row.append(el("i", "", title.split(".").at(-1).toUpperCase()), el("strong", "", title), el("small", "", detail));
  row.title = `${r.path}\n${r.revision || "Current file"}`;
  return row;
}
function list(dialog, roll, load, select) {
  const search = el("input", "");
  search.type = "search";
  search.placeholder = "Find an image or source…";
  search.setAttribute("aria-label", search.placeholder);
  const results = el("div", "lx-results");
  const host = window.applePi?.sql;
  let remote = [],
    status = host ? "Looking for linked images…" : "Outside Apple Pi";
  const local = roll.map((p) => localRow(p, select));
  function show() {
    const matches = (b) => b.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
    results.replaceChildren(
      el("h3", "", status),
      ...remote.filter(matches),
      el("h3", "", "On the table"),
      ...local.filter(matches),
    );
    if (!results.querySelector("button")) results.append("No matching images.");
  }
  search.oninput = show;
  dialog.append(search, results);
  show();
  if (host)
    void (async () => {
      try {
        const rows = await window.applePi.sql(links);
        remote = rows.map((r) => remoteRow(r, load));
        status = remote.length ? "Recent links · Select to read" : "No linked images";
      } catch {
        status = "Image links unavailable";
      }
      show();
    })();
}
function fileControls(dialog, load) {
  const local = el("input", "");
  local.type = "file";
  local.accept = "image/jpeg,image/webp,image/png";
  local.hidden = true;
  local.onchange = () => {
    const file = local.files[0];
    if (file) load({ file, title: file.name, detail: "Imported from this device" });
    local.value = "";
  };
  const actions = el("div", "lx-actions");
  actions.append(
    button("Import image…", () => local.click(), "lx-primary"),
    el("span", "", "PNG, JPEG or WebP · Local imports stay here."),
    local,
  );
  dialog.append(actions);
  if (!window.applePi?.api?.file) return;
  const form = el("div", "lx-path"),
    path = el("input", "");
  path.placeholder = "Absolute workspace image path";
  path.setAttribute("aria-label", path.placeholder);
  form.append(path, el("button", "", "Read file"));
  const read = form.querySelector("button");
  path.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) read.click();
  };
  read.onclick = () => {
    const value = path.value.trim();
    load({ path: value, title: value.split("/").at(-1), detail: "Workspace file" });
  };
  dialog.append(form);
}
// Keep only a bounded working set of large imports. Never evict marked plates.
function admit(state, p) {
  const imports = state.roll.filter((item) => item.imported);
  let pixels = imports.reduce((sum, item) => sum + item.w * item.h, p.w * p.h);
  const drop = [];
  for (const item of imports.reverse()) {
    if (pixels <= 48e6 && imports.length - drop.length < 24) break;
    if (item.notes.length || state.pair.includes(item)) continue;
    pixels -= item.w * item.h;
    drop.push(item);
  }
  if (pixels > 48e6 || imports.length - drop.length >= 24)
    throw Error("Image tray full. Use smaller images or remove marks from unused images.");
  state.roll = [p, ...state.roll.filter((item) => !drop.includes(item))];
}
let sequence = 0;
export function library(dialog, state, select) {
  const status = el("div", "lx-status");
  status.role = "status";
  let attempt = 0;
  async function load(source) {
    const token = ++attempt;
    const current = () => token === attempt && dialog.open && status.isConnected;
    status.textContent = "Reading image…";
    try {
      const { file, ref } = source.file ? source : await workspace(source.path, source.expected);
      if (!current()) return;
      const previous = ref && state.roll.find((p) => p.ref === ref);
      if (previous) return select(previous);
      const raw = await decode(file);
      if (!current()) return;
      const image = canvas(raw.naturalWidth, raw.naturalHeight);
      image.getContext("2d").drawImage(raw, 0, 0);
      const p = plate(
        {
          key: ref ?? `local:${++sequence}`,
          ref,
          title: source.title,
          detail: source.detail,
          related: /^(entry|file|state|message|observation|task|decision|run|view):/.test(source.related)
            ? source.related
            : undefined,
          imported: true,
        },
        image,
      );
      admit(state, p);
      select(p);
    } catch (error) {
      if (current()) status.textContent = error.message;
    }
  }
  fileControls(dialog, load);
  dialog.append(status);
  list(dialog, state.roll, load, select);
}
