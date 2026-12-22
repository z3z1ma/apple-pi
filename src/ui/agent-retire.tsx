import { useContext, useState } from "react";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { ask } from "./controls.tsx";
import { Live } from "./facts.ts";
import { networkPeer } from "./network-scope.ts";
import { go, paths } from "./route.ts";

const starterIndexes = new WeakMap<HostState, Map<string | null, TrajectoryInfo[]>>();
function startedBy(state: HostState) {
  const cached = starterIndexes.get(state);
  if (cached) return cached;
  const index = new Map<string | null, TrajectoryInfo[]>();
  for (const t of state.trajectories) {
    if (t.detached) continue;
    const children = index.get(t.started_by);
    if (children) children.push(t);
    else index.set(t.started_by, [t]);
  }
  starterIndexes.set(state, index);
  return index;
}

// Retirement follows started_by, not merely the selected agent or its visible children.
function reachOf(state: HostState, info: TrajectoryInfo) {
  const reach = [info];
  const index = startedBy(state);
  for (const agent of reach) reach.push(...(index.get(agent.name) ?? []));
  return reach;
}

function unrest(state: HostState, agent: TrajectoryInfo) {
  if (agent.state === "running") return "running";
  const command = state.commands.find((c) => c.trajectory === agent.name);
  if (command) return `command ${command.id} ${command.state}`;
  const terminal = state.terminals.find(
    (t) => t.opened_by === agent.name || t.controller === agent.name || t.returns_to?.name === agent.name,
  );
  if (terminal) return `terminal ${terminal.id} live`;
  if (!agent.held && agent.pending) return "a waking message pending";
  return null;
}

// Mirror the visible parts of the host's at-rest check; the host remains authoritative.
export function retireBlockReason(state: HostState, info: TrajectoryInfo): string | null {
  return busyReason(state, reachOf(state, info));
}

function busyReason(state: HostState, reach: TrajectoryInfo[]) {
  const busy = reach.flatMap((agent) => {
    const why = unrest(state, agent);
    return why ? [`${agent.name} (${why})`] : [];
  });
  return busy.length ? `Cannot retire until every agent is at rest: ${busy.join(", ")}.` : null;
}

function retireTitle(name: string, count: number, peer = networkPeer) {
  const who = count === 1 ? name : `${count} agents`;
  return `Retire ${who}${peer ? ` on ${peer}` : ""}?`;
}

// These are review cues, not eligibility checks. Stopped agents may still have work queued.
export function retirementFlags(t: TrajectoryInfo) {
  const flags: string[] = [];
  if (t.pinned) flags.push("pinned");
  if (t.held) flags.push("stopped");
  if (t.interrupted) flags.push("interrupted");
  if (t.pending) flags.push("waking delivery pending");
  if (t.select_wait) flags.push("waiting for events");
  if (t.idle_wake_ms) flags.push("periodic wake");
  if (t.directoryError) flags.push("directory error");
  return flags;
}

function confirmRetirement(title: string, who: string, reach: TrajectoryInfo[]) {
  const count = reach.length;
  const flagged = reach.flatMap((t) => {
    const flags = retirementFlags(t);
    return flags.length ? [`${t.name} (${flags.join(", ")})`] : [];
  });
  return ask(
    title,
    [
      who,
      ...(flagged.length ? [`Review: ${flagged.join("; ")}.`] : []),
      "Retirement affects everyone. Waits and periodic wakes end. Quiet mail is not counted in the flags. All undelivered mail, including quiet mail, is lost.",
      count === 1
        ? `Its name becomes available for reuse and its private agent directory (including agent-owned views and files) is deleted.`
        : "Their names become available for reuse and their private agent directories (including agent-owned views and files) are deleted.",
      `${count === 1 ? "Its transcript remains" : "Their transcripts remain"} searchable and readable. This cannot be undone; unlike Leave, retirement is permanent.`,
    ],
    "Retire",
  );
}

// The team follows fork parents, but the host cascades down started_by. Name every
// independent root (including human forks), never an agent outside the reviewed team.
export function descendantRetirement(state: HostState, lead: TrajectoryInfo, reach: TrajectoryInfo[], peer?: string) {
  const members = new Set(reach.map((t) => t.name));
  const index = startedBy(state);
  const outside = reach.flatMap((t) => index.get(t.name) ?? []).find((t) => !members.has(t.name));
  const reason = outside ? `Retirement would also affect ${outside.name} outside this team.` : busyReason(state, reach);
  async function retire() {
    if (reason || !reach.length) return;
    const who = `${lead.name} stays. Only these descendants will never run again: ${reach.map((t) => t.name).join(", ")}.`;
    if (!(await confirmRetirement(retireTitle(reach[0]!.name, reach.length, peer), who, reach))) return;
    await api.retireBatch({ lead: lead.id, ids: reach.map((t) => t.id) }, peer);
  }
  return { reason, retire };
}

export async function retireAgent(state: HostState, info: TrajectoryInfo, peer?: string): Promise<boolean> {
  const reason = retireBlockReason(state, info);
  if (reason) {
    api.showRefusal(reason);
    return false;
  }
  const reach = reachOf(state, info);
  const count = reach.length;
  const who =
    count === 1
      ? `${info.name} will never run again.`
      : `${info.name} and the ${count - 1} it started directly or indirectly will never run again (${reach
          .slice(1)
          .map((t) => t.name)
          .join(", ")}).`;
  if (!(await confirmRetirement(retireTitle(info.name, count, peer), who, reach))) return false;
  if (!(await submitRetirement(info.name, reach, peer))) return false;
  go(peer === undefined ? paths.trajectory(info.id) : paths.remote(`${peer}/${info.id}`));
  return true;
}

async function submitRetirement(name: string, reach: TrajectoryInfo[], peer?: string) {
  try {
    const ids = reach.map((t) => t.id);
    const result =
      peer === undefined
        ? await api.retire(name, ids)
        : await api.peerOperation(peer, "retire", { names: [name], expected_ids: ids });
    return Boolean(result);
  } catch (error) {
    api.showRefusal(
      `Could not confirm retirement; check the current record before retrying. ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}

export function RetireAction({
  state,
  info,
  className = "btn",
  onRetired,
}: {
  state: HostState;
  info: TrajectoryInfo;
  className?: string;
  onRetired?: () => void;
}) {
  const live = useContext(Live);
  const [working, setWorking] = useState(false);
  const reach = reachOf(state, info);
  const reason = !live ? "The host is disconnected." : busyReason(state, reach);
  const count = reach.length;
  const scope = count <= 4 ? reach.map((t) => t.name).join(", ") : `${info.name} and ${count - 1} attached descendants`;
  const description = reason ?? `Review ${scope}. Retirement is permanent for everyone. Transcripts stay searchable.`;
  return (
    <button
      type="button"
      className={className}
      aria-disabled={Boolean(reason) || working}
      aria-busy={working}
      aria-description={description}
      title={description}
      data-tip={description}
      onClick={async () => {
        if (working) return;
        if (reason) return api.showRefusal(reason);
        setWorking(true);
        try {
          if (await retireAgent(state, info)) onRetired?.();
        } finally {
          setWorking(false);
        }
      }}
    >
      Retire{count > 1 ? ` ${count} agents` : ""}
    </button>
  );
}
