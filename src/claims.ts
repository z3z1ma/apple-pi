import type { DatabaseSync } from "node:sqlite";
import { checkResources, type ClaimMode, type ClaimRequest } from "./core/claim-request.ts";

const claimTable = `CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY,
  resource TEXT NOT NULL,
  task_id INTEGER REFERENCES tasks(id),
  owner_id TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  acquired_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT REFERENCES trajectories(id),
  release_reason TEXT CHECK (release_reason IN ('explicit', 'retired', 'expired', 'transferred')),
  mode TEXT NOT NULL DEFAULT 'exclusive' CHECK (mode IN ('exclusive','shared')),
  expires_at TEXT
);`;
export const claimsSchema = `${claimTable}
CREATE UNIQUE INDEX IF NOT EXISTS one_active_claim_owner ON claims(resource, coalesce(owner_id,'')) WHERE released_at IS NULL;
CREATE VIEW IF NOT EXISTS active_claims AS
  SELECT c.*, coalesce(t.name, 'human') AS owner FROM claims c LEFT JOIN trajectories t ON t.id=c.owner_id
  WHERE c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`;

// Called under the schema migration transaction, before the canonical schema is executed.
export function migrateClaims(db: DatabaseSync) {
  const columns = db.prepare("PRAGMA table_info(claims)").all();
  if (!columns.length || columns.some((c) => c.name === "mode")) return;
  db.exec(`DROP VIEW active_claims; DROP INDEX one_active_claim;
    ALTER TABLE claims RENAME TO old_claims;
    ${claimTable}
    INSERT INTO claims(id,resource,task_id,owner_id,source_entry_id,script_call_id,acquired_at,released_at,released_by,release_reason)
      SELECT id,resource,task_id,owner_id,source_entry_id,script_call_id,acquired_at,released_at,released_by,release_reason FROM old_claims;
    DROP TABLE old_claims;`);
}

interface Attribution {
  actor: string | null;
  entryId: string | null;
  callId: number | null;
}
interface Claim {
  id: number;
  resource: string;
  task_id: number | null;
  owner_id: string | null;
  owner: string;
  acquired_at: string;
  mode: ClaimMode;
  expires_at: string | null;
}
function activeClaims(db: DatabaseSync, resource: string, at = new Date().toISOString()) {
  return db
    .prepare(`SELECT c.*,coalesce(t.name,'human') AS owner FROM claims c LEFT JOIN trajectories t ON t.id=c.owner_id
    WHERE c.resource=? AND c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>?) ORDER BY c.id`)
    .all(resource, at) as unknown as Claim[];
}

// Matching holdings are idempotent. Other holdings by the same owner (mode/task mismatch)
// conflict even for shared mode: there is no implicit upgrade, downgrade or reassociation.
function blocks(claim: Claim, request: ClaimRequest, actor: string | null) {
  return claim.owner_id === actor
    ? claim.task_id !== request.task || claim.mode !== request.mode
    : claim.mode === "exclusive" || request.mode === "exclusive";
}
export function claimBlockers(db: DatabaseSync, request: ClaimRequest, actor: string | null, at?: string) {
  return request.resources.flatMap((resource) =>
    activeClaims(db, resource, at).filter((c) => blocks(c, request, actor)),
  );
}

export function claimsStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  const checkActor = (actor: string | null) => {
    if (actor !== null && !db.prepare("SELECT 1 FROM trajectories WHERE id=? AND retired_at IS NULL").get(actor))
      throw new Error("The trajectory is retired or unknown.");
  };
  const checkTask = (task: number | null) => {
    if (task !== null && !db.prepare("SELECT 1 FROM tasks WHERE id=?").get(task)) throw new Error(`No task ${task}.`);
  };
  const activeClaim = (resource: string) => activeClaims(db, resource)[0] ?? null;
  const expireClaims = (now = Date.now()) =>
    db
      .prepare(
        "UPDATE claims SET released_at=expires_at,release_reason='expired' WHERE released_at IS NULL AND expires_at<=?",
      )
      .run(new Date(now).toISOString()).changes;
  function insert(
    resource: string,
    task: number | null,
    mode: ClaimMode,
    by: Attribution,
    at: string,
    expires: string | null,
  ) {
    const result = db
      .prepare(
        "INSERT INTO claims(resource,task_id,owner_id,source_entry_id,script_call_id,acquired_at,mode,expires_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(resource, task, by.actor, by.entryId, by.callId, at, mode, expires);
    return db
      .prepare(
        "SELECT c.*,coalesce(t.name,'human') AS owner FROM claims c LEFT JOIN trajectories t ON t.id=c.owner_id WHERE c.id=?",
      )
      .get(result.lastInsertRowid) as unknown as Claim;
  }
  function acquireClaims(request: ClaimRequest, by: Attribution, leaseMs?: number) {
    checkResources(request.resources);
    if (leaseMs !== undefined && (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 2_147_483_647))
      throw new Error("lease_ms must be 1–2147483647 milliseconds.");
    return transaction(() => {
      checkActor(by.actor);
      checkTask(request.task);
      const now = Date.now();
      expireClaims(now);
      const at = new Date(now).toISOString();
      const blockers = claimBlockers(db, request, by.actor, at);
      if (blockers.length) return { acquired: false, claims: [] as Claim[], blockers };
      const claims = request.resources.map(
        (r) =>
          activeClaims(db, r, at).find((c) => c.owner_id === by.actor) ??
          insert(
            r,
            request.task,
            request.mode,
            by,
            at,
            leaseMs === undefined ? null : new Date(now + leaseMs).toISOString(),
          ),
      );
      return { acquired: true, claims, blockers };
    });
  }
  function releaseClaims(resources: string[], actor: string | null) {
    checkResources(resources);
    return transaction(() => {
      checkActor(actor);
      const now = Date.now();
      expireClaims(now);
      const at = new Date(now).toISOString();
      const held = resources.flatMap((r) => activeClaims(db, r, at));
      const mine = actor === null ? held : held.filter((c) => c.owner_id === actor);
      for (const c of mine)
        db.prepare("UPDATE claims SET released_at=?,released_by=?,release_reason='explicit' WHERE id=?").run(
          at,
          actor,
          c.id,
        );
      return { released: mine.length > 0, claims: mine, blockers: held.filter((c) => !mine.includes(c)) };
    });
  }
  function transferClaim(resource: string, target: string | null, by: Attribution) {
    return transaction(() => {
      checkActor(by.actor);
      checkActor(target);
      const now = Date.now();
      expireClaims(now);
      const at = new Date(now).toISOString();
      const held = activeClaims(db, resource, at);
      const before = held.find((c) => c.owner_id === by.actor);
      if (!before || target === by.actor || held.some((c) => c.owner_id === target))
        return { transferred: false, claim: before ?? null };
      db.prepare("UPDATE claims SET released_at=?,released_by=?,release_reason='transferred' WHERE id=?").run(
        at,
        by.actor,
        before.id,
      );
      return {
        transferred: true,
        claim: insert(resource, before.task_id, before.mode, { ...by, actor: target }, at, before.expires_at),
      };
    });
  }
  return {
    activeClaim,
    acquireClaims,
    releaseClaims,
    transferClaim,
    expireClaims,
    nextClaimExpiry: () => {
      const value = db.prepare("SELECT min(expires_at) AS at FROM claims WHERE released_at IS NULL").get()?.at;
      return value ? Date.parse(String(value)) : Infinity;
    },
    taskClaims(task: number) {
      checkTask(task);
      return db
        .prepare("SELECT * FROM active_claims WHERE task_id=? ORDER BY resource,id")
        .all(task) as unknown as Claim[];
    },
    acquireClaim(resource: string, task: number | null, by: Attribution) {
      const result = acquireClaims({ resources: [resource], task, mode: "exclusive" }, by);
      return { acquired: result.acquired, claim: (result.claims[0] ?? result.blockers[0])! };
    },
    releaseClaim(resource: string, actor: string | null) {
      const result = releaseClaims([resource], actor);
      return { released: result.released, claim: result.claims[0] ?? result.blockers[0] ?? null };
    },
    releaseRetiredClaims(ids: string[], at: string) {
      expireClaims(Date.parse(at));
      db.prepare(
        "UPDATE claims SET released_at=?,release_reason='retired' WHERE released_at IS NULL AND owner_id IN (SELECT value FROM json_each(?))",
      ).run(at, JSON.stringify(ids));
    },
  };
}
