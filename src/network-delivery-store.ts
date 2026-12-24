import type { DatabaseSync } from "node:sqlite";
import type { DeliverySummary } from "./core/tool-results.d.ts";

// Keep only undelivered payloads. The immutable route and receipt survive
// cancellation, expiry and acceptance, so an old key can never retarget mail.
export const deliverySchema = `
-- Slot -1 binds a retry to the same input. Other slots pin names to identities
-- even if a partial send is retried after a rename, disconnect or restart.
CREATE TABLE IF NOT EXISTS network_fanout (
  batch TEXT NOT NULL, slot INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(batch,slot)
);
CREATE TABLE IF NOT EXISTS network_known_peer (
  scope TEXT NOT NULL, host TEXT NOT NULL, peer TEXT NOT NULL, PRIMARY KEY(scope,host)
);
CREATE TABLE IF NOT EXISTS network_delivery (
  id TEXT PRIMARY KEY REFERENCES network_outbox(id),
  status TEXT NOT NULL CHECK(status IN ('queued','accepted','refused','expired','cancelled')),
  body TEXT, expires INTEGER NOT NULL, retry INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  CHECK((body IS NOT NULL) = (status='queued'))
);
CREATE INDEX IF NOT EXISTS network_due ON network_delivery(retry) WHERE status='queued';
`;

type Status = "queued" | "accepted" | "refused" | "expired" | "cancelled";
interface Route {
  peer: string;
  target: string;
  id: string;
  actor: string;
}
export interface Receipt extends Route {
  status: Status;
  expires: number;
}
const week = 7 * 24 * 60 * 60 * 1000;

export function deliveryStore(db: DatabaseSync) {
  return {
    pin(batch: string, slot: number, value?: string) {
      if (value !== undefined) db.prepare("INSERT OR IGNORE INTO network_fanout VALUES(?,?,?)").run(batch, slot, value);
      return db.prepare("SELECT value FROM network_fanout WHERE batch=? AND slot=?").get(batch, slot)?.value as
        | string
        | undefined;
    },
    localReceipt(key: string, actor: string) {
      return db.prepare("SELECT id FROM messages WHERE send_id=? AND sender_id=?").get(key, actor)?.id as
        | number
        | undefined;
    },
    remember(scope: string, host: string, peer: string) {
      db.prepare(`INSERT INTO network_known_peer VALUES (?,?,?) ON CONFLICT(scope,host)
        DO UPDATE SET peer=excluded.peer WHERE peer!=excluded.peer`).run(scope, host, peer);
    },
    aliases(scope: string, user: string, machine: string) {
      return db
        .prepare(
          `SELECT host FROM network_known_peer WHERE scope=? AND json_extract(peer,'$.user')=? AND json_extract(peer,'$.host')=?`,
        )
        .all(scope, user, machine)
        .map((row) => String(row.host));
    },
    remembered(scope: string, host?: string) {
      return db
        .prepare("SELECT peer FROM network_known_peer WHERE scope=? AND (? IS NULL OR host=?) ORDER BY host")
        .all(scope, host ?? null, host ?? null)
        .map((row) => String(row.peer));
    },
    known(scope: string, host: string) {
      return db.prepare("SELECT peer FROM network_known_peer WHERE scope=? AND host=?").get(scope, host)?.peer as
        | string
        | undefined;
    },
    reply(scope: string, actor: string, id: string, host: string) {
      const rows = db
        .prepare(`SELECT peer, actor AS target FROM network_inbox
        WHERE scope=? AND target=? AND id=? AND request=1 AND (?='' OR json_extract(peer,'$.id')=?) LIMIT 2`)
        .all(scope, actor, id, host, host) as { peer: string; target: string }[];
      if (rows.length !== 1)
        throw new Error("Only the named responder can answer a unique network request. Check host and request ID.");
      return rows[0]!;
    },
    enqueue(id: string, body: unknown) {
      db.prepare(`INSERT INTO network_delivery(id,status,body,expires,retry) VALUES (?,'queued',?,?,0)
        ON CONFLICT(id) DO UPDATE SET status='queued',body=excluded.body,retry=0 WHERE status='refused'`).run(
        id,
        JSON.stringify(body),
        Date.now() + week,
      );
    },
    receipt(scope: string, id: string) {
      return db
        .prepare(`SELECT id,actor,peer,target,status,expires FROM network_delivery JOIN network_outbox USING(id)
        WHERE scope=? AND id=?`)
        .get(scope, id) as Receipt | undefined;
    },
    payload(id: string) {
      const body = db.prepare("SELECT body FROM network_delivery WHERE id=?").get(id)?.body;
      if (typeof body !== "string") throw new Error("No queued mail.");
      return JSON.parse(body) as unknown;
    },
    done(id: string, status: Exclude<Status, "queued">) {
      db.prepare("UPDATE network_delivery SET body=NULL,status=? WHERE id=? AND status='queued'").run(status, id);
    },
    defer(id: string) {
      db.prepare(`UPDATE network_delivery SET attempts=attempts+1,retry=?+min(60000,1000 << min(attempts,6))
        WHERE id=? AND status='queued'`).run(Date.now(), id);
    },
    // Bound work by the newest receipts *before* checking the active installation.
    // Outgoing deliveries store an expiry, not an acceptance timestamp. Count
    // from enqueue time, so a late acknowledgement can't revive an old link.
    recent(scope: string) {
      return db
        .prepare(`WITH sent AS MATERIALIZED (
        SELECT id,expires,status FROM network_delivery ORDER BY rowid DESC LIMIT 128
      ), received AS MATERIALIZED (
        SELECT scope,peer,actor,target,message_id FROM network_inbox ORDER BY rowid DESC LIMIT 128
      ) SELECT peer,actor,target,expires-?2 AS at,0 AS inbound FROM sent JOIN network_outbox USING(id)
        WHERE scope=?1 AND status='accepted'
      UNION ALL SELECT peer,actor,target,unixepoch(m.created_at,'subsec')*1000,1
        FROM received JOIN messages m ON m.id=message_id WHERE scope=?1`)
        .all(scope, week) as { peer: string; actor: string; target: string; at: number; inbound: number }[];
    },
    summary(scope: string, actor: string) {
      return db
        .prepare(`SELECT count(*) FILTER (WHERE status='queued') AS queued,
        count(*) FILTER (WHERE status='expired') AS expired,
        count(*) FILTER (WHERE status='accepted') AS accepted,
        count(*) FILTER (WHERE status='cancelled') AS cancelled,
        count(*) FILTER (WHERE status='refused') AS refused,
        count(*) FILTER (WHERE status='accepted' AND request=1 AND answered_by IS NULL) AS awaitingReplies,
        min(retry) FILTER (WHERE status='queued') AS earliestRetryMs,
        min(expires) FILTER (WHERE status='queued') AS earliestExpiryMs
        FROM network_delivery JOIN network_outbox USING(id) WHERE scope=? AND actor=?`)
        .get(scope, actor) as DeliverySummary;
    },
    pending(scope: string) {
      return !!db
        .prepare(`SELECT 1 FROM network_delivery JOIN network_outbox USING(id)
        WHERE scope=? AND status='queued' LIMIT 1`)
        .get(scope);
    },
    sweep(scope: string) {
      return db
        .prepare(`UPDATE network_delivery SET body=NULL,status=CASE WHEN expires<=?1 THEN 'expired' ELSE 'cancelled' END
        WHERE status='queued' AND EXISTS (SELECT 1 FROM network_outbox o LEFT JOIN trajectories t ON t.id=o.actor
        WHERE o.id=network_delivery.id AND o.scope=?2 AND (expires<=?1 OR t.retired_at IS NOT NULL))`)
        .run(Date.now(), scope).changes;
    },
    due(scope: string, online: string[], skip: string[], now: number, count: number) {
      return db
        .prepare(`SELECT id FROM network_delivery JOIN network_outbox USING(id)
        WHERE scope=? AND status='queued' AND retry<=? AND json_extract(peer,'$.id') IN (SELECT value FROM json_each(?))
        AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY retry LIMIT ?`)
        .all(scope, now, JSON.stringify(online), JSON.stringify(skip), count) as { id: string }[];
    },
  };
}
