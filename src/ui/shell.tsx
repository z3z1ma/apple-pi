import { session } from "./identity.ts";
import { Presence } from "./presence.tsx";
// Host chrome: the top bar, confirmations, the lost-connection banner and the signed-out screen. Nothing an agent
// wrote is drawn here, so these stay usable whatever a view shows.
import { useContext, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CatchUpSummary } from "./catch-up-mark.ts";
import { Inbox } from "./inbox.tsx";
import * as api from "./api.ts";
import { openNeeds } from "./attention.ts";
import type { Checkpoint, HostState } from "./api.ts";
import { clock } from "./api.ts";
import { busy, dollars, elapsed, stopsAll, useNow } from "./facts.ts";
import { KEYS, Kbd } from "./keys.tsx";
import { Path } from "./path.tsx";
import { ask, Copy } from "./controls.tsx";
import { When } from "./time.tsx";
export { ask, Copy } from "./controls.tsx";
export { When, fullTime } from "./time.tsx";
import { workspaceHref, go, paths, useRoute } from "./route.ts";
import "./shell.css";
import { UsageInspector } from "./usage-inspector.tsx";

export { applyTheme, isDark, toggleTheme } from "./settings.tsx";
import { Settings, toggleTheme } from "./settings.tsx";

export const openCheckpoint = () => document.querySelector<HTMLButtonElement>(".open-checkpoint")?.click();

function stopHost(state: HostState) {
  const { hostname, pid } = state.host;
  const runs = state.trajectories.filter((t) => t.state === "running").length;
  return ask(
    `Stop host ${hostname}?`,
    [
      `host process ${pid} exits`,
      `${runs} of ${state.trajectories.length} agents are running; their runs end`,
      `${state.commands.length} live ${state.commands.length === 1 ? "command is" : "commands are"} cancelled`,
      `${state.terminals.length} ${state.terminals.length === 1 ? "terminal hangs" : "terminals hang"} up`,
      "this page loses its host",
    ],
    "Stop host",
  ).then((yes) => yes && api.stopHost());
}

const compact = new Intl.NumberFormat([], { notation: "compact", maximumFractionDigits: 1 });

// The slider offers a working scale, not a limit on the exact budget.
const bashScale = (total: number) => Math.max(16, Math.ceil(total), Math.min(Number.MAX_VALUE, Math.ceil(total * 2)));

function BashMeter({ bash, lost }: { bash: HostState["bash"]; lost: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState(String(bash.total));
  const [scale, setScale] = useState(bashScale(bash.total));
  const value = Number(target);
  const sliderValue = Math.max(0, Math.min(scale, value || 0));
  const sliderStep = scale >= 100 || scale < 10 ? scale / 100 : 1;
  const cells = bash.total > 0 && bash.total <= 16 ? Math.ceil(bash.total) : 16;
  const filled = bash.total > 0 ? Math.min(1, bash.reserved / bash.total) * cells : 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await busy(form, api.setBashBudget(Number(target)))) ref.current?.hidePopover();
  }
  return (
    <>
      <button
        className="cell bash-meter"
        popoverTarget="bash-budget"
        disabled={hostControlDisabled(!lost)}
        aria-label={`Bash ${bash.reserved} of ${bash.total} reserved, ${bash.queued} queued`}
      >
        <span className="k">Bash</span>
        <span className={`gauge${bash.total > 0 ? "" : " none"}`} aria-hidden="true">
          {Array.from({ length: cells }, (_, k) => (
            <i key={k} style={{ "--f": Math.max(0, Math.min(1, filled - k)) } as CSSProperties} />
          ))}
        </span>
        <span className="v">
          {compact.format(bash.reserved)}
          <span className="k">/{compact.format(bash.total)}</span>
        </span>
        <span className={`queued${bash.queued > 0 ? "" : " none"}`}>{bash.queued} queued</span>
      </button>
      <div
        popover="auto"
        id="bash-budget"
        ref={ref}
        onBeforeToggle={(event) => {
          if (event.newState === "open") {
            setTarget(String(bash.total));
            setScale(bashScale(bash.total));
          }
        }}
      >
        <form className="form" onSubmit={submit}>
          <h2>Bash budget</h2>
          <div className="bash-reading">
            <span>
              {bash.reserved} reserved / {bash.total} total
            </span>
            <span>{bash.queued} queued</span>
          </div>
          <label>
            <span className="label">Adjust capacity</span>
            <input
              className="budget-slider"
              type="range"
              min={0}
              max={scale}
              step={sliderStep}
              value={sliderValue}
              style={{ "--target": `${(sliderValue / scale) * 100}%` } as CSSProperties}
              onChange={(e) => setTarget(e.target.value)}
            />
            <span aria-hidden="true" className="bash-scale">
              <span>0</span>
              <span>{compact.format(scale / 2)}</span>
              <span>{compact.format(scale)}</span>
            </span>
          </label>
          <div className="budget-zoom" aria-label="Bash capacity scale">
            <button
              type="button"
              className="btn small"
              aria-label="Narrow Bash capacity range"
              disabled={scale / 10 < 1 || value > scale / 10}
              onClick={() => setScale(scale / 10)}
            >
              ÷10
            </button>
            <button
              type="button"
              className="btn small"
              aria-label="Widen Bash capacity range"
              disabled={scale >= Number.MAX_VALUE}
              onClick={() => setScale(Math.min(Number.MAX_VALUE, scale * 10))}
            >
              ×10
            </button>
          </div>
          <label>
            <span className="label">Exact budget</span>
            <input
              name="total"
              type="number"
              min={0}
              step="any"
              required
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                const value = e.target.valueAsNumber;
                if (Number.isFinite(value) && value > scale) setScale(bashScale(value));
              }}
            />
          </label>
          <p>Zero pauses new reservations; running commands are not stopped.</p>
          <div className="row">
            <button className="btn primary">Set</button>
          </div>
        </form>
      </div>
    </>
  );
}

// A new directory beside the host's state directory, named for the moment the dialog opened.
function freshDir(stateDir: string) {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${stateDir.replace(/\/+[^/]*\/*$/, "")}/checkpoints/${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

function CheckpointDialog({ lost, stateDir }: { lost: boolean; stateDir: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [written, setWritten] = useState<Checkpoint | null>(null);
  const [dir, setDir] = useState("");
  const [empty, setEmpty] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dir.trim()) return setEmpty(true);
    setWritten(await busy(event.currentTarget, api.checkpoint(dir.trim())));
  }
  return (
    <>
      <button
        className="btn open-checkpoint"
        disabled={lost}
        onClick={(event) => {
          event.currentTarget.closest<HTMLElement>("#host-facts")?.hidePopover();
          setWritten(null);
          setEmpty(false);
          setDir(freshDir(stateDir));
          ref.current?.showModal();
        }}
      >
        Checkpoint…
      </button>
      {createPortal(
        <dialog ref={ref} className="checkpoint" onClick={(e) => e.target === ref.current && ref.current.close()}>
          <form className="form" noValidate onSubmit={submit}>
            <h2>Checkpoint</h2>
            <label>
              <span className="label">Directory</span>
              <input
                name="dir"
                value={dir}
                spellCheck={false}
                onChange={(e) => (setDir(e.target.value), setEmpty(false))}
              />
            </label>
            {empty && <p className="refusal">No directory</p>}
            <div className="refusals" />
            {written && (
              <div className="checkpoint-result">
                <span className="copyable">
                  <span className="seal">Checkpoint {written.id.slice(0, 8)}</span>
                  <Copy value={written.id} />
                </span>
                <p className="copyable">
                  <span>
                    written to <Path value={written.dir} />
                  </span>
                  <Copy value={written.dir} />
                </p>
                {written.dependencies.length > 0 && (
                  <p>{`not captured:\n${written.dependencies.map((d) => `task ${d.task} ${d.path} → ${d.target} (${d.reason})`).join("\n")}`}</p>
                )}
                <span className="label">Restore, in the agents' working directory</span>
                <div className="restore">
                  <pre>{written.restore}</pre>
                  <Copy value={written.restore} />
                </div>
              </div>
            )}
            <div className="row">
              <button type="button" className="btn" onClick={() => ref.current?.close()}>
                Close
              </button>
              <button className="btn primary">Write</button>
            </div>
          </form>
        </dialog>,
        document.body,
      )}
    </>
  );
}

const hostControlDisabled = (live: boolean) => !live || session()?.person.role === "member";

function HostPlate({
  state,
  live,
  lastEvent,
  working,
  spend,
}: {
  state: HostState;
  live: boolean;
  lastEvent: string;
  working: boolean;
  spend: number;
}) {
  const now = useNow();
  const { host } = state;
  return (
    <>
      <button
        className={`cell host-plate${live ? "" : " down"}`}
        popoverTarget="host-facts"
        title={host.hostname}
        aria-label={`Host ${host.hostname}, ${live ? "live" : "no answer"}`}
      >
        <i className={`live-dot${live && working ? " working" : ""}`} />
        <b className="hn">{host.hostname}</b>
      </button>
      <div popover="auto" id="host-facts" className="host-facts">
        <dl>
          <dt>name</dt>
          <dd>{host.hostname}</dd>
          <dt>id</dt>
          <dd className="copyable">
            {host.id}
            <Copy value={host.id} label="Copy host ID" />
          </dd>
          <dt>pid</dt>
          <dd className="copyable">
            {host.pid}
            <Copy value={String(host.pid)} label="Copy process ID" />
          </dd>
          <dt>state</dt>
          <dd>
            {live ? (
              working ? (
                "live · working"
              ) : (
                "live · idle"
              )
            ) : (
              <>
                no answer since <Last at={lastEvent} />
              </>
            )}
          </dd>
          <dt>up</dt>
          <dd>
            {elapsed(host.started_at, now)} · since <When at={host.started_at} />
          </dd>
          <dt>dir</dt>
          <dd className="copyable">
            <Path value={host.state_dir} />
            <Copy value={host.state_dir} label="Copy state directory" />
          </dd>
        </dl>
        <div className="host-tools">
          <button className="btn mobile-meter" disabled={hostControlDisabled(live)} popoverTarget="bash-budget">
            <span>Bash</span>
            <span>
              {compact.format(state.bash.reserved)}/{compact.format(state.bash.total)} · {state.bash.queued} queued
            </span>
          </button>
          <button
            className="btn mobile-meter"
            disabled={!live}
            onClick={(event) => {
              event.currentTarget.closest<HTMLElement>("#host-facts")?.hidePopover();
              document.querySelector<HTMLButtonElement>(".hostbar .spend")?.click();
            }}
          >
            <span>Usage history</span>
            <span>{dollars(spend)}</span>
          </button>
          <CheckpointDialog lost={hostControlDisabled(live)} stateDir={host.state_dir} />
          <button className="btn" onClick={toggleTheme}>
            Light or dark
          </button>
        </div>
        <div className="row">
          <button
            className="btn stop open-stop-host"
            disabled={hostControlDisabled(live)}
            onClick={() => stopHost(state)}
          >
            Stop host…
          </button>
        </div>
      </div>
    </>
  );
}

function StopAll({ state, lost }: { state: HostState; lost: boolean }) {
  return (
    <span className="stop-all">
      <button
        className="btn stop"
        disabled={lost}
        data-tip={`All directories on this host · ${stopsAll(state)}`}
        onClick={() => api.stopAll()}
      >
        {state?.network ? `Stop all on ${state.host.hostname}` : "Stop all"}
      </button>
    </span>
  );
}

export type Stopped = { agents: string[]; commands: number; at: string };

// What a Stop ended, under the top bar until the human goes elsewhere: each agent a link to its record.
export function StopReceipt({ stopped: { agents, commands, at } }: { stopped: Stopped }) {
  const parts = [
    ...agents.map((name) => (
      <a
        key={name}
        className="link"
        href={workspaceHref(paths.trajectory(name))}
        data-agent={name}
        onClick={(e) => (e.preventDefault(), go(paths.trajectory(name)))}
      >
        {name}
      </a>
    )),
    ...(commands ? [`${commands} ${commands === 1 ? "command" : "commands"}`] : []),
  ];
  return (
    <p className="stop-receipt" role="status">
      <span>
        {parts.length
          ? ["Stopped ", ...parts.flatMap((part, i) => [i === 0 ? "" : i === parts.length - 1 ? " and " : ", ", part])]
          : "Nothing was running"}
      </span>
      <span className="at">{clock(at)}</span>
    </p>
  );
}

function NotificationBell() {
  const count = useContext(CatchUpSummary)?.count;
  const label =
    count === undefined ? "Notifications" : `Notifications · ${count} new ${count === 1 ? "result" : "results"}`;
  return (
    <button
      className="btn notification-bell"
      aria-label={label}
      title={`${label} · Catch up`}
      onClick={() => {
        dispatchEvent(new Event("catch-up-latest"));
        go(paths.catchUp);
      }}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M5 8a5 5 0 0 1 10 0c0 4 2 4 2 6H3c0-2 2-2 2-6ZM8 16.5a2.4 2.4 0 0 0 4 0M10 1.5V3" />
      </svg>
      {!!count && <b>{count > 99 ? "99+" : count}</b>}
    </button>
  );
}

function HostActions({ state, lost }: { state: HostState; lost: boolean }) {
  const owner = session()?.person.role !== "member";
  return (
    <span className="group acts">
      <NotificationBell />
      <button className="btn theme" title="Switch theme" aria-label="Light or dark" onClick={toggleTheme}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor" />
        </svg>
      </button>
      {owner && <StopAll state={state} lost={lost} />}
      <Settings />
    </span>
  );
}
function activeHost(state: HostState | undefined) {
  return Boolean(
    state &&
    (state.trajectories.some((t) => t.state === "running") || state.commands.some((c) => c.state === "running")),
  );
}
export function HostBar({
  state,
  connected,
  lastEvent,
  waiting,
  onPalette,
}: {
  state?: HostState;
  connected: boolean;
  lastEvent: string;
  waiting: number;
  onPalette: () => void;
}) {
  const { place } = useRoute();
  const lost = Boolean(state) && !connected;
  const spend = state?.trajectories.reduce((sum, t) => sum + t.cost, 0) ?? 0;
  const working = activeHost(state);
  return (
    <header className="hostbar">
      <button className="cell drawer-open" popoverTarget="drawer" aria-label="Agents and tasks">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
        </svg>
      </button>
      <a
        className="brand"
        href={workspaceHref(paths.home)}
        aria-label="Nucleus"
        title="Nucleus"
        onClick={(e) => (e.preventDefault(), go(paths.home))}
      >
        <Glyph />
        <span className="brand-name">Apple Pi</span>
        {place.view !== "nucleus" && <span className="back">Nucleus</span>}
      </a>
      {state ? (
        <HostPlate state={state} live={connected} lastEvent={lastEvent} working={working} spend={spend} />
      ) : (
        <span className="cell host-plate down">connecting</span>
      )}
      {state && (
        <>
          <Presence state={state} connected={connected} />
          <button
            className="cell do-anything"
            aria-haspopup="dialog"
            onClick={onPalette}
            aria-label="Go to or do anything"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" />
            </svg>
            <span className="hint">
              Search<span> or run a command</span>
            </span>
            <Kbd of={KEYS.anywhere.palette} />
          </button>
          <Inbox state={state} />
          <button
            className="cell needs-tile"
            data-waiting={waiting > 0}
            aria-disabled={waiting === 0}
            onClick={() => waiting > 0 && openNeeds()}
            aria-label={waiting ? `${waiting} waiting for you` : "Nothing waits for you"}
          >
            <i />
            <b>{waiting}</b>
            <span className="w">waiting</span>
            <Kbd of={KEYS.anywhere.needs} />
          </button>
          <span className="group meters">
            <BashMeter bash={state.bash} lost={lost} />
            <UsageInspector spend={spend} lost={lost} state={state} />
          </span>
          <HostActions state={state} lost={lost} />
        </>
      )}
    </header>
  );
}

export function Glyph({ className = "brand-glyph", children }: { className?: string; children?: ReactNode }) {
  return (
    <svg className={className} viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="8.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 7h8M8 7v7M12 7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" />
      {children}
    </svg>
  );
}

// While the host does not answer, this is the one thing on the page that reacts to a key.
export function LostBanner({ state, lastEvent }: { state: HostState; lastEvent: string }) {
  return (
    <div className="downbar" role="alert" tabIndex={-1}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M2 2l12 12M5 5.5A4 4 0 0 0 8 13M11 10.5A4 4 0 0 0 8 3" />
      </svg>
      <span>
        <b>{state.host.hostname} does not answer</b> · last event <Last at={lastEvent} />
      </span>
      <span className="what">Ctrl-C in its terminal stops it · pid {state.host.pid}</span>
    </div>
  );
}

export function SignedOut() {
  return (
    <div className="signed-out" role="alert">
      <Glyph />
      <h1>Signed out</h1>
      <p className="no-view">Press Enter in the host's terminal.</p>
    </div>
  );
}

// A host refusal: printed in the open dialog that caused it, when it has a place for it, else above the composer.
export function Refusal({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const line = (
    <p className="refusal" role="alert">
      <span>{message}</span>
      <button className="dismiss" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </p>
  );
  const slot = document.querySelector("dialog:modal .refusals");
  return slot ? createPortal(line, slot) : line;
}

// The time of the last event from the host, if one came.
const Last = ({ at }: { at: string }) => (at ? <When at={at} /> : "—");
