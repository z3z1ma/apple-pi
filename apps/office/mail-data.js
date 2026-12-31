export { index } from "./mail-data-index.js";

// The exchange is a chronological window, not an inferred reply-to edge.
// Stay in the destination's own transcript, stop at another human's input,
// and project only public prose. In particular, no reasoning, tool arguments,
// tool results, or extracted text from attachments cross into Mail. Only
// authenticated shared network chats qualify, not message-only contacts.
const conversation = `WITH head AS MATERIALIZED (
 SELECT e.seq,e.id,e.trajectory_id,coalesce(n.sender,p.person_name,'Human') name,m.created_at at,
  substr(m.body,1,64001) body,m.refs,m.id message,m.attachments
 FROM entries e CROSS JOIN deliveries d ON d.trajectory_id=e.trajectory_id AND d.entry_id=e.id
 CROSS JOIN messages m ON m.id=d.message_id
 LEFT JOIN network_attribution n ON n.message_id=m.id LEFT JOIN message_people p ON p.message_id=m.id
 WHERE e.trajectory_id=?1 AND e.seq=?2 AND 'entry:'||e.trajectory_id||'/'||e.id=?3
  AND m.sender_id IS NULL AND ((m.kind='message' AND n.sender IS NULL) OR
    EXISTS(SELECT 1 FROM network_chat WHERE message_id=m.id))
), boundary AS MATERIALIZED (
 SELECT coalesce((SELECT e.seq FROM entries e WHERE e.trajectory_id=?1 AND e.seq>?2 AND e.seq<=?2+1024
 AND (e.source='human' OR (e.source='peer' AND e.entry->>'$.details.sender' LIKE '%/human'))
 ORDER BY e.seq LIMIT 1),?2+1025) stop
), replies AS MATERIALIZED (
 SELECT e.seq,e.id,e.trajectory_id,e.entry->>'$.timestamp' at,
  substr((SELECT group_concat(CASE WHEN b.type='text' THEN b.value ELSE b.value->>'$.text' END,char(10)||char(10))
    FROM json_each(e.entry,'$.message.content') b WHERE b.type='text' OR
    (b.type='object' AND b.value->>'$.type'='text' AND json_type(b.value,'$.text')='text')),1,16001) body
 FROM entries e INDEXED BY entries_by_role WHERE e.trajectory_id=?1 AND e.seq>?2 AND e.seq<(SELECT stop FROM boundary)
 AND e.role='assistant' AND e.type='message' AND length(trim(body))>0 ORDER BY e.seq LIMIT 13
)
SELECT h.*, (w.stop=?2+1025 AND EXISTS(SELECT 1 FROM entries WHERE trajectory_id=?1 AND seq>=w.stop)) clipped
 FROM head h CROSS JOIN boundary w
UNION ALL SELECT seq,id,trajectory_id,NULL,at,body,NULL,NULL,NULL,0 FROM replies ORDER BY seq`;

function limit(text, size) {
  return text.slice(0, size).replace(/[\uD800-\uDBFF]$/, "");
}
function refs(text) {
  return text ? JSON.parse(text) : [];
}
async function thread(item) {
  const rows = await window.applePi.sql(conversation, [item.agentId, item.seq, item.ref]);
  const first = rows[0];
  if (!first?.message) throw new Error("Conversation not found. Refresh Mail.");
  const messages = rows.slice(0, 13).map((r, i) => ({
    seq: r.seq,
    name: r.name ?? item.name,
    at: r.at,
    ref: `entry:${r.trajectory_id}/${r.id}`,
    agentId: r.trajectory_id,
    refs: refs(r.refs),
    body: limit(r.body, i ? 16000 : 64000),
  }));
  messages[0].refs.unshift(`message:${first.message}`);
  const warnings = [];
  if (first.clipped || rows.length > 13 || messages.some((m, i) => rows[i].body.length > m.body.length))
    warnings.push("Excerpt · open the chat for more.");
  if (refs(first.attachments).length) warnings.push("Open the original to inspect attachments.");
  return {
    body: messages[0].body,
    messages,
    refs: messages[0].refs,
    warning: warnings.join(" "),
  };
}

async function work(item) {
  const [row] = await window.applePi.sql(
    `SELECT substr(body,1,64001) body,refs,task_id,
 CASE WHEN result!='null' THEN substr(result,1,64001) END result
 FROM work_returns WHERE run_id=?`,
    [Number(item.ref.slice(4))],
  );
  if (!row) throw new Error("Return not found. Refresh Mail.");
  const body = [row.body, row.result].filter(Boolean).join("\n");
  const sources = refs(row.refs);
  if (row.task_id) sources.push(`task:${row.task_id}`);
  return {
    body: limit(body, 64000),
    refs: sources,
    messages: [],
    warning: body.length > 64000 ? "Excerpt · open the return for more." : "",
  };
}

function recordedAnswer(row, fields) {
  if (!row.answer) return "Open the original for the full answer.";
  const labels = new Map(fields.map((f) => [f.id, f.label]));
  const values = Object.entries(JSON.parse(row.answer)).map(
    ([key, value]) => `${labels.get(key) ?? key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
  );
  const by = row.resolver ? ` · ${row.resolver}` : "";
  return [`Recorded answer${by}`, ...values].join("\n");
}

// Read the indexed revision or fail closed. A newer answer or replacement
// question must not appear beneath an old subject, status or citation.
async function decision(item) {
  const [row] = await window.applePi.sql(
    `SELECT spec->>'$.title' title,spec->>'$.description' description,spec->>'$.refs' refs,
 (SELECT json_group_array(json_object('id',f.value->>'$.id','label',f.value->>'$.label',
  'choices',(SELECT json_group_array(o.value->>'$.label') FROM json_each(f.value,'$.options') o)))
  FROM json_each(spec,'$.fields') f) fields,
 CASE WHEN length(answer)<=32000 THEN answer END answer,feedback->>'$.rationale' rationale,
 resolved_by->>'$.name' resolver,task_id
 FROM elicitations WHERE id=? AND revision=? AND status=?`,
    [item.decisionId, item.revision, item.status],
  );
  if (!row) throw new Error("Decision changed. Refresh Mail to read the current version.");
  const fields = JSON.parse(row.fields);
  const questions = fields.map((f) => [f.label, ...f.choices.map((label) => `• ${label}`)].join("\n"));
  const answer = item.status === "answered" && recordedAnswer(row, fields);
  const body = [row.description, answer, row.rationale, ...questions].filter(Boolean).join("\n\n");
  const sources = refs(row.refs);
  if (row.task_id) sources.push(`task:${row.task_id}`);
  return {
    body: limit(body, 64000),
    // A summary can be read here, but must not turn into a verbatim quote
    // in Sources, Notes or a draft. Carry only the pinned question text.
    source: row.description || row.title,
    refs: sources,
    messages: [],
    warning: "Summary · open the decision for the complete record.",
  };
}

export async function read(item) {
  const { source, ...detail } = await { thread, work, decision }[item.kind](item);
  const author = detail.messages[0]?.name;
  const by = author ? `${author} → ${item.name}` : item.name;
  const card = {
    kind: { thread: "entry", work: "work", decision: "decisions" }[item.kind],
    ref: item.ref,
    title: item.title,
    subtitle: [by, item.status, source ? "Question" : detail.warning].filter(Boolean).join(" · "),
    body: source ?? detail.body,
    sourceRead: true,
    agents: item.agentId ? [item.agentId] : [],
  };
  return { ...detail, card, refs: [...new Set(detail.refs)] };
}
