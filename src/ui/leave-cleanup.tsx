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

// Keep existing authorizations narrow until the owner confirms the broader rule.
function readPolicy(key: string) {
  const updated = readHours(`${key}:idle`);
  const previous = readHours(key);
  return { automatic: updated ?? previous, legacy: !updated && !!previous };
}

const consequence =
  "Retirement is permanent for everyone. Names become reusable and private agent directories are deleted. Transcripts remain searchable.";
const duration = (hours: number) =>
  hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`;

function useCleanup(state: api.HostState, tiers: Tiers) {
  const key = policyKey(state);
  const live = useContext(Live);
  const [{ automatic, legacy }, setPolicy] = useState(() => readPolicy(key));
  const busy = useRef(false);
  const candidates = (ttl: number, legacyRule = false) => {
    const included = new Set(state.trajectories.filter((t) => isArchived(tiers, t)).map((t) => t.id));
    return inactiveBatch(state, included, ttl, Date.now(), { snoozed: tiers.snoozed, legacy: legacyRule });
  };
  const submit = async (ttl: number, agents: api.TrajectoryInfo[], legacyRule = false) => {
    if (!agents.length || busy.current || !live) return;
    busy.current = true;
    try {
      await api.retireBatch({ hours: ttl, ids: agents.map((t) => t.id), includeIdleStates: !legacyRule });
    } finally {
      busy.current = false;
    }
  };
  const sweep = useEffectEvent(() => {
    const current = readPolicy(key);
    if (automatic && current.automatic === automatic && current.legacy === legacy)
      void submit(automatic, candidates(automatic, legacy).eligible, legacy);
  });
  useEffect(() => {
    const sync = () => setPolicy(readPolicy(key));
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  useEffect(() => {
    if (!live || !automatic) return;
    const timer = window.setInterval(sweep, 60_000);
    return () => clearInterval(timer);
  }, [live, automatic]);
  function configure(hours: number | null) {
    localStorage.removeItem(key);
    if (hours === null) localStorage.removeItem(`${key}:idle`);
    else localStorage.setItem(`${key}:idle`, String(hours));
    setPolicy(readPolicy(key));
  }
  return { automatic, legacy, configure, candidates, submit, live };
}

function policyLabel(automatic: number | null, legacy: boolean) {
  if (!automatic) return "Auto off";
  return `Auto after ${duration(automatic)}${legacy ? " (older rule)" : ""}`;
}

const emptyPreview = { eligible: [], skipped: new Map<string, string[]>() };

export function LeaveCleanup({ state, tiers, visible }: { state: api.HostState; tiers: Tiers; visible: boolean }) {
  const { automatic, legacy, configure, candidates, submit, live } = useCleanup(state, tiers);
  const { unit, setUnit, amount, setAmount, hours, valid } = useThreshold(automatic);
  const { eligible: batch, skipped } = visible ? candidates(hours) : emptyPreview;
  async function confirm(auto: boolean) {
    const title = auto
      ? `Automatically retire after ${duration(hours)}?`
      : `Retire ${batch.length} inactive agent${batch.length === 1 ? "" : "s"}?`;
    const facts = [
      `All agents on Leave inactive for at least ${duration(hours)}, regardless of search. Includes automatic Leave, unread records, interrupted agents and stopped agents with queued mail. Retirement cancels waits and periodic wakes.`,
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
      <summary>Clean up inactive agents · {policyLabel(automatic, legacy)}</summary>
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
      <CleanupPreview skipped={skipped} valid={valid} unit={unit} />
      <div className="cleanup-controls">
        {legacy && (
          <p>Your current automatic rule skips stopped, interrupted and waiting agents. Update it to include them.</p>
        )}
        {(legacy || automatic !== hours) && (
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

function CleanupPreview({ skipped, valid, unit }: { skipped: Map<string, string[]>; valid: boolean; unit: number }) {
  return (
    <>
      <p>
        {valid
          ? "All of Leave, regardless of search. Interrupted agents and stopped agents with queued mail can qualify. Local agent senders are notified of undelivered direct messages."
          : `Enter 1–${87600 / unit} whole ${unit === 24 ? "days" : "hours"}.`}
      </p>
      {skipped.size > 0 && (
        <div>
          Skipped · one reason per agent
          {Array.from(skipped, ([reason, names]) => (
            <details key={reason}>
              <summary>
                {reason} · {names.length}
              </summary>
              {names.join(", ")}
            </details>
          ))}
        </div>
      )}
    </>
  );
}

function useThreshold(automatic: number | null) {
  const [unit, setUnit] = useState((automatic ?? 0) % 24 ? 1 : 24);
  const [amount, setAmount] = useState(String((automatic ?? 720) / unit));
  const hours = Number.isInteger(Number(amount)) ? Number(amount) * unit : 0;
  const valid = validHours(hours);
  return { unit, setUnit, amount, setAmount, hours, valid };
}
