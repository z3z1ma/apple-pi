import { useEffect, useRef, useState } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { snoozeAgent, snoozeBlocked, type Need } from "./attention.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { networkPeer } from "./network-scope.ts";
import "./snooze-dialog.css";

const OPEN = "snooze-at";
type Target = { id: string; peer: string | undefined };
export const openSnoozeAt = (t: TrajectoryInfo, peer?: string) =>
  dispatchEvent(new CustomEvent<Target>(OPEN, { detail: { id: t.id, peer } }));
const localTime = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function SnoozeDialog({ state, needs }: { state: HostState | undefined; needs: Need[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Target>();
  const owners = useOwners();
  const [time, setTime] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const open = (event: Event) => {
      setTarget((event as CustomEvent<Target>).detail);
      setTime(localTime(new Date(Date.now() + 3600_000)));
      setError("");
      dialog.current?.showModal();
    };
    addEventListener(OPEN, open);
    return () => removeEventListener(OPEN, open);
  }, []);
  // Re-resolve the original host and UUID on every update. A peer that went
  // offline must not turn this into a snooze of a same-name local agent.
  const peer = target?.peer;
  const owner = peer === undefined ? { state, needs, live: true } : owners.get(peer);
  const t = owner?.state?.trajectories.find((agent) => agent.id === target?.id);
  const machine = peer ?? networkPeer;
  function submit() {
    if (!owner?.live) return setError("This machine is no longer connected.");
    if (!t || !owner.state || snoozeBlocked(owner.state, t, owner.needs))
      return setError("This agent needs attention now or is no longer in the roster.");
    const until = Date.parse(time);
    if (!Number.isFinite(until) || until <= Date.now()) return setError("Choose a future time.");
    snoozeAgent(t.id, t.name, until, peer);
    dialog.current?.close();
  }
  return (
    <dialog className="snooze-dialog" aria-label="Snooze until a time" ref={dialog}>
      <form className="form" onSubmit={(event) => (event.preventDefault(), submit())}>
        <h2>
          Snooze attention · {t?.name}
          {machine && ` on ${machine}`}
        </h2>
        <label>
          Until (local time){" "}
          <input type="datetime-local" required value={time} onChange={(event) => setTime(event.target.value)} />
        </label>
        {error && (
          <p role="alert" className="fail-fact">
            {error}
          </p>
        )}
        <footer className="row">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Snooze
          </button>
        </footer>
      </form>
    </dialog>
  );
}
