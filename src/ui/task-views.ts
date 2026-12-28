import { useEffect, useMemo, useRef, useState } from "react";
import { taskViewBatchSize } from "../browser-contract.ts";
import { instruments, taskViews, type HostState, type TaskInfo, type Instrument } from "./api.ts";
import { indexOf } from "./facts.ts";
import { session } from "./identity.ts";
import { taskViewQueue } from "./task-view-queue.ts";

// Status changes, brief edits and entries from participants currently focused here.
export function movedAt(state: HostState, task: TaskInfo) {
  let latest = task.status_changed_at ?? task.created_at;
  if (task.description_changed_at && task.description_changed_at > latest) latest = task.description_changed_at;
  const { byId } = indexOf(state);
  for (const participant of task.participants) {
    if (!participant.focused) continue;
    const at = byId.get(participant.id)?.last_entry_at;
    if (at && at > latest) latest = at;
  }
  return latest;
}

// Older remote hosts have neither the endpoint nor the invalidation stream.
async function legacyViews(ids: number[], signal: AbortSignal) {
  return Object.fromEntries(
    await Promise.all(ids.map(async (id) => [id, await instruments(id, signal).catch(() => [])] as const)),
  );
}

export function useTaskViews(state: HostState | undefined, tasks: TaskInfo[] | undefined) {
  const [views, setViews] = useState(new Map<number, Instrument[]>());
  const queue = useRef<ReturnType<typeof taskViewQueue<Instrument[]>> | null>(null);
  const enabled = !!tasks && session()?.person.role === "owner";
  const changes = state?.taskViewChanges;
  const revisions = useMemo(() => changes && new Map(changes.map(({ id, revision }) => [id, revision])), [changes]);
  const batch = !!revisions;
  useEffect(() => {
    if (!enabled) return;
    const reads = taskViewQueue<Instrument[]>(
      batch ? taskViewBatchSize : 4,
      batch ? taskViews : legacyViews,
      (updates) =>
        setViews((prior) => {
          // Missing and empty are the same in the register. Most directories
          // have no instruments; don't commit a new map for each empty batch.
          let next = prior;
          for (const [id, list] of updates) {
            if (!list.length && !prior.has(id)) continue;
            if (next === prior) next = new Map(prior);
            if (list.length) next.set(id, list);
            else next.delete(id);
          }
          return next;
        }),
    );
    queue.current = reads;
    return () => {
      reads.close();
      queue.current = null;
      setViews(new Map());
    };
  }, [enabled, batch, state?.host.started_at]);
  useEffect(() => {
    if (!tasks || !state || !queue.current) return;
    queue.current.request(
      new Map(tasks.map((task) => [task.id, revisions ? String(revisions.get(task.id) ?? 0) : movedAt(state, task)])),
    );
  }, [enabled, tasks, revisions, state?.host.started_at, batch ? undefined : state?.trajectories]);
  return views;
}
