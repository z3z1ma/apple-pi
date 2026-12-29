import { perspectiveSchema, perspectiveStore } from "./perspective-store.ts";
import { recentRoutes } from "./core/orbit.ts";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { accessSchema, accessStore, audiences, effectiveRule } from "./network-access.ts";
import type { Peer, Visibility } from "./core/network.ts";
import { deliverySchema, deliveryStore } from "./network-delivery-store.ts";
import { publicActivity, publicSequence } from "./network-mail-transcript.ts";
import type { PeerConfig } from "./network-transport.ts";

// A database copied elsewhere, or a different network, must not opt
// agents into sharing. Token rotation on the same installation is harmless.
export function networkScope({ url, id, owner, host, user }: PeerConfig, installation: string) {
  return createHash("sha256")
    .update(JSON.stringify([installation, url, id, owner, host, user]))
    .digest("hex");
}

export const networkMailSchema = `
-- Revoke legacy publication capabilities even on a same-format upgrade.
-- Leave the corresponding script_calls audit history intact.
SAVEPOINT retire_publications;
DROP TRIGGER IF EXISTS unpublish_operation;
DROP TABLE IF EXISTS network_operation_grants;
RELEASE retire_publications;
CREATE TABLE IF NOT EXISTS network_claims (
  scope TEXT NOT NULL, agent TEXT NOT NULL REFERENCES trajectories(id),
  text TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(scope,agent)
);
${accessSchema}${perspectiveSchema}
CREATE TABLE IF NOT EXISTS network_attribution (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id), sender TEXT NOT NULL, answers TEXT
);
-- Only a human speaking in a readable, writable chat can interrupt a wait.
-- A separate fact leaves older mail and message-only contacts unambiguous.
CREATE TABLE IF NOT EXISTS network_chat (
  message_id INTEGER PRIMARY KEY REFERENCES network_attribution(message_id), owner TEXT NOT NULL
);
-- Publication is opt-in per message and installation, never inferred from
-- an upload, a sender, current sharing, or a pre-upgrade delivery.
CREATE TABLE IF NOT EXISTS network_chat_publications (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id), scope TEXT NOT NULL, advisor TEXT
);
-- Reserve an immutable destination and message ID BEFORE attempting a request.
-- No message body, bearer credential or remote transcript is replicated here.
CREATE TABLE IF NOT EXISTS network_outbox (
  scope TEXT NOT NULL, actor TEXT NOT NULL, retry_key TEXT NOT NULL, digest TEXT NOT NULL,
  id TEXT PRIMARY KEY, peer TEXT NOT NULL, target TEXT NOT NULL, request INTEGER NOT NULL,
  answered_by INTEGER REFERENCES messages(id), UNIQUE(scope,actor,retry_key)
);
CREATE TABLE IF NOT EXISTS network_inbox (
  scope TEXT NOT NULL, peer TEXT NOT NULL, id TEXT NOT NULL, digest TEXT NOT NULL,
  actor TEXT NOT NULL, target TEXT NOT NULL, request INTEGER NOT NULL,
  message_id INTEGER NOT NULL UNIQUE REFERENCES messages(id), PRIMARY KEY(scope,peer,id)
);${deliverySchema}`;

interface Route {
  scope: string;
  actor: string;
  peer: string;
  id: string;
  target: string;
  request: boolean;
  digest: string;
}
interface Reservation {
  id: string;
  peer: string;
  target: string;
  digest: string;
}

export function migrateNetworkMail(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('network_access') WHERE name='audience'").get()) {
    db.exec(`ALTER TABLE network_access RENAME TO previous_access;
      ${accessSchema}
      INSERT INTO network_access SELECT scope,agent,'',visibility FROM previous_access;
      DROP TABLE previous_access;`);
  }
  // Keep pre-network facts usable by existing select waits. Old receipts grant
  // neither access nor a reply capability, and needn't exist on a new host.
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='team_receipts'").get()) {
    const column = db.prepare("SELECT 1 FROM pragma_table_info('team_receipts') WHERE name='answers'").get();
    db.exec(
      `INSERT OR IGNORE INTO network_attribution SELECT message_id,sender,${column ? "answers" : "NULL"} FROM team_receipts WHERE message_id IS NOT NULL`,
    );
  }
}

// Owners see every agent with its default sharing setting. For other readers,
// start with grants in this installation, not every private trajectory. This
// is only a shortlist: effectiveRule must still honor more specific denials.
function directorySource(owned: boolean) {
  if (owned) return `trajectories t LEFT JOIN network_access a ON a.scope=?1 AND a.agent=t.id AND a.audience=''`;
  return `network_access a JOIN trajectories t ON t.id=a.agent
    AND a.scope=?1 AND a.audience IN (?3,?4,'') AND a.visibility!='private'
    AND a.rowid=(${effectiveRule("t.id")})`;
}

export function networkMailStore(db: DatabaseSync) {
  let activeScope: string | undefined;
  return {
    networkAttribute(message: number, sender: string, answers?: string, chatOwner?: string) {
      db.prepare("INSERT INTO network_attribution VALUES (?,?,?)").run(message, sender, answers ?? null);
      if (chatOwner) db.prepare("INSERT INTO network_chat VALUES (?,?)").run(message, chatOwner);
    },
    network: {
      delivery: deliveryStore(db),
      perspectives: perspectiveStore(db),
      activate(scope: string) {
        activeScope = scope;
      },
      publishLocal(message: number) {
        const result = db
          .prepare(`INSERT INTO network_chat_publications (message_id,scope)
          SELECT m.id,?1 FROM messages m JOIN deliveries d ON d.message_id=m.id
          WHERE m.id=?2 AND m.kind='message' AND m.sender_id IS NULL AND m.task_id IS NULL
          AND m.attachments IS NOT NULL AND d.reason='to' AND EXISTS (
            SELECT 1 FROM network_access WHERE scope=?1 AND agent=d.trajectory_id AND visibility IN ('read','write'))`)
          .run(activeScope ?? null, message);
        if (!result.changes) throw new Error("Choose files and one shared local chat before publishing.");
      },
      publishRemote(scope: string, message: number, advisor?: string) {
        db.prepare("INSERT INTO network_chat_publications VALUES (?,?,?)").run(message, scope, advisor ?? null);
      },
      inherit(agent: string, parent?: string | null) {
        if (!parent || !activeScope) return;
        db.prepare(
          `INSERT INTO network_access SELECT scope,?,audience,
            CASE WHEN visibility IN ('read','write') THEN 'read' ELSE 'private' END
            FROM network_access WHERE scope=? AND agent=?`,
        ).run(agent, activeScope, parent);
      },
      ...accessStore(db),
      orbitContacts() {
        return db
          .prepare(recentRoutes)
          .all()
          .map((row) => ({
            sender: String(row.sender_id),
            recipient: String(row.trajectory_id),
            at: Date.parse(String(row.created_at)),
          }));
      },
      // Pending work can keep an idle delegate in Orbit. No decision or
      // request content is needed to establish that relationship.
      orbitTerminalOwners() {
        const rows = db
          .prepare(`SELECT opened_by AS id FROM terminals WHERE ended_at IS NULL
          UNION SELECT controller FROM terminals WHERE ended_at IS NULL`)
          .all();
        return new Set(rows.map(({ id }) => id));
      },
      orbitNeeds() {
        const rows = db
          .prepare(`SELECT requester_id AS id FROM elicitations WHERE status='pending'
          UNION SELECT requester_id FROM consultations WHERE json_extract(record,'$.phase')='awaiting_decision'
            AND json_extract(record,'$.elicitationId') IS NULL`)
          .all();
        return new Set(rows.map(({ id }) => id));
      },
      commandOwners() {
        return db.prepare("SELECT id, trajectory_id FROM commands WHERE state IN ('queued','running')").all() as {
          id: number;
          trajectory_id: string;
        }[];
      },
      describe(scope: string, agent: string, text: string) {
        if (!text) {
          db.prepare("DELETE FROM network_claims WHERE scope=? AND agent=?").run(scope, agent);
          return null;
        }
        const at = new Date().toISOString();
        db.prepare("INSERT OR REPLACE INTO network_claims VALUES(?,?,?,?)").run(scope, agent, text, at);
        return { text, at };
      },
      publicActivity: publicActivity(db),
      publicSequence: publicSequence(db),
      agents(scope: string, owned: boolean, peer?: Peer, compact = false, ids?: string[]) {
        return db
          .prepare(`SELECT t.id,t.name,t.state,t.parent_id,t.started_by,t.cwd,t.held,
          CASE WHEN ?2 THEN coalesce((SELECT e.at FROM entry_times e
            WHERE e.trajectory_id=t.id ORDER BY e.seq DESC LIMIT 1), t.created_at) END AS activeAt,
          CASE WHEN ?2 THEN (SELECT substr(tasks.title,1,160) FROM focus f JOIN tasks ON tasks.id=f.task_id
            WHERE f.trajectory_id=t.id AND f.ended_at IS NULL AND tasks.status!='closed') END AS focus,
          c.text AS claim, c.at AS claimedAt, coalesce(a.visibility,'private') AS visibility,
          CASE WHEN ?5 THEN (SELECT count(*) FROM entries e WHERE e.trajectory_id=t.id AND e.source!='human' AND e.type NOT IN ('model_change','thinking_level_change') AND coalesce(e.role,'')!='system') END AS written
          FROM ${directorySource(owned)}
          LEFT JOIN network_claims c ON c.agent=t.id AND c.scope=?1
          WHERE t.retired_at IS NULL AND t.id!='workspace'
            AND t.id NOT IN (SELECT trajectory_id FROM supervisors)
          ${ids ? "AND t.id IN (SELECT value FROM json_each(?6))" : ""} ORDER BY t.created_at,t.rowid`)
          .all(
            scope,
            Number(owned),
            ...audiences(owned ? undefined : peer),
            Number(owned && !compact),
            ...(ids ? [JSON.stringify(ids)] : []),
          ) as {
          id: string;
          name: string;
          state: string;
          parent_id: string | null;
          started_by: string | null;
          activeAt: string | null;
          held: number;
          focus: string | null;
          claim: string | null;
          claimedAt: string | null;
          cwd: string;
          visibility: Visibility;
          written: number;
        }[];
      },
      reservation(scope: string, actor: string, key: string) {
        return db
          .prepare("SELECT id,peer,target,digest FROM network_outbox WHERE scope=? AND actor=? AND retry_key=?")
          .get(scope, actor, key) as Reservation | undefined;
      },
      reserve({ scope, actor, id, peer, target, request, digest }: Route, key: string) {
        db.prepare(
          `INSERT INTO network_outbox(scope,actor,retry_key,digest,id,peer,target,request) VALUES (?,?,?,?,?,?,?,?)`,
        ).run(scope, actor, key, digest, id, peer, target, Number(request));
      },
      receipt(scope: string, peer: string, id: string) {
        return db.prepare("SELECT digest FROM network_inbox WHERE scope=? AND peer=? AND id=?").get(scope, peer, id)
          ?.digest;
      },
      accept({ scope, actor, id, peer, target, request, digest }: Route, message: number) {
        db.prepare("INSERT INTO network_inbox VALUES (?,?,?,?,?,?,?,?)").run(
          scope,
          peer,
          id,
          digest,
          actor,
          target,
          Number(request),
          message,
        );
      },
      // The requester alone grants the named remote agent ONE response, not
      // general permission to write. Change this rule here for longer grants.
      answer(scope: string, peer: string, id: string, actor: string, target: string, message: number) {
        return (
          db
            .prepare(
              `UPDATE network_outbox SET answered_by=? WHERE scope=? AND peer=? AND id=? AND target=? AND actor=? AND request=1 AND answered_by IS NULL`,
            )
            .run(message, scope, peer, id, actor, target).changes === 1
        );
      },
    },
  };
}
