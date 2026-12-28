import { previewReferenceRules } from "./reference-rule-store.ts";
import { DatabaseSync } from "node:sqlite";
import { fallbackHeaders } from "./record-headers.ts";
import { statsProjectionsSchema } from "./report-projections.ts";
import { inspectionReports } from "./inspection-reports.ts";
import { usageHistory } from "./usage-history.ts";

const reports = { ...inspectionReports, usage: usageHistory, previewReferenceRules };
export type ReportName = keyof typeof reports;
export type ReportArgs<K extends ReportName> =
  Parameters<(typeof reports)[K]> extends [DatabaseSync, ...infer A] ? A : never;
export type ReportResult<K extends ReportName> = ReturnType<(typeof reports)[K]>;

// Fixed, synchronous reports only. Keep their read transactions separate from the authorized
// connection used for arbitrary SQL. All statements in one report see the same WAL snapshot.
export function openReports(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  fallbackHeaders(db);
  // Like missing headers, an older parent may not have installed the new views yet.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='trajectory_stats'").get())
    db.exec(statsProjectionsSchema.replaceAll("CREATE VIEW", "CREATE TEMP VIEW"));
  return (name: ReportName, args: unknown[]) => {
    if (!Object.hasOwn(reports, name)) throw new Error("Unknown report.");
    const run = reports[name] as (db: DatabaseSync, ...args: unknown[]) => unknown;
    db.exec("BEGIN");
    try {
      return run(db, ...args);
    } finally {
      db.exec("ROLLBACK");
    }
  };
}
