import { revealThread } from "./threads.js";
import { createPlan } from "./daybook-plan.js";
import { addDays, addMonths, atMinute, dayKey, dayStart, weekStart, monthStart, timeZone } from "./daybook-time.js";
import { readDaybook } from "./daybook-data.js";
import { editBlock } from "./daybook-editor.js";
import { startFocus } from "./daybook-focus.js";
import { daybookTimeline } from "./daybook-timeline.js";
import { daybookInspector } from "./daybook-inspector.js";
import { monthView, miniMonth } from "./daybook-month.js";
import { calendarFrame, confirmRemoval } from "./daybook-controls.js";
import "./daybook.css";

// The window can belong to a saved layout. The plan and its history never do.
const sessions = new Map();
function session(space) {
  if (!sessions.has(space))
    sessions.set(space, {
      plan: createPlan(),
      day: dayKey(),
      view: "week",
      selected: { kind: "day" },
      details: false,
      records: true,
      deadlines: true,
    });
  return sessions.get(space);
}
function range(key, length) {
  return { start: dayStart(key), end: dayStart(addDays(key, length)) };
}
function visible({ view, day }) {
  if (view === "day") return range(day, 1);
  if (view === "week") return range(weekStart(day), 7);
  return range(weekStart(monthStart(day)), 42);
}
// A single read feeds all three views, including spill days. Discard stale
// work between sources as well as on arrival, even on a rapid A → B → A.
function journal(state, draw) {
  let batch,
    shown = [],
    ticket = 0;
  function filter() {
    shown = batch.events.filter((e) => (e.kind === "deadline" ? state.deadlines : state.records));
  }
  async function fetch(page) {
    const serial = ++ticket;
    const current = () => ticket === serial;
    let result;
    try {
      result = await readDaybook(page.start, page.end, current);
    } catch {
      result = { events: [], warning: "Shared records unavailable" };
    }
    if (!current()) return;
    batch = { ...page, ...result, loading: false, readAt: Date.now() };
    filter();
    draw();
  }
  function read(reload) {
    const page = range(weekStart(monthStart(state.day)), 42);
    const same = batch?.start === page.start && batch.end === page.end;
    if (!same || reload) {
      if (!same) {
        batch = { ...page, events: [], warning: "" };
        filter();
      }
      batch.loading = true;
      void fetch(page);
    }
    const { warning, loading, readAt } = batch;
    return { events: shown, warning, loading, readAt };
  }
  return {
    read,
    filter,
    stop() {
      ticket++;
    },
  };
}
function allowed(day) {
  // Leave room for the six-week grid on both sides of a year boundary.
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= "0002-01-01" && day <= "9998-12-31" && Number.isFinite(dayStart(day))
  );
}
function page({ view, day }, step) {
  if (view === "month") return addMonths(day, step);
  return addDays(day, step * (view === "week" ? 7 : 1));
}
function choose(state, block) {
  const { start, end } = range(state.day, 1);
  if (block.end <= start || block.start >= end) state.day = dayKey(block.start);
  state.selected = { kind: "block", id: block.id };
}
function plans(root, state, draw, notice, views) {
  const { plan } = state;
  function save(data) {
    if (!allowed(dayKey(data.start)) || !allowed(dayKey(data.end)))
      throw Error("Choose dates between years 2 and 9998.");
    const block = data.id ? plan.update(data.id, data) : plan.add(data);
    choose(state, block);
    draw();
    return true;
  }
  function edit(seed) {
    const start = state.day === dayKey() ? undefined : atMinute(state.day, 9 * 60);
    editBlock(root, seed ?? { start }, (data) => {
      save(data);
      views.timeline.reveal(state.selected.id);
    });
  }
  function move(id, { start, end }) {
    try {
      return save({ id, start, end });
    } catch (e) {
      notice(e.message);
      return false;
    }
  }
  function remove(id) {
    const block = plan.blocks.find((b) => b.id === id);
    if (!block) return;
    confirmRemoval(root, block, () => {
      if (!plan.remove(id)) return;
      state.selected = { kind: "day" };
      draw();
      notice("Block removed · Undo to restore");
    });
  }
  function travel(redo) {
    const old = plan.blocks;
    if (!(redo ? plan.redo() : plan.undo())) return;
    const prior = new Set(old);
    const changed = plan.blocks.find((b) => !prior.has(b));
    if (changed) choose(state, changed);
    else state.selected = { kind: "day" };
    draw();
    if (changed) views.timeline.reveal(changed.id);
    notice(redo ? "Plan change redone" : "Plan change undone");
  }
  return { edit, move, remove, travel, focus: startFocus };
}
function navigation(ui, state, records, views, draw) {
  function date(key, view = state.view) {
    if (!allowed(key)) return ui.notice("Choose a date between years 2 and 9998.");
    state.day = key;
    state.view = view;
    state.selected = { kind: "day" };
    if (ui.shell.clientWidth < 800) state.details = false;
    draw();
  }
  function select(kind, id) {
    if (kind === "block") {
      const item = state.plan.blocks.find((b) => b.id === id);
      if (!item) return;
      choose(state, item);
    } else {
      if (kind === "event") {
        const item = records.read().events.find((e) => e.id === id);
        if (!item) return;
        state.day = dayKey(item.at);
      }
      state.selected = { kind, id };
    }
    state.details = true;
    draw();
  }
  function close() {
    state.details = false;
    draw();
    ui.details.focus({ preventScroll: true });
  }
  return {
    date,
    day: (key) => date(key, "day"),
    step: (n) => date(page(state, n)),
    select,
    close,
    today() {
      date(dayKey());
      views.timeline.now();
    },
    details() {
      if (state.details) return close();
      state.details = true;
      draw();
    },
    view(key) {
      state.view = key;
      if (ui.shell.clientWidth < 800) state.details = false;
      draw();
    },
    layer(key) {
      state[key] = !state[key];
      records.filter();
      draw();
    },
    reload() {
      draw(true);
    },
  };
}
function shortcuts(e, actions, state) {
  if (
    e.altKey ||
    e.defaultPrevented ||
    e.isComposing ||
    e.target.closest("dialog,input,textarea,select,[contenteditable]")
  )
    return;
  if (e.metaKey || e.ctrlKey) {
    if (e.key.toLowerCase() !== "z") return;
    actions.travel(e.shiftKey);
  } else {
    const run = {
      n: () => actions.edit(),
      t: actions.today,
      d: () => actions.view("day"),
      w: () => actions.view("week"),
      m: () => actions.view("month"),
      PageUp: () => actions.step(-1),
      PageDown: () => actions.step(1),
      Escape: state.details && actions.close,
    }[e.key];
    if (!run) return;
    run();
  }
  e.preventDefault();
  e.stopPropagation();
}
function layout(ui, model) {
  const { details, view } = model;
  const overlay = details && ui.shell.clientWidth < 800;
  ui.shell.classList.toggle("db-open", details);
  ui.inspector.hidden = !details;
  ui.month.hidden = view !== "month";
  ui.timeline.hidden = view === "month";
  ui.calendar.inert = overlay;
}
function mount(root, next, preserve = false) {
  const old = root.firstElementChild;
  const position = old && [old.scrollLeft, old.scrollTop];
  const focused = root.contains(document.activeElement);
  root.replaceChildren(next);
  if (position && preserve) next.scrollTo(...position);
  if (focused) next.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
}
function calendar(ui, model, actions, prev) {
  const sameDay = prev && dayKey(prev.now) === dayKey(model.now);
  const fields = ["blocks", "events", "selected", "day", "view", "loading", "warning"];
  if (sameDay && fields.every((k) => model[k] === prev[k])) return;
  const ctx = { ...model, actions };
  mount(ui.mini, miniMonth(ctx));
  if (model.view === "month") mount(ui.month, monthView(ctx), model.start === prev?.start);
  else ui.month.replaceChildren();
}
export function daybook(root, a, api) {
  const state = session(api.space),
    views = {};
  const records = journal(state, draw);
  const ui = calendarFrame(root);
  const actions = {
    ...plans(ui.shell, state, draw, ui.notice, views),
    ...navigation(ui, state, records, views, draw),
    notice: ui.notice,
    thread: (ref) => revealThread(api, ref),
  };
  ui.connect(actions);
  views.timeline = daybookTimeline(ui.timeline, a, api, state, actions);
  views.inspector = daybookInspector(ui.inspector, a, api, state, actions);
  let prev,
    timer,
    closed = false;
  function draw(reload = false) {
    if (closed) return;
    const model = {
      ...visible(state),
      ...records.read(reload),
      day: state.day,
      view: state.view,
      selected: state.selected,
      details: state.details,
      records: state.records,
      deadlines: state.deadlines,
      blocks: state.plan.blocks,
      now: Date.now(),
      zone: timeZone(),
    };
    if (model.selected.kind === "event" && !model.loading && !model.events.some((e) => e.id === model.selected.id)) {
      model.selected = state.selected = { kind: "day" };
    }
    layout(ui, model);
    ui.update(model, state.plan);
    calendar(ui, model, actions, prev);
    views.timeline.update(model);
    views.inspector.update(model);
    prev = model;
  }
  function tick() {
    draw();
    timer = setTimeout(tick, 60020 - (Date.now() % 60000));
  }
  const owner = root.closest(".os-pane") ?? root;
  const keys = (e) => shortcuts(e, actions, state);
  owner.addEventListener("keydown", keys);
  const observer = new ResizeObserver(() => layout(ui, state));
  observer.observe(ui.shell);
  tick();
  return () => {
    closed = true;
    clearTimeout(timer);
    observer.disconnect();
    records.stop();
    owner.removeEventListener("keydown", keys);
    views.timeline.destroy();
    views.inspector.destroy();
    ui.destroy();
  };
}
