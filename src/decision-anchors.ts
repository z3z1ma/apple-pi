import type { DatabaseSync } from "node:sqlite";
import { consultationLink, decisionHeader } from "./decision-history.ts";
import type { DecisionAnchor } from "./browser-contract.ts";

// A decision belongs where it was created, not where its eventual answer arrived. Model operations and
// script calls now record the caller's entry position atomically with creation. Older records have no
// position: their successful creation receipts are durable evidence, too. Query physical entries (not
// inherited transcript rows), so a fork never gains a second actionable copy of its parent's decision.
export function decisionAnchors(db: DatabaseSync, requester: string, from: number, through: number): DecisionAnchor[] {
  const rows = db
    .prepare(`
    -- A pair of index seeks normally rules out receipt recovery altogether. For mixed histories,
    -- identify candidates in narrow headers before touching potentially multi-MB tool outputs.
    WITH legacy AS MATERIALIZED (
      SELECT 1 WHERE EXISTS (SELECT 1 FROM elicitations WHERE requester_id=?1 AND source_seq IS NULL)
        OR EXISTS (SELECT 1 FROM consultations WHERE requester_id=?1 AND source_seq IS NULL)
    ), receipts AS MATERIALIZED (
      SELECT e.seq, json_extract(e.entry,'$.message.toolName') AS name,
        json_extract(e.entry,'$.message.details') AS details,
        json_extract(e.entry,'$.message.content[0].text') AS body
      FROM legacy CROSS JOIN entries e INDEXED BY entries_by_role LEFT JOIN entry_headers h
        ON h.trajectory_id=e.trajectory_id AND h.seq=e.seq
      WHERE e.trajectory_id=?1 AND e.seq BETWEEN ?2 AND ?3 AND e.role='toolResult'
        AND CASE WHEN h.seq IS NULL THEN json_extract(e.entry,'$.message.toolName') ELSE h.tool END IN ('elicit','consult')
        AND NOT coalesce(CASE WHEN h.seq IS NULL THEN json_extract(e.entry,'$.message.isError') ELSE h.is_error END,0)
      UNION ALL
      SELECT seq, name, result_json AS details, result AS body
      FROM legacy CROSS JOIN script_calls WHERE trajectory_id=?1 AND seq BETWEEN ?2 AND ?3
        AND name IN ('elicit','consult') AND is_error=0
    ), identities AS (
      SELECT seq, name, CASE name
        WHEN 'elicit' THEN coalesce(json_extract(details,'$.elicitation.id'),
          CASE WHEN json_valid(body) THEN json_extract(body,'$.id') END)
        WHEN 'consult' THEN coalesce(json_extract(details,'$.consultation.id'),json_extract(details,'$.id'),
          CASE WHEN body=('Started consultation ' || CAST(substr(body,22) AS INTEGER) || '.')
            THEN CAST(substr(body,22) AS INTEGER) END)
        END AS id
      FROM receipts
      -- Only creation belongs here. Reads include a room, cancellation returns a settled
      -- decision, and revisions increment revision. Older receipts can omit these fields.
      WHERE name!='elicit' OR (
        coalesce(json_extract(details,'$.elicitation.revision'),
          CASE WHEN json_valid(body) THEN json_extract(body,'$.revision') END,1)=1
        AND coalesce(json_extract(details,'$.elicitation.status'),
          CASE WHEN json_valid(body) THEN json_extract(body,'$.status') END,'pending')='pending'
        AND json_type(details,'$.elicitation.room') IS NULL
        AND CASE WHEN json_valid(body) THEN json_type(body,'$.room') END IS NULL
      )
    ), positions AS (
      SELECT 'elicitation' AS type, id, source_seq AS seq FROM elicitations
        WHERE requester_id=?1 AND source_seq BETWEEN ?2 AND ?3
      UNION ALL
      SELECT 'consultation', id, source_seq FROM consultations
        WHERE requester_id=?1 AND source_seq BETWEEN ?2 AND ?3
      UNION ALL
      SELECT 'elicitation', e.id, min(r.seq) FROM identities r JOIN elicitations e ON e.id=r.id
        WHERE r.name='elicit' AND e.requester_id=?1 AND e.source_seq IS NULL GROUP BY e.id
      UNION ALL
      SELECT 'consultation', c.id, min(r.seq) FROM identities r JOIN consultations c ON c.id=r.id
        WHERE r.name='consult' AND c.requester_id=?1 AND c.source_seq IS NULL GROUP BY c.id
    )
    SELECT p.type AS type, p.id AS id, p.seq AS seq, json_extract(e.spec,'$.title') AS title,
      e.status, NULL AS phase, e.task_id AS task, e.created_at AS createdAt, e.resolved_at AS resolvedAt,e.target_person AS target,e.resolved_by AS actor,
      e.revision, (SELECT count(*) FROM decision_contributions WHERE decision_id=e.id) AS contributionCount,
      (SELECT count(*) FROM decision_updates u WHERE u.decision='elicitation:' || e.id) AS updateCount
    FROM positions p JOIN elicitations e ON p.type='elicitation' AND e.id=p.id
    WHERE NOT EXISTS (SELECT 1 FROM consultations c WHERE ${consultationLink("e.id")})
    UNION ALL
    SELECT p.type,p.id,p.seq,json_extract(c.record,'$.title'),
      CASE WHEN json_extract(c.record,'$.phase') IN ('complete','cancelled') THEN json_extract(c.record,'$.phase') ELSE 'pending' END,
      json_extract(c.record,'$.phase'),json_extract(c.record,'$.task'),
      json_extract(c.record,'$.createdAt'),json_extract(c.record,'$.resolvedAt'),json_extract(c.record,'$.targetPerson'),
      coalesce((SELECT resolved_by FROM elicitations WHERE id=json_extract(c.record,'$.elicitationId')),json_extract(c.record,'$.resolvedBy')),
      1, 0, (SELECT count(*) FROM decision_updates u WHERE u.decision='consultation:' || c.id)
    FROM positions p JOIN consultations c ON p.type='consultation' AND c.id=p.id
    ORDER BY 3,8,1,2
  `)
    .all(requester, from, through);
  return rows.map((row) => decisionHeader(row) as DecisionAnchor);
}
