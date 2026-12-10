import { Type, type Static } from "typebox";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store } from "./store.ts";

const expectedSchema = Type.Optional(Type.Union([Type.Integer(), Type.Null()]));
const mutationSchema = Type.Object({
  key: Type.String(),
  value: Type.Optional(Type.Unknown()),
  remove: Type.Optional(Type.Boolean()),
  expected: expectedSchema,
});
const parameters = Type.Object({
  task: Type.Integer(),
  key: Type.Optional(Type.String()),
  prefix: Type.Optional(Type.String()),
  value: Type.Optional(Type.Unknown()),
  remove: Type.Optional(Type.Boolean()),
  expected: expectedSchema,
  snapshot: Type.Optional(Type.Boolean()),
  at: Type.Optional(Type.Integer({ minimum: 0 })),
  transaction: Type.Optional(Type.Array(mutationSchema, { minItems: 1, maxItems: 128 })),
});
type Input = Static<typeof parameters>;

const decoded = (row: ReturnType<Store["readTaskState"]>[number] | null) =>
  row && { ...row, value: JSON.parse(row.value) as unknown };

function checkKey(key?: string) {
  if (key !== undefined && (!key.trim() || key.length > 200))
    throw new Error("State key or prefix needs 1–200 characters.");
}
function encode(value: unknown, remove: boolean) {
  if (remove && value !== undefined) throw new Error("Provide value or remove:true, not both.");
  if (remove) return null;
  if (value === undefined) return undefined;
  const encoded = JSON.stringify(value);
  if (encoded === undefined || Buffer.byteLength(encoded) > 16384)
    throw new Error("A state value must be JSON no larger than 16 KiB; use a task file for longer content.");
  return encoded;
}
function mutation(input: Static<typeof mutationSchema>) {
  const { key, value, remove = false, expected } = input;
  checkKey(key);
  const encoded = encode(value, remove);
  if (encoded === undefined && expected === undefined)
    throw new Error("A transaction entry needs a mutation or an expected revision.");
  return { key, ...(encoded === undefined ? {} : { value: encoded }), ...(expected === undefined ? {} : { expected }) };
}

export function taskStateOperation(store: Store, changed: () => void) {
  function transact(caller: Caller, task: number, entries: Static<typeof mutationSchema>[]) {
    const result = store.transactTaskState(task, entries.map(mutation), {
      actor: caller.trajectory?.id ?? null,
      ...caller.position(),
    });
    if (result.applied) changed();
    const records = result.records.map((r) => ({ key: r.key, current: decoded(r.current) }));
    return {
      text: `${result.applied ? "Applied" : "Revision mismatch"}. ${JSON.stringify(records)}`,
      ...result,
      records,
    };
  }
  function read({ task, key, prefix, snapshot, at }: Input) {
    if (snapshot || at !== undefined) {
      const result = store.snapshotTaskState(task, key, prefix, at);
      const states = result.states.map(decoded);
      return { text: JSON.stringify({ cursor: result.cursor, states }), cursor: result.cursor, states };
    }
    const states = store.readTaskState(task, key, prefix).map(decoded);
    if (key === undefined) return { text: JSON.stringify(states), states };
    const current = states[0] ?? null;
    return { text: current ? JSON.stringify(current) : `Task ${task}: ${key} is absent.`, current };
  }
  function checkTransaction(input: Input, writing: boolean) {
    if (writing || input.key !== undefined || input.prefix !== undefined || input.snapshot || input.at !== undefined)
      throw new Error("Use transaction alone with task.");
  }
  function write(caller: Caller, input: Input, encoded: string | null | undefined) {
    const { task, key, prefix, snapshot, at, expected } = input;
    if (encoded === undefined) throw new Error("expected is only for a write or removal.");
    if (key === undefined || prefix !== undefined || snapshot || at !== undefined)
      throw new Error("A state write needs a key, without prefix or snapshot.");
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
  function run(caller: Caller, input: Input) {
    const { task, key, prefix, value, remove = false, expected, transaction } = input;
    checkKey(key);
    checkKey(prefix);
    if (key !== undefined && prefix !== undefined) throw new Error("Use key or prefix, not both.");
    const encoded = encode(value, remove);
    const writing = encoded !== undefined || expected !== undefined;
    if (transaction !== undefined) {
      checkTransaction(input, writing);
      return transact(caller, task, transaction);
    }
    return writing ? write(caller, input, encoded) : read(input);
  }
  return defineOperation({
    name: "task_state",
    description:
      "Read or change lightweight task-local JSON state. Omit key to list; prefix lists a slash-delimited subtree including its exact key. Supply value (including JSON null) to write, remove:true to delete. expected is the current revision number or null for absence. transaction is an atomic array of unique-key writes/removals or expected-only guards: all comparisons must pass before any write. snapshot:true (or at:<cursor>) returns a consistent states array and global event cursor; use cursor with select task_state.after to watch historical changes, including deletions. Query task_state and task_state_events for records. Changes only wake matching select waits.",
    parameters,
    run,
  });
}
