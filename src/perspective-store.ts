import type { DatabaseSync } from "node:sqlite";
import type { ElicitationSpec } from "./core/elicitation.ts";
import type { Perspective } from "./core/perspectives.ts";
import { isSideThreadName } from "./core/trajectory-name.ts";

// The local owner's review queue is not a remote decision room. Keep the
// destination (including peer identity) local, out of agent mail and wire data.
export const perspectiveSchema = `
CREATE TABLE IF NOT EXISTS perspective_requests (
  scope TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL, destination TEXT NOT NULL,
  question TEXT NOT NULL, spec TEXT, createdAt TEXT NOT NULL, PRIMARY KEY(scope,key)
);
CREATE TABLE IF NOT EXISTS perspective_replies (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, key TEXT NOT NULL,
  agent TEXT NOT NULL REFERENCES trajectories(id), name TEXT NOT NULL, body TEXT, answer TEXT,
  UNIQUE(scope,key,agent), FOREIGN KEY(scope,key) REFERENCES perspective_requests(scope,key)
);
CREATE INDEX IF NOT EXISTS perspective_destination ON perspective_requests(scope,destination);`;

export function perspectiveStore(db: DatabaseSync) {
  const source = ` FROM perspective_requests q JOIN perspective_replies r USING(scope,key)`;
  const fields = `r.id,r.agent,r.name,q.question,q.createdAt,r.body,r.answer`;
  function project(row: Record<string, unknown>): Perspective {
    const { body, answer, ...header } = row;
    return {
      id: String(header.id),
      agent: String(header.agent),
      name: String(header.name),
      question: String(header.question),
      createdAt: String(header.createdAt),
      ...(body != null && { body: String(body) }),
      ...(answer != null && { answer: JSON.parse(String(answer)) }),
    };
  }
  return {
    agents(scope: string) {
      const rows = db
        .prepare(`SELECT id,name FROM trajectories t WHERE retired_at IS NULL AND held=0 AND id!='workspace'
      AND NOT EXISTS(SELECT 1 FROM supervisors WHERE trajectory_id=t.id)
      AND NOT EXISTS(SELECT 1 FROM network_access WHERE scope=? AND agent=t.id AND visibility!='private')
      ORDER BY created_at DESC,t.rowid DESC`)
        .all(scope) as { id: string; name: string }[];
      return rows.filter((t) => !isSideThreadName(t.name));
    },
    begin(scope: string, key: string, digest: string, destination: string, question: string, spec?: ElicitationSpec) {
      const prior = db.prepare("SELECT digest FROM perspective_requests WHERE scope=? AND key=?").get(scope, key);
      if (prior) {
        if (prior.digest !== digest) throw new Error("This key was already used for another question.");
        return false;
      }
      db.prepare("INSERT INTO perspective_requests VALUES(?,?,?,?,?,?,?)").run(
        scope,
        key,
        digest,
        destination,
        question,
        spec ? JSON.stringify(spec) : null,
        new Date().toISOString(),
      );
      return true;
    },
    invite(scope: string, key: string, id: string, agent: string, name: string) {
      db.prepare("INSERT INTO perspective_replies(id,scope,key,agent,name) VALUES(?,?,?,?,?)").run(
        id,
        scope,
        key,
        agent,
        name,
      );
    },
    get(scope: string, id: string) {
      const row = db.prepare(`SELECT ${fields},q.spec,q.destination${source} WHERE scope=? AND r.id=?`).get(scope, id);
      if (!row) return;
      const { spec, destination, ...reply } = row;
      return {
        ...project(reply),
        destination: String(destination),
        spec: spec ? (JSON.parse(String(spec)) as ElicitationSpec) : undefined,
      };
    },
    reply(id: string, body: string, answer?: Perspective["answer"]) {
      db.prepare("UPDATE perspective_replies SET body=?,answer=? WHERE id=? AND body IS NULL").run(
        body,
        answer ? JSON.stringify(answer) : null,
        id,
      );
    },
    list(scope: string, destination: string) {
      return db
        .prepare(
          `SELECT ${fields}${source} WHERE scope=? AND q.destination=? ORDER BY q.rowid DESC,r.rowid DESC LIMIT 32`,
        )
        .all(scope, destination)
        .map(project);
    },
  };
}
