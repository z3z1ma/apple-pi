// One reading of the local mail record. Reserve space for human correspondence
// even when the newest letters are all agent exchanges. A pigeonhole may point
// outside that window; seek it and any draft originals by key. No draft text
// leaves the window.
const mail = `WITH recent AS MATERIALIZED (
  SELECT id,sender_id FROM messages WHERE kind='message'
    AND id>(SELECT coalesce(max(id),0)-4096 FROM messages)
), selected AS (
  SELECT id FROM (SELECT id FROM recent ORDER BY id DESC LIMIT 100)
  UNION SELECT id FROM (SELECT id FROM recent r WHERE r.sender_id IS NULL OR EXISTS (
    SELECT 1 FROM human_mail_addresses WHERE message_id=r.id AND direction='to'
  ) ORDER BY id DESC LIMIT 32)
  UNION SELECT value FROM json_each(?)
)`;
const originals = `WITH selected(id) AS (SELECT value FROM json_each(?))`;
const read = `
SELECT m.id,m.created_at at,m.task_id task,m.is_request request,m.answers,
  substr(m.body,1,8192) body,length(m.body)>8192 OR instr(m.body,char(0))>0 excerpt,
  m.sender_id,t.name,n.sender network,p.person_id,p.person_name,
  (SELECT json_group_array(json_array(a.id,a.name,d.reason,d.wake)) FROM (
    SELECT trajectory_id,reason,wake FROM deliveries WHERE message_id=m.id
    ORDER BY CASE reason WHEN 'responder' THEN 0 WHEN 'to' THEN 1 WHEN 'participant' THEN 2 ELSE 3 END,
      trajectory_id LIMIT 25) d CROSS JOIN trajectories a ON a.id=d.trajectory_id) agents,
  (SELECT json_group_array(address) FROM (
    SELECT address FROM human_mail_addresses WHERE message_id=m.id AND direction='to'
    ORDER BY address LIMIT 25)) humans,
  (SELECT json_group_array(ref) FROM (
    SELECT CASE WHEN type='text' AND length(value)<=4096 THEN value END ref FROM json_each(m.refs) LIMIT 17)) refs,
  (SELECT json_group_array(json_object('id',f.value,'name',a.name,'mimeType',a.mimeType,'size',a.size))
    FROM json_each(m.attachments) f LEFT JOIN attachments a ON a.id=f.value) attachments
FROM selected s CROSS JOIN messages m ON m.id=s.id
LEFT JOIN trajectories t ON t.id=m.sender_id LEFT JOIN network_attribution n ON n.message_id=m.id
LEFT JOIN message_people p ON p.message_id=m.id
WHERE m.kind='message' ORDER BY m.id DESC`;

const agent = (id, name) => ({ id, name, type: "agent" });
const human = (id, name) => ({ id, name: name ?? (id === "human" ? "Human" : id), type: "human" });

function author(row) {
  // Remote ingress also has a null sender_id. Never collapse it into a local
  // human or treat the remote address as an agent in the campus directory.
  if (row.network) return { id: `network:${row.network}`, name: row.network, type: "network" };
  if (row.sender_id) return agent(row.sender_id, row.name);
  return human(row.person_id ? `person:${row.person_id}` : "human", row.person_name);
}

function letter(row) {
  const people = JSON.parse(row.humans).map((address) => human(address));
  const agents = JSON.parse(row.agents).map(([id, name, reason, wake]) => ({
    ...agent(id, name),
    reason,
    wake: !!wake,
  }));
  const refs = JSON.parse(row.refs);
  return {
    id: row.id,
    at: row.at,
    from: author(row),
    to: [...people, ...agents].slice(0, 24),
    task: row.task,
    request: !!row.request,
    answers: row.answers,
    body: row.body,
    excerpt: !!row.excerpt,
    // Never turn a partial reference into an action. Uploads are metadata,
    // not work references, and their bytes do not enter the reading surface.
    refs: refs.slice(0, 16).filter(Boolean),
    attachments: JSON.parse(row.attachments),
    more: people.length + agents.length > 24 || refs.length > 16 || refs.includes(null),
  };
}

async function letters(ids) {
  const byId = new Map();
  // Bound each read even after a long session. Only the first includes recent
  // post; later batches may overlap that window, never duplicate its letters.
  for (let i = 0; i === 0 || i < ids.length; i += 128) {
    const rows = await window.applePi.sql((i === 0 ? mail : originals) + read, [JSON.stringify(ids.slice(i, i + 128))]);
    for (const row of rows) if (!byId.has(row.id)) byId.set(row.id, letter(row));
  }
  return [...byId.values()].sort((a, b) => b.id - a.id);
}

export async function inbox(ref, draftIds = []) {
  const id = Number(/^message:([1-9]\d*)$/.exec(ref)?.[1]);
  const ids = [...new Set([id, ...draftIds].filter((n) => Number.isSafeInteger(n) && n > 0))];
  const messages = await letters(ids);
  const contacts = new Map();
  for (const message of messages)
    for (const { id, name, type } of [message.from, ...message.to])
      if (!contacts.has(id)) contacts.set(id, { id, name, type });
  return { messages, contacts: [...contacts.values()] };
}
