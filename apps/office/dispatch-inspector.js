import "./dispatch-inspector.css";
import { detail } from "./dispatch-data.js";
import { btn, el } from "./dispatch-ui.js";

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const stamp = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const row = () => el("div", "dp-slip-row");
const label = (text) => el("span", "dp-slip-label", text);
const note = (text) => el("div", "dp-slip-note", text);
const task = (id) => `task:${id}`;
const run = (r) => `run:${r.runId}`;
const entry = (a, r) => `entry:${a.id}/${r.entryId}`;
function time(at, format = stamp) {
  if (!at) return el("span", null, "—");
  const t = el("time", null, format.format(new Date(at)));
  t.dateTime = t.title = at;
  return t;
}
function key(id, text, fn, cls = "dp-slip-key") {
  const b = btn(text, fn, cls);
  b.dataset.key = id;
  return b;
}
function source(ref, text = ref) {
  if (!window.applePi?.open) return el("code", null, ref);
  const b = key(ref, `${text} ↗`, () => window.applePi.open(ref), "dp-slip-source");
  b.title = `Open in Apple Pi · ${ref}`;
  b.ariaLabel = `${text} · Open ${ref} in Apple Pi`;
  return b;
}
function ask({ api, a }, refs) {
  const b = key(`ask:${refs[0]}`, "Ask", () => api.compose(a, { refs }));
  b.ariaLabel = b.title = `Draft a question about ${refs[0]}`;
  return b;
}
function runRefs(a, r) {
  const refs = [run(r)];
  if (r.entryId) refs.push(entry(a, r));
  if (r.runTaskId) refs.push(task(r.runTaskId));
  return refs;
}
// Follow the board snapshot, not a possibly newer detail query. Each ledger
// row has its own Ask button with only that row’s references.
function snapshotRefs(a) {
  const refs = new Set();
  if (a.decisionRef) refs.add(a.decisionRef);
  if (a.endedAt) for (const ref of runRefs(a, a)) refs.add(ref);
  else if (a.runTaskId) refs.add(task(a.runTaskId));
  if (a.taskId) refs.add(task(a.taskId));
  return [...refs];
}
function identity({ a, all, api, readAt }) {
  const head = el("div", "dp-slip-id");
  const band = row();
  const state = [a.state];
  if (a.held && a.running) state.push("running");
  if (a.held && a.waiting) state.push("waiting");
  band.append(label(state.join(" + ")), time(readAt, clock));
  const name = el("h2", null, a.name);
  name.dir = "auto";
  name.title = a.id;
  const team = row();
  const count = all.filter((p) => p.parentId === a.id).length;
  const starter = all.find((p) => p.id === a.parentId);
  if (starter) {
    const parent = key(`parent:${starter.id}`, `From ${starter.name}`, () => api.select(starter));
    parent.title = `Started by ${starter.name} · Select agent`;
    team.append(parent);
  }
  if (count) team.append(key("team", `Team · ${count} direct →`, () => api.team(a)));
  head.append(band, name);
  if (team.childElementCount) head.append(team);
  return head;
}
function project(id, title, caption) {
  const box = el("section", "dp-slip-project");
  const top = row();
  top.append(label(caption), source(task(id)));
  box.append(top, el("strong", null, title || `Task #${id}`));
  return box;
}
function latest(ctx) {
  const { a } = ctx;
  const box = el("div", "dp-slip-latest");
  const line = row();
  line.append(label(a.endedAt ? `Last run · ${a.outcome ?? "ended"}` : "Run started"), time(a.endedAt || a.startedAt));
  const refs = row();
  refs.append(a.hasReturn ? source(run(a)) : el("code", null, run(a)));
  if (a.entryId) refs.append(source(entry(a, a), "Final entry"));
  box.append(line, refs);
  if (a.interruptionRef && !a.interrupted) {
    const prev = row();
    prev.append(label("Earlier interruption"), time(a.interruptedAt));
    const actions = row();
    actions.append(source(a.interruptionRef), ask(ctx, [a.interruptionRef]));
    box.append(prev, actions);
  }
  if (a.interrupted) box.classList.add("dp-slip-stop");
  return box;
}
function taskLabel(a) {
  const caption = a.endedAt ? "Last run" : "Run";
  return a.taskId === a.runTaskId ? `${caption} + focus` : `${caption} task`;
}
function face(ctx, feed) {
  const { a } = ctx;
  const sheet = el("section", "dp-slip-paper");
  sheet.dataset.state = a.state;
  sheet.classList.toggle("dp-slip-feed", feed);
  sheet.append(identity(ctx));
  if (a.pending) {
    const question = row();
    question.classList.add("dp-slip-pending");
    question.append(el("strong", null, a.pending === 1 ? "1 decision open" : `${a.pending} decisions open`));
    if (a.decisionRef) question.append(source(a.decisionRef));
    sheet.append(question);
  }
  if (a.runTaskId) sheet.append(project(a.runTaskId, a.runTaskTitle, taskLabel(a)));
  if (a.taskId && a.taskId !== a.runTaskId) sheet.append(project(a.taskId, a.taskTitle, "Task focus"));
  if (!a.taskId && !a.runTaskId) sheet.append(note("No focus or run task recorded"));
  if (a.runId) sheet.append(latest(ctx));
  else sheet.append(note("No runs recorded"));
  return sheet;
}
function history(ctx, r) {
  const block = el("div", "dp-slip-line");
  const who = row(),
    edges = row();
  const outcome = el("strong", null, r.outcome ?? "Ended");
  outcome.dataset.outcome = r.outcome;
  who.append(outcome, time(r.endedAt), ask(ctx, runRefs(ctx.a, r)));
  edges.append(r.hasReturn ? source(run(r)) : el("code", null, run(r)));
  if (r.runTaskId) {
    const link = source(task(r.runTaskId));
    link.dataset.key = `${run(r)}/${task(r.runTaskId)}`;
    edges.append(link);
  }
  if (r.entryId) edges.append(source(entry(ctx.a, r), "Final entry"));
  block.append(who, edges);
  return block;
}
function membership(ctx, t) {
  const box = project(t.taskId, t.taskTitle, `${t.role} · ${t.status}`);
  box.firstChild.append(ask(ctx, [task(t.taskId)]));
  return box;
}
function decision(ctx, d) {
  const item = row();
  item.classList.add("dp-slip-line");
  item.append(source(d.ref), time(d.createdAt), ask(ctx, [d.ref]));
  return item;
}
const pages = {
  runs: [
    "Runs",
    history,
    "Up to 5 ended runs · A suspension can also be a reply or a wait. Run outcomes aren’t task outcomes.",
  ],
  tasks: ["Tasks", membership, "Up to 20 current task connections. Membership doesn’t imply active work."],
  decisions: ["Decisions", decision, "Up to 8 shared decisions awaiting human input. Open a revision to review it."],
};
function ledger(ctx, data, tab, change) {
  const panel = el("section", "dp-slip-log");
  const nav = row();
  for (const [id, [title]] of Object.entries(pages)) {
    const b = key(id, title, () => change(id), "dp-slip-tab");
    b.ariaPressed = String(tab === id);
    nav.append(b);
  }
  const stampRow = row();
  stampRow.append(label("Records checked"), time(data.readAt, clock));
  panel.append(nav, stampRow);
  const [, render, help] = pages[tab];
  if (!data[tab].length) panel.append(note("No matching records."));
  for (const item of data[tab]) panel.append(render(ctx, item));
  panel.append(note(help));
  return panel;
}
function footer(ctx) {
  const { a, api } = ctx;
  const foot = el("footer", "dp-slip-foot");
  const chat = source(`agent:${a.id}`, "Chat");
  const follow = key("compose", "Draft follow-up →", () => api.compose(a, { refs: snapshotRefs(a) }), "dp-slip-draft");
  follow.title = `Review a draft about ${a.name} · Nothing sent`;
  foot.append(chat, follow);
  return foot;
}
function replace(area, ...children) {
  const active = document.activeElement;
  const wanted = area.contains(active) && active.dataset.key;
  area.replaceChildren(...children);
  if (!wanted) return;
  const button = [...area.querySelectorAll("[data-key]")].find((b) => b.dataset.key === wanted);
  (button || area.closest(".dp-slip")).focus({ preventScroll: true });
}
function ticketFor(ctx, changed) {
  if (!ctx.a) return empty();
  return face(ctx, changed && !ctx.api.getReduced?.());
}
function empty() {
  const shell = el("section", "dp-slip-empty");
  shell.append(
    label("Dispatch slip"),
    el("h2", null, "Select a teammate"),
    note("Inspect their task, recent runs and shared decisions. A follow-up starts as an unsent draft."),
  );
  return shell;
}
export function createInspector(root, api) {
  const panel = el("article", "dp-slip");
  panel.tabIndex = -1;
  const top = el("header", "dp-slip-tools");
  const scroll = el("div", "dp-slip-scroll");
  scroll.tabIndex = 0;
  const ticket = el("div"),
    lower = el("div"),
    actions = el("div");
  scroll.append(ticket, lower);
  panel.append(top, scroll, actions);
  root.append(panel);
  let ctx,
    timer,
    record,
    tab = "runs";
  function display(id) {
    tab = id;
    replace(lower, ledger(ctx, record, id, display));
  }
  async function load(selected) {
    try {
      const data = await detail(selected.a);
      if (selected !== ctx) return;
      record = data;
      display(tab);
    } catch {
      if (selected !== ctx) return;
      const retry = key("retry", "Retry", () => {
        replace(lower, note("Reading records…"));
        void load(selected);
      });
      replace(lower, note("Records unavailable. The dispatch slip is from the board."), retry);
    }
  }
  function tools(a, outside) {
    const controls = [key("back", "← Board", api.back, "dp-slip-back")];
    if (outside && a) controls.push(key("reveal", "Outside view · Reveal", () => api.reveal(a)));
    replace(top, ...controls);
  }
  function render(changed) {
    const { a } = ctx;
    replace(ticket, ticketFor(ctx, changed));
    replace(actions, ...(a ? [footer(ctx)] : []));
    if (changed) {
      scroll.scrollTop = 0;
      tab = "runs";
      record = null;
      replace(lower, ...(a ? [note("Reading records…")] : []));
    }
  }
  function show(a, all, readAt, options) {
    tools(a, options?.outside);
    if (ctx && ctx.a === a && ctx.readAt === readAt) return;
    clearTimeout(timer);
    const changed = a?.id !== ctx?.a?.id;
    const next = { api, a, all, readAt };
    ctx = next;
    render(changed);
    if (a) timer = setTimeout(() => void load(next), 140);
  }
  return {
    show,
    destroy() {
      clearTimeout(timer);
      ctx = null;
      panel.remove();
    },
  };
}
