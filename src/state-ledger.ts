import type { DatabaseSync } from "node:sqlite";
import { stateRef } from "./core/state-ref.ts";
import { checkExpected, checkStateScope as validateScope, stateInputs, statePin } from "./revision-guards.ts";

// SQL NULL is a deletion, JSON 'null' is a value. Revision IDs are monotonic workspace-wide.
export const stateSchema = `
CREATE TABLE IF NOT EXISTS state_events (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT CHECK (value IS NULL OR json_valid(value)),
  changed_by TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL,
  ref TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS state_key ON state_events (scope, key, id);
CREATE INDEX IF NOT EXISTS app_state_cursor ON state_events (id) WHERE scope GLOB 'app:*';
CREATE INDEX IF NOT EXISTS state_cursor ON state_events (scope, id);
CREATE VIEW IF NOT EXISTS state_current AS
  SELECT e.scope, e.key, e.value, e.id AS revision, e.changed_by, e.created_at, e.ref
  FROM state_events e
  WHERE e.value IS NOT NULL AND e.id = (SELECT max(r.id) FROM state_events r WHERE r.scope=e.scope AND r.key=e.key);
`;

interface Attribution {
  actor: string | null;
  entryId: string | null;
  callId: number | null;
}
interface StateRevision {
  scope: string;
  key: string;
  value: string;
  revision: number;
  ref: string;
  refs: string;
  changed_by: string | null;
  created_at: string;
}
interface Mutation {
  key: string;
  // Undefined means compare only; null means delete.
  value?: string | null;
  expected?: number | null;
  refs?: string[];
}

export function stateKeyFilter(key?: string, prefix?: string) {
  if (key !== undefined) return { clause: "key=?", params: [key] };
  if (prefix !== undefined)
    return {
      clause: "(key=? OR substr(key,1,length(?))=?)",
      params: [prefix, `${prefix}/`, `${prefix}/`],
    };
  return { clause: "1", params: [] };
}

function record(row: StateRevision) {
  return { ...row, refs: JSON.parse(row.refs) as string[] };
}

function writer(db: DatabaseSync) {
  // Reserve the address under the same writer lock as the comparisons and append.
  const next = db.prepare("SELECT coalesce(max(id),0)+1 AS revision FROM state_events");
  const insert = db.prepare(
    "INSERT INTO state_events(id,scope,key,value,changed_by,source_entry_id,script_call_id,created_at,ref) VALUES(?,?,?,?,?,?,?,?,?)",
  );
  const cite = db.prepare("INSERT INTO work_citations(source,input) VALUES(?,?)");
  return function append(
    scope: string,
    by: Attribution,
    at: string,
    m: Mutation,
    before: ReturnType<typeof record> | null,
    inputs: string[],
  ) {
    if (m.value === undefined) return;
    if (!before ? m.value === null : before.value === m.value && JSON.stringify(inputs) === JSON.stringify(before.refs))
      return;
    const revision = Number(next.get()!.revision);
    const ref = stateRef(scope, m.key, revision);
    insert.run(revision, scope, m.key, m.value, by.actor, by.entryId, by.callId, at, ref);
    for (const input of inputs) cite.run(ref, input);
  };
}

const projection = `SELECT scope,key,value,id AS revision,changed_by,created_at,ref,
  (SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=e.ref) AS refs`;

function expectations(scope: string, mutations: Mutation[], expected: string[]) {
  const pins = [...expected];
  for (const { key, expected: revision } of mutations) {
    if (revision !== undefined)
      pins.push(revision === null ? `${stateRef(scope, key)}@absent` : stateRef(scope, key, revision));
  }
  return pins;
}

export function stateStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  const checkStateScope = (scope: string) => validateScope(db, scope);
  const append = writer(db);
  const latestKey = db.prepare(
    `${projection} FROM state_events e WHERE id=(SELECT max(id) FROM state_events WHERE scope=? AND key=?) AND value IS NOT NULL`,
  );
  const current = (scope: string, key: string) => {
    const row = latestKey.get(scope, key) as unknown as StateRevision | undefined;
    return row ? record(row) : null;
  };
  const exact = db.prepare(`${projection} FROM state_events e WHERE ref=? AND value IS NOT NULL`);
  function readStateRevision(ref: string) {
    statePin(ref);
    const row = exact.get(ref) as unknown as StateRevision | undefined;
    if (!row) throw new Error(`No such state revision: ${ref}.`);
    return record(row);
  }
  // Walk the covering key index once, then fetch only the winning revisions. A
  // tombstone must win its group before filtering, including in past snapshots.
  function states(scope: string, key?: string, prefix?: string, at?: number) {
    if (key !== undefined && at === undefined) {
      const row = current(scope, key);
      return row ? [row] : [];
    }
    const { clause, params } = stateKeyFilter(key, prefix);
    const rows = db
      .prepare(`${projection} FROM (
        SELECT max(id) AS latest FROM state_events WHERE scope=? AND ${clause}
        ${at === undefined ? "" : "AND id<=?"} ${key === undefined ? "GROUP BY key" : ""}
      ) x CROSS JOIN state_events e ON e.id=x.latest WHERE value IS NOT NULL ORDER BY key`)
      .all(scope, ...params, ...(at === undefined ? [] : [at])) as unknown as StateRevision[];
    return rows.map(record);
  }
  const readState = (scope: string, key?: string, prefix?: string) => {
    checkStateScope(scope);
    return states(scope, key, prefix);
  };
  const snapshotState = (scope: string, key?: string, prefix?: string, at?: number) =>
    transaction(() => {
      checkStateScope(scope);
      const latest = Number(db.prepare("SELECT coalesce(max(id),0) AS cursor FROM state_events").get()?.cursor);
      const cursor = at ?? latest;
      if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > latest)
        throw new Error("Invalid state snapshot cursor.");
      return { cursor, states: states(scope, key, prefix, cursor === latest ? undefined : cursor) };
    });
  function validateWriter(mutations: Mutation[], by: Attribution) {
    if (by.actor !== null && !db.prepare("SELECT 1 FROM trajectories WHERE id=? AND retired_at IS NULL").get(by.actor))
      throw new Error("The trajectory is retired or unknown.");
    if (!mutations.length || new Set(mutations.map((m) => m.key)).size !== mutations.length)
      throw new Error("Transaction needs at least one operation and unique keys.");
  }
  function transactState(scope: string, mutations: Mutation[], by: Attribution, expected: string[] = []) {
    return transaction(() => {
      checkStateScope(scope);
      validateWriter(mutations, by);
      const conflicts = checkExpected(db, expectations(scope, mutations, expected));
      // Resolve all citations against pre-transaction history, never against guessed future IDs.
      const inputs = mutations.map((m) => stateInputs(db, m.refs));
      const records = () => mutations.map(({ key }) => ({ key, current: current(scope, key) }));
      const before = records();
      if (conflicts.length) return { applied: false, conflicts, records: before };
      const at = new Date().toISOString();
      for (const [i, m] of mutations.entries()) append(scope, by, at, m, before[i]!.current, inputs[i]!);
      return { applied: true, conflicts, records: records() };
    });
  }
  const appStateCursor = () =>
    Number(db.prepare("SELECT coalesce(max(id),0) AS cursor FROM state_events WHERE scope GLOB 'app:*'").get()!.cursor);
  return { appStateCursor, checkStateScope, readState, readStateRevision, snapshotState, transactState };
}
