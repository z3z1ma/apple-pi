import "./deliberation.css";
import { compare } from "./deliberation-compare.js";
import { createBrief } from "./deliberation-brief.js";
import { rehearsals } from "./deliberation-rehearsal.js";
import { listDecisions, pageSize, readDecision } from "./deliberation-data.js";
import { button, node, sheet, status } from "./deliberation-sheet.js";

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const line = (...parts) => parts.filter(Boolean).join(" · ");
function entry(row, choose) {
  const b = button("", () => choose(row.id), "entry");
  b.dataset.id = row.id;
  b.dataset.status = row.status;
  b.title = row.title;
  const top = node("div", "folio-no", `#${row.id} · ${status[row.status]}`);
  top.append(node("time", null, day.format(new Date(row.createdAt))));
  b.append(
    top,
    node("strong", null, row.title),
    node(
      "span",
      null,
      line(
        row.requester,
        row.revision > 1 && `Rev ${row.revision}`,
        row.contributionCount &&
          `${row.contributionCount} ${row.contributionCount === 1 ? "contribution" : "contributions"}`,
      ),
    ),
  );
  return b;
}
function native(ref, label) {
  if (!window.applePi?.open) return node("span", null, ref);
  const b = button(`${label} ↗`, () => window.applePi.open(ref), "source");
  b.title = `Open ${ref} in Apple Pi`;
  return b;
}
function message(text, retry) {
  const box = node("div", "message");
  box.role = "status";
  box.append(node("p", null, text));
  if (retry) box.append(button("Retry", retry));
  return box;
}
function titlebar(close, browse, reload) {
  const bar = node("div", "binding");
  const emblem = node("div", "emblem");
  emblem.setAttribute("aria-hidden", "true");
  const exit = button("×", close, "exit");
  exit.setAttribute("aria-label", "Close decision table");
  bar.append(
    emblem,
    node("strong", null, "Decision table"),
    button("Refresh", reload),
    button("Index", browse, "index-key"),
    exit,
  );
  return bar;
}
function chapters(r, article) {
  const menu = node("select", "chapters");
  menu.setAttribute("aria-label", "Jump to a section");
  menu.add(new Option("Jump to…", ""));
  const parts = [
    ["header", "Top"],
    [".answered", "Answer"],
    [".proposal", "Proposal"],
    [".proposal .citations", "Evidence"],
    [".advice", `Advice · ${r.advice.length}${r.moreAdvice ? "+" : ""}`],
    [".history", "History"],
    [".report", `Reports · ${r.updates.length}${r.moreUpdates ? "+" : ""}`],
  ];
  for (const [selector, label] of parts) if (article.querySelector(selector)) menu.add(new Option(label, selector));
  menu.onchange = () => {
    if (!menu.value) return;
    const target = article.querySelector(menu.value);
    menu.selectedIndex = 0;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  };
  return menu;
}
function ribbon(r, article, tools) {
  const bar = node("nav", "ribbon");
  bar.setAttribute("aria-label", "Read and explore this revision");
  const ref = `decision:${r.id}@${r.revision}`;
  const address = node("code", null, ref);
  const clock = node("span", "asof", `Read at ${new Date().toLocaleTimeString()}`);
  const links = node("div", "anchors");
  links.append(address, clock, chapters(r, article), native(ref, "Open source"));
  const actions = node("div", "methods");
  const prepare = () => tools.trials.summary(r);
  const notes = tools.brief.button(r, article, prepare);
  if (r.currentRevision > 1) {
    const compareKey = button("Compare", () => tools.differences.open(r), "compare-key");
    compareKey.title = "Compare revisions and advice";
    actions.append(compareKey);
  }
  if (r.spec.fields?.length) {
    const tryKey = button("Try A/B", () => tools.trials.open(r, () => notes.click()), "trial-key");
    tryKey.title = "Explore two private alternatives without answering";
    actions.append(tryKey);
  }
  actions.append(notes);
  const margin = node("span", "annotation-hint", "Select text for your notebook");
  actions.append(margin);
  bar.append(links, actions);
  return bar;
}

// Read two exact revisions anew. Closing the dialog, changing either end
// or moving to another record invalidates all in-flight comparison reads.
function revisionPair(root) {
  const dialog = node("dialog", "differences");
  dialog.setAttribute("aria-label", "Compare revisions");
  const body = node("div", "comparison-body");
  const header = node("div", "pair-tools");
  dialog.append(header, body);
  root.append(dialog);
  let generation = 0;
  function dispose() {
    ++generation;
    body.replaceChildren();
    header.replaceChildren();
  }
  function close() {
    dialog.close();
    dispose();
  }
  dialog.onclose = () => {
    if (!dialog.open) dispose();
  };
  function picker(r, initial, label) {
    const box = node("label", null, label);
    const menu = node(r.moreRevisions ? "input" : "select");
    if (r.moreRevisions) {
      menu.type = "number";
      menu.min = "1";
      menu.max = String(r.currentRevision);
    } else for (const { revision } of r.revisions) menu.add(new Option(String(revision), revision));
    menu.value = String(initial);
    box.append(menu);
    return { menu, box };
  }
  function open(r) {
    const newest = r.revision === r.currentRevision;
    const before = picker(r, newest ? r.revision - 1 : r.revision, "From");
    const after = picker(r, r.currentRevision, "To");
    async function update() {
      const version = ++generation;
      const left = Number(before.menu.value),
        right = Number(after.menu.value);
      if (!(left > 0 && right > left && right <= r.currentRevision)) {
        body.replaceChildren(message(`Choose an earlier and a later revision, from 1 to ${r.currentRevision}.`));
        return;
      }
      body.replaceChildren(message("Reading both revisions…"));
      try {
        const pair = await Promise.all([readDecision(r.id, left), readDecision(r.id, right)]);
        if (version === generation && dialog.open) body.replaceChildren(compare(...pair));
      } catch {
        if (version === generation) body.replaceChildren(message("Could not compare these revisions.", update));
      }
    }
    header.replaceChildren(
      node("strong", null, `Decision #${r.id}`),
      before.box,
      node("span", null, "→"),
      after.box,
      button("Back", close),
    );
    before.menu.onchange = after.menu.onchange = update;
    dialog.showModal();
    void update();
  }
  return { open, close };
}

function controls(refresh) {
  const box = node("div", "filters");
  const search = node("input");
  search.type = "search";
  search.maxLength = 500;
  search.placeholder = "Title, requester or #";
  search.setAttribute("aria-label", "Search by title, requester or decision number");
  search.oninput = () => refresh(180);
  const filter = node("select");
  filter.setAttribute("aria-label", "Decision status");
  for (const [key, label] of Object.entries({ all: "All", ...status, cancelled: "Closed" }))
    filter.add(new Option(label, key));
  filter.onchange = () => refresh(0);
  box.append(search, filter);
  return { box, search, filter };
}
function pages(offset, count, more, move) {
  const nav = node("nav", "pages");
  nav.setAttribute("aria-label", "Index pages");
  const prev = button("←", () => move(Math.max(0, offset - pageSize)));
  const next = button("→", () => move(offset + count));
  prev.setAttribute("aria-label", "Previous page");
  next.setAttribute("aria-label", "Next page");
  prev.disabled = offset === 0;
  next.disabled = !more;
  if (more || offset) nav.append(prev, node("span", null, count ? `${offset + 1}–${offset + count}` : "End"), next);
  return nav;
}

export function deliberation(root, api) {
  const frame = node("div", "register");
  const index = node("section", "index"),
    list = node("div", "list"),
    detail = node("div", "detail");
  const { box, search, filter } = controls((delay) => loadIndex(0, delay));
  const bar = titlebar(api.close, browse, refresh);
  frame.append(bar, index, detail);
  index.append(box, list);
  root.append(frame);
  const tools = { brief: createBrief(api), trials: rehearsals(root), differences: revisionPair(root) };
  function dismiss() {
    for (const tool of Object.values(tools)) tool.close();
  }
  let selected,
    revision,
    timer,
    bookmark,
    offset = 0,
    indexVersion = 0,
    detailVersion = 0;
  function mark() {
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const current = [...list.children].find((b) => Number(b.dataset.id) === selected);
    current?.setAttribute("aria-current", "true");
    return current;
  }
  function browse() {
    frame.classList.add("browsing");
    (mark() ?? search).focus();
  }
  function loadIndex(start, delay = 0, selectFirst = false) {
    clearTimeout(timer);
    const version = ++indexVersion;
    offset = start;
    list.replaceChildren(message("Reading index…"));
    index.querySelector("nav")?.remove();
    timer = setTimeout(async () => {
      try {
        const { rows, more } = await listDecisions(search.value, filter.value, start);
        if (indexVersion !== version) return;
        showIndex(rows, more);
        if (selectFirst && document.activeElement === search) list.querySelector(".entry")?.click();
      } catch {
        if (version !== indexVersion) return;
        const notice = message(
          window.applePi?.sql ? "Could not read the index." : "Open Office in Apple Pi to read decisions.",
          refresh,
        );
        list.replaceChildren(notice);
        if (!selected) detail.replaceChildren(message("Decision index unavailable."));
      }
    }, delay);
  }
  function showIndex(rows, more) {
    list.replaceChildren(...rows.map((r) => entry(r, read)));
    list.scrollTop = 0;
    index.append(pages(offset, rows.length, more, loadIndex));
    if (!rows.length) {
      list.append(message(search.value || filter.value !== "all" ? "No matching decisions." : "No decisions here."));
      if (!selected) detail.replaceChildren(message("No decision selected."));
      return;
    }
    if (!selected) read(rows[0].id, undefined, false);
    else mark()?.scrollIntoView({ block: "nearest" });
  }
  // Remember position, not private content. Re-read the exact record when
  // returning and show a new revision or answer from the beginning.
  function remember() {
    const page = detail.querySelector("article");
    if (page)
      bookmark = { key: page.dataset.key, scroll: page.scrollTop, expanded: page.querySelector("details")?.open };
  }
  function mount(r, focus) {
    const article = sheet(r, (next) => read(r.id, next));
    article.dataset.key = `${r.id}@${r.revision}/${r.currentRevision}/${r.status}`;
    detail.replaceChildren(ribbon(r, article, tools), article);
    if (!focus && bookmark?.key === article.dataset.key) {
      const feedback = article.querySelector("details");
      if (feedback) feedback.open = !!bookmark.expanded;
      article.scrollTop = bookmark.scroll;
    }
    if (focus) article.focus({ preventScroll: true });
  }
  async function read(id, rev, focus = true) {
    dismiss();
    const version = ++detailVersion;
    selected = id;
    revision = rev;
    mark();
    frame.classList.remove("browsing");
    detail.replaceChildren(message(`Reading decision #${id}…`));
    try {
      const r = await readDecision(id, rev);
      if (detailVersion !== version) return;
      mount(r, focus);
    } catch {
      if (version !== detailVersion) return;
      const ref = `decision:${id}${rev ? `@${rev}` : ""}`;
      const notice = message(`Could not read ${ref}.`, () => read(id, rev));
      notice.append(native(ref, "Open source"));
      detail.replaceChildren(notice);
    }
  }
  function refresh() {
    remember();
    loadIndex(offset);
    if (selected) read(selected, revision, false);
    else {
      frame.classList.add("browsing");
      detail.replaceChildren(message("Looking for decisions…"));
    }
  }
  search.onkeydown = (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const entry = list.querySelector(".entry");
    if (entry) entry.click();
    else loadIndex(0, 0, true);
  };
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing || e.target.closest("dialog")) return;
    if (e.target === search && search.value) {
      search.value = "";
      loadIndex(0);
    } else if (frame.classList.contains("browsing") && selected) {
      frame.classList.remove("browsing");
      detail.querySelector("article,button")?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return (on, id, rev) => {
    if (!on) {
      dismiss();
      remember();
    }
    root.hidden = !on;
    if (!on) {
      ++indexVersion;
      ++detailVersion;
      clearTimeout(timer);
      list.replaceChildren();
      detail.replaceChildren();
      return;
    }
    if (id != null) {
      bookmark = null;
      selected = id;
      revision = rev;
      offset = 0;
      filter.value = "all";
      search.value = `#${id}`;
    }
    refresh();
  };
}
