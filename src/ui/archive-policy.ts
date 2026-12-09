// Automatic archiving is a presentation choice, not a read receipt or a host operation.
import type { HostState, OpenChoice, TrajectoryInfo } from "./api.ts";

const hour = 60 * 60 * 1000;

function oldEnough(t: TrajectoryInfo, unread: number, now: number) {
  const delegated = t.started_by !== null && !t.addressed;
  const age = delegated ? hour : unread > 0 ? 7 * 24 * hour : 24 * hour;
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
  const protectedNames = archiveProtections(state, pins, choices);
  const eligible = new Set<string>();
  for (const t of state.trajectories) {
    if (protectedNames.has(t.name) || marked[t.name] === null || !autoSettled(t)) continue;
    if (oldEnough(t, unseen.get(t.name) ?? 0, now)) eligible.add(t.name);
  }
  return eligible;
}

function autoSettled(t: TrajectoryInfo) {
  return !t.interrupted && t.inference?.stop_reason !== "error";
}

const live = (t: TrajectoryInfo) => t.state !== "idle" || t.pending > 0 || t.held;

function archiveProtections(state: HostState, pins: ReadonlySet<string>, choices: readonly OpenChoice[]) {
  const protectedNames = new Set<string | null>(pins);
  for (const t of state.trajectories) if (live(t)) protectedNames.add(t.name);
  for (const r of state.requests) protectedNames.add(r.sender);
  for (const c of state.commands) protectedNames.add(c.trajectory);
  for (const t of state.terminals) {
    protectedNames.add(t.opened_by);
    protectedNames.add(t.controller);
    protectedNames.add(t.returns_to?.name ?? null);
  }
  for (const c of choices) for (const name of choiceOwners(state, c)) protectedNames.add(name);
  return protectedNames;
}

// Explicit archive can dismiss a failed or interrupted agent, but cannot hide live work or an unanswered choice.
export function markedDone(
  state: HostState,
  pins: ReadonlySet<string>,
  marked: Readonly<Record<string, number | null>>,
  choices: readonly OpenChoice[],
) {
  const protectedNames = archiveProtections(state, pins, choices);
  const done = new Set<string>();
  for (const t of state.trajectories) {
    const mark = marked[t.name];
    if (!protectedNames.has(t.name) && typeof mark === "number" && (t.last_seq ?? -1) <= mark) done.add(t.name);
  }
  return done;
}

function choiceOwners(state: HostState, choice: OpenChoice) {
  if (choice.agent !== null) return [choice.agent];
  return state.tasks.find((t) => t.id === choice.task)?.participants.map((p) => p.name) ?? [];
}

// New eligible agents leave the floor only on navigation. Restored agents return immediately.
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
