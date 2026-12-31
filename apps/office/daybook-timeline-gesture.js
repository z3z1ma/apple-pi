import { el } from "./panes.js";
import { atMinute, dayKey, minuteOf } from "./daybook-time.js";
import { change, clamp, create, range, scale, segment, validate } from "./daybook-timeline-layout.js";

const step = 15;
const stepPx = step * scale;
const snap = (y) => clamp(Math.floor(y / stepPx) * step, 0, 1440 - step);
const same = (a, b) => a?.start === b.start && a.end === b.end;

// A drag previews local wall times. Only release mutates the plan, once.
function proposal(from, to) {
  if (from.block) {
    const dt = Math.round((to.y - from.y) / stepPx) * step;
    return change(from.block, from.edge, to.index - from.index, dt);
  }
  const a = from.index * 1440 + snap(from.y);
  const b = to.index * 1440 + clamp(Math.round(to.y / stepPx) * step, 0, 1440);
  const start = create(from.key, snap(from.y)).start;
  if (a === b) return create(from.key, snap(from.y), step);
  const end = atMinute(to.key, b - to.index * 1440);
  const exact = minuteOf(end) === b % 1440 ? end : NaN;
  return a < b ? { start, end: exact } : { start: exact, end: start };
}

function preview(columns, times, issue) {
  for (const day of columns) {
    const p = !issue && segment(times, day);
    day.ghost.hidden = !p;
    if (!p) continue;
    day.ghost.style.top = `${p.top}px`;
    day.ghost.style.height = `${p.bottom - p.top}px`;
  }
}

function position(columns, e) {
  const rect = columns[0].node.getBoundingClientRect();
  const index = clamp(Math.floor((e.clientX - rect.left) / rect.width), 0, columns.length - 1);
  return { index, key: columns[index].key, y: e.clientY - rect.top };
}

function velocity(pos, min, max) {
  return clamp(Math.min(0, pos - min + 22) + Math.max(0, pos - max + 22), -14, 14);
}

function coordinates(root, e, tip) {
  const rect = root.getBoundingClientRect();
  tip.style.left = `${clamp(e.clientX - rect.left + 14, 4, rect.width - tip.offsetWidth - 4)}px`;
  tip.style.top = `${clamp(e.clientY - rect.top - tip.offsetHeight - 10, 4, rect.height - tip.offsetHeight - 4)}px`;
  return { x: velocity(e.clientX, rect.left + 46, rect.right), y: velocity(e.clientY, rect.top + 38, rect.bottom) };
}

export function timelineGestures({ root, roll, columns, actions, lookup, cursor }) {
  const tip = el("div", "dbt-tip");
  tip.hidden = true;
  root.append(tip);
  let drag, frame, tap;

  function draw() {
    const { from, last } = drag;
    const next = proposal(from, position(columns, last));
    if (!same(drag.next, next)) {
      const issue = validate(next);
      preview(columns, next, issue);
      drag.next = next;
      tip.hidden = false;
      tip.textContent = issue || `${dayKey(next.start).slice(5)}  ${range(next)}`;
    }
    const { x, y } = coordinates(root, last, tip);
    if (!x && !y) return;
    roll.scrollBy(x, y);
    frame = requestAnimationFrame(draw);
  }

  function clear() {
    cancelAnimationFrame(frame);
    if (!drag) return;
    const { from, id } = drag;
    drag = null;
    if (roll.hasPointerCapture(id)) roll.releasePointerCapture(id);
    tip.hidden = true;
    from.node.classList.remove("dbt-source");
    roll.classList.remove("dbt-grabbing");
    for (const day of columns) day.ghost.hidden = true;
  }

  function cancel() {
    clear();
    clearTimeout(tap?.timer);
    tap = null;
  }

  function outside(e) {
    if (tap && !tap.node.contains(e.target)) cancel();
  }
  function start(e) {
    const node = e.target.closest(".dbt-block,.dbt-plans");
    if (!node || drag || e.button || !e.isPrimary) return;
    const from = position(columns, e);
    from.node = node;
    from.block = lookup(node.dataset.id);
    from.edge = e.target.dataset.edge;
    if (!from.block) cursor(columns[from.index], snap(from.y), true);
    else node.focus({ preventScroll: true });
    clearTimeout(tap?.timer);
    drag = { id: e.pointerId, from, last: e, first: e };
    roll.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function move(e) {
    if (!drag) {
      if (!e.target.matches(".dbt-plans") || e.pointerType === "touch") return;
      const p = position(columns, e);
      cursor(columns[p.index], snap(p.y), false);
      return;
    }
    if (drag.id !== e.pointerId) return;
    const { first, from } = drag;
    if (!drag.next && Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) < 4) return;
    clearTimeout(tap?.timer);
    tap = null;
    from.node.classList.add("dbt-source");
    roll.classList.add("dbt-grabbing");
    drag.last = e;
    cancelAnimationFrame(frame);
    draw();
  }

  function click(from) {
    const b = from.block;
    const key = b?.id ?? `${from.key}:${snap(from.y)}`;
    if (tap?.key === key) {
      cancel();
      const seed = b ?? create(from.key, snap(from.y));
      const issue = validate(seed);
      if (issue) actions.notice(issue);
      else actions.edit(seed);
      return;
    }
    // Defer opening the inspector: it can reflow the second click's target.
    clearTimeout(tap?.timer);
    tap = {
      key,
      node: from.node,
      timer: setTimeout(() => {
        tap = null;
        if (b) actions.select("block", b.id);
      }, 310),
    };
  }

  function finish(e) {
    if (drag?.id !== e.pointerId) return;
    const { from, next } = drag;
    clear();
    if (e.type !== "pointerup") return cancel();
    if (!next) return click(from);
    const issue = validate(next);
    if (issue) actions.notice(issue);
    else if (!from.block) actions.edit(next);
    else if (!same(from.block, next)) actions.move(from.block.id, next);
  }

  roll.onpointerdown = start;
  roll.onpointermove = move;
  roll.onpointerup = roll.onpointercancel = roll.onlostpointercapture = finish;
  function escape(e) {
    if (e.key !== "Escape" || (!tap && !drag)) return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }
  root.addEventListener("keydown", escape, true);
  document.addEventListener("pointerdown", outside, true);
  window.addEventListener("blur", cancel);
  return {
    cancel,
    destroy() {
      cancel();
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", cancel);
      root.removeEventListener("keydown", escape, true);
    },
  };
}
