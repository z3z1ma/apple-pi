import type { DatabaseSync } from "node:sqlite";
import type { ReferenceRules } from "./browser-contract.ts";
import { resolveWorkObject } from "./core/work-object.ts";

// Cache the decoded array (and hence its compiled patterns), not a snapshot.
// Every connection observes the revision in its own current WAL transaction.
export function referenceRuleReader(db: DatabaseSync) {
  const read = db.prepare(
    "SELECT revision, iif(revision=?, NULL, rules) AS rules FROM reference_rules WHERE singleton=1",
  );
  let current: ReferenceRules = { revision: -1, rules: [] };
  return () => {
    const row = read.get(current.revision)!;
    if (row.rules !== null) current = { revision: Number(row.revision), rules: JSON.parse(String(row.rules)) };
    return current;
  };
}

export function referenceRuleStore(db: DatabaseSync) {
  const referenceRules = referenceRuleReader(db);
  const save = db.prepare("UPDATE reference_rules SET rules=?, revision=revision+1 WHERE singleton=1 AND revision=?");
  return {
    referenceRules,
    saveReferenceRules({ revision, rules }: ReferenceRules) {
      // Never publish (or reuse a revision from) a provisional change.
      if (db.isTransaction) throw new Error("Cannot change reference rules inside another transaction.");
      if (!save.run(JSON.stringify(rules), revision).changes) return;
      return referenceRules();
    },
  };
}

// Sample bounded rowid tails before deduplication. No message bodies, notes or
// other prose; even for a match, only return an exact, recognized location or shorthand.
function sample(db: DatabaseSync) {
  const inputs = new Set<string>();
  const limit = 5000;
  let truncated = false;
  for (const [table, columns] of [
    ["links", ["from_ref", "to_ref"]],
    ["work_citations", ["input"]],
    ["observations", ["subject"]],
  ] as const) {
    const fields = columns.map((column) => `substr(${column},1,1025)`).join(",");
    const rows = db.prepare(`SELECT ${fields} FROM ${table} ORDER BY rowid DESC LIMIT ?`).all(limit + 1);
    if (rows.length > limit) {
      rows.pop();
      truncated = true;
    }
    for (const value of rows.flatMap(Object.values)) {
      if (typeof value !== "string") continue;
      if (value.length > 1024) truncated = true;
      else inputs.add(value);
    }
  }
  return { inputs, truncated };
}

function projection(input: string, settings: ReferenceRules) {
  const object = resolveWorkObject(input, settings.rules);
  if (object === "ambiguous") return { ambiguous: true, id: null, label: "Ambiguous", exact: false };
  if (object?.kind !== "custom") return { ambiguous: false, id: null, label: null, exact: false };
  const { id, name, label } = object;
  return { ambiguous: false, id, label: `${name} · ${label}`, exact: input === id || input === label };
}

export function previewReferenceRules(db: DatabaseSync, current: ReferenceRules, next: ReferenceRules) {
  const { inputs, truncated } = sample(db);
  const matched = new Set<string>();
  let ambiguous = 0;
  let changed = 0;
  const examples: { input: string; before: string | null; after: string | null }[] = [];
  for (const input of inputs) {
    const before = projection(input, current);
    const after = projection(input, next);
    if (after.ambiguous) ambiguous++;
    if (after.id) matched.add(after.id);
    const same = before.label === after.label;
    if (same && before.id === after.id) continue;
    changed++;
    if (examples.length < 3 && (before.exact || after.exact)) {
      const field = same ? "id" : "label";
      examples.push({ input, before: before[field], after: after[field] });
    }
  }
  return { checked: inputs.size, matched: matched.size, changed, ambiguous, truncated, examples };
}
