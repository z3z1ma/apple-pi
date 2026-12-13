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
    if (t.lifted) continue;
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
  const busy = reachOf(state, info).flatMap((agent) => {
    const why = unrest(state, agent);
    return why ? [`${agent.name} (${why})`] : [];
  });
  return busy.length ? `Cannot retire until every agent is at rest: ${busy.join(", ")}.` : null;
}

function liftedBranches(state: HostState, reach: TrajectoryInfo[]) {
  const retiring = new Set(reach.map((t) => t.name));
  const kept = state.trajectories.filter((t) => t.lifted && t.started_by && retiring.has(t.started_by));
  return kept.length ? [`Lifted branches will stay: ${kept.map((t) => t.name).join(", ")}.`] : [];
}

function retireTitle(name: string, count: number, peer = networkPeer) {
  const who = count === 1 ? name : `${count} agents`;
  return `Retire ${who}${peer ? ` on ${peer}` : ""}?`;
}

function confirmRetirement(state: HostState, info: TrajectoryInfo, reach: TrajectoryInfo[], peer?: string) {
  const count = reach.length;
  return ask(
    retireTitle(info.name, count, peer),
    [
      count === 1
        ? `${info.name} will never run again.`
        : `${info.name} and the ${count - 1} it started directly or indirectly will never run again (${reach
            .slice(1)
            .map((t) => t.name)
            .join(", ")}).`,
      ...liftedBranches(state, reach),
      count === 1
        ? `Its name becomes available for reuse and its private agent directory (including agent-owned views and files) is deleted.`
        : "Their names become available for reuse and their private agent directories (including agent-owned views and files) are deleted.",
      `${count === 1 ? "Its transcript remains" : "Their transcripts remain"} searchable and readable. This cannot be undone; unlike Leave, retirement is permanent.`,
    ],
    "Retire",
  );
}

export async function retireAgent(state: HostState, info: TrajectoryInfo, peer?: string): Promise<boolean> {
  const reason = retireBlockReason(state, info);
  if (reason) {
    api.showRefusal(reason);
    return false;
  }
  const reach = reachOf(state, info);
  if (!(await confirmRetirement(state, info, reach, peer))) return false;
  try {
    const ids = reach.map((t) => t.id);
    const result =
      peer === undefined
        ? await api.retire(info.name, ids)
        : await api.peerOperation(peer, "retire", { names: [info.name], expected_ids: ids });
    if (!result) return false;
  } catch (error) {
    api.showRefusal(
      `Could not confirm retirement; check the current record before retrying. ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
  go(peer === undefined ? paths.trajectory(info.id) : paths.remote(`${peer}/${info.id}`));
  return true;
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
  const reason = !live ? "The host is disconnected." : retireBlockReason(state, info);
  const count = reachOf(state, info).length;
  const description = reason ?? "Permanently retire; keep the searchable transcript.";
  return (
    <button
      type="button"
      className={className}
      aria-disabled={Boolean(reason) || working}
      aria-busy={working}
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
