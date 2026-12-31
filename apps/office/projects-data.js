import { tree, detail, lineage } from "./projects-data-query.js";

export async function index(a, focusId) {
  const rows = await window.applePi.sql(tree, [focusId ?? null, a?.id ?? null]);
  const tasks = rows.map((r) => JSON.parse(r.item));
  const total = rows[0]?.total ?? 0;
  return {
    tasks,
    focusId: rows[0]?.focusId ?? null,
    warning: total > tasks.length ? `Showing ${tasks.length} of ${total} tasks. Find older work by number.` : "",
  };
}

const kinds = {
  status: "task",
  result: "task",
  return: "work",
  state: "state",
  decision: "decisions",
  observation: "observations",
};
function titleFor(record, body) {
  if (record.title) return record.title;
  if (record.kind === "status") return `Status · ${record.status}`;
  if (record.kind === "result") return `Result · ${record.status}`;
  const text = body.trim().split("\n", 1)[0];
  if (!text) return record.ref;
  const snippet = text.slice(0, 80).replace(/[\uD800-\uDBFF]$/, "");
  return text.length > 80 ? `${snippet}…` : snippet;
}

function excerpt(value) {
  const text = value ?? "";
  const body = text.slice(0, 8000).replace(/[\uD800-\uDBFF]$/, "");
  return { body, truncated: body.length < text.length };
}
function stateValue(ref, value) {
  return ref ? { ref, deleted: value === null, ...excerpt(value) } : null;
}
function normalize(row, taskId, names) {
  const { previous, priorBody, extra, body: raw, ...r } = JSON.parse(row.item);
  const current = excerpt(raw);
  const name = r.agentId ? (names.get(r.agentId) ?? r.agentId) : "Human";
  const title = titleFor(r, current.body);
  const subtitle = [name, r.status, current.truncated ? "Excerpt" : ""].filter(Boolean).join(" · ");
  const card = {
    kind: kinds[r.kind],
    ref: r.ref,
    title,
    subtitle,
    body: current.body,
    sourceRead: !current.truncated && !extra,
    agents: r.agentId ? [r.agentId] : [],
  };
  const id = r.kind === "status" ? `${r.ref}/status/${r.revision}` : r.ref;
  const change = { ...r, ...current, id, taskId, name, title, refs: JSON.parse(row.citations), card };
  if (extra) change.supplement = { title: r.kind === "return" ? "Run result" : "Closure detail", ...excerpt(extra) };
  if (r.kind === "state") {
    change.deleted = raw === null;
    change.before = stateValue(previous, priorBody);
  }
  return change;
}
function person(row) {
  const p = JSON.parse(row.item);
  return { ...p, member: !!p.joinedAt && !p.leftAt, focused: !!p.focused, retired: !!p.retired };
}
function taskCard(task, people) {
  const { title, ref, status, blockedReason } = task;
  const agents = people.filter((p) => p.member).map((p) => p.id);
  return {
    kind: "task",
    ref,
    title,
    body: blockedReason ?? title,
    subtitle: `${status} · Live task`,
    agents,
    sourceRead: true,
  };
}
function newest(a, b) {
  return b.at.localeCompare(a.at) || (b.revision ?? 0) - (a.revision ?? 0);
}

export async function read({ id }) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid task number.");
  const rows = await window.applePi.sql(detail, [id]);
  const selected = rows.find((r) => r.type === "task");
  if (!selected) throw new Error(`Task #${id} not found. Refresh Projects.`);
  const task = JSON.parse(selected.item);
  const people = rows.filter((r) => r.type === "person").map(person);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const changes = rows
    .filter((r) => r.type === "change")
    .map((r) => normalize(r, id, names))
    .sort(newest);
  return {
    task,
    card: taskCard(task, people),
    people,
    changes,
    warning:
      selected.clipped ||
      changes.filter((c) => c.kind === "return").length === 48 ||
      changes.filter((c) => c.kind === "observation").length === 32
        ? "Showing recent records. Older work may be omitted."
        : "",
  };
}

export async function trace(change) {
  const run = Number(/^run:(\d+)$/.exec(change.ref)?.[1]);
  if (change.kind !== "return" || !Number.isSafeInteger(run)) throw new Error("Select a run return.");
  const { taskId, agentId, name } = change;
  const rows = await window.applePi.sql(lineage, [run, taskId, agentId]);
  const source = rows.find((r) => r.type === "run");
  if (!source) throw new Error("Run not found on this task. Refresh Projects.");
  const names = new Map([[agentId, name]]);
  const writes = rows.filter((r) => r.type === "change");
  const changes = writes.slice(0, 64).map((r) => normalize(r, taskId, names));
  const warning =
    writes.length > 64 || source.item > 2048
      ? "Excerpt · up to 64 directly recorded writes in the last 2,048 entries."
      : "";
  return { changes, warning };
}
