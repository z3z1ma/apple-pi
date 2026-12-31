// A cable is one *addressed delivery*, not a message (which can have many
// recipients), a broadcast, a mention, or a guess based on shared task work.
const windowSize = 2048,
  recent = 240,
  reserve = 32;
const addressed = `m.kind='message' AND d.reason IN ('to','responder') AND d.entry_id IS NOT NULL
  AND m.sender_id NOT IN ('workspace',d.trajectory_id) AND d.trajectory_id!='workspace'
  AND NOT EXISTS (SELECT 1 FROM network_attribution WHERE message_id=m.id)
  AND NOT EXISTS (SELECT 1 FROM supervisors WHERE trajectory_id IN (m.sender_id,d.trajectory_id))`;

// Metadata only, including on the way out of SQLite. Never transport the
// citation array wholesale: a path, URL, or arbitrary state key can be private.
// Seek on (source,input), inspect a bounded prefix, and admit numeric IDs only.
const evidence = `(SELECT json_group_array(input) FROM (
  SELECT input FROM work_citations WHERE source='message:'||m.id ORDER BY input LIMIT 32
) WHERE length(input)<=48 AND input REGEXP
  '^((message|observation|run|task):[1-9][0-9]{0,14}|(decision|task):[1-9][0-9]{0,14}@[1-9][0-9]{0,14})$')`;

// CROSS JOIN keeps SQLite driving PK seeks from the bounded delivery window.
// As in open_requests, check dispositions and dismissals beyond this window.
// One extra window of open requests and the exact parents of answers keep
// older requests visible even during bursts of ordinary direct mail.
const snapshot = `WITH
  tail AS MATERIALIZED (
    SELECT message_id,trajectory_id FROM deliveries
    ORDER BY message_id DESC,trajectory_id DESC LIMIT ${windowSize + 1}
  ),
  eligible AS MATERIALIZED (
    SELECT m.id,d.trajectory_id recipient,m.sender_id sender,m.answers,
      m.is_request AND m.responder_id=d.trajectory_id AS request
    FROM (SELECT * FROM tail ORDER BY message_id DESC,trajectory_id DESC LIMIT ${windowSize}) w
    CROSS JOIN deliveries d USING(message_id,trajectory_id) CROSS JOIN messages m ON m.id=d.message_id
    WHERE ${addressed}
  ),
  latest AS MATERIALIZED (
    SELECT * FROM eligible ORDER BY id DESC,recipient DESC LIMIT ${recent}
  ),
  older AS (
    SELECT e.* FROM eligible e WHERE request
      AND NOT EXISTS(SELECT 1 FROM latest WHERE id=e.id AND recipient=e.recipient)
      AND NOT EXISTS(SELECT 1 FROM messages WHERE answers=e.id)
      AND NOT EXISTS(SELECT 1 FROM request_dismissals WHERE message_id=e.id)
    ORDER BY id DESC,recipient DESC LIMIT ${reserve}
  ),
  sample AS MATERIALIZED (SELECT * FROM latest UNION ALL SELECT * FROM older),
  routes AS (
    SELECT id,recipient FROM sample UNION
    SELECT r.id,r.responder_id FROM sample s CROSS JOIN messages r ON r.id=s.answers
      WHERE r.is_request AND r.responder_id=s.sender
  ),
  facts AS (
    SELECT m.id,m.created_at sent,m.task_id task,m.sender_id sender,d.trajectory_id recipient,
      a.name senderName,b.name recipientName,a.retired_at IS NOT NULL senderRetired,b.retired_at IS NOT NULL recipientRetired,
      m.is_request AND m.responder_id=d.trajectory_id AS request,m.answers,d.wake,
      (SELECT min(id) FROM messages WHERE answers=m.id) answered,
      EXISTS(SELECT 1 FROM request_dismissals WHERE message_id=m.id) dismissed,
      ${evidence} citations
    FROM routes r CROSS JOIN messages m ON m.id=r.id CROSS JOIN deliveries d ON d.message_id=m.id AND d.trajectory_id=r.recipient
    CROSS JOIN trajectories a ON a.id=m.sender_id CROSS JOIN trajectories b ON b.id=d.trajectory_id WHERE ${addressed}
  ),
  coverage AS (SELECT (SELECT count(*) FROM tail)>${windowSize}
    OR (SELECT count(*) FROM eligible)>(SELECT count(*) FROM sample) limited)
  SELECT * FROM coverage LEFT JOIN facts ON true ORDER BY sent DESC,id DESC,recipient DESC`;

const key = (id, to) => `delivery:${id}:${to}`;
const ref = (id) => `message:${id}`;
const labels = { request: "Request", answer: "Answer", handoff: "Wake delivery", direct: "Direct" };
function type(row) {
  if (row.request) return "request";
  if (row.answers) return "answer";
  return row.wake ? "handoff" : "direct";
}
function explanation(row, kind) {
  const facts = [];
  if (row.request) {
    facts.push("The recipient was named as the responder.");
    if (row.answered) facts.push(`Answer recorded in ${ref(row.answered)}.`);
    else if (row.dismissed) facts.push("Closed without an answer.");
  }
  if (row.answers) facts.push(`This message formally answers ${ref(row.answers)}.`);
  if (kind === "handoff") facts.push("Direct delivery with the wake flag on. Not proof that work started.");
  if (kind === "direct") facts.push("Direct delivery without a wake signal.");
  if (row.task) facts.push(`Filed on task #${row.task}.`);
  return facts.join(" ");
}
function delivery(row, citations) {
  const kind = type(row);
  const refs = new Set(citations);
  if (row.task) refs.add(`task:${row.task}`);
  if (row.answers) refs.add(ref(row.answers));
  if (row.request && row.answered) refs.add(ref(row.answered));
  refs.delete(ref(row.id));
  return {
    id: key(row.id, row.recipient),
    from: row.sender,
    to: row.recipient,
    kind,
    label: labels[kind],
    ref: ref(row.id),
    refs: [...refs],
    at: row.sent,
    reason: explanation(row, kind),
    pending: !!row.request && !row.answered && !row.dismissed,
  };
}

// The addressee of an answer need not be the original requester. Link to the
// actual disposition, never synthesize a return cable to the original sender.
function disposition({ row, edge }, index) {
  const parent = index.get(key(row.answers, row.sender));
  if (parent?.edge.kind === "request") {
    edge.replyTo = parent.edge.id;
    // More than one message may be marked as an answer, and each may
    // fan out. Keep every branch, but pin the first answer named above.
    if (parent.row.answered === row.id && (!parent.edge.answer || parent.edge.from === edge.to))
      parent.edge.answer = edge.id;
  }
}
function citationsFrom({ row, edge, citations }, index) {
  const via = [];
  for (const input of citations) {
    if (!input.startsWith("message:")) continue;
    const prior = Number(input.slice(8));
    const source = index.get(key(prior, row.sender));
    if (source && prior < row.id) via.push(source.edge.id);
  }
  if (via.length) edge.via = via;
}
function assemble(rows) {
  const people = new Map(),
    index = new Map();
  for (const row of rows) {
    if (!row.id) continue;
    people.set(row.sender, { id: row.sender, name: row.senderName, retired: !!row.senderRetired });
    people.set(row.recipient, { id: row.recipient, name: row.recipientName, retired: !!row.recipientRetired });
    const citations = JSON.parse(row.citations);
    const edge = delivery(row, citations);
    index.set(edge.id, { edge, row, citations });
  }
  for (const route of index.values()) {
    disposition(route, index);
    citationsFrom(route, index);
  }
  return {
    people: [...people.values()],
    edges: Array.from(index.values(), (route) => route.edge),
    limited: !!rows[0]?.limited,
    note: `Up to ${recent} direct deliveries plus ${reserve} older open requests from the last ${windowSize.toLocaleString()} delivery rows, and immediate request parents. Times show when sent. Only numeric references from the first 32 citations by address.`,
  };
}
export async function readSwitch() {
  if (!window.applePi?.sql) throw Error("Open in Apple Pi to inspect local deliveries.");
  return assemble(await window.applePi.sql(snapshot));
}
