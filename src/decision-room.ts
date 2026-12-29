import { maxReferenceLength } from "./core/revision.ts";
import { consultationLink } from "./decision-history.ts";
import { checkDecisionRefs } from "./revision-guards.ts";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { Value } from "typebox/value";
import {
  presentationSchema,
  validateElicitationSpec,
  validateElicitationAnswer,
  type ElicitationSpec,
} from "./core/elicitation.ts";
import type { DecisionAuthor, DecisionContribution, DecisionInvitation, DecisionRoom } from "./core/decision-room.ts";

// Keep the current spec on the original row for existing reads, waits and history. The immutable
// ledger starts at revision one even for older hosts' decisions, with no inferred human identity.
export function installDecisionRoom(db: DatabaseSync) {
  if (
    !db
      .prepare("PRAGMA table_info(elicitations)")
      .all()
      .some((c) => c.name === "revision")
  )
    db.exec("ALTER TABLE elicitations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)");
  // "human" is a valid roster ID. Use a non-addressable sentinel for legacy forms without an agent
  // requester; neither the recipient nor the eventual signer is evidence of who asked the question.
  const initial = `INSERT INTO decision_revisions(decision_id,revision,created_at,author,spec)
    SELECT e.id,1,e.created_at,
      CASE WHEN t.id IS NULL THEN json_object('kind','person','id','(anonymous)','name','Human (unattributed)')
        ELSE json_object('kind','agent','id',t.id,'name',t.name) END,e.spec
    FROM elicitations e LEFT JOIN trajectories t ON t.id=e.requester_id`;
  db.exec(`
    CREATE TABLE IF NOT EXISTS decision_revisions (
      decision_id INTEGER NOT NULL REFERENCES elicitations(id), revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, author TEXT NOT NULL CHECK(json_valid(author)),
      spec TEXT NOT NULL CHECK(json_valid(spec)), reason TEXT,
      PRIMARY KEY(decision_id,revision)
    );
    CREATE TRIGGER IF NOT EXISTS initial_decision_revision AFTER INSERT ON elicitations BEGIN
      ${initial} WHERE e.id=new.id;
    END;
    ${initial} WHERE NOT EXISTS (SELECT 1 FROM decision_revisions r WHERE r.decision_id=e.id);
    CREATE TABLE IF NOT EXISTS decision_contributions (
      id INTEGER PRIMARY KEY, decision_id INTEGER NOT NULL, revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, author TEXT NOT NULL CHECK(json_valid(author)), body TEXT NOT NULL,
      refs TEXT NOT NULL CHECK(json_valid(refs)), answer TEXT CHECK(answer IS NULL OR json_valid(answer)),
      visual TEXT CHECK(visual IS NULL OR json_valid(visual)), reply_to INTEGER REFERENCES decision_contributions(id),
      FOREIGN KEY(decision_id,revision) REFERENCES decision_revisions(decision_id,revision)
    );
    CREATE INDEX IF NOT EXISTS decision_contributions_by_room ON decision_contributions(decision_id,id);
    -- A durable retry receipt also marks which advice was published to this network.
    CREATE TABLE IF NOT EXISTS network_decision_advice (
      scope TEXT NOT NULL, peer TEXT NOT NULL, retry_key TEXT NOT NULL, digest TEXT NOT NULL,
      contribution INTEGER NOT NULL UNIQUE REFERENCES decision_contributions(id), PRIMARY KEY(scope,peer,retry_key)
    );
    CREATE TABLE IF NOT EXISTS network_decision_context (
      contribution INTEGER PRIMARY KEY REFERENCES network_decision_advice(contribution),
      advisor TEXT, attachments TEXT CHECK(attachments IS NULL OR json_valid(attachments))
    );
    CREATE TABLE IF NOT EXISTS decision_invitations (
      id INTEGER PRIMARY KEY, decision_id INTEGER NOT NULL, revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, author TEXT NOT NULL CHECK(json_valid(author)), body TEXT NOT NULL,
      recipient TEXT NOT NULL CHECK(json_valid(recipient)), after_contribution INTEGER NOT NULL,
      FOREIGN KEY(decision_id,revision) REFERENCES decision_revisions(decision_id,revision)
    );
    CREATE INDEX IF NOT EXISTS decision_invitations_by_room ON decision_invitations(decision_id,id);
  `);
  // Creating and revising already tick the history epoch via elicitations.
  for (const table of ["decision_contributions", "decision_invitations"])
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_insert AFTER INSERT ON ${table} BEGIN
      UPDATE decision_history_epoch SET revision=revision+1;
    END;`);
}

export function checkDecisionRevision(actual: unknown, expected: number) {
  if (actual !== expected)
    throw new Error(`Stale decision revision. Review the current revision (${actual}) before continuing.`);
}

function snapshot({ kind, id, name }: DecisionAuthor) {
  return JSON.stringify({ kind, id, name });
}

type Row = Record<string, SQLOutputValue>;
function entry(row: Row) {
  return {
    id: Number(row.id),
    revision: Number(row.revision),
    createdAt: String(row.created_at),
    author: JSON.parse(String(row.author)) as DecisionAuthor,
    body: String(row.body),
  };
}
const contributions = `SELECT c.*,x.advisor,x.attachments,n.scope,n.digest FROM decision_contributions c
  LEFT JOIN network_decision_advice n ON n.contribution=c.id
  LEFT JOIN network_decision_context x ON x.contribution=c.id`;
function contribution(row: Row): DecisionContribution {
  return {
    ...entry(row),
    refs: JSON.parse(String(row.refs)),
    ...(row.answer ? { answer: JSON.parse(String(row.answer)) } : {}),
    ...(row.visual ? { visual: JSON.parse(String(row.visual)) } : {}),
    ...(row.advisor ? { advisor: String(row.advisor) } : {}),
    ...(row.attachments ? { attachments: JSON.parse(String(row.attachments)) } : {}),
    ...(row.reply_to ? { replyTo: Number(row.reply_to) } : {}),
  };
}
function invitation(row: Row): DecisionInvitation {
  return { ...entry(row), to: JSON.parse(String(row.recipient)) };
}

function checkText(text: string, field: string, max = 12000) {
  if (typeof text !== "string" || !text.trim() || text.length > max)
    throw new Error(`Decision ${field} must be nonblank and at most ${max} characters.`);
}

type Advice = Pick<DecisionContribution, "body" | "answer" | "visual" | "replyTo"> & { refs?: string[] };
function validPresentation(visual: unknown) {
  return Value.Check(presentationSchema, visual) && visual.title.trim() && visual.html.trim();
}
function validateAdvice(spec: ElicitationSpec, { body, refs = [], answer, visual }: Advice) {
  checkText(body, "contribution");
  if (!Array.isArray(refs) || refs.length > 32) throw new Error("Use at most 32 contribution references.");
  for (const ref of refs) checkText(ref, "reference", maxReferenceLength);
  if (answer !== undefined) {
    validateElicitationAnswer(spec, answer, true);
    if (!Object.keys(answer).length) throw new Error("A proposed answer must include at least one field.");
  }
  if (visual !== undefined && !validPresentation(visual)) throw new Error("Invalid contribution presentation.");
}

export function decisionRoomStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  function pending(id: number, revision: number) {
    const row = db.prepare("SELECT status,revision,spec,requester_id FROM elicitations WHERE id=?").get(id);
    if (!row) throw new Error(`No decision ${id}.`);
    if (row.status !== "pending") throw new Error(`Decision ${id} is already ${row.status}.`);
    checkDecisionRevision(row.revision, revision);
    if (
      db
        .prepare(`SELECT 1 FROM consultations c JOIN elicitations e ON ${consultationLink("e.id")} WHERE e.id=?`)
        .get(id)
    )
      throw new Error("Cannot change a legacy consultation form.");
    return row;
  }
  return {
    // Never project local advice, invitations, owner feedback or a final answer into a shared chat.
    // A settled question stays visible only if this revision already had public participation.
    *shared(scope: string, agent: string) {
      // Sort only narrow keys. The caller can stop at its wire budget before loading further specs.
      const get = db.prepare("SELECT spec,status,revision,created_at,source_seq FROM elicitations WHERE id=?");
      const rows = db
        .prepare(`SELECT e.id FROM elicitations e WHERE requester_id=?
          AND NOT EXISTS (SELECT 1 FROM consultations c WHERE ${consultationLink("e.id")})
          AND (status='pending' OR EXISTS (SELECT 1 FROM decision_contributions c
            JOIN network_decision_advice n ON n.contribution=c.id
            WHERE c.decision_id=e.id AND c.revision=e.revision AND n.scope=?))
        ORDER BY (status='pending') DESC,e.id DESC LIMIT 1024`)
        .iterate(agent, scope);
      for (const { id } of rows) {
        const r = get.get(id!)!;
        yield {
          id: Number(id),
          spec: JSON.parse(String(r.spec)) as ElicitationSpec,
          status: r.status as "pending" | "answered" | "cancelled",
          revision: Number(r.revision),
          createdAt: String(r.created_at),
          seq: r.source_seq as number | null,
        };
      }
    },
    *sharedContributions(scope: string, id: number, revision: number) {
      const rows = db
        .prepare(`${contributions}
        WHERE c.decision_id=? AND c.revision=? AND n.scope=? ORDER BY c.id DESC LIMIT 101`)
        .iterate(id, revision, scope);
      for (const row of rows) yield contribution(row);
    },
    sharedContribution(scope: string, agent: string, id: number) {
      const row = db
        .prepare(`${contributions}
        JOIN elicitations e ON e.id=c.decision_id AND e.revision=c.revision
        WHERE n.scope=? AND e.requester_id=? AND c.id=?`)
        .get(scope, agent, id);
      return row && contribution(row);
    },
    publish(scope: string, peer: string, key: string, digest: string, write: () => DecisionContribution) {
      return transaction(() => {
        const prior = db
          .prepare(`${contributions} WHERE n.scope=? AND n.peer=? AND n.retry_key=?`)
          .get(scope, peer, key);
        if (prior) {
          if (prior.digest !== digest) throw new Error("This key was used with different advice.");
          return contribution(prior);
        }
        const entry = write();
        db.prepare("INSERT INTO network_decision_advice VALUES(?,?,?,?,?)").run(scope, peer, key, digest, entry.id);
        if (entry.attachments || entry.advisor)
          db.prepare("INSERT INTO network_decision_context VALUES(?,?,?)").run(
            entry.id,
            entry.advisor ?? null,
            entry.attachments ? JSON.stringify(entry.attachments) : null,
          );
        return entry;
      });
    },
    get(id: number, scope?: string): DecisionRoom {
      const revisions = db.prepare("SELECT * FROM decision_revisions WHERE decision_id=? ORDER BY revision").all(id);
      if (!revisions.length) throw new Error(`No decision ${id}.`);
      return {
        revisions: revisions.map((r) => ({
          revision: Number(r.revision),
          createdAt: String(r.created_at),
          author: JSON.parse(String(r.author)),
          spec: JSON.parse(String(r.spec)),
          ...(r.reason ? { reason: String(r.reason) } : {}),
        })),
        contributions: db
          .prepare(`${contributions} WHERE c.decision_id=? ORDER BY c.id`)
          .all(id)
          .map((row) => ({ ...contribution(row), ...(scope && row.scope === scope && { canReply: true as const }) })),
        invitations: db
          .prepare("SELECT * FROM decision_invitations WHERE decision_id=? ORDER BY id")
          .all(id)
          .map(invitation),
      };
    },
    after(id: number, after: number) {
      const row = db.prepare(`${contributions} WHERE c.decision_id=? AND c.id>? ORDER BY c.id LIMIT 1`).get(id, after);
      return row && contribution(row);
    },
    revise(id: number, revision: number, author: DecisionAuthor, spec: ElicitationSpec, reason: string) {
      transaction(() => {
        const current = pending(id, revision);
        if (author.kind !== "agent" || current.requester_id !== author.id)
          throw new Error("Only the requester may revise a decision.");
        checkText(reason, "revision reason");
        validateElicitationSpec(spec);
        checkDecisionRefs(db, spec.refs);
        const value = JSON.stringify(spec);
        db.prepare(
          `INSERT INTO decision_revisions(decision_id,revision,created_at,author,spec,reason) VALUES(?,?,?,?,?,?)`,
        ).run(id, revision + 1, new Date().toISOString(), snapshot(author), value, reason);
        db.prepare("UPDATE elicitations SET spec=?,revision=revision+1 WHERE id=?").run(value, id);
      });
    },
    contribute(id: number, revision: number, author: DecisionAuthor, input: Advice) {
      return transaction(() => {
        const current = pending(id, revision);
        validateAdvice(JSON.parse(String(current.spec)), input);
        const { body, refs = [], answer, visual, replyTo } = input;
        if (
          replyTo !== undefined &&
          !db
            .prepare("SELECT 1 FROM decision_contributions WHERE id=? AND decision_id=? AND revision=?")
            .get(replyTo, id, revision)
        )
          throw new Error("Reply to a contribution on this decision and revision.");
        return contribution(
          db
            .prepare(`INSERT INTO decision_contributions(decision_id,revision,created_at,author,body,refs,answer,visual,reply_to)
          VALUES(?,?,?,?,?,?,?,?,?) RETURNING *`)
            .get(
              id,
              revision,
              new Date().toISOString(),
              snapshot(author),
              body,
              JSON.stringify(refs),
              answer ? JSON.stringify(answer) : null,
              visual ? JSON.stringify(visual) : null,
              replyTo ?? null,
            )!,
        );
      });
    },
    invite(id: number, revision: number, author: DecisionAuthor, to: DecisionAuthor, body: string) {
      return transaction(() => {
        pending(id, revision);
        checkText(body, "invitation");
        return invitation(
          db
            .prepare(`INSERT INTO decision_invitations(decision_id,revision,created_at,author,body,recipient,after_contribution)
          VALUES(?,?,?,?,?,?,(SELECT coalesce(max(id),0) FROM decision_contributions WHERE decision_id=?)) RETURNING *`)
            .get(id, revision, new Date().toISOString(), snapshot(author), body, snapshot(to), id)!,
        );
      });
    },
  };
}

// Do not echo source code into model context via results or select wake messages.
// A field named html, visual or presentations is still an ordinary answer value.
export function omitDecisionSource(key: string, value: unknown) {
  if (key === "visual" && value && typeof value === "object" && "title" in value) return { title: value.title };
  if (key === "presentations" && Array.isArray(value) && value.every((v) => v && typeof v === "object"))
    return value.map((v) => ({ title: v.title }));
  return value;
}
