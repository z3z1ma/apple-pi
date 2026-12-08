// An inert local projection. Opening the instrument only reads a file; refresh is an explicit CLI action.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const limit = 500;
const column = (label: string, field: string, format?: string) => ({ label, field, ...(format ? { format } : {}) });
const table = (name: string, columns: ReturnType<typeof column>[], empty: string) => ({
  type: 'Table', props: { rows: { $state: `/data/snapshot/${name}` }, columns, filter: true, empty },
});
const heading = (text: string) => ({ type: 'Heading', props: { text, level: 2 } });
const stat = (label: string, field: string) => ({ type: 'Stat', props: { label, value: { $state: `/data/snapshot/totals/${field}` } } });

export function activityView() {
  return {
    root: 'root', data: { snapshot: { file: 'instruments/data/activity.json' } },
    elements: {
      root: { type: 'Stack', props: {}, children: ['title', 'notice', 'counts', 'sourceHeader', 'sources', 'itemHeader', 'items', 'effectHeader', 'effects'] },
      title: { type: 'Heading', props: { text: 'Activity inbox', level: 1 } },
      notice: { type: 'Note', props: { kind: 'info', text: { $template: `Read-only snapshot at \${/data/snapshot/at}. Explicit refresh required. Tables show up to ${limit} rows each; totals cover all observations. Source health is last recorded, not current service liveness.` } } },
      counts: { type: 'Grid', props: { columns: 3 }, children: ['total', 'pending', 'review', 'passive', 'handled', 'age'] },
      total: stat('Observed revisions', 'total'), pending: stat('Eligible unresolved', 'pending'),
      review: stat('Requires review (unresolved)', 'review'), passive: stat('Passive unresolved', 'passive'),
      handled: stat('Terminal decisions', 'handled'), age: stat('Oldest eligible unresolved (seconds)', 'oldestSeconds'),
      sourceHeader: heading('Last recorded source health'),
      sources: table('sources', [column('Source', 'source_key'), column('Mode', 'mode'), column('Health', 'health', 'status'), column('Polls', 'poll_count'), column('Cursor version', 'cursor_version'), column('Last attempt', 'last_attempt_at'), column('Last success', 'last_success_at'), column('Errors', 'consecutive_errors'), column('Error code', 'error_code'), column('Retry at', 'retry_at')], 'No registered sources.'),
      itemHeader: heading('Observations and dispositions'),
      items: table('items', [column('Observation #', 'seq'), column('Source', 'source_key'), column('Received', 'received_at'), column('State', 'state', 'status'), column('Intent state', 'intent_state'), column('Review reason', 'review_reason'), column('Proposed disposition', 'proposed_disposition'), column('Disposition', 'disposition'), column('Intent', 'intent_id'), column('Decision evidence', 'target_ref', 'ref')], 'No observations.'),
      effectHeader: heading('Dispatch evidence'),
      effects: table('effects', [column('Intent', 'intent_id'), column('Kind', 'kind'), column('State', 'state', 'status'), column('Observed evidence', 'ref', 'ref')], 'No recorded dispatch effects.'),
    },
  };
}

// Select metadata only. Raw remote bodies, actor, URL, cursor, scope, decision prose,
// effect payloads and policy content are intentionally omitted from the projection.
// A DB prior to installing the triage ledger is also viewable.
export function readActivitySnapshot(dbPath: string, now = new Date()) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 3000; BEGIN;');
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) throw new Error('unknown_schema_version');
    const hasLedger = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='triage_intents'").get();
    const joinLedger = hasLedger ? 'LEFT JOIN triage_intents t USING(source_key,event_id,revision)' : '';
    const intentState = hasLedger ? 't.state' : 'NULL';
    // Fixed, content-free classes only; never expose arbitrary decision prose.
    const reviewReason = hasLedger ? `CASE WHEN t.state IN ('blocked','uncertain') THEN CASE
      WHEN t.detail='Current authority missing' THEN 'authority_missing'
      WHEN t.detail='Effect payload changed' THEN 'payload_changed'
      WHEN t.detail='Concurrent attempt; reconcile' THEN 'concurrent_attempt'
      WHEN t.detail LIKE '%: absent after attempt; no automatic replay' THEN 'unobserved_attempt'
      WHEN t.detail LIKE '%: not observed' THEN 'unobserved_effect'
      ELSE 'evidence_unavailable' END END` : 'NULL';
    const state = `CASE WHEN d.disposition IS NOT NULL THEN 'handled' WHEN ${intentState} IN ('uncertain','blocked') THEN 'review_required' WHEN ${intentState} = 'prepared' THEN 'prepared' WHEN i.eligible=1 THEN 'pending' ELSE 'passive' END`;
    const from = `FROM items i LEFT JOIN decisions d USING(source_key,event_id,revision) ${joinLedger}`;
    const totals = db.prepare(`SELECT count(*) total,
      count(CASE WHEN d.disposition IS NOT NULL THEN 1 END) handled,
      count(CASE WHEN d.disposition IS NULL AND i.eligible=1 THEN 1 END) pending,
      count(CASE WHEN d.disposition IS NULL AND i.eligible=0 THEN 1 END) passive,
      count(CASE WHEN d.disposition IS NULL AND ${intentState} IN ('uncertain','blocked') THEN 1 END) review,
      min(CASE WHEN d.disposition IS NULL AND i.eligible=1 THEN i.received_at END) oldest ${from}`).get()!;
    const { oldest } = totals;
    const counts = { total: Number(totals.total), pending: Number(totals.pending), passive: Number(totals.passive), handled: Number(totals.handled), review: Number(totals.review) };
    const sources = db.prepare(`SELECT source_key,mode,poll_count,cursor_version,last_attempt_at,last_success_at,consecutive_errors,error_code,retry_at,
      CASE WHEN mode='off' THEN 'disabled' WHEN error_code IS NOT NULL AND retry_at IS NOT NULL THEN 'backoff' WHEN error_code IS NOT NULL THEN 'error' WHEN last_success_at IS NOT NULL THEN 'ok' ELSE 'pending' END health
      FROM sources ORDER BY source_key LIMIT ${limit}`).all();
    const items = db.prepare(`SELECT i.seq,i.source_key,i.received_at,${state} state,d.disposition,CASE WHEN d.disposition!='pass' THEN d.target_ref END target_ref,${reviewReason} review_reason,${hasLedger ? 't.disposition' : 'NULL'} proposed_disposition,${intentState} intent_state,${hasLedger ? 't.id' : 'NULL'} intent_id
      ${from} ORDER BY CASE WHEN d.disposition IS NULL AND i.eligible=1 THEN 0 ELSE 1 END,i.seq DESC LIMIT ${limit}`).all();
    const effects = hasLedger ? db.prepare(`SELECT intent_id,kind,state,CASE WHEN state='observed' THEN ref ELSE NULL END ref FROM triage_effects ORDER BY intent_id,kind LIMIT ${limit}`).all() : [];
    const safeRef = (value: unknown) => typeof value === 'string' && /^(task:[1-9]\d*|link:[1-9]\d*|message:[1-9]\d*|file:[^\r\n]+)$/.test(value) ? value : null;
    for (const row of items) row.target_ref = safeRef(row.target_ref);
    for (const row of effects) row.ref = safeRef(row.ref);
    db.exec('COMMIT');
    return { at: now.toISOString(), totals: { ...counts, oldestSeconds: oldest === null || !Number.isFinite(Date.parse(String(oldest))) ? null : Math.max(0, Math.floor((now.getTime() - Date.parse(String(oldest))) / 1000)) }, sources, items, effects };
  } finally { db.close(); }
}

function atomicJson(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}

export function refreshActivityView(dbPath: string, taskDir: string) {
  const snapshot = readActivitySnapshot(dbPath);
  const instruments = join(taskDir, 'instruments');
  mkdirSync(join(instruments, 'data'), { recursive: true });
  atomicJson(join(instruments, 'data', 'activity.json'), snapshot);
  atomicJson(join(instruments, 'activity.json'), activityView());
  return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dbPath, taskDir, ...extra] = process.argv.slice(2);
  if (!dbPath || !taskDir || extra.length) {
    console.error('Usage: node examples/activity/view.ts <inbox.sqlite> <activity-task-dir>');
    process.exitCode = 2;
  } else refreshActivityView(dbPath, taskDir);
}
