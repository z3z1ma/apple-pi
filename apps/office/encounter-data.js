// One visit is one snapshot. Sample each person's own history, not the
// global activity feed (where a quiet colleague might never appear).
const dossier = `WITH
  sent AS MATERIALIZED (SELECT id, created_at FROM messages WHERE sender_id=?1 AND kind='message' ORDER BY created_at DESC LIMIT 32),
  contacts AS (SELECT d.trajectory_id peer,max(s.id) last FROM sent s JOIN deliveries d ON d.message_id=s.id
    WHERE d.reason IN ('to','responder') AND d.trajectory_id<>?1 GROUP BY d.trajectory_id ORDER BY last DESC LIMIT 6),
  projects AS MATERIALIZED (SELECT task_id,joined_at FROM participation WHERE trajectory_id=?1 AND left_at IS NULL ORDER BY id DESC LIMIT 3),
  history AS MATERIALIZED (SELECT id,tool,at FROM entry_headers WHERE trajectory_id=?1 ORDER BY seq DESC LIMIT 80)
SELECT 'First brief' kind, 'agent:'||id ref, substr(purpose,1,321) title, created_at at, started_by peer FROM trajectories WHERE id=?1
UNION ALL SELECT 'Current task','task:'||t.id, substr(t.title,1,321), p.joined_at, NULL FROM projects p JOIN tasks t ON t.id=p.task_id
UNION ALL SELECT * FROM (SELECT 'On task '||p.task_id,'task:'||p.task_id,NULL,m.joined_at,m.trajectory_id FROM projects p
  JOIN participation m ON p.task_id=m.task_id WHERE m.left_at IS NULL AND m.trajectory_id<>?1 ORDER BY m.id DESC LIMIT 6)
UNION ALL SELECT * FROM (SELECT 'Field note','observation:'||id,substr(body,1,321),created_at,NULL FROM observations
  WHERE author_id=?1 ORDER BY id DESC LIMIT 2)
UNION ALL SELECT 'Wrote to','message:'||s.id,NULL,s.created_at,c.peer FROM contacts c JOIN sent s ON s.id=c.last
UNION ALL SELECT * FROM (SELECT 'Tool','entry:'||?1||'/'||id,tool,at,NULL FROM history WHERE tool IS NOT NULL ORDER BY at DESC LIMIT 12)`;

export async function evidence(id) {
  const rows = await window.applePi.sql(dossier, [id]);
  const tools = new Map(),
    people = new Map(),
    papers = [];
  for (const row of rows) {
    if (row.kind === "Tool") {
      if (!tools.has(row.title)) tools.set(row.title, row);
    } else if (row.kind === "First brief") continue;
    else if (row.peer) {
      if (!people.has(row.peer)) people.set(row.peer, row);
    } else papers.push(row);
  }
  addBrief(rows, people, papers);
  return { tools: [...tools.values()].slice(0, 3), people: [...people.values()], papers };
}
function addBrief(rows, people, papers) {
  const brief = rows.find((r) => r.kind === "First brief");
  if (brief?.peer && !people.has(brief.peer)) people.set(brief.peer, { ...brief, kind: "Started by" });
  if (brief?.title) papers.push(brief);
}
