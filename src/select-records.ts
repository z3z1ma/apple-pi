import { Value } from "typebox/value";
import type { MatchedLeaf } from "./core/tool-results.d.ts";
import { omitDecisionSource } from "./decision-room.ts";
import { hostPattern } from "./peer-address.ts";
import { taskCompletionFilter } from "./core/task-outcome.ts";
import { consultationTerminal } from "./core/consultation.ts";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Type, type Static } from "typebox";
import { validStateKey } from "./core/state-ref.ts";
import { stateScopeSchema } from "./core/revision.ts";
import { stateKeyFilter } from "./state-ledger.ts";
import type { Store } from "./store.ts";

const strict = { additionalProperties: false };
const cursor = Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const text = Type.Optional(Type.String());
const stateFilter = Type.Object(
  {
    scope: stateScopeSchema,
    key: text,
    prefix: text,
    after: cursor,
    value: Type.Optional(Type.Unknown()),
    absent: Type.Optional(Type.Boolean()),
  },
  strict,
);
const host = Type.Optional(Type.String({ pattern: hostPattern }));
const observation = Type.Object({ host, after: cursor, subject: text, task: Type.Optional(Type.Integer()) }, strict);
const link = Type.Object({ host, after: cursor, from: text, relation: text, to: text }, strict);
const artifactRevision = Type.Object({ host, path: Type.String(), after: cursor, revision: text }, strict);
export const taskResultLeaf = Type.Object(
  { task_result: Type.Object({ ...taskCompletionFilter.properties, host }, strict) },
  strict,
);
const durableLeaves = [
  Type.Object({ observation }, strict),
  Type.Object({ link }, strict),
  Type.Object({ artifact_revision: artifactRevision }, strict),
] as const;
export const remoteEventSchema = Type.Union([
  ...durableLeaves,
  taskResultLeaf,
  Type.Object({ agent_idle: Type.String() }, strict),
]);
export type RemoteEvent = Static<typeof remoteEventSchema>;
export function originFilter(event: object) {
  const fields = ["observation", "link", "artifact_revision", "task_result"];
  const field = fields.find((key) => Object.hasOwn(event, key));
  return field ? (event as Record<string, { host?: string }>)[field] : undefined;
}
export const recordLeaves = [
  Type.Object({ state: stateFilter }, strict),
  ...durableLeaves,
  Type.Object({ consultation: Type.Object({ id: Type.Integer() }, strict) }, strict),
  Type.Object({ elicitation: Type.Object({ id: Type.Integer(), after: cursor }, strict) }, strict),
] as const;
export type RecordLeaf = Static<(typeof recordLeaves)[number]>;

export function isRecordLeaf(event: object): event is RecordLeaf {
  return (
    "state" in event ||
    "observation" in event ||
    "link" in event ||
    "elicitation" in event ||
    "consultation" in event ||
    "artifact_revision" in event
  );
}
function valueMatches(filter: Static<typeof stateFilter>, value: SQLOutputValue) {
  if (value === null) return !Object.hasOwn(filter, "value") && filter.absent !== false;
  return (
    !filter.absent && (!Object.hasOwn(filter, "value") || isDeepStrictEqual(JSON.parse(String(value)), filter.value))
  );
}

// Keep exact stored references in receipts, but let either spelling watch the same decision.
function refFilter(ref: string | undefined) {
  const match = /^(decision|elicitation):([1-9]\d*(?:@[1-9]\d*)?(?:#.*)?)$/.exec(ref ?? "");
  return [
    ref ?? null,
    ref ?? null,
    match ? `${match[1] === "decision" ? "elicitation" : "decision"}:${match[2]}` : null,
  ] as const;
}

export function recordSelectStore(db: DatabaseSync) {
  // Pending waits are rechecked on unrelated host activity. Don't read or
  // decode presentation source and answer fields until the decision settles.
  const decision = db.prepare("SELECT status,revision,dismissed FROM elicitations WHERE id=?");
  const latest = db.prepare(
    "SELECT value,id AS revision FROM state_events WHERE scope=? AND key=? ORDER BY id DESC LIMIT 1",
  );
  return {
    selectDecision(id: number) {
      const row = decision.get(id);
      if (!row) throw new Error(`No elicitation ${id}.`);
      return row as { status: string; revision: number; dismissed: number };
    },
    selectStateValue(scope: string, key: string) {
      const row = latest.get(scope, key);
      return row?.value === null ? undefined : row;
    },
    selectStateEvent(filter: Static<typeof stateFilter>) {
      const { clause, params } = stateKeyFilter(filter.key, filter.prefix);
      const rows = db
        .prepare(`SELECT key,value,id AS revision FROM state_events WHERE scope=? AND id>? AND ${clause} ORDER BY id`)
        .iterate(filter.scope, filter.after ?? 0, ...params);
      for (const row of rows) if (valueMatches(filter, row.value!)) return row;
      return undefined;
    },
    selectObservation({ after = 0, subject, task }: Static<typeof observation>) {
      return db
        .prepare(
          `SELECT id,subject,focused_task_id FROM observations WHERE id>? AND (? IS NULL OR subject IN (?,?)) AND (? IS NULL OR focused_task_id=?) ORDER BY id LIMIT 1`,
        )
        .get(after, ...refFilter(subject), task ?? null, task ?? null);
    },
    selectLink({ after = 0, from, relation, to }: Static<typeof link>) {
      return db
        .prepare(
          `SELECT id,from_ref,relation,to_ref FROM links WHERE id>? AND (? IS NULL OR from_ref IN (?,?)) AND (? IS NULL OR relation=?) AND (? IS NULL OR to_ref IN (?,?)) ORDER BY id LIMIT 1`,
        )
        .get(after, ...refFilter(from), relation ?? null, relation ?? null, ...refFilter(to));
    },
    selectArtifactRevision({ path, after = 0, revision }: Static<typeof artifactRevision>) {
      return db
        .prepare(`SELECT id, revision FROM (
        SELECT id,from_revision AS revision,0 AS side FROM links WHERE id>? AND from_kind='file' AND from_key=? AND from_revision IS NOT NULL
        UNION ALL
        SELECT id,to_revision,1 FROM links WHERE id>? AND to_kind='file' AND to_key=? AND to_revision IS NOT NULL
      ) WHERE (? IS NULL OR revision=?) ORDER BY id,side LIMIT 1`)
        .get(after, path, after, path, revision ?? null, revision ?? null);
    },
  };
}
function validateStateLeaf(store: Store, filter: Static<typeof stateFilter>) {
  const { scope, key, prefix, after, absent } = filter;
  store.checkStateScope(scope);
  if (absent && Object.hasOwn(filter, "value")) throw new Error("Use absent or value, not both.");
  if (key !== undefined && prefix !== undefined) throw new Error("Use key or prefix, not both.");
  if (after === undefined && key === undefined)
    throw new Error("A level state wait needs a key; use after for a prefix or whole-scope change.");
  if ([key, prefix].some((s) => s !== undefined && !validStateKey(s)))
    throw new Error("State key or prefix needs 1–200 characters.");
}
export function validateRecordLeaf(store: Store, event: RecordLeaf) {
  if ("state" in event) validateStateLeaf(store, event.state);
  if ("observation" in event && event.observation.task !== undefined) store.task(event.observation.task);
  if ("elicitation" in event) store.selectDecision(event.elicitation.id);
  if ("consultation" in event) store.consultations.get(event.consultation.id);
  if ("artifact_revision" in event && !isAbsolute(event.artifact_revision.path))
    throw new Error("Artifact revision path must be absolute.");
}
function matchState(store: Store, filter: Static<typeof stateFilter>): MatchedLeaf | undefined {
  const { scope, key, after, absent } = filter;
  if (after !== undefined) {
    const row = store.selectStateEvent(filter);
    if (!row) return undefined;
    return {
      state: {
        scope,
        key: String(row.key),
        revision: Number(row.revision),
        ...(row.value === null ? { absent: true as const } : { value: JSON.parse(String(row.value)) as unknown }),
      },
    };
  }
  if (key === undefined) throw new Error("A level state wait needs a key.");
  const row = store.selectStateValue(scope, key);
  if (absent) return row ? undefined : { state: { scope, key, absent: true } };
  if (!row || !valueMatches(filter, row.value!)) return undefined;
  return { state: { scope, key, revision: Number(row.revision), value: JSON.parse(String(row.value)) as unknown } };
}
function matchDecision(
  store: Store,
  event: Extract<RecordLeaf, { elicitation: unknown } | { consultation: unknown }>,
): MatchedLeaf | undefined {
  if ("elicitation" in event) {
    const { id, after } = event.elicitation;
    const { status, revision, dismissed } = store.selectDecision(id);
    if (dismissed) return undefined;
    if (status !== "pending") {
      const record = store.elicitations.get(id);
      if (record.status === "pending") return undefined;
      return {
        elicitation: {
          ...record,
          status: record.status,
          spec: JSON.parse(JSON.stringify(record.spec, omitDecisionSource)),
        },
      };
    }
    if (after === undefined) return undefined;
    const entry = store.rooms.after(id, after);
    return entry
      ? {
          elicitation: {
            id,
            status,
            revision,
            contributionId: entry.id,
            contributionRevision: entry.revision,
          },
        }
      : undefined;
  }
  const record = store.consultations.get(event.consultation.id);
  return consultationTerminal(record.phase) && !record.dismissed
    ? { consultation: { ...record, phase: record.phase } }
    : undefined;
}
export function matchRecordLeaf(store: Store, event: RecordLeaf) {
  if ("state" in event) return matchState(store, event.state);
  return matchRecordEvent(store, event);
}
// SQLite and peer streams both provide untyped rows. Check the same projections at both boundaries.
const id = Type.Integer();
const nullableText = Type.Union([Type.String(), Type.Null()]);
export const recordEvidence = Type.Union([
  Type.Object({
    observation: Type.Object({ id, subject: nullableText, focused_task_id: Type.Union([id, Type.Null()]), host }),
  }),
  Type.Object({
    link: Type.Object({ id, from_ref: Type.String(), relation: Type.String(), to_ref: Type.String(), host }),
  }),
  Type.Object({ artifact_revision: Type.Object({ id, path: Type.String(), revision: Type.String(), host }) }),
]);
function matchRecordEvent(store: Store, event: Exclude<RecordLeaf, { state: unknown }>) {
  if ("elicitation" in event || "consultation" in event) return matchDecision(store, event);

  if ("observation" in event) {
    const row = store.selectObservation(event.observation);
    return row ? checkedEvidence({ observation: row }) : undefined;
  }
  if ("link" in event) {
    const row = store.selectLink(event.link);
    return row ? checkedEvidence({ link: row }) : undefined;
  }
  const row = store.selectArtifactRevision(event.artifact_revision);
  return row ? checkedEvidence({ artifact_revision: { path: event.artifact_revision.path, ...row } }) : undefined;
}

function checkedEvidence(value: unknown) {
  Value.Assert(recordEvidence, value);
  return value;
}
