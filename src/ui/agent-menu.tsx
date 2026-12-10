import { useContext } from "react";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { archiveAgent, notDone, togglePin, type Need } from "./attention.ts";
import { retireAgent, retireBlockReason } from "./agent-retire.tsx";
import { Live } from "./facts.ts";
import { Kbd, KEYS } from "./keys.tsx";

export function AgentMenuItems({
  state,
  t,
  pinned,
  archived,
  needs,
  archiveReason,
  close,
}: {
  state: HostState;
  t: TrajectoryInfo;
  pinned: boolean;
  archived: boolean;
  needs: Need[];
  archiveReason: string | undefined;
  close: () => void;
}) {
  const live = useContext(Live);
  const retirementReason = !live ? "The host is disconnected." : retireBlockReason(state, t);
  return (
    <>
      <button role="menuitem" onClick={() => (togglePin(t.name), close())}>
        <span>
          {pinned ? "Unpin" : "Pin"} <small>{pinned ? "Allow automatic archiving" : "Keep visible in workspace"}</small>
        </span>{" "}
        <Kbd of={KEYS.floor.pin} />
      </button>
      {archived ? (
        <button role="menuitem" onClick={() => (notDone(t.id), close())}>
          <span>
            Restore <small>Show in workspace again</small>
          </span>
        </button>
      ) : (
        <button
          role="menuitem"
          aria-disabled={Boolean(archiveReason)}
          onClick={() => (close(), archiveAgent(state, t.name, needs))}
        >
          <span>
            Archive <small>{archiveReason ?? "Hide agent and eligible descendants · reversible"}</small>
          </span>{" "}
          <Kbd of={KEYS.floor.done} />
        </button>
      )}
      <button
        role="menuitem"
        aria-disabled={Boolean(retirementReason)}
        onClick={() => (close(), retirementReason ? api.showRefusal(retirementReason) : void retireAgent(state, t))}
      >
        <span>
          Retire <small>{retirementReason ?? "End permanently · keep record"}</small>
        </span>
      </button>
    </>
  );
}

// Both the floor's visible Retry button and the agent context menu send the same request.
export const retryAgent = (name: string) => api.operation("send", { message: "Please try again.", to: [name] });
