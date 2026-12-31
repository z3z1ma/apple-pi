import "./theatre-editor.css";
import { el, btn } from "./theatre-ui.js";
import { layouts, themes, renderSlide, hasPhoto } from "./theatre-slide.js";
import { localId } from "./workspace.js";

const marks = {
  back: "m15 5-7 7 7 7",
  add: "M12 4v16M4 12h16",
  sources: "M4 6h6l2 3h8v11H4z M5 3h7l2 3h5",
  play: "M6 4v16l13-8z",
  share: "M5 10v10h14V10M12 14V3M7 8l5-5 5 5",
  earlier: "m6 14 6-6 6 6",
  later: "m6 10 6 6 6-6",
  duplicate: "M9 8h11v13H9zM5 16H3V3h11v2",
  remove: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  undo: "M4 10h10a6 6 0 0 1 0 12M9 5l-5 5 5 5",
  pencil: "m5 14 11-11 5 5-11 11-6 1zM13 6l5 5",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2",
};
const diagrams = {
  auto: "m14 4 2.3 5.7L22 12l-5.7 2.3L14 20l-2.3-5.7L6 12l5.7-2.3zM24 5h6m-3-3v6m-4 10h4m-2-2v4",
  title: "M5 7h19M5 10h19M5 15h13M5 18h9",
  chapter: "M7 6l-2 2m2-2v12m7-11h15m-15 4h10m-10 6h8",
  quote: "M9 6 6 10v3h4v-3H6m11-4-3 4v3h4v-3h-4m6 7h9",
  split: "M5 5h9v14H5zm14 2h11m-11 4h11m-11 4h7",
  photo: "M4 19l8-9 5 6 5-4 8 7zM24 6a2 2 0 1 0 0 .01",
};
function glyph(path, width = 24) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    line = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", `0 0 ${width} 24`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "th-ed-glyph");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}
function action(icon, title, fn, label = "") {
  const b = btn("", fn, "th-ed-tool");
  b.setAttribute("aria-label", title);
  b.title = title;
  b.append(glyph(marks[icon]));
  if (label) b.append(el("span", "", label));
  return b;
}
const number = (i) => String(i + 1).padStart(2, "0");
function field(label, name, max, placeholder, change) {
  const wrap = el(name === "notes" ? "section" : "label", `th-ed-field th-ed-${name}`),
    caption = el("span", "th-ed-caption", label),
    count = el("span", "th-ed-count"),
    input = el(name === "name" ? "input" : "textarea");
  input.setAttribute("aria-label", label);
  input.autocomplete = "off";
  input.maxLength = max;
  input.placeholder = placeholder;
  function update() {
    count.textContent = `${input.value.length} / ${max}`;
    count.classList.toggle("th-ed-limit", input.value.length >= max);
  }
  input.oninput = () => {
    change(input.value);
    update();
  };
  caption.append(count);
  wrap.append(caption, input);
  return {
    wrap,
    input,
    set(value = "") {
      input.value = value;
      input.scrollTop = 0;
      update();
    },
  };
}
function choices(label, items, paint, change) {
  const wrap = el("div", "th-ed-choices");
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-label", label);
  wrap.append(el("div", "th-ed-caption", label));
  const buttons = items.map((item) => {
    const b = btn("", () => change(item.id), "th-ed-choice");
    b.append(paint(item), el("span", "", item.name));
    wrap.append(b);
    return b;
  });
  return {
    wrap,
    select(id) {
      buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(items[i].id === id)));
    },
  };
}
function swatch(theme) {
  const tile = el("span", "th-ed-swatch", "Aa");
  tile.setAttribute("aria-hidden", "true");
  Object.assign(tile.style, { background: theme.background, color: theme.ink, borderColor: theme.accent });
  return tile;
}
function keyStep(e, i, last, go, move) {
  if (e.metaKey || e.ctrlKey || e.isComposing) return;
  const j = { Home: 0, End: last, ArrowRight: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, ArrowDown: i + 1 }[e.key];
  if (typeof j !== "number") return;
  e.preventDefault();
  if (i === j || j < 0 || j > last) return;
  if (e.altKey) move(i, j);
  else go(j);
}

// Pointer capture keeps a drag over the filmstrip local to this editor. Only
// commit on release inside it; crossing a slide's midpoint changes the slot.
function sortable(rail, move) {
  let drag, frame;
  function edgeStep(rect, point, axis, size) {
    const pos = point[axis] - rect[axis];
    return pos < 24 ? -8 : pos > rect[size] - 24 ? 8 : 0;
  }
  function inside(rect, point) {
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
  }
  function mark() {
    const { point } = drag;
    const rect = rail.getBoundingClientRect();
    drag.marker?.removeAttribute("data-drop");
    drag.to = null;
    if (!inside(rect, point)) return;
    const across = getComputedStyle(rail).flexDirection === "row";
    const axis = across ? "x" : "y",
      size = across ? "width" : "height";
    const step = edgeStep(rect, point, axis, size);
    if (step) {
      rail[across ? "scrollLeft" : "scrollTop"] += step;
      frame = requestAnimationFrame(mark);
    }
    setMarker(axis, size);
  }
  function setMarker(axis, size) {
    const { point, row } = drag;
    const rows = [...rail.children];
    const next = rows.find((r) => {
      const box = r.getBoundingClientRect();
      return point[axis] < box[axis] + box[size] / 2;
    });
    const end = next ? rows.indexOf(next) : rows.length;
    drag.to = end > drag.from ? end - 1 : end;
    if (drag.from === drag.to) return;
    drag.marker = next ?? rows.at(-1);
    drag.marker.dataset.drop = next ? "before" : "after";
    row.classList.add("th-ed-moving");
  }
  function cancel() {
    if (!drag) return;
    cancelAnimationFrame(frame);
    drag.marker?.removeAttribute("data-drop");
    drag.row.classList.remove("th-ed-moving");
    drag = null;
  }
  rail.onpointerdown = (e) => {
    const row = e.target.closest(".th-ed-row");
    if (!row || e.button !== 0 || !e.isPrimary) return;
    row.focus({ preventScroll: true });
    row.setPointerCapture(e.pointerId);
    drag = { row, start: e, from: [...rail.children].indexOf(row) };
  };
  rail.onpointermove = (e) => {
    if (drag?.start.pointerId !== e.pointerId) return;
    if (!drag.point && Math.hypot(e.x - drag.start.x, e.y - drag.start.y) < 6) return;
    drag.point = e;
    cancelAnimationFrame(frame);
    mark();
  };
  rail.onpointerup = (e) => {
    if (drag?.start.pointerId !== e.pointerId) return;
    const { from, to } = drag;
    cancel();
    if (to != null && to !== from && inside(rail.getBoundingClientRect(), e)) move(from, to);
  };
  rail.onlostpointercapture = cancel;
  return {
    cancel,
    escape(e) {
      if (drag && e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    },
  };
}

// An author may rewrite a cited slide into an unrelated one. Keep an
// explicit way back without putting a detached citation in the draft.
function attachment(current, refresh) {
  const detached = new WeakMap();
  const box = el("div", "th-ed-attachment");
  const note = el("span");
  const unlink = btn("", () => {
    const slide = current();
    if (slide.source) {
      detached.set(slide, slide.source);
      delete slide.source;
    } else {
      slide.source = detached.get(slide);
      detached.delete(slide);
    }
    refresh();
  });
  box.append(note, unlink);
  function sync() {
    const slide = current();
    const citation = slide.source ?? detached.get(slide);
    box.hidden = !citation && !slide.photo;
    unlink.hidden = !citation;
    if (box.hidden) {
      note.textContent = note.title = "";
      return;
    }
    if (!citation) {
      note.textContent = hasPhoto(slide.photo)
        ? "Private photo · Text only when shared"
        : "Photo unavailable · Theme art used";
      note.title = "";
      return;
    }
    note.textContent = slide.source ? `Citing · ${citation.title}` : "Citation removed";
    note.title = `${citation.title}\n${citation.ref}`;
    unlink.textContent = slide.source ? "Unlink" : "Restore";
    unlink.title = slide.source ? "Remove citation from this slide" : "Restore citation";
  }
  return { box, sync };
}

export function createEditor(root, api) {
  let deck, index;
  const removed = [];
  const page = el("section", "th-ed private-surface"),
    head = el("header", "th-ed-head"),
    workspace = el("div", "th-ed-work"),
    sequence = el("nav", "th-ed-sequence"),
    count = el("span", "th-ed-count"),
    rail = el("div", "th-ed-rail"),
    lightbox = el("div", "th-ed-lightbox"),
    print = el("div", "th-ed-print"),
    tools = el("div", "th-ed-tools"),
    position = el("output", "th-ed-position"),
    format = el("aside", "th-ed-format");
  const current = () => deck.slides[index];
  const changed = () => api.changed(deck, index);
  const name = field("Talk title", "name", 120, "Name this talk", (value) => {
    deck.title = value;
    changed();
    preview();
    thumb(index);
  });
  // Renaming a long talk should not redraw eighty slides on each key.
  name.input.onchange = () => deck.slides.forEach((_, i) => thumb(i));
  name.wrap.append(glyph(marks.pencil));
  name.wrap.title = "Rename talk";
  const title = field("Slide title", "title", 120, "A thought worth sharing", (text) => edit("title", text));
  const body = field("Body", "body", 500, "Add detail or a quotation…", (text) => edit("body", text));
  const notes = field("Presenter notes", "notes", 4000, "A cue, a pause, a detail for you alone…", (text) => {
    current().notes = text;
    changed();
  });
  const layout = choices(
    "Layout",
    layouts,
    (item) => glyph(diagrams[item.id], 34),
    (id) => {
      edit("layout", id);
      layout.select(id);
    },
  );
  const theme = choices("Talk theme", themes, swatch, (id) => {
    deck.theme = id;
    changed();
    theme.select(id);
    renderAll();
  });
  const add = action(
      "add",
      "Add slide",
      () => insert({ id: localId(), title: "", body: "", layout: "auto", notes: "" }),
      "Slide",
    ),
    pick = action("sources", "Add from sources", () => api.pick(index), "Sources"),
    review = action("share", "Review & share", () => api.review(deck), "Review & share"),
    play = action(
      "play",
      "Present from this slide",
      () => {
        setNotes(false);
        api.play(index);
      },
      "Present",
    ),
    earlier = action("earlier", "Move slide earlier", () => move(index, index - 1)),
    later = action("later", "Move slide later", () => move(index, index + 1)),
    duplicate = action("duplicate", "Duplicate slide", () => insert({ ...structuredClone(current()), id: localId() })),
    remove = action("remove", "Delete slide", discard),
    undo = action("undo", "Restore last deleted slide", restore, "Undo delete"),
    inspect = btn("", () => api.inspect(current()), "th-ed-inspect");
  const drag = sortable(rail, move);
  page.onkeydown = (e) => drag.escape(e);
  const doc = el("div", "th-ed-document");
  doc.append(name.wrap, el("span", "", "Private draft · Until reload"));
  play.classList.add("th-ed-play");
  head.append(action("back", "Back to theatre", api.exit, "Theatre"), doc, add, pick, review, play);
  const caption = el("div", "th-ed-caption", "Sequence");
  caption.append(count);
  sequence.setAttribute("aria-label", "Slide sequence");
  sequence.append(caption, rail, undo);
  const privacy = btn(
    "",
    () => {
      setNotes(notes.input.hidden);
      if (!notes.input.hidden) notes.input.focus();
    },
    "th-ed-private",
  );
  notes.wrap.firstChild.append(privacy);
  // Closing a presentation must not project the speaker's next cue.
  // Clear the field too, so it never holds another slide's hidden notes.
  function setNotes(open) {
    notes.input.hidden = !open;
    notes.set(open ? current().notes : "");
    privacy.setAttribute("aria-expanded", String(open));
    privacy.replaceChildren(glyph(marks.lock), open ? "Hide private notes" : "Show private notes");
  }
  print.title = "Click the slide to edit its text";
  print.onclick = (e) => {
    const input = e.target.closest(".th-slide-body") ? body.input : title.input;
    input.focus();
    input.select();
  };
  lightbox.append(print);
  tools.append(position, earlier, later, duplicate, remove, inspect);
  const link = attachment(current, () => {
    changed();
    preview();
    thumb(index);
    citation();
  });
  function citation() {
    link.sync();
    inspect.textContent = current().source ? "Source & question" : "Ask a question";
  }
  const copy = el("div");
  copy.append(body.wrap, link.box);
  format.append(title.wrap, copy, layout.wrap, theme.wrap);
  workspace.append(lightbox, tools, format, notes.wrap);
  page.append(head, sequence, workspace);
  root.append(page);

  function preview() {
    print.replaceChildren(renderSlide(current(), { deck, index }));
  }
  function thumb(i) {
    const slide = deck.slides[i],
      row = rail.children[i];
    const text = `Slide ${i + 1}: ${slide.title || slide.body || "Untitled"}`;
    row.setAttribute("aria-label", text);
    row.title = `${text}\nDrag or use Option / Alt + arrows to reorder`;
    row.lastChild.replaceChildren(renderSlide(slide, { deck, index: i, thumb: true }));
  }
  function renderAll() {
    preview();
    deck.slides.forEach((_, i) => thumb(i));
  }
  function edit(key, value) {
    current()[key] = value;
    changed();
    preview();
    thumb(index);
  }
  function entry(i) {
    const row = btn("", () => go(i), "th-ed-row");
    row.tabIndex = -1;
    row.append(el("span", "th-ed-grip", number(i)), el("span", "th-ed-thumb"));
    row.onkeydown = (e) => keyStep(e, i, deck.slides.length - 1, go, move);
    row.ondragstart = () => false;
    return row;
  }
  function select(i, focus) {
    const old = rail.children[index];
    if (old) {
      old.removeAttribute("aria-current");
      old.tabIndex = -1;
    }
    index = i;
    const row = rail.children[i];
    row.setAttribute("aria-current", "true");
    row.tabIndex = 0;
    if (focus) row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest", inline: "nearest" });
    const slide = current(),
      total = deck.slides.length;
    title.set(slide.title);
    body.set(slide.body);
    if (!notes.input.hidden) notes.set(slide.notes);
    layout.select(slide.layout);
    theme.select(deck.theme);
    citation();
    count.textContent = String(total);
    count.title = total >= 80 ? "Slide limit reached" : "80 slides maximum";
    position.textContent = `${number(i)} / ${number(total - 1)}`;
    earlier.disabled = i === 0;
    later.disabled = i === total - 1;
    remove.disabled = total === 1;
    add.disabled = pick.disabled = duplicate.disabled = undo.disabled = total >= 80;
    undo.hidden = !removed.length;
    workspace.scrollTop = 0;
    preview();
  }
  function go(i) {
    select(i, true);
    changed();
  }
  function rebuild(i, focus) {
    drag.cancel();
    rail.replaceChildren(...deck.slides.map((_, j) => entry(j)));
    deck.slides.forEach((_, j) => thumb(j));
    select(i, focus);
  }
  function rearrange(i) {
    rebuild(i, true);
    changed();
  }
  function move(from, to) {
    const [slide] = deck.slides.splice(from, 1);
    deck.slides.splice(to, 0, slide);
    rearrange(to);
  }
  function insert(slide) {
    deck.slides.splice(index + 1, 0, slide);
    rearrange(index + 1);
    title.input.focus();
    title.input.select();
  }
  function discard() {
    removed.push({ slide: current(), index });
    deck.slides.splice(index, 1);
    rearrange(Math.min(index, deck.slides.length - 1));
  }
  function restore() {
    const item = removed.pop(),
      i = Math.min(item.index, deck.slides.length);
    deck.slides.splice(i, 0, item.slide);
    rearrange(i);
  }
  return {
    show(d, i = 0) {
      if (deck !== d) {
        removed.length = 0;
        notes.input.hidden = d.slides.some((s) => s.notes);
      }
      deck = d;
      name.set(deck.title);
      rebuild(i, false);
      setNotes(!notes.input.hidden);
    },
    destroy() {
      drag.cancel();
      page.remove();
    },
  };
}
