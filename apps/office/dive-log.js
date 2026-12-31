import "./dive-log.css";
import { plate } from "./dive-plates.js";
import { species } from "./dive-species.js";

const ids = Object.keys(species);
const capacity = 36;
const index = (n) => String(n + 1).padStart(2, "0");
const name = (id) => species[id]?.name ?? "Reef study";
function node(tag, cls, text) {
  const n = document.createElement(tag);
  n.className = cls;
  if (text) n.textContent = text;
  return n;
}
function control(cls, label, fn) {
  const b = node("button", cls, label);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function pressed(b, on) {
  b.setAttribute("aria-pressed", String(on));
}
function print(photo, source) {
  const image = node("img", "");
  image.alt = name(photo.id);
  image.src = source;
  image.draggable = false;
  return image;
}
function spread() {
  const dialog = node("dialog", "atoll-log private-surface");
  dialog.setAttribute("aria-label", "Sea Glass Atoll dive log");
  const nav = node("nav", "al-nav");
  const title = node("header", "al-title");
  title.append(
    node("span", "al-star", "✴"),
    node("strong", "", "Dive log"),
    node("small", "al-label", "Sea Glass Atoll"),
  );
  const tabs = node("div", "al-tabs");
  const list = node("div", "al-list");
  const footer = node("small", "al-private", "Private to this page · Cleared on reload");
  nav.append(title, tabs, list, footer);
  const page = node("article", "al-page");
  page.setAttribute("aria-live", "polite");
  const close = node("button", "al-close", "×");
  close.setAttribute("aria-label", "Close log and return to the reef");
  close.title = "Return to the reef · Esc";
  dialog.append(nav, page, close);
  return { dialog, page, tabs, list, close };
}
function speciesRow(id, known, thumb, choose) {
  const row = control("al-species", "", choose);
  row.append(thumb, node("span", "", name(id)));
  const tick = node("b", "al-tick", known ? "✓" : "");
  tick.setAttribute("aria-hidden", "true");
  row.append(tick);
  row.setAttribute("aria-label", `${name(id)} · ${known ? "identified" : "not yet identified"}`);
  return row;
}
function photoRow(photo, choose) {
  const b = control("al-frame", "", choose);
  b.setAttribute("aria-label", `Photo ${photo.serial} · ${name(photo.id)}`);
  b.append(print(photo, photo.thumb), node("span", "", photo.serial));
  return b;
}
function guide(page, id, known, photos, view) {
  const entry = species[id];
  const number = index(ids.indexOf(id));
  const head = node("div", "al-caption al-label", `Plate ${number}   /   Field guide`);
  const art = node("figure", "al-plate");
  art.append(plate(id));
  if (known) art.append(node("span", "al-stamp", "✓ Identified"));
  const title = node("h2", "", entry.name);
  const latin = node("i", "al-latin", entry.latin);
  const marks = node("p", "al-marks", entry.mark);
  const note = node("p", "al-note", entry.note);
  const hint = node("aside", "al-hint");
  hint.append(node("b", "al-label", "Where to look"), node("span", "", entry.look));
  const photo = photos.find((p) => p.id === id);
  if (photo) hint.append(control("al-link", "View photo →", () => view(photo)));
  page.append(head, art, title, latin, marks, note, hint);
}
function removal(photo, remove) {
  const slot = node("div", "al-remove");
  function initial() {
    slot.replaceChildren(control("al-link", "Remove photo", confirm));
  }
  function confirm() {
    const cancel = control("al-link", "Keep", () => {
      initial();
      slot.firstChild.focus();
    });
    slot.replaceChildren(
      node("span", "", "Remove this photo?"),
      cancel,
      control("al-delete", "Remove", () => remove(photo)),
    );
    cancel.focus();
  }
  initial();
  return slot;
}
function album(page, photo, select, remove) {
  if (!photo) {
    const empty = node("div", "al-empty");
    empty.append(
      plate("jelly"),
      node("h2", "", "The first frame"),
      node("p", "", "Use the shutter or press F while swimming. Centre a species to file its name with the photo."),
    );
    page.append(empty);
    return;
  }
  const when = new Date(photo.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const head = node("div", "al-caption al-label", `Frame ${photo.serial}   /   ${when}`);
  const image = control("al-print", "", () => {
    const large = page.classList.toggle("al-enlarged");
    pressed(image, large);
    image.title = large ? "Show details" : "Enlarge photo";
    page.previousElementSibling.inert = large;
    actions.inert = large;
    image.focus({ preventScroll: true });
  });
  image.title = "Enlarge photo";
  pressed(image, false);
  image.append(print(photo, photo.image));
  const title = node("h2", "", name(photo.id));
  const actions = node("footer", "al-actions");
  if (photo.id) actions.append(control("al-link", "Field guide →", () => select(photo.id)));
  actions.append(removal(photo, remove));
  page.append(head, image, title, actions);
}

// All observations and JPEGs live in this page's dive instance. Removing a
// print never erases a sighting, and a full roll never evicts an older shot.
export function diveLog(root, onClose) {
  const known = new Set(),
    photos = [],
    thumbs = new Map();
  const { dialog, page, tabs, list, close } = spread();
  let id = ids[0],
    photo = null,
    roll = false,
    serial = 0;
  const guideTab = control("", "", () => select(id));
  const photoTab = control("", "", () => view(photo));
  tabs.append(guideTab, photoTab);
  function select(key) {
    id = key;
    roll = false;
    render();
  }
  function view(item) {
    photo = item;
    roll = true;
    render();
  }
  function remove(item) {
    const i = photos.indexOf(item);
    if (i < 0) return;
    photos.splice(i, 1);
    view(photos[i] ?? photos.at(-1) ?? null);
  }
  function row(item) {
    if (roll) return photoRow(item, () => view(item));
    if (!thumbs.has(item)) thumbs.set(item, plate(item, true));
    return speciesRow(item, known.has(item), thumbs.get(item), () => select(item));
  }
  function render() {
    guideTab.textContent = `Species  ${known.size} / ${ids.length}`;
    photoTab.textContent = `Photos  ${photos.length} / ${capacity}`;
    pressed(guideTab, !roll);
    pressed(photoTab, roll);
    list.classList.toggle("al-roll", roll);
    list.replaceChildren();
    const items = roll ? photos : ids;
    for (const item of items) {
      const b = row(item);
      pressed(b, item === (roll ? photo : id));
      list.append(b);
    }
    page.replaceChildren();
    page.classList.remove("al-enlarged");
    page.previousElementSibling.inert = false;
    if (roll) album(page, photo, select, remove);
    else guide(page, id, known.has(id), photos, view);
    page.scrollTop = 0;
    const active = list.querySelector("[aria-pressed=true]") ?? photoTab;
    active.focus({ preventScroll: true });
    active.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function finish() {
    if (!dialog.open) return;
    dialog.close();
    page.replaceChildren();
    list.replaceChildren();
    onClose?.();
  }
  close.onclick = finish;
  dialog.oncancel = (e) => {
    e.preventDefault();
    finish();
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const items = roll ? photos : ids;
    const next = items.indexOf(roll ? photo : id) + (e.key === "ArrowRight" ? 1 : -1);
    if (items[next]) (roll ? view : select)(items[next]);
  };
  dialog.onclick = (e) => {
    if (e.target === dialog) finish();
  };
  function identify(key) {
    if (!ids.includes(key) || known.has(key)) return false;
    known.add(key);
    return true;
  }
  root.append(dialog);
  return {
    open(key) {
      if (!dialog.open) dialog.showModal();
      if (ids.includes(key)) select(key);
      else render();
    },
    close: finish,
    get visible() {
      return dialog.open;
    },
    get count() {
      return known.size;
    },
    get total() {
      return photos.length;
    },
    known: (key) => known.has(key),
    identify,
    capture(key, image, thumb) {
      if (photos.length >= capacity) return false;
      if (![image, thumb].every((value) => typeof value === "string" && value.startsWith("data:image/jpeg;base64,")))
        throw Error("Expected a JPEG still.");
      identify(key);
      photo = { id: ids.includes(key) ? key : null, image, thumb, time: Date.now(), serial: index(serial++) };
      photos.unshift(photo);
      roll = true;
      return true;
    },
    destroy() {
      finish();
      dialog.remove();
      known.clear();
      thumbs.clear();
      photos.length = 0;
      photo = null;
    },
  };
}
