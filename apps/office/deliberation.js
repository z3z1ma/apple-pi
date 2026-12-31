import "./deliberation.css";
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
function chapter(bar, article, selector, label) {
  const target = article.querySelector(selector);
  if (!target) return;
  bar.append(
    button(label, () => {
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    }),
  );
}
function ribbon(r, article) {
  const bar = node("nav", "ribbon");
  bar.setAttribute("aria-label", "Decision chapters");
  const ref = `decision:${r.id}@${r.revision}`;
  const address = node("code", null, ref);
  const clock = node("span", "asof", `Read at ${new Date().toLocaleTimeString()}`);
  bar.append(address, clock, native(ref, "Open source"));
  const chapters = node("div", "chapters");
  chapter(chapters, article, "header", "Top");
  chapter(chapters, article, ".proposal", "Proposal");
  chapter(chapters, article, ".proposal .citations", "Evidence");
  chapter(chapters, article, ".advice", `Advice ${r.advice.length}${r.moreAdvice ? "+" : ""}`);
  chapter(chapters, article, ".history", line("History", r.currentRevision > 1 && `${r.currentRevision} revisions`));
  chapter(chapters, article, ".report", `Reports ${r.updates.length}${r.moreUpdates ? "+" : ""}`);
  bar.append(chapters);
  return bar;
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
    detail.replaceChildren(ribbon(r, article), article);
    if (!focus && bookmark?.key === article.dataset.key) {
      const feedback = article.querySelector("details");
      if (feedback) feedback.open = !!bookmark.expanded;
      article.scrollTop = bookmark.scroll;
    }
    if (focus) article.focus({ preventScroll: true });
  }
  async function read(id, rev, focus = true) {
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
    if (e.key !== "Escape" || e.isComposing) return;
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
    if (!on) remember();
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
