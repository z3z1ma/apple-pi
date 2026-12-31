import { el, button } from "./panes.js";
import "./mail-list.css";

const mailboxes = {
  all: "All Mail",
  thread: "Threads",
  work: "Returns",
  decision: "Decisions",
  pending: "Pending",
  flagged: "Flagged",
};
const stamps = {
  all: `<path d="M1 10 4 3h12l3 7v6H1Z"/><path fill="#36485e" d="M3 10 5 5h10l2 5h-4l-1 2H8l-1-2Z"/><path fill="#fff" stroke="#a2afba" d="M5 2h10v6H5z"/><path fill="none" stroke="#8fa2b6" d="M7 4h6M7 6h4"/>`,
  thread: `<path d="M6 9c0-6 13-6 13 0v2q0 3-3 4l1 3-5-2q-6 0-6-5Z"/><path fill="#e5f7ff" d="M1 7c0-7 14-7 14 0q0 5-7 5l-5 3 1-4Q1 10 1 7Z"/><path stroke="none" fill="#446d9b" d="M4 6h2v2H4zm3 0h2v2H7zm3 0h2v2h-2z"/>`,
  work: `<path d="M2 5h16v11H2zM7 5V3h6v2"/><path fill="#fff" fill-opacity=".35" d="M2 5h16v4l-8 2-8-2Z"/><path fill="#fff9ce" d="M9 9h2v3H9z"/>`,
  decision: `<path d="M3 2h14v13h-6l-5 3v-3H3Z"/><path stroke="#fff" stroke-width="2" d="m6 8 3 3 5-6" fill="none"/>`,
  pending: `<circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="6" fill="#fff9eb"/><path fill="none" stroke-width="1.6" d="M10 6v4l3 2"/>`,
  flagged: `<path stroke-width="1.6" d="M4 18V2"/><path d="M4 3c5-4 8 4 14 0v8c-6 4-9-4-14 0Z"/>`,
};
function stamp(kind) {
  const icon = el("span", `ml-stamp ml-${kind}`);
  icon.innerHTML = `<svg aria-hidden="true" viewBox="0 0 20 20" stroke-linejoin="round" stroke-linecap="round">${stamps[kind]}</svg>`;
  return icon;
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const recent = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const older = new Intl.DateTimeFormat(undefined, { year: "2-digit", month: "numeric", day: "numeric" });
function dateLabel(at, now) {
  const when = new Date(at);
  if (!Number.isFinite(when.getTime())) return el("span", "");
  const date = when.getFullYear() === now.getFullYear() ? recent : older;
  const formatter = when.toDateString() === now.toDateString() ? clock : date;
  const time = el("time", "", formatter.format(when));
  time.dateTime = at;
  time.title = when.toLocaleString();
  return time;
}

function row(item, flagged, open, toggle, now) {
  const entry = el("div", "ml-row");
  const show = button("", () => open(item), "ml-open");
  const flag = button("", () => toggle(item), "ml-flag");
  flag.append(stamp("flagged"));
  flag.title = `${flagged ? "Remove flag" : "Flag in this Space"} (F) · This session only`;
  flag.setAttribute("aria-label", `Flag ${item.title} for this session`);
  flag.setAttribute("aria-pressed", String(flagged));
  const top = el("span", "ml-line"),
    subject = el("span", "ml-line");
  top.append(el("bdi", "ml-name", item.name), dateLabel(item.at, now));
  subject.append(el("bdi", "ml-subject", item.title));
  if (item.kind !== "thread") {
    const status = el("span", "ml-status", item.status);
    status.dataset.status = item.status;
    subject.append(status);
  }
  const mark = stamp(item.kind);
  mark.setAttribute("aria-label", mailboxes[item.kind]);
  mark.setAttribute("role", "img");
  show.append(mark, top, subject, el("bdi", "ml-preview", item.preview));
  show.title = `${mailboxes[item.kind]} · ${item.name}\n${item.title}\n${item.ref}`;
  show.setAttribute("aria-keyshortcuts", "F");
  show.tabIndex = flag.tabIndex = -1;
  entry.append(show, flag);
  return entry;
}

function folders(side, picker, change) {
  const buttons = new Map();
  for (const [kind, name] of Object.entries(mailboxes)) {
    if (kind === "all") side.append(el("strong", "", "Mailboxes"));
    if (kind === "pending") side.append(el("strong", "", "Smart Mailboxes"));
    const box = button("", () => change(kind));
    box.append(stamp(kind), el("span", "ml-label", name), el("span", "ml-count"));
    buttons.set(kind, box);
    side.append(box);
    picker.add(new Option(name, kind));
  }
  picker.onchange = () => change(picker.value);
  return (current, counts) => {
    picker.value = current;
    for (const [key, box] of buttons) {
      box.setAttribute("aria-pressed", String(key === current));
      box.lastChild.textContent = String(counts[key]);
    }
    for (const option of picker.options) option.text = `${mailboxes[option.value]} (${counts[option.value]})`;
  };
}

// Keep a deep hit visible even when only two lines fit. Search never
// rewrites the source, interprets a pattern or interpolates item HTML.
function excerpt(node, item, terms) {
  for (const text of [item.preview, item.title, item.ref]) {
    const lower = text.toLowerCase();
    if (text.length !== lower.length) continue;
    const term = terms.find((word) => lower.includes(word));
    if (!term) continue;
    const at = lower.indexOf(term);
    if (text === item.title && at < 20) break;
    const before = at > 16 ? "…" + text.slice(at - 12, at).replace(/^[\uDC00-\uDFFF]/, "") : text.slice(0, at);
    const end = at + term.length;
    node.replaceChildren(before, el("mark", "", text.slice(at, end)), text.slice(end));
    return;
  }
  if (node.firstElementChild) node.textContent = item.preview;
}

function agentOptions(names) {
  const ordered = [...names].sort((a, b) => a[1].localeCompare(b[1]));
  return ordered.map(([id, name], i) => {
    const shared = ordered[i - 1]?.[1] === name || ordered[i + 1]?.[1] === name;
    return new Option(shared ? `${name} · ${id.slice(0, 8)}` : name, id);
  });
}

function agents(select, items, a, current) {
  const names = new Map();
  for (const item of items) if (item.agentId && !names.has(item.agentId)) names.set(item.agentId, item.name);
  names.delete(a.id);
  const options = [new Option("All agents", ""), new Option(`This Desk · ${a.name}`, a.id)];
  options.push(...agentOptions(names));
  if (current && current !== a.id && !names.has(current)) options.push(new Option("Outside index", current));
  select.replaceChildren(...options);
  select.value = current;
}

// Counts reflect the same search and agent scope as the rows. A flag is
// personal to this Space and session, never a claim about host read state.
function filter(items, view) {
  const counts = { all: 0, thread: 0, work: 0, decision: 0, pending: 0, flagged: 0 };
  const terms = view.query.toLowerCase().trim().split(/\s+/);
  const matches = [];
  for (const item of items) {
    if (view.agent && view.agent !== item.agentId) continue;
    const text = [item.name, item.title, item.preview, item.status, item.ref].join(" ").toLowerCase();
    if (!terms.every((term) => text.includes(term))) continue;
    const boxes = ["all", item.kind];
    if (item.kind === "decision" && item.status === "pending") boxes.push("pending");
    if (view.flags.has(item.id)) boxes.push("flagged");
    for (const key of boxes) counts[key]++;
    if (boxes.includes(view.folder)) matches.push(item);
  }
  order(matches, view.sort);
  return { counts, matches, terms: terms.filter((t) => t.length > 1) };
}

function order(matches, by) {
  if (by === "old") matches.reverse();
  if (by === "name") matches.sort((a, b) => a.name.localeCompare(b.name));
}

function blank(view, available, reset) {
  const box = el("div", "ml-blank");
  const filtered = view.query || view.agent;
  const title = filtered
    ? "No matches"
    : ({ all: "No mail here", flagged: "No flagged mail", pending: "No pending decisions" }[view.folder] ??
      `No ${mailboxes[view.folder].toLowerCase()} here`);
  box.append(stamp(view.folder), el("b", "", title));
  if (!filtered && view.folder === "flagged")
    box.append(el("span", "", "Use F on a row to flag it in this Space for this session."));
  if (available) box.append(button("Show all mail", reset));
  return box;
}

function controls(root) {
  const panel = el("div", "ml-panel");
  panel.innerHTML = `<nav aria-label="Mailboxes" class="ml-side"></nav>
    <div class="ml-strip"><select aria-label="Mailbox" class="ml-picker"></select>
    <label class="ml-search"><input type="search" aria-label="Search mail index" placeholder="Search Mail" title="Search names, subjects, previews, statuses and references" spellcheck="false" autocomplete="off" maxlength="240"></label></div>
    <div class="ml-filter"><select class="ml-agent" aria-label="Filter by agent"></select>
    <select class="ml-sort" aria-label="Sort mail"><option value="new">Newest</option><option value="old">Oldest</option><option value="name">Name</option></select>
    <span role="status"></span></div>
    <span class="ml-outside" hidden></span>
    <div role="group" aria-label="Mail · arrows to move, Enter to open, F to flag" class="ml-rows"></div>`;
  root.replaceChildren(panel);
  const [side, strip, filters, outside, rows] = panel.children;
  const [agent, sort, count] = filters.children;
  return { side, outside, picker: strip.firstChild, input: strip.querySelector("input"), agent, sort, count, rows };
}

export function mailList(root, a, api, state, actions) {
  const view = (state.list ??= {});
  view.flags ??= new Set();
  view.folder ??= "all";
  view.agent ??= "";
  view.sort ??= "new";
  view.query ??= "";
  const { side, outside, picker, input, agent, sort, count, rows } = controls(root);
  input.value = view.query;
  sort.value = view.sort;
  const display = folders(side, picker, (folder) => {
    view.folder = folder;
    draw();
  });
  const cached = new Map();
  let data = [],
    visible = [],
    cursor = -1;
  function selected() {
    return visible.findIndex((item) => item.id === state.selectedId);
  }
  function step(delta) {
    const i = selected();
    return visible[i < 0 && !delta ? 0 : i + delta] ?? null;
  }
  function clearCursor() {
    for (const child of rows.children[cursor]?.children ?? []) child.tabIndex = -1;
  }
  function move(i, focus) {
    if (!visible[i]) return;
    clearCursor();
    cursor = i;
    const row = rows.children[i];
    for (const child of row.children) child.tabIndex = 0;
    if (focus) row.firstChild.focus();
  }
  function focus() {
    if (!visible.length) return input.focus();
    move(Math.max(0, selected()), true);
  }
  function select(item) {
    rows.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const i = visible.findIndex((x) => x.id === item?.id);
    if (i < 0) return;
    const entry = rows.children[i];
    entry.firstChild.setAttribute("aria-current", "true");
    move(i, false);
    entry.scrollIntoView({ block: "nearest" });
  }
  function reset() {
    view.folder = "all";
    input.value = view.query = "";
    agent.value = view.agent = "";
    draw();
    focus();
  }
  function toggle(item) {
    const flag = view.flags;
    if (flag.has(item.id)) flag.delete(item.id);
    else flag.add(item.id);
    cached.delete(item);
    draw(true);
  }
  function render(matches, terms) {
    const now = new Date();
    const entries = matches.map((item) => {
      if (!cached.has(item)) cached.set(item, row(item, view.flags.has(item.id), actions.open, toggle, now));
      const entry = cached.get(item);
      excerpt(entry.firstChild.lastChild, item, terms);
      return entry;
    });
    if (!entries.length || rows.childElementCount !== entries.length || entries.some((e, i) => rows.children[i] !== e))
      rows.replaceChildren(...entries);
  }
  function showScope() {
    const missing = view.flags.size - data.filter((item) => view.flags.has(item.id)).length;
    outside.hidden = !missing || view.folder !== "flagged";
    outside.textContent = `${missing} ${missing === 1 ? "flag is" : "flags are"} outside this index.`;
    agent.title = agent.selectedOptions[0]?.text ?? "";
  }
  function draw(keep = false) {
    const focused = rows.contains(document.activeElement);
    const at = visible[cursor]?.id;
    const { counts, matches, terms } = filter(data, view);
    showScope();
    display(view.folder, counts);
    visible = matches;
    count.textContent = `${matches.length} ${matches.length === 1 ? "item" : "items"}`;
    rows.querySelector("[aria-current]")?.removeAttribute("aria-current");
    clearCursor();
    render(matches, terms);
    const active = selected();
    if (active >= 0) rows.children[active].firstChild.setAttribute("aria-current", "true");
    restore(keep, focused, at, active);
    actions.status();
  }
  function restore(keep, focused, at, active) {
    if (!keep) rows.scrollTop = 0;
    if (!visible.length) {
      rows.append(blank(view, data.length, reset));
      if (focused) input.focus();
      return;
    }
    const next = visible.findIndex((item) => item.id === at);
    const nearest = next >= 0 ? next : Math.min(cursor, visible.length - 1);
    move(Math.max(0, keep && at ? nearest : active), focused);
  }
  function update({ items }) {
    cached.clear();
    data = items;
    agents(agent, items, a, view.agent);
    draw(true);
  }
  input.oninput = () => {
    view.query = input.value;
    draw();
  };
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && input.value) {
      e.preventDefault();
      input.value = view.query = "";
      draw();
      return;
    }
    if (!visible.length) return;
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      move(0, true);
      if (e.key === "Enter") actions.open(visible[0]);
    }
  };
  agent.onchange = () => {
    view.agent = agent.value;
    draw();
  };
  sort.onchange = () => {
    view.sort = sort.value;
    draw();
  };
  rows.onfocusin = (e) => {
    const entry = e.target.closest(".ml-row");
    if (entry) move([...rows.children].indexOf(entry), false);
  };
  rows.onkeydown = (e) => {
    if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey || !visible.length) return;
    const end = visible.length - 1;
    const destinations = { Home: 0, End: end, ArrowDown: cursor + 1, ArrowUp: cursor - 1 };
    if (Object.hasOwn(destinations, e.key)) {
      e.preventDefault();
      move(Math.max(0, Math.min(end, destinations[e.key])), true);
    } else if (e.key.toLowerCase() === "f") {
      e.preventDefault();
      if (!e.repeat) toggle(visible[cursor]);
    }
  };
  function search() {
    input.focus();
    input.select();
  }
  const first = (kind) => visible.find((item) => item.kind === kind);
  return { first, focus, step, search, select, update };
}
