import { el, button } from "./panes.js";
import { captureQuote, renderQuotes, locateQuote } from "./marginalia.js";
import { markChanges } from "./paper.js";
import { collection, openable, readable } from "./sources-library.js";

export function tool(label, title, action, cls = "") {
  const b = button(label, action, cls);
  b.title = title;
  b.type = "button";
  return b;
}
export function openOriginal(ref, notify) {
  const b = tool("Original ↗", `Open ${ref} in Apple Pi`, async () => {
    try {
      await window.applePi.open(ref);
    } catch {
      notify("The original could not be opened.");
    }
  });
  return b;
}
function fileNote(card) {
  return !card.sourceRead && card.ref.startsWith("file:") && (card.kind === "app" || card.body?.includes(card.ref));
}
function cover(card, ctx, origin) {
  const header = el("div", "so-cover");
  const caption = el("div", "so-kind", fileNote(card) ? "File link · not contents" : collection(card));
  const address = el("code", "so-address", card.ref);
  header.append(caption, el("h2", "", card.title), address);
  if (origin) header.append(el("b", "so-sub", `From Review · lines ${origin.startLine}–${origin.endLine}`));
  if (card.subtitle) header.append(el("div", "so-sub", card.subtitle));
  const warning = ctx.api.getData().errors?.[card.kind];
  if (warning) header.append(el("strong", "so-warning", warning));
  if (card.local) header.append(el("div", "so-sub", "Local copy · not a citation"));
  if (card.note) header.append(el("aside", "so-note", card.note));
  return coverTools(card, ctx, header);
}
function coverTools(card, ctx, header) {
  const strip = el("div", "so-strip");
  if (card.ref.startsWith("file:"))
    strip.append(tool("Files", "Browse recorded revisions", () => ctx.api.showCard(card, "files")));
  else if (!card.local && openable(card.ref)) strip.append(openOriginal(card.ref, ctx.notify));
  if (!card.local && !card.sourceRead && readable(card.ref)) {
    const file = card.ref.startsWith("file:");
    strip.append(
      tool(
        file ? "Read file" : "Read record",
        file ? "Read text at this address, checking the revision" : "Look up the record beyond this office copy",
        () => ctx.load(card.ref),
      ),
    );
  }
  const cite = tool("Cite in Chat", "Add this reference to the draft without sending", () => ctx.cite(card));
  const carry = button("", () => {
    ctx.api.carry(card);
    ctx.sync();
  });
  strip.append(
    carry,
    tool("Notes", "Add to this desk’s note", () => ctx.api.showCard(card, "notes")),
  );
  if (!card.local) strip.append(cite);
  header.append(strip);
  return {
    header,
    sync() {
      const held = ctx.api.getBag().some((c) => c.ref === card.ref);
      carry.textContent = held ? "Put away" : "Carry";
      carry.title = held ? "Remove this reference from your bag" : "Keep this copy in your bag";
    },
  };
}

// All supplied material is treated as inert prose. Native Markdown mounts may
// finish after the page is visible; the source stays usable throughout.
function markdown(card, rich, ready) {
  const pi = window.applePi;
  if (!pi?.render || !card.body) return () => {};
  const observer = new MutationObserver(check);
  function check() {
    if (!rich.querySelector(".md.view-md")) return;
    observer.disconnect();
    ready();
  }
  observer.observe(rich, { childList: true, subtree: true });
  try {
    pi.render(rich, { type: "Markdown", props: { text: card.body, external: true } });
  } catch {
    observer.disconnect();
  }
  return () => {
    observer.disconnect();
    try {
      pi.render(rich, null);
    } catch {
      /* Lost bridge. Navigation must still work. */
    }
  };
}
function position(node) {
  return node.scrollTop / Math.max(1, node.scrollHeight - node.clientHeight);
}
function restore(node, value) {
  node.scrollTop = value * Math.max(0, node.scrollHeight - node.clientHeight);
}
function center(node, rect) {
  const bounds = node.getBoundingClientRect();
  node.scrollTop += rect.top - bounds.top - Math.max(14, (bounds.height - rect.height) / 2);
}
function chapters(rich, header, scroll) {
  const headings = Array.from(rich.querySelectorAll(".md.view-md :is(h1,h2,h3,h4)"));
  if (headings.length < 2) return;
  const menu = el("select", "so-chapters");
  menu.setAttribute("aria-label", "Jump to a heading");
  menu.add(new Option("Contents · " + headings.length, "-1"));
  headings.forEach((h, i) => menu.add(new Option(`${i + 1}   ${h.textContent.slice(0, 90)}`, i)));
  menu.onchange = () => {
    const target = headings[Number(menu.value)];
    if (target) scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 10;
    scroll.focus({ preventScroll: true });
    menu.selectedIndex = 0;
  };
  header.append(menu);
}
function nameBar(doc, ctx, scroll, mode) {
  const bar = el("div", "so-pagebar");
  const label = tool(
    doc.card.title,
    "Back to top · " + doc.card.title,
    () => {
      scroll.scrollTop = 0;
    },
    "so-title",
  );
  label.draggable = true;
  label.ondragstart = (event) => ctx.api.dragCard(event, doc.card);
  if (ctx.pair) bar.append(el("b", "so-letter", ctx.side ? "B" : "A"));
  bar.append(label, mode);
  if (!doc.card.local) bar.append(tool("Links", "Editions, citations and related evidence", ctx.links));
  if (ctx.pair) {
    const close = tool("×", "Close this page", ctx.remove, "so-close");
    close.setAttribute("aria-label", `Close ${doc.card.title}`);
    bar.append(close);
  }
  return bar;
}
// Keep original CRLF bytes in the selected passage even though the Files
// editor and Chat display normalized line breaks. Do not search by content:
// many files have the same block in more than one location.
function restoreSource(plain, { card, origin }) {
  plain.textContent = card.body;
  if (!origin) return;
  const lines = card.body.match(/[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$/g) ?? [];
  const before = lines.slice(0, origin.startLine - 1).join("");
  const excerpt = lines.slice(origin.startLine - 1, origin.endLine).join("");
  const mark = el("mark", "so-from-review", excerpt);
  plain.replaceChildren(before, mark, card.body.slice(before.length + excerpt.length));
}
export function page(doc, ctx) {
  const { card } = doc;
  const frame = el("section", "so-page"),
    scroll = el("div", "so-scroll"),
    paper = el("div", "so-paper");
  const rich = el("div", "so-rich"),
    plain = el("div", "so-text");
  restoreSource(plain, doc);
  const top = cover(card, ctx, doc.origin);
  const mode = tool("Source", "Switch between formatted reading and original text", () => {
    doc.plain = !doc.plain;
    format();
  });
  const header = nameBar(doc, ctx, scroll, mode);
  scroll.tabIndex = 0;
  scroll.setAttribute("aria-label", card.title);
  paper.append(top.header, rich, plain);
  if (!card.body) paper.append(el("p", "so-sub", "No body text in this copy."));
  scroll.append(paper);
  frame.append(header, scroll);
  const meter = el("div", "so-meter");
  header.append(meter);
  const track = () => {
    meter.style.width = (scroll.scrollHeight <= scroll.clientHeight ? 100 : 100 * position(scroll)) + "%";
  };
  scroll.onscroll = () => {
    if (scroll.clientHeight) doc.position = position(scroll);
    track();
  };
  let ink,
    available = false,
    diff = false;
  function body() {
    return rich.hidden ? plain : rich;
  }
  function mark() {
    ink?.destroy();
    const selected = ctx.clips().filter((n) => n.card === card);
    ink = renderQuotes(body(), selected, card.body, ctx.review);
  }
  function format() {
    const pos = position(scroll);
    rich.hidden = !available || doc.plain || diff;
    plain.hidden = !rich.hidden;
    frame.classList.toggle("so-raw", rich.hidden);
    mode.hidden = !available || diff;
    mode.textContent = rich.hidden ? "Read" : "Source";
    mode.setAttribute("aria-pressed", String(rich.hidden));
    restore(scroll, pos);
    track();
    mark();
  }
  function jump(note) {
    let found = locateQuote(body(), note, card.body);
    if (!found.range && !rich.hidden) {
      doc.plain = true;
      format();
      found = locateQuote(plain, note, card.body);
    }
    if (!found.range) return ctx.notify(found.reason);
    center(scroll, found.range.getBoundingClientRect());
  }
  function selection(range) {
    if (!body().contains(range.commonAncestorContainer)) return null;
    if (card.local) return { reason: "Local copies can’t be cited." };
    if (fileNote(card)) return { reason: "Read the file first to quote its contents." };
    const selected = captureQuote(body(), card.body);
    if (!selected) return { reason: "Switch to Source to quote the exact text." };
    if (selected.quote.length > 4000) return { reason: "Select up to 4,000 characters." };
    return { card, ...selected };
  }
  format();
  const stop = markdown(card, rich, () => {
    available = true;
    chapters(rich, top.header, scroll);
    format();
  });
  const resize = new ResizeObserver(track);
  resize.observe(scroll);
  resize.observe(paper);
  return {
    frame,
    plain,
    scroll,
    selection,
    jump,
    mark,
    sync: () => top.sync(),
    showDiff(on) {
      diff = on;
      if (!on) restoreSource(plain, doc);
      format();
    },
    revealOrigin() {
      const mark = plain.querySelector(".so-from-review");
      if (mark) center(scroll, mark.getBoundingClientRect());
    },
    reveal(mark) {
      center(scroll, mark.getBoundingClientRect());
    },
    restore() {
      restore(scroll, doc.position ?? 0);
      track();
    },
    destroy() {
      if (scroll.clientHeight) doc.position = position(scroll);
      resize.disconnect();
      ink?.destroy();
      stop();
    },
  };
}
// When the exact comparison matrix would exceed its budget, mark the
// enclosing range of changed lines rather than presenting a blank diff.
function changedRegion(bodies) {
  const lines = bodies.map((node) => node.textContent.match(/[^\n]*\n|[^\n]+$/g) ?? []);
  const [a, b] = lines;
  const n = Math.min(a.length, b.length);
  let start = 0,
    end = 0;
  while (start < n && a[start] === b[start]) start++;
  if (start === a.length && start === b.length) return [];
  while (end < n - start && a.at(-end - 1) === b.at(-end - 1)) end++;
  return [
    bodies.map((body, i) => {
      const source = lines[i],
        stop = source.length - end;
      const mark = el("mark", "", source.slice(start, stop).join(""));
      body.replaceChildren(source.slice(0, start).join(""), mark, source.slice(stop).join(""));
      return mark;
    }),
  ];
}
export function changes(pages, bar, cursor) {
  for (const p of pages) p.showDiff(true);
  const bodies = pages.map((p) => p.plain);
  const exact = markChanges(bodies);
  const marks = exact ?? changedRegion(bodies);
  for (const p of pages) p.mark();
  if (!marks.length) {
    bar.append(el("span", "", "Identical text"));
    return;
  }
  let current = cursor.step;
  const count = el("span", "");
  function step(delta) {
    for (const mark of marks[current] ?? []) mark.classList.remove("so-here");
    current = (current + delta + marks.length) % marks.length;
    cursor.step = current;
    count.textContent = exact ? `Change ${current + 1} of ${marks.length}` : "Large files · changes grouped";
    marks[current].forEach((mark, i) => {
      mark.classList.add("so-here");
      pages[i].reveal(mark);
    });
  }
  bar.append(
    tool("↑", "Previous change", () => step(-1)),
    count,
    tool("↓", "Next change", () => step(1)),
  );
  step(0);
}
