// Only the approved projections cross the frame boundary. Neither an arbitrary
// state value, form program/answer, message body nor transcript is a preview.
const recent = [
  `SELECT 'observation:'||id FROM observations ORDER BY id DESC LIMIT 128`,
  `SELECT 'decision:'||decision_id||'@'||revision FROM decision_revisions ORDER BY rowid DESC LIMIT 64`,
  `SELECT ref FROM state_events WHERE scope='workspace' AND id>(SELECT max(id)-4096 FROM state_events WHERE scope='workspace')
    AND key GLOB 'ideas/*' ORDER BY id DESC LIMIT 48`,
  `SELECT 'run:'||id FROM coordination_runs WHERE ended_at IS NOT NULL ORDER BY ended_at DESC,id DESC LIMIT 192`,
];
export const candidates = recent.map((q) => `SELECT * FROM (${q})`).join(" UNION ALL ");

export function pages(pattern, center) {
  return `ids AS MATERIALIZED (
    SELECT ref,substr(ref,1,instr(ref,':')-1) type,
      cast(substr(ref,instr(ref,':')+1) AS INTEGER) num,
      CASE WHEN instr(ref,'@') THEN cast(substr(ref,instr(ref,'@')+1) AS INTEGER) END rev,
      ${center ? "CASE WHEN ref=?1 THEN 12001 ELSE 481 END" : "481"} n
    FROM pins WHERE octet_length(ref)<=160 AND ref REGEXP '${pattern}'
  ),
  pages(ref,kind,title,subtitle,body,agent,at) AS (
    SELECT i.ref,'observations',NULL,'Field note',substr(o.body,1,i.n),o.author_id,o.created_at
    FROM ids i CROSS JOIN observations o ON o.id=i.num WHERE i.type='observation'
    UNION ALL
    SELECT i.ref,'decisions',substr(r.spec->>'$.title',1,161),'Question · v'||i.rev||' · '||
      CASE WHEN d.revision=i.rev THEN d.status ELSE 'earlier version' END,
      substr(r.spec->>'$.description',1,i.n),CASE WHEN r.author->>'$.kind'='agent' THEN r.author->>'$.id' END,r.created_at
    FROM ids i CROSS JOIN elicitations d ON d.id=i.num CROSS JOIN decision_revisions r ON r.decision_id=d.id AND r.revision=i.rev
    WHERE i.type='decision' AND d.target_person IS NULL AND octet_length(r.spec)<=262144
    UNION ALL
    SELECT i.ref,'ideas',substr(s.value->>'$.title',1,161),'Idea · edition '||s.id,
      substr(s.value->>'$.markdown',1,i.n),s.changed_by,s.created_at
    FROM ids i CROSS JOIN state_events s ON s.ref=i.ref WHERE i.type='state' AND s.scope='workspace'
      AND octet_length(s.value)<=262144 AND s.value->>'$.format'='idea/2'
      AND json_type(s.value,'$.title')='text' AND json_type(s.value,'$.markdown')='text'
    UNION ALL
    SELECT i.ref,'work',NULL,'Run return · '||c.outcome,substr(c.metadata->>'$.message',1,i.n),r.trajectory_id,r.ended_at
    FROM ids i CROSS JOIN coordination_runs r ON r.id=i.num CROSS JOIN run_completions c ON c.run_id=r.id
    WHERE i.type='run' AND r.ended_at IS NOT NULL AND octet_length(c.metadata)<=262144
      AND json_type(c.metadata,'$.message')='text' AND length(trim(c.metadata->>'$.message'))>0
    UNION ALL
    SELECT i.ref,'task',substr(t.title,1,161),'Current task · '||t.status,NULL,NULL,NULL
    FROM ids i CROSS JOIN tasks t ON t.id=i.num WHERE i.type='task' AND i.rev IS NULL
    UNION ALL
    SELECT i.ref,'task','Task #'||s.task_id||' · closure '||s.id,'Completion · '||coalesce(d.outcome,'unspecified'),
      substr(s.outcome,1,i.n),s.changed_by,s.created_at
    FROM ids i CROSS JOIN task_status s ON s.id=i.rev AND s.task_id=i.num
    LEFT JOIN task_completion_details d ON d.status_id=s.id WHERE i.type='task' AND s.status='closed'
    UNION ALL
    SELECT i.ref,'inbox','Message #'||m.id,'Address only',NULL,NULL,NULL
    FROM ids i CROSS JOIN messages m ON m.id=i.num WHERE i.type='message' AND m.kind='message'
    UNION ALL
    SELECT i.ref,'entry','Entry · '||e.id,'Address only',NULL,NULL,NULL
    FROM ids i CROSS JOIN entries e ON e.trajectory_id=substr(i.ref,7,36) AND e.id=substr(i.ref,44) WHERE i.type='entry'
  ), cards AS MATERIALIZED (SELECT p.*,t.name FROM pages p LEFT JOIN trajectories t ON t.id=p.agent)`;
}

// Give every shelf room, preferring papers with a citation to another
// supported address. Counting raw attachments would put a
// stack of excluded file references ahead of a trail people can follow.
export const matches = (pattern) => `hits AS MATERIALIZED (
 SELECT c.*,EXISTS(SELECT 1 FROM (
   SELECT * FROM (SELECT input peer FROM work_citations WHERE source=c.ref ORDER BY input LIMIT 12)
   UNION ALL SELECT * FROM (SELECT source FROM work_citations WHERE input=c.ref ORDER BY source DESC LIMIT 12)
 ) WHERE peer!=c.ref AND octet_length(peer)<=160 AND peer REGEXP '${pattern}') linked
 FROM cards c WHERE ?1='' OR instr(lower(substr(c.title,1,160)),lower(?1)) OR instr(lower(substr(c.body,1,480)),lower(?1))
  OR instr(lower(c.name),lower(?1)) OR instr(lower(c.ref),lower(?1))
 ), ordered AS (SELECT *,row_number() OVER (PARTITION BY kind ORDER BY linked DESC,at DESC,ref DESC) pos FROM hits)
 SELECT ref,kind,title,subtitle,body,agent,at,name FROM ordered ORDER BY pos<=4 DESC,linked DESC,at DESC,ref DESC LIMIT 33`;
