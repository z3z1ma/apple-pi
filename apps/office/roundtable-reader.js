import { el, btn } from "./roundtable-ui.js";
import { renderQuotes } from "./marginalia.js";
import "./roundtable-reader.css";

const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const limit = 3000;
const hint = "Select words in a message to quote them.";
const action = (label, fn) => btn(label, fn, "rt-x-action");

function source(ref, label, notify) {
  if (!window.applePi?.open) return el("code", "", ref);
  const button = action(`${label} ↗`, async () => {
    try {
      await window.applePi.open(ref);
    } catch {
      notify(`Could not open ${ref}.`);
    }
  });
  button.title = `Open original · ${ref}`;
  return button;
}

function person(p) {
  const name = el("bdi", "", p.name);
  name.title = `${p.name} · ${p.id}`;
  return name;
}

function byline(m, select) {
  const head = el("header", "rt-x-line");
  const author = btn("", () => select(m), "rt-x-author");
  author.title = `Trace message #${m.id} at the table`;
  author.append(person(m.from));
  if (m.from.type === "human") author.append(el("small", "", "Human"));
  const routes = el("span", "rt-x-to");
  for (const p of m.to) {
    if (routes.childNodes.length) routes.append(", ");
    routes.append(person(p));
    if (p.reason === "responder") routes.append(" (responder)");
  }
  if (m.others) routes.append(el("small", "", ` +${m.others} other ${m.others === 1 ? "route" : "routes"}`));
  const time = el("time", "", stamp.format(new Date(m.at)));
  time.dateTime = time.title = m.at;
  head.append(author, el("span", "rt-x-arrow", "→"), routes, time);
  return head;
}

function details(m, notify) {
  const meta = el("footer", "rt-x-meta");
  meta.append(source(m.ref, `#${m.id}`, notify));
  if (m.request) {
    const here = m.to.some((p) => p.id === m.responderId);
    meta.append(el("strong", "", here ? "Request" : "Request · responder not shown"));
  }
  if (m.answers) meta.append(source(`message:${m.answers}`, `Answers #${m.answers}`, notify));
  if (m.task) meta.append(source(`task:${m.task}`, `Task ${m.task}`, notify));
  if (m.files) meta.append(el("span", "", `${m.files} ${m.files === 1 ? "file" : "files"}`));
  if (m.excerpt) meta.append(el("span", "", "Excerpt · open original for full text"));
  return meta;
}

function matches(m, seat, re) {
  const parties = [m.from, ...m.to];
  if (seat && !parties.some((p) => p.id === seat.id)) return false;
  if (!re || re.test(m.body) || parties.some((p) => re.test(p.name))) return true;
  return re.test(`${m.ref} #${m.id}`) || (m.task && re.test(`task:${m.task} Task ${m.task}`));
}

// Search, expansion and quote ink never substitute a paraphrase for a passage:
// every body is the exact source prefix, even when split by a <mark>.
function print(body, text, hit) {
  if (!hit) {
    body.textContent = text;
    return;
  }
  body.replaceChildren(text.slice(0, hit.index), el("mark", "", hit[0]), text.slice(hit.index + hit[0].length));
}

function prefix(text) {
  const first = text.slice(0, 560).split("\n", 9).join("\n");
  return first.replace(/[\uD800-\uDBFF]$/, "");
}

function passage(m, start, end) {
  return { ref: m.ref, author: m.from.name, start, end, text: m.body.slice(start, end) };
}

function selection(rows) {
  const sel = document.getSelection();
  if (sel?.rangeCount !== 1 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const row = rows.find((r) => r.body.contains(range.commonAncestorContainer));
  if (!row) return null;
  const before = document.createRange();
  before.selectNodeContents(row.body);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  const text = range.toString();
  if (!text.trim() || !row.m.body.startsWith(text, start)) return null;
  return passage(row.m, start, start + text.length);
}

function entry(m, ctx) {
  const node = el("article", "rt-x-row");
  node.setAttribute("aria-label", `Message #${m.id} from ${m.from.name}`);
  const line = byline(m, ctx.api.select);
  const author = line.firstElementChild;
  const body = el("div", "rt-x-text");
  body.dir = "auto";
  const meta = details(m, ctx.notify);
  const hit = ctx.re?.exec(m.body);
  const lead = prefix(m.body);
  const ink = action("", () => ctx.api.open("minutes"));
  const whole = action("Quote all", () => ctx.add(passage(m, 0, m.body.length)));
  const fold = action("", () => {
    if (ctx.expanded.has(m.id)) ctx.expanded.delete(m.id);
    else ctx.expanded.add(m.id);
    compose();
    decorate();
    if (!ctx.expanded.has(m.id)) fold.scrollIntoView({ block: "nearest" });
  });
  let marks;
  function compose() {
    const full = hit || ctx.expanded.has(m.id);
    print(body, full ? m.body : lead, hit);
    whole.hidden = !full && lead.length < m.body.length;
    fold.textContent = full ? "Show less" : "Read more…";
  }
  function decorate() {
    marks?.destroy();
    const text = body.textContent;
    const saved = ctx.quotes().filter((q) => q.ref === m.ref);
    ink.hidden = !saved.length;
    ink.textContent = `${saved.length} in minutes`;
    const shown = saved.filter((q) => text.slice(q.start, q.end) === q.text);
    if (shown.length)
      marks = renderQuotes(
        body,
        shown.map((q) => ({ ...q, quote: q.text })),
        text,
      );
  }
  compose();
  if (!hit && lead.length < m.body.length) meta.prepend(fold);
  if (!m.excerpt && m.body.trim() && m.body.length <= limit) {
    meta.append(whole);
  }
  if (ctx.filtered) meta.append(action("In context", () => ctx.api.reveal(m)));
  meta.append(ink);
  node.append(line, body, meta);
  if (!m.body.trim()) body.replaceWith(el("em", "rt-x-empty-body", "No message text"));
  node.onclick = (e) => {
    if (!e.target.closest("button")) ctx.api.select(m);
  };
  return { m, node, body, author, decorate, destroy: () => marks?.destroy() };
}

function empty(model, filtered, reset, api) {
  const box = el("div", "rt-x-blank");
  if (model.loading) return el("div", "rt-x-blank", "Reading exchanges…");
  if (filtered) {
    box.append(
      el("h3", "", "No matches here"),
      el("p", "", "Search covers loaded text and names only."),
      action("Reset filters", reset),
    );
  } else if (!model.crew.length) {
    box.append(
      el("h3", "", "Whose words belong here?"),
      el("p", "", "Choose seats to read direct exchanges between agents, plus messages people sent to them."),
    );
    if (!model.editing) box.append(btn("Choose seats", () => api.open("crew")));
  } else {
    box.append(
      el("h3", "", "No direct messages here"),
      el("p", "", "This view includes direct routes between seats and from people to seats, not channel posts."),
    );
  }
  return box;
}

function findBar() {
  const bar = el("div", "rt-x-bar");
  const search = el("input", "rt-x-search");
  search.type = "search";
  search.maxLength = 128;
  search.placeholder = "Search loaded text, names, #…";
  search.setAttribute("aria-label", search.placeholder);
  const count = el("span", "rt-x-count");
  count.setAttribute("role", "status");
  const seat = btn("", null, "rt-x-filter");
  const info = el("div", "rt-x-scope", "Newest first · Direct routes shown · Other recipients possible");
  bar.append(search, count, seat, info);
  return { bar, search, count, seat };
}

export function createReader(root, api) {
  const frame = el("div", "rt-x");
  const { bar, search, count, seat } = findBar();
  const list = el("div", "rt-x-list");
  list.tabIndex = 0;
  list.setAttribute("aria-label", "Recorded exchanges");
  const older = btn("Load older", () => api.more(), "rt-x-more");
  const tray = el("div", "rt-x-tray");
  const note = el("span", "", hint);
  note.setAttribute("role", "status");
  const clip = btn("Quote selection", () => add(picked), "rt-x-clip");
  clip.onmousedown = (e) => e.preventDefault();
  clip.disabled = true;
  tray.append(note, clip);
  frame.append(bar, list, tray);
  root.append(frame);
  const expanded = new Set();
  let model,
    picked,
    rows = [];
  function notify(text) {
    note.textContent = text;
  }
  function pick() {
    if (!model?.visible) return;
    const next = selection(rows);
    if (!next && !picked) return;
    picked = next;
    clip.disabled = !next || next.text.length > limit;
    if (!next) return notify(hint);
    if (clip.disabled) return notify("Select a shorter passage (3,000 max).");
    notify(`${next.ref.replace("message:", "#")} · ${next.text.length} selected`);
  }
  function add(quote) {
    if (!quote) return;
    const row = rows.find((r) => r.m.ref === quote.ref);
    if (!row) return;
    api.select(row.m);
    const ok = api.add(quote);
    picked = null;
    clip.disabled = true;
    document.getSelection()?.removeAllRanges();
    notify(ok ? `#${row.m.id} · Added to minutes` : "Already quoted or minutes full (20 max).");
  }
  function trace() {
    for (const row of rows) {
      const selected = row.m.id === model.selected?.id;
      row.node.classList.toggle("rt-x-selected", selected);
      row.author.setAttribute("aria-pressed", String(selected));
    }
  }
  function reset() {
    search.value = "";
    if (model.speaker) api.speaker(null);
    else render();
  }
  function bookmark() {
    const anchor = list.scrollTop > 0 && rows.find((r) => r.node.offsetTop + r.node.offsetHeight > list.scrollTop);
    const offset = anchor ? anchor.node.offsetTop - list.scrollTop : 0;
    return () => {
      const target = anchor && rows.find((r) => r.m.ref === anchor.m.ref);
      list.scrollTop = target ? target.node.offsetTop - offset : 0;
    };
  }
  function filters(filtered) {
    count.textContent = filtered ? `${rows.length} / ${model.messages.length}` : `${rows.length} loaded`;
    seat.hidden = !model.speaker;
    seat.textContent = model.speaker ? `${model.speaker.name} ×` : "";
    seat.title = `Clear seat filter · ${model.speaker?.name}`;
  }
  function render(keepPlace = false) {
    const restore = keepPlace
      ? bookmark()
      : () => {
          list.scrollTop = 0;
        };
    for (const row of rows) row.destroy();
    picked = null;
    clip.disabled = true;
    notify(hint);
    const query = search.value.trim();
    const re = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu") : null;
    const filtered = !!(model.speaker || re);
    const ctx = { api, re, expanded, filtered, add, notify, quotes: () => model.quotes };
    rows = model.messages.filter((m) => matches(m, model.speaker, re)).map((m) => entry(m, ctx));
    filters(filtered);
    list.replaceChildren(...rows.map((r) => r.node));
    if (!rows.length) list.append(empty(model, filtered, reset, api));
    list.append(older);
    for (const row of rows) row.decorate();
    trace();
    restore();
  }
  function reveal(m) {
    if (search.value) {
      search.value = "";
      render();
    }
    const row = rows.find((r) => r.m.ref === m.ref);
    if (!row) return;
    row.author.focus({ preventScroll: true });
    list.scrollTop = row.node.offsetTop;
  }
  function controls() {
    older.hidden = !model.more;
    older.disabled = model.loadingMore || model.loading;
    older.textContent = model.loadingMore ? "Reading…" : "Load older";
    tray.hidden = !model.crew.length;
  }
  // Wait for layout before taking a scroll bookmark if a read finished
  // behind another pane. Compare against the last visible snapshot.
  function suspend() {
    if (model?.visible) {
      model = { ...model, visible: false };
      picked = null;
      clip.disabled = true;
      notify(hint);
    }
  }
  function crewKey(state) {
    return state?.crew.map((p) => p.id).join();
  }
  function show(next) {
    if (!next.visible) return suspend();
    const old = model;
    model = next;
    controls();
    const resetCrew = crewKey(old) !== crewKey(model);
    if (resetCrew) {
      expanded.clear();
      search.value = "";
    }
    const jump = resetCrew || old.speaker?.id !== model.speaker?.id;
    if (jump || old.messages !== model.messages || !rows.length) return render(!jump);
    if (old.quotes !== model.quotes) rows.forEach((row) => row.decorate());
    trace();
  }
  seat.onclick = () => api.speaker(null);
  search.oninput = () => {
    render();
    if (rows.length && !rows.some((r) => r.m.id === model.selected?.id)) api.select(rows[0].m);
  };
  document.addEventListener("selectionchange", pick);
  return {
    show,
    reveal,
    destroy() {
      document.removeEventListener("selectionchange", pick);
      for (const row of rows) row.destroy();
      frame.remove();
    },
  };
}
