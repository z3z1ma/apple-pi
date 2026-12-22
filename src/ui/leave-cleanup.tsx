import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { inactiveBatch, validHours } from "../core/inactive-retirement.ts";
import { retirementFlags } from "./agent-retire.tsx";
import * as api from "./api.ts";
import { isArchived, type Tiers } from "./attention.ts";
import { ask } from "./controls.tsx";
import { Live } from "./facts.ts";
import { agentStyle } from "./marks.tsx";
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
  if (!automatic) return "Automatic retirement is off";
  return `Auto-retire after ${duration(automatic)}${legacy ? " (older rule)" : ""}`;
}

export function LeaveCleanup({ state, tiers, visible }: { state: api.HostState; tiers: Tiers; visible: boolean }) {
  const cleanup = useCleanup(state, tiers);
  const { automatic, legacy, configure, candidates, submit, live } = cleanup;
  const threshold = useThreshold(automatic);
  const { hours, valid } = threshold;
  if (!visible)
    return automatic ? (
      <div className="cleanup-running">
        <strong>{policyLabel(automatic, legacy)}</strong>
        <button className="btn" onClick={() => configure(null)}>
          Turn off
        </button>
      </div>
    ) : null;
  const ready = valid && live;
  const { eligible: batch, skipped } = candidates(hours);
  async function confirm(auto: boolean) {
    if (!ready) return;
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
        ? {
            heading: `Eligible now · ${batch.length}`,
            items: batch.map((t) => ({ name: t.name, detail: reviewFlags(t, tiers) })),
          }
        : "No agents qualify yet.",
    ];
    if (!(await ask(title, facts, auto ? "Enable" : "Retire"))) return;
    if (!auto) return submit(hours, batch);
    configure(hours);
  }
  return (
    <section className="leave-cleanup" aria-label="Clean up inactive agents">
      <ThresholdControls {...threshold} />
      {valid && <CleanupPreview state={state} batch={batch} tiers={tiers} skipped={skipped} />}
      {!live && <p role="status">Disconnected. Reconnect to review current eligibility.</p>}
      <div className="cleanup-once">
        <p>
          <strong>Permanent for everyone.</strong> Retirement deletes private directories and all undelivered mail,
          including quiet mail. Transcripts stay searchable.
        </p>
        <button className="btn" disabled={!ready || !batch.length} onClick={() => void confirm(false)}>
          {ready && batch.length ? `Review ${batch.length} for retirement…` : "Review retirement…"}
        </button>
      </div>
      <AutomaticRule cleanup={cleanup} hours={hours} ready={ready} onReview={() => void confirm(true)} />
    </section>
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
          <button className="btn" onClick={() => configure(null)}>
            Turn off
          </button>
        )}
      </div>
      {automatic ? (
        <p>
          Saved across tabs and reloads in this browser. Checks every minute while connected. Matches retire without
          another prompt.
        </p>
      ) : (
        <p>Apply this threshold to current and future matches without asking again.</p>
      )}
      {legacy && (
        <p>
          The older rule skips stopped, interrupted and waiting agents, periodic wakes and directory errors. They can
          qualify under the new rule.
        </p>
      )}
      {current && <CurrentMatches agents={current} />}
      {changed && (
        <button className="btn" disabled={!ready} onClick={onReview}>
          {automatic ? "Update" : "Set up"} automatic retirement…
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

function CleanupPreview({
  state,
  batch,
  tiers,
  skipped,
}: {
  state: api.HostState;
  batch: api.TrajectoryInfo[];
  tiers: Tiers;
  skipped: Map<string, string[]>;
}) {
  const excluded = Array.from(skipped.values()).reduce((total, names) => total + names.length, 0);
  const [view, setView] = useState<"eligible" | "skipped" | null>(null);
  const showSkipped = !!excluded && (view === "skipped" || (!view && !batch.length));
  return (
    <div className="cleanup-preview">
      <div className="cleanup-totals" role="group" aria-label="Review agents">
        <button aria-pressed={!showSkipped} onClick={() => setView("eligible")}>
          <strong>{batch.length}</strong> eligible
        </button>
        <button aria-pressed={showSkipped} disabled={!excluded} onClick={() => setView("skipped")}>
          <strong>{excluded}</strong> skipped
        </button>
      </div>
      <p role="status" className="cleanup-caption">
        {showSkipped
          ? "One reason per agent. Skipped agents won’t be retired."
          : "Flags omit quiet mail. Restore or pin an agent to keep it."}
      </p>
      {showSkipped ? (
        <ul className="cleanup-matches" aria-label="Skipped agents" tabIndex={0} key="skipped">
          {Array.from(skipped, ([reason, names]) => (
            <li key={reason} className="cleanup-reason">
              <strong>
                {reason} · {names.length}
              </strong>
              <ul>
                {names.map((name) => (
                  <li key={name} style={agentStyle(state, name)}>
                    {name}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : batch.length ? (
        <ul className="cleanup-matches" aria-label="Eligible for retirement" tabIndex={0} key="eligible">
          {batch.map((t) => (
            <li key={t.id} style={agentStyle(state, t.name, t.id)}>
              <span>{t.name}</span>
              <span>{reviewFlags(t, tiers)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="cleanup-none">No agents qualify.</p>
      )}
      <details>
        <summary>What counts as inactive?</summary>
        <p>
          Time since creation, last entry, going idle or finishing a run, whichever came last. Interrupted agents and
          stopped agents with queued mail can qualify.
        </p>
        <p>
          Retirement cancels waits and periodic wakes. Local agent senders are notified of undelivered direct messages.
          Names become reusable.
        </p>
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

function ThresholdControls({ unit, setUnit, amount, setAmount, valid }: ReturnType<typeof useThreshold>) {
  return (
    <>
      {" "}
      <div className="cleanup-controls">
        <label>
          Inactive for at least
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
          <option value="1">{amount === "1" ? "hour" : "hours"}</option>
          <option value="24">{amount === "1" ? "day" : "days"}</option>
        </select>
      </div>
      <p>Checks everyone on Leave, regardless of search.</p>
      {!valid && (
        <p className="cleanup-error" role="alert">
          Enter 1–{87600 / unit} whole {unit === 24 ? "days" : "hours"}.
        </p>
      )}
    </>
  );
}
