import { Type } from "typebox";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store } from "./store.ts";

export function coordinationOperations(store: Store, changed: () => void) {
  const decoded = (row: ReturnType<Store["readTaskState"]>[number] | null) =>
    row && { ...row, value: JSON.parse(row.value) as unknown };

  function readState(task: number, key?: string) {
    if (key === undefined) {
      const states = store.readTaskState(task).map(decoded);
      return { text: JSON.stringify(states), states };
    }
    const current = decoded(store.readTaskState(task, key)[0] ?? null);
    return { text: current ? JSON.stringify(current) : `Task ${task}: ${key} is absent.`, current };
  }

  function writeState(
    caller: Caller,
    task: number,
    key: string,
    value: unknown,
    remove: boolean,
    expected?: number | null,
  ) {
    const encoded = remove ? null : JSON.stringify(value);
    if (encoded === undefined || (encoded !== null && Buffer.byteLength(encoded) > 16384))
      throw new Error("A state value must be JSON no larger than 16 KiB; use a task file for longer content.");
    const { applied, current: row } = store.writeTaskState(task, key, encoded, expected, {
      actor: caller.trajectory?.id ?? null,
      ...caller.position(),
    });
    if (applied) changed();
    const current = decoded(row);
    return {
      text: `${applied ? "Applied" : "Revision mismatch"}. Current: ${JSON.stringify(current)}.`,
      applied,
      current,
    };
  }

  function checkState(key: string | undefined, value: unknown, remove: boolean, expected: number | null | undefined) {
    if (key !== undefined && (!key.trim() || key.length > 200)) throw new Error("State key needs 1–200 characters.");
    if (remove && value !== undefined) throw new Error("Provide value or remove:true, not both.");
    if (!remove && value === undefined && expected !== undefined)
      throw new Error("expected is only for a write or removal.");
  }

  function releaseClaim(resource: string, actor: string | null) {
    const result = store.releaseClaim(resource, actor);
    if (result.released) changed();
    const text = result.released
      ? `Released ${resource}.`
      : result.claim
        ? `Held by ${result.claim.owner}; not released.`
        : `${resource} is already free.`;
    return { text, ...result };
  }

  function acquireClaim(caller: Caller, resource: string, task: number | undefined) {
    const result = store.acquireClaim(resource, task ?? null, {
      actor: caller.trajectory?.id ?? null,
      ...caller.position(),
    });
    if (result.acquired) changed();
    const text = result.acquired
      ? `Claimed ${resource} (claim ${result.claim.id}).`
      : `${resource} already claimed by ${result.claim.owner}${result.claim.task_id === null ? "" : ` for task ${result.claim.task_id}`}.`;
    return { text, ...result };
  }

  return [
    defineOperation({
      name: "task_state",
      description:
        "Read or change lightweight task-local JSON state, independent of task.md and task status. Omit key to list; key alone reads. Supply value to write (including JSON null), or remove:true to delete. " +
        "For an atomic compare-and-set, expected is the current revision number, or null if the key must be absent. Returns applied:false if the comparison fails, with the current record. Keys and values are queryable through task_state (value is JSON text); task_state_events keeps revision history. Changes wake no one directly.",
      parameters: Type.Object({
        task: Type.Integer(),
        key: Type.Optional(Type.String()),
        value: Type.Optional(Type.Unknown()),
        remove: Type.Optional(Type.Boolean()),
        expected: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
      }),
      run: (caller, { task, key, value, remove = false, expected }) => {
        checkState(key, value, remove, expected);
        if (!remove && value === undefined) return readState(task, key);
        if (key === undefined) throw new Error("A state write needs a key.");
        return writeState(caller, task, key, value, remove, expected);
      },
    }),
    defineOperation({
      name: "claim",
      description:
        "Atomically take an advisory claim on an exact resource string, shared across the workspace; optionally associate it with a task. Only one owner at a time. Returns acquired:false and the active claim on contention. Repeated acquisition by the same owner with the same task is idempotent. " +
        "With release:true (omit task), release your claim; only the human can override another owner. Claims survive idle runs, host restarts and task changes; retirement releases that trajectory's claims. They do not enforce access to resources. Query active_claims for held claims and claims for their history.",
      parameters: Type.Object({
        resource: Type.String(),
        task: Type.Optional(Type.Integer()),
        release: Type.Optional(Type.Boolean()),
      }),
      run: (caller, { resource, task, release = false }) => {
        if (!resource.trim() || resource.length > 2048) throw new Error("Resource needs 1–2048 characters.");
        if (release) {
          if (task !== undefined) throw new Error("Omit task when releasing a claim.");
          return releaseClaim(resource, caller.trajectory?.id ?? null);
        }
        return acquireClaim(caller, resource, task);
      },
    }),
  ];
}
