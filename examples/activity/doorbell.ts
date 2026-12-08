// Inert on import. The notification ledger is not the activity queue.
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Inbox } from './inbox.ts';

export const DOORBELL_LINE = 'activity inbox: new eligible pending items';
export const PASSIVE_DOORBELL_LINE = 'activity inbox: new passive review items';
export type DoorbellMode = 'active'|'passive-review';
type Ring = (line: string) => void | Promise<void>;
const stdoutRing: Ring = line => new Promise<void>((resolve, reject) => {
  process.stdout.write(line + '\n', error => error ? reject(error) : resolve());
});

/** One owner/runner per inbox and mode. A successful scan coalesces all newly observed
 * runnable items into one hint. A failed output leaves the cursor unchanged.
 * Caller owns the dedicated Inbox connection. */
export class Doorbell {
  private scanning = false;
  readonly inbox: Inbox;
  private readonly ring: Ring;
  readonly mode: DoorbellMode;
  private readonly cursorTable: 'doorbell_cursor'|'passive_doorbell_cursor';
  constructor(inbox: Inbox, ring: Ring = stdoutRing, mode: DoorbellMode = 'active') {
    if(mode!=='active'&&mode!=='passive-review') throw new Error('invalid_doorbell_mode');
    this.inbox = inbox;this.ring = ring;this.mode = mode;
    this.cursorTable = mode==='active'?'doorbell_cursor':'passive_doorbell_cursor';
    inbox.transaction(() => {
      inbox.db.exec(`CREATE TABLE IF NOT EXISTS ${this.cursorTable} (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1),
        last_seq INTEGER NOT NULL CHECK(last_seq>=0));
        INSERT INTO ${this.cursorTable} VALUES(1,0) ON CONFLICT DO NOTHING;`);
    });
  }
  async scan(): Promise<boolean> {
    if(this.scanning) throw new Error('doorbell_scan_in_progress');
    this.scanning = true;
    try {
      // Snapshot the committed queue, including whether the optional triage ledger
      // exists. Never hold a transaction open while waiting on stdout.
      const db = this.inbox.db;
      db.exec('BEGIN');
      let next: number | null;
      try {
        const hasTable = (table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
        // Passive review is opt-in and is strictly disjoint from active triage.
        // The review ledger may be created later; detect it within this snapshot.
        const filter = this.mode==='active' ? `i.eligible=1
            AND NOT EXISTS(SELECT 1 FROM decisions d WHERE d.source_key=i.source_key AND d.event_id=i.event_id AND d.revision=i.revision)
            ${hasTable('triage_intents') ? 'AND NOT EXISTS(SELECT 1 FROM triage_intents t WHERE t.source_key=i.source_key AND t.event_id=i.event_id AND t.revision=i.revision)' : ''}` : `i.eligible=0
            ${hasTable('review_dispositions') ? 'AND NOT EXISTS(SELECT 1 FROM review_dispositions r WHERE r.source_key=i.source_key AND r.event_id=i.event_id AND r.revision=i.revision)' : ''}`;
        next = db.prepare(`SELECT max(i.seq) AS seq FROM items i
          WHERE i.seq > (SELECT last_seq FROM ${this.cursorTable} WHERE singleton=1)
            AND ${filter}`)
          .get()!.seq as number | null;
        db.exec('COMMIT');
      } catch(error) {db.exec('ROLLBACK');throw error;}
      if(next === null) return false;
      await this.ring(this.mode==='active'?DOORBELL_LINE:PASSIVE_DOORBELL_LINE);
      // A crash here can replay the hint, but cannot acknowledge or lose an item.
      // Advance only to the scanned watermark, never to a newer arrival.
      db.prepare(`UPDATE ${this.cursorTable} SET last_seq=max(last_seq,?) WHERE singleton=1`).run(next);
      return true;
    } finally {this.scanning = false;}
  }
}

/** Immediately recover unnotified work, then scan at a bounded cadence. */
export async function runDoorbell(doorbell: Doorbell, signal: AbortSignal, intervalMs=1000): Promise<void> {
  if(!Number.isSafeInteger(intervalMs)||intervalMs<100||intervalMs>60000) throw new Error('invalid_interval');
  while(!signal.aborted) {
    await doorbell.scan();
    try {await delay(intervalMs, undefined, {signal});}
    catch(error) {if(signal.aborted) return;throw error;}
  }
}

async function main() {
  const [path, interval='1000', mode='active', ...extra] = process.argv.slice(2);
  if(!path||!isAbsolute(path)||!existsSync(path)||extra.length||!/^\d+$/.test(interval)||(mode!=='active'&&mode!=='passive-review')) throw new Error('invalid_doorbell_config');
  process.umask(0o077);
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.on('SIGINT',abort);process.on('SIGTERM',abort);
  try {
    const inbox = new Inbox(path);
    try {await runDoorbell(new Doorbell(inbox,stdoutRing,mode),stop.signal,Number(interval));}
    finally {inbox.close();}
  } finally {process.off('SIGINT',abort);process.off('SIGTERM',abort);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  // A broken stdout pipe emits an error event as well as failing the write.
  // Do not leak an uncaught stream error or mark the notification as delivered.
  process.stdout.on('error',()=>{process.exitCode=1;});
  main().catch(()=>{process.exitCode=1;});
}
