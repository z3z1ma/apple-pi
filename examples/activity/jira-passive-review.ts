// Human-local review only. No provider client, writer, CLI, export or host instrument.
import { DatabaseSync } from 'node:sqlite';

const knownCodes = new Set(['jira_cursor_invalid','jira_clock_invalid','jira_lookback_exceeded',
  'jira_denied','jira_rate_limited','jira_read_failed','jira_invalid_page','jira_invalid_record',
  'jira_order_invalid','jira_shadow_timeout','jira_shadow_incomplete','jira_shadow_failed',
  'invalid_page','invalid_record','revision_conflict','cursor_stalled']);
const invalid = () => new Error('jira_passive_review_unavailable');
function instant(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
    ? value : null;
}

/** One consistent read snapshot of a dedicated single-source Jira shadow inbox.
 * No source key, provider identity, cursor, scope, title, excerpt or arbitrary error text.
 * Counts are ledger facts, not proof of authorization, complete coverage or no external effects.
 * The bounded rows are latest by local insertion order, not Jira chronology.
 */
export function readJiraPassiveReview(dbPath: string, limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw invalid();
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=3000; BEGIN;');
      if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) throw invalid();
      const sources = db.prepare(`SELECT adapter,mode,cursor_version,poll_count,last_attempt_at,last_success_at,
        consecutive_errors,error_code,retry_at FROM sources LIMIT 2`).all();
      if (sources.length !== 1 || sources[0].adapter !== 'jira-shadow' || sources[0].mode !== 'list') throw invalid();
      const s = sources[0];
      const counts = db.prepare(`SELECT count(*) total,count(CASE WHEN eligible=0 THEN 1 END) passive,
        count(CASE WHEN eligible=1 AND d.disposition IS NULL THEN 1 END) pending,count(d.disposition) decided,
        count(CASE WHEN kind!='jira.issue.updated' OR actor IS NOT NULL OR url IS NOT NULL OR direct!=0
          OR NOT EXISTS(SELECT 1 FROM sources s WHERE s.source_key=i.source_key) THEN 1 END) unexpected
        FROM items i LEFT JOIN decisions d USING(source_key,event_id,revision)`).get()!;
      // Dedicated inbox should have no triage state at all, even if schema has been installed.
      let triageRows = 0;
      for (const table of ['triage_owner','triage_installation','triage_intents','triage_effects','triage_work']) {
        if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) {
          triageRows += Number(db.prepare(`SELECT count(*) n FROM ${table}`).get()!.n);
        }
      }
      const totals = { total:Number(counts.total), passive:Number(counts.passive), pending:Number(counts.pending),
        decided:Number(counts.decided), unexpected:Number(counts.unexpected), triageRows };
      const passiveOnly = totals.total===totals.passive && totals.pending===0 && totals.decided===0 && totals.unexpected===0 && triageRows===0;
      const rows = db.prepare(`SELECT seq,occurred_at,received_at FROM items WHERE eligible=0 ORDER BY seq DESC LIMIT ?`).all(limit)
        .map(r => ({ seq:Number(r.seq), occurredAt:instant(r.occurred_at), receivedAt:instant(r.received_at) }));
      const health = { cursorVersion:Number(s.cursor_version), pollCount:Number(s.poll_count),
        lastAttemptAt:instant(s.last_attempt_at), lastSuccessAt:instant(s.last_success_at), consecutiveErrors:Number(s.consecutive_errors),
        status:s.error_code!==null ? (s.retry_at===null?'held':'backoff') : s.last_success_at===null?'unobserved':'ok',
        code:s.error_code===null ? null : typeof s.error_code==='string' && knownCodes.has(s.error_code) ? s.error_code : 'unknown_error',
        retryAt:instant(s.retry_at) };
      db.exec('COMMIT');
      return { totals, passiveOnly, health, rows, omitted: totals.passive-rows.length };
    } finally { db.close(); }
  } catch { throw invalid(); } // do not propagate DB paths or raw diagnostic text
}
