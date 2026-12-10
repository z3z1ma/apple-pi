import { useEffect, useRef, useState } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { snoozeAgent, snoozeBlocked, type Need } from "./attention.ts";
import "./snooze-dialog.css";

const OPEN = "snooze-at";
export const openSnoozeAt = (t: TrajectoryInfo) => dispatchEvent(new CustomEvent(OPEN, { detail: t.id }));
const localTime = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function SnoozeDialog({ state, needs }: { state: HostState | undefined; needs: Need[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState("");
  const [time, setTime] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const open = (event: Event) => {
      setId((event as CustomEvent<string>).detail);
      setTime(localTime(new Date(Date.now() + 3600_000)));
      setError("");
      dialog.current?.showModal();
    };
    addEventListener(OPEN, open);
    return () => removeEventListener(OPEN, open);
  }, []);
  const t = state?.trajectories.find((agent) => agent.id === id);
  function submit() {
    if (!t || !state || snoozeBlocked(state, t, needs))
      return setError("This agent needs attention now or is no longer in the roster.");
    const until = Date.parse(time);
    if (!Number.isFinite(until) || until <= Date.now()) return setError("Choose a future time.");
    snoozeAgent(t.id, t.name, until);
    dialog.current?.close();
  }
  return (
    <dialog className="snooze-dialog" aria-label="Snooze until a time" ref={dialog}>
      <form className="form" onSubmit={(event) => (event.preventDefault(), submit())}>
        <h2>Snooze {t?.name}</h2>
        <label>
          Until (local time){" "}
          <input type="datetime-local" required value={time} onChange={(event) => setTime(event.target.value)} />
        </label>
        <p>Work continues. Questions, failures and interruptions always come through.</p>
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
