import type { HostState, TrajectoryInfo } from "../browser-contract.ts";

export function validHours(hours: unknown): hours is number {
  return typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours <= 87600;
}

function exclusion(t: TrajectoryInfo, cutoff: number, legacy: boolean) {
  if (t.state !== "idle") return "Running";
  if (t.sideThread) return "Side thread";
  // A waking delivery to a runnable agent means it is no longer at rest, even
  // if the browser preview still shows it on Leave. Match the host's unrest check.
  if (t.pending && !t.held && !t.select_wait) return "Waking message pending";
  if (t.pinned) return "Pinned";
  return (legacy ? legacyExclusion(t) : undefined) ?? ageExclusion(t, cutoff);
}

function legacyExclusion(t: TrajectoryInfo) {
  if (t.held) return "Stopped";
  if (t.select_wait) return "Waiting for events";
  if (t.idle_wake_ms) return "Periodic wake enabled";
  if (t.interrupted) return "Interrupted";
  if (t.directoryError) return "Directory error";
  return undefined;
}

function ageExclusion(t: TrajectoryInfo, cutoff: number) {
  const latest = Math.max(
    ...[t.created_at, t.last_entry_at, t.idle_since, t.last_completion?.completedAt].flatMap((at) =>
      at == null ? [] : [Date.parse(at)],
    ),
  );
  if (!Number.isFinite(latest)) return "Unknown activity time";
  if (latest > cutoff) return "Inactive for less than the threshold";
  return undefined;
}

type Options = { choices?: readonly Choice[]; snoozed?: ReadonlyMap<string, number>; legacy?: boolean };
type Choice = { agent: string | null; task: number | null };

// Leave is viewer-local. The browser supplies only IDs on leave; the host independently
// checks work and dependencies for every person, not just the viewer's Needs You list.
export function inactiveBatch(
  state: HostState,
  included: ReadonlySet<string>,
  hours: number,
  now: number,
  options: Options = {},
) {
  if (!validHours(hours) || !Number.isFinite(now)) return { eligible: [], skipped: new Map<string, string[]>() };
  const cutoff = now - hours * 3600000;
  const blocked = protections(state, options.choices ?? []);
  for (const t of state.trajectories) {
    const reason = selectionExclusion(t, included, options) ?? exclusion(t, cutoff, !!options.legacy);
    if (reason) blocked.set(t.name, reason);
  }
  protectAncestors(state, blocked);
  return preview(state, included, blocked);
}

function selectionExclusion(t: TrajectoryInfo, included: ReadonlySet<string>, options: Options) {
  if (!included.has(t.id)) return "Outside selection";
  if (options.snoozed?.has(t.name)) return "Snoozed";
  return undefined;
}

function protectAncestors(state: HostState, blocked: Map<string, string>) {
  // A protected child vetoes its ancestors, not eligible siblings or grandchildren.
  // Retirement follows started_by (cut at detachments), never just the filtered Leave list.
  const parent = new Map(state.trajectories.map((t) => [t.name, t.detached ? null : t.started_by]));
  for (const name of blocked.keys()) {
    const starter = parent.get(name);
    if (starter && !blocked.has(starter)) blocked.set(starter, "Ineligible descendant");
  }
}

function preview(state: HostState, included: ReadonlySet<string>, blocked: Map<string, string>) {
  const eligible: TrajectoryInfo[] = [];
  const skipped = new Map<string, string[]>();
  for (const t of state.trajectories) {
    if (!included.has(t.id)) continue;
    const reason = blocked.get(t.name);
    if (!reason) eligible.push(t);
    else {
      const names = skipped.get(reason) ?? [];
      names.push(t.name);
      skipped.set(reason, names);
    }
  }
  return { eligible, skipped };
}

function protections(state: HostState, choices: readonly Choice[]) {
  const blocked = new Map<string, string>();
  function protect(reason: string, names: (string | null | undefined)[]) {
    for (const name of names) if (name) blocked.set(name, reason);
  }
  protect(
    "Live command",
    state.commands.map((c) => c.trajectory),
  );
  protect(
    "Open terminal",
    state.terminals.flatMap((t) => [t.opened_by, t.controller, t.returns_to?.name]),
  );
  protect(
    "Open browser",
    (state.browsers ?? []).flatMap((b) => [b.opened_by, b.driver]),
  );
  protect(
    "Owns an extension",
    state.extensions.map((e) => e.owner),
  );
  protect("Open question or decision", [
    ...state.requests.map((r) => r.sender),
    ...(state.elicitations ?? []).map((e) => e.requester),
    ...(state.consultations ?? []).map((c) => c.requester),
    ...choices.flatMap(
      (c) => c.agent ?? state.tasks.find((t) => t.id === c.task)?.participants.map((p) => p.name) ?? [],
    ),
  ]);
  return blocked;
}
