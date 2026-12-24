import { DatabaseSync } from "node:sqlite";
import { normalize, SourceError, sourceAdapters, validText } from "./adapter.ts";
import type { Mode, Observation, Page, SourceConfig } from "./adapter.ts";

export interface ItemKey {
  source_key: string;
  event_id: string;
  revision: string;
}
export interface Item extends ItemKey {
  seq: number;
  conversation_key: string;
  occurred_at: string;
  received_at: string;
  kind: string;
  title: string;
  excerpt: string;
  actor: string | null;
  url: string | null;
  direct: number;
  eligible: number;
  policy_version: string;
}
export interface Source {
  source_key: string;
  adapter: string;
  scope_fingerprint: string;
  initial_cutoff: string;
  mode: Mode;
  policy_version: string;
  cursor: string | null;
  cursor_version: number;
  last_attempt_at: string | null;
  last_success_at: string | null;
  consecutive_errors: number;
  error_code: string | null;
  retry_at: string | null;
  poll_count: number;
}
const now = () => new Date().toISOString();
export class Inbox {
  readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path, { timeout: 5000 });
    try {
      this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
      this.transaction(() => {
        const version = this.db.prepare("PRAGMA user_version").get()!.user_version;
        if (version !== 0 && version !== 1) throw new Error("unknown_schema_version");
        if (version === 0)
          this.db.exec(`
          CREATE TABLE sources(source_key TEXT PRIMARY KEY, adapter TEXT NOT NULL, scope_fingerprint TEXT NOT NULL,
            initial_cutoff TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('off','list','direct','all')), policy_version TEXT NOT NULL,
            cursor TEXT, cursor_version INTEGER NOT NULL DEFAULT 0, last_attempt_at TEXT, last_success_at TEXT,
            consecutive_errors INTEGER NOT NULL DEFAULT 0, error_code TEXT, retry_at TEXT, poll_count INTEGER NOT NULL DEFAULT 0);
          CREATE TABLE items(seq INTEGER PRIMARY KEY, source_key TEXT NOT NULL REFERENCES sources(source_key),
            event_id TEXT NOT NULL, revision TEXT NOT NULL, conversation_key TEXT NOT NULL, occurred_at TEXT NOT NULL,
            received_at TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, excerpt TEXT NOT NULL, actor TEXT, url TEXT,
            direct INTEGER NOT NULL CHECK(direct IN (0,1)), eligible INTEGER NOT NULL CHECK(eligible IN (0,1)), policy_version TEXT NOT NULL,
            UNIQUE(source_key,event_id,revision));
          CREATE INDEX conversation ON items(source_key,conversation_key,seq);
          CREATE TABLE decisions(source_key TEXT NOT NULL, event_id TEXT NOT NULL, revision TEXT NOT NULL,
            disposition TEXT NOT NULL CHECK(disposition IN ('task','link','draft','answer','pass','ask')), note TEXT NOT NULL,
            target_ref TEXT, decided_at TEXT NOT NULL, PRIMARY KEY(source_key,event_id,revision),
            FOREIGN KEY(source_key,event_id,revision) REFERENCES items(source_key,event_id,revision));
          PRAGMA user_version=1;`);
        // Keep v1 tables/columns for compatibility with existing installations. The
        // legacy eligibility and decisions fields are retained, never populated anew.
        // Serve the newest page in display order without sorting stored messages.
        this.db.exec(`CREATE INDEX IF NOT EXISTS activity_feed ON items(occurred_at DESC,source_key,event_id,revision);
          CREATE TABLE IF NOT EXISTS review_dispositions (
          source_key TEXT NOT NULL, event_id TEXT NOT NULL, revision TEXT NOT NULL,
          disposition TEXT NOT NULL CHECK(disposition IN ('pass','consider','ask')),
          note TEXT NOT NULL, reviewed_at TEXT NOT NULL,
          PRIMARY KEY(source_key,event_id,revision),
          FOREIGN KEY(source_key,event_id,revision) REFERENCES items(source_key,event_id,revision));`);
      });
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  close() {
    this.db.close();
  }
  transaction<T>(f: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = f();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  registerSource(config: SourceConfig): Source {
    if (
      !validText(config.sourceKey, 512) ||
      !sourceAdapters.includes(config.adapter) ||
      !validText(config.scopeFingerprint, 512) ||
      !validText(config.initialCutoff, 64) ||
      !Number.isFinite(Date.parse(config.initialCutoff)) ||
      config.mode !== "list" ||
      !validText(config.policyVersion, 128)
    )
      throw new Error("invalid_config");
    return this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO sources(source_key,adapter,scope_fingerprint,initial_cutoff,mode,policy_version) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
        )
        .run(
          config.sourceKey,
          config.adapter,
          config.scopeFingerprint,
          config.initialCutoff,
          config.mode,
          config.policyVersion,
        );
      const s = this.getSource(config.sourceKey)!;
      if (
        s.adapter !== config.adapter ||
        s.scope_fingerprint !== config.scopeFingerprint ||
        s.initial_cutoff !== config.initialCutoff ||
        s.mode !== config.mode ||
        s.policy_version !== config.policyVersion
      )
        throw new Error("source_config_changed");
      return s;
    });
  }
  getSource(key: string): Source | undefined {
    return this.db.prepare("SELECT * FROM sources WHERE source_key=?").get(key) as unknown as Source | undefined;
  }
  commitPage(
    key: string,
    expectedCursorVersion: number,
    page: Page,
  ): { inserted: number; advanced: boolean; eligible: number } {
    if (
      !page ||
      !Array.isArray(page.items) ||
      page.items.length > 1000 ||
      !validText(page.nextCursor, 4096, true) ||
      typeof page.more !== "boolean"
    )
      throw new SourceError("invalid_page", true);
    const items = page.items.map(normalize);
    return this.transaction(() => {
      const s = this.getSource(key);
      if (!s || s.mode !== "list") throw new Error("source_disabled");
      if (s.cursor_version !== expectedCursorVersion) return { inserted: 0, advanced: false, eligible: 0 };
      if (page.more && s.cursor === page.nextCursor) throw new SourceError("cursor_stalled", true);
      let inserted = 0;
      const get = this.db.prepare("SELECT * FROM items WHERE source_key=? AND event_id=? AND revision=?");
      const put = this.db.prepare(
        `INSERT INTO items(source_key,event_id,revision,conversation_key,occurred_at,received_at,kind,title,excerpt,actor,url,direct,eligible,policy_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const o of items) {
        const payload = storedPayload(o);
        const old = get.get(key, o.eventId, o.revision) as unknown as Item | undefined;
        if (old) {
          assertSameRevision(old, payload);
          continue;
        }
        put.run(
          key,
          o.eventId,
          o.revision,
          payload.conversation_key,
          payload.occurred_at,
          now(),
          payload.kind,
          payload.title,
          payload.excerpt,
          payload.actor,
          payload.url,
          payload.direct,
          0,
          s.policy_version,
        );
        inserted++;
      }
      this.db
        .prepare(
          `UPDATE sources SET cursor=?,cursor_version=cursor_version+1,last_attempt_at=?,last_success_at=?,consecutive_errors=0,error_code=NULL,retry_at=NULL,poll_count=poll_count+1 WHERE source_key=?`,
        )
        .run(page.nextCursor, now(), now(), key);
      return { inserted, advanced: true, eligible: 0 };
    });
  }
  recordHealth(key: string, expectedCursorVersion: number, errorCode: string, retryAt: string | null) {
    this.db
      .prepare(
        `UPDATE sources SET last_attempt_at=?,consecutive_errors=consecutive_errors+1,error_code=?,retry_at=?,poll_count=poll_count+1 WHERE source_key=? AND cursor_version=?`,
      )
      .run(now(), errorCode, retryAt, key, expectedCursorVersion);
  }
  getConversation(sourceKey: string, conversationKey: string, limit = 100): Item[] {
    return this.db
      .prepare("SELECT * FROM items WHERE source_key=? AND conversation_key=? ORDER BY seq DESC LIMIT ?")
      .all(sourceKey, conversationKey, bounded(limit)) as unknown as Item[];
  }
  status() {
    return {
      sources: this.db
        .prepare(
          "SELECT source_key,adapter,scope_fingerprint,initial_cutoff,mode,policy_version,cursor_version,last_attempt_at,last_success_at,consecutive_errors,error_code,retry_at,poll_count FROM sources ORDER BY source_key",
        )
        .all(),
      counts: this.db
        .prepare(
          `SELECT count(*) AS total,coalesce(sum(eligible=0),0) AS passive,coalesce(sum(eligible=1 AND d.disposition IS NULL),0) AS pending,count(d.disposition) AS decided,count(r.disposition) AS reviewed, count(*)-count(r.disposition) AS unreviewed FROM items i LEFT JOIN decisions d USING(source_key,event_id,revision) LEFT JOIN review_dispositions r USING(source_key,event_id,revision)`,
        )
        .get(),
    };
  }
}
function bounded(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error("invalid_limit");
  return n;
}

// One canonical conversion of the immutable provider payload to the v1 row format.
// Identity, ingestion timestamp, and policy metadata are deliberately not payload fields.
function storedPayload(o: Observation) {
  return {
    conversation_key: o.conversationKey,
    occurred_at: o.occurredAt,
    kind: o.kind,
    title: o.title,
    excerpt: o.excerpt,
    actor: o.actor ?? null,
    url: o.url ?? null,
    direct: Number(o.direct),
  };
}

type StoredPayload = ReturnType<typeof storedPayload>;
function assertSameRevision(old: Item, payload: StoredPayload): void {
  for (const key of Object.keys(payload) as (keyof StoredPayload)[]) {
    if (old[key] !== payload[key]) throw new SourceError("revision_conflict", true);
  }
}
