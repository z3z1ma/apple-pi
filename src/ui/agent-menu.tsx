import { useContext } from "react";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { archiveAgent, notDone, snoozeAgent, snoozeBlocked, togglePin, type Need } from "./attention.ts";
import { retireAgent, retireBlockReason } from "./agent-retire.tsx";
import { Live } from "./facts.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { openSide } from "./route.ts";
import { openSnoozeAt } from "./snooze-dialog.tsx";

export function AgentMenuItems({
  state,
  t,
  pinned,
  archived,
  snoozed,
  needs,
  archiveReason,
  close,
}: {
  state: HostState;
  t: TrajectoryInfo;
  pinned: boolean;
  archived: boolean;
  snoozed: number | undefined;
  needs: Need[];
  archiveReason: string | undefined;
  close: () => void;
}) {
  const live = useContext(Live);
  const blocked = snoozeBlocked(state, t, needs);
  const snooze = (until: number | null) => (snoozeAgent(t.id, t.name, until), close());
  const retirementReason = !live ? "The host is disconnected." : retireBlockReason(state, t);
  return (
    <>
      <button role="menuitem" onClick={() => (close(), openSide(`agent:${t.name}`))}>
        <span>
          Open beside <small>View this agent alongside the current record</small>
        </span>
      </button>
      <button role="menuitem" onClick={() => (void togglePin(t), close())}>
        <span>
          {pinned ? "Unpin" : "Pin"} <small>{pinned ? "Allow automatic archiving" : "Keep visible in workspace"}</small>
        </span>{" "}
        <Kbd of={KEYS.floor.pin} />
      </button>
      {!archived &&
        (snoozed !== undefined ? (
          <button role="menuitem" onClick={() => snooze(null)}>
            <span>
              Resume attention <small>Deferred until {new Date(snoozed).toLocaleString()}</small>
            </span>
          </button>
        ) : (
          <>
            <button role="menuitem" disabled={blocked} onClick={() => snooze(Date.now() + 3600_000)}>
              <span>
                Snooze for an hour{" "}
                <small>{blocked ? "Needs attention now" : "Skip in next unread · work continues"}</small>
              </span>
            </button>
            <button
              role="menuitem"
              disabled={blocked}
              onClick={() => {
                const tomorrow = new Date();
                tomorrow.setDate(tomorrow.getDate() + 1);
                tomorrow.setHours(9, 0, 0, 0);
                snooze(tomorrow.getTime());
              }}
            >
              <span>
                Snooze until tomorrow, 9 am <small>Skip attention overnight · work continues</small>
              </span>
            </button>
            <button role="menuitem" disabled={blocked} onClick={() => (close(), openSnoozeAt(t))}>
              <span>
                Snooze until a time… <small>Choose when to resume attention</small>
              </span>
            </button>
          </>
        ))}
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
