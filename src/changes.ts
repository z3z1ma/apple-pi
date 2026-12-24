// A state event carries the host state whole once, when a stream opens, and after that only what changed: in each
// list whose items have ids, the items that are new or changed and the ids removed; any other field whole.
import type { BrowserChanges, TrajectoryInfo, HostState, Item, ListChange, StateChanges } from "./browser-contract.ts";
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

// The roster projection already knows which positions it replaced. Only trust
// that knowledge for the exact immutable pair. Slow subscribers can skip many
// snapshots; neither side of this hint should keep the other alive.
type Hint = { dirty: number[]; budgetOnly: number[] };
const replacements = new WeakMap<Item[], WeakMap<Item[], Hint>>();
export function rosterReplacements(before: Item[], after: Item[], dirty: number[], budgetOnly: number[]) {
  replacements.getOrInsertComputed(before, () => new WeakMap()).set(after, { dirty, budgetOnly });
}

function changedRows(before: Item[], after: Item[], dirty: number[]): ListChange {
  const set: Item[] = [];
  for (const i of dirty) if (!sameItem(before[i]!, after[i]!)) set.push(after[i]!);
  return { set, removed: [] };
}

function fieldChanges(old: unknown, value: unknown) {
  if (!Array.isArray(old) || !Array.isArray(value)) return;
  const dirty = replacements.get(old)?.get(value);
  if (dirty) return changedRows(old, value, dirty.dirty);
  return isList(old) && isList(value) ? listChanges(old, value) : undefined;
}

export function stateChanges(before: HostState, after: HostState): StateChanges {
  const changes: StateChanges = { fields: {}, lists: {} };
  for (const [key, value] of Object.entries(after) as [keyof HostState, unknown][]) {
    const old = before[key];
    if (old === value) continue;
    const change = fieldChanges(old, value);
    if (change) {
      if (change.set.length || change.removed.length || change.order) changes.lists[key] = change;
    } else if (JSON.stringify(old) !== JSON.stringify(value)) Object.assign(changes.fields, { [key]: value });
  }
  return changes;
}

// A busy stream replaces a few rows at a time in otherwise stable lists.
// Keep only positions (never old rows), shared by immutable snapshots with
// the same order. Structural edits still use the full Map merge above.
const positions = new WeakMap<Item[], Map<Item["id"], number>>();
type Replaced = (before: Item[], after: Item[], indices: Set<number>) => void;

function listPositions(items: Item[]) {
  const cached = positions.get(items);
  if (cached) return cached;
  const index = new Map<Item["id"], number>();
  items.forEach((item, i) => index.set(item.id, i));
  positions.set(items, index);
  return index;
}

function updateList(items: Item[], change: ListChange, replaced?: Replaced) {
  if (change.order || change.removed.length !== 0) return merge(items, change);
  const index = listPositions(items);
  // Match the original merge's duplicate-id collapse even on malformed input.
  if (index.size !== items.length) return merge(items, change);
  const next = items.slice();
  const touched = replaced && new Set<number>();
  for (const row of change.set) {
    const i = index.get(row.id);
    if (i === undefined || items[i]!.id !== row.id) return merge(items, change);
    next[i] = row;
    touched?.add(i);
  }
  positions.set(next, index);
  if (touched) replaced!(items, next, touched);
  return next;
}

export function applyChanges(state: HostState, { fields, lists }: StateChanges, replaced?: Replaced): HostState {
  const next = { ...state, ...fields };
  for (const [key, change] of Object.entries(lists))
    Object.assign(next, { [key]: updateList(next[key as keyof HostState] as Item[], change, replaced) });
  return next;
}

// A scope has exactly one reading shared by all of its members in a
// hostRoster snapshot. Send it once, not one complete agent per descendant.
// Changes to scope membership travel as replacement budget arrays instead.
type RosterPatch = NonNullable<BrowserChanges["roster"]>;
function appendRow(rows: RosterPatch["rows"], i: number, a: TrajectoryInfo, b: TrajectoryInfo, shared: boolean) {
  const set: Partial<TrajectoryInfo> = {};
  const remove: (keyof TrajectoryInfo)[] = [];
  for (const key of Object.keys(b) as (keyof TrajectoryInfo)[]) {
    if (shared && key === "budgets") continue;
    if (a[key] !== b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key])) Object.assign(set, { [key]: b[key] });
  }
  for (const key of Object.keys(a) as (keyof TrajectoryInfo)[]) if (b[key] === undefined) remove.push(key);
  if (remove.length || Object.keys(set).length) rows.push([i, set, remove]);
}
function sharedScopes(a: TrajectoryInfo, b: TrajectoryInfo, seen: Set<string>, scopes: RosterPatch["scopes"]) {
  if (
    a.budgets.length !== b.budgets.length ||
    a.budgets.some((v, j) => v.trajectory_id !== b.budgets[j]!.trajectory_id)
  )
    return false;
  b.budgets.forEach((v, j) => {
    if (seen.has(v.trajectory_id)) return;
    seen.add(v.trajectory_id);
    if (JSON.stringify(a.budgets[j]) !== JSON.stringify(v)) scopes.push(v);
  });
  return true;
}
function rosterPatch(before: TrajectoryInfo[], after: TrajectoryInfo[], { dirty, budgetOnly }: Hint): RosterPatch {
  const rows: RosterPatch["rows"] = [];
  const scopes: RosterPatch["scopes"] = [];
  const seen = new Set<string>();
  let cursor = 0;
  for (const i of dirty) {
    const a = before[i]!;
    const b = after[i]!;
    const shared = a.budgets === b.budgets || sharedScopes(a, b, seen, scopes);
    if (budgetOnly[cursor] === i) {
      cursor++;
      if (shared) continue;
    }
    appendRow(rows, i, a, b, shared);
  }
  return { rows, scopes };
}

export function browserChanges(before: HostState, after: HostState): BrowserChanges {
  const hint = replacements.get(before.trajectories)?.get(after.trajectories);
  if (!hint) return stateChanges(before, after);
  const rest = stateChanges({ ...before, trajectories: after.trajectories }, after);
  const roster = rosterPatch(before.trajectories, after.trajectories, hint);
  return roster.rows.length || roster.scopes.length ? { ...rest, roster } : rest;
}

// Keep scope readings on the browser snapshot, not every descendant. The symbol
// follows object spreads without becoming a wire field. No mutation of prior
// snapshots, and a budget-only event keeps the roster and its indexes intact.
const readings = Symbol("shared budget readings");
type BrowserSnapshot = HostState & { [readings]?: ReadonlyMap<string, RosterPatch["scopes"][number]> };

export function agentBudgets(state: BrowserSnapshot, agent: TrajectoryInfo) {
  const current = state[readings];
  return current && agent.budgets.length
    ? agent.budgets.map((scope) => current.get(scope.trajectory_id) ?? scope)
    : agent.budgets;
}

// Structural or catch-up deltas may carry complete rows with a new membership
// or newer readings. Fold the old overlay into the baseline before merging them.
function rebase(state: BrowserSnapshot, changes: BrowserChanges): BrowserSnapshot {
  const current = state[readings];
  if (!current) return state;
  if (
    !changes.lists.trajectories &&
    !changes.fields.trajectories &&
    !changes.roster?.rows.some(([, set]) => set.budgets)
  )
    return state;
  const next = { ...state };
  delete next[readings];
  next.trajectories = state.trajectories.map((row) =>
    row.budgets.some((scope) => current.has(scope.trajectory_id)) ? { ...row, budgets: agentBudgets(state, row) } : row,
  );
  return next;
}

export function applyBrowserChanges(state: BrowserSnapshot, changes: BrowserChanges): HostState {
  state = rebase(state, changes);
  const next: BrowserSnapshot = applyChanges(state, changes);
  if (!changes.roster) return next;
  const { rows, scopes } = changes.roster;
  if (scopes.length) {
    const current = new Map(state[readings]);
    for (const scope of scopes) current.set(scope.trajectory_id, scope);
    next[readings] = current;
  }
  if (!rows.length) return next;
  const trajectories = state.trajectories.slice();
  for (const [i, set, remove] of rows) {
    const row = { ...trajectories[i]!, ...set };
    for (const key of remove) delete row[key];
    trajectories[i] = row;
  }
  return { ...next, trajectories };
}
