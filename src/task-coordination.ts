import type { DatabaseSync } from "node:sqlite";

// Current state is a projection of append-only revisions. SQL NULL is a deletion, JSON 'null' is a value.
export const taskCoordinationSchema = `
CREATE TABLE IF NOT EXISTS task_state_events (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  key TEXT NOT NULL,
  value TEXT CHECK (value IS NULL OR json_valid(value)),
  changed_by TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_state_key ON task_state_events (task_id, key, id);
CREATE VIEW IF NOT EXISTS task_state AS
  SELECT e.task_id, e.key, e.value, e.id AS revision, e.changed_by, e.created_at
  FROM task_state_events e
  WHERE e.value IS NOT NULL AND e.id = (SELECT max(r.id) FROM task_state_events r WHERE r.task_id=e.task_id AND r.key=e.key);
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY,
  resource TEXT NOT NULL,
  task_id INTEGER REFERENCES tasks(id),
  owner_id TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  acquired_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT REFERENCES trajectories(id),
  release_reason TEXT CHECK (release_reason IN ('explicit', 'retired'))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_claim ON claims(resource) WHERE released_at IS NULL;
CREATE VIEW IF NOT EXISTS active_claims AS
  SELECT c.*, coalesce(t.name, 'human') AS owner FROM claims c LEFT JOIN trajectories t ON t.id=c.owner_id WHERE c.released_at IS NULL;
`;

interface Attribution {
  actor: string | null;
  entryId: string | null;
  callId: number | null;
}
interface StateRevision {
  task_id: number;
  key: string;
  value: string;
  revision: number;
  changed_by: string | null;
  created_at: string;
}
interface Claim {
  id: number;
  resource: string;
  task_id: number | null;
  owner_id: string | null;
  owner: string;
  acquired_at: string;
}

export function taskCoordinationStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  const checkTask = (task: number) => {
    if (!db.prepare("SELECT 1 FROM tasks WHERE id=?").get(task)) throw new Error(`No task ${task}.`);
  };
  const checkActor = (actor: string | null) => {
    if (actor !== null && !db.prepare("SELECT 1 FROM trajectories WHERE id=? AND retired_at IS NULL").get(actor))
      throw new Error("The trajectory is retired or unknown.");
  };
  const readTaskState = (task: number, key?: string) => {
    checkTask(task);
    return (key === undefined
      ? db.prepare("SELECT * FROM task_state WHERE task_id=? ORDER BY key").all(task)
      : db.prepare("SELECT * FROM task_state WHERE task_id=? AND key=?").all(task, key)) as unknown as StateRevision[];
  };
  const activeClaim = (resource: string) =>
    (db.prepare("SELECT * FROM active_claims WHERE resource=?").get(resource) as unknown as Claim | undefined) ?? null;
  return {
    readTaskState,
    writeTaskState(
      task: number,
      key: string,
      value: string | null,
      expected: number | null | undefined,
      by: Attribution,
    ) {
      return transaction(() => {
        checkActor(by.actor);
        const before = readTaskState(task, key)[0] ?? null;
        if (expected !== undefined && expected !== (before?.revision ?? null))
          return { applied: false, current: before };
        if ((before?.value ?? null) === value) return { applied: true, current: before };
        db.prepare(
          "INSERT INTO task_state_events(task_id,key,value,changed_by,source_entry_id,script_call_id,created_at) VALUES(?,?,?,?,?,?,?)",
        ).run(task, key, value, by.actor, by.entryId, by.callId, new Date().toISOString());
        return { applied: true, current: readTaskState(task, key)[0] ?? null };
      });
    },
    taskClaims(task: number) {
      checkTask(task);
      return db
        .prepare("SELECT * FROM active_claims WHERE task_id=? ORDER BY resource")
        .all(task) as unknown as Claim[];
    },
    activeClaim,
    acquireClaim(resource: string, task: number | null, by: Attribution) {
      return transaction(() => {
        checkActor(by.actor);
        if (task !== null) checkTask(task);
        const before = activeClaim(resource);
        if (before) return { acquired: before.owner_id === by.actor && before.task_id === task, claim: before };
        db.prepare(
          "INSERT INTO claims(resource,task_id,owner_id,source_entry_id,script_call_id,acquired_at) VALUES(?,?,?,?,?,?)",
        ).run(resource, task, by.actor, by.entryId, by.callId, new Date().toISOString());
        return { acquired: true, claim: activeClaim(resource)! };
      });
    },
    releaseClaim(resource: string, actor: string | null) {
      return transaction(() => {
        checkActor(actor);
        const before = activeClaim(resource);
        if (!before) return { released: false, claim: null };
        // The human operator may clear abandoned claims; other agents cannot release another agent's claim.
        if (actor !== null && before.owner_id !== actor) return { released: false, claim: before };
        db.prepare("UPDATE claims SET released_at=?, released_by=?, release_reason='explicit' WHERE id=?").run(
          new Date().toISOString(),
          actor,
          before.id,
        );
        return { released: true, claim: before };
      });
    },
    releaseRetiredClaims(ids: string[], at: string) {
      db.prepare(
        "UPDATE claims SET released_at=?, release_reason='retired' WHERE released_at IS NULL AND owner_id IN (SELECT value FROM json_each(?))",
      ).run(at, JSON.stringify(ids));
    },
  };
}
