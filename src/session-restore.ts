import { SessionManager, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { unansweredCalls } from "./stack.ts";
import type { Store, Trajectory } from "./store.ts";

type Row = { seq: number; entry: SessionEntry };

// Apple Pi supplies the actual model input in context_with_system. The SDK only
// needs selection state, system declarations, the open batch, and the durable
// leaf to parent its next append. A setup-only session must stay setup-only.
function resumeRows(store: Store, id: string) {
  const rows = new Map<number, Row>();
  function keep(row: Row | undefined) {
    if (row) rows.set(row.seq, row);
  }
  keep(store.transcriptWindow(id, {}, 1)[0]);
  keep(store.sessionMarker(id, "model_change"));
  keep(store.sessionMarker(id, "thinking_level_change"));
  const system = store.systemState(id);
  keep(system);
  const assistant = store.lastAssistantSeq(id);
  if (assistant !== undefined) {
    keep(store.entries(id, assistant - 1, assistant)[0]);
    for (const row of store.sessionRows(id, "toolResult", assistant)) keep(row);
  } else if (!system) keep(store.sessionMarker(id, "custom_message"));
  return [...rows.values()].sort((a, b) => a.seq - b.seq);
}

function managerFor(trajectory: Trajectory, entries: SessionEntry[]) {
  const { cwd, id, created_at: timestamp } = trajectory;
  return SessionManager.inMemory(cwd, { id }, [{ type: "session", version: 3, cwd, id, timestamp }, ...entries]);
}

function restore(store: Store, trajectory: Trajectory, full: boolean, seed?: Row[]) {
  const { id } = trajectory;
  if (full) return fullSession(store, trajectory);
  const history = seed ?? resumeRows(store, id);
  // Only the transient SDK branch is relinked. None of its seed entries will be
  // synced back to SQLite. In particular the last id is always the real leaf.
  const entries = history.map(({ entry }, i) => ({ ...entry, parentId: history[i - 1]?.entry.id ?? null }));
  const manager = managerFor(trajectory, entries);

  // Pi 1.9.1 uses byId.has() when allocating 8-hex-digit ids. There is no public
  // hook for this check. If the SDK changes representation, retain the full index.
  const index = (manager as unknown as { byId?: Map<string, SessionEntry> }).byId;
  if (!(index instanceof Map)) return fullSession(store, trajectory);
  const persisted = store.sessionIdCheck(id);
  index.has = (key) => Map.prototype.has.call(index, key) || persisted(key);
  return { history, entries, manager };
}

function fullSession(store: Store, trajectory: Trajectory) {
  const history = store.entries(trajectory.id);
  const entries = history.map(({ entry }) => entry);
  return { history, entries, manager: managerFor(trajectory, entries) };
}

function inheritedRepair(store: Store, parent: Trajectory | undefined, cut: number) {
  if (!parent) return false;
  const row = store.entries(parent.id, cut - 1, cut)[0];
  return row && store.recoveries.detached(row.stack_version_id);
}

function restoreSession(store: Store, trajectory: Trajectory, full: boolean, seed?: Row[]) {
  const { history, entries, manager } = restore(store, trajectory, full, seed);
  const last = history.at(-1)?.seq ?? -1;
  const cut = trajectory.parent_seq ?? -1;
  const parent = trajectory.parent_id && last <= cut ? store.trajectoryById(trajectory.parent_id) : undefined;
  const cutIndex = parent ? -1 : history.findLastIndex((row) => row.seq <= cut);
  // A fork cut inside recovery inherits the ordinary working history. A
  // detached call is absent there, so do not invent a result for it.
  if (inheritedRepair(store, parent, cut)) return { manager, synced: entries.length, nextSeq: last + 1 };
  // Never rerun a call inherited at a fresh fork cut or interrupted on a prior host.
  const text = parent
    ? `No result in this fork: ${trajectory.name} was forked from ${parent.name} at this call, before its result. It was not run here; whatever it did happened in ${parent.name}.`
    : "Interrupted: this call did not finish on the host that ran it. Its outcome is unknown; it was not run again.";
  for (const call of unansweredCalls(entries, cutIndex))
    manager.appendMessage({
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: "text", text }],
      isError: true,
      timestamp: Date.now(),
    });
  return { manager, synced: entries.length, nextSeq: last + 1 };
}

// Move the indexed reads off the wake path only for short timed waits. The 16
// single-use byte snapshots hold at most 4 MiB, never a session or provider. A
// different committed leaf invalidates the seed; model and editable stack are
// deliberately not cached. Expired snapshots are discarded on lookup/eviction.
export function sessionSeeds(store: Store, full: boolean) {
  const seeds = new Map<string, { seq: number; leaf: string; bytes: Buffer; expires: number }>();
  function prefetch(id: string, deadline: number, now = Date.now()) {
    if (full || deadline <= now || deadline > now + 30_000 || store.inTransaction()) return;
    const rows = resumeRows(store, id);
    const last = rows.at(-1);
    if (!last) return;
    const bytes = Buffer.from(JSON.stringify(rows));
    if (bytes.length > 256 * 1024) return;
    seeds.delete(id);
    if (seeds.size >= 16) seeds.delete(seeds.keys().next().value!);
    seeds.set(id, { seq: last.seq, leaf: last.entry.id, bytes, expires: deadline + 5_000 });
  }
  function resume(trajectory: Trajectory, now = Date.now()) {
    const { id } = trajectory;
    const seed = seeds.get(id);
    seeds.delete(id);
    const hit = seed && now <= seed.expires && store.sessionAtLeaf(id, seed.seq, seed.leaf);
    return restoreSession(store, trajectory, full, hit ? JSON.parse(seed.bytes.toString()) : undefined);
  }
  return { prefetch, resume };
}
