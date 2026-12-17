// A state event carries the host state whole once, when a stream opens, and after that only what changed: in each
// list whose items have ids, the items that are new or changed and the ids removed; any other field whole.
import type { HostState, Item, ListChange, StateChanges } from "./browser-contract.ts";
export type { StateChanges } from "./browser-contract.ts";

const isList = (value: unknown): value is Item[] =>
  Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "id" in item);

function merge(items: Item[], { set, removed, order }: ListChange) {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const id of removed) byId.delete(id);
  for (const item of set) byId.set(item.id, item);
  return order ? order.map((id) => byId.get(id)!) : [...byId.values()];
}

// Snapshot rows are plain records. Compare scalar columns (including the often long last_text)
// directly. Fall back to the wire codec for different shapes (undefined keys are omitted).
function sameItem(a: Record<string, unknown>, b: Record<string, unknown>) {
  if (a === b) return true;
  const keys = Object.keys(a);
  const other = Object.keys(b);
  if (keys.length !== other.length) return JSON.stringify(a) === JSON.stringify(b);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (key !== other[i]) return JSON.stringify(a) === JSON.stringify(b);
    if (a[key] !== b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false;
  }
  return true;
}

function listChanges(old: Item[], value: Item[]): ListChange {
  // The common case needs neither an index nor a trial merge.
  if (old.length === value.length && old.every((item, i) => item.id === value[i]!.id)) {
    return { set: value.filter((item, i) => !sameItem(old[i]!, item)), removed: [] };
  }
  const was = new Map(old.map((item) => [item.id, item]));
  const ids = new Set(value.map((item) => item.id));
  const change: ListChange = {
    set: value.filter((item) => {
      const prior = was.get(item.id);
      return !prior || !sameItem(prior, item);
    }),
    removed: old.filter((item) => !ids.has(item.id)).map((item) => item.id),
  };
  if (merge(old, change).some((item, i) => item.id !== value[i]?.id)) change.order = value.map((item) => item.id);
  return change;
}

export function stateChanges(before: HostState, after: HostState): StateChanges {
  const changes: StateChanges = { fields: {}, lists: {} };
  for (const [key, value] of Object.entries(after) as [keyof HostState, unknown][]) {
    const old = before[key];
    if (old === value) continue;
    if (isList(old) && isList(value)) {
      const change = listChanges(old, value);
      if (change.set.length || change.removed.length || change.order) changes.lists[key] = change;
    } else if (JSON.stringify(old) !== JSON.stringify(value)) Object.assign(changes.fields, { [key]: value });
  }
  return changes;
}

export function applyChanges(state: HostState, { fields, lists }: StateChanges): HostState {
  const next = { ...state, ...fields };
  for (const [key, change] of Object.entries(lists))
    Object.assign(next, { [key]: merge(next[key as keyof HostState] as Item[], change) });
  return next;
}
