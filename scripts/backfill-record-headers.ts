// Optional: after the upgraded host has opened the database and stopped cleanly,
// node scripts/backfill-record-headers.ts /path/to/workspace.db
// Safe to interrupt between batches and rerun. Never creates or migrates a workspace.
import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { backfillRecordHeaders } from "../src/record-headers.ts";

const path = process.argv[2];
if (!path || !statSync(path).isFile()) throw new Error("Expected the path to an existing workspace.db");
const db = new DatabaseSync(path);
try {
  console.log(backfillRecordHeaders(db));
} finally {
  db.close();
}
