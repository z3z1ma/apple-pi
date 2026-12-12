import { createContext, useContext, useState } from "react";
import { entryOwner, type HostState } from "./api.ts";
import { Copy } from "./controls.tsx";
import { go, openSide, paths } from "./route.ts";

// Only the peer with an authenticated directory snapshot can interpret its
// own namespace. Never feed a foreign pointer to an unqualified RefChip.
export const TeamOrigin = createContext<HostState | undefined>(undefined);

function localAction(state: HostState, pointer: string) {
  const record = /^(message|task):([1-9]\d*)$/.exec(pointer);
  if (record) {
    const id = Number(record[2]);
    if (!Number.isSafeInteger(id)) return;
    if (record[1] === "message") return () => openSide(pointer);
    if (state.tasks.some((task) => task.id === id)) return () => go(paths.task(id));
    return;
  }
  const [, agent, id] = /^entry:([^/#\s]+)\/([^/#\s]+)$/.exec(pointer) ?? [];
  if (!agent || !id) return;
  return async (button: HTMLButtonElement) => {
    const owner = await entryOwner(`${agent}/${id}`);
    if (owner.id !== agent && owner.trajectory !== agent) throw new Error("Entry owner mismatch");
    if (button.isConnected) go(paths.trajectory(owner.id, id));
  };
}

export function TeamReference({ value }: { value: string }) {
  const state = useContext(TeamOrigin);
  const [failed, setFailed] = useState(false);
  const colon = value.indexOf(":");
  const host = value.slice(0, colon);
  const open = state?.teamHost === host && localAction(state, value.slice(colon + 1));
  return (
    <div className="team-note">
      Reference only · <code>{value}</code> <Copy value={value} />{" "}
      {open ? (
        <button
          className="link"
          onClick={async (event) => {
            try {
              await open(event.currentTarget);
            } catch {
              setFailed(true);
            }
          }}
        >
          Open on {host}
        </button>
      ) : (
        "Unavailable here"
      )}
      {failed && <span role="alert"> Record unavailable</span>}
    </div>
  );
}
