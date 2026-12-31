import "./files.css";
import { review, readingQueue } from "./files-review.js";
import { button, el } from "./panes.js";
import { project, identify, paths, readFile, recorded, digest, titleOf } from "./files-project.js";
import { action, address, commands, comparison, history, reader, sheet, versions, heldCopy } from "./files-reader.js";
const mounted = new Map(),
  desks = new Map();
export function revealFile(a, api, ref, line) {
  api.open("files");
  mounted.get(api.space)?.open(ref, { line });
}
export function revealFiles(a, api, refs) {
  if (!Array.isArray(refs) || !refs.length || refs.length > 24) return;
  api.open("files");
  mounted.get(api.space)?.queue(refs);
}
function desk(key) {
  if (!desks.has(key))
    desks.set(key, {
      recorded: new Map(),
      copies: new Map(),
      positions: new Map(),
      q: "",
      scope: "",
      list: [],
      offset: 0,
      marks: [],
      summary: "",
      queue: [],
    });
  return desks.get(key);
}
function remember(state, card) {
  const copies = state.copies;
  copies.delete(card.ref);
  copies.set(card.ref, card);
  if (copies.size > 24) {
    const key = [...copies.keys()].find((ref) => ref !== state.base?.ref);
    copies.delete(key);
    state.positions.delete(key);
  }
}
function options() {
  const scope = el("select", "");
  scope.setAttribute("aria-label", "File collection");
  for (const [value, label] of [
    ["project", "Project"],
    ["recorded", "Recorded"],
    ["copies", "Opened"],
  ])
    scope.add(new Option(label, value));
  return scope;
}
function browser(state, ctx) {
  const side = el("div", "fi-side"),
    header = el("div", "fi-sidehead");
  const input = el("input", ""),
    scope = options();
  const scroll = el("div", "fi-list"),
    summary = el("div", "fi-summary");
  input.type = "search";
  input.placeholder = "Find a file";
  input.setAttribute("aria-label", "Find a file");
  input.maxLength = 250;
  input.value = state.q;
  const refresh = action("↻", "Refresh references and paths, without reading file contents", ctx.refresh);
  refresh.setAttribute("aria-label", "Refresh files");
  header.append(scope, refresh, input);
  side.append(header, scroll, summary);
  let ticket = 0,
    timer;
  function row(item) {
    const { path, revision, ref } = item;
    const node = button("", () => (state.scope === "recorded" ? ctx.browse(item) : ctx.open(ref)), "fi-entry");
    node.title = ref;
    const pinCount = state.recorded.get(path)?.size;
    const badge = state.scope === "copies" ? digest(revision) : pinCount;
    node.append(sheet(titleOf(path)), address(path));
    if (badge) node.append(el("span", "fi-badge", String(badge)));
    node.setAttribute(
      "aria-current",
      String(state.selected?.path === path && (state.scope !== "copies" || state.selected.ref === ref)),
    );
    return node;
  }
  function draw() {
    const cap =
      state.scope === "recorded"
        ? " · recent records"
        : state.scope === "copies"
          ? " · last 24 in this Space"
          : " · up to 100 matches";
    summary.textContent = `${state.list.length} ${state.list.length === 1 ? "file" : "files"}${cap}`;
    scroll.replaceChildren(...state.list.map(row));
    scroll.scrollTop = state.offset;
    if (!state.list.length) scroll.append(el("p", "fi-tip", state.q ? "No matching files." : empty[state.scope]));
  }
  const empty = {
    project: "Try a more specific path.",
    recorded: "No recent project references here. Choose Project to browse working files.",
    copies: "Opened copies will appear here.",
  };
  function matches(item, query) {
    if (item.ref.toLowerCase().includes(query)) return true;
    if (state.scope !== "recorded") return false;
    return [...state.recorded.get(item.path).keys()].some((ref) => ref.includes(query));
  }
  function local(scope) {
    if (scope === "recorded")
      return [...state.recorded.keys()].map((path) => ({ path, ref: `file:${state.root}/${path}` }));
    return [...state.copies.keys()].reverse().map((ref) => identify(state.root, ref));
  }
  async function search() {
    const turn = ++ticket;
    scope.value = state.scope;
    input.placeholder = state.scope === "project" ? "Find a file" : "Filter path or SHA";
    const q = state.q.trim();
    summary.textContent = "Looking up paths…";
    if (!state.root) return;
    try {
      const items =
        state.scope === "project"
          ? (await paths(state.root, q)).map((path) => ({ path, ref: `file:${state.root}/${path}` }))
          : local(state.scope).filter((item) => matches(item, q.toLowerCase()));
      if (ticket !== turn) return;
      state.list = items;
      draw();
    } catch {
      if (turn !== ticket) return;
      scroll.replaceChildren(el("p", "fi-tip", "Couldn’t load paths. Refresh, or choose Recorded."));
      summary.textContent = "Project paths unavailable";
    }
  }
  scroll.onscroll = () => {
    if (scroll.clientHeight) state.offset = scroll.scrollTop;
  };
  function change() {
    ticket++;
    clearTimeout(timer);
    state.q = input.value;
    state.offset = 0;
    scroll.replaceChildren();
    state.list = [];
    summary.textContent = "Searching…";
    if (state.scope === "project") timer = setTimeout(search, 160);
    else void search();
  }
  input.oninput = change;
  input.onkeydown = (e) => {
    if (e.key === "Enter") scroll.querySelector("button")?.click();
  };
  scope.onchange = () => choose(scope.value);
  function choose(value) {
    scope.value = state.scope = value;
    input.value = "";
    change();
  }
  return {
    side,
    choose,
    search,
    focus() {
      input.focus();
      input.select();
    },
    update() {
      if (state.scope === "copies") void search();
      else draw();
    },
    stop() {
      ticket++;
      clearTimeout(timer);
    },
  };
}
function intro(api, state, ctx) {
  const welcome = el("div", "fi-welcome");
  const glyph = el("div", "fi-glyph");
  glyph.innerHTML = api.icon("files");
  welcome.append(
    glyph,
    el("strong", "", titleOf(state.root)),
    el(
      "p",
      "",
      "Select a project file to read it here. Drag over line numbers to mark passages, then collect excerpts from several files in Review.",
    ),
  );
  if (state.recorded.size && state.scope !== "recorded")
    welcome.append(button("Browse recorded revisions", ctx.showRecorded));
  welcome.append(el("small", "", "Read-only · visible project text up to 128,000 characters"));
  return welcome;
}
function head(state, ctx) {
  const { path, revision } = state.selected;
  const header = el("div", "fi-head");
  const icon = sheet(titleOf(path));
  const card = state.copies.get(state.selected.ref);
  if (card) {
    icon.draggable = true;
    icon.title = "Drag to the Dock";
    icon.ondragstart = (e) => ctx.api.dragCard(e, card);
  }
  const strip = el("div", "fi-version");
  const count = versions(state, path).length;
  const versionsButton = action(
    state.history ? (card ? "Preview" : "Read disk") : `History · ${count}`,
    "Inspect references and opened copies",
    state.history && !card ? ctx.latest : ctx.toggleHistory,
  );
  versionsButton.setAttribute("aria-pressed", String(!!state.history));
  const key = el("code", "", revision ? digest(revision) : "");
  key.title = revision ?? path;
  strip.append(key, versionsButton, action("↻", "Read working copy again", ctx.latest));
  header.append(icon, address(path), strip);
  return header;
}
function errorPanel(message, ctx, item) {
  const box = el("div", "fi-error");
  box.append(el("strong", "", "File not opened"), el("p", "", message));
  if (item) {
    box.append(el("code", "", item.ref));
    if (item.revision) box.append(button("Read working copy", ctx.latest));
  }
  return box;
}
function preview(view, state, ctx, busy, error) {
  view.replaceChildren();
  const item = state.selected;
  if (item) view.append(head(state, ctx));
  if (busy) return view.append(el("p", "fi-tip", busy));
  if (state.history && item) return view.append(history(state, ctx));
  if (error) return view.append(errorPanel(error, ctx, item));
  if (!item) return view.append(intro(ctx.api, state, ctx));
  const card = state.copies.get(item.ref);
  if (!card) return view.append(history(state, ctx));
  if (!state.positions.has(item.ref)) state.positions.set(item.ref, {});
  const position = state.positions.get(item.ref);
  const content = reader(card, position, ctx);
  view.append(content.node, commands(state, card, ctx));
  content.restore();
}
export function files(root, a, api) {
  const state = desk(api.space);
  const main = el("div", "fi-window"),
    bar = el("div", "fi-bar"),
    view = el("div", "fi-view"),
    body = el("div", "fi-body");
  const toggle = action("Files", "Show or hide the file list", () => sidebar(!state.side || !inspector.panel.hidden));
  const projectName = el("strong", "", a.name);
  const note = el("span", "fi-note", "Read-only");
  note.role = "status";
  const reviewButton = action(
    "Review",
    "Collect marked lines and private comments",
    () => showReview(inspector.panel.hidden),
    "fi-review-button",
  );
  bar.append(toggle, projectName, note, reviewButton);
  let ready = false,
    closed = false,
    generation = 0,
    scan = 0,
    busy = "",
    error = "",
    pending;
  const ctx = {
    api,
    open,
    browse,
    latest,
    refresh,
    toggleHistory,
    base,
    showRecorded,
    marks: state.marks,
    annotate,
    showReview,
    update: draw,
    jump,
  };
  const inspector = review(state, ctx);
  inspector.panel.hidden = true;
  const queue = readingQueue(state, ctx);
  ctx.queue = queue.set;
  projectName.before(queue.row);
  const list = browser(state, ctx);
  body.append(list.side, view, inspector.panel);
  main.append(bar, comparison(state, ctx), body);
  root.replaceChildren(main);
  function jump(mark) {
    void open(mark.card.ref, { line: mark.startLine, endLine: mark.endLine });
  }
  function annotate(item) {
    if (!item) return;
    if (!state.marks.includes(item)) {
      item.selected = state.marks.filter((m) => m.selected).length < 8;
      state.marks.push(item);
      draw();
    }
    showReview(true, item);
  }
  function showReview(show, mark) {
    inspector.panel.hidden = !show;
    main.classList.toggle("fi-reviewing", show);
    reviewButton.setAttribute("aria-pressed", String(show));
    toggle.setAttribute("aria-pressed", String(!show && !!state.side));
    if (show) inspector.draw(mark);
  }
  function sidebar(show) {
    showReview(false);
    state.side = show;
    main.classList.toggle("fi-browsing", show);
    toggle.setAttribute("aria-pressed", String(show));
  }
  function showRecorded() {
    sidebar(true);
    list.choose("recorded");
  }

  function draw() {
    reviewButton.textContent = state.marks.length ? `Review · ${state.marks.length}` : "Review";
    main.querySelector(".fi-before").replaceWith(comparison(state, ctx));
    preview(view, state, ctx, busy, error);
  }
  function base(card) {
    state.base = card;
    if (card) sidebar(true);
    draw();
  }
  function latest() {
    void open(`file:${state.root}/${state.selected.path}`);
  }
  function toggleHistory() {
    state.history = !state.history;
    draw();
  }
  function select(item) {
    showReview(false);
    state.selected = item;
    queue.sync(item);
    state.history = false;
    error = "";
    busy = "";
    if (main.clientWidth <= 520) sidebar(false);
    list.update();
  }
  function browse(item) {
    generation++;
    select(item);
    state.history = true;
    draw();
  }
  function reveal(ref, { line: startLine, endLine = startLine, sourceLine }) {
    if (Number.isSafeInteger(startLine) && startLine > 0) {
      const memory = state.positions.get(ref) ?? {};
      memory.jump = { startLine, endLine, sourceLine };
      state.positions.set(ref, memory);
    }
    draw();
  }
  async function open(ref, position = {}) {
    if (!ready) {
      pending = { ref, position };
      return;
    }
    const ticket = ++generation;
    const item = identify(state.root, ref);
    select(item);
    if (!item) {
      error = "Only visible text files inside this agent’s project can be opened here.";
      return draw();
    }
    const held = heldCopy(state, ref);
    if (held) {
      remember(state, held);
      return reveal(ref, position);
    }
    busy = "Reading and checking revision…";
    draw();
    try {
      const card = await readFile(state.root, ref);
      if (closed || ticket !== generation) return;
      remember(state, card);
      select(identify(state.root, card.ref));
      return reveal(card.ref, position);
    } catch (err) {
      if (closed || ticket !== generation) return;
      busy = "";
      error = err.message;
    }
    draw();
  }
  const stale = (token) => closed || scan !== token;
  async function refresh() {
    const token = ++scan;
    note.textContent = "Looking up references…";
    try {
      const dir = await project(a.id);
      if (stale(token)) return;
      if (state.root && state.root !== dir) throw Error("Project changed. Reopen Office to read this project.");
      state.root = dir;
      ready = true;
      projectName.textContent = `${titleOf(dir)} · ${a.name}`;
      projectName.title = dir;
      queue.draw();
      if (pending) {
        void open(pending.ref, pending.position);
        pending = null;
      }
      await refreshIndex(dir, token);
    } catch (err) {
      if (stale(token)) return;
      ready = false;
      error = err.message;
      note.textContent = "Project unavailable";
      sidebar(false);
      draw();
    }
  }
  async function refreshIndex(dir, token) {
    try {
      const records = await recorded(dir);
      if (stale(token)) return;
      state.recorded = records;
      note.textContent = "Read-only";
      note.title = "Up to 200 recent links per direction and 200 citations";
    } catch {
      if (stale(token)) return;
      note.textContent = "References unavailable";
    }
    state.scope ||= state.recorded.size ? "recorded" : "project";
    void list.search();
    if (!state.selected || state.history) draw();
    else view.querySelector(".fi-head")?.replaceWith(head(state, ctx));
  }
  main.onkeydown = (e) => {
    if (e.key === "Escape" && !inspector.panel.hidden) {
      e.preventDefault();
      e.stopPropagation();
      showReview(false);
      reviewButton.focus();
      return;
    }
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "f") return;
    e.preventDefault();
    e.stopPropagation();
    showReview(false);
    const search = view.querySelector("input");
    if (!e.shiftKey && search) {
      search.focus();
      search.select();
    } else {
      sidebar(true);
      list.focus();
    }
  };
  // Going into Split View should leave the reader on the same passage,
  // not replace it with the file list just because the window got narrow.
  let wide = main.clientWidth > 520;
  const resize = new ResizeObserver(() => {
    if (!main.clientWidth) return;
    const now = main.clientWidth > 520;
    if (wide && !now && state.selected && state.side) {
      state.side = false;
      main.classList.remove("fi-browsing");
      toggle.setAttribute("aria-pressed", "false");
    }
    wide = now;
  });
  resize.observe(main);
  sidebar(state.side ?? true);
  mounted.set(api.space, ctx);
  if (state.root) draw();
  else view.append(el("p", "fi-tip", "Opening project…"));
  void refresh();
  return () => {
    closed = true;
    if (mounted.get(api.space) === ctx) mounted.delete(api.space);
    resize.disconnect();
    list.stop();
    main.remove();
  };
}
