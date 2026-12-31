// Each read is one SQLite snapshot. The board is the complete local roster,
// not a page per state: a worker changing state can't be counted twice.
// Use the starter for the tree, not the source of inherited fork history.
const listed = `t.retired_at IS NULL AND t.id!='workspace'
  AND NOT EXISTS (SELECT 1 FROM supervisors WHERE trajectory_id=t.id)
  AND (t.name NOT LIKE 'side-%' OR lower(t.name) NOT REGEXP '^side-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')`;
const clock = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

// Shared questions only. A consultation can have an open form while it
// is still gathering evidence. Match the host's human decision phases,
// including its historical string IDs. No question or answer payloads.
const pending = `e.status='pending' AND e.target_person IS NULL AND NOT EXISTS (
  SELECT 1 FROM consultations c WHERE (json_extract(c.record,'$.elicitationId')=+e.id
    OR (json_extract(c.record,'$.elicitationId')>='' AND json_extract(c.record,'$.elicitationId')=e.id))
    AND json_extract(c.record,'$.phase') NOT IN ('awaiting_decision','followup'))`;
const decisionRef = `'decision:'||e.id||'@'||e.revision`;

// A dispatch can still be open. A closed one may have no return or no
// entry of its own. Never borrow a previous run's last entry for either.
const evidence = `r.id runId,r.started_at startedAt,r.ended_at endedAt,c.outcome,
  o.task_id runTaskId,x.id entryId,EXISTS(SELECT 1 FROM work_returns WHERE run_id=r.id) hasReturn`;
const runLinks = `LEFT JOIN run_completions c ON c.run_id=r.id
  LEFT JOIN run_task_owners o ON o.run_id=r.id
  LEFT JOIN entries x ON x.trajectory_id=r.trajectory_id AND x.seq=r.end_seq AND x.seq>r.start_seq`;

// Only inspect each worker's last 16 indexed dispatches for interruption
// history. The latest outcome alone controls the interrupted filter. A new
// dispatch isn't evidence that the interrupted work succeeded or resumed.
const board = `WITH attention AS MATERIALIZED (
    SELECT e.requester_id,count(*) n,max(e.id) latest FROM elicitations e
    WHERE ${pending} GROUP BY e.requester_id
  )
  SELECT ${clock} readAt,t.id,t.name,t.started_by parentId,t.held,t.state='running' running,
    w.trajectory_id IS NOT NULL waiting,f.task_id taskId,substr(a.title,1,240) taskTitle,
    ${evidence},substr(b.title,1,240) runTaskTitle,
    i.ended_at interruptedAt,'run:'||i.id interruptionRef,coalesce(p.n,0) pending,${decisionRef} decisionRef
  FROM trajectories t
  LEFT JOIN select_waits w ON w.trajectory_id=t.id
  LEFT JOIN focus f ON f.id=(SELECT max(id) FROM focus WHERE trajectory_id=t.id AND ended_at IS NULL)
  LEFT JOIN tasks a ON a.id=f.task_id
  LEFT JOIN coordination_runs r ON r.id=(SELECT max(id) FROM coordination_runs WHERE trajectory_id=t.id)
  ${runLinks}
  LEFT JOIN tasks b ON b.id=o.task_id
  LEFT JOIN coordination_runs i ON i.id=(
    SELECT max(h.id) FROM (SELECT id FROM coordination_runs WHERE trajectory_id=t.id ORDER BY id DESC LIMIT 16) h
    CROSS JOIN run_completions z ON z.run_id=h.id WHERE z.outcome='interrupted')
  LEFT JOIN attention p ON p.requester_id=t.id LEFT JOIN elicitations e ON e.id=p.latest
  WHERE ${listed} ORDER BY t.name,t.id`;

// A focus, a membership and an assignment are distinct facts. Prefer the
// focus label when the same task appears under more than one heading.
const inspection = `WITH
  activity AS (
    SELECT ${evidence} FROM coordination_runs r ${runLinks}
    WHERE r.trajectory_id=?1 AND c.outcome IS NOT NULL ORDER BY r.id DESC LIMIT 5
  ),
  affiliations AS (
    SELECT task_id,1 rank FROM focus WHERE trajectory_id=?1 AND ended_at IS NULL
    UNION ALL SELECT task_id,2 FROM participation WHERE trajectory_id=?1 AND left_at IS NULL
    UNION ALL SELECT task_id,3 FROM spawn_task_owners WHERE trajectory_id=?1
      AND NOT EXISTS (SELECT 1 FROM released_spawn_task_owners WHERE trajectory_id=?1)
  ),
  teams AS (
    SELECT a.id,a.title,a.status,min(f.rank) priority FROM affiliations f CROSS JOIN tasks a ON a.id=f.task_id
    GROUP BY a.id ORDER BY priority,a.id DESC LIMIT 20
  ),
  requests AS (
    SELECT ${decisionRef} ref,e.created_at FROM elicitations e
    WHERE e.requester_id=?1 AND ${pending} ORDER BY e.id DESC LIMIT 8
  )
  SELECT ${clock} readAt,
    (SELECT json_group_array(json_object('runId',runId,'startedAt',startedAt,'endedAt',endedAt,
      'outcome',outcome,'entryId',entryId,'runTaskId',runTaskId,'hasReturn',hasReturn)) FROM activity) runs,
    (SELECT json_group_array(json_object('taskId',id,'taskTitle',substr(title,1,240),'status',status,
      'role',CASE priority WHEN 1 THEN 'Focus' WHEN 2 THEN 'Participant' ELSE 'Assignment' END)) FROM teams) tasks,
    (SELECT json_group_array(json_object('ref',ref,'createdAt',created_at)) FROM requests) decisions
  FROM trajectories t WHERE t.id=?1 AND ${listed}`;

function host() {
  if (!window.applePi?.sql) throw Error("Open in Apple Pi to read Dispatch.");
  return window.applePi;
}

// Same precedence as process_status. Keep all three flags independently;
// a Stop can hold a worker whose select is still armed.
function person({ readAt: _readAt, held, running, waiting, hasReturn, ...agent }) {
  const state = held ? "held" : running ? "running" : waiting ? "waiting" : "idle";
  return {
    ...agent,
    state,
    held: !!held,
    running: !!running,
    waiting: !!waiting,
    hasReturn: !!hasReturn,
    interrupted: agent.outcome === "interrupted",
  };
}

export async function loadDispatch() {
  const rows = await host().sql(board);
  return { agents: rows.map(person), readAt: rows[0]?.readAt ?? new Date().toISOString() };
}

export async function detail(agent) {
  const [row] = await host().sql(inspection, [agent.id]);
  if (!row) throw Error("Worker no longer listed. Refresh Dispatch.");
  return {
    readAt: row.readAt,
    runs: JSON.parse(row.runs).map((r) => ({ ...r, hasReturn: !!r.hasReturn })),
    tasks: JSON.parse(row.tasks),
    decisions: JSON.parse(row.decisions),
  };
}
