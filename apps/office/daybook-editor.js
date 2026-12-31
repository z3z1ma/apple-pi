import { button, el } from "./panes.js";
import { dayKey, formatTime, minuteOptions, timeZone } from "./daybook-time.js";
import { blockColors, blockLimits } from "./daybook-plan.js";
import "./daybook-sheet.css";
import "./daybook-editor.css";

const minute = 60000;
function named(node, name) {
  node.setAttribute("aria-label", name);
  return node;
}
function offset(ms) {
  return new Intl.DateTimeFormat("en", { timeZoneName: "longOffset" })
    .formatToParts(ms)
    .find((p) => p.type === "timeZoneName").value;
}
// Reject skipped times instead of silently moving the plan. During a fold,
// both instants must be reachable (including half-hour offset changes).
function choices(key, time) {
  if (!key || !time) return [];
  const [h, m] = time.split(":").map(Number);
  return minuteOptions(key, h * 60 + m);
}
function endpoint(name, initial) {
  const row = el("div", "dbe-end");
  const date = named(el("input", ""), `${name} date`);
  const time = named(el("input", ""), `${name} time`);
  const fold = named(el("select", ""), `${name} UTC offset`);
  date.type = "date";
  time.type = "time";
  row.append(el("b", "", name), date, time, fold);
  let exact;
  function set(ms) {
    exact = ms;
    date.value = dayKey(ms);
    time.value = formatTime(ms);
    update();
  }
  function update() {
    const options = choices(date.value, time.value);
    fold.hidden = options.length < 2;
    fold.replaceChildren();
    if (!fold.hidden) {
      for (const ms of options) fold.add(new Option(offset(ms), String(ms)));
      fold.selectedIndex = options.findIndex((ms) => exact >= ms && exact < ms + minute) === 1 ? 1 : 0;
    }
  }
  function read() {
    if (!date.value || !time.value) throw Error(`Set a ${name.toLowerCase()} date and time.`);
    const value = fold.hidden ? choices(date.value, time.value)[0] : Number(fold.value);
    if (!Number.isFinite(value)) throw Error(`${name} time does not exist on this date in ${timeZone()}.`);
    return exact >= value && exact < value + minute ? exact : value;
  }
  date.oninput = time.oninput = update;
  set(initial);
  return { row, read, set };
}
function duration(ms) {
  const mins = Math.floor(ms / minute);
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return [hours && `${hours} hr`, rest && `${rest} min`, ms % minute && `${(ms % minute) / 1000} sec`]
    .filter(Boolean)
    .join(" ");
}
function schedule(start, end) {
  const box = el("section", "dbe-schedule");
  const from = endpoint("Start", start),
    to = endpoint("End", end);
  const strip = el("div", "dbe-strip");
  const result = el("b", "dbe-duration");
  const warning = el("span", "dbe-error");
  warning.role = "status";
  let span = end - start;
  function read() {
    const start = from.read(),
      end = to.read();
    if (end - start < minute) throw Error("End must be at least a minute after start.");
    return { start, end };
  }
  function sync(shift) {
    try {
      if (shift) to.set(from.read() + span);
      const interval = read();
      span = interval.end - interval.start;
      result.textContent = duration(span);
      warning.textContent = "";
    } catch (e) {
      result.textContent = "";
      warning.textContent = e.message;
    }
  }
  from.row.oninput = () => sync(true);
  to.row.oninput = () => sync(false);
  for (const mins of [15, 30, 60, 90]) {
    const b = button(`${mins}m`, () => {
      span = mins * minute;
      sync(true);
    });
    b.title = `Set duration to ${mins} minutes`;
    strip.append(b);
  }
  strip.append(result);
  box.append(from.row, to.row, strip, warning, el("small", "", `${timeZone()} · Moving the start keeps the duration.`));
  sync(false);
  return { box, read };
}
function palette(selected) {
  const row = el("div", "dbe-colors");
  const group = named(el("div", ""), "Block color");
  group.role = "group";
  for (const key of blockColors) {
    const b = named(
      button("", () => choose(key)),
      key,
    );
    b.title = key;
    b.dataset.color = key;
    group.append(b);
  }
  function choose(key) {
    selected = key;
    for (const b of group.children) b.setAttribute("aria-pressed", String(b.dataset.color === key));
  }
  choose(selected);
  row.append(el("b", "", "Color"), group);
  return { row, read: () => selected };
}
function fields(dialog, initial) {
  const title = named(el("input", "dbe-title"), "Block title");
  title.placeholder = "What do you want to make time for?";
  title.value = initial.title ?? "";
  title.maxLength = blockLimits.title;
  title.autofocus = true;
  const note = named(el("textarea", ""), "Notes");
  note.maxLength = blockLimits.notes;
  note.placeholder = "Notes (optional)";
  note.value = initial.notes ?? "";
  const start = initial.start ?? Math.ceil(Date.now() / (15 * minute)) * 15 * minute;
  const times = schedule(start, initial.end ?? start + 30 * minute);
  const color = palette(initial.color ?? "blue");
  dialog.append(title, times.box, color.row, note);
  if (initial.ref) dialog.append(el("code", "dbe-ref", initial.ref));
  return () => {
    if (!title.value.trim()) {
      title.focus();
      throw Error("Give this block a title.");
    }
    return { ...initial, ...times.read(), title: title.value.trim(), notes: note.value, color: color.read() };
  };
}
export function editBlock(root, initial, save) {
  const name = initial.id ? "Edit time block" : "New time block";
  const d = named(el("dialog", "db-sheet dbe-editor private-surface"), name);
  const head = el("header", "");
  head.append(el("strong", "", name), el("small", "", "Private · this page"));
  d.append(head);
  const read = fields(d, initial);
  const error = el("span", "dbe-error");
  error.role = "alert";
  function clearError() {
    error.textContent = "";
  }
  d.oninput = clearError;
  d.addEventListener("click", clearError, true);
  function submit() {
    try {
      if (save(read()) === false) throw Error("Couldn’t save this block.");
      d.close();
    } catch (e) {
      const inline = d.querySelector(".dbe-schedule .dbe-error");
      const target = inline.textContent === e.message ? inline : error;
      target.textContent = e.message;
      target.scrollIntoView({ block: "nearest" });
    }
  }
  const foot = el("footer", "");
  foot.append(
    button("Cancel", () => d.close()),
    button(initial.id ? "Save" : "Add Block", submit, "db-primary"),
  );
  d.append(error, foot);
  d.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing && (e.metaKey || e.ctrlKey || e.target.matches(".dbe-title"))) {
      e.preventDefault();
      submit();
    }
  };
  d.onclose = () => d.remove();
  root.append(d);
  d.showModal();
  return d;
}
