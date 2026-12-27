import { consultationLink } from "./decision-history.ts";

// Wake causes overlap. An open or aborted run cannot be classified as a no-tool reply.
// Use the recorded dispatch boundary and the assistant's own entries, not inherited history.
export const statsProjectionsSchema = `
CREATE VIEW IF NOT EXISTS run_activity AS
SELECT r.id AS run_id, r.trajectory_id, r.start_seq, r.end_seq, r.ended_at IS NULL AS open,
  EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id = w.value
    WHERE m.kind IN ('message', 'notice') AND m.sender_id IS NOT NULL AND m.sender_id != r.trajectory_id) AS peer,
  EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id = w.value
    WHERE m.kind = 'watcher' OR m.command_id IS NOT NULL) AS watcher,
  CASE WHEN r.ended_at IS NULL OR r.aborted IS NOT 0 THEN 0 ELSE NOT EXISTS (
    SELECT 1 FROM entries e INDEXED BY entries_by_role
      LEFT JOIN entry_headers h USING(trajectory_id,seq)
    WHERE e.trajectory_id=r.trajectory_id AND e.role='assistant' AND e.seq>r.start_seq AND e.seq<=r.end_seq
      AND CASE WHEN h.seq IS NULL THEN EXISTS (
        SELECT 1 FROM json_each(e.entry,'$.message.content') b WHERE json_extract(b.value,'$.type')='toolCall'
      ) ELSE h.calls IS NOT NULL END
  ) END AS no_tools
FROM coordination_runs r;

-- Correlate the aggregate to each selected trajectory: a GROUP BY over the whole workspace
-- also classifies unrelated agents for a single (case-insensitive) name lookup. json_each
-- unpacks one tuple; materialize the flags once rather than repeat the entry lookups per sum.
CREATE VIEW IF NOT EXISTS trajectory_stats AS
SELECT u.*, t.state,
  m.value->>0 AS recorded_runs, m.value->>1 AS open_or_interrupted_runs,
  m.value->>2 AS peer_wake_runs, m.value->>3 AS watcher_wake_runs,
  m.value->>4 AS no_tool_runs, m.value->>5 AS peer_or_watcher_no_tool_runs,
  m.value->>6 AS peer_or_watcher_no_tool_cost
FROM usage u JOIN trajectories t ON t.id=u.trajectory_id CROSS JOIN json_each((
  WITH classified AS MATERIALIZED (SELECT * FROM run_activity WHERE trajectory_id=u.trajectory_id)
  SELECT json_array(json_array(count(*),coalesce(sum(open),0),coalesce(sum(peer),0),coalesce(sum(watcher),0),
    coalesce(sum(no_tools),0),coalesce(sum(no_tools AND (peer OR watcher)),0),
    coalesce(sum(CASE WHEN no_tools AND (peer OR watcher) THEN (
      SELECT sum(x.cost) FROM entry_usage x WHERE x.trajectory_id=r.trajectory_id AND x.seq>r.start_seq AND x.seq<=r.end_seq
    ) ELSE 0 END),0)))
  FROM classified r
)) m;

CREATE VIEW IF NOT EXISTS task_stats AS
SELECT t.id, t.title, t.status,
  (SELECT count(*) FROM state_events e WHERE e.scope = 'task:'||t.id) AS state_revisions,
  (SELECT max(e.created_at) FROM state_events e WHERE e.scope = 'task:'||t.id) AS last_state_revision,
  (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id) AS children,
  (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id AND c.status = 'closed') AS children_closed,
  (SELECT count(*) FROM open_requests m WHERE m.task_id = t.id) AS unanswered_requests,
  (SELECT count(*) FROM elicitations e WHERE e.task_id = t.id AND e.status='pending') AS pending_decisions
FROM tasks t;
`;

// The cursor, not timestamps, establishes that a contribution came after an invitation.
const outstandingInvitations = `(SELECT json_group_array(json_object('id',person,'createdAt',created_at)) FROM (
  SELECT json_extract(i.recipient,'$.id') AS person,i.created_at,max(i.id)
  FROM decision_invitations i WHERE i.decision_id=e.id AND json_extract(i.recipient,'$.kind')='person'
    AND NOT EXISTS (SELECT 1 FROM decision_contributions c WHERE c.decision_id=i.decision_id AND c.id>i.after_contribution
      AND json_extract(c.author,'$.kind')='person' AND json_extract(c.author,'$.id')=json_extract(i.recipient,'$.id'))
  GROUP BY person ORDER BY max(i.id)))`;

export const reportProjectionsSchema = `${statsProjectionsSchema}
-- Decision rooms are already indexed relations: decision_revisions, decision_invitations,
-- decision_contributions. Only this current decision's answer is a submitted human answer.
CREATE VIEW IF NOT EXISTS decisions AS
SELECT e.id,e.revision,e.requester_id,t.name AS requester,e.task_id,e.spec,e.status,e.answer,
  e.created_at,e.resolved_at,e.target_person,e.resolved_by,e.feedback,e.dismissed,
  (SELECT count(*) FROM decision_contributions WHERE decision_id=e.id) AS contribution_count,
  CASE WHEN e.status='pending' THEN ${outstandingInvitations} END AS invited_people,
  (SELECT c.id FROM consultations c WHERE ${consultationLink("e.id")} LIMIT 1) AS consultation_id
FROM elicitations e LEFT JOIN trajectories t ON t.id=e.requester_id;
`;
