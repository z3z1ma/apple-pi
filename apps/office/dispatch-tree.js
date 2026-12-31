// The host's starter links, not inferred task teams. Missing starters become
// roots; the explicit stack also bounds traversal for a damaged cyclic link.
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function tree({ agents, readAt }) {
  const byId = new Map(agents.map((a) => [a.id, a])),
    children = new Map(),
    sorted = agents.slice().sort((a, b) => names.compare(a.name, b.name) || a.id.localeCompare(b.id));
  for (const a of sorted) {
    const key = byId.has(a.parentId) ? a.parentId : null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(a);
  }
  const all = [],
    ranges = new Map();
  let leaves = 0;
  function add(start) {
    const stack = [{ agent: start, depth: 0 }];
    while (stack.length) {
      const { agent, depth, range } = stack.pop();
      if (range) {
        range.end = all.length;
        if (range.end === range.start + 1) leaves++;
        range.leaves = leaves - range.leaves;
        continue;
      }
      if (ranges.has(agent.id)) continue;
      const row = { start: all.length, depth, leaves };
      ranges.set(agent.id, row);
      all.push(agent);
      stack.push({ range: row });
      const group = children.get(agent.id) ?? [];
      for (let i = group.length - 1; i >= 0; i--) stack.push({ agent: group[i], depth: depth + 1 });
    }
  }
  for (const a of children.get(null) ?? []) add(a);
  for (const a of sorted) if (!ranges.has(a.id)) add(a);
  return { all, ranges, byId, readAt, leaves };
}

export const channels = [
  ["all", "All", "All matching agents"],
  ["running", "Running", "Host state: running"],
  ["waiting", "Waiting", "Host state: waiting on a select"],
  ["held", "Held", "Host state: held"],
  ["idle", "Idle", "Host state: idle"],
  ["interrupted", "Interrupted", "Agents whose latest run was interrupted · may overlap states"],
  ["pending", "Decision", "Agents with shared decisions awaiting a person · may overlap states"],
];
function index(a) {
  const fields = [a.name, `agent:${a.id}`, a.taskTitle, a.runTaskTitle];
  if (a.taskId) fields.push(`task:${a.taskId} #${a.taskId}`);
  if (a.runTaskId) fields.push(`task:${a.runTaskId} #${a.runTaskId}`);
  if (a.runId) fields.push(`run:${a.runId}`);
  if (a.decisionRef) fields.push(a.decisionRef);
  return fields.join(" ").toLowerCase();
}
function members({ all, ranges }, teamId) {
  if (!teamId) return all;
  const branch = ranges.get(teamId);
  return branch ? all.slice(branch.start, branch.end) : [];
}
export function view(data, { teamId, leaves, query, channel }) {
  const scope = members(data, teamId);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const counts = Object.fromEntries(channels.map(([key]) => [key, 0]));
  const agents = [];
  for (const a of scope) {
    const r = data.ranges.get(a.id);
    if (leaves && r.end - r.start > 1) continue;
    if (terms.length) {
      const text = index(a);
      if (!terms.every((t) => text.includes(t))) continue;
    }
    counts.all++;
    counts[a.state]++;
    if (a.interrupted) counts.interrupted++;
    if (a.pending) counts.pending++;
    if (matches(a, channel)) agents.push(a);
  }
  return { counts, agents };
}
function matches(a, key) {
  if (key === "interrupted" || key === "pending") return !!a[key];
  return key === "all" || key === a.state;
}
