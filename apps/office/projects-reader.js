import "./projects-reader.css";
import { el, button } from "./panes.js";
import { names, page, stamp } from "./projects-reader-page.js";
import { trace } from "./projects-data.js";
import { readSource } from "./sources-library.js";

function overview({ task, card }) {
  return {
    ...task,
    kind: "task",
    id: "overview",
    card,
    body: card.body,
    refs: [],
  };
}
function cover(detail, ctx) {
  const t = detail.task;
  const head = el("header", "pjr-cover");
  const info = el("div", "pjr-caption");
  const line = el("div", "pjr-line");
  if (t.parentId) {
    const up = button(`‹ #${t.parentId}`, () => ctx.actions.open({ id: t.parentId }), "pjr-link");
    up.title = "Open parent task";
    line.append(up);
  }
  const status = el("strong", "pjr-status", [t.status, t.outcome].filter(Boolean).join(" · "));
  status.dataset.status = t.outcome || t.status;
  line.append(el("span", "", "Task #" + t.id), status);
  const summary = button("", () => ctx.overview(), "pjr-summary");
  summary.append(el("span", "", t.title));
  summary.title = `Read task details · ${t.title}`;
  summary.draggable = true;
  summary.ondragstart = (e) => ctx.api.dragCard(e, detail.card);
  info.append(line, summary);
  const icon = button("", () => ctx.overview(), "pjr-blueprint");
  icon.title = icon.ariaLabel = "Task details";
  icon.innerHTML = "<i></i><i></i><i></i>";
  const members = button(
    `${t.memberCount} ${t.memberCount === 1 ? "member" : "members"}`,
    () => ctx.actions.person(),
    "pjr-link pjr-members",
  );
  members.hidden = !detail.people.some((p) => p.member);
  members.title = "Show current members in People";
  head.append(icon, info, members);
  if (t.descriptionRef) {
    const file = button("task.md", () => ctx.inspect(t.descriptionRef), "pjr-button pjr-file");
    file.title = `Read the recorded task description · ${t.descriptionRef}`;
    head.append(file);
  }
  return head;
}
const labels = {
  return: "Returns",
  result: "Results",
  status: "Status",
  observation: "Notes",
  decision: "Decisions",
  state: "Revisions",
};
function filter(records, ctx) {
  const picker = el("select", "pjr-filter");
  picker.ariaLabel = "Show recent changes by type";
  picker.add(new Option(`Recent (${records.length})`, ""));
  for (const [key, label] of Object.entries(labels)) {
    const count = records.filter((c) => c.kind === key).length;
    if (count) picker.add(new Option(`${label} (${count})`, key));
  }
  picker.onchange = () => ctx.filter(picker.value);
  return picker;
}
function row(c, choose) {
  const b = button("", () => choose(c), "pjr-row");
  b.dataset.kind = c.kind;
  const kind = el("span", "pjr-type", names[c.kind]);
  b.title = [c.title, c.name, c.ref, c.at].filter(Boolean).join(" · ");
  const preview = c.kind === "return" ? c.body?.trim().slice(0, 160) : "";
  b.append(kind, el("bdi", "", preview || c.title), el("bdi", "pjr-by", c.name), stamp(c.at, true));
  return b;
}
function keyboard(e) {
  const item = e.target.closest(".pjr-row");
  if (!item || e.metaKey || e.ctrlKey || e.altKey) return;
  const dest = {
    ArrowDown: item.nextElementSibling,
    ArrowUp: item.previousElementSibling,
    Home: item.parentElement.firstElementChild,
    End: item.parentElement.lastElementChild,
  };
  if (!Object.hasOwn(dest, e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  const next = dest[e.key];
  next?.focus({ preventScroll: true });
  next?.click();
}
function reveal(list, b) {
  const rect = b.getBoundingClientRect(),
    log = list.getBoundingClientRect();
  if (rect.top < log.top) list.scrollTop += rect.top - log.top;
  else if (rect.bottom > log.bottom) list.scrollTop += rect.bottom - log.bottom;
}
function history(changes, frame, ctx) {
  const list = el("div", "pjr-list");
  list.onkeydown = keyboard;
  const tools = el("div", "pjr-cols");
  const menu = filter(changes, ctx);
  const back = button("", ctx.back, "pjr-link pjr-back");
  const heading = el("strong", "pjr-heading");
  tools.append(menu, back, heading, el("span", "pjr-by", "By"), el("span", "", "Date ↓"));
  frame.append(tools, list);
  const rows = new Map();
  let selected;
  function populate(records, run) {
    list.replaceChildren();
    rows.clear();
    back.hidden = !run;
    menu.hidden = !!run;
    heading.textContent = run ? `Direct writes (${records.length})` : "Change";
    if (run) {
      back.textContent = "‹ " + run.ref;
      back.title = `Back to ${run.name} · ${run.ref}`;
    }
    for (const c of records) {
      const b = row(c, ctx.choose);
      rows.set(c.id, b);
      list.append(b);
    }
    if (!records.length) list.append(el("div", "pjr-blank", "No recent changes recorded."));
  }
  function highlight(id) {
    selected?.removeAttribute("aria-current");
    selected = rows.get(id);
    if (!selected) return;
    selected.setAttribute("aria-current", "true");
    reveal(list, selected);
  }
  return { populate, highlight, menu };
}
function defaultChange(detail, saved) {
  const { changes, task } = detail;
  const previous = changes.find((c) => c.id === saved);
  if (previous) return previous;
  if (task.status === "closed") return changes.find((c) => c.kind === "result" && c.revision === task.revision);
  if (task.status === "blocked") return changes.find((c) => c.kind === "status" && c.revision === task.revision);
  return changes.find((c) => c.kind === "return" || c.kind === "state") ?? changes[0];
}
// The frame sends a chunk only when pulled. Cancel refusals as well as
// oversize bodies so the host isn't left waiting on an abandoned stream.
async function taskText(response, revision) {
  const stream = response.body?.getReader();
  try {
    if (!response.ok || !stream) throw Error("Couldn’t read task.md.");
    if (response.headers.get("x-revision") !== revision)
      throw Error("The task description changed. Refresh Projects before reading it.");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0,
      text = "";
    for (;;) {
      const { done, value } = await stream.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > 256000) throw Error("Task description too long for this reader.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await stream?.cancel().catch(() => {});
  }
}
// Only the task table supplies the path and pin. Other file citations stay
// under Sources’ project-root rules, even if they name a different task.md.
async function description(task) {
  const ref = task.descriptionRef;
  const pin = /^file:(\/[^@#\r\n]+\/task\.md)@(sha256:[a-f0-9]{64})$/.exec(ref);
  if (!pin) throw Error("No readable task description at that revision.");
  const response = await window.applePi.api.file({ path: pin[1] });
  const body = await taskText(response, pin[2]);
  return {
    kind: "brief",
    ref,
    title: `Task #${task.id} · ${task.title}`,
    subtitle: "Verified task.md",
    body,
    agents: [],
    sourceRead: true,
  };
}
function beforeCard(c) {
  return {
    kind: "state",
    sourceRead: !c.before.truncated,
    ref: c.before.ref,
    body: c.before.body,
    title: `Previous revision · ${c.title}`,
    subtitle: c.before.truncated ? "Excerpt" : "",
    agents: [],
  };
}
function reader(detail, context) {
  const { task, changes } = detail;
  const { view } = context;
  const frame = el("div", "pjr-frame");
  const alert = el("div", "pjr-notice");
  alert.role = "status";
  const ctx = {
    ...context,
    overview: () => {
      reset();
      log.populate(changes);
      choose(overview(detail));
    },
    filter,
    choose,
    trace: follow,
    inspect,
    back: () => focus(run.id),
    task,
    people: detail.people,
  };
  frame.append(cover(detail, ctx), alert);
  const log = history(changes, frame, ctx);
  let run,
    selected,
    reading,
    closed = false,
    ticket = 0,
    warning = detail.warning;
  function message(text = warning) {
    alert.textContent = text || "";
    alert.hidden = !text;
  }
  function display(c, back) {
    ticket++;
    message();
    reading?.container.remove();
    reading = page(c, { ...ctx, back });
    frame.append(reading.container);
  }
  function choose(c) {
    selected = c;
    if (!run) {
      view.taskId = task.id;
      view.revision = task.revision;
      view.change = c.id;
    }
    log.highlight(c.id);
    display(c);
  }
  function reset() {
    run = null;
    warning = detail.warning;
    log.menu.value = "";
  }
  function filter(kind) {
    reset();
    log.menu.value = kind;
    const subset = changes.filter((c) => !kind || c.kind === kind);
    log.populate(subset);
    choose(subset.find((c) => c === selected) ?? subset[0] ?? overview(detail));
  }
  function focus(id, traceRun = false) {
    const found = changes.find((c) => c.id === id);
    if (!found) {
      message("That record is not in this snapshot. Refresh to check again.");
      return false;
    }
    reset();
    log.populate(changes);
    choose(found);
    if (traceRun && found.kind === "return") void follow(found);
    return true;
  }
  async function follow(c) {
    const key = ++ticket;
    message(`Tracing ${c.ref}…`);
    try {
      const data = await trace(c);
      if (closed || ticket !== key) return;
      if (!data.changes.length) {
        message(data.warning || `No direct state writes recorded for ${c.ref}.`);
        return;
      }
      run = c;
      warning = data.warning;
      log.populate(data.changes, c);
      choose(data.changes[0]);
    } catch (error) {
      if (!closed && ticket === key) message(error.message || "Could not trace this return.");
    }
  }
  function load(ref) {
    if (ref === task.descriptionRef) return description(task);
    if (ref === selected.before?.ref) return beforeCard(selected);
    return readSource(ref, context.a.id);
  }
  async function inspect(ref) {
    const key = ++ticket;
    const previous = reading;
    message("Reading reference…");
    try {
      const prior = selected.before?.ref === ref;
      const card = await load(ref);
      if (closed || ticket !== key) return;
      const source = {
        ...card,
        card,
        kind: "source",
        deleted: prior && selected.before.deleted,
      };
      const scroll = previous.sheet.scrollTop;
      display(source, () => {
        display(selected);
        reading.sheet.scrollTop = scroll;
      });
    } catch (error) {
      if (!closed && ticket === key) message(error.message || "Could not read this reference.");
    }
  }
  function start() {
    log.populate(changes);
    const saved = view.taskId === task.id && view.revision === task.revision ? view.change : null;
    choose(saved === "overview" ? overview(detail) : (defaultChange(detail, saved) ?? overview(detail)));
  }
  return {
    frame,
    start,
    focus,
    selection: () => reading?.selection(),
    destroy() {
      closed = true;
      frame.remove();
    },
  };
}
export function projectsReader(root, a, api, state, actions) {
  const view = (state.reader ??= {});
  let current;
  function clear() {
    current?.destroy();
    current = null;
  }
  function show(task, detail) {
    clear();
    current = reader(detail, { a, api, actions, view });
    root.replaceChildren(current.frame);
    current.start();
  }
  const selection = () => current?.selection();
  document.addEventListener("selectionchange", selection);
  return {
    show,
    clear,
    update() {},
    focus: (id, traceRun) => current?.focus(id, traceRun),
    destroy() {
      clear();
      document.removeEventListener("selectionchange", selection);
    },
  };
}
