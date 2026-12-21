import { activityBlockReason, automaticLeave } from "../core/leave.ts";
import { forMe } from "./identity.ts";
// Automatic archiving is a presentation choice, not a read receipt or a host operation.
import type { HostState, TrajectoryInfo } from "./api.ts";

export function archiveCandidates(
  state: HostState,
  unseen: ReadonlyMap<string, number>,
  pins: ReadonlySet<string>,
  marked: Readonly<Record<string, number | null>>,
  now: number,
) {
  const protectedNames = new Map<string, string>();
  addResourceProtections(state, protectedNames);
  const eligible = new Set<string>();
  for (const t of state.trajectories) {
    if (t.sideThread || pins.has(t.name) || protectedNames.has(t.name) || marked[t.id] === null) continue;
    if (automaticLeave(t, unseen.get(t.name) ?? 0, now)) eligible.add(t.name);
  }
  return eligible;
}

function archiveProtections(state: HostState, pins: ReadonlySet<string>) {
  const reasons = new Map<string, string>();
  for (const name of pins) reasons.set(name, "Unpin this agent before putting it on leave.");
  for (const t of state.trajectories) {
    const reason = activityBlockReason(t, "manual");
    if (reason) reasons.set(t.name, reason);
  }
  addResourceProtections(state, reasons);
  return reasons;
}

function addDecisionProtections(state: HostState, reasons: Map<string, string>) {
  for (const e of (state.elicitations ?? []).filter((e) => forMe(e.targetPerson?.id)))
    if (e.status === "pending" && e.requester !== null)
      reasons.set(e.requester, "Agent has an unanswered elicitation.");
  for (const c of (state.consultations ?? []).filter((c) => forMe(c.targetPerson?.id)))
    if (c.phase === "awaiting_decision" && c.requester !== null)
      reasons.set(c.requester, "Agent has an undecided consultation.");
}

function addResourceProtections(state: HostState, reasons: Map<string, string>) {
  addDecisionProtections(state, reasons);
  for (const c of state.commands) reasons.set(c.trajectory, "Agent has a live or queued command.");
  for (const t of state.terminals) {
    for (const name of [t.opened_by, t.controller, t.returns_to?.name]) {
      if (name != null) reasons.set(name, "Agent has an open terminal.");
    }
  }
}

// Explicit archive can dismiss a failed, interrupted, or held idle agent, even with
// queued messages on hold. It does not change execution or hide live resources or unanswered questions.
export function manualArchiveBlockReasons(state: HostState, pins: ReadonlySet<string>): ReadonlyMap<string, string> {
  return archiveProtections(state, pins);
}

export function manualArchiveBlockReason(
  state: HostState,
  t: TrajectoryInfo,
  pins: ReadonlySet<string>,
): string | undefined {
  return manualArchiveBlockReasons(state, pins).get(t.name);
}

export function markedDone(
  state: HostState,
  pins: ReadonlySet<string>,
  marked: Readonly<Record<string, number | null>>,
) {
  const protectedNames = manualArchiveBlockReasons(state, pins);
  const done = new Set<string>();
  for (const t of state.trajectories) {
    const mark = marked[t.id];
    if (!t.sideThread && !protectedNames.has(t.name) && typeof mark === "number" && (t.last_seq ?? -1) <= mark)
      done.add(t.name);
  }
  return done;
}

// Quiet additions wait for navigation. Restored agents return immediately.
export function heldCandidates(previous: ReadonlySet<string> | undefined, candidates: ReadonlySet<string>) {
  return new Set(previous ? [...previous].filter((name) => candidates.has(name)) : candidates);
}

// Track the record, not just the name: activity may start and end between successive host states.
export function holdArchive(state: HostState, candidates: ReadonlySet<string>, previous?: ReadonlyMap<string, string>) {
  const next = new Map<string, string>();
  for (const t of state.trajectories) {
    const revision = `${t.id}:${t.last_seq}:${t.last_entry_at}:${t.inference?.id}`;
    if (candidates.has(t.name) && (!previous || previous.get(t.name) === revision)) next.set(t.name, revision);
  }
  return next;
}
