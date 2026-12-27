import type { DatabaseSync } from "node:sqlite";
import { stateRef, validStateKey } from "./core/state-ref.ts";
import { citationSchema } from "./work-citations.ts";

// Some development hosts wrote annotations and a disposable review index in
// the task-only format. Keep authored text intact, not the index or its writers.
function upgradeAnnotations(db: DatabaseSync) {
  db.exec(`DROP TRIGGER IF EXISTS task_change_task_status;
    DROP TRIGGER IF EXISTS task_change_task_completion_details;
    DROP TRIGGER IF EXISTS task_change_observations;
    DROP TRIGGER IF EXISTS task_change_run_completions;
    DROP TRIGGER IF EXISTS task_change_decision_revisions;
    DROP TRIGGER IF EXISTS task_change_elicitations;
    DROP TABLE IF EXISTS task_changes;
    DROP TRIGGER IF EXISTS attach_observations;
    DROP TRIGGER IF EXISTS attach_run_completions;
    DROP TRIGGER IF EXISTS attach_decision_revisions;
    DROP VIEW IF EXISTS work_citations;
    DROP VIEW IF EXISTS state_revisions;
    DROP TABLE state_inputs;`);
  const attached = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='attached_refs'").get();
  const annotated = db.prepare("SELECT 1 FROM state_annotations LIMIT 1").get();
  if (attached || annotated) db.exec(citationSchema);
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='task_review_positions'").get())
    db.exec(`CREATE TABLE archived_task_review_positions AS SELECT * FROM task_review_positions;
      DROP TABLE task_review_positions;`);
  if (annotated) {
    db.exec(`CREATE TABLE archived_state_annotations AS SELECT * FROM state_annotations;
      INSERT INTO work_citations(source,input)
      SELECT s.ref,coalesce(e.ref,j.value) FROM state_annotations a JOIN state_events s ON s.id=a.revision,json_each(a.refs) j
        LEFT JOIN work_addresses w ON w.ref=j.value
        LEFT JOIN state_events e ON e.id=w.revision
      ORDER BY a.revision,j.key;`);
  }
  // Includes closure citations, not just projections of other records. Resolve
  // only known historical pins, never rewrite arbitrary text or source records.
  if (attached)
    db.exec(`INSERT OR IGNORE INTO work_citations(source,input)
      SELECT a.source,coalesce(e.ref,a.input) FROM attached_refs a
      LEFT JOIN work_addresses w ON w.ref=a.input LEFT JOIN state_events e ON e.id=w.revision;
      DROP TABLE attached_refs;`);
  db.exec(`DROP TABLE state_annotations;
    DROP TABLE work_addresses;`);
}

// Within the record-format transaction, after installing the new state schema.
// Keep revision IDs (including gaps), tombstones and original JSON bytes.
export function upgradeState(db: DatabaseSync) {
  db.exec(`DROP VIEW IF EXISTS task_stats;
    DROP VIEW IF EXISTS task_results;
    DROP VIEW IF EXISTS task_state;`);
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  if (!table.get("task_state_events")) return;
  const insert =
    db.prepare(`INSERT INTO state_events(id,scope,key,value,changed_by,source_entry_id,script_call_id,created_at,ref)
    SELECT id,'task:'||task_id,key,value,changed_by,source_entry_id,script_call_id,created_at,?
    FROM task_state_events WHERE id=?`);
  for (const { id, task_id, key } of db.prepare("SELECT id,task_id,key FROM task_state_events").iterate()) {
    const scope = `task:${task_id}`;
    // A legacy key containing NUL is still inspectable in SQL, not a usable pin.
    const ref = validStateKey(String(key))
      ? stateRef(scope, String(key), Number(id))
      : `state:${scope}/${encodeURIComponent(String(key))}@${id}`;
    insert.run(ref, id!);
  }
  if (table.get("state_annotations")) upgradeAnnotations(db);
  db.exec("DROP TABLE task_state_events");
}
