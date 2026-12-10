import type { DatabaseSync } from "node:sqlite";
import {
  validateElicitationAnswer,
  validateElicitationSpec,
  type Elicitation,
  type ElicitationSpec,
} from "./core/elicitation.ts";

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

export function elicitationStore(
  db: DatabaseSync,
  transaction: <T>(work: () => T) => T,
  deliver: (id: string, text: string) => void,
) {
  const projection = `SELECT e.id,e.requester_id,t.name AS requester,e.task_id AS task,e.spec,e.status,e.answer,e.created_at AS createdAt,e.resolved_at AS resolvedAt FROM elicitations e LEFT JOIN trajectories t ON t.id=e.requester_id`;
  const decode = (r: Record<string, unknown>): Elicitation => {
    const { requester_id, ...row } = r;
    return {
      ...row,
      requesterId: requester_id,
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
  function settle(id: number, status: "answered" | "cancelled", answer?: unknown) {
    return transaction(() => {
      const previous = row(id);
      if (previous.status !== "pending") throw new Error(`Elicitation ${id} is already ${previous.status}.`);
      if (status === "answered") validateElicitationAnswer(decode(previous).spec, answer);
      db.prepare("UPDATE elicitations SET status=?,answer=?,resolved_at=? WHERE id=?").run(
        status,
        status === "answered" ? JSON.stringify(answer) : null,
        new Date().toISOString(),
        id,
      );
      const result = get(id);
      if (previous.requester_id !== null)
        deliver(
          String(previous.requester_id),
          `Elicitation ${id} ${status}${status === "answered" ? `: ${JSON.stringify(result.answer)}` : "."}`,
        );
      return result;
    });
  }
  return {
    create(requesterId: string | null, task: number | null, spec: ElicitationSpec) {
      validateElicitationSpec(spec);
      return transaction(() => {
        if (
          requesterId !== null &&
          !db
            .prepare("SELECT 1 FROM trajectories WHERE id=? AND retired_at IS NULL AND id!='workspace'")
            .get(requesterId)
        )
          throw new Error("Requester is not an active trajectory.");
        if (task !== null && !db.prepare("SELECT 1 FROM tasks WHERE id=? AND status!='closed'").get(task))
          throw new Error("Elicitation task is missing or closed.");
        const id = Number(
          db
            .prepare("INSERT INTO elicitations(requester_id,task_id,spec,created_at) VALUES(?,?,?,?)")
            .run(requesterId, task, JSON.stringify(spec), new Date().toISOString()).lastInsertRowid,
        );
        return get(id);
      });
    },
    get,
    owner: (id: number) => row(id).requester_id as string | null,
    list: () => db.prepare(`${projection} ORDER BY e.id`).all().map(decode),
    pending: () => db.prepare(`${projection} WHERE e.status='pending' ORDER BY e.id`).all().map(decode),
    answer: (id: number, answer: unknown) => settle(id, "answered", answer),
    cancel: (id: number) => settle(id, "cancelled"),
    cancelTask: (task: number) =>
      db
        .prepare("SELECT id FROM elicitations WHERE task_id=? AND status='pending'")
        .all(task)
        .forEach((r) => settle(Number(r.id), "cancelled")),
    cancelRetired: (ids: string[]) =>
      db
        .prepare(
          "UPDATE elicitations SET status='cancelled',resolved_at=? WHERE status='pending' AND requester_id IN (SELECT value FROM json_each(?))",
        )
        .run(new Date().toISOString(), JSON.stringify(ids)),
  };
}
