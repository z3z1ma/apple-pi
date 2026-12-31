import { button, el } from "./panes.js";
import { addDays, dayKey, formatTime, minuteOf } from "./daybook-time.js";
import { change, clamp, column, create, height, pack, range, scale, validate } from "./daybook-timeline-layout.js";
import { timelineGestures } from "./daybook-timeline-gesture.js";
import { records } from "./daybook-timeline-records.js";
import "./daybook-timeline.css";

const arrow = { ArrowUp: [0, -15], ArrowDown: [0, 15], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const pad = (n) => String(n).padStart(2, "0");
const calendar = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });

function handled(e) {
  e.preventDefault();
  e.stopPropagation();
}
function plain(e) {
  return !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing;
}
function apply(actions, times, block) {
  const issue = validate(times);
  if (issue) actions.notice(issue);
  else if (block) actions.move(block.id, times);
  else actions.edit(times);
}
function planKey(e, b, actions) {
  if (!plain(e)) return;
  if (arrow[e.key]) apply(actions, change(b, e.shiftKey ? "end" : "move", ...arrow[e.key]), b);
  else if (e.key === "Enter") actions.edit(b);
  else if (e.key === "Delete" || e.key === "Backspace") actions.remove(b.id);
  else return;
  handled(e);
}
function handle(edge) {
  const grip = el("span", "dbt-grip");
  grip.dataset.edge = edge;
  grip.title = `Drag to resize ${edge}`;
  return grip;
}
function plan(p, actions) {
  const b = p.block;
  const node = button(
    "",
    (e) => {
      if (!e.detail) actions.select("block", b.id);
    },
    "dbt-block",
  );
  const label = `${p.before ? "↤ " : ""}${b.title}${p.after ? " ↦" : ""}`;
  node.title = `${range(b)}  ${b.title}\nDrag or use arrows to move · Shift + arrows resize end · Double-click or Enter to edit`;
  node.setAttribute("aria-label", `${range(b)} ${b.title}`);
  node.dataset.id = b.id;
  node.classList.toggle("dbt-tall", p.bottom - p.top >= 50);
  node.style.setProperty("--paint", `var(--db-${b.color},#2175bc)`);
  node.style.top = `${p.top}px`;
  node.style.height = `${p.bottom - p.top - 1}px`;
  node.style.left = `${(p.index * 100) / p.group.length}%`;
  node.style.width = `calc(${100 / p.group.length}% - 2px)`;
  node.onkeydown = (e) => planKey(e, b, actions);
  node.append(el("b", "", label));
  if (p.bottom - p.top >= 34) node.append(el("span", "dbt-time", range(b)));
  if (!p.before && p.bottom - p.top >= 34) node.append(handle("start"));
  if (!p.after) node.append(handle("end"));
  return node;
}

function header(day, actions) {
  const date = new Date(`${day.key}T00:00Z`);
  const node = button("", () => actions.day(day.key), "dbt-date");
  node.title = `Open ${day.key}`;
  node.append(el("span", "", calendar.format(date)), el("b", "", String(date.getUTCDate())));
  if (day.end - day.start !== 86400000) {
    node.append(el("i", "", "↷"));
    node.title += " · Clock change. Repeated hours share a row.";
  }
  node.append(el("span", "dbt-lane", "Planned"), el("span", "dbt-lane", "Records & due"));
  return node;
}
function buildDay(key, actions) {
  const day = column(key);
  day.head = header(day, actions);
  day.node = el("div", "dbt-day");
  day.plans = el("div", "dbt-plans");
  day.rail = el("div", "dbt-rail");
  day.now = el("div", "dbt-line");
  day.ghost = el("div", "dbt-ghost");
  day.ghost.hidden = true;
  day.slot = button("", () => apply(actions, create(key, day.minute)), "dbt-slot");
  day.plans.title = "Drag or double-click to plan · Arrows to choose time · Enter to create";
  day.plans.append(day.slot, day.ghost);
  day.node.append(day.plans, day.rail, day.now);
  const weekday = new Date(`${key}T00:00Z`).getUTCDay();
  day.node.classList.toggle("dbt-weekend", weekday === 0 || weekday === 6);
  return day;
}

function ruler() {
  const node = el("div", "dbt-ruler");
  for (let h = 1; h < 24; h++) {
    const label = el("span", "", `${pad(h)}:00`);
    label.style.top = `${h * 60 * scale}px`;
    node.append(label);
  }
  return node;
}
function updateClock(day, model) {
  const today = day.key === dayKey(model.now);
  day.head.lastElementChild.textContent =
    model.deadlines === false ? "Records" : model.records === false ? "Deadlines" : "Records & due";
  day.head.classList.toggle("dbt-today", today);
  day.head.setAttribute("aria-pressed", String(day.key === model.day));
  day.node.classList.toggle("dbt-current", day.key === model.day);
  day.now.hidden = !today;
  if (!today) return;
  day.now.style.top = `${minuteOf(model.now) * scale}px`;
  day.now.title = formatTime(model.now);
}
function selected(day, selection) {
  for (const { node, block } of day.pieces) {
    node.setAttribute("aria-pressed", String(selection.kind === "block" && selection.id === block.id));
  }
  for (const { node, events } of day.groups) {
    node.setAttribute("aria-pressed", String(selection.kind === "event" && events.some((e) => e.id === selection.id)));
  }
}

// Scroll this calendar only; scrollIntoView can also move the window's ancestors.
function scrollToItem(roll, node) {
  const box = roll.getBoundingClientRect(),
    r = node.getBoundingClientRect();
  const dx = Math.min(0, r.left - box.left - 46) + Math.max(0, r.right - box.right);
  let dy = 0;
  if (!node.matches(".dbt-date") && (r.top < box.top + 38 || r.top > box.bottom - 24))
    dy = r.top - box.top - roll.clientHeight * 0.38;
  roll.scrollBy(dx, dy);
}
function equalItems(a, b) {
  return a === b || (a?.length === b.length && a.every((item, i) => item === b[i]));
}

export function daybookTimeline(root, a, api, state, actions) {
  const saved = (state.timeline ??= {});
  const frame = el("div", "dbt");
  const roll = el("div", "dbt-roll");
  const sheet = el("div", "dbt-sheet");
  const clock = el("span", "dbt-clock");
  const columns = [];
  let prev,
    initialized = false;
  root.replaceChildren(frame);
  frame.append(roll);
  roll.append(sheet);
  sheet.style.setProperty("--height", `${height}px`);
  sheet.style.setProperty("--hour", `${60 * scale}px`);
  const pins = records(frame, roll, actions);
  const gesture = timelineGestures({
    root: frame,
    roll,
    columns,
    actions,
    cursor,
    lookup: (id) => prev?.blocks.find((b) => b.id === id),
  });

  function cursor(day, minute, focus) {
    day.minute = minute;
    const label = `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
    day.slot.style.top = `${minute * scale}px`;
    day.slot.textContent = `+ ${label}`;
    day.slot.setAttribute("aria-label", `Plan ${day.key} ${label} · Arrows to change time`);
    if (focus) day.slot.focus({ preventScroll: true });
  }
  function navigate(e, day) {
    if (!plain(e) || !arrow[e.key]) return;
    handled(e);
    const [dx, dy] = arrow[e.key];
    const next = columns[columns.indexOf(day) + dx];
    if (!next) return;
    cursor(next, clamp(day.minute + dy, 0, 1425), true);
    scrollToItem(roll, next.slot);
  }
  function layout(model) {
    const week = model.view === "week";
    sheet.classList.toggle("dbt-week", week);
    const corner = el("div", "dbt-corner", "Local");
    const ticks = ruler();
    ticks.append(clock);
    sheet.replaceChildren(corner, ticks);
    columns.length = 0;
    for (let i = 0; i < (week ? 7 : 1); i++) {
      const day = buildDay(addDays(dayKey(model.start), i), actions);
      columns.push(day);
      day.head.style.gridColumn = day.node.style.gridColumn = String(i + 2);
      day.slot.onkeydown = (e) => navigate(e, day);
      day.slot.onfocus = () => {
        if (day.slot.matches(":focus-visible")) scrollToItem(roll, day.slot);
      };
      cursor(day, clamp(Math.round((roll.scrollTop + 150) / scale / 15) * 15, 0, 1425), false);
      sheet.append(day.head, day.node);
    }
  }
  function renderPlans(day, model) {
    day.pieces = pack(model.blocks, day);
    day.plans.replaceChildren(
      day.slot,
      day.ghost,
      ...day.pieces.map((p) => {
        p.node = plan(p, actions);
        return p.node;
      }),
    );
  }
  function now() {
    if (!prev || prev.view === "month") return;
    const minute = minuteOf(prev.now);
    roll.scrollTop = minute * scale - roll.clientHeight * 0.35;
    const today = columns.find((day) => day.key === dayKey(prev.now));
    if (today) scrollToItem(roll, today.head);
  }
  function paint(model, fresh) {
    const plans = fresh || !equalItems(prev.blocks, model.blocks);
    const events = fresh || !equalItems(prev.events, model.events);
    if (plans) gesture.cancel();
    if (events) pins.close();
    sheet.classList.toggle("dbt-plans-only", model.records === false && model.deadlines === false);
    if (fresh) layout(model);
    for (const day of columns) {
      if (plans) renderPlans(day, model);
      if (events)
        pins.draw(
          day,
          model.events.filter((e) => e.at >= day.start && e.at < day.end),
        );
      updateClock(day, model);
      selected(day, model.selected);
    }
    paintClock(model);
  }
  function paintClock(model) {
    clock.hidden = model.now < model.start || model.now >= model.end;
    clock.style.top = `${clamp(minuteOf(model.now) * scale, 10, height - 10)}px`;
    clock.textContent = formatTime(model.now);
  }
  function initialScroll() {
    if (saved.top != null) roll.scrollTop = saved.top;
    else if (!clock.hidden) now();
    else roll.scrollTop = 8 * 60 * scale;
    initialized = true;
    for (const day of columns) cursor(day, clamp(Math.round((roll.scrollTop + 150) / scale / 15) * 15, 0, 1425), false);
  }
  function reveal(id) {
    if (!prev || prev.view === "month") return;
    const day = columns.find((d) => d.key === prev.day) ?? columns[0];
    const piece =
      day.pieces.find((p) => p.block.id === id) ?? columns.flatMap((d) => d.pieces).find((p) => p.block.id === id);
    const target = piece?.node ?? day.node.querySelector("[aria-pressed=true]") ?? day.head;
    scrollToItem(roll, target);
    return target;
  }
  function restore(focused, changed) {
    if (!roll.clientHeight) return;
    if (!initialized) initialScroll();
    if (focused && !focused.isConnected) reveal(focused.dataset.id)?.focus({ preventScroll: true });
    else if (changed) reveal(prev.selected.id);
  }
  const observer = new ResizeObserver(() => {
    if (!prev || prev.view === "month" || !roll.clientHeight) return;
    if (!initialized) restore(null, true);
  });
  observer.observe(roll);
  function update(model) {
    if (model.view === "month") {
      gesture.cancel();
      pins.close();
      prev = { ...model };
      return;
    }
    const fresh = prev?.view !== model.view || prev.start !== model.start;
    const changed = fresh || model.day !== prev.day || model.selected.id !== prev.selected.id;
    const focused = frame.contains(document.activeElement) && document.activeElement.closest(".dbt-block");
    paint(model, fresh);
    prev = { ...model };
    restore(focused, changed);
  }
  return {
    update,
    now,
    reveal,
    destroy() {
      observer.disconnect();
      gesture.destroy();
      pins.destroy();
      if (initialized) saved.top = roll.scrollTop;
      frame.remove();
    },
  };
}
