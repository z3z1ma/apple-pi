// Take one indexed candidate per source before comparing their timestamps.
// A run can carry a structured result even when its detail is just “Finished.”
const substantive = (expr) => `nullif(nullif(trim(${expr},char(9,10,13,32)),''),'Finished.')`;
const runText = `coalesce(${substantive("detail")},${substantive("result ->> '$'")})`;

const query = `WITH crew AS MATERIALIZED (
  SELECT id,name,CASE WHEN held THEN 'held' ELSE state END AS state,started_by AS parent,
    (SELECT max(id) FROM coordination_runs WHERE trajectory_id=a.id) AS last
  FROM trajectories a WHERE retired_at IS NULL AND id!='workspace'
  ORDER BY last DESC,name LIMIT 500
)
SELECT a.*,p.name AS parentName,t.id AS taskId,t.title AS taskName,
  e.spec ->> '$.title' AS question,'decision:'||e.id||'@'||e.revision AS questionRef,
  (SELECT json_array(ref,at,outcome,substr(body,1,1801)) FROM (
    SELECT * FROM (
      SELECT 'run:'||run_id AS ref,ended_at AS at,outcome,${runText} AS body
      FROM run_results WHERE trajectory_id=a.id AND outcome!='suspended' AND ${runText} IS NOT NULL
      ORDER BY run_id DESC LIMIT 1
    )
    UNION ALL SELECT * FROM (
      SELECT 'message:'||m.id,m.created_at,'Report to '||p.name,m.body
      FROM messages m JOIN deliveries d ON d.message_id=m.id AND d.trajectory_id=a.parent
      WHERE m.sender_id=a.id AND m.kind='message' AND d.reason IN ('to','responder')
        AND ${substantive("m.body")} IS NOT NULL
      ORDER BY m.created_at DESC,m.id DESC LIMIT 1
    )
    UNION ALL SELECT * FROM (
      SELECT 'observation:'||id,created_at,'Observation',body
      FROM observations WHERE author_id=a.id AND ${substantive("body")} IS NOT NULL
      ORDER BY id DESC LIMIT 1
    )
  ) ORDER BY at DESC LIMIT 1) AS report
FROM crew a LEFT JOIN trajectories p ON p.id=a.parent
LEFT JOIN focus f ON f.trajectory_id=a.id AND f.ended_at IS NULL
LEFT JOIN tasks t ON t.id=f.task_id AND t.status!='closed'
LEFT JOIN elicitations e ON e.id=(SELECT max(id) FROM elicitations
  WHERE requester_id=a.id AND status='pending' AND target_person IS NULL)
ORDER BY a.last DESC,a.name`;

export async function reports() {
  const rows = await window.applePi.sql(query);
  return rows.map(({ report, ...agent }) => {
    const [ref, at, outcome, body] = report ? JSON.parse(report) : [null, null, null, null];
    const chars = body && Array.from(body);
    const text = chars?.length > 1800 ? chars.slice(0, 1799).join("") + "…" : body;
    return { ...agent, ref, at, outcome, text };
  });
}
