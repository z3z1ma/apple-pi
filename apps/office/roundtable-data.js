// A table is a local filter over durable addresses. No enrollment, presence,
// inferred replies or assumption that a recipient has read a message.
const listed = `t.retired_at IS NULL AND t.id!='workspace'
  AND NOT EXISTS (SELECT 1 FROM supervisors WHERE trajectory_id=t.id)
  AND (t.name NOT LIKE 'side-%' OR lower(t.name) NOT REGEXP '^side-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')`;
const directory = `SELECT t.id,t.name,t.started_by parentId,f.task_id taskId,substr(a.title,1,240) taskTitle
  FROM trajectories t
  LEFT JOIN focus f ON f.id=(SELECT max(id) FROM focus WHERE trajectory_id=t.id AND ended_at IS NULL)
  LEFT JOIN tasks a ON a.id=f.task_id
  WHERE ${listed} ORDER BY t.name COLLATE NOCASE,t.id`;

// Start at each recipient's own (trajectory_id,message_id) index, not a
// workspace-wide tail. Use the busiest seat's cutoff for everyone: otherwise
// paging past one quiet desk could silently drop half a busy desk's mail.
// A null sender is not always a person. Exclude network ingress and
// decision mail, including legacy human dispositions and the signed
// invitation template (decision-controls stores that as ordinary mail).
const page = 60;
const scan = `WITH seats AS MATERIALIZED (
    SELECT s.key seat,t.id,t.name FROM json_each(?1) s CROSS JOIN trajectories t
      ON t.id=s.value->>0 AND t.name COLLATE BINARY=s.value->>1 WHERE ${listed}
  ), bounds AS MATERIALIZED (
    SELECT count(*) seated,coalesce(max((SELECT message_id FROM deliveries
      WHERE trajectory_id=s.id AND message_id<?2 ORDER BY message_id DESC LIMIT 1 OFFSET 2048)),0) cutoff
    FROM seats s
  ), letters AS MATERIALIZED (
    SELECT DISTINCT d.message_id id FROM bounds b CROSS JOIN seats s
    CROSS JOIN deliveries d ON d.trajectory_id=s.id AND d.message_id>b.cutoff AND d.message_id<?2
    CROSS JOIN messages m ON m.id=d.message_id
    WHERE b.seated=json_array_length(?1) AND d.reason IN ('to','responder')
      AND m.kind='message' AND m.command_id IS NULL AND m.sender_id IS NOT s.id
      AND (m.sender_id IS NULL OR m.sender_id IN (SELECT id FROM seats))
      AND NOT EXISTS (SELECT 1 FROM network_attribution WHERE message_id=m.id)
      AND (NOT m.is_request OR m.responder_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM messages q WHERE q.id=m.answers AND q.is_request AND q.responder_id IS NULL)
      AND NOT (m.sender_id IS NULL AND m.body GLOB 'Invitation to advise on decision:*')
    ORDER BY d.message_id DESC LIMIT ${page + 1}
  )`;

// Even direct mail can have a wider audience. Only name the routes between
// seats. Count other local routes, not people; a task or remote distribution
// can have further readers. Keep attachment bytes, refs and decision records
// out of this view. A signed human name is the label recorded at send time.
const read = `SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') readAt,b.seated,b.cutoff,
    m.id,m.created_at at,m.task_id task,m.is_request request,m.answers,m.responder_id responderId,
    m.sender_id,t.name,p.person_id,p.person_name,coalesce(json_array_length(m.attachments),0) files,
    substr(m.body,1,8192) body,length(m.body)>8192 OR instr(m.body,char(0))>0 excerpt,
    (SELECT count(*) FROM deliveries WHERE message_id=m.id) +
      (SELECT count(*) FROM human_mail_addresses WHERE message_id=m.id AND direction='to') routes,
    (SELECT json_group_array(json_array(id,name,reason)) FROM (
      SELECT s.id,s.name,d.reason FROM seats s CROSS JOIN deliveries d
        ON d.trajectory_id=s.id AND d.message_id=m.id
      WHERE s.id IS NOT m.sender_id AND d.reason IN ('to','responder')
      ORDER BY d.reason='responder' DESC,s.seat)) recipients
  FROM bounds b LEFT JOIN letters l ON true LEFT JOIN messages m ON m.id=l.id
  LEFT JOIN trajectories t ON t.id=m.sender_id LEFT JOIN message_people p ON p.message_id=m.id
  ORDER BY l.id DESC`;

function message(row) {
  const to = JSON.parse(row.recipients).map(([id, name, reason]) => ({ id, name, reason }));
  const person = row.person_id ? `person:${row.person_id}` : "human";
  return {
    id: row.id,
    ref: `message:${row.id}`,
    at: row.at,
    from: row.sender_id
      ? { type: "agent", id: row.sender_id, name: row.name }
      : { type: "human", id: person, name: row.person_name || (row.person_id ? person : "Human") },
    to,
    others: row.routes - to.length,
    body: row.body,
    excerpt: !!row.excerpt,
    task: row.task,
    request: !!row.request,
    responderId: row.responderId,
    answers: row.answers,
    files: row.files,
  };
}

export async function roster() {
  return window.applePi.sql(directory);
}

export async function exchanges(crew, before = null) {
  const seats = crew.map(({ id, name }) => [id, name]);
  if (seats.length > 6 || new Set(crew.map((a) => a.id)).size !== seats.length)
    throw Error("Choose up to six different agents.");
  const rows = await window.applePi.sql(`${scan} ${read}`, [JSON.stringify(seats), before ?? Number.MAX_SAFE_INTEGER]);
  const { readAt, seated, cutoff } = rows[0];
  if (seated !== seats.length) throw Error("Roster changed. Open Seats, refresh the roster & choose again.");
  const messages = rows
    .slice(0, page)
    .filter((row) => row.id !== null)
    .map(message);
  // The scan can stop on an empty page. Use its exclusive cursor, not the
  // last matching letter, to make progress through stretches of host facts.
  const nextBefore = rows.length > page ? messages.at(-1).id : cutoff ? cutoff + 1 : null;
  return { messages, readAt, nextBefore, more: nextBefore !== null };
}
