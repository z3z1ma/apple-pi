import "./post.css";
import { inbox } from "./post-data.js";
import { postage } from "./post-art.js";
import { button, element, letter, participants, reference } from "./post-letter.js";

const compact = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
function input(label) {
  const field = element("input");
  field.type = "search";
  field.autocomplete = "off";
  field.placeholder = label;
  field.setAttribute("aria-label", label);
  return field;
}
// Rendering every canvas on each keystroke turns even a small directory into
// a print run. Reserve the paper size and ink only the rows near the viewport.
function press(root, scale) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        target.replaceWith(postage(target.dataset.stamp, scale));
      }
    },
    { root, rootMargin: "140px" },
  );
  function print(id) {
    const place = element("span", "blank-stamp");
    place.dataset.stamp = id;
    observer.observe(place);
    return place;
  }
  return { print, clear: () => observer.disconnect() };
}
function envelope(m, open, print) {
  const b = button("", () => open(m), "envelope");
  b.dataset.id = m.id;
  const first = m.to[0];
  const to = first?.reason === "participant" ? "Broadcast" : first?.name;
  const suffix = m.to.length > 1 ? ` +${m.to.length - 1}` : "";
  const address = element("span", "route");
  address.append(element("bdi", null, m.from.name));
  if (to) address.append(element("span", null, ` → ${to}${suffix}`));
  const label = [m.request && "Request", m.attachments.length && "Enclosed", compact.format(new Date(m.at))].filter(
    Boolean,
  );
  b.append(
    print(m.from.id),
    element("time", null, label.join(" · ")),
    address,
    element("span", "sample", m.body.slice(0, 200) || "No text"),
  );
  return b;
}
function album(contacts, messages, filter) {
  const dialog = element("dialog", "album");
  dialog.setAttribute("aria-label", "Stamp book");
  const index = element("div", "plates"),
    bar = element("header");
  const find = input("Find a correspondent");
  const stamps = press(index, 1.5);
  bar.append(
    element("strong", null, "Stamp book"),
    find,
    button("Done", () => dialog.close()),
  );
  const count = new Map();
  for (const m of messages) for (const p of participants(m)) count.set(p.id, (count.get(p.id) ?? 0) + 1);
  const entries = [...contacts].sort((a, b) => count.get(b.id) - count.get(a.id) || a.name.localeCompare(b.name));
  function draw() {
    stamps.clear();
    index.replaceChildren();
    const query = find.value.toLowerCase().trim();
    for (const p of entries) {
      if (!p.name.toLowerCase().includes(query)) continue;
      const b = button(
        "",
        () => {
          dialog.close();
          filter(p);
        },
        "plate",
        `${p.name} · ${p.id}`,
      );
      b.append(
        stamps.print(p.id),
        element("bdi", null, p.name),
        element("small", null, `${p.type} · ${count.get(p.id)}`),
      );
      index.append(b);
    }
    if (!index.childElementCount) index.append(element("p", null, "No matching stamps."));
    index.scrollTop = 0;
  }
  dialog.append(
    bar,
    element("p", null, "Pick a stamp to gather recent letters to and from that correspondent."),
    index,
  );
  find.oninput = draw;
  find.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) index.querySelector("button")?.click();
  };
  draw();
  dialog.onclose = () => {
    stamps.clear();
    dialog.remove();
  };
  return dialog;
}
function contains(m, query) {
  const people = participants(m).map((p) => p.name);
  const files = m.attachments.map((a) => a.name);
  return [m.body, reference(m), `#${m.id}`, ...people, ...files, ...m.refs].some((t) =>
    t?.toLowerCase().includes(query),
  );
}
function blank(text) {
  const empty = element("div", "empty");
  empty.append(element("span", "wings"), element("p", null, text));
  return empty;
}
function masthead(close, refresh, stamps) {
  const bar = element("header", "mast");
  const exit = button("×", close, "exit", "Return to campus · Esc");
  exit.setAttribute("aria-label", "Return to campus");
  const wordmark = element("div", "brand");
  wordmark.append(element("span", "wings"), element("strong", null, "Forum Post"));
  bar.append(wordmark, button("Stamp book", stamps, "album-key"), button("Refresh", refresh, "refresh"), exit);
  return bar;
}
const narrow = () => matchMedia("(max-width: 735px)").matches;
export function post(root, api) {
  const tray = element("section", "tray"),
    list = element("div", "list"),
    tabs = element("nav", "tabs");
  const search = input("Search letters or names    /");
  const desk = element("section", "desk"),
    reader = element("div", "reader");
  const status = element("div", "status"),
    filter = element("div", "filter");
  status.setAttribute("role", "status");
  const drafts = new Map();
  const stamps = press(list, 0.75);
  const nav = element("nav", "nav"),
    position = element("span");
  const newer = button("←", () => step(-1), "prev", "Newer · K"),
    older = button("→", () => step(1), "next", "Older · J");
  newer.setAttribute("aria-label", "Newer letter");
  older.setAttribute("aria-label", "Older letter");
  nav.append(button("← Tray", browse, "back"), newer, position, older);
  const bar = masthead(api.close, () => load(), showAlbum);
  tray.append(search, tabs, filter, list, status);
  desk.append(reader, nav);
  const frame = element("div", "frame");
  frame.append(bar, tray, desk);
  root.append(frame);
  let messages = [],
    contacts = [],
    shown = [],
    selected,
    person,
    version = 0,
    tab = "Recent";
  const options = { api, drafts, filter: gather, edited: markDrafts };
  for (const name of ["Recent", "Human", "Drafts"]) {
    const b = button(name, () => choose(name));
    b.dataset.tab = name;
    tabs.append(b);
  }
  function showAlbum() {
    const book = album(contacts, messages, gather);
    root.append(book);
    book.showModal();
  }
  function choose(name, contact) {
    person = contact;
    tab = name;
    search.value = "";
    sort();
  }
  function gather(contact) {
    choose("Recent", contact);
    browse();
  }
  function match(m) {
    if (person && !participants(m).some((p) => p.id === person.id)) return false;
    if (tab === "Human" && !participants(m).some((p) => p.type === "human")) return false;
    if (tab === "Drafts" && !drafts.has(m.id)) return false;
    const query = search.value.toLowerCase().trim();
    return !query || contains(m, query);
  }
  function markDrafts() {
    tabs.lastChild.textContent = drafts.size ? `Drafts ${drafts.size}` : "Drafts";
    for (const b of list.querySelectorAll(".po-envelope")) b.classList.toggle("pencilled", drafts.has(+b.dataset.id));
  }
  function sort(id, scroll = 0) {
    shown = messages.filter(match);
    for (const b of tabs.children) b.setAttribute("aria-pressed", String(tab === b.dataset.tab));
    filter.replaceChildren();
    if (person) filter.append(button(`With ${person.name}  ×`, () => choose("Recent"), null, "Clear correspondent"));
    stamps.clear();
    list.replaceChildren(...shown.map((m) => envelope(m, open, stamps.print)));
    markDrafts();
    const count = shown.length;
    status.textContent = `${count} of ${messages.length} letters in tray`;
    status.title = "Recent workspace messages, extra human and network correspondence, and originals of your drafts";
    if (!count)
      list.append(element("p", null, tab === "Drafts" ? "No matching drafts in this window." : "No matching letters."));
    const prior = shown.find((m) => m.id === id);
    select(prior ?? shown[0], prior ? scroll : 0);
  }
  function select(m, scroll = 0) {
    selected = m?.id;
    const at = shown.indexOf(m);
    position.textContent = `${at + 1} / ${shown.length}`;
    newer.disabled = at <= 0;
    older.disabled = at < 0 || at === shown.length - 1;
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const current = list.querySelector(`[data-id="${selected}"]`);
    current?.setAttribute("aria-current", "true");
    current?.scrollIntoView({ block: "nearest" });
    reader.replaceChildren(m ? letter(m, options) : blank("No letter selected."));
    if (m) reader.querySelector("article").scrollTop = scroll;
  }
  function open(m) {
    frame.classList.add("reading");
    select(m);
    reader.querySelector("article").focus({ preventScroll: true });
    if (tab === "Drafts") compose();
  }
  function step(by) {
    const idx = shown.findIndex((m) => m.id === selected);
    const m = shown[idx + by];
    if (m) open(m);
  }
  function browse() {
    if (narrow()) reader.querySelector(".po-fold")?.click();
    frame.classList.remove("reading");
    const current = list.querySelector("[aria-current]") ?? search;
    current.focus({ preventScroll: true });
    current.scrollIntoView({ block: "nearest" });
  }
  async function load(ref) {
    const turn = ++version;
    status.textContent = "Collecting the post…";
    if (!messages.length) reader.replaceChildren(blank("Collecting the post…"));
    try {
      const result = await inbox(ref, [...drafts.keys()]);
      if (turn !== version) return;
      messages = result.messages;
      contacts = result.contacts;
      display(ref);
    } catch {
      if (turn !== version) return;
      status.textContent = "Could not refresh · try again";
      if (!messages.length) reader.replaceChildren(blank("Open Office in Apple Pi to read the post."));
    }
  }
  function display(ref) {
    const m = messages.find((row) => reference(row) === ref);
    const scroll = reader.querySelector("article")?.scrollTop ?? 0;
    if (ref) {
      person = null;
      tab = "Recent";
      search.value = "";
    }
    sort(m?.id ?? selected, ref ? 0 : scroll);
    if (m) frame.classList.add("reading");
    else if (ref) api.notice("That letter is unavailable. Showing recent post.");
    if (!shown.length) frame.classList.remove("reading");
  }
  function escape() {
    const fold = reader.querySelector(".po-fold");
    if (fold) fold.click();
    else if (narrow() && frame.classList.contains("reading")) browse();
    else if (search.value || person || tab !== "Recent") choose("Recent");
    else api.close();
  }
  function find() {
    browse();
    search.focus();
    search.select();
  }
  function compose() {
    if (narrow() && !frame.classList.contains("reading")) return;
    reader.querySelector("footer > .po-tools .po-action")?.click();
  }
  const keys = { Escape: escape, "/": find, r: compose, j: () => step(1), k: () => step(-1) };
  root.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.isComposing || e.target.closest("dialog")) return;
    if (e.key !== "Escape" && e.target.matches("input,textarea,select")) return;
    if (!Object.hasOwn(keys, e.key)) return;
    const act = keys[e.key];
    e.preventDefault();
    act();
  });
  search.oninput = () => sort();
  search.onkeydown = (e) => {
    if (e.key === "Enter" && shown.length && !e.isComposing) open(shown[0]);
  };
  return (on, ref) => {
    ++version;
    root.hidden = !on;
    if (on) {
      frame.classList.toggle("still", !!api.getReduced?.());
      load(ref);
      return;
    }
    root.querySelector("dialog")?.close();
    frame.classList.remove("reading");
    stamps.clear();
    list.replaceChildren();
    reader.replaceChildren();
    messages = [];
    shown = [];
    contacts = [];
  };
}
