import "./threads-reader.css";
import { el, button } from "./panes.js";
import { threadsMark } from "./threads-art.js";
import { starters, supportsThread } from "./threads-data.js";

const kinds = {
  decisions: "Decision",
  observations: "Observation",
  ideas: "Idea",
  work: "Return",
  state: "State",
  task: "Task",
  inbox: "Message",
  entry: "Entry",
  file: "File",
  reference: "Reference",
};
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
function stamp(at) {
  const onlyDate = /^\d{4}-\d{2}-\d{2}$/.test(at);
  const d = new Date(onlyDate ? at + "T00:00:00" : at);
  const valid = at && Number.isFinite(d.getTime());
  const time = el("time", "thr-date", valid ? dateFormat.format(d) : "");
  if (valid) {
    time.dateTime = at;
    time.title = onlyDate ? at : d.toLocaleString();
  }
  return time;
}
function tool(icon, text, title, fn, cls = "") {
  const b = button(text, fn, `thr-tool ${cls}`);
  b.prepend(threadsMark(icon, 16));
  b.title = title;
  if (!text) b.ariaLabel = title;
  return b;
}
function excerpt(card, query) {
  if (!query || !card.body) return "";
  const term = query.toLowerCase();
  const index = card.body.toLowerCase().indexOf(term);
  if (index < 0 || card.title.toLowerCase().includes(term)) return "";
  const start = Math.max(0, index - 30);
  return (start ? "…" : "") + card.body.slice(start, index + query.length + 44);
}
function result(card, open, query) {
  const b = button("", () => open(card.ref), "thr-result");
  const mark = el("span", "thr-stamp");
  mark.append(threadsMark(card.kind, 19));
  const copy = el("span", "thr-copy");
  const meta = el("span", "thr-meta");
  meta.append(el("bdi", "thr-kind", kinds[card.kind]), el("bdi", "thr-who", card.name), stamp(card.at));
  copy.append(meta, el("bdi", "thr-title", card.title || card.ref));
  const preview = excerpt(card, query);
  if (preview) copy.append(el("bdi", "thr-preview", preview));
  copy.append(el("bdi", "thr-id", card.ref));
  b.append(mark, copy, threadsMark("forward", 14));
  b.title = [card.title, card.subtitle, card.ref].filter(Boolean).join(" · ");
  return b;
}
function searchNeighbor(e, field, rows) {
  const row = e.target.closest(".thr-result");
  if (e.key === "ArrowDown") return e.target === field ? rows.firstElementChild : row?.nextElementSibling;
  if (row && e.key === "ArrowUp") return row.previousElementSibling ?? field;
}
function navigate(e, field, rows) {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const target = searchNeighbor(e, field, rows);
  if (!target) return;
  e.preventDefault();
  e.stopPropagation();
  target.focus();
}
function finder(frame, saved, actions) {
  const back = actions.reader;
  const head = el("div", "thr-find");
  const field = el("input", "thr-input");
  field.type = "search";
  field.placeholder = "Search recent or enter exact ref";
  field.ariaLabel = "Search recent records or enter an exact reference";
  field.value = saved.query ?? "";
  field.autocomplete = "off";
  field.spellcheck = false;
  const cancel = tool("back", "", "Back to selection", back);
  const line = el("div", "thr-field");
  line.append(threadsMark("search", 17), field);
  head.append(cancel, line);
  const list = el("div", "thr-scroll");
  const intro = el("h2", "thr-heading", "Start with a record");
  const hint = el("div", "thr-hint");
  const info = el("div", "thr-info");
  info.role = "status";
  const rows = el("div", "thr-results");
  list.append(intro, hint, info, rows);
  const panel = el("div", "thr-panel");
  panel.append(head, list);
  let version = 0,
    timer,
    pending = false,
    submit = false;
  function stop() {
    version++;
    clearTimeout(timer);
    submit = pending = false;
  }
  async function load(id, query) {
    try {
      const { cards, warning } = await starters(query);
      if (id !== version) return;
      pending = false;
      info.textContent =
        warning || (cards.length ? "" : "No records found. Try an exact reference such as observation:12.");
      rows.replaceChildren(...cards.map((card) => result(card, actions.open, query)));
      if (submit && document.activeElement === field) rows.firstElementChild?.click();
    } catch {
      if (id !== version) return;
      pending = false;
      info.replaceChildren(
        "Couldn’t search records. ",
        button("Try again", () => refresh(0), "thr-link"),
      );
    }
  }
  function refresh(delay) {
    stop();
    saved.query = field.value.length <= 160 ? field.value : "";
    const query = field.value.trim();
    const id = version;
    intro.textContent = query ? "Matching records" : "Start with a record";
    hint.hidden = supportsThread(query);
    hint.textContent = query
      ? "Recent titles, authors and the first 480 characters of text. Use an exact reference for older records."
      : "Choose a recent record to follow its connections on the wall.";
    rows.replaceChildren();
    list.scrollTop = 0;
    info.textContent = "Looking up records…";
    if (query.length > 160 || query.includes("\0")) {
      info.textContent = "Use up to 160 characters without nulls.";
      return;
    }
    pending = true;
    timer = setTimeout(() => load(id, query), delay);
  }
  field.onblur = () => {
    submit = false;
  };
  field.oninput = () => refresh(140);
  panel.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (field.value) {
        field.value = "";
        field.focus();
        field.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (!cancel.hidden) back();
    } else if (e.target === field && e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (pending) submit = true;
      else rows.firstElementChild?.click();
    } else navigate(e, field, rows);
  };
  function search(focus, selected) {
    frame.replaceChildren(panel);
    cancel.hidden = !selected;
    refresh(0);
    if (focus) {
      field.focus();
      field.select();
    }
  }
  return { search, stop };
}

function relation(edge, outgoing) {
  const meta = el("span", "thr-relation");
  meta.append(threadsMark(edge.kind, 14));
  if (edge.kind === "citation") meta.append(outgoing ? "Cites" : "Cited by");
  else if (edge.kind === "revision") meta.append(outgoing ? "Earlier version" : "Later version");
  else {
    if (edge.kind === "private") meta.append("Private · ");
    meta.append(outgoing ? "From here · " : "To here · ", el("bdi", "", edge.label));
  }
  return meta;
}
function connection(selected, edge, actions) {
  const b = button("", () => actions.read(edge.card.ref), "thr-edge");
  const local = edge.kind === "private";
  b.classList.toggle("thr-local", local);
  const meta = relation(edge, edge.from === selected.ref);
  const copy = el("span", "thr-copy");
  copy.append(meta, el("bdi", "thr-title", edge.card.title), el("bdi", "thr-id", edge.card.ref));
  const credit = [edge.linkRef, edge.by].filter(Boolean).join(" · ");
  if (credit) copy.append(el("bdi", "thr-credit", credit));
  b.append(copy, threadsMark("forward", 15));
  b.title = `${edge.from} → ${edge.to}\n${edge.label}\n${credit}`;
  return b;
}
function cover(card, api) {
  const box = el("div", "thr-cover");
  const meta = el("div", "thr-meta");
  const mark = el("span", "thr-stamp");
  mark.append(threadsMark(card.kind, 21));
  mark.draggable = true;
  mark.title = "Drag record to Chat, Notes or Sources in the Dock";
  mark.ondragstart = (e) => api.dragCard(e, card);
  meta.append(mark, el("span", "thr-kind", kinds[card.kind]), stamp(card.at));
  const generated = card.kind === "observations" || card.kind === "work";
  const title = el("h2", "thr-heading", generated ? card.subtitle : card.title || card.ref);
  const address = el("bdi", "thr-address", card.ref);
  const sub = generated ? card.name : [card.name, card.subtitle].filter(Boolean).join(" · ");
  box.append(meta, title, address);
  if (sub && !card.unavailable) box.append(el("div", "thr-sub", sub));
  return box;
}
// Only offer a clipping from the literal text node of this record, never
// selection across a heading, another pane or the list of relationships.
function selectedText(body) {
  const selection = document.getSelection();
  if (selection?.rangeCount !== 1) return "";
  const range = selection.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) return "";
  const text = range.toString();
  return text.trim() ? text : "";
}
function clipper(card, body, pin, hint, actions) {
  let quote = "";
  const label = el("span", "", "Pin to Case");
  pin.append(label);
  const tip = "Select text below to pin an exact quote.";
  function change() {
    const next = selectedText(body);
    if (quote === next) return;
    quote = next;
    pin.disabled = quote.length > 4000;
    label.textContent = pin.disabled ? "Over 4,000" : quote ? "Pin quote" : "Pin to Case";
    hint.textContent = pin.disabled ? "Select up to 4,000 characters to pin a quote." : tip;
    pin.title = pin.disabled ? hint.textContent : label.textContent;
  }
  hint.textContent = tip;
  pin.onmousedown = (e) => e.preventDefault();
  pin.onclick = () => {
    change();
    if (!pin.disabled) actions.pin(card, quote);
  };
  document.addEventListener("selectionchange", change);
  return () => document.removeEventListener("selectionchange", change);
}
function documentView(article, model, api, actions) {
  const { selected: card, related } = model;
  const page = el("div", "thr-scroll");
  page.tabIndex = 0;
  page.ariaLabel = "Selected record";
  const header = cover(card, api);
  const links = el("div", "thr-links");
  links.append(el("h3", "thr-caption", `Connections · ${related.length}`));
  for (const edge of related) links.append(connection(card, edge, actions));
  if (related.length) {
    const jump = button(`Connections (${related.length}) ↓`, () => links.querySelector("button").focus(), "thr-link");
    header.append(jump);
  }
  const pin = tool("pin", "", "Pin to Case", () => actions.pin(card), "thr-pin");
  const tools = el("div", "thr-tools");
  tools.append(pin);
  if (model.card && card.ref !== model.card.ref) {
    tools.append(
      tool("pull", "Pull to wall", "Center the wall on this record", () => actions.open(card.ref), "thr-pull"),
      tool(
        "private",
        "Connect",
        `Private connection from ${model.card.ref} to ${card.ref}`,
        () => actions.connect(model.card, card),
        "thr-connect",
      ),
    );
  } else tools.append(el("span", "thr-center", "Wall center"));
  page.append(header);
  const body = el("div", "thr-body", card.body);
  const hint = el("div", "thr-hint");
  let dispose;
  if (!card.unavailable && card.body) {
    pin.removeAttribute("aria-label");
    dispose = clipper(card, body, pin, hint, actions);
    page.append(hint, body);
  } else {
    pin.append("Pin to Case");
    page.append(
      el(
        "div",
        "thr-info",
        card.unavailable ? "Address only · Contents are not shown here." : "No record text available.",
      ),
    );
  }
  if (card.truncated) page.append(el("div", "thr-info", "Excerpt only · Title or text is shortened."));
  page.append(links);
  article.replaceChildren(tools, page);
  return dispose;
}
export function threadsReader(root, _a, api, state, actions) {
  state.reader ??= {};
  const frame = el("div", "thr-reader");
  const article = el("div", "thr-panel");
  root.replaceChildren(frame);
  let model = { selected: null },
    searching = false,
    dispose;
  const find = finder(frame, state.reader, actions);
  function search(focus = true) {
    searching = true;
    dispose?.();
    dispose = undefined;
    find.search(focus, model?.selected);
  }
  let rendered;
  function show() {
    if (!searching && rendered === model) return;
    find.stop();
    searching = false;
    dispose?.();
    dispose = undefined;
    frame.replaceChildren(article);
    const previous = rendered?.selected;
    rendered = model;
    if (!model.selected) {
      article.replaceChildren(el("div", "thr-info", model.warning || "Opening record…"));
      return;
    }
    const scroll = previous?.ref === model.selected.ref ? article.querySelector(".thr-scroll").scrollTop : 0;
    dispose = documentView(article, model, api, actions);
    article.querySelector(".thr-scroll").scrollTop = scroll;
  }
  function update(next) {
    model = next;
    if (!searching && !next.loading) show();
  }
  function destroy() {
    dispose?.();
    find.stop();
    frame.remove();
  }
  show();
  return { search, show, update, destroy };
}
