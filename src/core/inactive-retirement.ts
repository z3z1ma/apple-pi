import type { HostState, TrajectoryInfo } from "../browser-contract.ts";

export function validHours(hours: unknown): hours is number {
  return typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours <= 87600;
}

function inactive(t: TrajectoryInfo, cutoff: number) {
  return (
    Math.max(
      ...[t.created_at, t.last_entry_at, t.idle_since, t.last_completion?.completedAt].flatMap((at) =>
        at == null ? [] : [Date.parse(at)],
      ),
    ) <= cutoff && available(t)
  );
}

function available(t: TrajectoryInfo) {
  return (
    t.state === "idle" &&
    !t.sideThread &&
    !t.held &&
    !t.pending &&
    !t.pinned &&
    !t.select_wait &&
    !t.idle_wake_ms &&
    !t.interrupted &&
    !t.directoryError
  );
}

// Leave is viewer-local. The browser supplies only IDs on leave; the host independently
// checks work and dependencies for every person, not just the viewer's Needs You list.
export function inactiveBatch(
  state: HostState,
  included: ReadonlySet<string>,
  hours: number,
  now: number,
  choices: readonly { agent: string | null; task: number | null }[] = [],
) {
  if (!validHours(hours)) return [];
  const cutoff = now - hours * 3600000;
  const blocked = protections(state, choices);
  // A protected child vetoes its ancestors, not eligible siblings or grandchildren.
  // Retirement follows started_by (cut at lifts), never just the filtered Leave list.
  const parent = new Map(state.trajectories.map((t) => [t.name, t.lifted ? null : t.started_by]));
  for (const t of state.trajectories) if (!included.has(t.id) || !inactive(t, cutoff)) blocked.add(t.name);
  for (const name of blocked) {
    const starter = name && parent.get(name);
    if (starter) blocked.add(starter);
  }
  return state.trajectories.filter((t) => !blocked.has(t.name));
}

function protections(state: HostState, choices: readonly { agent: string | null; task: number | null }[]) {
  return new Set([
    ...state.commands.map((c) => c.trajectory),
    ...state.terminals.flatMap((t) => [t.opened_by, t.controller, t.returns_to?.name]),
    ...(state.browsers ?? []).flatMap((b) => [b.opened_by, b.driver]),
    ...state.extensions.map((e) => e.owner),
    ...state.requests.map((r) => r.sender),
    ...(state.elicitations ?? []).map((e) => e.requester),
    ...(state.consultations ?? []).map((c) => c.requester),
    ...choices.flatMap(
      (c) => c.agent ?? state.tasks.find((t) => t.id === c.task)?.participants.map((p) => p.name) ?? [],
    ),
  ]);
}
