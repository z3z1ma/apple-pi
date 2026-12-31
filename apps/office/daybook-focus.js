import { button, el } from "./panes.js";
import "./daybook-sheet.css";
import "./daybook-focus.css";

// One countdown per page, not per desk. Never retain the block or its title
// when leaving the setup dialog. Throttled callbacks are not elapsed seconds.
let clock, timer, view, hud;
const pad = (value) => String(value).padStart(2, "0");
function readout(ms) {
  const seconds = Math.ceil(ms / 1000);
  const fields = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) fields.unshift(Math.floor(seconds / 3600));
  return fields.map(pad).join(":");
}
function phase() {
  if (!clock) return "Ready";
  if (!clock.left) return "Time’s up";
  return clock.deadline ? "Focusing" : "Paused";
}
function update(b) {
  const time = clock?.left ? readout(clock.left) : "Done";
  b.textContent = clock ? time : "Focus";
  b.title = clock ? `Focus timer · ${phase()} · ${time}` : "Focus timer";
  b.setAttribute("aria-label", b.title);
  b.dataset.phase = phase();
}
export function focusButton() {
  const b = button("", () => startFocus(), "dbf-trigger");
  update(b);
  return b;
}
function onCampus() {
  if (!clock?.show) {
    hud?.remove();
    hud = null;
    return;
  }
  if (!hud) {
    hud = el("div", "dbf-hud private-surface");
    const hide = button("×", () => {
      clock.show = false;
      tick();
    });
    hide.title = "Hide timer on campus";
    hide.setAttribute("aria-label", hide.title);
    hud.onkeydown = (event) => {
      if (event.key === " ") event.stopPropagation();
    };
    hud.append(focusButton(), hide);
    document.querySelector("#floor #compass")?.append(hud);
  }
  hud.style.setProperty("--left", `${clock.left / clock.total}turn`);
}
function tick() {
  clearTimeout(timer);
  if (clock?.deadline) {
    clock.left = Math.max(0, Math.min(clock.total, clock.deadline - Date.now()));
    if (clock.left) timer = setTimeout(tick, clock.left % 1000 || 1000);
    else clock.deadline = null;
  }
  onCampus();
  document.querySelectorAll(".dbf-trigger").forEach(update);
  view?.paint();
}
function pause() {
  tick();
  if (!clock?.left) return;
  clock.deadline = clock.deadline ? null : Date.now() + clock.left;
  tick();
}
function number(label, max) {
  const field = el("label", "");
  const input = el("input", "");
  input.type = "number";
  input.min = 0;
  input.max = max;
  input.inputMode = "numeric";
  field.append(input, label);
  return { field, input };
}
function duration(seconds, refresh) {
  const box = el("div", "dbf-duration");
  const mins = number("min", 1440),
    secs = number("sec", 59);
  function set(value) {
    mins.input.value = Math.floor(value / 60);
    secs.input.value = pad(value % 60);
  }
  function read() {
    const m = mins.input.valueAsNumber,
      s = secs.input.valueAsNumber;
    const total = m * 60 + s;
    if (!Number.isInteger(m) || !Number.isInteger(s) || s < 0 || s > 59 || total < 1 || total > 86400) return 0;
    return total * 1000;
  }
  set(seconds);
  box.oninput = refresh;
  box.append(mins.field, secs.field);
  for (const m of [5, 25, 50]) {
    const b = button(`${m}m`, () => {
      set(m * 60);
      refresh();
    });
    b.title = `Set ${m} minutes`;
    box.append(b);
  }
  return { box, read };
}
function dialFace() {
  const dial = el("div", "dbf-dial");
  const display = el("b", "");
  display.role = "timer";
  const state = el("span", "");
  state.role = "status";
  dial.append(state, display);
  return {
    dial,
    paint(ms) {
      display.textContent = readout(ms);
      display.classList.toggle("dbf-wide", ms >= 3600000);
      if (state.textContent !== phase()) state.textContent = phase();
      dial.style.setProperty("--left", `${clock ? clock.left / clock.total : 1}turn`);
    },
  };
}
function controls(d, block) {
  const face = dialFace();
  const prior = clock;
  const seconds = block ? Math.ceil((block.end - block.start) / 1000) : (clock?.total ?? 1500000) / 1000;
  const tooLong = seconds > 86400;
  const setup = duration(tooLong ? 1500 : seconds, () => {
    if (clock && !clock.left) {
      clock = null;
      tick();
    } else paint();
  });
  const note = el("div", "dbf-info");
  const label = el("label", "dbf-check");
  const show = el("input", "");
  show.type = "checkbox";
  show.checked = clock?.show ?? true;
  show.onchange = () => {
    if (clock) {
      clock.show = show.checked;
      tick();
    }
  };
  label.append(show, "Show clock on campus");
  const foot = el("footer", "");
  const stop = button(
    "Stop",
    () => {
      clock = null;
      tick();
    },
    "dbf-stop",
  );
  const action = button("Start", run, "db-primary");
  foot.append(
    stop,
    button("Close", () => d.close()),
    action,
  );
  d.append(face.dial, note, setup.box, label, foot);
  function run() {
    if (clock?.left) return pause();
    const total = setup.read();
    if (!total) return;
    clock = { left: total, total, deadline: Date.now() + total, show: show.checked };
    tick();
  }
  function caption(active) {
    if (active)
      return block && clock === prior
        ? "Another timer is active. Stop it to set this one."
        : "Closing this panel keeps the timer. Reloading the page ends it.";
    if (clock) return "Interval complete. Start another timer or reset.";
    if (!setup.read()) return "Set 1 second to 24 hours. Seconds: 0–59.";
    if (tooLong) return "Block exceeds 24 hours. Choose a shorter interval.";
    return block?.title ?? "Choose a duration. No notifications or time tracking.";
  }
  function paint() {
    const active = !!clock?.left;
    setup.box.hidden = active;
    stop.hidden = !clock;
    stop.textContent = active ? "Stop" : "Reset";
    action.disabled = !active && !setup.read();
    action.textContent = active ? (clock.deadline ? "Pause" : "Resume") : "Start";
    note.textContent = caption(active);
    if (clock) show.checked = clock.show;
    face.paint(clock?.left ?? setup.read());
  }
  return { paint };
}
export function startFocus(block) {
  if (view) return;
  const d = el("dialog", "db-sheet dbf-panel private-surface");
  d.setAttribute("aria-label", "Focus timer");
  const head = el("header", "");
  head.append(el("strong", "", "Focus timer"), el("small", "", "This page only"));
  d.append(head);
  view = controls(d, block);
  tick();
  d.onkeydown = (e) => e.stopPropagation();
  d.onclose = () => {
    view = null;
    d.remove();
  };
  document.body.append(d);
  d.showModal();
}
