import { rosterReplacements } from "./changes.ts";
import type { HostState, TrajectoryInfo } from "./browser-contract.ts";
import { isSideThreadName } from "./core/trajectory-name.ts";
import type { Store } from "./store.ts";
import type { Wait } from "./select.ts";

type Summary = ReturnType<Store["trajectorySummaries"]>[number];

// The store replaces changed rows and refreshes all rows on membership changes.
// Compare by position so the common single-row update needs no new 10k-key index.
export function hostRoster(
  store: Store,
  startedAt: string,
  inFlight: ReadonlySet<string>,
  directoryErrors: ReadonlyMap<string, string>,
) {
  // It had work open when an earlier host stopped: its interruption or host change fact has not reached it yet, or its
  // latest inference, made before this host started, did not finish its run and no human Stop ended that run.
  function interrupted({ id, inference, human_stop_at: stopped, pending_interruption }: Summary) {
    const cut =
      inference &&
      inference.created_at < startedAt &&
      [null, "toolUse", "aborted"].includes(inference.stop_reason) &&
      !store.coordination.completed(id, inference.created_at) &&
      !(stopped && stopped >= inference.created_at);
    return Boolean(cut) || pending_interruption === 1;
  }

  function exchange({ last_text, last_text_id, last_text_at, lastSent }: Summary) {
    return {
      last_text,
      ...(last_text_id && { last_text_id }),
      ...(last_text_at && { last_text_at }),
      ...(lastSent && { lastSent }),
    };
  }

  let previous: readonly Summary[] = [];
  let projected: TrajectoryInfo[] = [];
  let dynamic = new Set<string>();
  let priorNames = new Map<string, string>();
  let hadErrors = false;
  let priorBudgets: ReturnType<Store["rosterBudgets"]> | undefined;

  // These inputs can change independently of this trajectory's durable revision.
  function hasExternalChanges(budgets: ReturnType<Store["rosterBudgets"]>) {
    return budgets !== priorBudgets || hadErrors || directoryErrors.size > 0 || dynamic.size > 0;
  }

  function needsRefresh(id: string, prior: TrajectoryInfo, budgets: ReturnType<Store["rosterBudgets"]>) {
    return (
      dynamic.has(id) ||
      (budgets !== priorBudgets && (budgets.has(id) || prior.budgets.length > 0)) ||
      directoryErrors.get(id) !== prior.directoryError
    );
  }

  return (commands: HostState["commands"]) => {
    const rows = store.trajectorySummaries();
    const budgets = store.rosterBudgets(inFlight);
    // With no external inputs, the hot scan compares only references in two dense arrays.
    const checkExternal = hasExternalChanges(budgets);
    if (rows === previous && !checkExternal) return { names: priorNames, trajectories: projected };
    const dirty: number[] = [];
    const budgetOnly: number[] = [];
    const pending: Wait[] = [];
    let membership = rows.length !== previous.length;
    function collect(row: Summary, i: number) {
      const prior = projected[i];
      if (row === previous[i] && (!checkExternal || !needsRefresh(row.id, prior!, budgets))) return;
      if (prior?.id !== row.id || prior.name !== row.name) membership = true;
      dirty.push(i);
      if (row.wait) pending.push(row.wait);
    }
    for (let i = 0; i < rows.length; i++) collect(rows[i]!, i);
    const names = membership ? new Map(rows.map((t) => [t.id, t.name])) : priorNames;
    const { summaries: waits, dynamic: refresh } = store.selectSummaries(
      pending,
      names,
      new Map(commands.map((c) => [c.id, c.trajectory])),
    );
    // Published arrays and rows remain immutable, even across a shrink or reorder.
    const trajectories = dirty.length || membership ? projected.slice(0, rows.length) : projected;
    for (const i of dirty) refreshRow(i);
    function refreshRow(i: number) {
      const trajectory = rows[i]!;
      const prior = projected[i];
      if (
        prior &&
        trajectory === previous[i] &&
        !dynamic.has(trajectory.id) &&
        directoryErrors.get(trajectory.id) === prior.directoryError
      ) {
        trajectories[i] = { ...prior, budgets: budgets.get(trajectory.id) ?? [] };
        budgetOnly.push(i);
      } else trajectories[i] = project(trajectory);
    }
    function project(trajectory: Summary): TrajectoryInfo {
      return {
        id: trajectory.id,
        name: trajectory.name,
        ...(isSideThreadName(trajectory.name) ? { sideThread: true as const } : {}),
        pinned: trajectory.pinned,
        detached: trajectory.detached,
        purpose: trajectory.purpose,
        // Project a detachment once for every browser surface, keeping execution lineage in the store.
        ...(trajectory.detached
          ? {
              started_by: null,
              parent: null,
              parent_seq: null,
              ...(trajectory.parent_seq !== null && { inheritedThrough: trajectory.parent_seq }),
            }
          : {
              started_by: trajectory.started_by,
              ...(trajectory.starter_retired ? { starterRetired: true as const } : {}),
              parent: trajectory.parent,
              parent_seq: trajectory.parent_seq,
            }),
        inference: trajectory.inference,
        ...exchange(trajectory),
        last_entry_at: trajectory.last_entry_at,
        last_seq: trajectory.last_seq,
        created_at: trajectory.created_at,
        state: trajectory.state,
        pending: trajectory.pending,
        written: trajectory.written,
        addressed: trajectory.addressed === 1,
        model: trajectory.model,
        effort: trajectory.effort,
        cwd: trajectory.cwd,
        ...(directoryErrors.has(trajectory.id) ? { directoryError: directoryErrors.get(trajectory.id)! } : {}),
        cost: trajectory.cost,
        budgets: budgets.get(trajectory.id) ?? [],
        deadline: trajectory.deadline,
        idle_wake_ms: trajectory.idle_wake_ms,
        idle_since: trajectory.idle_since,
        idle_last_wake_at: trajectory.idle_last_wake_at,
        interrupted: interrupted(trajectory),
        held: trajectory.held === 1,
        select_wait: waits.get(trajectory.id) ?? null,
        last_completion: trajectory.last_completion,
      };
    }
    if (!membership && dirty.length) rosterReplacements(projected, trajectories, dirty, budgetOnly);
    previous = rows;
    priorNames = names;
    hadErrors = directoryErrors.size > 0;
    priorBudgets = budgets;
    projected = trajectories;
    dynamic = refresh;
    return { names, trajectories };
  };
}
