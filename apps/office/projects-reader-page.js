import { el, button } from "./panes.js";
import { markChanges } from "./paper.js";
import { readable, openable } from "./sources-library.js";
import { openOriginal } from "./sources-paper.js";
import { avatar } from "./projects-people.js";

export const names = {
  return: "Return",
  status: "Status",
  state: "Revision",
  result: "Result",
  decision: "Decision",
  observation: "Note",
  task: "Task",
  source: "Source",
};
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const smallDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export function stamp(at, short = false) {
  const when = new Date(at);
  if (!Number.isFinite(+when)) return el("span", "", "—");
  const compact = when.toDateString() === new Date().toDateString() ? clock : smallDate;
  const node = el("time", "pjr-date", (short ? compact : date).format(when));
  node.dateTime = at;
  node.title = `${date.format(when)} · ${at}`;
  return node;
}
function author(change, ctx) {
  const { agentId: id, name } = change;
  const person = ctx.people.find((p) => p.id === id);
  if (!person) return el("bdi", "pjr-name", name);
  const b = button("", () => ctx.actions.person(id), "pjr-author");
  b.title = `Show ${name} in People · ${id}`;
  b.append(avatar(person, 24, ctx.api), el("bdi", "pjr-name", name));
  return b;
}
// Generic state and completion pins are readable here, but they aren’t
// destinations of the host’s local-reference router.
function routable(ref) {
  return openable(ref) && !/^(state:|task:\d+@)/.test(ref);
}
function original(ref, api) {
  const b = openOriginal(ref, api.notice);
  b.className = "pjr-link";
  return b;
}
function reference(ref, ctx) {
  if (readable(ref)) {
    const b = button(ref, () => ctx.inspect(ref), "pjr-link pjr-code");
    b.title = "Read this reference";
    return b;
  }
  const row = el("div", "pjr-line");
  row.append(el("code", "pjr-code", ref));
  if (routable(ref)) row.append(original(ref, ctx.api));
  return row;
}
function links(change, ctx) {
  const group = el("div", "pjr-links");
  if (change.sourceRef) {
    const source = button(
      "Source entry ↗",
      async () => {
        try {
          await window.applePi.open(change.sourceRef);
        } catch {
          ctx.api.notice("Could not open this entry.");
        }
      },
      "pjr-link",
    );
    source.title = change.sourceRef;
    group.append(source);
  }
  if (change.refs?.length) {
    const refs = el("details", "pjr-refs");
    refs.append(
      el("summary", "", `Citations (${change.refs.length})`),
      ...change.refs.map((ref) => reference(ref, ctx)),
    );
    group.append(refs);
  }
  return group;
}
function byline(c, ctx) {
  const top = el("div", "pjr-line");
  if (c.name) top.append(author(c, ctx));
  if (c.status) {
    const status = el("strong", "pjr-status", c.status);
    status.dataset.status = c.status;
    top.append(status);
  }
  if (c.at) top.append(stamp(c.at));
  if ((c.kind === "task" || c.kind === "status") && c.revision)
    top.append(el("span", "pjr-meta", `Status event #${c.revision}`));
  return top;
}
function metadata(c, ctx) {
  const head = el("header", "pjr-head");
  const title = el("h3", "pjr-title", c.kind === "return" ? "Run return" : c.title);
  title.dir = "auto";
  head.append(byline(c, ctx), title);
  if (c.kind === "source") head.append(el("div", "pjr-meta", c.card.subtitle));
  const info = el("div", "pjr-line");
  info.append(el("code", "pjr-code", c.ref));
  if (routable(c.ref)) info.append(original(c.ref, ctx.api));
  if (/^task:\d+$/.test(c.ref)) info.append(el("span", "pjr-meta", "Live task · not a pinned result"));
  if (c.kind === "result")
    info.append(el("span", "pjr-meta", ctx.task.revision === c.revision ? "Current completion" : "Past completion"));
  head.append(info, links(c, ctx));
  return head;
}
function prose(record) {
  const node = el("div", "pjr-body", record.body);
  node.dir = "auto";
  return node;
}
function warning(record) {
  if (record.truncated) return "Excerpt only · not the complete record.";
  if (record.deleted) return "This revision records a deletion.";
  if (!record.body) return "No body text recorded.";
  return "";
}
function version(entry, body, label, ctx) {
  const group = el("section", "pjr-version");
  const heading = el("div", "pjr-line");
  heading.append(el("strong", "", label));
  if (label === "Before") heading.append(reference(entry.ref, ctx));
  group.append(heading, body);
  if (warning(entry)) group.append(el("div", "pjr-meta", warning(entry)));
  return group;
}
// A revision is not a patch. Compare only two complete recorded bodies;
// otherwise a clipped suffix would look like a deletion.
function comparison(sheet, c, current, ctx) {
  const before = prose(c.before);
  const pair = el("div", "pjr-pair");
  pair.append(version(c.before, before, "Before", ctx), version(c, current, "After", ctx));
  sheet.append(pair);
  if (c.truncated || c.before.truncated) return el("span", "pjr-meta", "Excerpts");
  const changes = markChanges([before, current]);
  if (!changes) return el("span", "pjr-meta", "Too large to mark");
  if (!changes.length) return el("span", "pjr-meta", "Same text");
  let i = -1;
  const next = button(
    `Changes (${changes.length})`,
    () => {
      for (const m of changes[i] ?? []) m.classList.remove("pjr-here");
      i = (i + 1) % changes.length;
      const [a, b] = changes[i];
      for (const m of [a, b]) m.classList.add("pjr-here");
      const target = b.textContent ? b : a;
      const rect = target.getBoundingClientRect();
      sheet.scrollTop +=
        rect.top - sheet.getBoundingClientRect().top - Math.max(10, (sheet.clientHeight - rect.height) / 2);
      next.textContent = `Next · ${i + 1}/${changes.length}`;
    },
    "pjr-button",
  );
  next.title = "Jump to the next difference";
  return next;
}
function primary(c, ctx) {
  if (ctx.back) return button("‹ Back", ctx.back, "pjr-button");
  if (c.kind === "return") {
    const b = button("Trace Changes", () => ctx.trace(c), "pjr-button pjr-trace");
    b.title = "Inspect direct state writes from this run, including earlier values and source entries";
    return b;
  }
  const d = /^decision:(\d+)@(\d+)$/.exec(c.ref);
  if (d) return button("Decision", () => ctx.api.decision(+d[1], +d[2]), "pjr-button");
  return el("strong", "pjr-kind", names[c.kind]);
}
function selectionIn(sheet) {
  const s = window.getSelection();
  if (s?.rangeCount !== 1 || s.isCollapsed) return null;
  const range = s.getRangeAt(0);
  return sheet.contains(range.commonAncestorContainer) ? range : null;
}
function invalidQuote(card, quote) {
  return !quote.trim() || quote.length > 4000 || !card.body.includes(quote);
}
function addEvidence(c, body, sheet, ctx) {
  let quote;
  const b = button("", () => ctx.actions.brief({ card: c.card, label: c.title, quote }), "pjr-button pjr-add");
  b.onmousedown = (e) => {
    if (quote) e.preventDefault();
  };
  function selection() {
    const range = selectionIn(sheet);
    if (!range && quote === "" && !b.disabled) return;
    quote = range && body.contains(range.commonAncestorContainer) ? range.toString() : "";
    b.disabled = !!range && invalidQuote(c.card, quote);
    b.textContent = quote.length > 4000 ? "Quote too long" : quote ? "Quote in Brief" : "Add to Brief";
    b.title = b.disabled
      ? "Select up to 4,000 characters in the current record only."
      : `Attach ${c.ref} to the Shift Brief. Select text to include an exact quote.`;
  }
  selection();
  return { b, selection };
}
export function page(c, ctx) {
  const container = el("div", "pjr-page");
  const bar = el("div", "pjr-bar");
  const sheet = el("article", "pjr-sheet");
  sheet.ariaLabel = `${names[c.kind]} · ${c.title}`;
  sheet.tabIndex = 0;
  const body = prose(c);
  sheet.append(metadata(c, ctx));
  bar.append(primary(c, ctx));
  if (c.before) bar.append(comparison(sheet, c, body, ctx));
  else {
    if (warning(c)) sheet.append(el("div", "pjr-meta", warning(c)));
    sheet.append(body);
  }
  if (c.supplement) sheet.append(version(c.supplement, prose(c.supplement), c.supplement.title, ctx));
  const { b, selection } = addEvidence(c, body, sheet, ctx);
  const open = button("Sources", () => ctx.api.showCard(c.card, "sources"), "pjr-button pjr-source");
  open.draggable = true;
  open.ondragstart = (e) => ctx.api.dragCard(e, c.card);
  open.title = "Read in Sources or drag the record to a Dock app";
  bar.append(open, b);
  container.append(bar, sheet);
  return { container, selection, sheet };
}
