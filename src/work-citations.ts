import type { DatabaseSync } from "node:sqlite";

// Explicit record attachments, not third-party claims about these objects in
// links. A forged link must not make a statement appear to cite another one.
const attachments = [
  { table: "messages", id: "id", source: "'message:'||id", refs: "refs", when: " WHEN NEW.refs IS NOT NULL" },
  { table: "observations", id: "id", source: "'observation:'||id", refs: "refs" },
  { table: "run_completions", id: "run_id", source: "'run:'||run_id", refs: "json_extract(metadata,'$.refs')" },
  {
    table: "decision_revisions",
    id: "decision_id",
    source: "'decision:'||decision_id||'@'||revision",
    refs: "json_extract(spec,'$.refs')",
    extra: " AND revision=NEW.revision",
  },
];

// Index both directions in one relation. A UNION over per-kind tables forces
// SQLite to materialize the entire graph for a recursive walk from one pin.
// The explicit rowid preserves input order across VACUUM.
export const citationSchema = `
  CREATE TABLE IF NOT EXISTS work_citations(
    rowid INTEGER PRIMARY KEY, source TEXT NOT NULL, input TEXT NOT NULL, UNIQUE(source,input)
  );
  CREATE INDEX IF NOT EXISTS citation_input ON work_citations(input,source);`;

export function installCitations(db: DatabaseSync) {
  db.exec("SAVEPOINT citations");
  try {
    const installed = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='work_citations'").get();
    db.exec(citationSchema);
    db.exec(`CREATE VIEW IF NOT EXISTS state_revisions AS
        SELECT s.ref,s.scope,s.key,s.id AS revision,s.value IS NULL AS deleted,
          h.id!=s.id AS advanced,CASE WHEN h.value IS NOT NULL THEN h.ref END AS current
        FROM state_events s JOIN state_events h ON h.id=(SELECT max(id) FROM state_events WHERE scope=s.scope AND key=s.key);`);
    for (const { table, id, source, refs, extra, when } of attachments) {
      const project = `INSERT OR IGNORE INTO work_citations(source,input) SELECT r.source,trim(j.value) FROM
        (SELECT ${source} AS source,${refs} AS refs FROM ${table} `;
      const end = `) r, json_each(r.refs) j WHERE j.type='text'`;
      // The development schema already indexed the other attachments, but not
      // messages. A mention in the body alone is deliberately not a citation.
      if (
        !installed ||
        (table === "messages" && !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='attach_messages'").get())
      )
        db.exec(project + end);
      db.exec(`CREATE TRIGGER IF NOT EXISTS attach_${table} AFTER INSERT ON ${table}${when ?? ""} BEGIN
        ${project} WHERE ${id}=NEW.${id}${extra ?? ""}${end}; END;`);
    }
    db.exec("RELEASE citations");
  } catch (e) {
    db.exec("ROLLBACK TO citations; RELEASE citations");
    throw e;
  }
}
