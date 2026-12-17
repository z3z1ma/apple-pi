import { getCurrentSystemMessage } from "@earendil-works/pi-ai/utils/transcript";
import type { SystemMessage } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { DatabaseSync } from "node:sqlite";
import { ranges, sessionRows } from "./transcript-read.ts";

// Disposable, versioned separately from the transcript. Old workspaces need no
// startup scan. Ordinary inserts are append-only; invalidate on exceptional
// repairs, including an insertion into a sequence gap before a later fork cut.
export function installSystemStates(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS sdk_system_v1 (
    trajectory_id TEXT NOT NULL, seq INTEGER NOT NULL, entry TEXT NOT NULL,
    PRIMARY KEY (trajectory_id, seq)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS sdk_system_update AFTER UPDATE ON entries
    WHEN old.role='system' OR new.role='system' BEGIN DELETE FROM sdk_system_v1; END;
  CREATE TRIGGER IF NOT EXISTS sdk_system_delete AFTER DELETE ON entries
    WHEN old.role='system' BEGIN DELETE FROM sdk_system_v1; END;
  CREATE TRIGGER IF NOT EXISTS sdk_system_repair AFTER INSERT ON entries
    WHEN new.role='system' AND EXISTS (SELECT 1 FROM entries
      WHERE trajectory_id=new.trajectory_id AND seq>new.seq)
    BEGIN DELETE FROM sdk_system_v1; END;`);
}

type State = { seq: number; entry: Extract<SessionEntry, { type: "message" }> & { message: SystemMessage } };

// Pi diffs the next declaration against the SDK branch, not context.json.
// The SDK's resolved message is itself a valid prefix: it preserves the first
// timestamp, appended text, section order and the current tool declarations.
export function systemStates(db: DatabaseSync) {
  const latest = db.prepare(`SELECT seq, entry FROM sdk_system_v1
    WHERE trajectory_id=? AND seq<=? ORDER BY seq DESC LIMIT 1`);
  const save = db.prepare("INSERT OR IGNORE INTO sdk_system_v1 VALUES (?,?,?)");
  function prefix(id: string, through: number): State | undefined {
    for (const { ancestor_id, last_seq } of ranges(db, id).reverse()) {
      const row = latest.get(ancestor_id, Math.min(last_seq, through));
      if (row) return { seq: Number(row.seq), entry: JSON.parse(String(row.entry)) };
    }
    return undefined;
  }
  // Materialize in the same transaction as a system append. Older writers may
  // not have saved a prefix; lazily replay only missing patches at first use.
  return function systemState(id: string, through = Number.MAX_SAFE_INTEGER) {
    let state = prefix(id, through);
    let owner: string | undefined;
    for (const row of sessionRows(db, id, "system", state?.seq ?? -1, through)) {
      const { seq, entry } = row;
      if (entry.type !== "message" || entry.message.role !== "system") continue;
      const message = getCurrentSystemMessage(state ? [state.entry.message, entry.message] : [entry.message])!;
      state = { seq, entry: { ...entry, message } };
      owner = row.owner;
    }
    if (state && owner) save.run(owner, state.seq, JSON.stringify(state.entry));
    return state;
  };
}
