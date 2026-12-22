import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { inactiveBatch, validHours } from "../core/inactive-retirement.ts";
import { retirementFlags } from "./agent-retire.tsx";
import * as api from "./api.ts";
import { isArchived, type Tiers } from "./attention.ts";
import { ask } from "./controls.tsx";
import { Live } from "./facts.ts";
import { personalKey } from "./identity.ts";
import { preferenceId } from "./preferences.ts";
import "./leave-cleanup.css";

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
  const cleanup = useCleanup(state, tiers);
  const { automatic, legacy, configure, candidates, submit, live } = cleanup;
  const { unit, setUnit, amount, setAmount, hours, valid } = useThreshold(automatic);
  const [expanded, setExpanded] = useState(false);
  const reviewing = visible && expanded;
  const ready = valid && live;
  const { eligible: batch, skipped } = reviewing ? candidates(hours) : emptyPreview;
  async function confirm(auto: boolean) {
    if (!ready || !reviewing) return;
    const title = auto
      ? `Automatically retire after ${duration(hours)}?`
      : `Retire ${batch.length} inactive agent${batch.length === 1 ? "" : "s"}?`;
    const facts = [
      `All agents on Leave inactive for at least ${duration(hours)}, regardless of search. Includes automatic Leave, unread records, interrupted agents and stopped agents with queued mail. Retirement cancels waits and periodic wakes.`,
      ...(auto
        ? [
            "Saved across tabs and reloads in this browser. Turn off here. Checks every minute while connected. Future matches retire without another prompt. Restore or pin an agent to keep it.",
          ]
        : []),
      "Quiet mail is not counted in the flags. All undelivered mail, including quiet mail, is lost. Local agent senders are notified of undelivered direct messages.",
      consequence,
      batch.length
        ? `Eligible now (${batch.length}): ${batch.map((t) => reviewName(t, tiers)).join("; ")}.`
        : "No agents qualify yet.",
    ];
    if (!(await ask(title, facts, auto ? "Enable" : "Retire"))) return;
    if (!auto) return submit(hours, batch);
    configure(hours);
  }
  return (
    <details className="leave-cleanup" hidden={!visible} onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>
        <span>Clean up inactive agents</span>
        <span>{policyLabel(automatic, legacy)}</span>
      </summary>
      <div className="cleanup-controls">
        <label>
          Inactive for{" "}
          <input
            type="number"
            min="1"
            aria-invalid={!valid}
            max={87600 / unit}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <select aria-label="Inactivity unit" value={unit} onChange={(e) => setUnit(Number(e.target.value))}>
          <option value="1">hours</option>
          <option value="24">days</option>
        </select>
      </div>
      {valid ? (
        <CleanupPreview batch={batch} tiers={tiers} skipped={skipped} />
      ) : (
        <p className="cleanup-error" role="alert">
          Enter 1–{87600 / unit} whole {unit === 24 ? "days" : "hours"}.
        </p>
      )}
      {!live && <p role="status">Disconnected. Reconnect to review current eligibility.</p>}
      <div className="cleanup-controls">
        <button className="btn small" disabled={!ready || !batch.length} onClick={() => void confirm(false)}>
          Retire {batch.length}…
        </button>
        <span>One-time action · permanent for everyone</span>
      </div>
      {reviewing && <AutomaticRule cleanup={cleanup} hours={hours} ready={ready} onReview={() => void confirm(true)} />}
    </details>
  );
}

function AutomaticRule({
  cleanup,
  hours,
  ready,
  onReview,
}: {
  cleanup: ReturnType<typeof useCleanup>;
  hours: number;
  ready: boolean;
  onReview: () => void;
}) {
  const { automatic, legacy, configure, candidates } = cleanup;
  const changed = legacy || automatic !== hours;
  const current = automatic && changed ? candidates(automatic, legacy).eligible : null;
  return (
    <div className="cleanup-auto">
      <div className="cleanup-controls">
        <strong>{policyLabel(automatic, legacy)}</strong>
        {automatic && (
          <button className="link" onClick={() => configure(null)}>
            Turn off
          </button>
        )}
      </div>
      {automatic && (
        <p>
          Saved across tabs and reloads in this browser. Checks every minute while connected. Matches retire without
          another prompt.
        </p>
      )}
      {legacy && (
        <p>
          The older rule skips stopped, interrupted and waiting agents, periodic wakes and directory errors. They can
          qualify under the new rule.
        </p>
      )}
      {current && <CurrentMatches agents={current} />}
      {changed && (
        <button className="btn small" disabled={!ready} onClick={onReview}>
          {automatic ? "Update" : "Enable"} automatic retirement…
        </button>
      )}
    </div>
  );
}

function CurrentMatches({ agents }: { agents: api.TrajectoryInfo[] }) {
  if (!agents.length) return <p>Current rule still applies · none eligible</p>;
  return (
    <details>
      <summary>Current rule still applies · {agents.length} eligible</summary>
      {agents.map((t) => t.name).join(", ")}
    </details>
  );
}

function reviewFlags(t: api.TrajectoryInfo, tiers: Tiers) {
  const flags = retirementFlags(t);
  if (tiers.unseen.get(t.name)) flags.push("unread");
  if (tiers.autoArchived.has(t.name)) flags.push("automatic Leave");
  return flags.join(" · ");
}

function reviewName(t: api.TrajectoryInfo, tiers: Tiers) {
  const flags = reviewFlags(t, tiers);
  return flags ? `${t.name} (${flags})` : t.name;
}

function CleanupPreview({
  batch,
  tiers,
  skipped,
}: {
  batch: api.TrajectoryInfo[];
  tiers: Tiers;
  skipped: Map<string, string[]>;
}) {
  const excluded = Array.from(skipped.values()).reduce((total, names) => total + names.length, 0);
  return (
    <div className="cleanup-preview">
      <p role="status">
        <strong>
          {batch.length} eligible · {excluded} skipped
        </strong>{" "}
        · All of Leave, regardless of search. Flags omit quiet mail. All undelivered mail is lost on retirement.
      </p>
      {batch.length > 0 && (
        <ul className="cleanup-matches" aria-label="Eligible for retirement" tabIndex={0}>
          {batch.map((t) => (
            <li key={t.id}>
              <span>{t.name}</span>
              <span>{reviewFlags(t, tiers)}</span>
            </li>
          ))}
        </ul>
      )}
      {skipped.size > 0 && (
        <details>
          <summary>Skipped · one reason per agent</summary>
          {Array.from(skipped, ([reason, names]) => (
            <details key={reason}>
              <summary>
                {reason} · {names.length}
              </summary>
              {names.join(", ")}
            </details>
          ))}
        </details>
      )}
      <details>
        <summary>What counts as inactive?</summary>
        <p>
          Time since creation, last entry, going idle or finishing a run, whichever came last. Interrupted agents and
          stopped agents with queued mail can qualify.
        </p>
        <p>
          Restore or pin an agent to keep it. Retirement cancels waits and periodic wakes. Local agent senders are
          notified of undelivered direct messages.
        </p>
        <p>{consequence}</p>
      </details>
    </div>
  );
}

function useThreshold(automatic: number | null) {
  const [unit, setUnit] = useState((automatic ?? 0) % 24 ? 1 : 24);
  const [amount, setAmount] = useState(String((automatic ?? 720) / unit));
  const hours = Number.isInteger(Number(amount)) ? Number(amount) * unit : 0;
  const valid = validHours(hours);
  return { unit, setUnit, amount, setAmount, hours, valid };
}
