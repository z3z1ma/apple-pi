import type { DatabaseSync } from "node:sqlite";

// One row per trajectory, not one per event. A new rowid is allocated before
// conflict resolution, so advancing the latest row also advances the high-water
// mark. Both writer connections and rollbacks participate in this same cursor.
export function installRoster(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS roster_revisions (revision INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL)`);
  function track(table: string, event: string, name: string, id: string) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS roster_${table}_${name} AFTER ${event} ON ${table}
      WHEN ${id} IS NOT NULL BEGIN INSERT INTO roster_revisions(id) VALUES (${id})
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision; END;`);
  }
  // Membership affects ordering; retirement also changes children's labels.
  track("trajectories", "INSERT", "append", "NEW.id");
  db.exec("DROP TRIGGER IF EXISTS roster_trajectories_add");
  track("trajectories", "UPDATE OF retired_at, name", "membership", "''");
  track("links", "INSERT", "marks", "NEW.to_agent");
  track("select_waits", "DELETE", "clear", "OLD.trajectory_id");
  for (const [table, events] of Object.entries({
    trajectories: ["UPDATE"],
    select_waits: ["INSERT", "UPDATE"],
    entries: ["INSERT"],
    deadline_events: ["INSERT"],
    inferences: ["INSERT", "UPDATE"],
    deliveries: ["INSERT", "UPDATE"],
    coordination_runs: ["UPDATE"],
  })) {
    for (const event of events) track(table, event, event, table === "trajectories" ? "NEW.id" : "NEW.trajectory_id");
  }
}

export function rosterReader<T extends { id: string; created_at: string }>(
  db: DatabaseSync,
  sql: (filter: string) => string,
  project: (row: any) => T,
) {
  const full = db.prepare(sql(""));
  const version = db.prepare(`SELECT coalesce(max(revision),0) AS latest,
    (SELECT revision FROM roster_revisions WHERE id='') AS membership FROM roster_revisions`);
  const changed = db.prepare(sql("AND t.id IN (SELECT id FROM roster_revisions WHERE revision > ?)"));
  let cache: Map<string, T> | undefined;
  let snapshot: readonly T[] = [];
  let seen = 0;
  let lastCreated = "";
  function update(rows: Map<string, T>) {
    let rebuild = false;
    for (const row of changed.all(seen).map(project)) {
      // A normal fork or spawn appends. Clock reversal and imported rows can
      // instead change the order; recover that order with a fresh snapshot.
      if (!rows.has(row.id) && row.created_at < lastCreated) rebuild = true;
      if (row.created_at > lastCreated) lastCreated = row.created_at;
      rows.set(row.id, row);
    }
    return rebuild;
  }
  return () => {
    if (db.isTransaction) return full.all().map(project);
    // Read the cursor first. A concurrent commit can make a row visible early,
    // but can never cause its change to be skipped in the following sweep.
    const { latest, membership } = version.get()!;
    if (cache && Number(latest) === seen) return snapshot;
    if (!cache || Number(membership) > seen || update(cache)) {
      cache = new Map(
        full
          .all()
          .map(project)
          .map((row) => [row.id, row]),
      );
      lastCreated = [...cache.values()].at(-1)?.created_at ?? "";
    }
    seen = Number(latest);
    // Preserve identity until the next revision. Never update a published array in place.
    snapshot = [...cache.values()];
    return snapshot;
  };
}
