import type { DatabaseSync } from "node:sqlite";
import type { WorkerEvent, WorkerInfo, WorkerRun } from "../core/page-api.d.ts";
import { refuse } from "../server-http.ts";
import type { Preferences } from "./settings.ts";
import type { Subscription } from "./worker-events.ts";

export type Registration = Omit<WorkerInfo, "running" | "last" | "queued"> & {
  subscription?: Subscription;
  cursor?: number;
  stamp?: string;
};

type RunType = WorkerRun["type"];
const pending = "status IN ('queued','running')";
const terminal = `NOT (${pending})`;
const windowMs = 15 * 60_000;

// Payloads can contain private commands or application data. Like source
// history, they live outside the SQL-readable workspace and only while queued.
export function workerJournal(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS workers (app TEXT PRIMARY KEY, registration TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS app_settings (app TEXT PRIMARY KEY, settings TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS worker_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT NOT NULL, revision TEXT NOT NULL,
      type TEXT NOT NULL, data TEXT, status TEXT NOT NULL, queued INTEGER NOT NULL,
      started INTEGER, finished INTEGER, error TEXT
    );
    CREATE INDEX IF NOT EXISTS worker_history ON worker_runs(app,id);
    CREATE INDEX IF NOT EXISTS worker_queue ON worker_runs(app,id) WHERE status='queued';
    CREATE UNIQUE INDEX IF NOT EXISTS worker_active ON worker_runs(app) WHERE status='running';`);
  const save = db.prepare("INSERT OR REPLACE INTO workers VALUES (?,?)");
  const read = db.prepare("SELECT settings FROM app_settings WHERE app=?");
  const write = db.prepare("INSERT OR REPLACE INTO app_settings VALUES (?,?)");
  const insert = db.prepare(
    `INSERT INTO worker_runs(app,revision,type,data,status,queued) VALUES (?,?,?,?,'queued',?)`,
  );
  const queued = db.prepare("SELECT id,type FROM worker_runs WHERE app=? AND status='queued' ORDER BY id");
  const ready = db.prepare("SELECT app,min(id) AS id FROM worker_runs WHERE status='queued' GROUP BY app ORDER BY id");
  const recent = db.prepare(`SELECT id,revision,type,status,queued,started,finished,error FROM worker_runs
    WHERE app=? AND (${pending} OR id IN (SELECT id FROM worker_runs WHERE app=? AND ${terminal} ORDER BY id DESC LIMIT 50)) ORDER BY id DESC`);
  const trim = db.prepare(`DELETE FROM worker_runs WHERE app=? AND ${terminal} AND coalesce(started,0)<?
    AND id < (SELECT id FROM worker_runs WHERE app=? AND ${terminal} ORDER BY id DESC LIMIT 1 OFFSET 49)`);
  const rate = db.prepare(`SELECT max(started) AS last,count(*) AS n FROM worker_runs WHERE app=? AND started>?`);
  const claim = db.prepare(
    "UPDATE worker_runs SET status='running',started=?,data=NULL WHERE id=? AND status='queued'",
  );
  const settle = db.prepare("UPDATE worker_runs SET status=?,finished=?,error=? WHERE id=? AND status='running'");
  const stop = db.prepare(
    "UPDATE worker_runs SET status='stopped',finished=?,data=NULL,error=? WHERE app=? AND status='queued'",
  );
  function commit<T>(work: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  function enqueue(reg: Registration, type: RunType, data?: unknown) {
    const text = JSON.stringify(data);
    if (text && Buffer.byteLength(text) > (type === "manual" ? 65536 : 1048576))
      return refuse(413, "Worker payload too large.");
    return Number(insert.run(reg.appId, reg.revision, type, text ?? null, Date.now()).lastInsertRowid);
  }
  function prune(app: string) {
    trim.run(app, Date.now() - windowMs, app);
  }
  function runs(app: string) {
    return recent
      .all(app, app)
      .map(
        (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as unknown as WorkerRun,
      );
  }
  return {
    preferences(app: string): Preferences | undefined {
      const row = read.get(app);
      return row ? JSON.parse(String(row.settings)) : undefined;
    },
    configure(app: string, prefs: Preferences, changed?: Registration) {
      commit(() => {
        write.run(app, JSON.stringify(prefs));
        if (!changed) return;
        save.run(app, JSON.stringify(changed));
        db.prepare(`UPDATE worker_runs SET status='stopped',finished=?,data=NULL,error='Schedule changed.'
          WHERE app=? AND status='queued' AND type='schedule'`).run(Date.now(), app);
        prune(app);
      });
    },
    recover() {
      // Claim commits before invocation. Never infer from missing output that
      // an external effect did not happen. Only unclaimed jobs survive queued.
      db.prepare(
        "UPDATE worker_runs SET status='interrupted',finished=?,error='Host exited during this run.' WHERE status='running'",
      ).run(Date.now());
      return db
        .prepare("SELECT registration FROM workers")
        .all()
        .map((row) => JSON.parse(String(row.registration)) as Registration);
    },
    pauseAll() {
      db.exec(`UPDATE workers SET registration=json_set(registration,'$.paused',json('true'))`);
    },
    runs,
    ready: () => ready.all() as { app: string; id: number }[],
    queue: (app: string) => queued.all(app) as { id: number; type: RunType }[],
    enqueue,
    persist(reg: Registration, events: Omit<WorkerEvent, "id">[] = []) {
      commit(() => {
        for (const event of events) enqueue(reg, event.type, event.data);
        save.run(reg.appId, JSON.stringify(reg));
      });
    },
    cancel(app: string, reason: string, remove: boolean) {
      commit(() => {
        if (remove) db.prepare("DELETE FROM workers WHERE app=?").run(app);
        stop.run(Date.now(), reason, app);
        prune(app);
      });
    },
    admission(app: string) {
      const now = Date.now();
      const { last, n } = rate.get(app, now - windowMs)!;
      if (Number(n) >= 60) return "limit";
      return last !== null && now - Number(last) < 1000 ? "wait" : "ready";
    },
    claim(id: number, reg: Registration): WorkerEvent | undefined {
      const row = db.prepare("SELECT type,data FROM worker_runs WHERE id=?").get(id)!;
      const data = row.data === null ? undefined : JSON.parse(String(row.data));
      if (reg.schedule && row.type === "schedule" && Date.now() - data.due >= 60000) {
        db.prepare(
          `UPDATE worker_runs SET status='stopped',finished=?,data=NULL,error='Scheduled minute passed.' WHERE id=? AND status='queued'`,
        ).run(Date.now(), id);
        prune(reg.appId);
        return;
      }
      if (!claim.run(Date.now(), id).changes) throw new Error("Worker run is no longer queued.");
      return { id, type: row.type as RunType, data };
    },
    finish(app: string, id: number, status: WorkerRun["status"], error?: string) {
      settle.run(status, Date.now(), error?.slice(0, 2048) ?? null, id);
      prune(app);
    },
  };
}
