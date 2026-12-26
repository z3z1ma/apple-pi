import type { DatabaseSync } from "node:sqlite";
import type { Supervision, SupervisorReview, SupervisorInbox, SupervisorSummary } from "./browser-contract.ts";
import { overflowTokens } from "./context-overflow.ts";
import { historyReader, type Key, type Search } from "./supervision-page.ts";

function totalsReader(db: DatabaseSync) {
  const totals =
    db.prepare(`SELECT (SELECT count(*) FROM inference_run_owners WHERE run_id IN (SELECT value FROM json_each(:runs))) AS inferences,
    (SELECT coalesce(sum(u.cost),0) FROM assistant_entry_run_owners a JOIN entry_usage u USING(trajectory_id,seq)
      WHERE a.run_id IN (SELECT value FROM json_each(:runs))) AS usd`);
  return (runs: string) => totals.get({ runs }) as { usd: number; inferences: number };
}
function activityReader(db: DatabaseSync) {
  const totals = totalsReader(db);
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
      ...totals(runs),
      tools: tools.all(runs) as SupervisorReview["tools"],
      shell: commands,
      commands: commands.length,
      steering,
    };
  };
}

// One review can span several runs. Keep earlier repairs, but only associate a
// final inference error with the run that actually ended the review.
function contextReader(db: DatabaseSync) {
  const issues = db.prepare(`WITH runs(id) AS (SELECT value FROM json_each(?)), repairs AS (
      SELECT * FROM context_recoveries WHERE recovery_run IN runs
    ), rejected(id) AS (
      SELECT rejected_id FROM repairs UNION
      SELECT id FROM inferences WHERE id=(SELECT max(inference_id) FROM inference_run_owners WHERE run_id=?)
        AND stop_reason='error'
    )
    SELECT i.id AS inference,i.created_at AS at,i.model,i.context_tokens AS estimate,
      substr(i.error,1,4096) AS error,
      CASE WHEN c.repair_version IS NOT NULL THEN (SELECT count(*) FROM inferences
        WHERE trajectory_id=i.trajectory_id AND stack_version_id=c.repair_version) END AS repairSteps,
      (SELECT review_id FROM inference_run_owners o JOIN supervisor_review_runs r USING(run_id)
        WHERE o.inference_id=i.id AND o.run_id NOT IN runs) AS rejectedReview,
      c.replacement_version AS replacementVersion,substr(c.failure,1,4096) AS failure
    FROM rejected r JOIN inferences i ON i.id=r.id LEFT JOIN repairs c ON c.rejected_id=i.id ORDER BY i.id`);
  return (runs: string, terminal: number | null) => {
    const rows = issues.all(runs, terminal);
    if (!rows.length) return {};
    const contextIssues = rows.map((row) => ({
      ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)),
      overflow: overflowTokens(String(row.error)),
    }));
    return { contextIssues };
  };
}

function rowReader(db: DatabaseSync, brief: boolean) {
  const body = (column: string) => (brief ? `substr(${column},1,481) AS excerpt` : `${column} AS body`);
  const review =
    db.prepare(`SELECT q.agent,t.name AS agentName,o.task_id AS task,q.trigger,q.requested,q.started,q.ended,
    CASE WHEN q.started IS NOT NULL THEN q.limit_minutes END AS limitMinutes,
    CASE WHEN q.dismissed_by IS NOT NULL THEN 'dismissed' ELSE q.status END AS status,
    CASE WHEN q.status IN ('failed','interrupted','running') THEN substr(coalesce(q.expiry_detail,
      nullif((SELECT detail FROM run_completions WHERE run_id=q.report_run),''),
      (SELECT error FROM inferences WHERE id=(SELECT max(inference_id) FROM inference_run_owners WHERE run_id=q.report_run))
    ),1,${brief ? 160 : 4096}) END AS reason,
    q.supervisor,${body("q.body")},${brief ? "" : "q.entry,q.reply,q.report_run,"}(SELECT json_group_array(run_id) FROM supervisor_review_runs WHERE review_id=q.id) AS runs
    FROM supervisor_reviews q LEFT JOIN trajectories t ON t.id=q.agent LEFT JOIN run_task_owners o ON o.run_id=q.subject_run WHERE q.id=?`);
  const publication =
    db.prepare(`SELECT id AS publication,at AS requested,at AS ended,'legacy' AS trigger,'reported' AS status,
    ${body("body")} ${brief ? "" : ",author_id AS supervisor,entry_id AS entry,refs,agents AS subjects"} FROM supervisor_publications WHERE id=?`);
  const legacy =
    db.prepare(`SELECT started_at AS requested, started_at AS started, ended_at AS ended,'legacy' AS trigger,'reported' AS status,
    r.trajectory_id AS supervisor,${brief ? "" : "e.id AS entry,"}${body("json_extract(c.metadata,'$.message')")},json_array(r.id) AS runs
    FROM coordination_runs r JOIN run_completions c ON c.run_id=r.id LEFT JOIN entries e ON e.trajectory_id=r.trajectory_id AND e.seq=r.end_seq WHERE r.id=?`);
  return ({ id }: Key) => {
    const [source, n] = id.split("-");
    const statement = source === "review" ? review : source === "publication" ? publication : legacy;
    return statement.get(Number(n))!;
  };
}
function reviewReader(db: DatabaseSync) {
  const activity = activityReader(db);
  const context = contextReader(db);
  const read = rowReader(db, false);
  return (key: Key): SupervisorReview => {
    const { id } = key;
    const { runs, refs, subjects, report_run, ...row } = read(key);
    const details = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));
    const evidence = row.started
      ? activity(String(runs), String(row.supervisor), String(row.started), row.ended as string | null)
      : { usd: 0, inferences: 0, commands: 0, tools: [], shell: [], steering: [] };
    return {
      id,
      ...details,
      ...evidence,
      ...(row.started &&
        row.trigger !== "legacy" &&
        context(String(runs), row.status === "failed" ? Number(report_run) : null)),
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
  const history = historyReader(db, agent);
  const { keys, ...paging } = history.page(before);
  const rows = before ? keys : history.withExtras(keys, id);
  return { reviews: rows.map(reviewReader(db)), ...paging };
}

export function readReview(db: DatabaseSync, id: string | null) {
  const key = historyReader(db).byId(id);
  return key ? reviewReader(db)(key) : null;
}

function summaryReader(db: DatabaseSync) {
  const read = rowReader(db, true);
  const totals = totalsReader(db);
  const count = db.prepare(`SELECT count(*) AS sent FROM messages m WHERE sender_id=? AND kind='message'
    AND created_at>=? AND created_at<=coalesce(?,'9999') AND EXISTS(SELECT 1 FROM deliveries d WHERE d.message_id=m.id
      AND d.trajectory_id NOT IN (SELECT trajectory_id FROM supervisors))`);
  const cache = new Map<string, SupervisorSummary>();
  return (key: Key) => {
    const cached = cache.get(key.id);
    if (cached) return cached;
    const { runs, supervisor, ...row } = read(key);
    const details = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));
    const sent = row.started ? Number(count.get(supervisor!, row.started, row.ended!)!.sent) : 0;
    const summary = {
      id: key.id,
      ...details,
      hasReport: !!row.excerpt,
      sent,
      ...(row.started ? totals(String(runs)) : { usd: 0, inferences: 0 }),
    } as SupervisorSummary;
    cache.set(key.id, summary);
    return summary;
  };
}

export function readInbox(db: DatabaseSync, before: string | null, search: Search): SupervisorInbox {
  const history = historyReader(db);
  const { keys, ...paging } = history.page(before, search);
  const summary = summaryReader(db);
  const reviews = keys.map(summary);
  if (before) return { reviews, ...paging, activity: [] };
  const active = history.active();
  const latest = history.latest();
  return {
    reviews,
    ...paging,
    queued: history.queued(),
    activity: history
      .activity()
      .map(summary)
      .map((item) => {
        const { excerpt: _, ...row } = item;
        return row;
      }),
    ...(latest && { latest: summary(latest) }),
    ...(active && { active: summary(active) }),
  };
}
