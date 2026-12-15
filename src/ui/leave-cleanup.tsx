import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { inactiveBatch, validHours } from "../core/inactive-retirement.ts";
import * as api from "./api.ts";
import { isArchived, type Tiers } from "./attention.ts";
import { ask } from "./controls.tsx";
import { Live } from "./facts.ts";
import { personalKey } from "./identity.ts";
import { preferenceId } from "./preferences.ts";

// Never copy an authorization into another workspace via presentation preferences.
function policyKey(state: api.HostState) {
  const workspace = [state.host.hostname, state.host.state_dir, state.workspaceCreatedAt];
  return personalKey(`apple-pi-retire-inactive:${preferenceId(JSON.stringify(workspace))}`);
}
function readHours(key: string) {
  const value = Number(localStorage.getItem(key));
  return validHours(value) ? value : null;
}

const consequence =
  "Retirement is permanent for everyone. Names become reusable and private agent directories are deleted. Transcripts remain searchable.";
const duration = (hours: number) =>
  hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`;

function useCleanup(state: api.HostState, tiers: Tiers) {
  const key = policyKey(state);
  const live = useContext(Live);
  const [automatic, setAutomatic] = useState(() => readHours(key));
  const busy = useRef(false);
  const candidates = (ttl: number) => {
    const included = new Set(
      state.trajectories.filter((t) => isArchived(tiers, t) && !tiers.snoozed.has(t.name)).map((t) => t.id),
    );
    return inactiveBatch(state, included, ttl, Date.now());
  };
  const submit = async (ttl: number, agents: api.TrajectoryInfo[]) => {
    if (!agents.length || busy.current || !live) return;
    busy.current = true;
    try {
      await api.retireBatch({ hours: ttl, ids: agents.map((t) => t.id) });
    } finally {
      busy.current = false;
    }
  };
  const sweep = useEffectEvent(() => {
    if (automatic && readHours(key) === automatic) void submit(automatic, candidates(automatic));
  });
  useEffect(() => {
    const sync = () => setAutomatic(readHours(key));
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  useEffect(() => {
    if (!live || !automatic) return;
    const timer = window.setInterval(sweep, 60_000);
    return () => clearInterval(timer);
  }, [live, automatic]);
  function configure(hours: number | null) {
    if (hours === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(hours));
    setAutomatic(hours);
  }
  return { automatic, configure, candidates, submit, live };
}

export function LeaveCleanup({ state, tiers, visible }: { state: api.HostState; tiers: Tiers; visible: boolean }) {
  const { automatic, configure, candidates, submit, live } = useCleanup(state, tiers);
  const { unit, setUnit, amount, setAmount, hours, valid } = useThreshold(automatic);
  const batch = visible ? candidates(hours) : [];
  async function confirm(auto: boolean) {
    const title = auto
      ? `Automatically retire after ${duration(hours)}?`
      : `Retire ${batch.length} inactive agent${batch.length === 1 ? "" : "s"}?`;
    const facts = [
      `All agents on Leave inactive for at least ${duration(hours)}, regardless of search. Includes automatic Leave and unread records.`,
      ...(auto
        ? [
            "Check every minute while this browser is connected. Future matches retire without another prompt. Restore or pin an agent to keep it.",
          ]
        : []),
      consequence,
      batch.length
        ? `Eligible now (${batch.length}): ${batch.map((t) => t.name).join(", ")}.`
        : "No agents qualify yet.",
    ];
    if (!(await ask(title, facts, auto ? "Enable" : "Retire"))) return;
    if (!auto) return submit(hours, batch);
    configure(hours);
  }
  return (
    <details className="leave-cleanup" hidden={!visible}>
      <summary>Clean up inactive agents · {automatic ? `Auto after ${duration(automatic)}` : "Auto off"}</summary>
      <div className="cleanup-controls">
        <label>
          Inactive for{" "}
          <input type="number" min="1" max={87600 / unit} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <select aria-label="Inactivity unit" value={unit} onChange={(e) => setUnit(Number(e.target.value))}>
          <option value="1">hours</option>
          <option value="24">days</option>
        </select>
        <button className="btn small" disabled={!live || !batch.length} onClick={() => void confirm(false)}>
          Retire {batch.length}…
        </button>
      </div>
      <p>
        {valid
          ? "All of Leave, not just search results. Skips protected agents and parents with ineligible descendants."
          : `Enter 1–${87600 / unit} whole ${unit === 24 ? "days" : "hours"}.`}
      </p>
      <div className="cleanup-controls">
        {automatic !== hours && (
          <button className="btn small" disabled={!live || !valid} onClick={() => void confirm(true)}>
            {automatic ? "Update" : "Enable"} automatic retirement…
          </button>
        )}
        {automatic && (
          <button className="link" onClick={() => configure(null)}>
            Turn off
          </button>
        )}
      </div>
    </details>
  );
}

function useThreshold(automatic: number | null) {
  const [unit, setUnit] = useState((automatic ?? 0) % 24 ? 1 : 24);
  const [amount, setAmount] = useState(String((automatic ?? 720) / unit));
  const hours = Number.isInteger(Number(amount)) ? Number(amount) * unit : 0;
  const valid = validHours(hours);
  return { unit, setUnit, amount, setAmount, hours, valid };
}
