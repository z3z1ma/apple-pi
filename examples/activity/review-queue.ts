// Review-only ledger. No provider access, host effects, acquisition or active decision changes.
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { Inbox, type Item, type ItemKey } from "./inbox.ts";
import { validText } from "./adapter.ts";

export interface ReviewDisposition {
  disposition: "pass" | "consider" | "ask";
  note: string;
}
export interface ReviewRecord extends ItemKey, ReviewDisposition {
  reviewed_at: string;
}

/** Caller owns the Inbox connection. A review acknowledges exactly one immutable
 * revision, irrespective of its acquisition eligibility or active disposition. */
export class ReviewQueue {
  readonly inbox: Inbox;
  constructor(inbox: Inbox) {
    this.inbox = inbox;
  }
  listUnreviewed({
    limit = 100,
    sourceKey,
    after = 0,
  }: { limit?: number; sourceKey?: string; after?: number } = {}): Item[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("invalid_limit");
    if (!Number.isSafeInteger(after) || after < 0) throw new Error("invalid_after");
    const source = reviewSourceFilter(sourceKey);
    return this.inbox.db
      .prepare(`SELECT i.* FROM items i WHERE seq>? AND (? IS NULL OR i.source_key=?)
      AND NOT EXISTS(SELECT 1 FROM review_dispositions r WHERE r.source_key=i.source_key AND r.event_id=i.event_id AND r.revision=i.revision)
      ORDER BY seq LIMIT ?`)
      .all(after, source, source, limit) as unknown as Item[];
  }
  getReview(key: ItemKey): ReviewRecord | undefined {
    return this.inbox.db
      .prepare("SELECT * FROM review_dispositions WHERE source_key=? AND event_id=? AND revision=?")
      .get(key.source_key, key.event_id, key.revision) as unknown as ReviewRecord | undefined;
  }
  recordReview(key: ItemKey, review: ReviewDisposition): boolean {
    if (
      !key ||
      !validText(key.source_key, 512) ||
      !validText(key.event_id, 512) ||
      !validText(key.revision, 512) ||
      !review ||
      !["pass", "consider", "ask"].includes(review.disposition) ||
      !validText(review.note, 8192) ||
      !review.note.trim() ||
      Object.keys(review).some((k) => k !== "disposition" && k !== "note")
    )
      throw new Error("invalid_review");
    return this.inbox.transaction(() => {
      const args = [key.source_key, key.event_id, key.revision] as const;
      const old = this.getReview(key);
      if (old) {
        if (old.disposition !== review.disposition || old.note !== review.note) throw new Error("review_conflict");
        return false;
      }
      if (!this.inbox.db.prepare("SELECT 1 FROM items WHERE source_key=? AND event_id=? AND revision=?").get(...args))
        throw new Error("unknown_item");
      this.inbox.db
        .prepare("INSERT INTO review_dispositions VALUES(?,?,?,?,?,?)")
        .run(...args, review.disposition, review.note, new Date().toISOString());
      return true;
    });
  }
}

function reviewSourceFilter(sourceKey: string | undefined): string | null {
  if (sourceKey === undefined) return null;
  if (!validText(sourceKey, 512)) throw new Error("invalid_source");
  return sourceKey;
}

function recordFromCommand(queue: ReviewQueue, raw: string | undefined): void {
  // Missing input was also invalid before JSON parsing; use the canonical review error.
  if (raw === undefined) throw new Error("invalid_review");
  const input = JSON.parse(raw);
  if (
    !input ||
    typeof input !== "object" ||
    Object.keys(input).some((k) => !["source_key", "event_id", "revision", "disposition", "note"].includes(k))
  )
    throw new Error("invalid_review");
  const { source_key, event_id, revision, disposition, note } = input;
  console.log(
    JSON.stringify({ inserted: queue.recordReview({ source_key, event_id, revision }, { disposition, note }) }),
  );
}

function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return 100;
  if (!/^\d+$/.test(raw)) throw new Error("invalid_limit");
  return Number(raw);
}

function main() {
  const [path, command, raw, ...extra] = process.argv.slice(2);
  if (!path || !isAbsolute(path) || !existsSync(path) || extra.length || (command !== "list" && command !== "record"))
    throw new Error("invalid_review_command");
  process.umask(0o077);
  const inbox = new Inbox(path);
  try {
    const queue = new ReviewQueue(inbox);
    if (command === "list") {
      console.log(JSON.stringify(queue.listUnreviewed({ limit: parseLimit(raw) })));
    } else {
      recordFromCommand(queue, raw);
    }
  } finally {
    inbox.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch {
    console.error("review_queue_failed");
    process.exitCode = 1;
  }
}
