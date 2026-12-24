import type { DatabaseSync } from "node:sqlite";
import type { BudgetReading } from "./budgets.ts";

// Independent of the much busier roster cursor. Both writer connections and
// rollbacks participate. Usage changes totals, not spending ancestry, so it
// needn't invalidate the (potentially large) agent-to-scope index.
export function installRosterBudgets(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS roster_budget_revision (
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, membership INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO roster_budget_revision VALUES (1,0,0);
    CREATE INDEX IF NOT EXISTS enabled_budgets ON budgets(trajectory_id) WHERE usd IS NOT NULL OR responses IS NOT NULL;`);
  for (const [table, columns] of Object.entries({
    budgets: "trajectory_id,usd,responses,baseline_usd,baseline_responses,baseline_unknown",
    trajectories: "id,started_by,name",
    usage_totals: "trajectory_id,cost,responses",
    entry_usage: "trajectory_id,cost",
  })) {
    // Changing the last target to disabled must still invalidate the old map.
    const when =
      table === "budgets" ? "" : "WHEN EXISTS (SELECT 1 FROM budgets WHERE usd IS NOT NULL OR responses IS NOT NULL)";
    const membership = table === "budgets" || table === "trajectories" ? ", membership=membership+1" : "";
    for (const event of ["INSERT", "DELETE", `UPDATE OF ${columns}`]) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS roster_budget_${table}_${event.split(" ")[0]} AFTER ${event} ON ${table}
        ${when} BEGIN UPDATE roster_budget_revision SET revision=revision+1${membership}; END;`);
    }
  }
}

function loadMembers(db: DatabaseSync) {
  const members = new Map<string, string[]>();
  for (const member of db.prepare("SELECT * FROM budget_members ORDER BY scope_id").iterate()) {
    members.getOrInsertComputed(String(member.trajectory_id), () => []).push(String(member.scope_id));
  }
  return members;
}

function loadBudgets(db: DatabaseSync, prior?: Base): Base {
  const { revision, membership } = db
    .prepare("SELECT revision,membership FROM roster_budget_revision WHERE id=1")
    .get()!;
  const scopes = new Map<string, Omit<BudgetReading, "in_flight">>();
  for (const row of db.prepare("SELECT * FROM budget_readings").iterate() as Iterable<Omit<BudgetReading, "in_flight">>)
    scopes.set(row.trajectory_id, row);
  const members = prior && membership === prior.membership ? prior.members : loadMembers(db);
  return { revision: Number(revision), membership: Number(membership), scopes, members };
}

type Base = {
  revision: number;
  membership: number;
  scopes: Map<string, Omit<BudgetReading, "in_flight">>;
  members: Map<string, string[]>;
};

// Flight counts change independently of SQLite. Count from the typically tiny
// active set, and never mutate a reading that an older state event can see.
function project({ scopes, members }: Base, inFlight: ReadonlySet<string>) {
  const readings = new Map<string, BudgetReading>();
  for (const [id, scope] of scopes) readings.set(id, { ...scope, in_flight: 0 });
  for (const id of inFlight) {
    for (const scope of members.get(id) ?? []) readings.get(scope)!.in_flight++;
  }
  return {
    has: (id: string) => members.has(id),
    get: (id: string) => members.get(id)?.map((scope) => readings.get(scope)!),
  };
}

function snapshot(db: DatabaseSync, prior?: Base) {
  // Sample the stamp again in the same read transaction as both views. A
  // target cannot disappear between reading its totals and its membership.
  db.exec("BEGIN");
  try {
    return loadBudgets(db, prior);
  } finally {
    db.exec("ROLLBACK");
  }
}

export function rosterBudgetReader(db: DatabaseSync) {
  // A respawned writer may run newer code than its host. It never reads the
  // roster, so do not require the new projection table just to start writing.
  let version: ReturnType<DatabaseSync["prepare"]> | undefined;
  let base: Base | undefined;
  let flying = new Set<string>();
  let cached: ReturnType<typeof project> | undefined;
  return (inFlight: ReadonlySet<string>) => {
    if (db.isTransaction) return project(loadBudgets(db), inFlight);
    version ??= db.prepare("SELECT revision FROM roster_budget_revision WHERE id=1");
    if (!base || base.revision !== version.get()!.revision) {
      base = snapshot(db, base);
      cached = undefined;
    }
    if (cached && (!base.scopes.size || (flying.size === inFlight.size && flying.isSubsetOf(inFlight)))) return cached;
    flying = new Set(inFlight);
    cached = project(base, inFlight);
    return cached;
  };
}
