import { setTimeout as sleep } from "node:timers/promises";
import type { DatabaseSync } from "node:sqlite";
import type { createReader } from "./reader.ts";
import type { Predicate } from "./select-sql.ts";

// Only track tables a wait has actually read. SQLite fires these in the writing
// transaction (including cascades, trigger writes and the background writer).
// The reader's dependency names are lookup keys, never SQL from a caller.
function clocks(db: DatabaseSync, changed: () => void) {
  db.exec("CREATE TABLE IF NOT EXISTS select_clocks(name TEXT PRIMARY KEY,tick INTEGER NOT NULL) WITHOUT ROWID");
  const allowed = new Set(
    db
      .prepare(
        `SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND name!='select_clocks' AND name NOT GLOB 'sqlite_*'`,
      )
      .all()
      .map((r) => String(r.name)),
  );
  const ticks = db.prepare("SELECT name,tick FROM select_clocks");
  const readTick = db.prepare("SELECT tick FROM select_clocks WHERE name=?");
  db.function("clock_changed", () => {
    changed();
    return null;
  });
  db.exec("CREATE TEMP TRIGGER clock_changed AFTER UPDATE ON main.select_clocks BEGIN SELECT clock_changed(); END");
  const operations = ["INSERT", "UPDATE", "DELETE"];
  function install(name: string) {
    if (!allowed.has(name) || !/^\w+$/.test(name)) throw new Error("Invalid query dependency.");
    db.prepare("INSERT OR IGNORE INTO select_clocks VALUES (?,0)").run(name);
    for (const op of operations)
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS watch_${op}_${name} AFTER ${op} ON "${name}" BEGIN UPDATE select_clocks SET tick=tick+1 WHERE name='${name}'; END`,
      );
  }
  function clear() {
    for (const { name } of db.prepare("SELECT name FROM select_clocks").all()) {
      if (!/^\w+$/.test(String(name))) continue;
      for (const op of operations) db.exec(`DROP TRIGGER IF EXISTS watch_${op}_${name}`);
    }
    db.exec("DELETE FROM select_clocks");
  }
  return {
    current: (name: string) => readTick.get(name)?.tick,
    snapshot: () => new Map(ticks.all().map((r) => [r.name, r.tick])),
    install,
    clear,
  };
}

type Read = ReturnType<typeof createReader>["predicate"];
type Answer = Awaited<ReturnType<Read>>;
type Subscription = {
  seen: number;
  standalone: boolean;
  query: Predicate;
  controller: AbortController;
  answer?: Answer;
  witness?: { generation: number; match: NonNullable<Answer["match"]> };
  error?: string;
};

export function selectQueries(db: DatabaseSync) {
  let read: Read;
  let transact: (work: () => void) => void;
  let watch: ReturnType<typeof clocks>;
  let notify: (() => void) | undefined;
  let scheduled = false;
  let pass = 0;
  let generation = 0;
  let idle: NodeJS.Timeout | undefined;
  const active = new Map<string, Subscription>();
  // A writer receipt can concern an unrelated table. Recheck just the dirty
  // predicates, after commit, without walking every model and script wait.
  function changed() {
    if (!active.size || scheduled) return;
    scheduled = true;
    setImmediate(() => {
      scheduled = false;
      if (!active.size) return;
      const snapshot = watch.snapshot();
      for (const sub of active.values()) {
        if (sub.answer?.versions.some((v) => snapshot.get(v.name) !== v.tick)) void evaluate(sub);
      }
    });
  }
  let waking = false;
  function wake() {
    if (waking) return;
    waking = true;
    setImmediate(() => {
      waking = false;
      notify?.();
    });
  }
  function confirmed(answer?: Answer) {
    return answer?.versions.every((v) => v.tick !== undefined && watch.current(v.name) === v.tick) ? answer : undefined;
  }
  async function sample(sub: Subscription) {
    const started = ++generation;
    const answer = await read(sub.query, sub.controller.signal);
    if (sub.controller.signal.aborted) return;
    const missing = answer.versions.filter((v) => v.tick === undefined);
    if (missing.length) {
      // Subscribe atomically and discard the discovery snapshot.
      transact(() => missing.forEach(({ name }) => watch.install(name)));
      return;
    }
    if (sub.standalone && answer.match) {
      // A lone query can linearize at its WAL snapshot even on a hot table.
      // Never use that snapshot for a late subscriber or to satisfy siblings.
      sub.witness = { generation: started, match: answer.match };
    }
    return answer;
  }
  function usable(sub: Subscription, answer: Answer) {
    if (!(sub.standalone && answer.match) && !confirmed(answer)) return false;
    if (answer.match) wake();
    return true;
  }
  async function evaluate(sub: Subscription) {
    delete sub.answer;
    const { signal } = sub.controller;
    let backoff = 8;
    let laps = 0;
    try {
      while (!signal.aborted) {
        const answer = await sample(sub);
        if (!answer) continue;
        if (usable(sub, answer)) {
          sub.answer = answer;
          return;
        }
        // Never construct a group from inconsistent snapshots. Negative reads
        // may wait indefinitely, but surface repeatedly unconfirmable matches.
        laps = answer.match ? laps + 1 : 0;
        if (laps >= 16) throw new Error("Query matches repeatedly changed before group confirmation. Try one query.");
        await sleep(backoff, undefined, { signal });
        backoff = Math.min(250, backoff * 2);
      }
    } catch (error) {
      if (signal.aborted) return;
      sub.error = (error as Error).message;
      wake();
    }
  }
  // Subscribe only if the whole group still needs to wait. An immediate
  // sibling or zero deadline needn't even spawn a reader.
  function check(query: Predicate, keep: (() => void)[], afterRead?: number) {
    if (!notify) return { error: "Query reader unavailable." };
    // Snapshot and group subscribers have different retry and failure rules.
    const standalone = afterRead !== undefined;
    const key = JSON.stringify([standalone, query.sql, query.params ?? []]);
    const sub = active.get(key);
    if (!sub) {
      keep.push(() => {
        if (active.has(key)) return;
        const entry = { seen: pass, standalone, query, controller: new AbortController() };
        active.set(key, entry);
        void evaluate(entry);
      });
      return;
    }
    if (standalone && sub.witness && sub.witness.generation > afterRead) return sub.witness.match;
    if (sub.error !== undefined) return { error: sub.error };
    // Group evidence must still be current inside the consuming transaction.
    const valid = confirmed(sub.answer);
    keep.push(() => {
      sub.seen = pass;
      // A post-arm read is required even if a cached positive is still current.
      if (sub.answer && (!valid || (standalone && sub.answer.match))) void evaluate(sub);
    });
    return standalone ? undefined : valid?.match;
  }
  function sweep() {
    if (!active.size) return;
    for (const [key, sub] of active) {
      if (sub.seen === pass) continue;
      sub.controller.abort();
      active.delete(key);
    }
    // Let rapid re-arms reuse their subscriptions, then remove write overhead.
    if (!active.size && notify) {
      clearTimeout(idle);
      idle = setTimeout(() => {
        if (active.size) return;
        try {
          transact(watch.clear);
        } catch {
          // Cleanup is optional. A busy database can retain its clocks until close.
        }
      }, 30_000).unref();
    }
  }
  return {
    connect(reader: Read, recheck: () => void, transaction: (work: () => void) => void) {
      transact = transaction;
      read = reader;
      notify = recheck;
      watch = clocks(db, changed);
      // Rebuild lazy subscriptions on restart, including after an interrupted migration.
      transact(watch.clear);
    },
    generation: () => generation,
    changed,
    check,
    begin() {
      pass++;
    },
    sweep,
    close() {
      notify = undefined;
      clearTimeout(idle);
      pass++;
      sweep();
      transact(watch.clear);
    },
  };
}
