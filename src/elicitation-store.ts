import type { DatabaseSync } from "node:sqlite";
import {
  validateElicitationAnswer,
  validateDecisionFeedback,
  validateElicitationSpec,
  type Elicitation,
  type DecisionPerson,
  type DecisionFeedback,
  type ElicitationSpec,
} from "./core/elicitation.ts";
import { checkDecisionRevision, outstandingInvitations } from "./decision-room.ts";
import { consultationLink } from "./decision-history.ts";
import { attribution } from "./decision-people.ts";

export const elicitationSchema = `
CREATE TABLE IF NOT EXISTS elicitations (
  id INTEGER PRIMARY KEY,
  requester_id TEXT REFERENCES trajectories(id),
  task_id INTEGER REFERENCES tasks(id),
  spec TEXT NOT NULL CHECK(json_valid(spec)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','answered','cancelled')),
  answer TEXT CHECK(answer IS NULL OR json_valid(answer)),
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  CHECK((status='pending')=(resolved_at IS NULL)),
  CHECK((status='answered')=(answer IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pending_elicitations ON elicitations(status,id);
`;

const personJson = (person?: DecisionPerson) => (person ? JSON.stringify(person) : null);

function settlementNote({ id, status, revision = 1, resolvedBy, answer, feedback }: Elicitation) {
  const version = revision > 1 ? ` [decision:${id}@${revision}]` : "";
  const event = `Elicitation ${id} ${status}${attribution(resolvedBy)}${version}`;
  if (status !== "answered") return `${event}.`;
  return `${event}: ${JSON.stringify(answer)}${feedback ? `; feedback: ${JSON.stringify(feedback)}` : ""}`;
}

export function elicitationStore(
  db: DatabaseSync,
  transaction: <T>(work: () => T) => T,
  deliver: (id: string, text: string) => void,
) {
  const from = "FROM elicitations e LEFT JOIN trajectories t ON t.id=e.requester_id";
  const pending = `WHERE e.status='pending' AND NOT EXISTS (
    SELECT 1 FROM consultations c WHERE ${consultationLink("e.id")}
      AND json_extract(c.record,'$.phase') NOT IN ('awaiting_decision','followup')
  ) ORDER BY e.id`;
  const owners = db.prepare(`SELECT t.name AS requester,e.task_id AS task ${from} ${pending}`);
  const projection = `SELECT e.id,e.revision,
  (SELECT count(*) FROM decision_contributions WHERE decision_id=e.id) AS contributionCount,
  CASE WHEN e.status='pending' THEN ${outstandingInvitations} END AS invited,
  e.target_person,e.resolved_by,e.requester_id,t.name AS requester,e.task_id AS task,e.spec,e.status,e.answer,e.created_at AS createdAt,e.resolved_at AS resolvedAt,e.feedback,e.dismissed,(SELECT c.id FROM consultations c WHERE ${consultationLink("e.id")} LIMIT 1) AS consultationId ${from}`;
  const decode = (r: Record<string, unknown>): Elicitation => {
    const { requester_id, target_person, resolved_by, feedback, dismissed, consultationId, invited, ...row } = r;
    return {
      ...row,
      requesterId: requester_id,
      ...(invited && invited !== "[]" ? { invitedPeople: JSON.parse(String(invited)) } : {}),
      ...(target_person ? { targetPerson: JSON.parse(String(target_person)) } : {}),
      ...(resolved_by ? { resolvedBy: JSON.parse(String(resolved_by)) } : {}),
      ...(dismissed ? { dismissed: true } : {}),
      ...(feedback === null ? {} : { feedback: JSON.parse(String(feedback)) }),
      ...(consultationId === null ? {} : { consultationId: Number(consultationId) }),
      spec: JSON.parse(String(row.spec)),
      answer: row.answer === null ? null : JSON.parse(String(row.answer)),
    } as Elicitation;
  };
  function row(id: number) {
    const result = db.prepare(`${projection} WHERE e.id=?`).get(id);
    if (!result) throw new Error(`No elicitation ${id}.`);
    return result;
  }
  function get(id: number) {
    return decode(row(id));
  }
  function settle(
    id: number,
    status: "answered" | "cancelled",
    answer?: unknown,
    feedback?: DecisionFeedback,
    actor?: DecisionPerson,
    revision = 1,
  ) {
    return transaction(() => {
      const previous = row(id);
      if (previous.status !== "pending") throw new Error(`Elicitation ${id} is already ${previous.status}.`);
      checkDecisionRevision(previous.revision, revision);
      if (status === "answered") {
        const { spec } = decode(previous);
        if (
          db
            .prepare(
              `SELECT 1 FROM consultations WHERE json_extract(record,'$.elicitationId')=? AND json_extract(record,'$.phase')!='awaiting_decision'`,
            )
            .get(id)
        )
          throw new Error("Wait for the consultation or follow-up to finish before answering.");
        validateElicitationAnswer(spec, answer);
        if (feedback !== undefined) validateDecisionFeedback(spec, feedback);
      }
      db.prepare("UPDATE elicitations SET status=?,answer=?,resolved_at=?,feedback=?,resolved_by=? WHERE id=?").run(
        status,
        status === "answered" ? JSON.stringify(answer) : null,
        new Date().toISOString(),
        feedback === undefined ? null : JSON.stringify(feedback),
        personJson(actor),
        id,
      );
      const result = get(id);
      if (db.prepare("SELECT 1 FROM trajectories WHERE id=? AND retired_at IS NULL").get(result.requesterId))
        deliver(String(previous.requester_id), settlementNote(result));
      return result;
    });
  }
  function insert(
    recovery: boolean,
    requesterId: string | null,
    task: number | null,
    spec: ElicitationSpec,
    position?: { seq: number; callId: number | null },
    target?: DecisionPerson,
  ) {
    validateElicitationSpec(spec);
    return transaction(() => {
      if (
        requesterId !== null &&
        !db
          .prepare("SELECT 1 FROM trajectories WHERE id=? AND (retired_at IS NULL OR ?) AND id!='workspace'")
          .get(requesterId, Number(recovery))
      )
        throw new Error("Requester is not an active trajectory.");
      if (task !== null && !db.prepare("SELECT 1 FROM tasks WHERE id=? AND status!='closed'").get(task))
        throw new Error("Elicitation task is missing or closed.");
      const id = Number(
        db
          .prepare(
            "INSERT INTO elicitations(requester_id,task_id,spec,created_at,source_seq,target_person) VALUES(?,?,?,?,?,?)",
          )
          .run(
            requesterId,
            task,
            JSON.stringify(spec),
            new Date().toISOString(),
            position && (position.seq >= 0 || position.callId !== null) ? position.seq : null,
            personJson(target),
          ).lastInsertRowid,
      );
      return get(id);
    });
  }
  return {
    create: (
      requesterId: string | null,
      task: number | null,
      spec: ElicitationSpec,
      position?: { seq: number; callId: number | null },
      target?: DecisionPerson,
    ) => insert(false, requesterId, task, spec, position, target),
    // A consultation already requested a decision before shutdown. Retiring its author must not
    // discard that request or misattribute it to the human during legacy recovery.
    recover: (requesterId: string | null, task: number | null, spec: ElicitationSpec, target?: DecisionPerson) =>
      insert(true, requesterId, task, spec, undefined, target),
    get,
    owner: (id: number) => row(id).requester_id as string | null,
    list: () => db.prepare(`${projection} ORDER BY e.id`).all().map(decode),
    pending: () => db.prepare(`${projection} ${pending}`).all().map(decode),
    // The idle-attention sweep needs only the two owners, not specs, answers or room metadata.
    pendingOwners: () => owners.all() as Pick<Elicitation, "requester" | "task">[],
    answer: (id: number, answer: unknown, feedback?: DecisionFeedback, actor?: DecisionPerson, revision?: number) =>
      settle(id, "answered", answer, feedback, actor, revision),
    cancel: (id: number, actor?: DecisionPerson, revision?: number) =>
      settle(id, "cancelled", undefined, undefined, actor, revision),
    dismiss(id: number, actor?: DecisionPerson, revision = 1) {
      transaction(() => {
        const current = row(id);
        if (current.status !== "pending") throw new Error(`Elicitation ${id} is not pending.`);
        checkDecisionRevision(current.revision, revision);
        db.prepare("UPDATE elicitations SET status='cancelled',dismissed=1,resolved_at=?,resolved_by=? WHERE id=?").run(
          new Date().toISOString(),
          personJson(actor),
          id,
        );
      });
    },
    cancelTask: (task: number) =>
      db
        .prepare("SELECT id,revision FROM elicitations WHERE task_id=? AND status='pending'")
        .all(task)
        .forEach((r) => settle(Number(r.id), "cancelled", undefined, undefined, undefined, Number(r.revision))),
  };
}
