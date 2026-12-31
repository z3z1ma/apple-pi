import { addressable } from "./desk-team.js";
import { miniature } from "./directory-art.js";
import { button, el } from "./panes.js";
import "./projects-people.css";

// Same portrait and costume as the office directory; no extra WebGL scene.
export function avatar(person, size = 20, api) {
  const id = person.id || person.agentId || person.name || "?";
  const node = miniature({ id, style: api?.getStyle?.(id) ?? person.style }, size);
  node.className = "crew-portrait";
  node.title = person.name || id;
  return node;
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const calendar = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
function when(at) {
  const date = new Date(at);
  if (!at || !Number.isFinite(+date)) return el("span", "");
  const today = new Date();
  const label = today.toDateString() === date.toDateString() ? clock.format(date) : calendar.format(date);
  const node = el("time", "", label);
  node.dateTime = at;
  node.title = date.toLocaleString();
  node.setAttribute("aria-label", node.title);
  return node;
}
function membership(p) {
  if (p.member) return p.focused ? "Focused here" : "Member";
  return p.leftAt || p.joinedAt ? "Past member" : "In records";
}
function caption(p, a) {
  return [membership(p), p.retired ? "Retired" : p.state, p.id === a.id ? "This desk" : ""].filter(Boolean).join(" · ");
}
function roster(detail) {
  // IDs, not display names or the agent's present focus, link people to records.
  const people = new Map(detail.people.map((p) => [p.id, { person: p, records: [] }]));
  const names = new Set();
  const shared = new Set();
  for (const { name } of detail.people) {
    if (names.has(name)) shared.add(name);
    names.add(name);
  }
  for (const item of detail.changes) people.get(item.agentId)?.records.push(item);
  for (const row of people.values()) {
    row.latest = row.records.find((x) => x.kind === "return");
    row.shared = shared.has(row.person.name);
    row.search = `${row.person.name} ${row.person.id}`.toLowerCase();
  }
  return [...people.values()].sort(
    (x, y) =>
      (Date.parse(y.latest?.at) || 0) - (Date.parse(x.latest?.at) || 0) ||
      Number(y.person.member) - Number(x.person.member) ||
      x.person.name.localeCompare(y.person.name),
  );
}
function record(item, actions) {
  const link = button("", () => actions.change(item), "crew-link");
  const returned = item.kind === "return";
  const title = returned ? `Run ${item.ref.replace(/^run:/, "")}` : item.title;
  const summary = el("span", "crew-summary");
  summary.append(el("bdi", "crew-cut", title));
  if (returned) {
    const outcome = el("span", "crew-outcome", item.status);
    outcome.dataset.outcome = item.status;
    summary.append(outcome);
  }
  summary.append(when(item.at));
  link.append(summary);
  if (returned) {
    link.classList.add("crew-return");
    const preview = item.body?.trim() || item.title;
    link.append(el("bdi", "crew-cut", preview.slice(0, 200)));
  }
  link.title = `Inspect ${item.ref} · ${item.title}\n${item.at}`;
  link.setAttribute("aria-label", `${item.name} · ${item.ref} · ${item.status} · ${item.title}`);
  if (!returned) return link;
  const run = el("div", "crew-run");
  const trace = button("Trace", () => actions.trace(item), "crew-trace");
  trace.title = `Trace recorded state changes from ${item.name} · ${item.ref}`;
  trace.setAttribute("aria-label", trace.title);
  run.append(link, trace);
  return run;
}
function address(p, actions) {
  const line = el("div", "crew-route");
  const id = el("code", "crew-id", p.id);
  id.title = p.id;
  line.append(id);
  if (addressable(p)) {
    const add = button("Address Brief", () => actions.address(p), "crew-add");
    add.title = `Add ${p.name} as a recipient in Shift Brief · Does not send`;
    add.setAttribute("aria-label", add.title);
    line.append(add);
  }
  return line;
}
function details(row, actions) {
  const { person: p, records, latest } = row;
  const box = el("div", "crew-details");
  box.append(address(p, actions));
  const dates = el("div", "crew-dates");
  if (p.joinedAt) dates.append("Joined ", when(p.joinedAt));
  if (p.leftAt) dates.append(dates.childNodes.length ? " · Left " : "Left ", when(p.leftAt));
  if (dates.childNodes.length) box.append(dates);
  for (const item of records) if (item !== latest) box.append(record(item, actions));
  if (!records.length) box.append(el("div", "crew-dates", "No changes in this selection."));
  return box;
}
function personRow(row, ctx) {
  const { person: p, latest } = row;
  const entry = el("div", "crew-entry");
  const open = button("", () => ctx.toggle(p.id), "crew-open");
  const portrait = el("div", "crew-face");
  // Paint only near the viewport. The task navigator can remain hidden for a whole session.
  ctx.portraits.observe(portrait);
  open.append(portrait);
  const name = el("bdi", "crew-cut", p.name);
  const subtitle = el("span", "crew-cut", caption(p, ctx.a));
  if (row.shared) name.append(el("small", "", ` · ${p.id.slice(0, 8)}`));
  open.append(name, subtitle);
  open.title = `${p.name} · ${subtitle.textContent}\n${p.id}`;
  open.dataset.person = p.id;
  entry.append(open);
  if (latest) entry.append(record(latest, ctx.actions));
  function expand(on) {
    open.setAttribute("aria-expanded", String(on));
    entry.classList.toggle("crew-selected", on);
    if (on) entry.append(details(row, ctx.actions));
    else entry.querySelector(".crew-details")?.remove();
  }
  expand(ctx.view.id === p.id);
  return { entry, open, expand, person: p };
}
function frame(root) {
  const panel = el("section", "crew-panel");
  panel.setAttribute("aria-label", "Task participants and contributors");
  panel.innerHTML = `<div class="crew-bar"><label><input type="search" placeholder="Find person or record" aria-label="Search names, IDs, record titles, references and outcomes" autocomplete="off" spellcheck="false" maxlength="180"></label>
    <select aria-label="Show people"><option value="">Everyone</option><option value="returns">With returns</option><option value="members">Members</option></select></div>
    <div class="crew-list"></div><div class="crew-foot" role="status"></div>`;
  const [bar, list, foot] = panel.children;
  root.replaceChildren(panel);
  return { panel, list, foot, input: bar.querySelector("input"), scope: bar.querySelector("select") };
}
// A hit on an older return must open that exact record, not the latest one.
function visible(rows, view) {
  const terms = (view.query || "").trim().toLowerCase().split(/\s+/);
  const results = [];
  for (const row of rows) {
    if (view.scope === "returns" && !row.latest) continue;
    if (view.scope === "members" && !row.person.member) continue;
    const remaining = terms.filter((t) => !row.search.includes(t));
    if (!remaining.length) {
      results.push(row);
      continue;
    }
    const latest = row.records.find((x) => {
      const text = [x.ref, x.status, x.title].join(" ").toLowerCase();
      return remaining.every((t) => text.includes(t));
    });
    if (latest) results.push({ ...row, latest });
  }
  return results;
}
function gallery(list, nodes, api) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !list.contains(target)) continue;
        observer.unobserve(target);
        const row = nodes.get(target.parentElement.dataset.person);
        target.append(avatar(row.person, 36, api));
      }
    },
    { root: list, rootMargin: "200px" },
  );
  return observer;
}
function heading(row, view) {
  if (view.query?.trim()) return "Search results";
  if (row.latest) return "Recent returns";
  return row.person.member ? "Members" : "Also in this task";
}
function keyboard(e, nodes) {
  const b = e.target.closest(".crew-open");
  if (!b || e.metaKey || e.ctrlKey || e.altKey) return;
  const items = [...nodes.values()];
  const index = items.findIndex((x) => x.open === b);
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[e.key];
  if (typeof next === "number") items[next]?.open.focus();
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    if ((e.key === "ArrowRight") !== (b.getAttribute("aria-expanded") === "true")) b.click();
  } else return;
  e.preventDefault();
  e.stopPropagation();
}
export function projectsPeople(root, a, api, state, actions) {
  const view = (state.people ??= {});
  const { panel, list, foot, input, scope } = frame(root);
  const nodes = new Map();
  let rows = [],
    selected,
    ready = false;
  const portraits = gallery(list, nodes, api);
  const ctx = { view, a, portraits, actions, toggle };
  function toggle(id) {
    nodes.get(view.id)?.expand(false);
    view.id = view.id === id ? null : id;
    const item = nodes.get(view.id);
    if (!item) return;
    item.expand(true);
    item.open.scrollIntoView({ block: "nearest" });
  }
  function reset(members = false) {
    view.query = input.value = "";
    view.scope = scope.value = members ? "members" : "";
    render();
    list.scrollTop = 0;
  }
  function render() {
    portraits.disconnect();
    nodes.clear();
    list.replaceChildren();
    const matches = visible(rows, view);
    let group;
    for (const row of matches) {
      const label = heading(row, view);
      if (label !== group) list.append(el("h3", "", label));
      group = label;
      const item = personRow(row, ctx);
      nodes.set(row.person.id, item);
      list.append(item.entry);
    }
    if (!matches.length) {
      const box = el("div", "crew-blank", rows.length ? "No matching people" : "No participants in these records.");
      if (rows.length) box.append(button("Show Everyone", () => reset(), "crew-add"));
      list.append(box);
    }
    const count = matches.length === rows.length ? String(rows.length) : `${matches.length} of ${rows.length}`;
    foot.textContent = `${count} ${rows.length === 1 ? "person" : "people"} · Recent task records`;
  }
  function clear() {
    ready = false;
    rows = [];
    portraits.disconnect();
    nodes.clear();
    selected = null;
    input.disabled = scope.disabled = true;
    input.value = scope.value = "";
    list.replaceChildren(el("div", "crew-blank", "Select a task to see its people."));
    foot.textContent = "";
  }
  function select(t) {
    if (!t) return clear();
    if (selected?.id !== t.id) clear();
    selected = t;
    if (!ready) list.replaceChildren(el("div", "crew-blank", "Loading people…"));
  }
  function focus(id) {
    if (!ready) return;
    view.id = id;
    reset(id === undefined);
    if (id === undefined) {
      scope.focus();
      return;
    }
    const item = nodes.get(id);
    if (!item) {
      foot.textContent = "Not in these task records.";
      return;
    }
    item.open.focus({ preventScroll: true });
    item.open.scrollIntoView({ block: "start" });
  }
  function show(t, detail) {
    select(t);
    if (view.task !== t.id) {
      view.task = t.id;
      view.query = view.scope = "";
      view.id = null;
    }
    rows = roster(detail);
    ready = true;
    input.disabled = scope.disabled = false;
    input.value = view.query || "";
    scope.value = view.scope || "";
    render();
    nodes.get(view.id)?.open.scrollIntoView({ block: "nearest" });
  }
  input.oninput = scope.onchange = () => {
    view.query = input.value;
    view.scope = scope.value;
    render();
    list.scrollTop = 0;
  };
  list.onkeydown = (e) => keyboard(e, nodes);
  clear();
  return {
    show,
    clear,
    select,
    focus,
    update() {},
    search() {
      input.focus();
      input.select();
    },
    destroy() {
      portraits.disconnect();
      panel.remove();
    },
  };
}
