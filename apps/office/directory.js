import "./directory.css";
import { button, el } from "./panes.js";
import { directoryIndex } from "./directory-data.js";
import { miniature, ornament } from "./directory-art.js";

const label = (node, text) => {
  node.setAttribute("aria-label", text);
  node.title = text;
  return node;
};
const line = (cls, text) => el("div", cls, text);
const place = (p) => (p.desk ? `Desk ${p.desk}` : "Unseated");
const detail = (p) => `${p.state} · ${place(p)}`;
function leaf(dialog) {
  const index = el("section", "reg-index"),
    plate = el("section", "reg-plate"),
    heading = el("h2", "reg-heading"),
    legend = line("reg-legend", "Walk with a character. No agent contact."),
    filters = line("reg-filters"),
    search = label(el("input", "reg-query"), "Find by name, ID or state"),
    state = label(el("select", ""), "Filter by state"),
    scope = button("", null, "reg-scope"),
    rows = line("reg-rows"),
    foot = line("reg-foot"),
    prev = label(button("←", null), "Previous page"),
    next = label(button("→", null), "Next page"),
    count = line("reg-count"),
    status = line("reg-status"),
    warning = line("reg-warning"),
    keys = line("reg-keys"),
    close = label(
      button("×", () => dialog.close(), "reg-close"),
      "Close register",
    );
  search.type = "search";
  search.placeholder = "Name, ID or state…";
  search.maxLength = 256;
  search.autocomplete = "off";
  search.autofocus = true;
  status.setAttribute("role", "status");
  warning.setAttribute("role", "alert");
  scope.hidden = true;
  filters.append(search, state);
  foot.append(prev, count, next);
  index.append(
    line("reg-cap", "The Campus Register"),
    heading,
    legend,
    filters,
    scope,
    warning,
    rows,
    foot,
    keys,
    status,
  );
  dialog.className = "register";
  dialog.setAttribute("aria-label", "Campus register");
  dialog.replaceChildren(index, plate, close);
  return { plate, heading, legend, search, state, scope, rows, count, prev, next, warning, keys, status };
}
function walkButton(p, view, cls) {
  return label(
    button("Walk", () => view.walk(p), cls),
    `Walk with ${p.name} · Local character only, no agent contact`,
  );
}
function entry(p, active, view) {
  const row = line("reg-row"),
    read = label(
      button("", () => view.read(p.id), "reg-read"),
      `Profile · ${p.name} · ${detail(p)}`,
    ),
    info = el("span", "reg-info");
  info.append(el("span", "reg-name", p.name), el("span", "reg-meta", detail(p)));
  read.append(miniature(p, 44), info);
  if (active) read.setAttribute("aria-current", "true");
  row.append(read);
  if (!view.seating)
    row.append(
      label(
        button("Meet", () => view.meet(p), "reg-link"),
        `Meet ${p.name}`,
      ),
      walkButton(p, view, "reg-link reg-walk"),
    );
  const verb = view.seating ? "Seat" : "Visit";
  const guest = !view.seating && !p.desk;
  row.append(
    label(
      button(guest ? "Visit → 8" : verb, () => view.choose(p), view.seating ? "reg-link" : "reg-link reg-desk"),
      `${verb} ${p.name}${guest ? " at Desk 8 for this session" : ""}`,
    ),
  );
  return row;
}
function relation(p, read) {
  const link = button("", () => read(p.id), "reg-person");
  link.append(el("span", "reg-name", p.name), el("span", "reg-meta", p.state), el("span", "", "↗"));
  return label(link, `${p.name} · ${p.id}`);
}
function descendants(children, read) {
  const list = line("reg-twigs");
  let offset = 0;
  const more = button("", show, "reg-link");
  function show() {
    const batch = children.slice(offset, offset + 16);
    more.remove();
    for (const p of batch) list.append(relation(p, read));
    offset += batch.length;
    if (offset < children.length) {
      more.textContent = `Show more · ${children.length - offset} left`;
      list.append(more);
    }
  }
  show();
  return list;
}
function origin(f) {
  if (!f.known) return "Starting agent unknown";
  return f.missing ? "Starting agent outside the register" : "No starting agent";
}
function tree(p, view) {
  const { family, read, branch, scope } = view,
    f = family(p.id),
    root = line("reg-tree"),
    title = line("reg-title", "Family tree"),
    head = line("reg-head");
  head.append(title);
  if (f.children.length || branch === p.id) {
    const scoped = branch === p.id;
    head.append(
      label(
        button(scoped ? "All people" : "Only this branch", () => scope(scoped ? null : p.id), "reg-link"),
        scoped ? "Clear branch filter" : "List this person and all their descendants",
      ),
    );
  }
  root.append(head);
  if (f.parent) root.append(line("reg-caption", "Started by"), relation(f.parent, read));
  else root.append(line("reg-note", origin(f)));
  const node = line("reg-node");
  node.append(el("span", "reg-name", p.name), el("span", "reg-caption", `Started · ${f.children.length}`));
  root.append(node, descendants(f.children, read));
  return root;
}
function profile(p, view) {
  const actions = line("reg-actions"),
    note = line("reg-note"),
    portrait = line("reg-portrait"),
    back = button("← Index", view.back, "reg-back");
  if (view.seating) actions.append(button("Seat here", () => view.choose(p), "reg-main"));
  else {
    actions.append(
      button("Meet", () => view.meet(p), "reg-main"),
      walkButton(p, view, "reg-walk"),
      button(p.desk ? "Visit desk" : "Visit at Desk 8", () => view.choose(p), "reg-visit"),
    );
    note.textContent = "Discover published work on a local walk. No agent is contacted.";
    if (!p.desk) note.append(el("div", "", "Visiting seats this guest at Desk 8 for this session."));
  }
  portrait.append(miniature(p, 144));
  const name = el("h3", "reg-full", p.name);
  name.tabIndex = -1;
  if (p.name.length > 32) name.classList.add("reg-long");
  return [
    back,
    line("reg-cap", detail(p)),
    portrait,
    name,
    line("reg-id", p.id),
    actions,
    note,
    tree(p, view),
    ornament(260, 43),
  ];
}
function enter(e, view, person) {
  if (view.seating) return view.choose(person);
  if (e.metaKey || e.ctrlKey) return view.meet(person);
  if (e.shiftKey) return view.walk(person);
  view.choose(person);
}
function hotkeys(e, ui, view) {
  if (e.isComposing || e.target !== ui.search) return;
  const p = view.active();
  if (e.key === "Enter") {
    e.preventDefault();
    if (p) enter(e, view, p);
  } else if (["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    view.step(e.key === "ArrowUp" ? -1 : 1);
  }
}
export function directory(roster, visit, meet, walk) {
  const dialog = document.getElementById("directory"),
    ui = leaf(dialog);
  let book,
    view,
    rows = [],
    cursor = 0,
    size = 7;
  function render() {
    const start = Math.floor(cursor / size) * size,
      p = rows[cursor],
      end = Math.min(start + size, rows.length);
    ui.rows.replaceChildren(...rows.slice(start, end).map((person) => entry(person, person === p, view)));
    ui.rows.scrollTop = 0;
    ui.prev.disabled = start === 0;
    ui.next.disabled = end === rows.length;
    ui.count.textContent = rows.length ? `${start + 1}–${end}  of  ${rows.length}` : "0 people";
    if (p) {
      ui.plate.replaceChildren(...profile(p, view));
      ui.plate.scrollTop = 0;
      ui.status.textContent = `${p.name}, ${detail(p)}. ${cursor + 1} of ${rows.length}.`;
    } else {
      ui.status.textContent = "No matching people";
      ui.rows.append(line("reg-empty", book.people.size ? "No matching people" : "No people in the register"));
      if (book.people.size) ui.rows.append(button("Clear filters", () => scope(null), "reg-link"));
      ui.plate.replaceChildren(ornament(260, 43));
    }
  }
  function step(delta) {
    const next = cursor + delta;
    if (next >= 0 && next < rows.length) {
      cursor = next;
      render();
    }
  }
  function filter(id) {
    rows = book.find(ui.search.value, ui.state.value, view.branch);
    cursor = id
      ? Math.max(
          0,
          rows.findIndex((p) => p.id === id),
        )
      : 0;
    render();
  }
  function back() {
    dialog.classList.remove("reg-open");
    ui.search.focus();
  }
  function clear() {
    ui.state.value = "";
    ui.search.value = "";
    view.branch = null;
    ui.scope.hidden = true;
  }
  function scope(id) {
    clear();
    view.branch = id;
    if (id) {
      ui.scope.textContent = `×   Branch · ${book.people.get(id).name}`;
      ui.scope.hidden = false;
    }
    filter(id);
    back();
  }
  function read(id) {
    const index = rows.findIndex((p) => p.id === id);
    if (index < 0) {
      clear();
      filter(id);
    } else {
      cursor = index;
      render();
    }
    dialog.classList.add("reg-open");
    ui.plate.querySelector("h3").focus({ preventScroll: true });
  }
  function finish(p, action) {
    if (!roster.people.has(p.id)) {
      openBook(view.action);
      ui.warning.textContent = `${p.name} is no longer in the register.`;
      return;
    }
    if (action === visit && (roster.seats.indexOf(p.id) + 1 || null) !== p.desk) {
      openBook(view.action);
      filter(p.id);
      ui.warning.textContent = "The seating changed. Check the desk before visiting.";
      return;
    }
    dialog.close();
    action(p.id);
  }
  ui.scope.onclick = () => scope(null);
  ui.state.onchange = ui.search.oninput = () => {
    dialog.classList.remove("reg-open");
    ui.warning.textContent = "";
    filter();
  };
  ui.next.onclick = () => step(size - (cursor % size));
  ui.prev.onclick = () => step(-size - (cursor % size));
  dialog.onkeydown = (e) => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
    else hotkeys(e, ui, view);
  };
  // A closed register need not pin the edition, its roster and the tree in memory.
  dialog.onclose = () => {
    if (dialog.open) return;
    ui.plate.replaceChildren();
    ui.rows.replaceChildren();
    book = view = null;
    rows = [];
  };
  new ResizeObserver(() => {
    if (!dialog.open || !ui.rows.clientHeight) return;
    const fit = Math.max(1, Math.floor(ui.rows.clientHeight / 55));
    if (size !== fit) {
      size = fit;
      render();
    }
  }).observe(ui.rows);
  // A person can start typing while the first roster is still on its way.
  // Finish that edition without reordering a register already being read.
  openBook.populate = () => {
    if (!dialog.open || book.people.size || !roster.people.size) return;
    index();
    filter();
  };
  function index() {
    book = directoryIndex(roster);
    view.family = book.family;
    ui.state.replaceChildren(new Option("All states", ""), ...book.states.map((s) => new Option(s, s)));
  }
  function openBook(action = visit) {
    view = {
      action,
      seating: action !== visit,
      choose: (p) => finish(p, action),
      meet: (p) => finish(p, meet),
      walk: (p) => finish(p, walk),
      active: () => rows[cursor],
      read,
      step,
      scope,
      back,
    };
    ui.legend.hidden = view.seating;
    ui.heading.textContent = view.seating ? "Assign a desk" : "People";
    ui.warning.textContent = "";
    ui.keys.textContent = view.seating
      ? "↑ ↓   Browse    ·    Enter   Seat"
      : "Enter   Visit   ·   ⌘ / Ctrl + Enter   Meet   ·   Shift + Enter   Walk";
    index();
    clear();
    filter();
    dialog.showModal();
    back();
  }
  return openBook;
}
