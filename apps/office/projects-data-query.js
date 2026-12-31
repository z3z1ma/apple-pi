// A status id pins *only* a closure. Reopening must not inherit a verdict.
const task = `json_object('id',t.id,'ref','task:'||t.id,'parentId',t.parent_id,'title',t.title,
 'status',t.status,'revision',coalesce(s.id,0),'at',coalesce(s.created_at,t.created_at),
 'outcome',CASE WHEN t.status='closed' AND s.status='closed' THEN coalesce(c.outcome,'unspecified') END,
 'blockedReason',t.blocked_reason,'descriptionRef','file:'||rtrim(t.dir,'/')||'/task.md@'||t.description_revision,
 'childCount',(SELECT count(*) FROM tasks WHERE parent_id=t.id),
 'memberCount',(SELECT count(*) FROM participation WHERE task_id=t.id AND left_at IS NULL))`;
const transition = `LEFT JOIN task_status s ON s.id=(SELECT max(id) FROM task_status WHERE task_id=t.id)
 LEFT JOIN task_completion_details c ON c.status_id=s.id`;

// Seed older work independently: the summary index can be younger than the tasks.
export const tree = `WITH RECURSIVE selected(id) AS MATERIALIZED (SELECT coalesce(
 (SELECT id FROM tasks WHERE id=?1),
 (SELECT task_id FROM focus WHERE trajectory_id=?2 AND ended_at IS NULL LIMIT 1),
 (SELECT task_id FROM participation WHERE trajectory_id=?2 AND left_at IS NULL ORDER BY id DESC LIMIT 1),
 (SELECT r.task_id FROM task_summary_revisions r CROSS JOIN tasks t ON t.id=r.task_id ORDER BY r.revision DESC LIMIT 1),
 (SELECT max(id) FROM tasks))),
 kids AS (SELECT id FROM tasks WHERE parent_id=(SELECT id FROM selected) ORDER BY id DESC LIMIT 160),
 recent AS (SELECT task_id FROM task_summary_revisions ORDER BY revision DESC LIMIT 128),
 newest AS (SELECT id FROM tasks ORDER BY id DESC LIMIT 160),
 family(id) AS (SELECT id FROM selected UNION SELECT * FROM kids UNION SELECT * FROM recent UNION SELECT * FROM newest
 UNION SELECT t.parent_id FROM family f CROSS JOIN tasks t ON t.id=f.id WHERE t.parent_id IS NOT NULL LIMIT 640)
 SELECT ${task} item,(SELECT id FROM selected) focusId,(SELECT count(*) FROM tasks) total
 FROM family f CROSS JOIN tasks t ON t.id=f.id LEFT JOIN task_summary_revisions r ON r.task_id=t.id ${transition}
 ORDER BY r.revision DESC,t.id DESC`;

// These projections travel in one SQLite snapshot, including the latest outcome,
// its exact result, the immediately preceding state versions, and the roster.
const status = `SELECT json_object('kind',CASE WHEN s.status='closed' THEN 'result' ELSE 'status' END,
 'agentId',s.changed_by,'at',s.created_at,'revision',s.id,
 'ref','task:'||s.task_id||CASE WHEN s.status='closed' THEN '@'||s.id ELSE '' END,
 'status',CASE WHEN s.status='closed' THEN coalesce(c.outcome,'unspecified') ELSE s.status END,
 'body',substr(coalesce(nullif(c.result,'null'),s.reason,s.outcome),1,8001),
 'extra',CASE WHEN c.result!='null' THEN substr(s.outcome,1,8001) END,
 'refs',CASE WHEN s.status!='closed' THEN coalesce(s.refs,'[]') END) item
 FROM task_status s LEFT JOIN task_completion_details c ON c.status_id=s.id WHERE s.task_id=?1 ORDER BY s.id DESC LIMIT 32`;

const reports = `SELECT json_object('kind','return','agentId',w.trajectory_id,'at',w.ended_at,
 'ref','run:'||w.run_id,'status',w.outcome,'body',substr(coalesce(CASE WHEN w.authored OR w.outcome='failure'
 THEN nullif(w.body,'') END,nullif(w.result,'null')),1,8001),
 'extra',CASE WHEN (w.authored OR w.outcome='failure') AND length(w.body) THEN substr(nullif(w.result,'null'),1,8001) END) item
 FROM (SELECT run_id FROM run_task_owners WHERE task_id=?1 ORDER BY run_id DESC LIMIT 512) r
 CROSS JOIN work_returns w ON w.run_id=r.run_id WHERE ((w.authored OR w.outcome='failure') AND length(trim(w.body))) OR w.result!='null'
 ORDER BY w.ended_at DESC,w.run_id DESC LIMIT 48`;

const notes = `SELECT json_object('kind','observation','agentId',o.author_id,'at',o.created_at,
 'ref','observation:'||o.id,'title',nullif(o.subject,'task:'||cast(?1 AS INTEGER)),'status','recorded','body',substr(o.body,1,8001),
 'sourceRef',CASE WHEN o.script_call_id IS NULL THEN 'entry:'||o.author_id||'/'||o.source_entry_id END) item
 FROM (SELECT id FROM (SELECT id FROM observations WHERE subject='task:'||cast(?1 AS INTEGER) ORDER BY id DESC LIMIT 32)
 UNION SELECT id FROM observations WHERE id>(SELECT max(id)-1024 FROM observations) AND focused_task_id=?1
 ORDER BY id DESC LIMIT 32) a CROSS JOIN observations o ON o.id=a.id`;

// Cite the exact question, not an inferred answer or the interactive spec.
const decisions = `SELECT json_object('kind','decision','agentId',d.requester_id,'at',coalesce(d.resolved_at,r.created_at),
 'ref','decision:'||d.id||'@'||d.revision,'revision',d.revision,'status',d.status,'title',r.spec->>'$.title',
 'body',substr(coalesce(r.spec->>'$.description',r.spec->>'$.title'),1,8001)) item
 FROM elicitations d JOIN decision_revisions r ON r.decision_id=d.id AND r.revision=d.revision
 WHERE d.task_id=?1 ORDER BY d.id DESC LIMIT 24`;

function versions(ids) {
  return `SELECT json_object('kind','state','agentId',s.changed_by,'at',s.created_at,'ref',s.ref,'revision',s.id,
 'title',s.key,'status',CASE WHEN s.value IS NULL THEN 'deleted' WHEN p.value IS NULL THEN 'created' ELSE 'updated' END,
 'body',substr(s.value,1,8001),'sourceRef',CASE WHEN s.script_call_id IS NULL THEN 'entry:'||s.changed_by||'/'||s.source_entry_id END,
 'previous',p.ref,'priorBody',substr(p.value,1,8001)) item
 FROM (${ids}) a CROSS JOIN state_events s ON s.id=a.id LEFT JOIN state_events p ON p.id=(SELECT max(id)
 FROM state_events WHERE scope=s.scope AND key=s.key AND id<s.id)`;
}
const scoped = versions(
  `SELECT id FROM state_events WHERE scope='task:'||cast(?1 AS INTEGER) ORDER BY id DESC LIMIT 32`,
);
const person = `json_object('id',t.id,'name',t.name,'state',t.state,'retired',t.retired_at IS NOT NULL,
 'focused',EXISTS(SELECT 1 FROM focus INDEXED BY focus_active_by_trajectory WHERE trajectory_id=t.id AND task_id=?1 AND ended_at IS NULL),
 'joinedAt',p.joined_at,'leftAt',p.left_at)`;
const changes = `SELECT 'change' type,e.item,
 coalesce(e.item->>'$.refs',(SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=e.item->>'$.ref')) citations
 FROM events e`;
export const detail = `WITH events AS MATERIALIZED (
 ${[status, reports, notes, decisions, scoped].map((q) => `SELECT item FROM (${q})`).join(" UNION ALL ")}),
 spans AS MATERIALIZED (SELECT id,trajectory_id FROM (SELECT id,trajectory_id FROM participation
 WHERE task_id=?1 ORDER BY id DESC LIMIT 256) UNION ALL SELECT id,trajectory_id FROM (SELECT id,trajectory_id
 FROM participation WHERE task_id=?1 AND left_at IS NULL LIMIT 256)),
 crew AS (SELECT trajectory_id id,max(id) span FROM spans GROUP BY trajectory_id),
 authors AS (SELECT id FROM crew UNION SELECT item->>'$.agentId' FROM events)
 SELECT 'task' type,${task} item,NULL citations,
 (EXISTS(SELECT 1 FROM participation WHERE task_id=?1 LIMIT 1 OFFSET 256)
 OR EXISTS(SELECT 1 FROM run_task_owners WHERE task_id=?1 LIMIT 1 OFFSET 512)
 OR EXISTS(SELECT 1 FROM task_status WHERE task_id=?1 LIMIT 1 OFFSET 32)
 OR EXISTS(SELECT 1 FROM state_events WHERE scope='task:'||cast(?1 AS INTEGER) LIMIT 1 OFFSET 32)
 OR EXISTS(SELECT 1 FROM elicitations WHERE task_id=?1 LIMIT 1 OFFSET 24)
 OR EXISTS(SELECT 1 FROM observations WHERE subject='task:'||cast(?1 AS INTEGER) LIMIT 1 OFFSET 32)) clipped
 FROM tasks t ${transition} WHERE t.id=?1
 UNION ALL SELECT 'person',${person},NULL,NULL FROM authors a CROSS JOIN trajectories t ON t.id=a.id
 LEFT JOIN crew m ON m.id=a.id LEFT JOIN participation p ON p.id=coalesce(m.span,
 (SELECT id FROM participation WHERE task_id=?1 AND trajectory_id=a.id AND left_at IS NULL LIMIT 1))
 UNION ALL SELECT *,NULL FROM (${changes})`;

// Direct tool writes only. Never assign an adjacent script change, or a cited
// file, to a return on the strength of temporal proximity.
const writes = versions(`SELECT s.id FROM owned r CROSS JOIN entries e ON e.trajectory_id=r.trajectory_id
 AND e.seq>max(r.start_seq,r.end_seq-2048) AND e.seq<=r.end_seq
 CROSS JOIN state_events s ON s.changed_by=e.trajectory_id AND s.source_entry_id=e.id AND s.script_call_id IS NULL
 ORDER BY e.seq DESC,s.id DESC LIMIT 65`);
export const lineage = `WITH owned AS MATERIALIZED (
 SELECT r.* FROM coordination_runs r JOIN run_task_owners o ON o.run_id=r.id
 WHERE r.id=?1 AND o.task_id=?2 AND r.trajectory_id=?3 AND r.ended_at IS NOT NULL),events AS (${writes})
 SELECT 'run' type,end_seq-start_seq item,NULL citations,NULL clipped FROM owned UNION ALL SELECT *,NULL FROM (${changes})`;
