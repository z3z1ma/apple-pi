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

export function stateChanges(before: HostState, after: HostState): StateChanges {
  const changes: StateChanges = { fields: {}, lists: {} };
  for (const [key, value] of Object.entries(after) as [keyof HostState, unknown][]) {
    const old = before[key];
    if (isList(old) && isList(value)) {
      const was = new Map(old.map((item) => [item.id, JSON.stringify(item)]));
      const ids = new Set(value.map((item) => item.id));
      const change: ListChange = {
        set: value.filter((item) => was.get(item.id) !== JSON.stringify(item)),
        removed: old.flatMap((item) => (ids.has(item.id) ? [] : [item.id])),
      };
      if (merge(old, change).some((item, i) => item.id !== value[i]?.id)) change.order = value.map((item) => item.id);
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
