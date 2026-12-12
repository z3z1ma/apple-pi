import { useContext } from "react";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { archiveAgent, notDone, snoozeAgent, snoozeBlocked, togglePin, type Need } from "./attention.ts";
import { retireAgent, retireBlockReason } from "./agent-retire.tsx";
import { setLifted } from "./rail-drag.ts";
import { Live } from "./facts.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { openSplit, paths } from "./route.ts";
import { openSnoozeAt } from "./snooze-dialog.tsx";

function LiftAction({ t, close }: { t: TrajectoryInfo; close: () => void }) {
  const live = useContext(Live);
  if (!t.parent && !t.started_by) return null;
  return (
    <button role="menuitem" disabled={!live} onClick={() => (close(), void setLifted(t, !t.lifted))}>
      <span>
        {t.lifted ? `Nest under ${t.parent ?? t.started_by}` : "Lift to top level"}
        {t.started_by && (
          <small>{t.lifted ? `Include in ${t.started_by}’s retirement` : `Keep when retiring ${t.started_by}`}</small>
        )}
      </span>
    </button>
  );
}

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
      <button role="menuitem" onClick={() => (close(), openSplit(paths.trajectory(t.name)))}>
        <span>Open in split</span>
      </button>
      <button role="menuitem" onClick={() => (void togglePin(t), close())}>
        <span>{pinned ? "Unpin" : "Pin"}</span> <Kbd of={KEYS.floor.pin} />
      </button>
      <LiftAction t={t} close={close} />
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
              <span>Snooze for an hour {blocked && <small>Needs attention now</small>}</span>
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
              <span>Snooze until tomorrow, 9 am</span>
            </button>
            <button role="menuitem" disabled={blocked} onClick={() => (close(), openSnoozeAt(t))}>
              <span>Snooze until a time…</span>
            </button>
          </>
        ))}
      {archived ? (
        <button role="menuitem" onClick={() => (notDone(t.id), close())}>
          <span>Restore</span>
        </button>
      ) : (
        <button
          role="menuitem"
          aria-disabled={Boolean(archiveReason)}
          onClick={() => (close(), archiveAgent(state, t.name, needs))}
        >
          <span>Archive {archiveReason && <small>{archiveReason}</small>}</span> <Kbd of={KEYS.floor.done} />
        </button>
      )}
      <button
        role="menuitem"
        aria-disabled={Boolean(retirementReason)}
        onClick={() => (close(), retirementReason ? api.showRefusal(retirementReason) : void retireAgent(state, t))}
      >
        <span>Retire {retirementReason && <small>{retirementReason}</small>}</span>
      </button>
    </>
  );
}

// Both the floor's visible Retry button and the agent context menu send the same request.
export const retryAgent = (name: string) => api.operation("send", { message: "Please try again.", to: [name] });
