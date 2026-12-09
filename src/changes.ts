// A state event carries the host state whole once, when a stream opens, and after that only what changed: in each
// list whose items have ids, the items that are new or changed and the ids removed; any other field whole.
import type { HostState } from "./host.ts";

type Id = string | number;
type Item = { id: Id };
// The list's order is sent only when keeping the old order and adding new items at the end would not give it.
type ListChange = { set: Item[]; removed: Id[]; order?: Id[] };
export type StateChanges = { fields: Partial<HostState>; lists: Record<string, ListChange> };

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
  const next: Record<string, unknown> = { ...state, ...fields };
  for (const [key, change] of Object.entries(lists)) next[key] = merge(next[key] as Item[], change);
  return next as HostState;
}
