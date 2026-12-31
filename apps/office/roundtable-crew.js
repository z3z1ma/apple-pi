import "./roundtable-crew.css";
import { miniature } from "./directory-art.js";
import { btn, el } from "./roundtable-ui.js";

const limit = 6;
const pageSize = 24;
const modes = ["Agents", "By starter", "By task"];
const order = new Intl.Collator(undefined, { numeric: true });
const fold = (text) => text.toLowerCase();
const task = (a) => `#${a.taskId} ${a.taskTitle || ""}`.trim();
const address = (a) => `${a.name} · ${a.id}`;

// Only direct starts and the single recorded focus. Neither signal is a claim
// of task membership, activity or participation in any particular exchange.
function directory(all) {
  const agents = new Map(all.map((a) => [a.id, a]));
  const starts = new Map(),
    tasks = new Map(),
    names = new Set(),
    ambiguous = new Set();
  function add(map, id, title, first, a) {
    if (!map.has(id)) map.set(id, { id, title, people: first ? [first] : [] });
    map.get(id).people.push(a);
  }
  for (const a of all) {
    if (names.has(a.name)) ambiguous.add(a.name);
    names.add(a.name);
    const parent = agents.get(a.parentId);
    if (parent && parent !== a) add(starts, parent.id, parent.name, parent, a);
    if (a.taskId != null) add(tasks, a.taskId, task(a), null, a);
  }
  function entry(a) {
    const parent = agents.get(a.parentId);
    const detail = [
      ambiguous.has(a.name) ? a.id : null,
      a.taskId != null ? task(a) : null,
      parent ? `Started by ${parent.name}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return { agent: a, detail, index: fold(`${address(a)} ${detail}`) };
  }
  const entries = new Map(all.map((a) => [a.id, entry(a)]));
  function groups(map) {
    return [...map.values()]
      .sort((a, b) => order.compare(a.title, b.title))
      .map((g) => ({ ...g, index: fold([g.title, ...g.people.map(address)].join(" ")) }));
  }
  return { agents, entries, lists: [[...entries.values()], groups(starts), groups(tasks)] };
}

function caption(name, detail) {
  const text = el("span", "rt-c-label");
  text.append(el("strong", null, name));
  if (detail) text.append(el("small", null, detail));
  return text;
}
function key(button, id, label) {
  button.dataset.key = id;
  if (label) {
    button.title = label;
    button.setAttribute("aria-label", label);
  }
  return button;
}
function hint(seats, replace, stale) {
  if (stale) return "Roster changed. Remove or replace the marked seats.";
  if (replace >= 0) return `Choose below to replace ${seats[replace].name}, or a seated agent to swap.`;
  if (!seats.length) return "Choose agents below, or add a group by starter or task.";
  if (seats.length === limit) return "Table full. Select a name above to swap or replace.";
  return "Select a name above to swap or replace. Use × to remove.";
}
function vacancy(i) {
  const box = el("div", "rt-c-empty");
  box.append(el("span", null, String(i + 1)), "Open");
  return box;
}

export function createCrew(root, api) {
  const panel = el("div", "rt-crew"),
    header = el("div", "rt-c-head"),
    count = el("span", "rt-c-count");
  const cancel = btn("Cancel", () => api.open(model.pane));
  const done = btn("Done", () => api.crew(seats), "rt-c-done");
  header.append(el("h2", null, "Set the table"), count, cancel, done);
  const chairs = el("div", "rt-c-chairs"),
    note = el("div", "rt-c-note");
  note.role = "status";
  const controls = el("div", "rt-c-controls"),
    search = el("input", "rt-c-search");
  search.type = "search";
  search.autocomplete = "off";
  search.oninput = reset;
  const tabs = modes.map((label, i) => btn(label, () => browse(i)));
  controls.append(...tabs, search);
  const context = el("div", "rt-c-context"),
    list = el("div", "rt-c-list");
  panel.append(header, chairs, note, controls, context, list);
  root.replaceChildren(panel);
  let model = {},
    book,
    seats = [],
    replace = -1,
    mode = 0,
    group,
    previous,
    offset = 0;
  const position = (a) => seats.findIndex((s) => s.id === a.id);
  const stale = (a) => book.agents.get(a.id)?.name !== a.name;

  function paintSeats() {
    const invalid = seats.some(stale);
    cancel.hidden = !model.crew.length;
    done.disabled = !seats.length || invalid || model.loadingCrew;
    count.textContent = `${seats.length} / ${limit}`;
    chairs.replaceChildren(...Array.from({ length: limit }, (_, i) => (seats[i] ? chair(seats[i], i) : vacancy(i))));
    note.textContent = hint(seats, replace, invalid);
    note.classList.toggle("rt-c-alert", invalid);
  }
  function chair(a, i) {
    const box = el("div", "rt-c-chair");
    const select = key(
      btn("", () => {
        replace = replace === i ? -1 : i;
        repaint();
      }),
      `chair${i}`,
      `Replace ${address(a)}`,
    );
    select.setAttribute("aria-pressed", String(i === replace));
    select.append(miniature(a, 28), el("span", null, a.name));
    const remove = key(
      btn("×", () => apply(seats.filter((_, n) => n !== i)), "rt-c-remove"),
      `remove${i}`,
      `Remove ${address(a)}`,
    );
    if (stale(a)) {
      box.classList.add("rt-c-stale");
      select.prepend("!");
    }
    box.append(select, remove);
    return box;
  }
  function apply(next) {
    seats = next;
    replace = -1;
    repaint();
    api.preview(seats);
  }
  function choose(a) {
    const i = position(a);
    if (replace < 0) {
      if (i >= 0) apply(seats.filter((_, n) => n !== i));
      else if (seats.length < limit) apply([...seats, a]);
      return;
    }
    const next = seats.slice();
    if (i >= 0) next[i] = next[replace];
    next[replace] = a;
    apply(next);
  }
  function row({ agent: a, detail }) {
    const seated = position(a) >= 0;
    const action = replace >= 0 ? (seated ? "Swap" : "Replace") : seated ? "Remove" : "Add";
    const item = key(
      btn("", () => choose(a), "rt-c-person"),
      a.id,
    );
    item.disabled = !seated && replace < 0 && seats.length === limit;
    item.title = [address(a), detail].filter(Boolean).join("\n");
    item.setAttribute("aria-pressed", String(seated));
    item.append(miniature(a, 36), caption(a.name, detail), el("span", "rt-c-action", item.disabled ? "Full" : action));
    return item;
  }
  function collection(g) {
    const box = el("div", "rt-c-group");
    const open = key(
      btn("", () => drill(g), "rt-c-browse"),
      `open${g.id}`,
    );
    const preview = g.people
      .slice(mode === 1 ? 1 : 0, 6)
      .map((a) => a.name)
      .join(", ");
    const names = g.people.length > 6 ? preview + "…" : preview;
    open.append(el("span", "rt-c-size", String(g.people.length)), caption(g.title, names), "›");
    open.title = `Choose individually · ${g.title}`;
    box.append(open);
    const missing = g.people.filter((a) => position(a) < 0);
    if (replace < 0 && missing.length + seats.length <= limit) {
      const add = key(
        btn(missing.length ? `Add ${missing.length}` : "Seated", () => apply(seats.concat(missing)), "rt-c-add"),
        `add${g.id}`,
      );
      add.disabled = !missing.length;
      box.append(add);
    }
    return box;
  }
  function browse(i) {
    mode = i;
    group = null;
    search.value = "";
    reset();
  }
  function drill(g) {
    previous = { query: search.value, offset, top: list.scrollTop };
    group = g;
    search.value = "";
    reset();
    search.focus();
  }
  function back() {
    const id = group.id;
    group = null;
    search.value = previous.query;
    offset = previous.offset;
    results();
    list.scrollTop = previous.top;
    restore(`open${id}`);
  }
  function reset() {
    offset = 0;
    list.scrollTop = 0;
    results();
  }
  function restore(id) {
    const next = [...panel.querySelectorAll("[data-key]")].find((b) => b.dataset.key === id && !b.disabled);
    (next ?? search).focus({ preventScroll: true });
  }
  function repaint() {
    const focus = panel.contains(document.activeElement) && document.activeElement.dataset.key;
    paintSeats();
    results();
    if (focus) restore(focus);
  }
  function breadcrumb(n) {
    const kind = group || !mode ? "agent" : "group";
    const summary = el("span", null, `${n} ${kind}${n === 1 ? "" : "s"}`);
    context.replaceChildren();
    if (group) {
      context.append(btn("‹ Back", back), el("strong", null, group.title));
    } else if (mode) {
      context.append(el("span", null, mode === 1 ? "Starter + direct starts" : "Same task focus"));
    }
    context.append(summary);
    if (n > pageSize) {
      summary.textContent = `${offset + 1}–${Math.min(n, offset + pageSize)} of ${n}`;
      paging(n);
    }
  }
  function paging(n) {
    for (const step of [-1, 1]) {
      const jump = key(
        btn(step < 0 ? "‹" : "›", () => {
          offset += step * pageSize;
          list.scrollTop = 0;
          repaint();
        }),
        `step${step}`,
        step < 0 ? "Previous page" : "Next page",
      );
      jump.disabled = offset + step * pageSize < 0 || offset + step * pageSize >= n;
      context.append(jump);
    }
  }
  function empty(query) {
    if (query) return "No matches. Try a shorter search.";
    if (model.loadingCrew) return "Reading the roster…";
    if (!model.all.length) return "No agents listed. Refresh the roster after an agent starts.";
    return mode === 1
      ? "No direct starts in this roster. Choose individual agents."
      : "No recorded task focus. Choose individual agents.";
  }
  function results() {
    tabs.forEach((t, i) => t.setAttribute("aria-pressed", String(i === mode)));
    search.placeholder = group
      ? "Find within this group"
      : mode === 1
        ? "Find by name or ID"
        : "Find by name, ID or task";
    search.setAttribute("aria-label", search.placeholder);
    const source = group ? group.people.map((a) => book.entries.get(a.id)) : book.lists[mode];
    const query = fold(search.value.trim());
    const hits = query ? source.filter((r) => r.index.includes(query)) : source;
    if (offset >= hits.length) offset = 0;
    breadcrumb(hits.length);
    const page = hits.slice(offset, offset + pageSize);
    list.replaceChildren(...page.map(group || !mode ? row : collection));
    if (!hits.length) list.append(el("p", "rt-c-none", empty(query)));
  }
  function show(next) {
    const enter = !model.editing;
    const changed = model.all !== next.all;
    const loading = model.loadingCrew !== next.loadingCrew;
    model = next;
    if (!next.editing) return;
    if (changed || enter) book = directory(next.all);
    if (enter) {
      seats = next.crew.slice();
      replace = -1;
      paintSeats();
      browse(0);
      return;
    }
    if (changed && group) group = book.lists[mode].find((g) => g.id === group.id);
    if (changed || loading) repaint();
  }
  return { show, destroy: () => root.replaceChildren() };
}
