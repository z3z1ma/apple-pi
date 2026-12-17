import type { CommandRecord } from "./api.ts";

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
  function merge(after: number, tail: T[]) {
    if (tail.length || settled < rows.length) {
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

// A long-lived monitor must not pin the whole history. Revisit just outstanding commands,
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
    // Bound the URL even on hosts with unusually many simultaneous monitors.
    return pending.size > 256 ? read(0, []) : read(after, [...pending]);
  }, merge);
}
