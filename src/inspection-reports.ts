import { agentProfile } from "./agent-profile.ts";
import { readTurn } from "./turn.ts";
import { readInbox, readReview, readSupervision } from "./supervision.ts";
import { entryHeaders, stackHeaders } from "./record-headers.ts";
import { panelReads } from "./panel-read.ts";
import { readEntries, readReplies, readWindow } from "./transcript-read.ts";
import type { DatabaseSync } from "node:sqlite";
import { readScore } from "./score.ts";
import { decisionAnchors } from "./decision-anchors.ts";
import { catchUpSummary, workReturns } from "./work-returns.ts";
import type { Inference, Source } from "./browser-contract.ts";
import type { StackVersion, MessageKind } from "./store.ts";

interface ScriptCall {
  id: number;
  name: string;
  arguments: string;
  result: string | null;
  result_json: string | null;
  is_error: 0 | 1 | null;
  seq: number;
  created_at: string;
}

export const humanMark = `to_kind = 'trajectory' AND from_kind = 'human' AND author_id IS NULL
  AND to_revision IS NULL AND to_fragment IS NULL`;

// Last human decision per immutable trajectory id, including explicit removals.
export function readMarks(db: DatabaseSync, ids: string[], on: string, off: string, legacyOn = on) {
  const links = db
    .prepare(
      `SELECT to_agent AS id, relation FROM links WHERE ${humanMark}
         AND to_agent IN (SELECT value FROM json_each(?)) AND relation IN (?, ?, ?) ORDER BY links.id`,
    )
    .all(JSON.stringify(ids), on, legacyOn, off) as { id: string; relation: string }[];
  return new Map(links.map(({ id, relation }) => [id, relation !== off]));
}

export function readDetachments(db: DatabaseSync, ids: string[]) {
  const detachments = readMarks(db, ids, "detached", "nested", "lifted");
  const detached = db
    .prepare("SELECT trajectory_id FROM detached_trajectories WHERE trajectory_id IN (SELECT value FROM json_each(?))")
    .all(JSON.stringify(ids));
  for (const row of detached) detachments.set(String(row.trajectory_id), true);
  return detachments;
}

// A trajectory's Bash launches with what the host recorded about each.
function readCommands(db: DatabaseSync, trajectory: string | null, after = 0, revisit: number[] = []) {
  const columns = `id, call_id, command, background, steer_lines, load, expect, state, pgid, exit_code, mismatch, fork_entry_id, queued_at, started_at, ended_at`;
  // Disjoint ranges, both ordered by id. Force primary-key lookups for a short list of
  // older ids; the trajectory index would walk this agent's entire settled history.
  const older = revisit.length
    ? db
        .prepare(`SELECT ${columns} FROM commands NOT INDEXED
    WHERE id IN (SELECT value FROM json_each(?)) AND trajectory_id = ? ORDER BY id`)
        .all(JSON.stringify(revisit), trajectory)
    : [];
  const tail = db
    .prepare(`SELECT ${columns} FROM commands WHERE trajectory_id = ? AND id > ? ORDER BY id`)
    .all(trajectory, after);
  return (older.length ? older.concat(tail) : tail) as {
    id: number;
    call_id: string;
    command: string;
    background: number;
    steer_lines: number;
    load: number;
    expect: "success" | "failure" | null;
    state: string;
    pgid: number | null;
    exit_code: number | null;
    mismatch: number | null;
    fork_entry_id: string | null;
    queued_at: string;
    started_at: string | null;
    ended_at: string | null;
  }[];
}

// The transcript needs only attempts whose leaf is loaded, plus the before/after
// comparison for visible stack edits. Select narrow ids before fetching readings.
function readInferences(
  db: DatabaseSync,
  trajectory: string | null,
  after = 0,
  window?: { from: number; through: number; include: number[] },
) {
  const columns = "id, leaf_entry_id, model, effort, readings, stop_reason, error, created_at";
  if (!window)
    return db
      .prepare(`SELECT ${columns} FROM inferences WHERE trajectory_id=? AND id>? ORDER BY id`)
      .all(trajectory, after) as unknown as Inference[];
  // At the live edge, resume on the id index rather than rescanning the loaded sequence range.
  const index =
    after && window.through === Number.MAX_SAFE_INTEGER ? "inferences_by_trajectory" : "inferences_by_sequence";
  return db
    .prepare(`SELECT ${columns} FROM inferences NOT INDEXED WHERE trajectory_id=?1 AND id>?2 AND id IN (
    SELECT id FROM inferences INDEXED BY ${index} WHERE trajectory_id=?1 AND id>?2 AND through_seq BETWEEN ?3 AND ?4
    UNION ALL SELECT value FROM json_each(?5)
  ) ORDER BY id`)
    .all(trajectory, after, window.from, window.through, JSON.stringify(window.include)) as unknown as Inference[];
}

export const inspection = {
  // Each edit and rollback of a trajectory's stack, with the first inference that sent it and the one before that.
  stackEdits(this: void, db: DatabaseSync, trajectoryId: string) {
    const versions = db
      .prepare(
        `SELECT id, base_seq, origin, note, created_at FROM (${stackHeaders}) WHERE trajectory_id = ? AND origin IN ('edit', 'rollback') ORDER BY id`,
      )
      .all(trajectoryId) as (Pick<StackVersion, "id" | "base_seq" | "origin" | "note"> & { created_at: string })[];
    if (!versions.length) return [];
    // Seek the first send of each version and its predecessor, not every inference's readings.
    // An unsent edit has no send boundary: retain record order even if the clock moved backwards.
    const first = db.prepare("SELECT min(id) AS id FROM inferences WHERE trajectory_id=? AND stack_version_id=?");
    const prior = db.prepare("SELECT max(id) AS id FROM inferences WHERE trajectory_id=? AND id<?");
    const edits = versions.map((v) => {
      const after = first.get(trajectoryId, v.id)!.id as number | null;
      const before = after === null ? null : (prior.get(trajectoryId, after)!.id as number | null);
      return { ...v, before, after };
    });
    // Visit the history at most once across *all* unsent edits: as the time fence
    // decreases, the last qualifying record can only stay put or move backwards.
    const unsent = edits
      .filter((v) => v.after === null)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
    const previous = db.prepare(
      "SELECT max(id) AS id FROM inferences WHERE trajectory_id=? AND id<=? AND created_at<?",
    );
    let ceiling = Number.MAX_SAFE_INTEGER;
    for (const edit of unsent) {
      edit.before = previous.get(trajectoryId, ceiling, edit.created_at)!.id as number | null;
      if (edit.before === null) break;
      ceiling = edit.before;
    }
    return edits;
  },

  scriptCalls: (db: DatabaseSync, trajectory: string | null, after = 0) =>
    db
      .prepare(
        `SELECT c.id, c.name, c.arguments, c.result, c.result_json, c.is_error, c.seq, c.created_at
           FROM script_calls c WHERE c.trajectory_id = ? AND c.id > ? ORDER BY c.id`,
      )
      .all(trajectory, after) as unknown as ScriptCall[],

  inferences: readInferences,

  commands: readCommands,
  commandTail(this: void, db: DatabaseSync, trajectory: string | null, after: number, pending: number[]) {
    // View sources reset old rows, even moving between owners. Include the complete membership
    // from this snapshot so a client can also drop views that no longer belong here.
    const views = db
      .prepare("SELECT id FROM commands WHERE trajectory_id = ? AND args IS NOT NULL")
      .all(trajectory)
      .map(({ id }) => Number(id));
    const revisit = [...views, ...pending].filter((id) => id <= after);
    return { views, rows: readCommands(db, trajectory, after, revisit) };
  },

  // Messages and links whose text contains a reference, with their authors.
  mentions: (db: DatabaseSync, text: string) => ({
    messages: db
      .prepare(
        `SELECT m.id, m.task_id, m.kind, m.body, m.refs, m.created_at, s.name AS author, IIF(m.is_request, coalesce(r.name, 'person:' || p.responder_person_id, 'human'), NULL) AS responder,
             p.person_id,p.person_name,p.responder_person_id,pass.person_id AS dismissed_by_person_id,pass.person_name AS dismissed_by_person_name,
             (SELECT d.dismissed_at FROM request_dismissals d WHERE d.message_id = m.id) AS dismissed_at,
             (SELECT decision_id FROM legacy_request_decisions WHERE message_id=m.id) AS decision_id,
             (SELECT min(a.id) FROM messages a WHERE a.answers = m.id) AS answered_by
           FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           LEFT JOIN message_people p ON p.message_id=m.id LEFT JOIN request_passes pass ON pass.message_id=m.id
           WHERE instr(m.body, ?1) > 0 OR EXISTS (SELECT 1 FROM json_each(m.refs) WHERE instr(value, ?1) > 0) ORDER BY m.id`,
      )
      .all(text) as {
      id: number;
      task_id: number | null;
      kind: MessageKind;
      body: string;
      refs: string | null;
      created_at: string;
      author: string | null;
      person_id: string | null;
      person_name: string | null;
      responder_person_id: string | null;
      responder: string | null;
      decision_id: number | null;
      answered_by: number | null;
      dismissed_at: string | null;
    }[],
    links: db
      .prepare(
        `SELECT l.id, l.from_ref, l.from_kind, l.relation, l.to_ref, l.note, l.source_entry_id, l.created_at, a.name AS author,p.person_id,p.person_name FROM links l
           LEFT JOIN link_people p ON p.link_id=l.id
           LEFT JOIN trajectories a ON a.id = l.author_id
           WHERE instr(l.from_ref, ?1) > 0 OR instr(l.to_ref, ?1) > 0 OR instr(coalesce(l.note, ''), ?1) > 0 ORDER BY l.id`,
      )
      .all(text) as {
      id: number;
      from_ref: string;
      person_id: string | null;
      person_name: string | null;
      from_kind: string;
      relation: string;
      to_ref: string;
      note: string | null;
      source_entry_id: string | null;
      created_at: string;
      author: string | null;
    }[],
  }),

  score(this: void, db: DatabaseSync, span: { from?: number; to?: number }, buckets: number, pitch: number) {
    return readScore(db, span, buckets, pitch, (ids) => readDetachments(db, ids));
  },

  // Every timed record of the workspace, each trajectory's own entries only, for drawing them on one time axis.
  timeline(this: void, db: DatabaseSync) {
    const all = (query: string) => db.prepare(query).all();
    return {
      trajectories: all(
        // Expand each spawn only once, even if the same agent started many children.
        `WITH spawns AS MATERIALIZED (
           SELECT e.trajectory_id, b.value AS name, min(e.seq) AS start_seq
           FROM (${entryHeaders}) e, json_each(e.spawn_names) b
           WHERE e.role = 'assistant' AND e.spawn_names != '[]' GROUP BY e.trajectory_id, b.value
         )
         SELECT t.id, t.name, t.parent_id, t.parent_seq, t.started_by, t.created_at, s.start_seq
           FROM trajectories t LEFT JOIN spawns s ON t.parent_id IS NULL AND s.trajectory_id=t.started_by AND s.name=t.name
           WHERE t.id != 'workspace' ORDER BY t.created_at`,
      ) as {
        id: string;
        name: string;
        parent_id: string | null;
        parent_seq: number | null;
        started_by: string | null;
        created_at: string;
        start_seq: number | null;
      }[],
      entries: all(
        `SELECT trajectory_id, seq, id, at, type, role, source, stack_version_id, tool, call_id, is_error, calls
           FROM (${entryHeaders}) ORDER BY trajectory_id, seq`,
      ) as {
        trajectory_id: string;
        seq: number;
        id: string;
        at: string;
        type: string;
        role: string | null;
        source: Source;
        stack_version_id: number;
        tool: string | null;
        call_id: string | null;
        is_error: number | null;
        calls: string | null;
      }[],
      inferences: all(
        `SELECT id, trajectory_id, leaf_entry_id, stack_version_id, model, stop_reason, error, created_at, context_tokens AS context FROM inferences ORDER BY id`,
      ) as {
        id: number;
        trajectory_id: string;
        leaf_entry_id: string | null;
        stack_version_id: number;
        model: string;
        stop_reason: string | null;
        error: string | null;
        created_at: string;
        context: number;
      }[],
      stack_versions: all(`SELECT * FROM (${stackHeaders}) ORDER BY id`) as {
        id: number;
        trajectory_id: string;
        base_seq: number;
        message_count: number;
        origin: StackVersion["origin"];
        note: string | null;
        created_at: string;
      }[],
      // Messages sent with send, each with where it arrived and, for a request, when it was answered.
      messages: all(
        `SELECT m.id, m.sender_id, m.task_id, substr(m.body, 1, instr(m.body || char(10), char(10)) - 1) AS line, m.is_request, m.responder_id, m.answers, m.created_at,
             (SELECT d.dismissed_at FROM request_dismissals d WHERE d.message_id = m.id) AS dismissed_at,
             (SELECT min(a.created_at) FROM messages a WHERE a.answers = m.id) AS answered_at,
             (SELECT json_group_array(json_object('trajectory_id', d.trajectory_id, 'seq', e.seq)) FROM deliveries d
              LEFT JOIN entries e ON e.trajectory_id = d.trajectory_id AND e.id = d.entry_id WHERE d.message_id = m.id) AS deliveries
           FROM messages m WHERE m.kind = 'message' ORDER BY m.id`,
      ).map((row) => ({ ...row, deliveries: JSON.parse(row.deliveries as string) })) as {
        id: number;
        sender_id: string | null;
        task_id: number | null;
        line: string;
        is_request: number;
        responder_id: string | null;
        answers: number | null;
        created_at: string;
        answered_at: string | null;
        dismissed_at: string | null;
        deliveries: { trajectory_id: string; seq: number | null }[];
      }[],
      script_calls: all(`SELECT id, trajectory_id, name, is_error, seq, created_at FROM script_calls ORDER BY id`) as {
        id: number;
        trajectory_id: string;
        name: string;
        is_error: number | null;
        seq: number;
        created_at: string;
      }[],
      hosts: all(`SELECT id, hostname, pid, started_at, stopped_at, stop FROM hosts ORDER BY started_at`) as {
        id: string;
        hostname: string;
        pid: number;
        started_at: string;
        stopped_at: string | null;
        stop: "deliberate" | "crash" | "checkpoint" | null;
      }[],
    };
  },
};

// Serialize large inspection results in the reader too. The parent forwards bytes without
// instantiating a second copy of every row or walking the whole response on its event loop.
function json<A extends unknown[]>(read: (db: DatabaseSync, ...args: A) => unknown) {
  return (db: DatabaseSync, ...args: A) => Buffer.from(JSON.stringify(read(db, ...args)));
}

export const inspectionReports = {
  profile: json(agentProfile),
  turn: json(readTurn),
  supervision: json(readSupervision),
  supervisorInbox: json(readInbox),
  supervisorDetail: json(readReview),
  stackEdits: json(inspection.stackEdits),
  exchange: json(panelReads.exchange),
  compare: json(panelReads.compare),
  entries: json(readEntries),
  replies: json(readReplies),
  window: json(readWindow),
  timeline: json(inspection.timeline),
  score: json(inspection.score),
  mentions: json(inspection.mentions),
  scriptCalls: json(inspection.scriptCalls),
  inferences: json(inspection.inferences),
  commands: json(inspection.commands),
  commandTail: json(inspection.commandTail),
  decisionAnchors: json(decisionAnchors),
  catchUpSummary: json(catchUpSummary),
  workReturns: json(workReturns),
};
