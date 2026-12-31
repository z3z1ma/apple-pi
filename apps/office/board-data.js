// As in the host's task summary reader, reopening invalidates the old outcome.
const transition = `LEFT JOIN task_status st ON st.id=(SELECT max(id) FROM task_status WHERE task_id=t.id)
  LEFT JOIN task_completion_details c ON c.status_id=st.id`;
const fields = `t.id,t.title,t.status,t.dir,t.description_revision,t.blocked_reason,t.parent_id,t.created_at,
  coalesce(s.revision,0) revision,st.created_at status_changed_at,
  CASE WHEN t.status='closed' THEN coalesce(c.outcome,'unspecified') END outcome,
  (SELECT deadline FROM deadline_events WHERE task_id=t.id ORDER BY id DESC LIMIT 1) deadline,
  (SELECT name FROM trajectories WHERE id=t.created_by) creator,
  (SELECT json_group_array(json_object('id',a.id,'name',a.name,'focused',EXISTS(
    SELECT 1 FROM focus f WHERE f.trajectory_id=a.id AND f.task_id=p.task_id AND f.ended_at IS NULL)) ORDER BY p.id)
    FROM participation p JOIN trajectories a ON a.id=p.trajectory_id
    WHERE p.task_id=t.id AND p.left_at IS NULL) participants`;

// Read the cursor and first deck together, even when empty. Older tasks can predate
// the revision index. On subsequent reads, a closed or deleted card is a removal.
function query(openOnly, incremental) {
  const filter = openOnly ? "t.status!='closed'" : "1";
  if (incremental)
    return `SELECT s.revision cursor,s.task_id,${fields} FROM task_summary_revisions s
    LEFT JOIN tasks t ON t.id=s.task_id AND ${filter} ${transition} WHERE s.revision>? ORDER BY s.revision`;
  return `SELECT cursor,t.id task_id,${fields}
    FROM (SELECT coalesce(max(revision),0) cursor FROM task_summary_revisions)
    LEFT JOIN tasks t ON ${filter} LEFT JOIN task_summary_revisions s ON s.task_id=t.id ${transition}`;
}

function merge(previous, changes) {
  const cards = new Map(previous?.cards);
  for (const { task_id, cursor: _cursor, ...row } of changes) {
    if (row.id == null) cards.delete(task_id);
    else {
      row.participants = JSON.parse(row.participants);
      for (const member of row.participants) member.focused = Boolean(member.focused);
      cards.set(row.id, row);
    }
  }
  const rows = [...cards.values()].sort((a, b) => b.id - a.id);
  return { cards, rows, open: rows.filter((t) => t.status !== "closed"), cursor: changes.at(-1).cursor };
}

let snapshot;
let pending = Promise.resolve();
async function refresh(pi, openOnly) {
  const previous = snapshot?.pi === pi && (openOnly || !snapshot.openOnly) ? snapshot : null;
  const limited = previous ? previous.openOnly : openOnly;
  const changes = await pi.sql(query(limited, !!previous), previous ? [previous.cursor] : []);
  if (!previous || changes.length) snapshot = { pi, openOnly: limited, ...merge(previous, changes) };
  return openOnly ? snapshot.open : snapshot.rows;
}

// Serialize corkboard and desk reads. Never advance the cache on a failed refresh.
export function tasks(openOnly = false) {
  const pi = window.applePi;
  const read = pending.then(() => refresh(pi, openOnly));
  pending = read.catch(() => {});
  return read;
}

const historyLimit = 80;
const clip = (value, size) =>
  `CASE WHEN length(${value})>${size} THEN substr(${value},1,${size})||'…' ELSE ${value} END`;
// Keep the current completion separate from the bounded timeline. A closure can
// be followed by many membership changes, and only a closure has a task pin.
const detail = `WITH selected AS (SELECT * FROM tasks WHERE id=?),
  events(at,kind,seq,actor,action,body,ref) AS (
    SELECT created_at,0,id,created_by,'created',NULL,'entry:'||created_by||'/'||source_entry_id FROM selected
    UNION ALL SELECT joined_at,1,id,trajectory_id,'joined',NULL,NULL FROM participation WHERE task_id=(SELECT id FROM selected)
    UNION ALL SELECT left_at,2,id,trajectory_id,'left',NULL,NULL FROM participation WHERE task_id=(SELECT id FROM selected) AND left_at IS NOT NULL
    UNION ALL SELECT created_at,3,id,changed_by,CASE WHEN deadline IS NULL THEN 'cleared deadline' ELSE 'set deadline' END,
      deadline,'entry:'||changed_by||'/'||source_entry_id FROM deadline_events WHERE task_id=(SELECT id FROM selected)
    UNION ALL SELECT created_at,4,id,actor_id,'execution: '||mode,NULL,NULL FROM task_execution_events WHERE task_id=(SELECT id FROM selected)
    UNION ALL SELECT h.created_at,5,h.id,h.changed_by,
      CASE WHEN h.status='closed' THEN 'closed · '||coalesce(d.outcome,'unspecified') ELSE 'status: '||h.status END,
      coalesce(h.reason,h.outcome),CASE WHEN h.status='closed' THEN 'task:'||h.task_id||'@'||h.id END
      FROM task_status h LEFT JOIN task_completion_details d ON d.status_id=h.id WHERE h.task_id=(SELECT id FROM selected)
  ), recent AS (SELECT * FROM events ORDER BY at DESC,kind DESC,seq DESC LIMIT ${historyLimit + 1})
  SELECT t.id,coalesce(s.revision,0) revision,t.blocked_refs,
    (SELECT json_group_array(json_object('label',coalesce(a.name,r.actor,'Human')||' · '||r.action,
      'at',r.at,'text',${clip("r.body", 500)},'ref',r.ref) ORDER BY r.at DESC,r.kind DESC,r.seq DESC)
      FROM recent r LEFT JOIN trajectories a ON a.id=r.actor) history,
    CASE WHEN t.status='closed' AND st.status='closed' THEN json_object(
      'ref','task:'||t.id||'@'||st.id,'at',st.created_at,'outcome',coalesce(c.outcome,'unspecified'),
      'result',${clip("CASE json_type(c.result) WHEN 'text' THEN json_extract(c.result,'$') WHEN 'null' THEN '' ELSE coalesce(c.result,'') END", 4000)},
      'refs',(SELECT json_group_array(input ORDER BY input) FROM work_citations WHERE source='task:'||t.id||'@'||st.id)) END completion
  FROM selected t LEFT JOIN task_summary_revisions s ON s.task_id=t.id ${transition}`;

export async function taskDetail(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid task ID.");
  const [row] = await window.applePi.sql(detail, [id]);
  if (!row) throw new Error(`Task #${id} not found.`);
  const history = JSON.parse(row.history);
  return {
    ...row,
    history: history.slice(0, historyLimit),
    moreHistory: history.length > historyLimit,
    blocked_refs: JSON.parse(row.blocked_refs ?? "[]"),
    completion: JSON.parse(row.completion),
  };
}
