import type { DatabaseSync } from "node:sqlite";
import { parseStateRef, validScope } from "./core/state-ref.ts";
import { parseReference } from "./references.ts";

export function statePin(ref: string) {
  const pin = parseStateRef(ref);
  if (!pin?.revision) throw new Error(`Expected an exact state:scope/key@revision reference, got ${ref}.`);
  return { scope: pin.scope, key: pin.key, revision: pin.revision };
}

function existingPin(db: DatabaseSync, ref: string, allowRemoval = false) {
  statePin(ref);
  if (!db.prepare("SELECT 1 FROM state_events WHERE ref=? AND (? OR value IS NOT NULL)").get(ref, Number(allowRemoval)))
    throw new Error(`No such state revision: ${ref}.`);
}

export function checkAttachments(db: DatabaseSync, refs?: string[]) {
  for (const ref of refs ?? []) if (parseStateRef(ref.trim())?.revision) existingPin(db, ref.trim(), true);
}

export function checkDecisionRefs(db: DatabaseSync, refs?: string[]) {
  for (const ref of refs ?? []) if (/^state:/i.test(ref.trim())) existingPin(db, ref.trim());
}

export function stateInputs(db: DatabaseSync, refs: string[] = []) {
  const unique = new Set(refs.map((written) => parseReference(written).ref));
  for (const ref of unique) {
    if (ref.includes("\0") || !ref.isWellFormed()) throw new Error("Supply valid references without NUL.");
    if (ref.startsWith("state:")) existingPin(db, ref);
  }
  return [...unique];
}

// Absence is an assertion, not a reference to evidence. A misspelled scope
// must never satisfy it. A decision pin checks the question, not its answer.
function holds(db: DatabaseSync, ref: string) {
  const decision = /^decision:([1-9]\d*)@([1-9]\d*)$/.exec(ref);
  if (decision)
    return (
      String(db.prepare("SELECT revision FROM elicitations WHERE id=?").get(decision[1]!)?.revision) === decision[2]
    );
  if (ref.endsWith("@absent")) {
    const p = parseStateRef(ref.slice(0, -7));
    if (!p || p.revision !== undefined) throw new Error("Use state:scope/key@absent.");
    checkStateScope(db, p.scope);
    return !db.prepare("SELECT 1 FROM state_current WHERE scope=? AND key=?").get(p.scope, p.key);
  }
  const { scope, key, revision } = statePin(ref);
  return (
    db.prepare("SELECT revision FROM state_current WHERE scope=? AND key=?").get(scope, key)?.revision === revision
  );
}

export function checkStateScope(db: DatabaseSync, scope: string) {
  if (scope === "workspace" || (scope.startsWith("app:") && validScope(scope))) return;
  const table = scope.startsWith("task:") ? "tasks" : "trajectories";
  if (!validScope(scope) || !db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(scope.slice(scope.indexOf(":") + 1)))
    throw new Error(`No such state scope: ${scope}.`);
}

// Called under the writer transaction; only the supplied pins are tested.
export function checkExpected(db: DatabaseSync, expected: string[] = []): string[] {
  return [...new Set(expected)].filter((ref) => !holds(db, ref));
}

class RevisionConflict extends Error {
  conflicts: string[];
  constructor(conflicts: string[]) {
    super(`Revision mismatch: ${JSON.stringify(conflicts)}`);
    this.conflicts = conflicts;
  }
}

export function requireExpected(db: DatabaseSync, expected?: string[]) {
  const conflicts = checkExpected(db, expected);
  if (conflicts.length) throw new RevisionConflict(conflicts);
}

// Roll back through the writer boundary before returning a domain conflict.
export function guarded<T>(expected: string[] | undefined, write: () => T) {
  if (!expected) return write();
  try {
    return { ...write(), applied: true as const };
  } catch (error) {
    if (!(error instanceof RevisionConflict)) throw error;
    return { text: error.message, applied: false as const, conflicts: error.conflicts };
  }
}
