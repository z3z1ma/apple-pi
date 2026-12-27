// These are read-only projections, not scheduler inputs. Preserve stable IDs, distinguish
// membership/focus/execution ownership, and retain select structure instead of inferring blockers.
export const coordinationProjectionsSchema = `
CREATE VIEW IF NOT EXISTS select_wait_nodes AS
WITH RECURSIVE nodes(trajectory_id, path, parent_path, position, depth, event, armed_at, deadline_ms) AS (
  SELECT trajectory_id, '$', NULL, NULL, 0, json_object(mode, json(events)), armed_at, deadline_ms
  FROM select_waits
  UNION ALL
  SELECT n.trajectory_id, n.path || '[' || j.key || ']', n.path, j.key, n.depth + 1,
    j.value, n.armed_at, n.deadline_ms
  FROM nodes n, json_each(coalesce(json_extract(n.event, '$.any'), json_extract(n.event, '$.all'), '[]')) j
)
SELECT trajectory_id, path, parent_path, position, depth,
  (SELECT key FROM json_each(n.event) LIMIT 1) AS kind,
  event, armed_at, deadline_ms
FROM nodes n;

CREATE VIEW IF NOT EXISTS process_status AS
SELECT t.id AS trajectory_id, t.name, t.parent_id, t.started_by, t.cwd, t.created_at, t.retired_at,
  t.idle_wake_ms, t.idle_since, t.idle_last_wake_at,
  t.state AS runtime_state, t.held, t.held_by,
  CASE WHEN t.retired_at IS NOT NULL THEN 'retired'
    WHEN t.held THEN 'held' WHEN t.state='running' THEN 'running'
    WHEN w.trajectory_id IS NOT NULL THEN 'waiting' ELSE 'idle' END AS status,
  f.task_id AS focused_task_id, so.task_id AS spawn_task_id, ro.task_id AS active_run_task_id,
  ro.run_id IS NOT NULL AS run_owner_recorded,
  (SELECT count(*) FROM participation p WHERE p.trajectory_id=t.id AND p.left_at IS NULL) AS member_task_count,
  r.id AS active_run_id, r.started_at AS run_started_at,
  c.run_id AS last_completion_id, c.outcome AS last_outcome,
  w.mode AS wait_mode, w.armed_at AS wait_armed_at, w.deadline_ms AS wait_deadline_ms,
  (SELECT count(*) FROM commands x WHERE x.trajectory_id=t.id AND x.state IN ('queued','running')) AS active_command_count,
  (SELECT count(*) FROM active_claims x WHERE x.owner_id=t.id) AS active_claim_count,
  (SELECT count(*) FROM deliveries d WHERE d.trajectory_id=t.id AND d.entry_id IS NULL) AS pending_delivery_count
FROM trajectories t
LEFT JOIN focus f ON f.id=(SELECT max(id) FROM focus WHERE trajectory_id=t.id AND ended_at IS NULL)
LEFT JOIN coordination_runs r ON r.id=(SELECT max(id) FROM coordination_runs WHERE trajectory_id=t.id AND ended_at IS NULL)
LEFT JOIN spawn_task_owners so ON so.trajectory_id=t.id
  AND NOT EXISTS (SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=so.trajectory_id)
LEFT JOIN run_task_owners ro ON ro.run_id=r.id
LEFT JOIN run_completions c ON c.run_id=(SELECT max(r2.id) FROM coordination_runs r2 JOIN run_completions c2 ON c2.run_id=r2.id WHERE r2.trajectory_id=t.id)
LEFT JOIN select_waits w ON w.trajectory_id=t.id
WHERE t.id!='workspace';

CREATE VIEW IF NOT EXISTS task_overview AS
SELECT t.id AS task_id, t.title, t.status, t.parent_id, t.dir, t.created_by, t.created_at,
  t.quiescent_since, t.quiescence_last_wake_at, t.quiescence_last_recipient,
  t.blocked_reason, t.blocked_refs,
  coalesce(a.name, 'human') AS creator,
  s.id AS status_revision, s.created_at AS status_changed_at,
  CASE WHEN t.status='closed' THEN coalesce(c.outcome, 'unspecified') END AS outcome,
  CASE WHEN t.status='closed' THEN coalesce(c.result, 'null') END AS result,
  CASE WHEN t.status='closed' THEN s.outcome END AS detail,
  (SELECT count(*) FROM tasks x WHERE x.parent_id=t.id AND x.status!='closed') AS open_child_count,
  (SELECT count(DISTINCT p.trajectory_id) FROM participation p JOIN trajectories u ON u.id=p.trajectory_id WHERE p.task_id=t.id AND p.left_at IS NULL AND u.retired_at IS NULL) AS member_count,
  (SELECT count(DISTINCT f.trajectory_id) FROM focus f JOIN trajectories u ON u.id=f.trajectory_id WHERE f.task_id=t.id AND f.ended_at IS NULL AND u.retired_at IS NULL) AS focused_count,
  (SELECT count(*) FROM active_claims x WHERE x.task_id=t.id) AS active_claim_count,
  coalesce(w.path, t.dir || '/workspace') AS workspace_path,
  (SELECT deadline FROM deadlines d WHERE d.task_id=t.id) AS deadline,
  coalesce((SELECT mode FROM task_execution_events e WHERE e.task_id=t.id ORDER BY id DESC LIMIT 1),'enabled') AS execution_mode,
  (SELECT count(*) FROM task_ownership o WHERE o.task_id=t.id AND o.role='run') AS active_run_count,
  (SELECT count(*) FROM task_ownership o WHERE o.task_id=t.id AND o.role='command') AS active_command_count,
  (SELECT count(*) FROM task_ownership o WHERE o.task_id=t.id AND o.role='terminal') AS active_terminal_count,
  b.usd AS budget_usd, b.responses AS budget_responses,
  b.max_concurrent_runs, b.max_active_commands
FROM tasks t
LEFT JOIN trajectories a ON a.id=t.created_by
LEFT JOIN task_status s ON s.id=(SELECT max(id) FROM task_status WHERE task_id=t.id)
LEFT JOIN task_completion_details c ON c.status_id=s.id
LEFT JOIN task_workspaces w ON w.task_id=t.id
LEFT JOIN task_budgets b ON b.task_id=t.id;

CREATE VIEW IF NOT EXISTS task_ownership AS
SELECT p.task_id, 'trajectory' AS owner_kind, p.trajectory_id AS owner_key, 'membership' AS role, cast(p.id AS TEXT) AS record_key
FROM participation p JOIN trajectories t ON t.id=p.trajectory_id WHERE p.left_at IS NULL AND t.retired_at IS NULL
UNION ALL
SELECT f.task_id, 'trajectory', f.trajectory_id, 'focus', cast(f.id AS TEXT)
FROM focus f JOIN trajectories t ON t.id=f.trajectory_id WHERE f.ended_at IS NULL AND t.retired_at IS NULL
UNION ALL
SELECT c.task_id, CASE WHEN c.owner_id IS NULL THEN 'human' ELSE 'trajectory' END,
  coalesce(c.owner_id, 'human'), 'claim', cast(c.id AS TEXT)
FROM active_claims c WHERE c.task_id IS NOT NULL
UNION ALL
SELECT so.task_id, 'trajectory', so.trajectory_id, 'spawn_assignment', so.trajectory_id
FROM spawn_task_owners so JOIN trajectories t ON t.id=so.trajectory_id WHERE t.retired_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=so.trajectory_id)
UNION ALL
SELECT ro.task_id, 'trajectory', r.trajectory_id, 'run', cast(r.id AS TEXT)
FROM coordination_runs r JOIN run_task_owners ro ON ro.run_id=r.id WHERE r.ended_at IS NULL AND ro.task_id IS NOT NULL
UNION ALL
SELECT ro.task_id, 'trajectory', c.trajectory_id, 'command', cast(c.id AS TEXT)
FROM commands c JOIN command_run_owners co ON co.command_id=c.id JOIN run_task_owners ro ON ro.run_id=co.run_id
WHERE c.state IN ('queued','running') AND ro.task_id IS NOT NULL
UNION ALL
SELECT ro.task_id, 'trajectory', r.trajectory_id, 'terminal', t.id
FROM terminals t JOIN terminal_run_owners x ON x.terminal_id=t.id JOIN run_task_owners ro ON ro.run_id=x.run_id
JOIN coordination_runs r ON r.id=x.run_id WHERE t.state!='ended' AND ro.task_id IS NOT NULL;

CREATE VIEW IF NOT EXISTS claim_wait_resources AS
SELECT trajectory_id,path,kind,json_extract(event,'$.' || kind) AS resource,
  NULL AS task_id,NULL AS mode FROM select_wait_nodes WHERE kind = 'lock_release'
UNION ALL
SELECT n.trajectory_id,n.path,n.kind,j.value,json_extract(n.event,'$.' || n.kind || '.task'),
  coalesce(json_extract(n.event,'$.' || n.kind || '.mode'),'exclusive')
FROM select_wait_nodes n, json_each(coalesce(json_extract(n.event,'$.' || n.kind || '.resources'),
  json_array(json_extract(n.event,'$.' || n.kind || '.resource')))) j
WHERE n.kind = 'lock_available' AND j.value IS NOT NULL;

CREATE VIEW IF NOT EXISTS claim_wait_blockers AS
SELECT w.trajectory_id,w.path,w.kind,w.resource,c.id AS claim_id,c.owner_id,c.owner,c.task_id,c.mode,c.expires_at
FROM claim_wait_resources w JOIN active_claims c ON c.resource=w.resource
WHERE w.kind = 'lock_release'
  OR (c.owner_id IS w.trajectory_id AND (c.task_id IS NOT w.task_id OR c.mode!=w.mode))
  OR (c.owner_id IS NOT w.trajectory_id AND (c.mode='exclusive' OR w.mode='exclusive'));

CREATE VIEW IF NOT EXISTS dependency_edges AS
WITH waits AS (SELECT trajectory_id, path, kind,
  json_extract(event, '$.' || kind) AS predicate FROM select_wait_nodes WHERE kind NOT IN ('any','all')),
wait_targets AS (
  SELECT trajectory_id, path, kind, 'trajectory' AS target_kind,
    CASE kind WHEN 'agent_idle' THEN predicate ELSE json_extract(predicate, '$.agent') END AS target_key,
    predicate FROM waits WHERE kind IN ('agent_idle','run_completion')
  UNION ALL
  SELECT trajectory_id,path,kind, 'command', CASE WHEN json_type(predicate)='object' THEN json_extract(predicate,'$.id') ELSE predicate END, predicate
    FROM waits WHERE kind IN ('command_exit','command_event')
  UNION ALL
  SELECT trajectory_id,path,kind,'task',json_extract(predicate,'$.task'),predicate FROM waits
    WHERE kind IN ('task_status','task_result','task_control','task_budget','message','observation')
  UNION ALL
  SELECT trajectory_id,path,kind,
    CASE WHEN scope GLOB 'task:*' THEN 'task' WHEN scope GLOB 'agent:*' THEN 'trajectory' ELSE 'workspace' END,
    substr(scope,instr(scope,':')+1),predicate
    FROM (SELECT *,json_extract(predicate,'$.scope') AS scope FROM waits WHERE kind='state')
  UNION ALL
  SELECT trajectory_id,path,kind,CASE WHEN json_extract(predicate,'$.from')='human' OR json_extract(predicate,'$.from') GLOB 'person:*' THEN 'human' ELSE 'trajectory' END,
    json_extract(predicate,'$.from'),predicate FROM waits WHERE kind='message'
  UNION ALL
  SELECT trajectory_id,path,kind,'message',json_extract(predicate,'$.answers'),predicate
    FROM waits WHERE kind='message'
  UNION ALL
  SELECT trajectory_id,path,kind,'resource',resource,NULL FROM claim_wait_resources
  UNION ALL
  SELECT trajectory_id,path,kind,'file',json_extract(predicate,'$.path'),predicate FROM waits WHERE kind='artifact_revision'
  UNION ALL
  SELECT trajectory_id,path,kind,'reference',json_extract(predicate,'$.subject'),predicate FROM waits WHERE kind='observation'
  UNION ALL
  SELECT trajectory_id,path,kind,'reference',json_extract(predicate,'$.from'),predicate FROM waits WHERE kind='link'
  UNION ALL
  SELECT trajectory_id,path,kind,'reference',json_extract(predicate,'$.to'),predicate FROM waits WHERE kind='link'
  UNION ALL
  SELECT trajectory_id,path,kind,kind,json_extract(predicate,'$.id'),predicate FROM waits
    WHERE kind IN ('elicitation','consultation')
  UNION ALL
  SELECT trajectory_id,path,kind,'human',coalesce('person:' || json_extract(e.target_person,'$.id'),'human'),predicate
    FROM waits LEFT JOIN elicitations e ON e.id=json_extract(predicate,'$.id') WHERE kind='elicitation'
)
SELECT 'trajectory' AS source_kind, trajectory_id AS source_key, target_kind, cast(target_key AS TEXT) AS target_key,
  kind AS relation, 'select' AS origin, path AS record_key
FROM wait_targets WHERE target_key IS NOT NULL
UNION ALL
SELECT 'task', cast(id AS TEXT), 'task', cast(parent_id AS TEXT), 'parent', 'task', cast(id AS TEXT)
FROM tasks WHERE parent_id IS NOT NULL
UNION ALL
SELECT 'task', from_key, 'task', to_key, relation, 'link', cast(id AS TEXT)
FROM links WHERE from_kind='task' AND to_kind='task'
UNION ALL
SELECT 'trajectory', creditor_id, 'trajectory', debtor_id, 'reply_debt', 'debt', NULL FROM debts
UNION ALL
SELECT 'resource', resource, CASE WHEN owner_id IS NULL THEN 'human' ELSE 'trajectory' END,
  coalesce(owner_id,'human'), 'held_by', 'claim', cast(id AS TEXT) FROM active_claims
UNION ALL
SELECT 'command', cast(id AS TEXT), 'trajectory', trajectory_id, 'owned_by', 'command', cast(id AS TEXT)
FROM commands WHERE state IN ('queued','running')
UNION ALL
SELECT 'run',cast(id AS TEXT),'trajectory',trajectory_id,'owned_by','run',cast(id AS TEXT)
FROM coordination_runs WHERE ended_at IS NULL
UNION ALL
SELECT 'trajectory',trajectory_id,CASE WHEN owner_id IS NULL THEN 'human' ELSE 'trajectory' END,
  coalesce(owner_id,'human'),'claim_conflict','claim_wait',path FROM claim_wait_blockers
UNION ALL
SELECT 'task', cast(task_id AS TEXT), owner_kind, owner_key, role, 'ownership', record_key FROM task_ownership;
`;

// Cursor reads include empty histories. A run cursor advances at dispatch,
// whereas a task cursor advances only on closure, even across reopenings.
export const completionViews = `
CREATE VIEW IF NOT EXISTS task_cursors AS
SELECT t.id AS task_id, (SELECT cast(coalesce(max(s.id),0) AS TEXT) FROM task_status s
  WHERE s.task_id=t.id AND s.status='closed') AS cursor FROM tasks t;
CREATE VIEW IF NOT EXISTS task_results AS
SELECT s.task_id, s.id AS completion_id, coalesce(c.outcome,'unspecified') AS outcome,
  coalesce(c.result,'null') AS result, s.outcome AS detail, s.changed_by, s.created_at AS completed_at
FROM task_status s LEFT JOIN task_completion_details c ON c.status_id=s.id WHERE s.status='closed';
CREATE VIEW IF NOT EXISTS run_cursors AS
SELECT t.id AS trajectory_id,t.name,t.retired_at,
  (SELECT cast(coalesce(max(r.id),0) AS TEXT) FROM coordination_runs r WHERE r.trajectory_id=t.id) AS cursor
FROM trajectories t WHERE t.id!='workspace';
CREATE VIEW IF NOT EXISTS run_results AS
SELECT r.id AS run_id, r.trajectory_id, t.name, t.retired_at, c.outcome, c.result, c.detail, c.metadata,
  r.end_seq, r.started_at, r.ended_at
FROM coordination_runs r JOIN run_completions c ON c.run_id=r.id JOIN trajectories t ON t.id=r.trajectory_id;
`;
