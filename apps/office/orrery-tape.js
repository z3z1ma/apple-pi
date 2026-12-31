// One cut across all four tracks. Seek by primary key first, then interleave
// the selected events by recorded time. No host stdout, argv or tool traces.
const tape = `WITH
  letters AS MATERIALIZED (
    SELECT m.id,m.created_at,m.task_id,m.sender_id,m.answers,m.is_request,substr(m.body,1,2401) body
    FROM messages m WHERE m.kind='message' AND m.id>(SELECT coalesce(max(id),0)-1024 FROM messages)
    ORDER BY m.id DESC LIMIT 72),
  returns AS MATERIALIZED (
    SELECT run_id,trajectory_id,agent,task_id,ended_at,outcome,authored,
      substr(body,1,2401) body,substr(result,1,2401) result
    FROM work_returns WHERE run_id>(SELECT coalesce(max(id),0)-512 FROM coordination_runs)
      AND (body!='' OR result!='null') ORDER BY ended_at DESC,run_id DESC LIMIT 32),
  notes AS MATERIALIZED (
    SELECT id,created_at,focused_task_id,author_id,substr(subject,1,201) title,substr(body,1,2401) body
    FROM observations ORDER BY id DESC LIMIT 24),
  editions AS MATERIALIZED (
    SELECT r.decision_id id,r.revision,r.created_at,r.author,d.task_id,
      substr(json_extract(r.spec,'$.title'),1,201) title,substr(json_extract(r.spec,'$.description'),1,2401) body,
      CASE WHEN d.revision=r.revision THEN d.resolved_at END finished,
      d.status,d.resolved_by,substr(d.answer,1,2401) answer
    FROM decision_revisions r JOIN elicitations d ON d.id=r.decision_id ORDER BY r.rowid DESC LIMIT 12)
SELECT 0 track,l.id,l.created_at stamp,l.task_id task,l.sender_id actor,coalesce(n.sender,p.person_name,a.name,'Human') name,
  CASE WHEN l.answers IS NOT NULL THEN 'Reply to #'||l.answers WHEN l.is_request THEN 'Request' ELSE 'Message' END action,
  NULL title,l.body,NULL revision,
  (SELECT json_group_array(json_array(id,name)) FROM (
    SELECT t.id,t.name FROM deliveries d JOIN trajectories t ON t.id=d.trajectory_id
    WHERE d.message_id=l.id ORDER BY d.trajectory_id LIMIT 17)) recipients
  FROM letters l LEFT JOIN trajectories a ON a.id=l.sender_id LEFT JOIN network_attribution n ON n.message_id=l.id
  LEFT JOIN message_people p ON p.message_id=l.id
UNION ALL SELECT 1,run_id,ended_at,task_id,trajectory_id,agent,CASE WHEN authored THEN 'Run · ' ELSE 'Run record · ' END||outcome,NULL,
  CASE WHEN result='null' THEN body WHEN body='' THEN result ELSE body||char(10)||char(10)||result END,NULL,NULL FROM returns
UNION ALL SELECT 2,o.id,o.created_at,o.focused_task_id,o.author_id,coalesce(t.name,'Human'),'Observation',o.title,o.body,NULL,NULL
  FROM notes o LEFT JOIN trajectories t ON t.id=o.author_id
UNION ALL SELECT 3,id,created_at,task_id,CASE WHEN json_extract(author,'$.kind')='agent' THEN json_extract(author,'$.id') END,
  json_extract(author,'$.name'),CASE WHEN revision=1 THEN 'Decision requested' ELSE 'Decision revised' END,title,body,revision,NULL FROM editions
UNION ALL SELECT 3,id,finished,task_id,NULL,coalesce(json_extract(resolved_by,'$.name'),'Resolution'),
  'Decision '||status,title,answer,revision,NULL FROM editions WHERE finished IS NOT NULL
ORDER BY stamp,track,id,revision`;

export const channels = [
  ["Mail", "message", "inbox", "#89edd5"],
  ["Runs", "run", "work", "#ffb284"],
  ["Notes", "observation", "observations", "#ffd671"],
  ["Decisions", "decision", "decisions", "#c3b4ff"],
];

function excerpt(text, size) {
  if (!text) return "";
  const points = Array.from(String(text));
  return points.length > size ? points.slice(0, size).join("") + "…" : String(text);
}

function links(row, people, recipients) {
  const threads = people.map(([id]) => `agent:${id}`);
  if (row.task) threads.push(`task:${row.task}`);
  if (row.revision) threads.push(`decision:${row.id}`);
  const pair =
    row.actor && recipients.length === 1 && row.actor !== recipients[0][0]
      ? `pair:${[row.actor, recipients[0][0]].sort((a, b) => a.localeCompare(b)).join(":")}`
      : null;
  if (pair) threads.push(pair);
  return { threads, pair };
}

function cue(row) {
  const [, prefix, kind, color] = channels[row.track];
  const ref = `${prefix}:${row.id}${row.revision ? `@${row.revision}` : ""}`;
  const key = `${ref}:${row.action}`;
  const title = excerpt(row.title, 200),
    body = excerpt(row.body, 2400);
  const recipients = JSON.parse(row.recipients ?? "[]");
  const people = recipients.slice(0, 16);
  const to = people.length
    ? `To ${people.map(([, name]) => name).join(", ")}${recipients.length > 16 ? ", …" : ""}`
    : "";
  const headings = [row.name, row.action, to, row.task && `Task #${row.task}`].filter(Boolean);
  if (row.actor) people.unshift([row.actor, row.name]);
  const date = new Date(row.stamp);
  const time = date.toTimeString().slice(0, 8);
  const card = {
    ref,
    kind,
    title: `${row.action} · ${row.name} · #${row.id}`,
    subtitle: `${date.toLocaleString()}${to ? ` · ${to}` : ""}`,
    agents: [...new Set(people.map(([id]) => id))],
    body: [title, body].filter(Boolean).join("\n\n"),
  };
  const { threads, pair } = links(row, people, recipients);
  const search = [...headings, ref, title, body, time, date.toLocaleDateString()].join(" ").toLowerCase();
  return { ...row, key, title, body, time, date, people, to, card, color, search, threads, pair };
}

export async function readTape() {
  const rows = await window.applePi.sql(tape);
  return rows.map(cue);
}
