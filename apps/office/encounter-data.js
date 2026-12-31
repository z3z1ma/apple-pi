// One snapshot per visit. Seek into this colleague’s own record, so a flood
// of unrelated work cannot displace a quiet person's notes or run returns.
// No transcript payloads, prompts, command lines, decision answers or mail text.
const bodyLimit = 6000;
const papers = `
  notes AS (
    SELECT 'observations' collection,'Field note' kind,'observation:'||id ref,created_at at,
      NULL title,substr(body,1,${bodyLimit + 1}) body
    FROM observations WHERE author_id=?1 ORDER BY id DESC LIMIT 32
  ),
  runs AS MATERIALIZED (
    SELECT id,ended_at FROM coordination_runs WHERE trajectory_id=?1 ORDER BY id DESC LIMIT 64
  ),
  reports AS (
    SELECT 'work','Run return','run:'||r.id,ended_at,NULL,substr(c.metadata->>'$.message',1,${bodyLimit + 1})
    FROM runs r CROSS JOIN run_completions c ON c.run_id=r.id
    WHERE r.ended_at IS NOT NULL AND octet_length(c.metadata)<=262144
      AND json_type(c.metadata,'$.message')='text' AND trim(c.metadata->>'$.message') NOT IN ('','Finished.')
    ORDER BY r.id DESC LIMIT 16
  ),
  asked AS MATERIALIZED (
    SELECT id,target_person IS NULL shared FROM elicitations WHERE requester_id=?1 ORDER BY source_seq DESC,id DESC LIMIT 32
  ),
  questions AS (
    SELECT 'decisions','Original question','decision:'||a.id||'@1',r.created_at,
      r.spec->>'$.title',substr(r.spec->>'$.description',1,${bodyLimit + 1})
    FROM asked a CROSS JOIN decision_revisions r ON r.decision_id=a.id AND r.revision=1
    WHERE a.shared AND octet_length(r.spec)<=262144 AND r.author->>'$.kind'='agent' AND r.author->>'$.id'=?1
    ORDER BY a.id DESC LIMIT 6
  ),
  edits AS MATERIALIZED (
    SELECT id FROM state_events WHERE scope='workspace'
      AND id>(SELECT max(id)-2048 FROM state_events WHERE scope='workspace')
      AND key GLOB 'ideas/*' AND changed_by=?1 AND substr(key,7) REGEXP '^[a-z0-9][a-z0-9-]{0,79}$'
    ORDER BY id DESC LIMIT 16
  ),
  editions AS (
    SELECT 'ideas','Idea edition',s.ref,s.created_at,s.value->>'$.title',substr(s.value->>'$.markdown',1,${bodyLimit + 1})
    FROM edits e CROSS JOIN state_events s ON s.id=e.id
    WHERE octet_length(s.value)<=196608 AND s.value->>'$.format'='idea/2'
      AND json_type(s.value,'$.title')='text' AND json_type(s.value,'$.markdown')='text'
    ORDER BY e.id DESC LIMIT 6
  ),
  active AS MATERIALIZED (
    SELECT task_id,joined_at FROM participation WHERE trajectory_id=?1 AND left_at IS NULL ORDER BY task_id DESC LIMIT 6
  ),
  created AS MATERIALIZED (
    SELECT id,created_at FROM tasks WHERE created_by=?1 ORDER BY id DESC LIMIT 8
  ),
  past AS MATERIALIZED (
    SELECT task_id,started_at,ended_at FROM focus WHERE trajectory_id=?1 ORDER BY id DESC LIMIT 32
  ),
  projects AS (
    SELECT task_id,joined_at at,'Joined task' kind FROM active
    UNION ALL SELECT id,created_at,'Created task' FROM created WHERE id NOT IN (SELECT task_id FROM active)
    UNION ALL SELECT task_id,max(started_at),'Past focus' FROM past WHERE ended_at IS NOT NULL
      AND task_id NOT IN (SELECT task_id FROM active UNION ALL SELECT id FROM created)
    GROUP BY task_id ORDER BY 2 DESC LIMIT 8
  ),
  catalogue AS (
    SELECT * FROM notes UNION ALL SELECT * FROM reports UNION ALL SELECT * FROM questions UNION ALL SELECT * FROM editions
    UNION ALL SELECT 'board',p.kind,'task:'||t.id,p.at,t.title,
      'Task #'||t.id||' · '||t.status||coalesce(char(10)||char(10)||substr(t.blocked_reason,1,${bodyLimit + 1}),'')
      FROM projects p CROSS JOIN tasks t ON t.id=p.task_id
  ),
  pages AS (
    SELECT *,row_number() OVER (PARTITION BY collection ORDER BY at DESC,ref DESC) place FROM catalogue
    ORDER BY place<=2 DESC,at DESC,ref DESC LIMIT 32
  )`;

// Filter explicit attachments before transporting them. A state path, file
// name or URL can itself disclose private material. Never infer citations.
const citations = `(SELECT json_group_array(input) FROM (
  SELECT input FROM work_citations WHERE source=p.ref ORDER BY input LIMIT 16
) WHERE length(input)<=144 AND input REGEXP
  '^((message|observation|run|task):[1-9][0-9]{0,14}|decision:[1-9][0-9]{0,14}@[1-9][0-9]{0,14}|state:workspace/ideas/[a-z0-9][a-z0-9-]{0,79}@[1-9][0-9]{0,14})$')`;

// Bound fan-out before filtering even on a large broadcast or shared task.
// Deliveries: same local, addressed, delivered rule as the switchboard.
const people = `
  sent AS MATERIALIZED (
    SELECT id,created_at FROM messages WHERE sender_id=?1 AND kind='message' ORDER BY created_at DESC,id DESC LIMIT 64
  ),
  received AS MATERIALIZED (
    SELECT message_id,reason,entry_id FROM deliveries WHERE trajectory_id=?1 ORDER BY message_id DESC LIMIT 160
  ),
  addressed AS (
    SELECT s.id,'Wrote to' kind,d.trajectory_id peer,s.created_at at
    FROM sent s CROSS JOIN json_each((SELECT json_group_array(trajectory_id) FROM (
      SELECT trajectory_id FROM deliveries WHERE message_id=s.id ORDER BY trajectory_id LIMIT 32
    ))) j CROSS JOIN deliveries d ON d.message_id=s.id AND d.trajectory_id=j.value
    WHERE d.reason IN ('to','responder') AND d.entry_id IS NOT NULL
    UNION ALL SELECT m.id,'Mail from',m.sender_id,m.created_at
    FROM received d CROSS JOIN messages m ON m.id=d.message_id
    WHERE m.kind='message' AND d.reason IN ('to','responder') AND d.entry_id IS NOT NULL
  ),
  ties AS (
    SELECT kind,'message:'||id ref,peer,at FROM addressed a
      WHERE NOT EXISTS(SELECT 1 FROM network_attribution WHERE message_id=a.id)
    UNION ALL SELECT 'Started by','agent:'||id,started_by,created_at FROM trajectories WHERE id=?1
    UNION ALL SELECT * FROM (SELECT 'Started','agent:'||id,id,created_at FROM trajectories
      WHERE started_by=?1 ORDER BY rowid DESC LIMIT 18)
    UNION ALL SELECT 'On task #'||p.task_id,'task:'||p.task_id,m.trajectory_id,max(p.joined_at,m.joined_at)
      FROM active p CROSS JOIN json_each((SELECT json_group_array(id) FROM (
        SELECT id FROM participation INDEXED BY active_task_members WHERE task_id=p.task_id AND left_at IS NULL ORDER BY id DESC LIMIT 18
      ))) j CROSS JOIN participation m ON m.id=j.value
  ),
  latest AS (
    SELECT *,row_number() OVER (PARTITION BY peer,kind ORDER BY at DESC,length(ref) DESC,ref DESC) place FROM ties
    WHERE peer NOT IN (?1,'workspace') AND NOT EXISTS(SELECT 1 FROM supervisors WHERE trajectory_id IN (?1,peer))
  ),
  connections AS (
    SELECT *,dense_rank() OVER (ORDER BY recent DESC,peer) position FROM (
      SELECT *,max(at) OVER (PARTITION BY peer) recent FROM latest WHERE place=1
    )
  )`;

const dossier = `WITH ${papers},${people},
  history AS MATERIALIZED (
    SELECT id,tool,at,seq,role FROM entry_headers WHERE trajectory_id=?1 ORDER BY seq DESC LIMIT 256
  ),
  instruments AS (
    SELECT tool,id,at,max(seq) FROM history WHERE role='toolResult' AND tool IS NOT NULL AND at IS NOT NULL
    GROUP BY tool ORDER BY max(seq) DESC LIMIT 12
  )
SELECT p.collection,p.kind,p.ref,p.at,substr(p.title,1,201) title,p.body,${citations} citations,
  NULL peer,NULL name,NULL retired FROM pages p
UNION ALL SELECT 'entry','Tool','entry:'||?1||'/'||id,at,tool,NULL,NULL,NULL,NULL,NULL FROM instruments
UNION ALL SELECT NULL,c.kind,c.ref,c.at,NULL,NULL,NULL,c.peer,t.name,t.retired_at IS NOT NULL
  FROM connections c CROSS JOIN trajectories t ON t.id=c.peer WHERE c.position<=18
ORDER BY at DESC,ref DESC`;

const mail = { "Wrote to": "Outgoing", "Mail from": "Incoming" };
function connection({ kind, ref, at, name }) {
  const group = mail[kind] || "Involved";
  const body = group === "Involved" ? `${kind} · ${name}` : `${kind} ${name} · Direct delivery, sent time.`;
  return { kind, group, body, ref, at };
}
function link(index, row) {
  const { peer, name, retired } = row;
  const tie = connection(row);
  if (!index.has(peer))
    index.set(peer, {
      ...tie,
      peer,
      name,
      retired: !!retired,
      title: name,
      refs: [],
      excerpt: false,
      connections: [],
      collection: row.ref.startsWith("agent:") ? "people" : mail[row.kind] ? "inbox" : "board",
    });
  index.get(peer).connections.push(tie);
}
function page(row) {
  const { collection, kind, ref, at } = row;
  const text = Array.from(row.body || "");
  const body = text.slice(0, bodyLimit).join("");
  const head = Array.from(row.title || body.trim().split("\n", 1)[0] || ref);
  const title = head.length > 120 ? head.slice(0, 119).join("") + "…" : head.join("");
  return {
    collection,
    kind,
    ref,
    at,
    title,
    body,
    refs: JSON.parse(row.citations),
    excerpt: text.length > bodyLimit || (!!row.title && head.length > 120),
    group: collection === "board" ? "Involved" : "Authored",
  };
}
function assemble(rows) {
  const tools = [],
    contacts = new Map(),
    papers = [];
  for (const row of rows) {
    if (row.peer) link(contacts, row);
    else if (row.kind === "Tool")
      tools.push({ ...row, group: "Tools", refs: [], excerpt: false, body: `${row.title} · Recorded tool result` });
    else papers.push(page(row));
  }
  const note =
    "Up to 32 papers, 18 colleagues and 12 tools. Sampled from field notes, 64 runs, 32 questions, recent idea edits, task history, starts, direct mail (64 sent · 160 deliveries) and 256 entry headers. Selected internal citations only.";
  return { tools, people: [...contacts.values()], papers, note };
}
export async function evidence(id) {
  if (!window.applePi?.sql) throw Error("Open in Apple Pi to read this journal.");
  return assemble(await window.applePi.sql(dossier, [id]));
}
