import { forMe } from "./identity.ts";
// Automatic archiving is a presentation choice, not a read receipt or a host operation.
import type { HostState, OpenChoice, TrajectoryInfo } from "./api.ts";

const hour = 60 * 60 * 1000;

function oldEnough(t: TrajectoryInfo, unread: number, now: number) {
  const delegated = t.started_by !== null && !t.addressed;
  const age = delegated ? hour : unread > 0 ? 8 * hour : 4 * hour;
  // A never-used agent ages from creation. A newly created fork may have old entries; malformed times do not hide it.
  const last = Math.max(Date.parse(t.created_at), Date.parse(t.last_entry_at ?? t.created_at));
  return now - last >= age;
}

export function archiveCandidates(
  state: HostState,
  unseen: ReadonlyMap<string, number>,
  pins: ReadonlySet<string>,
  marked: Readonly<Record<string, number | null>>,
  choices: readonly OpenChoice[],
  now: number,
) {
  const protectedNames = archiveProtections(state, pins, choices, "auto");
  const eligible = new Set<string>();
  for (const t of state.trajectories) {
    if (t.sideThread || protectedNames.has(t.name) || marked[t.id] === null || !autoSettled(t)) continue;
    if (oldEnough(t, unseen.get(t.name) ?? 0, now)) eligible.add(t.name);
  }
  return eligible;
}

function autoSettled(t: TrajectoryInfo) {
  return (
    !t.interrupted &&
    t.inference?.stop_reason !== "error" &&
    !["failure", "interrupted", "cancelled"].includes(t.last_completion?.outcome ?? "")
  );
}

type ArchiveMode = "auto" | "manual";

function activityBlockReason(t: TrajectoryInfo, mode: ArchiveMode): string | undefined {
  if (t.state !== "idle") return "Agent is still running.";
  if (t.select_wait) return "Agent is waiting on selected events.";
  if (t.pending > 0 && (mode === "auto" || !t.held)) return "Agent has queued messages.";
  if (mode === "auto" && t.held) return "Agent is held.";
  return undefined;
}

function archiveProtections(
  state: HostState,
  pins: ReadonlySet<string>,
  choices: readonly OpenChoice[],
  mode: ArchiveMode,
) {
  const reasons = new Map<string, string>();
  for (const name of pins) reasons.set(name, "Unpin this agent before putting it on leave.");
  for (const t of state.trajectories) {
    const reason = activityBlockReason(t, mode);
    if (reason) reasons.set(t.name, reason);
  }
  addResourceProtections(state, reasons);
  for (const c of choices) {
    for (const name of choiceOwners(state, c)) reasons.set(name, "Agent has an unanswered choice.");
  }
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
  for (const r of state.requests)
    if (forMe(r.responder_person_id) && r.sender !== null) reasons.set(r.sender, "Agent has an unanswered request.");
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
export function manualArchiveBlockReasons(
  state: HostState,
  pins: ReadonlySet<string>,
  choices: readonly OpenChoice[],
): ReadonlyMap<string, string> {
  return archiveProtections(state, pins, choices, "manual");
}

export function manualArchiveBlockReason(
  state: HostState,
  t: TrajectoryInfo,
  pins: ReadonlySet<string>,
  choices: readonly OpenChoice[],
): string | undefined {
  return manualArchiveBlockReasons(state, pins, choices).get(t.name);
}

export function markedDone(
  state: HostState,
  pins: ReadonlySet<string>,
  marked: Readonly<Record<string, number | null>>,
  choices: readonly OpenChoice[],
) {
  const protectedNames = manualArchiveBlockReasons(state, pins, choices);
  const done = new Set<string>();
  for (const t of state.trajectories) {
    const mark = marked[t.id];
    if (!t.sideThread && !protectedNames.has(t.name) && typeof mark === "number" && (t.last_seq ?? -1) <= mark)
      done.add(t.name);
  }
  return done;
}

function choiceOwners(state: HostState, choice: OpenChoice) {
  if (choice.agent !== null) return [choice.agent];
  return state.tasks.find((t) => t.id === choice.task)?.participants.map((p) => p.name) ?? [];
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
