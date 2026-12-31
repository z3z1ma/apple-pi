import "./tables-grid.css";
import { MAX_COLS, MAX_ROWS } from "./tables-book.js";
import { address } from "./tables-formula.js";
import { bounds, gridEdits } from "./tables-grid-edit.js";
import { div, clamp, gridView } from "./tables-grid-view.js";
import { pointer } from "./tables-grid-pointer.js";

const lastRow = MAX_ROWS - 1,
  lastCol = MAX_COLS - 1;
const arrows = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
function edge({ active, range }) {
  return { r: active.r === range.r0 ? range.r1 : range.r0, c: active.c === range.c0 ? range.c1 : range.c0 };
}
function step({ r, c }, dr, dc) {
  return { r: clamp(r + dr, 0, lastRow), c: clamp(c + dc, 0, lastCol) };
}
function used({ rows }) {
  let r = 0,
    c = 0;
  rows.forEach((row, i) => {
    const j = row.findLastIndex(Boolean);
    if (j >= 0) {
      r = i;
      c = Math.max(c, j);
    }
  });
  return { r, c };
}
function jump(from, [dr, dc], raw) {
  let { r, c } = step(from, dr, dc);
  const solid = !!raw(from.r, from.c) && !!raw(r, c);
  for (;;) {
    const next = step({ r, c }, dr, dc);
    if (next.r === r && next.c === c) break;
    if (solid ? !raw(next.r, next.c) : raw(r, c)) break;
    ({ r, c } = next);
  }
  return { r, c };
}
function destination(e, model, view) {
  const { key, shiftKey } = e,
    command = e.ctrlKey || e.metaKey;
  const from = shiftKey ? edge(model) : model.active;
  if (key === "Tab" && model.active.c === (shiftKey ? 0 : lastCol)) return;
  if (Object.hasOwn(arrows, key)) return command ? jump(from, arrows[key], model.raw) : step(from, ...arrows[key]);
  return pageDestination(key, model, view, shiftKey, command, from);
}
function pageDestination(key, model, view, shiftKey, command, from) {
  switch (key) {
    case "Tab":
      return step(model.active, 0, shiftKey ? -1 : 1);
    case "PageUp":
      return step(from, -view.page(), 0);
    case "PageDown":
      return step(from, view.page(), 0);
    case "Home":
      return { r: command ? 0 : from.r, c: 0 };
    case "End":
      return command ? used(model.sheet) : { r: from.r, c: lastCol };
  }
}
function commands(e, model, actions, edits) {
  const key = e.key.toLowerCase();
  const keyed = {
    z: e.shiftKey ? actions.redo : actions.undo,
    y: actions.redo,
    d: () => edits.fill("down"),
    r: () => edits.fill("right"),
    a: () => {
      const from = { r: 0, c: 0 },
        end = used(model.sheet);
      const { r0, c0, r1, c1 } = model.range;
      const selected = r0 === 0 && c0 === 0 && r1 === end.r && c1 === end.c;
      actions.select(bounds(from, selected ? { r: lastRow, c: lastCol } : end), from);
    },
  };
  if (!Object.hasOwn(keyed, key)) return false;
  keyed[key]();
  return true;
}
function editor(view, current, actions, focus, move) {
  const { input } = view;
  let target;
  function close() {
    target = null;
    input.hidden = true;
    input.value = "";
  }
  function commit() {
    if (!target) return true;
    const { r, c } = target,
      raw = input.value;
    if (raw !== current().raw(r, c) && !actions.patch([{ r, c, raw }])) return false;
    close();
    return true;
  }
  function edit(seed) {
    if (target) return;
    const model = current(),
      { r, c } = model.active;
    target = { r, c };
    view.reveal(target);
    input.hidden = false;
    input.value = seed ?? model.raw(r, c);
    input.setAttribute("aria-label", `Edit ${address(r, c)}`);
    view.placeInput(target);
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }
  input.oninput = () => view.placeInput(target);
  input.onblur = () => {
    if (!commit()) close();
  };
  input.onkeydown = (e) => {
    if (e.isComposing || e.altKey || !["Escape", "Tab", "Enter"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.shiftKey ? -1 : 1;
    if (e.key === "Escape") close();
    else {
      if (!commit()) return;
      const [dr, dc] = e.key === "Tab" ? [0, delta] : [delta, 0];
      move(step(current().active, dr, dc));
    }
    focus();
  };
  return { edit, commit, close };
}
function onKey(e, model, view, actions, edits, move, edit) {
  const to = destination(e, model, view);
  if (to) move(to, e.shiftKey && e.key !== "Tab");
  else if (e.ctrlKey || e.metaKey) return commands(e, model, actions, edits);
  else if (e.key === "Enter") edit();
  else if (e.key === "Escape") move(model.active);
  else if (e.key === "Delete" || e.key === "Backspace") edits.clear();
  else if ([...e.key].length === 1) edit(e.key);
  else return false;
  return true;
}
export function tablesGrid(root, a, api, state, actions) {
  const port = div(root, "port", "grid");
  port.tabIndex = 0;
  port.setAttribute("aria-multiselectable", "true");
  const store = (state.grid ??= { widths: {} });
  let model,
    dragging = false;
  const current = () => model;
  const view = gridView(port, store.widths, current);
  const edits = gridEdits(current, store, actions);
  function focus() {
    port.focus({ preventScroll: true });
  }
  function move(to, extend = false) {
    const from = extend ? model.active : to;
    actions.select(bounds(from, to), from);
    view.reveal(to);
  }
  const input = editor(view, current, actions, focus, move);
  const stop = pointer(port, view, current, actions, edits, input, (value) => (dragging = value));
  port.onkeydown = (e) => {
    if (e.target !== port || e.isComposing) return;
    if (dragging) {
      if (e.key === "Escape") stop();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!onKey(e, model, view, actions, edits, move, input.edit)) return;
    e.stopPropagation();
    e.preventDefault();
  };
  port.oncopy = (e) => {
    if (e.target === port) edits.copy(e);
  };
  port.onpaste = (e) => {
    if (e.target === port) edits.pasteEvent(e);
  };
  function update(next) {
    const switched = next.sheet.id !== model?.sheet.id;
    const moved = switched || next.active.r !== model.active.r || next.active.c !== model.active.c;
    if (switched) stop();
    if (moved) input.close();
    model = next;
    port.setAttribute("aria-label", model.sheet.name);
    view.refresh();
    if (moved && !dragging && port.clientWidth) view.reveal(model.active);
  }
  function destroy() {
    stop();
    view.destroy();
    input.close();
    port.remove();
  }
  return { update, focus, edit: input.edit, copy: edits.copy, paste: edits.paste, fill: edits.fill, destroy };
}
