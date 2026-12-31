import { allowed, paths } from "./files-project.js";

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
export function button(title, click, text = title) {
  const b = el("button", "", text);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.onclick = click;
  return b;
}
// Search results aren't a revision. Keep bounded pieces of the matching
// lines; file previews verify the actual text before offering a line jump.
function row(root, path) {
  const title = path.split("/").at(-1);
  return { file: { root, path }, title, info: "File", icon: "paper", detail: path };
}
function hit(root, { path, line, text, ranges }) {
  const [start, end] = ranges[0];
  const from = Math.max(0, start - 36),
    to = Math.min(end + 100, text.length);
  return {
    ...row(root, path),
    info: `Line ${line}`,
    match: {
      line,
      start,
      end,
      prefix: (from ? "…" : "") + text.slice(from, start).replace(/^[\udc00-\udfff]/, ""),
      value: text.slice(start, end),
      suffix: text.slice(end, to).replace(/[\ud800-\udbff]$/, "") + (to < text.length ? "…" : ""),
      source: text.length <= 4096 && !text.includes("\r") ? text : null,
    },
  };
}
// A history visit, including a visit during a request, does not run a new
// search. Reload explicitly invalidates the result (or the failed request).
export async function searchTree(root, w) {
  const pending = (w.results ??= runSearch(root, w));
  const { items, partial } = await pending;
  if (pending === w.results) w.partial = partial;
  return items;
}
async function runSearch(root, w) {
  if (w.everywhere === "paths") {
    const names = await paths(root, w.query);
    return { items: names.map((path) => row(root, path)) };
  }
  // The host may also search dotfiles. Never surface or retain those lines
  // or a raw grep diagnostic containing an excluded path.
  let result;
  try {
    result = await window.applePi.api.codebaseGrep({ root, q: w.query });
  } catch {
    throw Error("Text search unavailable. Check that ripgrep is installed or try again.");
  }
  const items = result.matches.filter((m) => allowed(m.path) && m.ranges.length).map((m) => hit(root, m));
  return { items, partial: result.truncated };
}
export function matchLabel(node, item) {
  const m = item.match;
  node.classList.add("fd-hit");
  node.replaceChildren(el("small", "fd-number", m.line), el("code", "fd-snippet"));
  const prefix = el("span", "fd-prefix", m.prefix);
  node.lastChild.append(prefix, el("mark", "", m.value), el("span", "fd-suffix", m.suffix));
  node.title = `${item.detail}:${m.line}\n${m.prefix}${m.value}${m.suffix}`;
  node.setAttribute("aria-label", node.title);
}
function offset(body, m) {
  let pos = 0;
  for (let i = 1; i < m.line; i++) {
    const end = body.indexOf("\n", pos);
    if (end < 0) return;
    pos = end + 1;
  }
  const end = body.indexOf("\n", pos);
  const line = body.slice(pos, end < 0 ? body.length : end).replace(/\r$/, "");
  if (m.source === line && line.slice(m.start, m.end) === m.value) return pos + m.start;
}
export function markMatch(pane, w, status) {
  const m = w.item.match,
    card = w.snapshot;
  const index = /\r(?!\n)/.test(card.body) ? undefined : offset(card.body, m);
  if (index == null) {
    const msg =
      m.source == null
        ? "Can’t verify this result. Find the text in this preview."
        : "Search line changed or unavailable. Run the search again.";
    pane.querySelector("pre").before(el("div", "fd-warning", msg));
    status.textContent = "No line jump · current file";
    return;
  }
  const mark = el("mark", "", m.value);
  pane.querySelector("pre").replaceChildren(card.body.slice(0, index), mark, card.body.slice(index + m.value.length));
  fileTarget(pane, m.line);
  status.textContent = `Line ${m.line} · ${w.at + 1} of ${w.siblings.length} results`;
}
export function fileTarget(pane, line) {
  const b = pane.querySelector(".fd-files");
  if (!b) return;
  b.dataset.line = line || "";
  b.textContent = line ? `Files :${line}` : "Files";
  b.title = line ? `Read line ${line} in Files` : "Read in Files";
  b.setAttribute("aria-label", b.title);
}
const limit = 24;
const pathOf = ({ root, path }) => `file:${root}/${path}`;
function queueRow({ file, match }) {
  const ref = pathOf(file);
  if (match?.source != null) return { ref, line: match.line, sourceLine: match.source };
  return ref;
}
// A selection spans folders, not revisions. Hand off the exact paths the
// person chose. Only Files reads them, lazily as the person moves through.
function selectionBar(state, navigate, api, changed) {
  const picks = state.picks;
  const tray = el("div", "fd-tools fd-tray private-surface");
  const chosen = button("Show selected paths", () => navigate({ key: "project", picked: true }));
  const clear = button(
    "Clear selection",
    () => {
      picks.clear();
      changed();
    },
    "Clear",
  );
  const review = button(
    "Queue selected paths in Files for review",
    () => api.reviewFiles([...picks.values()].map(queueRow)),
    "Review in Files",
  );
  tray.append(chosen, clear, review);
  function sync() {
    tray.hidden = !picks.size;
    chosen.textContent = `${picks.size} selected ›`;
  }
  sync();
  return { tray, sync };
}
function scopeControls(search, submit, draw, current) {
  const scope = el("div", "fd-scope");
  const paths = button("Search all project paths (Return)", () => submit("paths"), "Paths ↵");
  const text = button("Search all project text (Shift-Return, smart case)", () => submit("text"), "Text ⇧↵");
  const refine = el("input");
  refine.type = "search";
  refine.placeholder = "Filter paths";
  refine.setAttribute("aria-label", "Filter result paths");
  refine.oninput = () => {
    current().filter = refine.value;
    draw();
  };
  const caption = el("span", "", "Project:");
  scope.append(caption, paths, text, refine);
  function sync(w) {
    scope.hidden = w.key !== "project" || !!w.item;
    const ready = !!search.value.trim();
    scope.classList.toggle("fd-dirty", !!w.everywhere && search.value.trim() !== w.query);
    paths.disabled = text.disabled = !ready;
    paths.setAttribute("aria-pressed", w.everywhere === "paths");
    text.setAttribute("aria-pressed", w.everywhere === "text");
    refine.hidden = !w.everywhere;
    if (refine.value !== (w.filter || "")) refine.value = w.filter || "";
  }
  return { scope, sync };
}
function resultHeader(check, item, api) {
  const { title, file } = item;
  check.classList.add("fd-result-head");
  check.innerHTML = api.icon("paper");
  check.prepend(el("span", "fd-tick", "✓"));
  check.append(el("span", "fd-name", title), el("small", "fd-parent", file.path.split("/").slice(0, -1).join("/")));
  check.title = `${file.path} · Select for review · ⌘-click a line to start there`;
}
export function projectBar({ state, api, navigate, draw, search, current, submit, pane, status }) {
  const { picks } = state;
  const { tray, sync } = selectionBar(state, navigate, api, changed);
  const controls = scopeControls(search, submit, draw, current);
  const { scope } = controls;
  const matched = new WeakMap();
  let visible = [],
    anchor = null;
  const fullMessage = "Selection full · 24 files per review";
  let previous;
  const all = button("Select visible files", () => choose(visible, true), "Select all");
  scope.append(all);
  function changed() {
    sync();
    if (status.textContent === fullMessage) status.textContent = previous;
    if (current().picked && !current().item) return draw();
    finish();
  }
  function choose(items, add) {
    let full = false;
    for (const item of items) {
      if (!item.file) continue;
      const ref = pathOf(item.file);
      if (!add) picks.delete(ref);
      else if (picks.has(ref)) continue;
      else if (picks.size < limit) picks.set(ref, item);
      else full = true;
    }
    changed();
    if (full) {
      previous = status.textContent;
      status.textContent = fullMessage;
    }
  }
  function toggle(item, range, specific = false) {
    const ref = pathOf(item.file);
    if (specific && item.match && picks.has(ref) && picks.get(ref) !== item) {
      picks.set(ref, item);
      changed();
      return;
    }
    const i = visible.indexOf(item),
      j = visible.indexOf(anchor);
    const list = range && j !== -1 ? visible.slice(Math.min(i, j), Math.max(i, j) + 1) : [item];
    anchor = item;
    choose(list, !picks.has(ref));
  }
  function showChoice(check) {
    const picked = picks.get(check.dataset.ref);
    check.setAttribute("aria-pressed", !!picked);
    for (const hit of check.parentElement.querySelectorAll(".fd-hit")) {
      hit.classList.toggle("fd-target", picked?.match?.source != null && matched.get(hit) === picked);
    }
  }
  function append(item, b) {
    if (!item.file) return pane.append(b);
    if (item.match) matched.set(b, item);
    const ref = pathOf(item.file);
    const prior = pane.lastElementChild;
    if (item.match && prior?.firstElementChild?.dataset.ref === ref) {
      prior.append(b);
      return;
    }
    const wrapper = el("div", "fd-pickable");
    const check = button(`Select ${item.file.path}`, (e) => toggle(item, e.shiftKey), "✓");
    check.className = "fd-check";
    check.title = "Toggle selection · Shift-click for a range";
    check.dataset.ref = ref;
    if (item.match) {
      resultHeader(check, item, api);
      wrapper.append(check, b);
    } else wrapper.append(b, check);
    pane.append(wrapper);
  }
  function finish() {
    for (const check of pane.querySelectorAll(".fd-check")) showChoice(check);
  }
  function setup(w) {
    controls.sync(w);
    all.disabled = true;
    visible = [];
    anchor = null;
  }
  function update(w, items) {
    controls.sync(w);
    visible = items;
    const count = new Set(items.filter((x) => x.file).map((x) => x.file.path)).size;
    all.textContent = count > limit ? "First 24" : "Select all";
    all.disabled = !count;
    all.hidden = !!w.picked;
  }
  return { tray, scope, setup, update, append, finish, toggle, select: () => all.click() };
}
export function pickedRows(state) {
  return [...state.picks.values()].map((item) => (item.match ? item : row(item.file.root, item.file.path)));
}
