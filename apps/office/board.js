import "./board.css";
import { cork, wall } from "./board-art.js";
import { tasks } from "./board-data.js";
import { el, button } from "./board-ui.js";
import { indexTasks, tree } from "./board-tree.js";
import { sheet } from "./board-sheet.js";

function wallPainter(root, paint) {
  const tile = cork();
  root.style.setProperty("--cork", `url(${tile.toDataURL()})`);
  let printed;
  return (active, label) => {
    const first = active.find((t) => t.status === "blocked") || active[0];
    const cards = first ? [first, ...active.slice(0, 5).filter((t) => t !== first)].slice(0, 5) : [];
    const key = JSON.stringify([cards, label]);
    if (key !== printed) {
      paint(wall(tile, cards, label));
      printed = key;
    }
  };
}
function frame(root, api, back) {
  root.classList.add("pinboard");
  const rail = el("header", "rail"),
    deck = el("div", "deck"),
    msg = el("div", "msg"),
    totals = el("span", "totals");
  msg.role = "status";
  rail.append(
    el("h1", null, "Project board"),
    totals,
    button("← Tree", back, "back"),
    button("People", () => api.find()),
    button("Bag", () => api.bag()),
    button("← Campus", () => api.close()),
  );
  root.append(rail, msg, deck);
  return { deck, msg, totals };
}
function summary(rows) {
  const active = rows.filter((t) => t.status !== "closed");
  const blocked = active.filter((t) => t.status === "blocked");
  return { active, label: `${active.length} open · ${blocked.length} blocked` };
}
function initial(hits) {
  return (hits.find((t) => t.status === "blocked") || hits[0])?.id;
}
function workspace(root, api, reload) {
  let selected, index, request;
  const { deck, msg, totals } = frame(root, api, back);
  const outline = tree(deck, select);
  const record = sheet(deck, api, select, reload);
  function select(id, reason) {
    selected = id;
    if (!id) {
      record.clear("Choose a task in the tree.");
      outline.highlight();
      return;
    }
    if (reason === "link") outline.reveal(id);
    outline.highlight(id, reason !== "filter");
    record.render(index.byId.get(id), index);
    if (reason !== "filter") {
      deck.classList.add("pb-reading");
      if (reason !== "pointer" || !outline.list.offsetWidth) record.page.focus({ preventScroll: true });
    }
  }
  function back() {
    deck.classList.remove("pb-reading");
    const origin = outline.list.querySelector("[aria-current]") || outline.search;
    origin.focus();
  }
  function open(id) {
    if (!index.byId.has(id)) {
      msg.textContent = `Task #${id} is not on file.`;
      select(null);
      back();
      return;
    }
    select(id, "link");
  }
  function draw(rows, force) {
    msg.textContent = "";
    totals.textContent = summary(rows).label;
    if (!force && !request && index?.rows === rows) return;
    index = indexTasks(rows);
    const hits = outline.draw(index);
    if (request) {
      const id = request;
      request = null;
      open(id);
      return;
    }
    if (!index.byId.has(selected)) selected = initial(hits);
    outline.highlight(selected, false);
    if (selected) record.render(index.byId.get(selected), index, force);
    else record.clear("Choose a task in the tree.");
  }
  function error() {
    msg.replaceChildren(
      index ? "Update failed. Showing last read. " : "Could not read tasks. ",
      button("Retry", reload),
    );
  }
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || root.querySelector("dialog[open]")) return;
    if (deck.classList.contains("pb-reading") && !outline.list.offsetWidth) {
      e.preventDefault();
      back();
    }
  });
  function enter(id) {
    request = id == null ? null : Number(id);
    msg.textContent = "Reading tasks…";
    if (!id && !matchMedia("(pointer:coarse)").matches) outline.search.focus();
  }
  return { draw, error, enter };
}

export function board(root, api) {
  const surface = workspace(root, api, () => read(true));
  const print = wallPainter(root, api.paint);
  let visible = false,
    busy = false,
    pending = false,
    timer,
    active = [],
    session = 0;
  function schedule() {
    if (!timer) timer = setTimeout(() => read(), visible ? 1200 : 12000);
  }
  async function read(force = false) {
    clearTimeout(timer);
    timer = null;
    if (busy) {
      pending = true;
      return;
    }
    busy = true;
    const visit = session;
    try {
      const rows = await tasks(!visible);
      active = summary(rows).active;
      print(active, `${active.length} OPEN`);
      if (visible && visit === session) surface.draw(rows, force);
    } catch {
      print(active, "READ FAILED");
      if (visible && visit === session) surface.error();
    } finally {
      busy = false;
      if (pending) {
        pending = false;
        void read(true);
      }
    }
  }
  print([], "READING…");
  void read();
  window.applePi?.onChange?.(schedule);
  return (show, id) => {
    visible = !!show;
    session++;
    if (!visible) {
      root.querySelector("dialog[open]")?.close();
      return;
    }
    surface.enter(id);
    void read(true);
  };
}
