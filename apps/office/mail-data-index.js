// Seek recent human sends, not recent entries (mostly tool traffic). A send
// to several desks has one distinct conversation per addressed delivery.
// Sample this desk separately so a busy workspace needn't drown it out.
const threads = `WITH recent AS MATERIALIZED (
  SELECT id FROM messages WHERE sender_id IS NULL AND kind='message'
  ORDER BY created_at DESC,id DESC LIMIT 96
), shared AS MATERIALIZED (
  SELECT message_id AS id FROM network_chat ORDER BY message_id DESC LIMIT 24
), desk AS MATERIALIZED (
  SELECT message_id,trajectory_id,entry_id,reason,wake FROM deliveries WHERE trajectory_id=?1 ORDER BY message_id DESC LIMIT 384
), addressed AS MATERIALIZED (
  SELECT d.message_id,d.trajectory_id,d.entry_id FROM (SELECT id FROM recent UNION ALL SELECT id FROM shared) r
    CROSS JOIN deliveries d ON d.message_id=r.id
    WHERE (d.reason!='participant' OR d.wake) AND d.entry_id IS NOT NULL LIMIT 192
), candidates AS MATERIALIZED (
  SELECT * FROM addressed UNION
  SELECT d.message_id,d.trajectory_id,d.entry_id FROM desk d
    WHERE (d.reason!='participant' OR d.wake) AND d.entry_id IS NOT NULL
)
SELECT 'thread' kind,'entry:'||t.id||'/'||e.id ref,t.id agentId,t.name,e.seq,m.created_at at,
 'conversation' status,n.sender network,json_array_length(m.attachments) attachments,substr(m.body,1,480) prose,coalesce(n.sender,p.person_name,'Human') author
FROM candidates c CROSS JOIN messages m ON m.id=c.message_id
CROSS JOIN trajectories t ON t.id=c.trajectory_id
CROSS JOIN entries e ON e.trajectory_id=t.id AND e.id=c.entry_id
LEFT JOIN network_attribution n ON n.message_id=m.id LEFT JOIN message_people p ON p.message_id=m.id
LEFT JOIN network_chat h ON h.message_id=m.id
WHERE m.sender_id IS NULL AND ((m.kind='message' AND n.sender IS NULL) OR h.message_id IS NOT NULL)
ORDER BY (t.id=?1 AND row_number() OVER (PARTITION BY t.id ORDER BY m.created_at DESC,m.id DESC)<=12) DESC,
 at DESC,m.id DESC,t.id LIMIT 72`;

// A silent wait is not a return. Use the host outcome as-is: even a normal
// final prose response may end a run with outcome 'suspended'.
const work = `WITH recent AS MATERIALIZED (
  SELECT id FROM coordination_runs WHERE ended_at IS NOT NULL ORDER BY ended_at DESC,id DESC LIMIT 240
), desk AS MATERIALIZED (
  SELECT id FROM coordination_runs WHERE trajectory_id=?1 ORDER BY id DESC LIMIT 48
), candidates AS MATERIALIZED (SELECT * FROM recent UNION SELECT * FROM desk)
SELECT 'work' kind,'run:'||run_id ref,trajectory_id agentId,agent name,ended_at at,outcome status,task_id,
 substr(CASE WHEN length(trim(body)) THEN body ELSE result END,1,480) prose
FROM candidates c CROSS JOIN work_returns w ON w.run_id=c.id
WHERE ((authored OR outcome='failure') AND length(trim(body))) OR result!='null'
ORDER BY (trajectory_id=?1 AND row_number() OVER (PARTITION BY trajectory_id ORDER BY ended_at DESC,run_id DESC)<=12) DESC,
 ended_at DESC,run_id DESC LIMIT 64`;

const decisions = `WITH recent AS MATERIALIZED (SELECT id FROM elicitations ORDER BY id DESC LIMIT 48),
 pending AS MATERIALIZED (SELECT id FROM elicitations WHERE status='pending' ORDER BY id DESC LIMIT 32),
 candidates AS MATERIALIZED (SELECT * FROM recent UNION SELECT * FROM pending)
SELECT 'decision' kind,'decision:'||d.id||'@'||d.revision ref,d.id decisionId,d.revision,d.requester_id agentId,
 coalesce(t.name,'Human') name,coalesce(d.resolved_at,r.created_at) at,d.status,
 r.spec->>'$.title' title,substr(r.spec->>'$.description',1,480) prose
FROM candidates c CROSS JOIN elicitations d ON d.id=c.id CROSS JOIN decision_revisions r
 ON r.decision_id=d.id AND r.revision=d.revision LEFT JOIN trajectories t ON t.id=d.requester_id`;

function compact(text) {
  return text.replace(/\s+/g, " ").trim();
}
function caption(row, attachments, task) {
  if (attachments) return `${attachments} attached`;
  if (row.kind === "thread") return `Chat · #${row.seq}`;
  if (row.kind === "decision") return `Decision #${row.decisionId} · Revision ${row.revision}`;
  return task ? `Task #${task}` : `Run #${row.ref.slice(4)}`;
}
// Split at a sentence or word boundary. Keep the original offset separate
// from the displayed subject, including its editorial ellipsis.
function headline(words) {
  const line = words.split("\n", 1)[0];
  const sentence = line.match(/^.{8,95}?[.!?](?=\s)/)?.[0];
  if (sentence) return [sentence, words.slice(sentence.length)];
  if (line.length <= 96) return [line, words.slice(line.length)];
  const fragment = line.slice(0, 95).replace(/[\uD800-\uDBFF]$/, "");
  const cut = fragment.replace(/\s+\S*$/, "") || fragment;
  return [`${cut}…`, words.slice(cut.length)];
}
function envelope({ prose, author, title, attachments, task_id, network, ...row }) {
  // Keep the full attribution in the letter. The list has its own sender label.
  const text = network ? prose.replace(/^From: network human [^\n]*\n\n/, "") : prose;
  const words = (text || "").trim().replace(/^#{1,6} +/, "");
  const [subject, rest] = title ? [title, words] : headline(words);
  const preview = [author, compact(rest) || caption(row, attachments, task_id)].filter(Boolean).join(" · ");
  return { ...row, id: row.ref, title: compact(subject) || (attachments ? "Attached files" : row.ref), preview };
}
export async function index(a) {
  const shelves = [
    ["Threads", threads, [a.id]],
    ["Returns", work, [a.id]],
    ["Decisions", decisions, []],
  ];
  const results = await Promise.allSettled(
    shelves.map(async ([, query, args]) => (await window.applePi.sql(query, args)).map(envelope)),
  );
  const items = [],
    issues = [];
  for (const [i, part] of results.entries()) {
    if (part.status === "fulfilled") items.push(...part.value);
    else issues.push(`${shelves[i][0]}: ${part.reason.message}`);
  }
  if (issues.length === shelves.length) throw new Error(issues.join(" · "));
  items.sort((x, y) => y.at.localeCompare(x.at) || x.ref.localeCompare(y.ref));
  return { items, warning: issues.join(" · ") };
}
