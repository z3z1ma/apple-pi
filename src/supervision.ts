import type { DatabaseSync } from "node:sqlite";
import type { Supervision, SupervisorReview } from "./browser-contract.ts";

// Page on stable request identity, not finish time. A queued review can finish
// between page reads. Select only keys here, never sort the Markdown or tool payloads.
const index = `SELECT 'review-'||id AS id, requested, agent, status, id AS ordinal, ended FROM supervisor_reviews
 WHERE :scope IS NULL OR coalesce(agent,'workspace')=:scope
 UNION ALL SELECT 'publication-'||id, at, NULL, 'reported',id,NULL FROM supervisor_publications
 WHERE :scope IS NULL OR :scope='workspace' OR EXISTS(SELECT 1 FROM json_each(agents) WHERE value=:scope)
 UNION ALL SELECT 'run-'||r.id,r.started_at,NULL,'reported',r.id,NULL FROM supervisors s
 JOIN coordination_runs r ON r.trajectory_id=s.trajectory_id JOIN run_completions c ON c.run_id=r.id
 WHERE s.root=1 AND (:scope IS NULL OR :scope='workspace')
 AND r.id<coalesce((SELECT min(run_id) FROM supervisor_review_runs),9223372036854775807)
 AND c.outcome='suspended' AND json_type(c.metadata,'$.message')='text'
 AND (SELECT stop_reason FROM inferences WHERE id=(SELECT max(inference_id) FROM inference_run_owners WHERE run_id=r.id)) IN ('stop','length')
 ORDER BY requested DESC,ordinal DESC,id DESC`;

type Key = Pick<SupervisorReview, "id" | "requested" | "agent" | "status" | "ended">;
function pageKeys(keys: Key[], agent: string | null, selected: string | null, before: string | null) {
  const start = before ? keys.findIndex((key) => key.id === before) + 1 : 0;
  const page = keys.slice(start, start + 100);
  const cursor = start + page.length < keys.length ? page.at(-1)?.id : undefined;
  if (!before) {
    for (const extra of [
      keys.find((k) => k.id === selected),
      keys.find((k) => k.status === "reported" && (agent || !k.agent)),
      keys.find((k) => k.status === "running"),
      // A long-running review can age off page one before its final state arrives.
      keys.reduce<Key | undefined>((last, k) => (k.ended && k.ended > (last?.ended ?? "") ? k : last), undefined),
    ]) {
      if (extra && !page.includes(extra)) page.push(extra);
    }
    page.sort((a, b) => keys.indexOf(a) - keys.indexOf(b));
  }
  return { page, cursor };
}

function activityReader(db: DatabaseSync) {
  const totals =
    db.prepare(`SELECT (SELECT count(*) FROM inference_run_owners WHERE run_id IN (SELECT value FROM json_each(:runs))) AS inferences,
    (SELECT coalesce(sum(u.cost),0) FROM assistant_entry_run_owners a JOIN entry_usage u USING(trajectory_id,seq)
      WHERE a.run_id IN (SELECT value FROM json_each(:runs))) AS usd`);
  const tools =
    db.prepare(`SELECT json_extract(b.value,'$.name') AS name,count(*) AS count FROM assistant_entry_run_owners a
    JOIN entries e USING(trajectory_id,seq),json_each(e.entry,'$.message.content') b
    WHERE a.run_id IN (SELECT value FROM json_each(?)) AND json_extract(b.value,'$.type')='toolCall' GROUP BY name ORDER BY count DESC,name`);
  const shell = db.prepare(`SELECT c.id,c.command FROM command_run_owners o JOIN commands c ON c.id=o.command_id
    WHERE run_id IN (SELECT value FROM json_each(?)) ORDER BY c.id`);
  // Messages have no run FK. Use the single-flight Supervisor's send window,
  // and the actual delivery entries (never infer receipt from a subsequent reply).
  const messages = db.prepare(`SELECT id,created_at AS at,body FROM messages WHERE sender_id=? AND kind='message'
    AND created_at>=? AND created_at<=coalesce(?,'9999') ORDER BY id`);
  const deliveries =
    db.prepare(`SELECT t.id,t.name,d.entry_id FROM deliveries d JOIN trajectories t ON t.id=d.trajectory_id
    WHERE d.message_id=? AND t.id NOT IN (SELECT trajectory_id FROM supervisors) ORDER BY t.id`);
  return (runs: string, supervisor: string, started: string, ended: string | null) => {
    const commands = shell.all(runs) as SupervisorReview["shell"];
    const steering = messages.all(supervisor, started, ended).flatMap((m) => {
      const recipients = deliveries
        .all(m.id!)
        .map((d) => ({ id: String(d.id), name: String(d.name), ...(d.entry_id && { entry: String(d.entry_id) }) }));
      return recipients.length ? [{ id: Number(m.id), at: String(m.at), body: String(m.body), recipients }] : [];
    });
    return {
      ...(totals.get({ runs }) as { usd: number; inferences: number }),
      tools: tools.all(runs) as SupervisorReview["tools"],
      shell: commands,
      commands: commands.length,
      steering,
    };
  };
}

function reviewReader(db: DatabaseSync) {
  const activity = activityReader(db);
  const review =
    db.prepare(`SELECT q.agent,t.name AS agentName,o.task_id AS task,q.trigger,q.requested,q.started,q.ended,q.status,
    q.supervisor,q.entry,q.body,q.reply,(SELECT json_group_array(run_id) FROM supervisor_review_runs WHERE review_id=q.id) AS runs
    FROM supervisor_reviews q LEFT JOIN trajectories t ON t.id=q.agent LEFT JOIN run_task_owners o ON o.run_id=q.subject_run WHERE q.id=?`);
  const publication =
    db.prepare(`SELECT id AS publication,at AS requested,at AS ended,'legacy' AS trigger,'reported' AS status,
    author_id AS supervisor,entry_id AS entry,body,refs,agents AS subjects FROM supervisor_publications WHERE id=?`);
  const legacy =
    db.prepare(`SELECT started_at AS requested, started_at AS started, ended_at AS ended,'legacy' AS trigger,'reported' AS status,
    r.trajectory_id AS supervisor,e.id AS entry,json_extract(c.metadata,'$.message') AS body,json_array(r.id) AS runs
    FROM coordination_runs r JOIN run_completions c ON c.run_id=r.id LEFT JOIN entries e ON e.trajectory_id=r.trajectory_id AND e.seq=r.end_seq WHERE r.id=?`);
  return ({ id }: Key): SupervisorReview => {
    const [source, n] = id.split("-");
    const statement = source === "review" ? review : source === "publication" ? publication : legacy;
    const { runs, refs, subjects, ...row } = statement.get(Number(n))!;
    const details = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));
    const evidence = row.started
      ? activity(String(runs), String(row.supervisor), String(row.started), row.ended as string | null)
      : { usd: 0, inferences: 0, commands: 0, tools: [], shell: [], steering: [] };
    return {
      id,
      ...details,
      ...evidence,
      ...(refs && { refs: JSON.parse(String(refs)), subjects: JSON.parse(String(subjects)) }),
    } as SupervisorReview;
  };
}

export function readSupervision(
  db: DatabaseSync,
  agent: string | null = null,
  id: string | null = null,
  before: string | null = null,
): Supervision {
  const keys = db.prepare(index).all({ scope: agent }) as Key[];
  const { page, cursor } = pageKeys(keys, agent, id, before);
  return { reviews: page.map(reviewReader(db)), hasMore: !!cursor, ...(cursor && { cursor }) };
}
