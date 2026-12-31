export const pageSize = 40;
const historyLimit = 64;
const header = `d.id,d.status,d.requester,d.requester_id requesterId,d.task_id taskId,
  d.created_at createdAt,d.contribution_count contributionCount`;

export async function listDecisions(search = "", status = "all", offset = 0) {
  if (!["all", "pending", "answered", "cancelled"].includes(status)) throw new Error("Unknown decision status.");
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid decision offset.");
  const text = search.trim();
  const id = text.match(/^(?:#|decision:|elicitation:)?(\d+)$/i)?.[1] ?? null;
  const rows = await window.applePi.sql(
    `SELECT ${header},d.revision,d.resolved_at resolvedAt,json_extract(d.spec,'$.title') title
     FROM decisions d WHERE (?='all' OR d.status=?) AND
       (?='' OR d.id=? OR instr(lower(title),lower(?)) OR instr(lower(d.requester),lower(?)))
     ORDER BY (d.status='pending') DESC,d.id DESC LIMIT ? OFFSET ?`,
    [status, status, text, id, text, text, pageSize + 1, offset],
  );
  return { rows: rows.slice(0, pageSize), more: rows.length > pageSize };
}

// One statement: a revision or resolution arriving mid-read must not mix two snapshots.
// Keep HTML inside the database. Pair its fingerprint with its original path so
// a changed program is visible even when the author keeps its title.
const detail = `WITH RECURSIVE
  selected AS (
    SELECT r.* FROM decisions d JOIN decision_revisions r ON r.decision_id=d.id
    WHERE d.id=? AND r.revision=coalesce(?,d.revision)
  ),
  visuals AS MATERIALIZED (SELECT row_number() OVER () n,fullkey,sha256(value) digest
    FROM selected,json_tree(spec) WHERE key='html'),
  stripped(n,spec) AS (
    SELECT 0,spec FROM selected UNION ALL
    SELECT v.n,json_remove(s.spec,v.fullkey) FROM stripped s JOIN visuals v ON v.n=s.n+1
  ),
  counts AS (
    SELECT revision,count(*) total FROM decision_contributions WHERE decision_id=(SELECT decision_id FROM selected)
    GROUP BY revision
  )
  SELECT ${header},d.revision currentRevision,r.revision,d.target_person targetPerson,
    (SELECT spec FROM stripped ORDER BY n DESC LIMIT 1) spec,
    EXISTS(SELECT 1 FROM visuals) hasVisual,
    (SELECT json_group_object(fullkey,digest) FROM visuals) visuals,
    CASE WHEN d.revision=r.revision THEN d.resolved_at END resolvedAt,
    CASE WHEN d.revision=r.revision THEN d.resolved_by END resolvedBy,
    CASE WHEN d.revision=r.revision THEN d.dismissed END dismissed,
    CASE WHEN d.revision=r.revision THEN d.feedback END feedback,
    CASE WHEN d.revision=r.revision AND d.status='answered' THEN d.answer END answer,
    (SELECT json_group_array(json_object(
      'revision',revision,'title',title,'createdAt',created_at,'author',json(author),'reason',reason,
      'contributionCount',coalesce(total,0))) FROM (
        SELECT h.revision,json_extract(h.spec,'$.title') title,h.created_at,h.author,h.reason,c.total
        FROM decision_revisions h LEFT JOIN counts c USING(revision)
        WHERE h.decision_id=d.id ORDER BY (h.revision=r.revision) DESC,h.revision DESC LIMIT ${historyLimit + 1}
    )) revisions,
    (SELECT json_group_array(json_object(
      'id',id,'revision',revision,'createdAt',created_at,'author',json(author),'body',body,'refs',json(refs),
      'answer',json(answer),'hasVisual',hasVisual,'visualTitle',visualTitle,'replyTo',reply_to,'advisor',advisor,
      'attachments',json(attachments))) FROM (
        SELECT c.id,c.revision,c.created_at,c.author,c.body,c.refs,c.answer,c.visual IS NOT NULL hasVisual,
          json_extract(c.visual,'$.title') visualTitle,c.reply_to,x.advisor,x.attachments
        FROM decision_contributions c LEFT JOIN network_decision_context x ON x.contribution=c.id
        WHERE c.decision_id=d.id AND c.revision=r.revision ORDER BY c.id DESC LIMIT ${historyLimit + 1}
    )) advice,
    (SELECT json_group_array(json_object(
      'id',id,'kind',kind,'successor',successor,'createdAt',created_at,'body',body,'refs',json(refs),
      'author',CASE WHEN author_id IS NOT NULL THEN json_object('kind','agent','id',author_id,'name',name) END)) FROM (
        SELECT o.id,u.kind,u.successor,o.created_at,o.body,o.refs,o.author_id,a.name
        FROM decision_updates u JOIN observations o ON o.id=u.observation_id LEFT JOIN trajectories a ON a.id=o.author_id
        WHERE d.revision=r.revision AND d.status='answered' AND u.decision='elicitation:'||d.id
        ORDER BY u.observation_id DESC LIMIT ${historyLimit + 1}
    )) updates
  FROM selected r JOIN decisions d ON d.id=r.decision_id`;

export async function readDecision(id, revision = null) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid decision ID.");
  if (revision !== null && (!Number.isSafeInteger(revision) || revision < 1)) throw new Error("Invalid revision.");
  const [row] = await window.applePi.sql(detail, [id, revision]);
  if (!row) throw new Error(`Decision #${id}${revision ? ` revision ${revision}` : ""} not found.`);
  return decode(row);
}

function decode(row) {
  for (const key of ["spec", "answer", "feedback", "resolvedBy", "targetPerson"]) row[key] = JSON.parse(row[key]);
  row.visuals = JSON.parse(row.visuals ?? "{}");
  row.title = row.spec.title;
  row.hasVisual = Boolean(row.hasVisual);
  row.dismissed = Boolean(row.dismissed);
  for (const key of ["revisions", "advice", "updates"]) {
    const entries = JSON.parse(row[key]);
    row[`more${key[0].toUpperCase()}${key.slice(1)}`] = entries.length > historyLimit;
    row[key] = entries.slice(0, historyLimit).reverse();
  }
  // The requested revision takes priority at the cap, even when older than the latest 64.
  row.revisions.sort((a, b) => a.revision - b.revision);
  for (const item of row.advice) item.hasVisual = Boolean(item.hasVisual);
  return row;
}
