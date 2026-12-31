import { button, el } from "./panes.js";
import {
  addDays,
  addMonths,
  atMinute,
  dayKey,
  dayStart,
  formatTime,
  minuteOf,
  monthStart,
  weekStart,
} from "./daybook-time.js";
import "./daybook-month.css";

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const caption = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const full = new Intl.DateTimeFormat("en", { dateStyle: "full", timeZone: "UTC" });
function control(text, cls, label, run) {
  const b = button(text, run, cls);
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  return b;
}
function days(ctx) {
  const first = weekStart(monthStart(ctx.day));
  const grid = Array.from({ length: 42 }, (_, i) => {
    const key = addDays(first, i),
      start = dayStart(key),
      end = dayStart(addDays(key, 1));
    return {
      key,
      start,
      end,
      blocks: ctx.blocks.filter((b) => b.start < end && b.end > start),
      records: [],
      deadlines: [],
      label: full.format(new Date(key)),
    };
  });
  const index = new Map(grid.map((d) => [d.key, d]));
  for (const event of ctx.events) {
    const d = index.get(dayKey(event.at));
    if (d) (event.kind === "deadline" ? d.deadlines : d.records).push(event);
  }
  return grid;
}
function summary(d) {
  const items = [d.label];
  if (d.blocks.length) items.push(`${d.blocks.length} planned`);
  if (d.deadlines.length) items.push(`Due: ${d.deadlines.length}`);
  if (d.records.length) items.push(`${d.records.length} records shown`);
  return items.join(" · ");
}
function dateButton(ctx, d, mini) {
  const label = mini ? summary(d) : `Open day · ${summary(d)} · Press + to plan`;
  const b = control("", "dbm-date", label, () => (mini ? ctx.actions.date(d.key) : ctx.actions.day(d.key)));
  b.append(el("span", "dbm-number", String(Number(d.key.slice(-2)))));
  if (d.key === dayKey(ctx.now)) b.setAttribute("aria-current", "date");
  if (d.key === ctx.day) b.classList.add("dbm-chosen");
  if (monthStart(d.key) !== monthStart(ctx.day)) b.classList.add("dbm-spill");
  b.tabIndex = d.key === ctx.day ? 0 : -1;
  return b;
}
function calendar(root, ctx, mini) {
  for (const name of weekdays) {
    const header = el("div", "dbm-weekday", mini ? name[0] : name.slice(0, 3));
    header.title = name;
    root.append(header);
  }
  const dates = [];
  for (const d of days(ctx)) {
    const date = dateButton(ctx, d, mini);
    dates.push(date);
    root.append(mini ? thumbnail(ctx, d, date) : cell(ctx, d, date));
  }
  root.onkeydown = (e) => {
    const i = dates.indexOf(e.target),
      step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (i < 0 || e.metaKey || e.altKey || e.ctrlKey) return;
    if (!mini && e.key === "+") {
      e.preventDefault();
      dates[i].nextElementSibling.click();
      return;
    }
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    if (!dates[i + step]) return;
    dates[i].tabIndex = -1;
    dates[i + step].tabIndex = 0;
    dates[i + step].focus();
  };
  return root;
}
function thumbnail(ctx, d, date) {
  if (ctx.view === "week" && weekStart(d.key) === weekStart(ctx.day)) date.classList.add("dbm-band");
  const marks = el("span", "dbm-dots");
  if (d.blocks.length) marks.append(el("i", "dbm-plan"));
  if (d.records.length) marks.append(el("i", "dbm-fact"));
  if (d.deadlines.length) marks.append(el("i", "dbm-due"));
  date.append(marks);
  return date;
}
export function miniMonth(ctx) {
  const root = el("div", "dbm-mini"),
    bar = el("div", "dbm-bar");
  const turn = (sign, n, label) => control(sign, "dbm-turn", label, () => ctx.actions.date(addMonths(ctx.day, n)));
  bar.append(
    turn("‹", -1, "Previous month"),
    el("strong", "", caption.format(new Date(ctx.day))),
    turn("›", 1, "Next month"),
  );
  root.append(bar);
  return calendar(root, ctx, true);
}
// The skyline counts visible points by local hour (folds share a bin).
// No interpolation between records, and no claim about time spent.
function skyline(ctx, d) {
  const bins = Array(24).fill(0);
  for (const e of d.records) bins[Math.floor(minuteOf(e.at) / 60)]++;
  const label = `${summary(d)} · Bars count shown records by local hour, midnight to midnight · Open day`;
  const row = control("", "dbm-sky", label, () => ctx.actions.day(d.key));
  const bars = el("span", "dbm-bars");
  for (const count of bins) {
    const mark = el("i", "");
    if (count) mark.style.height = `${Math.min(12, 4 + 2 * Math.log2(count))}px`;
    bars.append(mark);
  }
  row.append(bars, el("span", "", String(d.records.length)));
  return row;
}
function chip(ctx, d, item) {
  const due = item.kind === "deadline",
    kind = due ? "event" : "block";
  const time = due ? formatTime(item.at) : item.start < d.start ? "↳" : formatTime(item.start);
  const when = due
    ? `Due ${time}`
    : `${dayKey(item.start)} ${formatTime(item.start)} – ${dayKey(item.end)} ${formatTime(item.end)}`;
  const b = control("", "dbm-chip", `${when} · ${item.title}`, () => ctx.actions.select(kind, item.id));
  if (ctx.selected.kind === kind && ctx.selected.id === item.id) b.classList.add("dbm-picked");
  if (due) b.classList.add("dbm-limit");
  else b.dataset.color = item.color;
  b.append(el("span", "dbm-time", due ? `⚑ ${time}` : time), el("b", "", item.title));
  return b;
}
function cell(ctx, d, date) {
  const node = el("div", "dbm-cell");
  node.append(date);
  const start = atMinute(d.key, 540);
  const add = control("+", "dbm-add", `Plan a block · ${d.label}`, () =>
    ctx.actions.edit({ start, end: start + 3600000 }),
  );
  add.tabIndex = -1;
  node.append(add);
  const items = [...d.deadlines, ...d.blocks];
  if (items.length > 1) {
    const more = el("span", "dbm-more");
    for (let n = 1; n <= 4 && n < items.length; n++) more.append(el("span", "", `+${items.length - n}`));
    date.append(more);
  }
  const list = el("div", "dbm-list");
  for (const item of items.slice(0, 4)) list.append(chip(ctx, d, item));
  node.append(list);
  if (d.records.length) node.append(skyline(ctx, d));
  return node;
}
export function monthView(ctx) {
  const scroll = el("div", "dbm-roll");
  scroll.append(calendar(el("div", "dbm-grid"), ctx, false));
  return scroll;
}
