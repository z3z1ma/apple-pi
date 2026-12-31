import { button, el } from "./panes.js";
import { focusButton } from "./daybook-focus.js";
import { addDays, dayKey, dayStart, formatTime } from "./daybook-time.js";

const tinyDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const fullDate = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const fullMonth = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" });
const tagDate = new Intl.DateTimeFormat("en", { weekday: "short" });
const paths = {
  prev: "M12 4L6 10L12 16",
  next: "M8 4L14 10L8 16",
  add: "M3 10H17M10 3V17",
  undo: "M7 3L2 8L7 13M2 8H11C17 8 18 12 17 16",
  redo: "M13 3L18 8L13 13M18 8H9C3 8 2 12 3 16",
  details: "M3 3H17V17H3ZM12 3V17",
  reload: "M17 8A7 7 0 1 1 14 4M17 2V8H11",
  lock: "M5 8H15V17H5ZM7 8V6A3 3 0 0 1 13 6V8M10 12V13",
  layers: "M2 6L10 2L18 6L10 10ZM2 10L10 14L18 10M2 14L10 18L18 14",
};
function tool(key, label, fn, text) {
  const b = button("", fn, "db-" + key);
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20"><path d="${paths[key]}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  if (text) b.append(el("span", "", text));
  return b;
}
function group(...nodes) {
  const row = el("div", "db-segment");
  row.append(...nodes);
  return row;
}
function sheet(root, title, body, ...buttons) {
  const d = el("dialog", "db-sheet db-info private-surface");
  d.setAttribute("aria-label", title);
  const head = el("header", ""),
    foot = el("footer", "");
  head.append(el("strong", "", title));
  for (const [name, fn, cls] of buttons)
    foot.append(
      button(
        name,
        () => {
          if (fn?.() !== false) d.close();
        },
        cls,
      ),
    );
  d.append(head, body, foot);
  d.onclose = () => d.remove();
  d.onkeydown = (e) => e.stopPropagation();
  root.append(d);
  d.showModal();
  return d;
}
export function confirmRemoval(root, block, remove) {
  sheet(
    root,
    "Remove time block?",
    el("div", "", `“${block.title}” will be removed from this plan.`),
    ["Cancel"],
    ["Remove", remove, "db-danger"],
  );
}
function jump(root, model, actions) {
  const date = el("input", "");
  date.type = "date";
  date.value = model.day;
  date.min = "0002-01-01";
  date.max = "9998-12-31";
  date.required = true;
  date.setAttribute("aria-label", "Date");
  const go = () => {
    if (!date.reportValidity()) return false;
    actions.date(date.value);
    return true;
  };
  const d = sheet(root, "Go to date", date, ["Cancel"], ["Go", go, "db-primary"]);
  date.onkeydown = (e) => {
    if (e.key === "Enter" && go()) d.close();
  };
}
function layers(actions) {
  const panel = el("div", "db-layers");
  const switches = {};
  for (const [key, text, hint] of [
    ["records", "Shared records", "Tasks, decisions, notes, ideas & reports"],
    ["deadlines", "Task deadlines", "Advisory · open tasks only"],
  ]) {
    const label = el("label", "db-" + key),
      input = el("input", "");
    input.type = "checkbox";
    input.onchange = () => actions.layer(key);
    input.setAttribute("aria-label", text);
    const copy = el("span", "");
    copy.append(el("b", "", text), el("small", "", hint));
    label.append(input, copy);
    panel.append(label);
    switches[key] = input;
  }
  function update(model) {
    for (const [key, node] of Object.entries(switches)) node.checked = model[key];
  }
  return { panel, update };
}
function information(root, model, actions) {
  const body = el("div", "db-explain"),
    controls = layers(actions);
  controls.update(model);
  body.append(controls.panel);
  if (model.warning) body.append(el("b", "db-warning", model.warning));
  body.append(
    el("div", "", `Local time · ${model.zone}. ${status(model)}`),
    el(
      "div",
      "",
      "This is a selection of workspace events, not a time sheet. Task titles and open deadlines reflect the latest read. Reports mark agent returns, not time spent.",
    ),
    el(
      "div",
      "",
      "Plans are private to this Space in this open copy of Office. Reloading discards them. Neither a plan nor a focus timer schedules work.",
    ),
    el(
      "small",
      "",
      "Drag to plan · N new block · T today · D / W / M change view · Page Up / Down turn pages · ⌘ or Ctrl Z undo · add Shift to redo",
    ),
  );
  sheet(root, "Calendar layers", body, ["Refresh records", actions.reload], ["Done", null, "db-primary"]);
}
function heading(model) {
  if (model.view === "week") return tinyDate.formatRange(model.start, model.end - 1);
  if (model.view === "month") return fullMonth.format(dayStart(model.day));
  return fullDate.format(model.start);
}
function title(root, actions, read) {
  const jumpTo = button("", () => jump(root, read(), actions), "db-heading");
  const stamp = el("span", "db-stamp"),
    week = el("b", ""),
    num = el("strong", ""),
    name = el("span", "db-name"),
    short = el("span", "db-abbr");
  stamp.append(week, num);
  jumpTo.append(stamp, name, short);
  function update(model) {
    const ms = dayStart(model.day);
    week.textContent = tagDate.format(ms);
    num.textContent = String(new Date(ms).getDate());
    name.textContent = heading(model);
    short.textContent = model.view === "month" ? name.textContent : tinyDate.format(ms);
    jumpTo.title = `${name.textContent} · Go to date…`;
    jumpTo.setAttribute("aria-label", jumpTo.title);
  }
  return { jumpTo, update };
}
function tools(ui, actions, read) {
  const caption = title(ui.shell, actions, read);
  const prev = tool("prev", "Previous · Page Up", () => actions.step(-1)),
    next = tool("next", "Next · Page Down", () => actions.step(1));
  const today = button("Today", actions.today, "db-today");
  today.title = "Today · T";
  const modes = ["Day", "Week", "Month"].map((label) => {
    const view = label.toLowerCase();
    const b = button(label, () => actions.view(view));
    b.dataset.view = view;
    b.title = `${label} · ${label[0]}`;
    return b;
  });
  const undo = tool("undo", "Undo plan change", () => actions.travel(false)),
    redo = tool("redo", "Redo plan change", () => actions.travel(true));
  const history = group(undo, redo);
  history.classList.add("db-history");
  const add = tool("add", "New time block · N", () => actions.edit(), "New Block");
  const nav = group(prev, today, next),
    mode = group(...modes);
  mode.classList.add("db-modes");
  ui.bar.append(nav, caption.jumpTo, mode, history, add, focusButton(), ui.details);
  return (model, plan) => {
    caption.update(model);
    undo.disabled = !plan.canUndo;
    redo.disabled = !plan.canRedo;
    for (const b of modes) b.setAttribute("aria-pressed", String(model.view === b.dataset.view));
    ui.details.setAttribute("aria-pressed", String(model.details));
  };
}
function status(model) {
  if (model.loading) return "Reading workspace…";
  if (!model.readAt) return "Records unavailable";
  return `Read at ${formatTime(model.readAt)}`;
}
function footer(ui, actions, read) {
  const info = () => information(ui.shell, read(), actions);
  const privacy = tool("lock", "Plans are private to this Space until reload", info, "Plans · this page only");
  const layers = tool("layers", "Calendar layers", info, "Layers");
  const message = button("", info, "db-read"),
    zone = el("span", "db-zone");
  const refresh = tool("reload", "Refresh shared records", actions.reload);
  ui.foot.append(privacy, layers, message, refresh, zone);
  return (model) => {
    zone.textContent = model.zone;
    zone.title = `Local time · ${model.zone}`;
    message.textContent = model.warning || status(model);
    message.classList.toggle("db-warning", !!model.warning);
    message.title = `${[model.warning, status(model)].filter(Boolean).join(" · ")} · About these records`;
    refresh.disabled = model.loading;
  };
}
function planList(model, actions) {
  const list = el("div", "db-plans");
  const start = dayStart(model.day),
    end = dayStart(addDays(model.day, 1));
  const plans = model.blocks.filter((b) => b.start < end && b.end > start);
  const date = dayKey(model.now) === model.day ? "Today" : tinyDate.format(start);
  list.append(el("b", "db-label", `${date} · My plan`));
  for (const item of plans) {
    const b = button("", () => actions.select("block", item.id));
    b.style.setProperty("--ink", `var(--db-${item.color})`);
    b.append(el("time", "", item.start < start ? "↤" : formatTime(item.start)), el("span", "", item.title));
    b.title = item.title;
    list.append(b);
  }
  if (!plans.length) list.append(button("＋  Plan a time block", () => actions.edit(), "db-empty"));
  return list;
}
function side(ui, actions) {
  const controls = layers(actions),
    wrap = el("div", "db-list");
  ui.side.append(ui.mini, el("b", "db-label", "Workspace"), controls.panel, wrap);
  let prev;
  return (model) => {
    controls.update(model);
    if (prev?.blocks !== model.blocks || prev.day !== model.day || dayKey(prev.now) !== dayKey(model.now))
      wrap.replaceChildren(planList(model, actions));
    prev = model;
  };
}
export function calendarFrame(root) {
  const shell = el("div", "db-shell private-surface");
  const ui = { shell };
  for (const name of ["bar", "body", "foot", "side", "calendar", "month", "timeline", "inspector", "mini", "status"])
    ui[name] = el("div", "db-" + name);
  ui.status.role = "status";
  ui.calendar.append(ui.month, ui.timeline);
  ui.body.append(ui.side, ui.calendar, ui.inspector);
  shell.append(ui.bar, ui.body, ui.foot, ui.status);
  root.append(shell);
  let timer, model;
  function notice(text) {
    clearTimeout(timer);
    ui.status.textContent = text;
    timer = setTimeout(() => (ui.status.textContent = ""), 4200);
  }
  function connect(actions) {
    ui.details = tool("details", "Show or hide details", actions.details, "Details");
    const read = () => model;
    const updates = [tools(ui, actions, read), footer(ui, actions, read), side(ui, actions)];
    ui.update = (next, plan) => {
      model = next;
      for (const update of updates) update(next, plan);
    };
  }
  function destroy() {
    clearTimeout(timer);
    for (const d of shell.querySelectorAll("dialog[open]")) d.close();
    shell.remove();
  }
  return Object.assign(ui, { notice, connect, destroy });
}
