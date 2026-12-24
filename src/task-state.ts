import type { DatabaseSync } from "node:sqlite";

// SQL NULL is a deletion, JSON 'null' is a value. Revision IDs are monotonic workspace-wide.
export const taskStateSchema = `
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
CREATE INDEX IF NOT EXISTS task_state_cursor ON task_state_events (task_id, id);
CREATE VIEW IF NOT EXISTS task_state AS
  SELECT e.task_id, e.key, e.value, e.id AS revision, e.changed_by, e.created_at
  FROM task_state_events e
  WHERE e.value IS NOT NULL AND e.id = (SELECT max(r.id) FROM task_state_events r WHERE r.task_id=e.task_id AND r.key=e.key);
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
interface Mutation {
  key: string;
  // Undefined means compare only; null means delete.
  value?: string | null;
  expected?: number | null;
}

export function taskStateScope(key?: string, prefix?: string) {
  if (key !== undefined) return { clause: "key=?", params: [key] };
  if (prefix !== undefined)
    return {
      clause: "(key=? OR substr(key,1,length(?))=?)",
      params: [prefix, `${prefix}/`, `${prefix}/`],
    };
  return { clause: "1", params: [] };
}

export function taskStateStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  const exists = db.prepare("SELECT 1 FROM tasks WHERE id=?");
  const checkTask = (task: number) => {
    if (!exists.get(task)) throw new Error(`No task ${task}.`);
  };
  const latestKey = db.prepare("SELECT * FROM task_state WHERE task_id=? AND key=?");
  const current = (task: number, key: string) =>
    (latestKey.get(task, key) as unknown as StateRevision | undefined) ?? null;
  // Walk the covering key index once, then fetch only the winning revisions. A
  // tombstone must win its group before filtering, including in past snapshots.
  function states(task: number, key?: string, prefix?: string, at?: number) {
    if (key !== undefined && at === undefined) {
      const row = current(task, key);
      return row ? [row] : [];
    }
    const { clause, params } = taskStateScope(key, prefix);
    return db
      .prepare(`SELECT task_id,key,value,id AS revision,changed_by,created_at FROM (
        SELECT max(id) AS latest FROM task_state_events WHERE task_id=? AND ${clause}
        ${at === undefined ? "" : "AND id<=?"} ${key === undefined ? "GROUP BY key" : ""}
      ) x CROSS JOIN task_state_events e ON e.id=x.latest WHERE value IS NOT NULL ORDER BY key`)
      .all(task, ...params, ...(at === undefined ? [] : [at])) as unknown as StateRevision[];
  }
  const readTaskState = (task: number, key?: string, prefix?: string) => {
    checkTask(task);
    return states(task, key, prefix);
  };
  const snapshotTaskState = (task: number, key?: string, prefix?: string, at?: number) =>
    transaction(() => {
      checkTask(task);
      const latest = Number(db.prepare("SELECT coalesce(max(id),0) AS cursor FROM task_state_events").get()?.cursor);
      const cursor = at ?? latest;
      if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > latest)
        throw new Error("Invalid state snapshot cursor.");
      return { cursor, states: states(task, key, prefix, cursor === latest ? undefined : cursor) };
    });
  function validateWriter(mutations: Mutation[], by: Attribution) {
    if (by.actor !== null && !db.prepare("SELECT 1 FROM trajectories WHERE id=? AND retired_at IS NULL").get(by.actor))
      throw new Error("The trajectory is retired or unknown.");
    if (!mutations.length || new Set(mutations.map((m) => m.key)).size !== mutations.length)
      throw new Error("Transaction needs at least one operation and unique keys.");
  }
  function transactTaskState(task: number, mutations: Mutation[], by: Attribution) {
    return transaction(() => {
      checkTask(task);
      validateWriter(mutations, by);
      const before = mutations.map((m) => ({ key: m.key, current: current(task, m.key) }));
      const conflicts = mutations
        .filter((m, i) => m.expected !== undefined && m.expected !== (before[i]!.current?.revision ?? null))
        .map((m) => m.key);
      if (conflicts.length) return { applied: false, conflicts, records: before };
      const at = new Date().toISOString();
      const insert = db.prepare(
        "INSERT INTO task_state_events(task_id,key,value,changed_by,source_entry_id,script_call_id,created_at) VALUES(?,?,?,?,?,?,?)",
      );
      for (const [i, m] of mutations.entries()) {
        if (m.value !== undefined && m.value !== (before[i]!.current?.value ?? null))
          insert.run(task, m.key, m.value, by.actor, by.entryId, by.callId, at);
      }
      return {
        applied: true,
        conflicts,
        records: mutations.map((m) => ({ key: m.key, current: current(task, m.key) })),
      };
    });
  }
  return {
    readTaskState,
    snapshotTaskState,
    transactTaskState,
    writeTaskState(
      task: number,
      key: string,
      value: string | null,
      expected: number | null | undefined,
      by: Attribution,
    ) {
      const result = transactTaskState(task, [{ key, value, ...(expected === undefined ? {} : { expected }) }], by);
      return { applied: result.applied, current: result.records[0]!.current };
    },
  };
}
