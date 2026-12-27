// Shared by the agent and the page. Read the graph, heads, attributions and
// questions in ONE SQLite snapshot. A second call could splice two histories.
export const undertakingKinds = [
  "intent",
  "plan",
  "finding",
  "experiment",
  "question",
  "resource",
  "opportunity",
  "dissent",
];

export async function undertakingInputs(sql, inputs, task = null, selection = null) {
  const rows = await sql(
    `WITH RECURSIVE
    roots(ref) AS (
      SELECT ref FROM state_current WHERE scope=? AND key GLOB 'undertaking/*'
    ),
    graph(ref) AS (
      SELECT ref FROM roots UNION SELECT 'decision:'||id||'@'||revision FROM elicitations WHERE task_id=?
      UNION SELECT value FROM json_each(?)
      UNION SELECT ? WHERE ? IS NOT NULL
      UNION SELECT i.input FROM graph g JOIN work_citations i ON i.source=g.ref
    )
    SELECT 'node' AS type, g.ref, json_object(
      'key',s.key,'scope',s.scope,'revision',s.id,
      'now',(SELECT current FROM state_revisions WHERE ref=g.ref),
      'value',CASE WHEN s.key GLOB 'undertaking/*' THEN s.value END,
      'refs',json((SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=g.ref)),
      'author',coalesce(t.name,'Unattributed'),'changed_by',s.changed_by,'created_at',s.created_at,
      'authorState',CASE WHEN t.retired_at IS NOT NULL THEN 'retired' WHEN t.held THEN 'held' ELSE coalesce(t.state,'unknown') END,
      'question',CASE WHEN d.id IS NOT NULL THEN 'decision:'||d.id||'@'||d.revision END,
      'status',d.status,'existsRevision',v.revision IS NOT NULL
    ) AS data
    FROM graph g LEFT JOIN state_events s ON s.ref=g.ref
    LEFT JOIN trajectories t ON t.id=s.changed_by
    LEFT JOIN elicitations d ON d.id=CAST(substr(g.ref,10) AS INTEGER) AND g.ref GLOB 'decision:*@*'
    LEFT JOIN decision_revisions v ON v.decision_id=d.id AND v.revision=CAST(substr(g.ref,instr(g.ref,'@')+1) AS INTEGER)
    UNION ALL SELECT 'task',NULL,json_object('id',id,'title',title,'status',status,'blocked',blocked_reason) FROM tasks WHERE id=?
    UNION ALL SELECT 'decision','decision:'||id||'@'||revision,json_object(
      'id',id,'revision',revision,'title',json_extract(spec,'$.title'),'status',status,
      'answer',json(answer),'resolved_by',json(resolved_by),'created_at',created_at,'resolved_at',resolved_at,
      'successors',(SELECT json_group_array(replace(successor,'elicitation:','decision:')) FROM decision_updates
        WHERE decision='elicitation:'||e.id AND kind='revisited')
    ) FROM elicitations e WHERE task_id=?`,
    [task === null ? null : `task:${task}`, task, JSON.stringify(inputs), selection, selection, task, task],
  );
  return decodeUndertaking(rows, task);
}

function decodeUndertaking(rows, task) {
  const graph = new Map();
  const decisions = [];
  let info;
  for (const { type, ref, data } of rows) {
    const node = JSON.parse(data);
    if (type === "task") info = node;
    if (type === "decision") decisions.push({ ref, ...node });
    if (type !== "node") continue;
    node.value = JSON.parse(node.value);
    node.head = node.scope === `task:${task}` && node.key?.startsWith("undertaking/") && node.now === ref;
    graph.set(ref, node);
  }
  if (task !== null && !info) throw new Error(`No task ${task}.`);

  // Pinned history and the subject of a challenge are citations, not live
  // assumptions. Stop at that edge, not globally: another path may track it.
  function trackedInputs(roots) {
    const seen = new Set(roots);
    const required = new Set(roots);
    for (const ref of seen) {
      const node = graph.get(ref);
      for (const input of liveCitations(node)) {
        seen.add(input);
        // Some other writers cite their own predecessor. Keep following its
        // evidence but don't insist that both versions are simultaneously live.
        const source = graph.get(input);
        if (!node.key || node.key !== source.key || node.scope !== source.scope) required.add(input);
      }
    }
    return required;
  }

  function trace(roots) {
    const changed = [],
      expected = [],
      pending = [];
    for (const ref of trackedInputs(roots)) {
      const node = graph.get(ref);
      if (ref.startsWith("state:") && /@\d+$/.test(ref)) {
        expected.push(ref);
        if (node.now !== ref) changed.push({ ref, now: node.now });
      }
      if (/^decision:[1-9]\d*@[1-9]\d*$/.test(ref)) {
        expected.push(ref);
        const now = node.status === "cancelled" ? null : node.question;
        if (ref !== now) changed.push({ ref, now });
        else if (node.status === "pending") pending.push(ref);
      }
    }
    return { changed, expected, pending };
  }
  return { graph, trace, task: info, decisions: decisions.sort((a, b) => b.id - a.id) };
}

function liveCitations({ value, refs }) {
  const pins = Array.isArray(value?.pins) ? value.pins : [];
  const target = value?.kind === "dissent" ? value.target : undefined;
  return refs.filter((input) => input !== target && !pins.includes(input));
}

function validUndertakingLinks(value, refs) {
  const { kind, target, pins = [], previous, outputs = [] } = value;
  if (kind === "dissent" ? !refs.includes(target) : target !== undefined) return false;
  const subset = (list) => Array.isArray(list) && list.every((input) => refs.includes(input));
  return subset(pins) && subset(outputs) && (previous === undefined || pins.includes(previous));
}

function validUndertakingFields(value) {
  const { kind, title, body = "", reason } = value;
  if (!undertakingKinds.includes(kind) || typeof title !== "string" || !title.trim() || typeof body !== "string")
    return false;
  if (reason !== undefined && typeof reason !== "string") return false;
  return kind === "opportunity" ? ["open", "claimed", "finished"].includes(value.phase) : value.phase === undefined;
}

function undertakingRecord(address, node, trace) {
  const { key, value, revision, refs, author, authorState, changed_by, created_at } = node;
  const { kind, title, body = "", pins = [], phase, target, reason, previous, outputs } = value;
  return {
    id: key.slice("undertaking/".length),
    ref: address,
    revision,
    kind,
    title,
    body,
    refs,
    pins,
    target,
    phase,
    reason,
    previous,
    outputs,
    author,
    authorState,
    changed_by,
    created_at,
    dissent: [],
    ...trace(liveCitations(node)),
  };
}

function undertakingProblem({ key, value, refs, scope }, task) {
  if (!key?.startsWith("undertaking/") || scope !== `task:${task}` || !value) return "Not a record in this undertaking";
  if (!validUndertakingFields(value) || !validUndertakingLinks(value, refs)) return "Malformed record";
}

function attachDissent(heads, decisions, selected) {
  const subjects = new Map([...heads, ...decisions].map((item) => [item.ref, item]));
  if (selected) subjects.set(selected.ref, selected);
  for (const item of heads) if (item.target) subjects.get(item.target)?.dissent.push(item.ref);
}

export async function undertaking(sql, task, ref) {
  const { graph, trace, decisions, task: info } = await undertakingInputs(sql, [], task, ref);
  const heads = [],
    warnings = [];
  let selected;
  for (const [address, node] of graph) {
    if (!node.head && address !== ref) continue;
    const problem = undertakingProblem(node, task);
    if (problem) {
      warnings.push(`${problem}: ${address}`);
      continue;
    }
    const record = undertakingRecord(address, node, trace);
    if (node.head) heads.push(record);
    if (address === ref) selected = record;
  }
  for (const item of decisions) {
    item.dissent = [];
    item.refs = graph.get(item.ref).refs;
    Object.assign(item, trace(item.refs));
  }
  attachDissent(heads, decisions, selected);
  return { task: info, heads: heads.sort((a, b) => b.revision - a.revision), decisions, warnings, selected };
}
