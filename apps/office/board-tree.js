import { el, button, stamp } from "./board-ui.js";

// Parentage is containment, not a dependency edge. Retain the path to a
// match even when an ancestor has a different status or title.
export function indexTasks(rows) {
  const byId = new Map(rows.map((t) => [t.id, t])),
    children = new Map();
  for (const task of rows) {
    const key = byId.has(task.parent_id) ? task.parent_id : null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(task);
  }
  return { rows, byId, children };
}
function matches(t, status, terms) {
  if (status === "open" && t.status === "closed") return false;
  if (!["all", "open", t.status].includes(status)) return false;
  const line = [t.title, `#${t.id}`, t.status, t.blocked_reason, t.outcome, ...t.participants.map((p) => p.name)]
    .join(" ")
    .toLowerCase();
  return terms.every((term) => line.includes(term));
}
function paths(index, hits) {
  const keep = new Set();
  for (let task of hits) {
    while (task && !keep.has(task.id)) {
      keep.add(task.id);
      task = index.byId.get(task.parent_id);
    }
  }
  return keep;
}
function entry(t, level, select, context) {
  const b = button("", (e) => select(t.id, e.detail ? "pointer" : "key"), "entry");
  b.dataset.id = t.id;
  const top = el("span", "line");
  top.append(el("span", "number", `#${t.id}`), stamp(t));
  if (context) top.append(el("small", null, "Parent"));
  const title = el("strong", null, t.title);
  b.append(top, title);
  b.title = t.title;
  if (t.participants.length) b.append(el("span", "names", t.participants.map((p) => p.name).join("  ·  ")));
  if (context) b.classList.add("pb-context");
  if (level > 5) top.append(el("small", null, `in #${t.parent_id}`));
  if (level) b.setAttribute("aria-description", `Child of #${t.parent_id}`);
  return b;
}
function branch(t, level, opts) {
  const row = el("div", "row");
  if (level) row.classList.add("pb-nested");
  row.style.setProperty("--depth", Math.min(level, 5));
  const kids = (opts.index.children.get(t.id) || []).filter((k) => opts.keep.has(k.id));
  if (kids.length) {
    const closed = opts.folded.has(t.id);
    const fold = button(closed ? "▸" : "▾", () => opts.toggle(t.id), "fold");
    fold.setAttribute("aria-label", `${closed ? "Expand" : "Collapse"} children of #${t.id}`);
    fold.setAttribute("aria-expanded", String(!closed));
    fold.dataset.fold = t.id;
    row.append(fold);
  } else row.append(el("span", "leaf"));
  row.append(entry(t, level, opts.select, !opts.direct.has(t.id)));
  opts.fragment.append(row);
  if (!opts.folded.has(t.id)) for (const kid of kids.reverse()) opts.stack.push([kid, level + 1]);
}
function remember(list) {
  const top = list.getBoundingClientRect().top;
  const anchor = list.scrollTop > 0 && Array.from(list.children).find((n) => n.getBoundingClientRect().bottom > top);
  if (!anchor) return {};
  return { key: anchor.lastElementChild?.dataset.id, y: anchor.getBoundingClientRect().top };
}
function replace(list, nodes) {
  const focus = list.contains(document.activeElement) ? document.activeElement.dataset : null;
  const { key, y } = remember(list);
  list.replaceChildren(nodes);
  const next = key && list.querySelector(`[data-id="${key}"]`);
  if (next) list.scrollTop += next.parentElement.getBoundingClientRect().top - y;
  if (focus?.id) list.querySelector(`[data-id="${focus.id}"]`)?.focus({ preventScroll: true });
  if (focus?.fold) list.querySelector(`[data-fold="${focus.fold}"]`)?.focus({ preventScroll: true });
}
function navigate(e, list) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const all = Array.from(list.querySelectorAll("[data-id]"));
  const i = all.indexOf(e.target);
  if (i < 0) return;
  e.preventDefault();
  const targets = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 };
  if (targets[e.key] >= 0) all[targets[e.key]]?.focus();
}
export function tree(root, select) {
  const panel = el("section", "index"),
    filter = el("select"),
    search = el("input"),
    list = el("div", "list");
  search.type = "search";
  search.placeholder = "Title, #, blocker or person";
  search.ariaLabel = search.placeholder;
  filter.ariaLabel = "Task status";
  for (const status of ["Open", "Blocked", "Ready", "Draft", "Closed", "All"])
    filter.add(new Option(status, status.toLowerCase()));
  const head = el("div", "line"),
    name = el("h2", null, "Task tree"),
    count = el("span", "count");
  count.role = "status";
  head.append(name, count, filter);
  const folded = new Set();
  let matchesNow = [],
    index,
    active;
  function toggle(id) {
    if (folded.has(id)) folded.delete(id);
    else folded.add(id);
    draw(index);
    highlight(active, false);
  }
  function draw(data) {
    index = data;
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    matchesNow = index.rows.filter((t) => matches(t, filter.value, terms));
    count.textContent = matchesNow.length;
    const keep = paths(index, matchesNow),
      direct = new Set(matchesNow.map((t) => t.id)),
      fragment = document.createDocumentFragment();
    const stack = (index.children.get(null) || [])
      .filter((t) => keep.has(t.id))
      .reverse()
      .map((t) => [t, 0]);
    const opts = { index, keep, direct, fragment, toggle, select, folded, stack };
    while (stack.length) {
      const [task, level] = stack.pop();
      branch(task, level, opts);
    }
    if (!matchesNow.length)
      fragment.append(
        el("p", "empty", index.rows.length ? "No matches. Try All or change the search." : "No tasks on file."),
      );
    replace(list, fragment);
    return matchesNow;
  }
  function highlight(id, scroll) {
    active = id;
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const b = list.querySelector(`[data-id="${id}"]`);
    if (!b) return;
    b.setAttribute("aria-current", "true");
    if (scroll) b.scrollIntoView({ block: "nearest" });
  }
  function reveal(id) {
    if (list.querySelector(`[data-id="${id}"]`)) return;
    search.value = "";
    filter.value = "all";
    folded.clear();
    draw(index);
  }
  function change() {
    if (!index) return;
    folded.clear();
    list.scrollTop = 0;
    draw(index);
    highlight(active, false);
  }
  search.oninput = change;
  filter.onchange = () => {
    change();
    select(matchesNow[0]?.id, "filter");
  };
  search.onkeydown = (e) => {
    if (e.key === "Enter" && matchesNow.length && !e.isComposing)
      select(Number(list.querySelector(".pb-entry:not(.pb-context)")?.dataset.id || matchesNow[0].id), "key");
  };
  list.onkeydown = (e) => navigate(e, list);
  panel.append(head, search, list, el("div", "legend", "Branches show parentage, not prerequisites."));
  root.append(panel);
  return { draw, highlight, reveal, search, list };
}
