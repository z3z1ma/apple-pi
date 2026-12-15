import { useContext } from "react";
import { AgentMenuTrigger } from "./agent-menu.tsx";
import { descendantRetirement } from "./agent-retire.tsx";
import { showRefusal, type HostState, type TrajectoryInfo } from "./api.ts";
import { descendantLeave, isArchived, type Need, type Tiers } from "./attention.ts";
import { below, Live } from "./facts.ts";

type Team = { state: HostState; lead: TrajectoryInfo; needs: Need[]; tiers: Tiers; peer?: string };

function teamMembers({ state, lead }: Team) {
  return below(state, lead.name).filter((t) => !t.sideThread);
}

export function DescendantActions({ menu, ...team }: Team & { menu?: boolean }) {
  const { lead, peer } = team;
  if (!menu) return <Actions {...team} />;
  return (
    <AgentMenuTrigger
      id={`branch-${peer ?? ""}-${lead.id}`}
      name={`descendants of ${lead.name}${peer ? ` on ${peer}` : ""}`}
    >
      {(close) => <Actions {...team} close={close} />}
    </AgentMenuTrigger>
  );
}

// Always use the complete team, not a filtered, collapsed or directory-local rail projection.
function Actions({ close, ...team }: Team & { close?: () => void }) {
  const { state, lead, needs, tiers, peer } = team;
  const live = useContext(Live);
  const descendants = teamMembers(team);
  if (!descendants.length) return null;
  const active = descendants.filter((t) => !isArchived(tiers, t));
  const leave = descendantLeave(state, lead, active, needs, peer);
  const retire = descendantRetirement(state, lead, descendants, peer);
  function action(label: string, hint: string, blocked: string | null, run: () => Promise<void>) {
    const reason = live ? blocked : "The host is disconnected.";
    return (
      <button
        type="button"
        className={close ? undefined : "btn small"}
        role={close ? "menuitem" : undefined}
        aria-disabled={!!reason}
        title={reason ?? hint}
        data-tip={reason ?? hint}
        onClick={() => {
          close?.();
          if (reason) showRefusal(reason);
          else void run();
        }}
      >
        <span>
          {label}
          {close && reason && <small>{reason}</small>}
        </span>
      </button>
    );
  }
  return (
    <>
      {action(
        `Put descendants on leave (${leave.count})`,
        `Keep ${lead.name} and protected agents visible.`,
        leave.reason,
        leave.leave,
      )}
      {action(
        `Retire descendants (${descendants.length})`,
        `Keep ${lead.name}. Review all descendants, including those on leave.`,
        retire.reason,
        retire.retire,
      )}
    </>
  );
}
