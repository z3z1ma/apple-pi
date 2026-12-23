import { useContext } from "react";
import { go, openSplit, paths } from "./route.ts";
import { descendantRetirement } from "./agent-retire.tsx";
import { showRefusal, type HostState, type TrajectoryInfo } from "./api.ts";
import { descendantLeave, isArchived, type Tiers } from "./attention.ts";
import { below, Live } from "./facts.ts";

type Team = { state: HostState; lead: TrajectoryInfo; tiers: Tiers; peer?: string };

function teamMembers({ state, lead }: Team) {
  return below(state, lead.name).filter((t) => !t.sideThread);
}

// Always use the complete team, not a filtered, collapsed or directory-local rail projection.
export function DescendantActions({ close, ...team }: Team & { close: () => void }) {
  const { state, lead, tiers, peer } = team;
  const live = useContext(Live);
  const descendants = teamMembers(team);
  if (!descendants.length) return null;
  const active = descendants.filter((t) => !isArchived(tiers, t));
  const leave = descendantLeave(state, lead, active, peer);
  const retire = descendantRetirement(state, lead, descendants, peer);
  function action(label: string, hint: string, blocked: string | null, run: () => Promise<void>, className?: string) {
    const reason = live ? blocked : "The host is disconnected.";
    return (
      <button
        type="button"
        className={className}
        role="menuitem"
        aria-disabled={!!reason}
        title={reason ?? hint}
        data-tip={reason ?? hint}
        onClick={() => {
          close();
          if (reason) showRefusal(reason);
          else void run();
        }}
      >
        <span>
          {label}
          {reason && <small>{reason}</small>}
        </span>
      </button>
    );
  }
  const orbit = `${paths.nucleus(lead.id)}?lens=orbit`;
  return (
    <div role="group" aria-label={`Team under ${lead.name}`}>
      <button
        role="menuitem"
        className="agent-action-break"
        onClick={(event) => {
          close();
          (event.shiftKey ? openSplit : go)(peer ? paths.remote(peer, orbit) : orbit);
        }}
      >
        <span>View team in Nucleus</span>
      </button>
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
        "agent-retire-item",
      )}
    </div>
  );
}
