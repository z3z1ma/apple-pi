import { MachineSwitch } from "./machine-switch.tsx";
import { networkPeer } from "./network-scope.ts";
import { networkFrame } from "./pane.ts";
import { session } from "./identity.ts";
import { Presence } from "./presence.tsx";
// Host chrome: the top bar, confirmations, the lost-connection banner and the signed-out screen. Nothing an agent
// wrote is drawn here, so these stay usable whatever a view shows.
import {
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Inbox } from "./inbox.tsx";
import * as api from "./api.ts";
import { openNeeds } from "./attention.ts";
import type { HostState } from "./api.ts";
import { clock } from "./api.ts";
import { useBudgetWrite } from "./budget.tsx";
import { dollars, elapsed, stopsAll, useNow } from "./facts.ts";
import { KEYS, Kbd } from "./keys.tsx";
import { Path } from "./path.tsx";
import { ask, Copy } from "./controls.tsx";
import { fullTime, When } from "./time.tsx";
export { ask, Copy } from "./controls.tsx";
export { When, fullTime } from "./time.tsx";
import { focusDraft } from "./reading-composer.ts";
import { workspaceHref, go, paths, useRoute, mainCovered, revealMain } from "./route.ts";
import "./shell.css";
import { UsageInspector } from "./usage-inspector.tsx";

export { applyTheme, isDark, toggleTheme } from "./settings.tsx";
import { startAgent } from "./composer.tsx";
import { openSettings, toggleTheme } from "./settings.tsx";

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

type CapacityProps = { bash: HostState["bash"]; lost: boolean };

function BashMeter({ bash, lost, commands }: CapacityProps & { commands: HostState["commands"] }) {
  const [edition, opened] = useState(0);
  const cells = bash.total > 0 && bash.total <= 16 ? Math.ceil(bash.total) : 16;
  const filled = bash.total > 0 ? Math.min(1, bash.reserved / bash.total) * cells : 0;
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
        onBeforeToggle={(event) => {
          if (event.newState === "open") opened((n) => n + 1);
        }}
      >
        {edition > 0 && <CapacityEditor key={edition} bash={bash} lost={lost} commands={commands} />}
      </div>
    </>
  );
}

function CapacityReading({ bash }: Pick<CapacityProps, "bash">) {
  const free = bash.total - bash.reserved;
  return (
    <dl className="bash-reading">
      {[
        ["Budget", bash.total],
        ["Reserved", bash.reserved],
        [free < 0 ? "Over" : "Free", Number(Math.abs(free).toPrecision(12))],
        ["Queued", bash.queued],
      ].map(([name, n]) => (
        <div key={name} data-warn={name === "Over" || (name === "Queued" && bash.queued > 0)}>
          <dt>{name}</dt>
          <dd>{n}</dd>
        </div>
      ))}
    </dl>
  );
}

function CapacityPreview({ bash, value }: Pick<CapacityProps, "bash"> & { value: number }) {
  const gap = value - bash.reserved;
  return (
    <div className="bash-preview" data-warn={gap < 0 || value === 0}>
      <strong>
        {value === 0
          ? "Positive loads will wait"
          : gap < 0
            ? "Over budget until load drops"
            : `${Number(gap.toPrecision(12))} free at current load`}
      </strong>
      <p>Running commands continue. Reservations wait in order until the next load fits.</p>
    </div>
  );
}

function CommandList({ commands }: { commands: HostState["commands"] }) {
  return (
    <details className="bash-commands">
      <summary>Commands · {commands.length}</summary>
      <div>
        {commands.map((c) => (
          <details key={c.id}>
            <summary>
              <b>
                #{c.id} · {c.trajectory}
              </b>{" "}
              {c.state} · load {c.load}
            </summary>
            <pre>{c.command}</pre>
          </details>
        ))}
      </div>
    </details>
  );
}

function capacityDraft(total: number, start: number, target: string, blocked: boolean) {
  const value = target === "" ? NaN : Number(target);
  const valid = Number.isFinite(value) && value >= 0;
  const stale = start !== total;
  const disabled = hostControlDisabled(!blocked) || !valid || stale || value === total;
  return { value, valid, stale, disabled };
}

function CapacityStatus({
  bash,
  start,
  lost,
  saving,
  draft,
}: CapacityProps & { start: number; saving: boolean; draft: ReturnType<typeof capacityDraft> }) {
  if (lost) return <p>Last known capacity. Changes are unavailable until reconnected.</p>;
  if (saving) return <p>Saving Bash capacity…</p>;
  if (draft.stale)
    return (
      <p>
        Budget changed from {start} to {bash.total}. Reset to the new value before editing.
      </p>
    );
  if (!draft.valid) return <p>Enter a number of at least zero.</p>;
  return <CapacityPreview bash={bash} value={draft.value} />;
}

function CapacityEditor({ bash, lost, commands }: CapacityProps & { commands: HostState["commands"] }) {
  const [start, setStart] = useState(bash.total);
  const [target, setTarget] = useState(String(bash.total));
  const [scale, setScale] = useState(bashScale(bash.total));
  const { saving, save } = useBudgetWrite("bash");
  const draft = capacityDraft(bash.total, start, target, lost || saving);
  const { value, valid, stale, disabled } = draft;
  function reset() {
    setStart(bash.total);
    setTarget(String(bash.total));
    setScale(bashScale(bash.total));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (disabled) return;
    await save(form, { total: value });
  }
  return (
    <form className="form" data-budget="bash" onSubmit={submit}>
      <header>
        <h2>Bash capacity</h2>
        <span className="label">Host-wide</span>
      </header>
      <CapacityReading bash={bash} />
      {commands.length > 0 && <CommandList commands={commands} />}
      <button
        type="button"
        className="link"
        onClick={(event) => {
          event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          go(paths.commands);
        }}
      >
        Manage commands →
      </button>
      <CapacityDial {...{ scale, value, target, setScale, setTarget }} />
      <div role="status">
        <CapacityStatus {...{ bash, start, lost, saving, draft }} />
      </div>
      <div className="refusals" />
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={reset}
          disabled={!stale && value === bash.total && scale === bashScale(bash.total)}
        >
          Reset
        </button>
        <button className="btn primary" disabled={disabled}>
          {valid && value !== bash.total ? `Set to ${value}` : "Set budget"}
        </button>
      </div>
    </form>
  );
}

function CapacityDial({
  scale,
  value,
  target,
  setScale,
  setTarget,
}: {
  scale: number;
  value: number;
  target: string;
  setScale: (v: number) => void;
  setTarget: (v: string) => void;
}) {
  const sliderValue = Math.max(0, Math.min(scale, value || 0));
  const sliderStep = scale >= 100 || scale < 10 ? scale / 100 : 1;
  return (
    <div className="bash-dial">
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
    </div>
  );
}

const hostControlDisabled = (live: boolean) => !live || session()?.person.role === "member";

function MachineButton({
  host,
  live,
  working,
  selectable,
}: {
  host: HostState["host"];
  live: boolean;
  working: boolean;
  selectable: boolean;
}) {
  const label = networkPeer ? `Remote · ${networkPeer}` : "Local";
  return (
    <button
      className={`cell host-plate${live ? "" : " down"}`}
      popoverTarget="host-facts"
      title={`${label} · ${host.hostname}`}
      aria-label={`${selectable ? "Switch machine · " : ""}${label} · Host ${host.hostname}, ${live ? "live" : "no answer"}`}
    >
      <i className={`live-dot${live && working ? " working" : ""}`} />
      <b className="hn">{live ? label : `${label} · Offline`}</b>
      {selectable && (
        <svg className="switch-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )}
    </button>
  );
}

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
  const selectable = !networkFrame && !!(state.network || networkPeer);
  const [open, setOpen] = useState(false);
  return (
    <>
      <MachineButton host={host} live={live} working={working} selectable={selectable} />
      <div
        popover="auto"
        id="host-facts"
        className="host-facts"
        onBeforeToggle={(event) => setOpen(event.newState === "open")}
      >
        {selectable && open && <MachineSwitch live={live} hostname={host.hostname} />}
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
          <button className="btn" onClick={toggleTheme}>
            Light or dark
          </button>
        </div>
        <div className="host-stop">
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
        aria-label={state.network ? `Stop all on ${networkPeer ?? state.host.hostname}` : "Stop all"}
        data-tip={`All directories on ${state.host.hostname} · ${stopsAll(state)}`}
        onClick={() => api.stopAll()}
      >
        <span>Stop all</span>
        {state.network && <span className="stop-site">{networkPeer ?? state.host.hostname}</span>}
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

const smallBar = matchMedia("(max-width: 760px)");
function watchBar(change: () => void) {
  smallBar.addEventListener("change", change);
  return () => smallBar.removeEventListener("change", change);
}
function workspaceActionIndex(key: string, at: number, count: number) {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return (at + 1) % count;
  if (key === "ArrowUp") return (at + count - 1) % count;
  return -1;
}

// Keep both popovers mounted across rotations: membership, following and unsent notes belong to this tab.
function WorkspaceActions({ state, connected }: { state: HostState; connected: boolean }) {
  const compact = useSyncExternalStore(watchBar, () => smallBar.matches);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => menu.current?.hidePopover();
  return (
    <>
      {compact && (
        <button
          className="cell workspace-more"
          aria-label="Workspace, inbox and settings"
          popoverTarget="workspace-actions"
        >
          <svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden="true">
            <circle cx="4" cy="10" r="1.55" />
            <circle cx="10" cy="10" r="1.55" />
            <circle cx="16" cy="10" r="1.55" />
          </svg>
        </button>
      )}
      <div
        id="workspace-actions"
        ref={menu}
        popover={compact ? "auto" : undefined}
        onKeyDown={(event) => {
          if (
            !compact ||
            event.target !== document.activeElement ||
            !(event.target instanceof HTMLButtonElement) ||
            event.target.parentElement !== event.currentTarget ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey
          )
            return;
          const entries = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(":scope > button:not(:disabled)"),
          );
          const next = workspaceActionIndex(event.key, entries.indexOf(event.target), entries.length);
          if (next < 0) return;
          event.preventDefault();
          event.stopPropagation();
          entries[next]?.focus();
        }}
        onToggle={(e) => {
          if (e.target === menu.current && e.newState === "open")
            menu.current?.querySelector("button")?.focus({ preventScroll: true });
        }}
      >
        {compact && (
          <button
            className="quick-launch"
            onClick={() => {
              close();
              startAgent(state);
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              aria-hidden="true"
            >
              <path d="M8 2v12M2 8h12" />
            </svg>{" "}
            New agent
          </button>
        )}
        <Presence state={state} connected={connected} />
        <Inbox state={state} />
        {compact && (
          <>
            <button
              className="quick-home"
              onClick={() => {
                close();
                go(paths.home);
              }}
            >
              <Glyph className="menu-glyph" /> Nucleus
            </button>
            <button className="quick-host" popoverTarget="host-facts">
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                aria-hidden="true"
              >
                <rect x="1" y="2" width="14" height="10" rx="1.5" />
                <path d="M5 14h6M8 12v2M3 7h2l2-3 2 6 2-3h2" />
              </svg>
              {state.network && !networkFrame ? "Switch machine" : "Host & usage"}{" "}
              <span>{networkPeer ?? (connected ? state.host.hostname : "Offline")}</span>
            </button>
            <button
              className="quick-settings"
              onClick={() => {
                close();
                openSettings();
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                aria-hidden="true"
              >
                <path d="M1 5h3m4 0h7M1 11h7m4 0h3" />
                <circle cx="6" cy="5" r="2" />
                <circle cx="10" cy="11" r="2" />
              </svg>
              Settings
            </button>
          </>
        )}
      </div>
    </>
  );
}

function HostActions({ state, lost, bell }: { state: HostState; lost: boolean; bell: ReactNode }) {
  const owner = session()?.person.role === "owner";
  return (
    <span className="group acts">
      {bell}
      <button className="btn theme" title="Switch theme" aria-label="Light or dark" onClick={toggleTheme}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor" />
        </svg>
      </button>
      {owner && <StopAll state={state} lost={lost} />}
    </span>
  );
}
function activeHost(state: HostState | undefined) {
  return Boolean(
    state &&
    (state.trajectories.some((t) => t.state === "running") || state.commands.some((c) => c.state === "running")),
  );
}
function idleHost(state: HostState | undefined, working: boolean) {
  return !working && state?.commands.length === 0;
}
const draftPlaces = new Set([
  "changes",
  "tasks",
  "task",
  "timeline",
  "place",
  "catchUp",
  "observation",
  "direction",
  "ideas",
]);

export function HostBar({
  bell,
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
  bell: ReactNode;
}) {
  const { place } = useRoute();
  const lost = Boolean(state) && !connected;
  const spend = state?.trajectories.reduce((sum, t) => sum + t.cost, 0) ?? 0;
  const working = activeHost(state);
  return (
    <header className="hostbar" data-idle={idleHost(state, working)}>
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
          <div className="travel">
            {([false, true] as const).map((forward) => (
              <button
                type="button"
                key={+forward}
                title={forward ? "Forward" : "Back"}
                aria-label={forward ? "Forward" : "Back"}
                onClick={() => (forward ? history.forward() : history.back())}
              >
                <svg viewBox="0 0 16 16" style={{ transform: forward ? "scaleX(-1)" : undefined }}>
                  <path d="M13 8H3m4.5-4.5L3 8l4.5 4.5" />
                </svg>
              </button>
            ))}
          </div>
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
          <span className="bar-rest" />
          {draftPlaces.has(place.view) && (
            <button
              className="cell draft-switch"
              aria-label="Toggle message draft"
              title="Message draft · i"
              onClick={() => {
                if (!mainCovered()) return void dispatchEvent(new Event("toggle-draft"));
                revealMain();
                focusDraft(document.querySelector<HTMLTextAreaElement>(".main > form.composer textarea"));
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25">
                <path d="M3 2h10q1 0 1 1v7q0 1-1 1H8l-4 3v-3H3q-1 0-1-1V3q0-1 1-1Z" />
              </svg>
            </button>
          )}
          <button
            className="cell needs-tile"
            data-waiting={waiting > 0}
            aria-disabled={waiting === 0}
            onClick={() => waiting > 0 && openNeeds()}
            aria-label={waiting ? `${waiting} waiting for you` : "Nothing waits for you"}
          >
            <i />
            <span className="w">Needs you</span>
            <b>{waiting}</b>
          </button>
          <span className="group meters">
            <BashMeter commands={state.commands} bash={state.bash} lost={lost} />
            <UsageInspector spend={spend} lost={lost} state={state} />
          </span>
          <WorkspaceActions state={state} connected={connected} />
          <HostActions bell={bell} state={state} lost={lost} />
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
export function LostBanner({ state, lastEvent, lost }: { state: HostState; lastEvent: string; lost: boolean }) {
  const [announcedLoss, announce] = useState(false);
  useEffect(() => {
    if (lost) announce(true);
    else if (announcedLoss) {
      const done = setTimeout(() => announce(false), 5000);
      return () => clearTimeout(done);
    }
    return undefined;
  }, [lost, announcedLoss]);
  return (
    <>
      <span className="connection-speech" role="status">
        {!lost && announcedLoss && `Reconnected to ${state.host.hostname}`}
      </span>
      {lost && (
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
            <b>Disconnected from {networkPeer ?? state.host.hostname}</b> · Retrying automatically
          </span>
          <span className="last-event">
            Last update <Last at={lastEvent} />
          </span>
        </div>
      )}
    </>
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

// Only the form that submitted a change gets its inline error. Once closed
// or replaced, leave the message available at the top of the workspace.
function activeSlot(slot: Element | null) {
  return slot?.isConnected && slot.closest(":popover-open, dialog:modal") ? slot : null;
}
export function Refusal({
  message,
  slot,
  onDismiss,
}: {
  message: string;
  slot: Element | null;
  onDismiss: () => void;
}) {
  const [, refresh] = useState(0);
  const target = activeSlot(slot);
  useLayoutEffect(() => {
    if (!target) return;
    const check = () => {
      if (!activeSlot(target)) refresh((n) => n + 1);
    };
    const observer = new MutationObserver(check);
    for (let node = target.parentElement; node; node = node.parentElement) observer.observe(node, { childList: true });
    document.addEventListener("toggle", check, true);
    document.addEventListener("close", check, true);
    target.scrollIntoView({ block: "nearest" });
    check();
    return () => {
      observer.disconnect();
      document.removeEventListener("toggle", check, true);
      document.removeEventListener("close", check, true);
    };
  }, [target]);
  const line = (
    <div className="refusal" role="alert">
      <span>{message}</span>
      <button type="button" className="dismiss" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
  return target ? createPortal(line, target) : line;
}

// Relative time stops ticking when the host is offline. Show a fixed reading instead.
const lastFormat = new Intl.DateTimeFormat([], {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});
const Last = ({ at }: { at: string }) =>
  at ? (
    <time dateTime={at} title={fullTime(at)}>
      {lastFormat.format(new Date(at))}
    </time>
  ) : (
    "—"
  );
