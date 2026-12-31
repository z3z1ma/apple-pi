import { place } from "./places.js";

// A single snapshot per walk. Only prose on attributed, immutable records:
// no transcript, mail, human answers, activity guesses or raw result objects.
// Bound the candidate windows before decoding manuscripts or ranking excerpts.
const selection = `WITH
  notes AS (
    SELECT 'Field note' kind,'observation:'||id ref,created_at at,NULL title,substr(body,1,1001) body
    FROM observations WHERE author_id=?1 ORDER BY id DESC LIMIT 16
  ),
  runs AS MATERIALIZED (
    SELECT id,ended_at FROM coordination_runs WHERE trajectory_id=?1 ORDER BY id DESC LIMIT 48
  ),
  reports AS (
    SELECT 'Run return','run:'||r.id,r.ended_at,NULL,substr(c.metadata->>'$.message',1,1001)
    FROM runs r CROSS JOIN run_completions c ON c.run_id=r.id
    WHERE r.ended_at IS NOT NULL AND octet_length(c.metadata)<=196608
      AND json_type(c.metadata,'$.message')='text'
  ),
  closures AS MATERIALIZED (
    SELECT id,task_id,created_at FROM task_status WHERE id>(SELECT max(id)-2048 FROM task_status)
      AND changed_by=?1 AND status='closed' ORDER BY id DESC LIMIT 16
  ),
  projects AS (
    SELECT 'Task result','task:'||s.task_id||'@'||s.id,s.created_at,'Task #'||s.task_id||' · '||c.outcome,
      substr(CASE WHEN json_type(c.result)='text' THEN c.result->>'$'
        WHEN json_type(c.result,'$.summary')='text' THEN c.result->>'$.summary' END,1,1001)
    FROM closures s CROSS JOIN task_completion_details c ON c.status_id=s.id WHERE octet_length(c.result)<=196608
  ),
  asked AS MATERIALIZED (
    SELECT id,target_person IS NULL shared FROM elicitations WHERE requester_id=?1 ORDER BY source_seq DESC LIMIT 24
  ),
  questions AS (
    SELECT 'Original question','decision:'||a.id||'@1',r.created_at,substr(r.spec->>'$.title',1,81),
      substr(coalesce(nullif(r.spec->>'$.description',''),r.spec->>'$.title'),1,1001)
    FROM asked a CROSS JOIN decision_revisions r ON r.decision_id=a.id AND r.revision=1
    WHERE a.shared AND octet_length(r.spec)<=262144 AND r.author->>'$.kind'='agent' AND r.author->>'$.id'=?1
      AND json_type(r.spec,'$.title')='text' AND coalesce(json_type(r.spec,'$.description'),'text')='text'
  ),
  edits AS MATERIALIZED (
    SELECT id FROM state_events WHERE scope='workspace' AND id>(SELECT max(id)-2048 FROM state_events WHERE scope='workspace')
      AND changed_by=?1 AND key GLOB 'ideas/*' AND substr(key,7) REGEXP '^[a-z0-9][a-z0-9-]{0,79}$'
    ORDER BY id DESC LIMIT 16
  ),
  ideas AS (
    SELECT 'Idea edition',s.ref,s.created_at,substr(s.value->>'$.title',1,81),substr(s.value->>'$.markdown',1,1001)
    FROM edits e CROSS JOIN state_events s ON s.id=e.id WHERE octet_length(s.value)<=196608
      AND s.value->>'$.format'='idea/2' AND json_type(s.value,'$.title')='text' AND json_type(s.value,'$.markdown')='text'
  ),
  research AS (
    SELECT CASE d.lane WHEN 'proposal' THEN 'Proposal' ELSE 'Inquiry' END,s.ref,s.created_at,
      substr(s.value->>'$.body.title',1,81),substr(s.value->>'$.body.statement',1,1001)
    FROM direction_editions d CROSS JOIN state_events s ON s.id=d.revision
    WHERE d.revision>(SELECT max(revision)-2048 FROM direction_editions) AND d.lane IN ('proposal','inquiry')
      AND s.changed_by=?1 AND s.scope='workspace' AND octet_length(s.value)<=196608
    ORDER BY d.revision DESC LIMIT 12
  ),
  papers AS MATERIALIZED (
    SELECT * FROM notes UNION ALL SELECT * FROM reports UNION ALL SELECT * FROM projects
    UNION ALL SELECT * FROM questions UNION ALL SELECT * FROM ideas UNION ALL SELECT * FROM research
  ),
  distinct_pages AS (
    SELECT *,row_number() OVER (PARTITION BY kind,trim(substr(body,1,1000)) ORDER BY at DESC,ref DESC) copy
    FROM papers WHERE length(trim(body,char(9,10,13,32)))>=16 AND NOT EXISTS (SELECT 1 FROM supervisors WHERE trajectory_id=?1)
  ),
  ranked AS (
    SELECT *,row_number() OVER (PARTITION BY kind ORDER BY length(trim(body))>=100 DESC,at DESC,ref DESC) position
    FROM distinct_pages WHERE copy=1
  )
SELECT kind,ref,at,title,substr(body,1,1000) body,length(body)>1000 excerpt
FROM ranked WHERE position<=3 ORDER BY position,at DESC,ref DESC`;

// Each alternate is a real second shelf: the Atelier's returns rack, the
// Observatory's flight recorder, the Forum's project board, Library ideas.
const shelves = [
  ["library", "Inquiry", "Proposal", "Field note", "Idea edition"],
  ["atelier", "Task result", "Run return"],
  ["ops", "Run return", "Original question", "Field note"],
  ["gallery", "Idea edition"],
  ["forum", "Original question", "Task result"],
];

function stop(id, { kind, ref, at, title, body, excerpt }) {
  const line = title || body.trim().split("\n", 1)[0];
  const heading = Array.from(line.trim());
  return {
    place: id,
    name: place(id).name,
    kind,
    ref,
    at,
    title: heading.length > 80 ? heading.slice(0, 79).join("") + "…" : heading.join(""),
    body,
    excerpt: !!excerpt,
  };
}

export async function companionTrail(id) {
  if (!window.applePi?.sql) throw Error("Open in Apple Pi to read the collection.");
  const rows = await window.applePi.sql(selection, [id]);
  const chosen = new Map(),
    seen = new Set();
  // Fill each home shelf before giving another hall a second distinct piece.
  for (const rank of [1, 2, 3, 4]) {
    for (const shelf of shelves) {
      const [hall] = shelf;
      if (chosen.has(hall) || !shelf[rank]) continue;
      const piece = rows.find((r) => r.kind === shelf[rank] && !seen.has(r.body.trim()));
      if (!piece) continue;
      chosen.set(hall, stop(hall, piece));
      seen.add(piece.body.trim());
    }
  }
  return shelves.map(([hall]) => chosen.get(hall)).filter(Boolean);
}
