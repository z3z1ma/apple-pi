import type { CommandRecord, InferenceScope, StoredEntry, StackEdit } from "./api.ts";

function coalesced<T>(read: () => Promise<T>, merge: (result: T) => void) {
  let running = false;
  let again = false;
  let closed = false;
  async function refresh() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      const result = await read().catch(() => null);
      if (!closed && result !== null) merge(result);
    } while (again && !closed);
    running = false;
  }
  return {
    refresh,
    close: () => {
      closed = true;
    },
  };
}

// Completed inferences and script calls are immutable. Request everything after the
// settled prefix, including previously outstanding calls (which can finish out of order).
// A busy record needs at most one in-flight read and one trailing refresh.
export function recordTail<T extends { id: number }>(
  read: (after: number) => Promise<T[]>,
  pending: (row: T) => boolean,
  publish: (rows: T[]) => void,
) {
  let rows: T[] = [];
  let settled = 0;
  let initial = true;
  function merge(after: number, tail: T[]) {
    // A new window may contain no attempts. Clear the previous window on
    // that first successful response, not when starting the request.
    if (initial || tail.length || settled < rows.length) {
      initial = false;
      // Older hosts ignore the cursor and send every row.
      if (tail.length && tail[0]!.id <= after) settled = 0;
      rows = rows.slice(0, settled).concat(tail);
      while (settled < rows.length && !pending(rows[settled]!)) settled++;
      publish(rows);
    }
  }
  return coalesced(
    () => read(rows[settled - 1]?.id ?? 0),
    (tail) => merge(rows[settled - 1]?.id ?? 0, tail),
  );
}

// A long-lived pipe must not pin the whole history. Revisit just outstanding commands,
// including failed expectations whose fork entry is recorded separately after exit.
export function commandActivity(
  read: (after: number, pending: number[]) => Promise<{ rows: CommandRecord[]; views: number[] } | CommandRecord[]>,
  publish: (rows: CommandRecord[]) => void,
) {
  let after = 0;
  let views: number[] = [];
  const pending = new Set<number>();
  const byId = new Map<number, CommandRecord>();
  function update(row: CommandRecord, isView: boolean) {
    after = Math.max(after, row.id);
    if (!isView && (!row.ended_at || (row.mismatch && !row.fork_entry_id))) pending.add(row.id);
    else pending.delete(row.id);
    const prior = byId.get(row.id);
    if (prior && JSON.stringify(prior) === JSON.stringify(row)) return false;
    byId.set(row.id, row);
    return true;
  }
  function merge(batch: { rows: CommandRecord[]; views: number[] } | CommandRecord[]) {
    // An older host ignores cursors. Ask for another snapshot on the next refresh, too.
    if (Array.isArray(batch)) {
      after = 0;
      pending.clear();
      byId.clear();
      views = [];
      return publish(batch);
    }
    const current = new Set(batch.views);
    let changed = false;
    const returned = new Set(batch.rows.map(({ id }) => id));
    // A source can change owners even between initial insert and the first reset.
    for (const id of [...views, ...pending]) {
      if (returned.has(id)) continue;
      pending.delete(id);
      changed = byId.delete(id) || changed;
    }
    views = batch.views;
    for (const row of batch.rows) if (update(row, current.has(row.id))) changed = true;
    if (changed) publish([...byId.values()].sort((a, b) => a.id - b.id));
  }
  return coalesced(() => {
    // Bound the URL even on hosts with unusually many simultaneous pipes.
    return pending.size > 256 ? read(0, []) : read(after, [...pending]);
  }, merge);
}

// A provider can reuse a call ID. Preserve the first matching command and first
// mismatch used by detail rows; timing summaries use the latest command.
export function commandIndex(records: CommandRecord[]) {
  const first = new Map<string, CommandRecord>();
  const mismatch = new Map<string, CommandRecord>();
  const latest = new Map<string, CommandRecord>();
  for (const row of records) {
    if (!first.has(row.call_id)) first.set(row.call_id, row);
    if (row.mismatch && !mismatch.has(row.call_id)) mismatch.set(row.call_id, row);
    latest.set(row.call_id, row);
  }
  return { first, mismatch, latest };
}
export type CommandIndex = ReturnType<typeof commandIndex>;

// Reserve room for the next history pages. Growing the span geometrically
// avoids resetting the settled cursor for each page or each live append.
export function inferenceScope(entries: StoredEntry[], edits: StackEdit[], atEnd: boolean): InferenceScope | null {
  if (!entries.length) return null;
  const block = 2 ** Math.ceil(Math.log2(Math.max(128, entries.length)));
  const from = Math.floor(entries[0]!.seq / block) * block;
  const through = atEnd ? Number.MAX_SAFE_INTEGER : (Math.floor(entries.at(-1)!.seq / block) + 1) * block - 1;
  if (from === 0 && atEnd) return {};
  const include = editAttempts(entries, edits);
  // Fall back to the full history for unusually edit-dense windows. Old
  // hosts also return the full history when they don't recognize the scope.
  if (include.size > 128) return {};
  return { from, through, ...(include.size ? { include: [...include] } : {}) };
}

function editAttempts(entries: StoredEntry[], edits: StackEdit[]) {
  const versions = new Set(entries.map((row) => row.stack_version_id));
  const include = new Set<number>();
  for (const edit of edits) {
    if (!versions.has(edit.id)) continue;
    if (edit.before !== null) include.add(edit.before);
    if (edit.after !== null) include.add(edit.after);
  }
  return include;
}
