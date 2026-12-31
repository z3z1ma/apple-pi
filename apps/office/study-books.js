import "./study-books.css";
import { el, button } from "./panes.js";
import { titles } from "./places.js";
import { captureQuote } from "./marginalia.js";
import { markChanges } from "./paper.js";
import { bookplate } from "./study-art.js";

function action(label, fn, cls, hint) {
  const b = button(label, fn, `stb-${cls}`);
  b.type = "button";
  if (hint) {
    b.title = hint;
    b.setAttribute("aria-label", hint);
  }
  return b;
}
const numeral = ["I", "II"];
function runningHead(card, index, api) {
  const head = el("header", "stb-head");
  const kind = titles[card.kind] || card.kind || "Source";
  const choose = action("", () => api.choose(index), "choose", `Change source ${numeral[index]} · ${kind}`);
  choose.append(el("span", "", kind), " ▾");
  const carry = action(
    "",
    async () => {
      carry.disabled = true;
      try {
        await api.carry(card);
      } finally {
        carry.disabled = false;
        sync();
      }
    },
    "carry",
  );
  function sync() {
    const held = api.getBag().some((c) => c.ref === card.ref);
    carry.textContent = held ? "In bag" : "Carry";
    carry.title = held ? "Put away" : "Carry in bag";
    carry.setAttribute("aria-pressed", String(held));
  }
  head.append(el("span", "stb-ribbon", numeral[index]), choose);
  if (card.versioned) head.append(action("Versions", () => api.compare(card.ref), "versions"));
  head.append(carry);
  if (!card.local && window.applePi?.open)
    head.append(action("↗", () => window.applePi.open(card.ref), "open", `Open original · ${card.ref}`));
  sync();
  return { head, sync };
}
function colophon(card, scroll, api) {
  const foot = el("footer", "stb-foot");
  const ref = el("span", "stb-ref", card.ref);
  ref.title = card.ref;
  const quote = action("Select to quote", take, "quote");
  quote.onmousedown = (e) => e.preventDefault();
  quote.disabled = true;
  let passage;
  function select(hit, unresolved = false) {
    passage = hit;
    quote.disabled = !hit || hit.quote.length > 4000;
    quote.textContent = !hit ? "Select to quote" : quote.disabled ? "Limit: 4,000" : "“ Quote";
    if (unresolved) quote.textContent = "Select in source";
    quote.title = hit
      ? `${hit.start}–${hit.start + hit.quote.length} · ${card.ref}`
      : "Select a passage to quote in your notes";
  }
  function take() {
    if (quote.disabled) return;
    const { quote: text, start } = passage;
    window.getSelection()?.removeAllRanges();
    api.quote({
      text,
      start,
      end: start + text.length,
      ref: card.ref,
      field: card.field,
      title: card.title || card.ref,
    });
  }
  const turn = (dir) => scroll.scrollBy({ top: dir * Math.max(48, scroll.clientHeight - 40) });
  const prev = action("‹", () => turn(-1), "turn", "Previous page");
  const next = action("›", () => turn(1), "turn", "Next page");
  foot.append(ref, quote, prev, next);
  function update() {
    const max = scroll.scrollHeight - scroll.clientHeight;
    prev.disabled = scroll.scrollTop < 1;
    next.disabled = scroll.scrollTop >= max - 1;
    prev.hidden = next.hidden = max <= 1;
    const progress = max > 0 ? `${(100 * scroll.scrollTop) / max}%` : "0%";
    foot.style.setProperty("--stb-progress", progress);
  }
  // Detaching the desk (or swapping the facing paper) resets scrollTop.
  let bookmark = 0;
  scroll.onscroll = () => {
    if (scroll.clientHeight) bookmark = scroll.scrollTop;
    update();
  };
  function restore() {
    scroll.scrollTop = bookmark;
  }
  return { foot, select, take, update, restore };
}
function leaf(card, index, api, focus, nav) {
  const sheet = el("section", "stb-leaf");
  const { head, sync } = runningHead(card, index, api);
  const scroll = el("article", "stb-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("aria-label", card.title || card.ref);
  const ink = el("div", "stb-ink");
  const title = el("div", "stb-title");
  const text = el("div", "stb-body", card.body);
  const heading = el("div", "");
  heading.append(el("h2", "", card.title || card.ref), el("div", "stb-sub", card.subtitle || card.field));
  title.append(bookplate(card, "miniature"), heading);
  ink.append(title, text);
  scroll.append(ink);
  const footer = colophon(card, scroll, api);
  const native = api.nativeText?.(card, text, () => footer.select(null));
  if (native) {
    native.toggle.addEventListener("click", () => {
      nav.clear();
      nav.search.value = "";
    });
    footer.foot.insertBefore(native.toggle, footer.foot.children[1]);
  }
  function content() {
    return text.hidden ? native.rich : text;
  }
  sheet.append(head, scroll, footer.foot);
  sheet.onpointerdown = () => focus(index);
  sheet.addEventListener("focusin", () => focus(index));
  const observer = new ResizeObserver(footer.update);
  observer.observe(scroll);
  observer.observe(ink);
  return {
    card,
    sheet,
    text,
    scroll,
    index,
    sync() {
      sync();
      native?.resume?.();
    },
    ...footer,
    content,
    source: () => native?.setSource(true),
    destroy() {
      observer.disconnect();
      native?.destroy();
    },
  };
}

function center(page, node) {
  const viewport = page.scroll.getBoundingClientRect();
  const rect = node.getBoundingClientRect();
  const offset = (viewport.height - Math.min(rect.height, viewport.height)) / 2;
  page.scroll.scrollTop += rect.top - viewport.top - offset;
}
function passage(page, start, end) {
  const range = document.createRange();
  range.setStart(page.text.firstChild, start);
  range.setEnd(page.text.firstChild, end);
  return range;
}
// The table can detach between visits. Live Ranges would collapse at
// the old parent, so keep highlights pinned to the immutable text node.
function markCurrent(range) {
  if (CSS.highlights) CSS.highlights.set("stb-current", new Highlight(new StaticRange(range)));
  else {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
}
// Keep the full navigation index, but bound highlighted ranges for very frequent hits.
function matches(pages, query) {
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const hits = [];
  const ink = CSS.highlights && new Highlight();
  for (const page of pages) {
    for (const m of page.card.body.matchAll(pattern)) {
      const start = m.index,
        end = start + m[0].length;
      hits.push({ page, start, end });
      if (ink && hits.length <= 1500) ink.add(new StaticRange(passage(page, start, end)));
    }
  }
  if (ink) CSS.highlights.set("stb-matches", ink);
  return hits;
}
function paired(pages) {
  if (pages.length !== 2 || !pages.every((p) => p.card.versioned)) return false;
  const [left, right] = pages.map((p) => p.card.ref.replace(/@\d+$/, ""));
  return left === right;
}
// Keep a small revision of a large work inside the shared diff budget.
// Peel off only identical, whole runs, never splitting a surrogate pair.
function unchanged(left, right) {
  let head = 0,
    tail = 0;
  const limit = Math.min(left.length, right.length);
  while (head < limit && left[head] === right[head]) head++;
  while (head && !/\s/u.test(left[head - 1])) head--;
  while (tail < limit - head && left.at(-tail - 1) === right.at(-tail - 1)) tail++;
  while (tail && !/\s/u.test(left.at(-tail))) tail--;
  return { head, tail };
}
function differences(pages) {
  const [left, right] = pages.map((p) => p.card.body);
  if (left === right) return [];
  const { head, tail } = unchanged(left, right);
  const bodies = pages.map(({ card, text }) => {
    text.textContent = card.body.slice(head, card.body.length - tail);
    return text;
  });
  const changes = markChanges(bodies);
  for (const body of bodies) {
    if (head) body.prepend(left.slice(0, head));
    if (tail) body.append(left.slice(-tail));
  }
  return changes;
}
function navigation(focus) {
  const bar = el("div", "stb-bar");
  const tabs = el("div", "stb-tabs");
  const search = el("input", "stb-search");
  search.type = "search";
  search.setAttribute("aria-label", "Find in open sources");
  const count = el("span", "stb-count");
  count.setAttribute("role", "status");
  const back = action("↑", () => step(-1), "step", "Previous match or change");
  const next = action("↓", () => step(1), "step", "Next match or change");
  const compare = action(
    "Changes",
    () => (diff ? clear() : compareText()),
    "compare",
    "Highlight differences in source text",
  );
  bar.append(tabs, search, count, back, next, compare);
  let pages = [],
    hits = [],
    diff = false,
    cursor = -1;
  function status(value) {
    count.textContent = value;
    back.hidden = next.hidden = hits.length < 2;
    compare.setAttribute("aria-pressed", String(diff));
  }
  function clearText() {
    for (const page of pages) page.text.textContent = page.card.body;
  }
  function clear() {
    CSS.highlights?.delete("stb-matches");
    CSS.highlights?.delete("stb-current");
    if (diff) clearText();
    hits = [];
    diff = false;
    cursor = -1;
    status("");
  }
  function step(by) {
    if (!hits.length) return;
    if (diff) hits[cursor]?.forEach((mark) => mark.classList.remove("stb-here"));
    cursor = (cursor + by + hits.length) % hits.length;
    status(`${cursor + 1}/${hits.length}`);
    const hit = hits[cursor];
    if (diff) {
      hit.forEach((mark, i) => {
        mark.classList.add("stb-here");
        center(pages[i], mark);
      });
    } else {
      const range = passage(hit.page, hit.start, hit.end);
      focus(hit.page.index);
      markCurrent(range);
      center(hit.page, range);
    }
  }
  function compareText() {
    clear();
    search.value = "";
    pages.forEach((p) => p.source());
    const changes = differences(pages);
    if (!changes) {
      clearText();
      return status("Too long");
    }
    diff = true;
    hits = changes;
    if (!hits.length) return status(pages.some((p) => p.card.excerpt) ? "Same excerpt" : "Same text");
    step(1);
  }
  function find() {
    clear();
    if (!search.value) return;
    pages.forEach((p) => p.source());
    hits = matches(pages, search.value);
    if (hits.length) step(1);
    else status("No hits");
  }
  search.oninput = find;
  search.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
    else if (e.key === "Escape" && search.value) {
      search.value = "";
      clear();
      e.stopPropagation();
      e.preventDefault();
    }
  };
  function link(nextPages) {
    clear();
    pages = nextPages;
    tabs.replaceChildren(
      ...pages.map(({ card, index }) =>
        action(numeral[index], () => focus(index), "tab", `Read ${numeral[index]} · ${card.title}`),
      ),
    );
    tabs.hidden = compare.hidden = pages.length !== 2;
    search.placeholder = pages.length === 2 ? "Find in both…" : "Find in text…";
    search.value = "";
    if (paired(pages)) compareText();
  }
  function reveal(ref, start, end) {
    const page = pages.find((p) => p.card.ref === ref);
    if (
      !page ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start ||
      end > page.card.body.length
    )
      return;
    clear();
    search.value = "";
    focus(page.index);
    page.source();
    const range = passage(page, start, end);
    markCurrent(range);
    center(page, range);
  }
  return { bar, search, tabs, link, reveal, clear };
}
function capture(pages) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const node = selection.getRangeAt(0).commonAncestorContainer;
  return pages.find((p) => p.content().contains(node));
}
export function reader(root, api) {
  const frame = el("div", "stb-reader");
  const spread = el("div", "stb-spread");
  const nav = navigation(focus);
  frame.append(spread, nav.bar);
  root.append(frame);
  let pages = [],
    current = -1,
    selected;
  function activate(index) {
    current = index;
    pages.forEach(({ sheet }, i) => {
      sheet.classList.toggle("stb-active", i === index);
      nav.tabs.children[i].setAttribute("aria-pressed", String(i === index));
    });
  }
  function focus(index) {
    if (current === index) return;
    activate(index);
    api.focus(pages[index].card.ref);
  }
  function selection() {
    if (!root.isConnected) return;
    const page = capture(pages);
    if (selected && selected !== page) selected.select(null);
    selected = page;
    if (page) {
      const hit = captureQuote(page.content(), page.card.body);
      page.select(hit, !hit && page.text.hidden);
    }
  }
  document.addEventListener("selectionchange", selection);
  function find() {
    nav.search.focus();
    nav.search.select();
  }
  frame.onkeydown = (e) => {
    if (e.isComposing || !(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase() === "f") find();
    else if (e.key === "Enter" && selected) selected.take();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  function show(books, active) {
    if (
      pages.length === books.length &&
      pages.every((p, i) => p.card.ref === books[i].ref && p.card.body === books[i].body)
    ) {
      pages.forEach((p) => {
        p.sync();
        p.restore();
      });
      selection();
      activate(active);
      return;
    }
    const old = pages;
    pages = books.map(
      (card, i) =>
        old.find((p) => p.index === i && p.card.ref === card.ref && p.card.body === card.body) ??
        leaf(card, i, api, focus, nav),
    );
    old.filter((p) => !pages.includes(p)).forEach((p) => p.destroy());
    spread.replaceChildren(...pages.map((p) => p.sheet));
    pages.forEach((p) => p.restore());
    nav.link(pages);
    activate(active);
    selection();
  }
  function destroy() {
    document.removeEventListener("selectionchange", selection);
    nav.clear();
    pages.forEach((p) => p.destroy());
    frame.remove();
  }
  return {
    show,
    find,
    focus: () => pages[current]?.scroll.focus({ preventScroll: true }),
    reveal: nav.reveal,
    destroy,
  };
}
