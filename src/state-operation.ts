import { expandReferences } from "./references.ts";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { expectedPins, maxReferenceLength, stateScopeSchema } from "./core/revision.ts";
import { parseDirectionRef } from "./core/direction-path.ts";
import { validStateKey, stateRef } from "./core/state-ref.ts";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store } from "./store.ts";

const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const writeFields = {
  value: Type.Optional(Type.Unknown()),
  remove: Type.Optional(Type.Boolean()),
  expected: Type.Optional(Type.Union([revision, Type.Null()])),
  refs: Type.Optional(Type.Array(Type.String({ maxLength: maxReferenceLength }), { maxItems: 128 })),
};
const mutationSchema = Type.Object({ key: Type.String(), ...writeFields }, { additionalProperties: false });
const parameters = Type.Object(
  {
    scope: Type.Optional(stateScopeSchema),
    ref: Type.Optional(Type.String()),
    key: Type.Optional(Type.String()),
    prefix: Type.Optional(Type.String()),
    ...writeFields,
    expected: Type.Optional(Type.Union([expectedPins, revision, Type.Null()])),
    snapshot: Type.Optional(Type.Boolean()),
    at: Type.Optional(Type.Integer({ minimum: 0 })),
    transaction: Type.Optional(Type.Array(mutationSchema, { minItems: 1, maxItems: 128 })),
  },
  { additionalProperties: false },
);
type Input = Static<typeof parameters>;

// SDK coercion would turn expected:0 or false into null (an absence guard).
const guards = Type.Object({
  expected: parameters.properties.expected,
  transaction: Type.Optional(Type.Array(Type.Object({ expected: writeFields.expected }))),
});

const decoded = (row: ReturnType<Store["readState"]>[number]) => ({
  ...row,
  value: JSON.parse(row.value) as unknown,
});

function checkKey(key?: string) {
  if (key !== undefined && !validStateKey(key))
    throw new Error("State key or prefix needs 1–200 valid characters without NUL.");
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
  const { key, value, remove = false, expected, refs } = input;
  checkKey(key);
  const encoded = encode(value, remove);
  if (encoded === undefined && expected === undefined)
    throw new Error("A transaction entry needs a mutation or an expected revision.");
  if (value === undefined && refs !== undefined) throw new Error("refs require a value.");
  return {
    key,
    ...(refs === undefined ? {} : { refs }),
    ...(encoded === undefined ? {} : { value: encoded }),
    ...(expected === undefined ? {} : { expected }),
  };
}

function hasWrite({ value, remove, expected, refs }: Input) {
  return value !== undefined || remove || expected !== undefined || refs !== undefined;
}

function single({ key, expected, ...fields }: Input) {
  if (key === undefined || (fields.value === undefined && !fields.remove))
    throw new Error("A state write needs a key and value or remove:true.");
  return mutation({ ...fields, key, ...(expected === undefined || Array.isArray(expected) ? {} : { expected }) });
}

function entries(input: Input) {
  const { transaction, key, prefix, snapshot, at, expected, ...fields } = input;
  if (prefix !== undefined || snapshot || at !== undefined) throw new Error("Write without prefix or snapshot.");
  if (transaction !== undefined) {
    if (key !== undefined || hasWrite(fields) || (expected !== undefined && !Array.isArray(expected)))
      throw new Error("Use transaction alone with scope and optional expected pins.");
    return transaction.map(mutation);
  }
  return [single(input)];
}

export function stateOperation(store: Store, changed: () => void) {
  function write(caller: Caller, scope: string, input: Input) {
    if (scope.startsWith("app:")) throw new Error("Only that app can write its state. Use applePi.app.state.");
    const writes = entries(input);
    if (scope === "workspace" && writes.some((m) => m.value !== undefined && parseDirectionRef(stateRef(scope, m.key))))
      throw new Error("Use direction for proposals and investigations. Only an owner can put direction into effect.");
    const result = store.transactState(
      scope,
      writes.map((entry) =>
        entry.refs ? { ...entry, refs: expandReferences(entry.refs, store.referenceRules().rules) } : entry,
      ),
      {
        actor: caller.trajectory?.id ?? null,
        ...caller.position(),
      },
      Array.isArray(input.expected) ? input.expected : undefined,
    );
    if (result.applied) changed();
    const records = result.records.map((r) => ({ key: r.key, current: r.current && decoded(r.current) }));
    const status = result.applied ? "Applied" : `Revision mismatch: ${JSON.stringify(result.conflicts)}`;
    if (input.transaction) return { text: `${status}. ${JSON.stringify(records)}`, ...result, records };
    const current = records[0]!.current;
    return {
      text: `${status}. Current: ${JSON.stringify(current)}.`,
      applied: result.applied,
      conflicts: result.conflicts,
      current,
    };
  }
  function read(scope: string, { key, prefix, snapshot, at }: Input) {
    checkKey(key);
    checkKey(prefix);
    if (key !== undefined && prefix !== undefined) throw new Error("Use key or prefix, not both.");
    if (snapshot || at !== undefined) {
      const result = store.snapshotState(scope, key, prefix, at);
      const states = result.states.map(decoded);
      return { text: JSON.stringify({ cursor: result.cursor, states }), cursor: result.cursor, states };
    }
    const states = store.readState(scope, key, prefix).map(decoded);
    if (key === undefined) return { text: JSON.stringify(states), states };
    const current = states[0] ?? null;
    return { text: current ? JSON.stringify(current) : `${scope}: ${key} is absent.`, current };
  }
  function run(caller: Caller, input: Input) {
    if (input.ref !== undefined) {
      if (Object.keys(input).length !== 1) throw new Error("Use ref alone to read an exact state revision.");
      const current = decoded(store.readStateRevision(input.ref));
      return { text: JSON.stringify(current), current };
    }
    const { scope } = input;
    if (scope === undefined) throw new Error("Provide a scope or an exact state ref.");
    return input.transaction || hasWrite(input) ? write(caller, scope, input) : read(scope, input);
  }
  return defineOperation({
    name: "state",
    description:
      "Shared JSON in scope workspace, task:<id> agent:<local UUID> or read-only app:<appId>. List all or slash prefix; read key, set value (including null) or remove:true. Read exact state:scope/key@N via ref alone. refs cite inputs (pin state values). expected: revision (null=absent) or array of state:scope/key@N, state:scope/key@absent or decision:N@R pins. Atomic transaction: unique keys, writes or guards. Identical writes coalesce. snapshot:true or at:cursor returns states and global cursor; watch deletions too via select state.after.",
    parameters,
    prepareArguments(input) {
      if (!Value.Check(guards, input))
        throw new Error(
          "Use a positive revision or null for expected. At the top level, expected can also be an array of exact pins.",
        );
      return input;
    },
    run,
  });
}
