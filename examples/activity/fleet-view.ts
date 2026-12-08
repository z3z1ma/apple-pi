// Aggregate metadata only: no provider clients, inbox constructors, or ledger initialization.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, renameSync, rmSync, statSync, realpathSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export interface FleetInbox { label: string; dbPath: string }
const maxInboxes = 100;
const emptyCounts = () => ({ sources: 0, disabled: 0, healthy: 0, waiting: 0, backoff: 0, errors: 0,
  observations: 0, handled: 0, pending: 0, passive: 0, needsReconciliation: 0,
  reviewed: 0, unreviewed: 0, pass: 0, consider: 0, ask: 0 });
type Counts = ReturnType<typeof emptyCounts>;

function readInbox(path: string): Counts {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=3000; BEGIN;');
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) throw new Error('unknown_schema_version');
    const has = (table: string) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
    const review = has('review_dispositions');
    const intents = has('triage_intents');
    const count = (condition: string, alias: keyof Counts) => `count(CASE WHEN ${condition} THEN 1 END) AS ${alias}`;
    const sourceCounts = db.prepare(`SELECT count(*) sources,
      ${count("mode='off'", 'disabled')},
      ${count("mode!='off' AND error_code IS NULL AND last_success_at IS NOT NULL", 'healthy')},
      ${count("mode!='off' AND error_code IS NULL AND last_success_at IS NULL", 'waiting')},
      ${count("mode!='off' AND error_code IS NOT NULL AND retry_at IS NOT NULL", 'backoff')},
      ${count("mode!='off' AND error_code IS NOT NULL AND retry_at IS NULL", 'errors')}
      FROM sources`).get();
    const reviewed = review ? 'r.disposition' : 'NULL';
    const intentState = intents ? 't.state' : 'NULL';
    const itemCounts = db.prepare(`SELECT count(*) observations,
      ${count('d.disposition IS NOT NULL', 'handled')},
      ${count('d.disposition IS NULL AND i.eligible=1', 'pending')},
      ${count('d.disposition IS NULL AND i.eligible=0', 'passive')},
      ${count(`d.disposition IS NULL AND ${intentState} IN ('uncertain','blocked')`, 'needsReconciliation')},
      ${count(`${reviewed} IS NOT NULL`, 'reviewed')},
      ${count(`${reviewed} IS NULL`, 'unreviewed')},
      ${count(`${reviewed}='pass'`, 'pass')},
      ${count(`${reviewed}='consider'`, 'consider')},
      ${count(`${reviewed}='ask'`, 'ask')}
      FROM items i LEFT JOIN decisions d USING(source_key,event_id,revision)
      ${review ? 'LEFT JOIN review_dispositions r USING(source_key,event_id,revision)' : ''}
      ${intents ? 'LEFT JOIN triage_intents t USING(source_key,event_id,revision)' : ''}`).get();
    db.exec('COMMIT');
    return { ...sourceCounts, ...itemCounts } as Counts;
  } finally { db.close(); }
}

/** All counts refer to committed local records, not live service status. Each DB
 * has its own read transaction; the fleet is not a distributed atomic snapshot. */
export function readFleetSnapshot(inputs: readonly FleetInbox[], now = new Date()) {
  if (!inputs.length || inputs.length > maxInboxes) throw new Error('invalid_fleet_size');
  const labels = new Set<string>(), files = new Set<string>();
  const totals = emptyCounts();
  const inboxes = inputs.map(({ label, dbPath }) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,63}$/.test(label) || labels.has(label)) throw new Error('invalid_or_duplicate_label');
    labels.add(label);
    // Do not count symlink or hardlink aliases twice, nor open directories/devices.
    let counts: Counts;
    try {
      const path = realpathSync(dbPath);
      const stat = statSync(path, { bigint: true });
      if (!stat.isFile()) throw new Error('not_file');
      const identity = `${stat.dev}:${stat.ino}`;
      if (files.has(identity)) throw new Error('duplicate_file');
      files.add(identity);
      counts = readInbox(path);
    } catch { throw new Error(`inbox_unavailable: ${label}`); }
    for (const key of Object.keys(totals) as (keyof Counts)[]) totals[key] += counts[key];
    return { label, ...counts };
  });
  return { at: now.toISOString(), totals: { inboxes: inboxes.length, ...totals }, inboxes };
}

const column = (label: string, field: string) => ({ label, field });
const table = (columns: ReturnType<typeof column>[]) => ({ type: 'Table', props: { rows: { $state: '/data/snapshot/inboxes' }, columns, filter: true, empty: 'No inboxes.' } });
const heading = (text: string) => ({ type: 'Heading', props: { text, level: 2 } });
const stat = (label: string, field: string) => ({ type: 'Stat', props: { label, value: { $state: `/data/snapshot/totals/${field}` } } });
export function fleetView() {
  return { root: 'root', data: { snapshot: { file: 'instruments/data/activity-fleet.json' } }, elements: {
    root: { type: 'Stack', props: {}, children: ['title', 'notice', 'counts', 'healthHeader', 'health', 'activeHeader', 'active', 'reviewHeader', 'review'] },
    title: { type: 'Heading', props: { level: 1, text: 'Activity fleet' } },
    notice: { type: 'Note', props: { kind: 'info', text: { $template: 'Read-only refresh started at ${/data/snapshot/at}. Health is last recorded, not live. Review is independent of active decisions; counts are local revisions, not globally unique events.' } } },
    counts: { type: 'Grid', props: { columns: 3 }, children: ['inboxes', 'sources', 'observations', 'pending', 'reconcile', 'unreviewed'] },
    inboxes: stat('Inboxes', 'inboxes'), sources: stat('Sources', 'sources'), observations: stat('Observed revisions', 'observations'),
    pending: stat('Eligible unresolved', 'pending'), reconcile: stat('Needs reconciliation (unresolved)', 'needsReconciliation'), unreviewed: stat('Not reviewed', 'unreviewed'),
    healthHeader: heading('Last recorded source health'),
    health: table([column('Inbox', 'label'), column('Sources', 'sources'), column('OK', 'healthy'), column('No result', 'waiting'), column('Backoff', 'backoff'), column('Error', 'errors'), column('Disabled', 'disabled')]),
    activeHeader: heading('Active decision state'),
    active: table([column('Inbox', 'label'), column('Observations', 'observations'), column('Handled', 'handled'), column('Eligible unresolved', 'pending'), column('Passive unresolved', 'passive'), column('Needs reconciliation (overlap)', 'needsReconciliation')]),
    reviewHeader: heading('Independent review ledger'),
    review: table([column('Inbox', 'label'), column('Unreviewed', 'unreviewed'), column('Reviewed', 'reviewed'), column('Pass', 'pass'), column('Consider', 'consider'), column('Ask', 'ask')]),
  } };
}

function atomicJson(path: string, value: unknown) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

export function refreshFleetView(inputs: readonly FleetInbox[], taskDir: string) {
  const snapshot = readFleetSnapshot(inputs);
  const instruments = join(taskDir, 'instruments');
  const viewPath = join(instruments, 'activity-fleet.json');
  const snapshotPath = join(instruments, 'data', 'activity-fleet.json');
  // Guard accidental publication over a supplied database (including aliases).
  for (const target of [viewPath, snapshotPath]) if (existsSync(target)) {
    const output = statSync(target, { bigint: true });
    for (const { dbPath } of inputs) {
      const input = statSync(dbPath, { bigint: true });
      if (output.dev === input.dev && output.ino === input.ino) throw new Error('output_overlaps_input');
    }
  }
  mkdirSync(join(instruments, 'data'), { recursive: true, mode: 0o700 });
  atomicJson(viewPath, fleetView());
  atomicJson(snapshotPath, snapshot);
  return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [taskDir, ...pairs] = process.argv.slice(2);
  if (!taskDir || !pairs.length || pairs.length % 2) {
    console.error('Usage: node examples/activity/fleet-view.ts <task-dir> <label> <inbox.sqlite> [<label> <inbox.sqlite> ...]');
    process.exitCode = 2;
  } else {
    try {
      const inputs = Array.from({ length: pairs.length / 2 }, (_, i) => ({ label: pairs[2*i], dbPath: pairs[2*i+1] }));
      refreshFleetView(inputs, taskDir);
    } catch { console.error('fleet_refresh_failed'); process.exitCode = 1; }
  }
}
