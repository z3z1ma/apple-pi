import type { DatabaseSync } from "node:sqlite";
import { validateElicitationSpec } from "./core/elicitation.ts";
import { readPeople } from "./people.ts";

// Keep the complete original (including attachments and any overflow) one link away.
// In particular never make a truncated question look like a complete one.
function question(id: number, body: string, refs: string | null) {
  const source = `message:${id}`;
  const title = body.trim() || `Request from ${source}`;
  const description = body.length <= 12000 ? body : `${body.slice(0, 11900)}…\n\nRead the full request in ${source}.`;
  const evidence: string[] = refs ? JSON.parse(refs) : [];
  const spec = {
    ...(title.length <= 500 && !title.includes("\n") ? { title } : { title: `Request from ${source}`, description }),
    refs: [source, ...evidence.filter((r) => r.length > 0 && r.length <= 500).slice(0, 31)],
    fields: [{ id: "answer", kind: "text", label: "Your answer" }],
  };
  validateElicitationSpec(spec);
  return JSON.stringify(spec);
}

// Bring over open questions and only those resolved ones still needed by a durable wait.
// A historical pass remains silent; neither migration nor replay sends settlement mail.
const requests = `WITH watched AS (
  SELECT coalesce(json_extract(event,'$.human_answer.request'),json_extract(event,'$.message.answers'))
  FROM select_wait_nodes WHERE kind IN ('human_answer','message')
)
SELECT m.id,m.sender_id,m.task_id,m.body,m.refs,m.created_at,p.responder_person_id,
  a.id AS answer_id, CASE WHEN a.id IS NOT NULL THEN json_object('answer',a.body) END AS answer,
  CASE WHEN d.message_id IS NOT NULL THEN 'cancelled' WHEN a.id IS NOT NULL THEN 'answered'
    WHEN sender.retired_at IS NOT NULL THEN 'cancelled' ELSE 'pending' END AS status,
  coalesce(d.dismissed_at,a.created_at,sender.retired_at) AS resolved_at, CASE WHEN d.message_id IS NOT NULL THEN 1 END AS dismissed,
  CASE WHEN coalesce(pass.person_id,actor.person_id) IS NOT NULL THEN
    json_object('id',coalesce(pass.person_id,actor.person_id),'name',coalesce(pass.person_name,actor.person_name)) END AS resolved_by
FROM messages m LEFT JOIN trajectories sender ON sender.id=m.sender_id
LEFT JOIN message_people p ON p.message_id=m.id
LEFT JOIN request_dismissals d ON d.message_id=m.id LEFT JOIN request_passes pass ON pass.message_id=m.id
LEFT JOIN messages a ON a.id=(SELECT min(id) FROM messages WHERE answers=m.id)
LEFT JOIN message_people actor ON actor.message_id=a.id
WHERE m.is_request AND m.responder_id IS NULL
  AND ((a.id IS NULL AND d.message_id IS NULL AND sender.retired_at IS NULL) OR m.id IN watched)
  AND NOT EXISTS (SELECT 1 FROM legacy_request_decisions r WHERE r.message_id=m.id)
ORDER BY m.id`;

function excludesReply(answer: number | null, after = 0) {
  return answer !== null && answer <= after;
}

export function migrateHumanRequests(db: DatabaseSync) {
  const people = readPeople();
  const insert = db.prepare(`INSERT INTO elicitations(requester_id,task_id,spec,created_at,target_person,
    status,answer,resolved_at,dismissed,resolved_by) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const link = db.prepare("INSERT INTO legacy_request_decisions VALUES (?,?)");
  const decisions = new Map<number, { id: number; answer: number | null }>();
  for (const row of db.prepare(requests).all()) {
    const person = row.responder_person_id;
    // A removed roster member must never turn into shared authority.
    const target = person
      ? JSON.stringify({ id: person, name: people.find((p) => p.id === person)?.name ?? person })
      : null;
    const spec = question(Number(row.id), String(row.body), row.refs as string | null);
    const id = Number(
      insert.run(
        row.sender_id!,
        row.task_id!,
        spec,
        row.created_at!,
        target,
        row.status!,
        row.answer!,
        row.resolved_at!,
        row.dismissed!,
        row.resolved_by!,
      ).lastInsertRowid,
    );
    link.run(row.id!, id);
    decisions.set(Number(row.id), { id, answer: row.answer_id as number | null });
  }
  return (event: Record<string, unknown>) => {
    const human = event.human_answer as { request: number; after?: number } | undefined;
    const message = event.message as { answers?: number | string } | undefined;
    const request = human?.request ?? message?.answers;
    if (typeof request !== "number") return;
    const decision = decisions.get(request);
    if (!decision) return;
    // Delivered replies are still immutable messages. Don't turn an undelivered-mail
    // predicate on one of them into a level-triggered match after consumption.
    if (message && decision.answer) return;
    delete event.human_answer;
    delete event.message;
    // A message cursor isn't a contribution cursor. An answer already excluded by
    // that cursor can never match again; only an undelivered human interrupt
    // could still wake the owner. Do not replay a consumed reply or weaken an all.
    if (excludesReply(decision.answer, human?.after)) event.message = { answers: request, from: "human" };
    else event.elicitation = { id: decision.id };
  };
}
