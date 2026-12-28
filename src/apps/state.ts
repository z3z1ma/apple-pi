import { z } from "zod";
import type { AppMetadata, AppBadge, WorkerTarget } from "../core/page-api.d.ts";
import { validStateKey } from "../core/state-ref.ts";
import type { Store } from "../store.ts";
import { refuse } from "../server-http.ts";

const badgeKey = "@badge";
const badgeSchema = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u),
  count: z.int().nonnegative().optional(),
  progress: z.number().min(0).max(1).optional(),
  status: z.enum(["active", "error"]).optional(),
});
const key = z
  .string()
  .refine(
    (k) => k !== badgeKey && validStateKey(k),
    "Expected a nonempty app key up to 200 characters, other than @badge.",
  );
const revision = z.int().positive().nullable();
const edit = z.strictObject({
  key,
  value: z.unknown().optional(),
  remove: z.literal(true).optional(),
  expected: revision.optional(),
});
const request = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("read"), key, after: revision.optional() }),
  z.strictObject({ action: z.literal("transaction"), transaction: z.array(edit).min(1).max(128) }),
  z.strictObject({ action: z.literal("badge"), badge: badgeSchema.nullable() }),
]);
function mutation({ key, value, remove, expected }: z.infer<typeof edit>) {
  if (remove && value !== undefined) throw new Error("Use remove or value, not both.");
  if (!remove && value === undefined && expected === undefined)
    throw new Error("Expected a value, remove or revision guard.");
  return {
    key,
    ...(expected !== undefined && { expected }),
    ...(remove ? { value: null } : value !== undefined ? { value: JSON.stringify(value) } : {}),
  };
}

// Reuse the revision ledger, including tombstones, atomic predicates and
// identical-write coalescing. Only the app route writes app scopes. Keep
// the compact badge projection off the hot path for ordinary host updates.
export function createAppState(store: Store, changed: (task?: number) => void) {
  const badges = new Map<string, AppBadge | null>();
  let cursor = store.appStateCursor();
  function decorate<T extends AppMetadata>(view: T) {
    if (!view.appId) return view;
    const badge = badges.getOrInsertComputed(view.appId, (id) => {
      const row = store.readState(`app:${id}`, badgeKey)[0];
      return row ? (JSON.parse(row.value) as AppBadge) : null;
    });
    return badge ? { ...view, badge } : view;
  }
  function read(scope: string, name: string, after?: number | null) {
    const row = store.readState(scope, name)[0];
    const revision = row?.revision ?? null;
    if (after === revision) return { unchanged: true };
    return row ? { revision, value: JSON.parse(row.value) } : { revision };
  }
  function apply({ appId, task }: WorkerTarget, actor: string, body: unknown) {
    const input = request.parse(body);
    const scope = `app:${appId}`;
    if (input.action === "read") {
      return read(scope, input.key, input.after);
    }
    const edits =
      input.action === "badge"
        ? [{ key: badgeKey, value: input.badge === null ? null : JSON.stringify(input.badge) }]
        : input.transaction.map(mutation);
    const result = store.transactState(scope, edits, { actor, entryId: null, callId: null });
    if (!result.applied) return refuse(409, `Revision mismatch: ${result.conflicts.join(", ")}`);
    const latest = store.appStateCursor();
    if (latest !== cursor) {
      cursor = latest;
      if (input.action === "badge") badges.delete(appId);
      changed(input.action === "badge" ? task : undefined);
    }
    return result.records.map((record) => record.current?.revision ?? null);
  }
  return { decorate, apply, cursor: () => cursor };
}
