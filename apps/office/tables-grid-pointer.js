import { MAX_ROWS, MAX_COLS } from "./tables-book.js";
import { bounds, rangeText } from "./tables-grid-edit.js";
import { clamp } from "./tables-grid-view.js";

const origin = { r: 0, c: 0 },
  end = { r: MAX_ROWS - 1, c: MAX_COLS - 1 };
function mode(node) {
  if (node.closest(".tg-resize")) return "resize";
  if (node.closest(".tg-corner")) return "all";
  if (node.closest(".tg-column")) return "column";
  if (node.closest(".tg-index")) return "row";
  if (node.closest(".tg-handle")) return "fill";
  if (node.closest(".tg-cell")) return "cell";
}
function extend(range, { r, c }) {
  const { r0, c0, r1, c1 } = range;
  const dr = r - clamp(r, r0, r1),
    dc = c - clamp(c, c0, c1);
  if (!dr && !dc) return null;
  if (Math.abs(dr) >= Math.abs(dc)) return { ...range, r0: Math.min(r0, r), r1: Math.max(r1, r) };
  return { ...range, c0: Math.min(c0, c), c1: Math.max(c1, c) };
}
function select(actions, kind, a, b) {
  const range = bounds(a, b);
  if (kind === "all") actions.select(bounds(origin, end), origin);
  else if (kind === "column") actions.select({ ...range, r0: 0, r1: end.r }, { r: 0, c: a.c });
  else if (kind === "row") actions.select({ ...range, c0: 0, c1: end.c }, { r: a.r, c: 0 });
  else actions.select(range, a);
}
function pan(value, start, size) {
  const delta = value - clamp(value, start + 18, start + size - 18);
  return Math.round(clamp(delta, -40, 40));
}
function autoScroll(port, event, kind) {
  const { left, top } = port.getBoundingClientRect();
  const dx = kind === "row" ? 0 : pan(event.clientX, left, port.clientWidth);
  const dy = kind === "column" ? 0 : pan(event.clientY, top, port.clientHeight);
  const { scrollLeft, scrollTop } = port;
  port.scrollBy(dx, dy);
  return scrollLeft !== port.scrollLeft || scrollTop !== port.scrollTop;
}
// A point gesture inserts a reference only at an operand boundary. Clicking
// after a complete value still commits and selects the next cell as usual.
function pickReference(port, view) {
  const field = port.getRootNode().activeElement;
  if (!field || (field !== view.input && field !== port.closest(".tb-shell")?.querySelector(".tb-entry"))) return;
  const { selectionStart: start, selectionEnd: end, value } = field;
  if (!value.startsWith("=")) return;
  const prefix = value.slice(0, start).trimEnd();
  if (!/[+\-*/^&=<>(,:]$/u.test(prefix) || prefix.split('"').length % 2 === 0) return;
  if (/^[\w.$]/u.test(value.slice(end).trimStart())) return;
  return (range) => {
    if (!field.matches(":focus") || field.value !== value) return;
    field.setRangeText(rangeText(range), start, end, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
}
export function pointer(port, view, current, actions, edits, input, dragging) {
  let drag, last, frame;
  function track(event) {
    const { kind, from } = drag;
    const cell = view.at(event.clientX, event.clientY);
    if (drag.to?.r === cell.r && drag.to.c === cell.c) return;
    drag.to = cell;
    if (kind === "fill") {
      drag.preview = extend(current().range, cell);
      view.preview(drag.preview);
    } else if (kind === "pick") {
      drag.preview = bounds(from, cell);
      view.preview(drag.preview, true);
    } else select(actions, kind, from, cell);
  }
  function stop() {
    cancelAnimationFrame(frame);
    drag = null;
    view.preview(null);
    dragging(false);
  }
  function start(e, kind, pick) {
    const cell = view.at(e.clientX, e.clientY);
    const col = Number(e.target.closest("[data-col]")?.dataset.col);
    const from = e.shiftKey && !pick ? current().active : cell;
    drag = { id: e.pointerId, kind, pick, from, x: e.clientX, y: e.clientY, col, width: view.width(col) };
    last = drag;
    dragging(true);
    port.setPointerCapture(e.pointerId);
    if (kind !== "resize" && kind !== "fill") track(e);
  }
  port.onpointerdown = (e) => {
    if (drag || e.button || !e.isPrimary || e.target === view.input) return;
    const kind = mode(e.target);
    if (!kind) return;
    e.preventDefault();
    const pick = kind === "cell" && pickReference(port, view);
    if (pick) return start(e, "pick", pick);
    if (!input.commit()) return;
    port.focus({ preventScroll: true });
    start(e, kind);
  };
  function follow(e) {
    if (autoScroll(port, e, drag.kind)) frame = requestAnimationFrame(() => follow(e));
    track(e);
  }
  port.onpointermove = (e) => {
    if (e.pointerId !== drag?.id || drag.kind === "all") return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return;
    drag.moved = true;
    cancelAnimationFrame(frame);
    if (drag.kind === "resize") view.resize(drag.col, drag.width + e.clientX - drag.x);
    else follow(e);
  };
  port.onpointerup =
    port.onpointercancel =
    port.onlostpointercapture =
      (e) => {
        if (drag?.id !== e.pointerId) return;
        const { preview, pick } = drag;
        stop();
        if (e.type !== "pointerup" || !preview) return;
        if (!pick) edits.extend(preview);
        else {
          pick(preview);
          view.reveal(current().active);
        }
      };
  port.ondblclick = (e) => {
    if (!last || last.moved || e.target === view.input) return;
    if (last.kind === "cell") input.edit();
    if (last.kind === "resize") view.resize(last.col);
  };
  return stop;
}
