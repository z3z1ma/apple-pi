import { emblem } from "./spotlight-plates.js";
import { button, el, carry, brief, source, stamp, taskPaper, when } from "./board-ui.js";
import { taskDetail } from "./board-data.js";
import { planner } from "./board-plan.js";

function person(api, p, card) {
  const row = el("div", "person"),
    identity = el("div", "identity");
  const face = emblem({ type: "people", id: p.id }, api);
  identity.append(el("b", null, p.name));
  if (p.focused) identity.append(el("small", null, "Focused here"));
  const meet = button("Meet", () => api.meet(p.id));
  meet.ariaLabel = `Meet ${p.name}`;
  const desk = button("Take to desk →", () => {
    if (!api.getPeople().has(p.id)) return api.notice("Not in the active directory");
    if (!api.getBag().some((c) => c.ref === card.ref)) api.carry(card);
    api.visit(p.id);
  });
  desk.ariaLabel = `Carry task in bag to ${p.name}’s desk`;
  desk.title = "Keep the source in your bag. Use Attach at the desk.";
  row.append(face, identity, meet, desk);
  return row;
}
function related(other, select) {
  const b = button("", () => select(other.id, "link"), "related");
  b.append(el("span", "number", `#${other.id}`), el("span", null, other.title), stamp(other));
  return b;
}
function family(t, index, select) {
  const section = el("div", "family");
  if (t.parent_id) {
    const parent = index.byId.get(t.parent_id);
    section.append(el("h3", null, "Parent task"), parent ? related(parent, select) : source(`task:${t.parent_id}`));
  }
  const kids = index.children.get(t.id) || [];
  if (kids.length) {
    section.append(el("h3", null, `Child tasks · ${kids.length}`));
    for (const child of kids) section.append(related(child, select));
  }
  return section;
}
function event(item) {
  const row = el("li");
  row.append(el("time", null, when(item.at)), el("strong", null, item.label));
  if (item.text) row.append(el("div", null, item.text));
  if (item.ref) row.append(source(item.ref, "Record"));
  return row;
}
function history(log, data) {
  const list = el("ol");
  for (const item of data.history) list.append(event(item));
  log.replaceChildren(list);
  if (!data.history.length) log.append(el("p", null, "No activity recorded."));
  if (data.moreHistory) log.append(el("p", "hint", "Showing the latest 80 events."));
}
function result(out, record, api, task) {
  const done = el("div", "result");
  const paper = {
    ...taskPaper(task),
    ref: record.ref,
    kind: "outcome",
    body: record.result,
    subtitle: `#${task.id} · ${record.outcome}`,
  };
  done.append(source(record.ref, "Completion"), carry(paper, api, "Carry result"));
  if (record.result) done.append(el("div", null, record.result));
  for (const ref of record.refs) done.append(source(ref));
  out.append(done);
}
async function load(t, log, out, api, reload) {
  try {
    const data = await taskDetail(t.id);
    if (!log.isConnected) return;
    if (data.revision !== t.revision) {
      log.textContent = "Task changed. Refresh the record. ";
      log.append(button("Refresh", reload));
      return;
    }
    history(log, data);
    if (data.completion) result(out, data.completion, api, t);
    if (t.status === "blocked") for (const ref of data.blocked_refs) out.append(source(ref));
  } catch {
    log.textContent = "Could not load activity or evidence. ";
    log.append(button("Retry", () => load(t, log, out, api, reload)));
  }
}
function heading(t, out) {
  const line = el("div", "line");
  line.append(stamp(t), source(`task:${t.id}`, `Task #${t.id}`));
  const meta = el("div", "meta", `Created ${when(t.created_at)}${t.creator ? ` · ${t.creator}` : ""}`);
  if (t.deadline) meta.append(el("b", null, `Deadline · ${when(t.deadline)}`));
  if (t.status === "blocked")
    out.append(el("h3", null, "Blocker"), el("div", null, t.blocked_reason || "No reason recorded."));
  if (t.status === "closed") out.append(el("h3", null, `Outcome · ${t.outcome || "unspecified"}`));
  out.dataset.status = t.status;
  if (t.outcome) out.dataset.outcome = t.outcome;
  return [line, el("h2", null, t.title), meta];
}
function dossier(t, api, plan, out, body, branch) {
  const top = el("div", "top");
  top.append(...heading(t, out));
  const card = taskPaper(t),
    tools = el("div", "tools");
  tools.append(
    button("Draft next step", () => plan.write(t), "primary"),
    button("Lay out on Chalk", () => plan.chalk(t)),
    carry(card, api, "Carry task"),
  );
  const people = el("div", "people");
  people.append(el("h3", null, `Participants · ${t.participants.length}`));
  for (const p of t.participants) people.append(person(api, p, card));
  if (!t.participants.length) people.append(el("div", "meta", "No current participants."));
  return [top, out, tools, people, branch, el("h3", null, "Task brief"), body];
}

export function sheet(root, api, select, reload) {
  let current;
  const plan = planner(root, api, () => current),
    spread = el("div", "spread"),
    page = el("article", "page"),
    ledger = el("aside", "ledger");
  page.tabIndex = -1;
  ledger.tabIndex = 0;
  ledger.ariaLabel = "Task activity";
  spread.append(page, ledger);
  root.append(spread);
  let last, relations;
  function clear(message) {
    last = null;
    page.replaceChildren(el("p", "empty", message));
    ledger.replaceChildren();
  }
  function render(t, index, force = false) {
    current = index;
    const same = t.id === last?.id;
    const branch = family(t, index, select);
    if (same && last.revision === t.revision && !force) {
      if (!relations.isEqualNode(branch)) {
        relations.replaceWith(branch);
        relations = branch;
      }
      for (const b of page.querySelectorAll(".pb-take")) b.refresh();
      return;
    }
    rebuild(t, branch, same);
  }
  function rebuild(t, branch, same) {
    const y = same ? page.scrollTop : 0,
      scroll = same ? spread.scrollTop : 0;
    const unchanged = same && t.description_revision === last.description_revision;
    const body = unchanged ? page.querySelector(".pb-body") : el("div", "body", "Reading brief…");
    const out = el("div", "out"),
      log = el("div", "log", "Reading activity…");
    const content = dossier(t, api, plan, out, body, branch);
    page.replaceChildren(...content);
    relations = branch;
    ledger.replaceChildren(el("h2", null, "Activity"), log);
    page.scrollTop = y;
    spread.scrollTop = scroll;
    if (!same) ledger.scrollTop = 0;
    const jump = button(
      "Activity ↓",
      () => {
        ledger.focus({ preventScroll: true });
        ledger.scrollIntoView({ block: "start" });
      },
      "jump",
    );
    page.querySelector(".pb-top .pb-line").append(jump);
    last = t;
    if (!unchanged) void brief(body, t, api);
    else body.querySelector(".pb-take")?.refresh();
    void load(t, log, out, api, reload);
  }
  return { page, render, clear, spread };
}
