import type { TrajectoryInfo } from "../browser-contract.ts";

type RecordForLeave = Pick<
  TrajectoryInfo,
  | "started_by"
  | "addressed"
  | "created_at"
  | "last_entry_at"
  | "interrupted"
  | "inference"
  | "last_completion"
  | "state"
  | "select_wait"
  | "pending"
  | "held"
>;

const hour = 60 * 60 * 1000;

export function automaticLeave(t: RecordForLeave, unread: number, now: number) {
  if (activityBlockReason(t, "auto") || !autoSettled(t)) return false;
  const delegated = t.started_by !== null && !t.addressed;
  const age = delegated ? hour : unread > 0 ? 8 * hour : 4 * hour;
  // A never-used agent ages from creation. A newly created fork may have old entries; malformed times do not hide it.
  const last = Math.max(Date.parse(t.created_at), Date.parse(t.last_entry_at ?? t.created_at));
  return now - last >= age;
}

function autoSettled(t: RecordForLeave) {
  return (
    !t.interrupted &&
    t.inference?.stop_reason !== "error" &&
    !["failure", "interrupted", "cancelled"].includes(t.last_completion?.outcome ?? "")
  );
}

type ArchiveMode = "auto" | "manual";

export function activityBlockReason(t: RecordForLeave, mode: ArchiveMode): string | undefined {
  if (t.state !== "idle") return "Agent is still running.";
  if (t.select_wait) return "Agent is waiting on selected events.";
  if (t.pending > 0 && (mode === "auto" || !t.held)) return "Agent has queued messages.";
  if (mode === "auto" && t.held) return "Agent is held.";
  return undefined;
}
