import { el, button } from "./panes.js";
import "./projects-tree.css";

const stamps = {
  plan: `<path fill="#3179bc" stroke="#295482" d="M2 2h16v16H2z"/><path fill="none" stroke="#6da8da" d="M3 6h14M3 10h14M3 14h14M6 3v14M10 3v14M14 3v14"/><path stroke="white" stroke-width="1.6" fill="none" d="M4 14L10 5l6 9M6 11h8"/><path stroke="#fff7" d="M3 3h14"/>`,
  folder: `<path fill="#d5a139" stroke="#976f28" d="M1 4h7l2 2h8v10H1z"/><path fill="white" stroke="#ac964e" d="M3 7h14v8H3z"/><path fill="#ffda74" stroke="#b08b38" d="M3 9h16l-2 8H1z"/><path stroke="#fff6c4" d="M4 10h14"/>`,
  leaf: `<path fill="white" stroke="#88939f" d="M4 1h8l4 4v13H4z"/><path fill="#d2dfed" stroke="#88939f" d="M12 1v4h4"/><path stroke="#5d8dbd" d="M6 8h8M6 11h8M6 14h5"/>`,
};
function number(text) {
  const id = Number(/^(?:#|task:)?([1-9]\d*)$/i.exec(text)?.[1]);
  return Number.isSafeInteger(id) ? id : null;
}
function matches(task, status, terms) {
  if (status === "open" && task.status === "closed") return false;
  if (!["all", "open", task.status].includes(status)) return false;
  const line = [task.title, task.ref, task.status, task.outcome, task.blockedReason].join(" ").toLowerCase();
  return terms.every((term) => line.includes(term));
}
// A number isolates a whole branch. Other filters keep just the ancestry
// of matches; never promote a hit to the root because its parent is closed.
function index(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t])),
    children = new Map();
  for (const t of tasks) {
    const parent = byId.has(t.parentId) ? t.parentId : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(t);
  }
  return { byId, children, tasks };
}
function branch({ byId, children }, id) {
  const direct = new Set();
  if (byId.has(id)) direct.add(id);
  for (const parent of direct) for (const kid of children.get(parent) ?? []) direct.add(kid.id);
  return direct;
}
function outline(data, query, status, folded) {
  const { tasks, children, byId } = data,
    id = number(query),
    terms = query.toLowerCase().split(/\s+/);
  const direct = id ? branch(data, id) : new Set(tasks.filter((t) => matches(t, status, terms)).map((t) => t.id));
  const keep = new Set();
  for (const key of direct) {
    for (let p = byId.get(key); p && !keep.has(p.id); p = byId.get(p.parentId)) keep.add(p.id);
  }
  const family = (key) => (children.get(key) ?? []).filter((t) => keep.has(t.id));
  const rows = flatten(family, folded, direct);
  return { rows, count: direct.size, id };
}
function flatten(family, folded, direct) {
  const stack = family(null)
      .map((task) => ({ task, level: 0, guides: [] }))
      .reverse(),
    rows = [];
  while (stack.length) {
    const item = stack.pop(),
      { task, level, guides } = item;
    const kids = family(task.id),
      expanded = !folded.has(task.id);
    rows.push({ ...item, kids, expanded, context: !direct.has(task.id) });
    if (!expanded) continue;
    const lines = level >= 5 || item.last ? guides : [...guides, level];
    for (let i = kids.length - 1; i >= 0; i--)
      stack.push({ task: kids[i], level: level + 1, guides: lines, last: i === kids.length - 1 });
  }
  return rows;
}
function metadata(t, level) {
  const meta = el("span", "pjt-meta");
  const info = [`#${t.id}`];
  if (level > 5 || (!level && t.parentId)) info.push(`in #${t.parentId}`);
  if (t.childCount) info.push(`${t.childCount} nested`);
  if (t.memberCount) info.push(`${t.memberCount} on team`);
  const status = el("span", "pjt-status", t.outcome && t.outcome !== "unspecified" ? t.outcome : t.status);
  status.dataset.kind = status.textContent;
  meta.append(status, el("span", "", info.join(" · ")));
  return meta;
}
function guides(row, item) {
  if (!item.level) return;
  const lines = item.guides
    .filter((level) => level > 0)
    .map((level) => `var(--pjt-line) ${level * 13 - 3}px 0 / 1px 100%`);
  const x = Math.min(item.level, 5) * 13 - 3;
  lines.push(`var(--pjt-line) ${x}px 0 / 1px ${item.last ? "50%" : "100%"}`, `var(--pjt-line) ${x}px 50% / 8px 1px`);
  row.style.setProperty("--pjt-guides", lines.join(","));
}
function entry(item, toggle, open) {
  const { task: t, level, kids, expanded, context } = item;
  const row = el("div", "pjt-row");
  row.dataset.id = t.id;
  row.style.setProperty("--indent", `${Math.min(level, 5) * 13}px`);
  if (context) row.classList.add("pjt-context");
  const fold = button("", () => toggle(t.id), "pjt-fold");
  fold.tabIndex = -1;
  if (kids.length) {
    fold.setAttribute("aria-expanded", String(expanded));
    fold.title = `${expanded ? "Collapse" : "Expand"} #${t.id}`;
    fold.ariaLabel = fold.title;
  } else fold.disabled = true;
  const show = button("", () => open(t), "pjt-open");
  show.tabIndex = -1;
  const icon = el("span", "pjt-icon");
  icon.innerHTML = `<svg aria-hidden="true" viewBox="0 0 20 20">${stamps[t.parentId == null ? "plan" : t.childCount ? "folder" : "leaf"]}</svg>`;
  guides(row, item);
  const meta = metadata(t, level);
  show.append(icon, el("bdi", "pjt-title", t.title), meta);
  show.title = `#${t.id} · ${t.title}\n${t.blockedReason || t.status}${t.parentId ? ` · Child of #${t.parentId}` : ""}`;
  row.append(fold, show);
  return row;
}
function keyboard(e, row, item, toggle) {
  const targets = {
    ArrowDown: row.nextElementSibling,
    ArrowUp: row.previousElementSibling,
    Home: row.parentNode.firstElementChild,
    End: row.parentNode.lastElementChild,
  };
  const { task, kids, expanded } = item;
  if (e.key === "ArrowRight") {
    if (!kids.length) return;
    if (expanded) targets.ArrowRight = row.nextElementSibling;
    else toggle(task.id);
  } else if (e.key === "ArrowLeft") {
    if (kids.length && expanded) toggle(task.id);
    else targets.ArrowLeft = row.parentNode.querySelector(`[data-id="${task.parentId}"]`);
  } else if (!Object.hasOwn(targets, e.key)) return;
  e.preventDefault();
  targets[e.key]?.lastChild.focus();
}
export function projectsTree(root, a, api, state, actions) {
  const view = (state.tree ??= { query: "", status: "all", folded: new Set() });
  root.classList.add("pjt");
  root.innerHTML = `<div class="pjt-head"><span role="status"></span><button title="Expand all branches">Expand</button><button title="Collapse all branches">Collapse</button></div><div class="pjt-list" role="group" aria-label="Task hierarchy · arrows to navigate and expand, Enter to inspect"></div><div class="pjt-footer"><input type="search" placeholder="Filter or open #…" title="Titles, blockers or #number for a branch" aria-label="Filter by title or open task number" maxlength="200" autocomplete="off"><select aria-label="Task status"><option value="all">All</option><option value="open">Open</option><option value="blocked">Blocked</option><option value="ready">Ready</option><option value="draft">Draft</option><option value="closed">Closed</option></select></div>`;
  const [head, list, footer] = root.children,
    [count, expand, collapse] = head.children,
    [input, status] = footer.children;
  input.value = view.query;
  status.value = view.status;
  let data = index([]),
    result;
  const locate = (id) => list.querySelector(`[data-id="${id}"]`);
  function toggle(id) {
    if (view.folded.has(id)) view.folded.delete(id);
    else view.folded.add(id);
    draw();
    locate(id)?.lastChild.focus({ preventScroll: true });
  }
  function draw() {
    result = outline(data, view.query.trim(), view.status, view.folded);
    status.disabled = !!result.id;
    status.title = result.id ? "Task number shows all statuses in that branch" : "Filter tasks by status";
    status.value = result.id ? "all" : view.status;
    const nodes = result.rows.map((item) => entry(item, toggle, actions.open));
    count.textContent = `${result.count} ${result.count === 1 ? "task" : "tasks"}`;
    if (!nodes.length) {
      if (result.id) nodes.push(button(`Open task #${result.id}…`, () => actions.open({ id: result.id }), "pjt-go"));
      else nodes.push(el("p", "pjt-none", data.tasks.length ? "No matching tasks" : "No tasks in this index"));
    }
    list.replaceChildren(...nodes);
    mark(state.selectedId);
  }
  function mark(id) {
    const selected = locate(id);
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    selected?.setAttribute("aria-current", "true");
    const target = selected?.lastChild ?? list.querySelector(".pjt-open");
    list.querySelector('[tabindex="0"]')?.setAttribute("tabindex", "-1");
    if (target) target.tabIndex = 0;
  }
  function filter() {
    view.query = input.value;
    if (!status.disabled) view.status = status.value;
    view.folded.clear();
    draw();
    list.scrollTop = 0;
    if (result.id) locate(result.id)?.scrollIntoView({ block: "nearest" });
  }
  input.oninput = status.onchange = filter;
  input.onkeydown = (e) => {
    if (e.isComposing || !result) return;
    const first = result.rows.find((r) => !r.context);
    if (e.key === "ArrowDown") list.querySelector("button.pjt-open,button.pjt-go")?.focus();
    if (e.key === "Enter" && result.id) actions.open(data.byId.get(result.id) ?? { id: result.id });
    else if (e.key === "Enter" && first) actions.open(first.task);
  };
  expand.onclick = () => {
    view.folded.clear();
    draw();
  };
  collapse.onclick = () => {
    view.folded = new Set(data.tasks.filter((t) => t.childCount).map((t) => t.id));
    draw();
  };
  list.onkeydown = (e) => {
    const row = e.target.closest(".pjt-row");
    if (!row || e.altKey || e.metaKey || e.ctrlKey) return;
    keyboard(
      e,
      row,
      result.rows.find((r) => r.task.id === Number(row?.dataset.id)),
      toggle,
    );
  };
  list.onfocusin = (e) => {
    if (e.target.matches(".pjt-open")) {
      list.querySelector('[tabindex="0"]')?.setAttribute("tabindex", "-1");
      e.target.tabIndex = 0;
    }
  };
  return {
    update({ tasks }) {
      data = index(tasks);
      draw();
    },
    search() {
      input.focus();
      input.select();
    },
    select(task) {
      if (!locate(task.id)) {
        for (let t = task; t && view.folded.size; t = data.byId.get(t.parentId)) {
          if (t.parentId == null) break;
          view.folded.delete(t.parentId);
        }
        draw();
        if (!locate(task.id)) {
          input.value = view.query = "";
          status.value = view.status = "all";
          draw();
        }
      }
      mark(task.id);
      locate(task.id)?.scrollIntoView({ block: "nearest" });
    },
  };
}
