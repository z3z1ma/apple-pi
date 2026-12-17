import type { DatabaseSync } from "node:sqlite";

type ExchangeMessage = {
  id: number;
  created_at: string;
  sender: string;
  is_request: number;
  responder: string;
  answers: number | null;
  body: string;
  attachments: string | null;
  deliveries: { trajectory_id: string; name: string; id: string | null; seq: number | null }[];
};

// Select the thread first, then include every delivery of its messages (including other
// recipients and pending arrivals). Task sends need not have any trajectory recipients.
function exchange(db: DatabaseSync, value: string) {
  const [a, b] = value.split(":");
  if (!a || !b) return [];
  const task = a === "task";
  const filter = task
    ? "m.task_id = ?"
    : `m.id IN (
         SELECT d.message_id FROM trajectories t JOIN deliveries d ON d.trajectory_id = t.id
         JOIN messages x ON x.id = d.message_id LEFT JOIN trajectories s ON s.id = x.sender_id
         WHERE t.name IN (?1, ?2) AND ((t.name = ?1 AND coalesce(s.name, 'you') = ?2)
           OR (t.name = ?2 AND coalesce(s.name, 'you') = ?1))
       )`;
  return db
    .prepare(
      `SELECT m.id, m.created_at, coalesce(sender.name, 'you') AS sender, m.is_request,
         coalesce(responder.name, 'you') AS responder, m.answers, m.body, m.attachments,
         (SELECT json_group_array(json_object('trajectory_id', d.trajectory_id, 'name', t.name, 'id', e.id, 'seq', e.seq))
          FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id
          LEFT JOIN entries e ON e.trajectory_id = d.trajectory_id AND e.id = d.entry_id
          WHERE d.message_id = m.id) AS deliveries
       FROM messages m LEFT JOIN trajectories sender ON sender.id = m.sender_id
       LEFT JOIN trajectories responder ON responder.id = m.responder_id
       WHERE m.kind = 'message' AND ${filter} ORDER BY m.id`,
    )
    .all(...(task ? [b] : [a, b]))
    .map((row) => ({ ...row, deliveries: JSON.parse(row.deliveries as string) })) as ExchangeMessage[];
}

type Entry = { id: string; seq: number };
type Header = { created_at: string; context: number };

// Only metadata already shared by the timeline. Stack bodies still require the separately
// authorized, hash-checked inference endpoint. Resolve tool IDs within this record, not globally.
function compare(db: DatabaseSync, before: number, after: number) {
  const header = db.prepare("SELECT created_at, context_tokens AS context FROM inferences WHERE id = ?");
  const version = db
    .prepare(`SELECT t.name, t.id AS owner, CASE WHEN h.id IS NULL THEN v.base_seq ELSE h.base_seq END AS base_seq,
      CASE WHEN h.id IS NULL THEN v.note ELSE h.note END AS note,
      coalesce(h.message_count, json_array_length(v.messages)) AS message_count
    FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id LEFT JOIN stack_headers h ON h.id = i.stack_version_id
    LEFT JOIN stack_versions v ON v.id = CASE WHEN h.id IS NULL THEN i.stack_version_id END
    WHERE i.id = ?`)
    .get(after) as
    | { name: string; owner: string; base_seq: number; note: string | null; message_count: number }
    | undefined;
  if (!version) return null;
  const baseEntry = db
    .prepare("SELECT entry_id AS id, seq FROM transcript WHERE trajectory_id = ? AND seq = ?")
    .get(version.owner, version.base_seq) as Entry | undefined;
  const calls = db
    .prepare(`SELECT coalesce(h.id, e.entry_id) AS id, e.seq,
      CASE WHEN h.seq IS NULL THEN json_extract(e.entry, '$.message.toolCallId') ELSE h.call_id END AS call_id
    FROM transcript e JOIN inferences i ON i.trajectory_id = e.trajectory_id
    LEFT JOIN entry_headers h ON h.trajectory_id = e.owner_id AND h.seq = e.seq
    WHERE i.id = ? AND e.trajectory_id = ? AND e.role = 'toolResult' AND e.seq <= i.through_seq ORDER BY e.seq`)
    .all(before, version.owner) as (Entry & { call_id: string })[];
  return { headers: [header.get(before), header.get(after)] as (Header | undefined)[], version, baseEntry, calls };
}

export const panelReads = { exchange, compare };
