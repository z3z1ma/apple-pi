// Host chrome: the top bar, confirmations, the lost-connection banner and the signed-out screen. Nothing an agent
// wrote is drawn here, so these stay usable whatever a view shows.
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import * as api from "./api.ts";
import { openNeeds } from "./attention.ts";
import type { Checkpoint, HostState } from "./api.ts";
import { clock } from "./api.ts";
import { busy, dollars, elapsed, NOTHING_RUNS, stopsAll, useNow } from "./facts.ts";
import { KEYS, Kbd } from "./keys.tsx";
import { Path } from "./instruments.tsx";
import { go, paths, useRoute } from "./route.ts";
import "./shell.css";

// A modal confirmation; resolves true only for the named action. A list body prints each consequence as a fact.
export function ask(title: string, body: string | string[], verb: string) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "confirm";
    const form = document.createElement("form");
    form.method = "dialog";
    form.className = "form";
    const heading = document.createElement("h2");
    heading.textContent = title;
    const text = document.createElement(typeof body === "string" ? "p" : "ul");
    if (typeof body === "string") text.textContent = body;
    else {
      text.className = "facts";
      text.append(...body.map((fact) => Object.assign(document.createElement("li"), { textContent: fact })));
    }
    const row = document.createElement("div");
    row.className = "row";
    const no = document.createElement("button");
    no.className = "btn";
    no.value = "no";
    no.textContent = "Cancel";
    const yes = document.createElement("button");
    yes.className = "btn primary stop";
    yes.value = "yes";
    yes.textContent = verb;
    row.append(no, yes);
    form.append(heading, text, row);
    dialog.append(form);
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "yes");
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    no.focus();
  });
}

const THEME = "apple-pi-theme";
export const applyTheme = () => {
  const chosen = localStorage.getItem(THEME);
  if (chosen) document.documentElement.dataset.theme = chosen;
};
export function toggleTheme() {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  localStorage.setItem(THEME, dark ? "light" : "dark");
  applyTheme();
}

export const openCheckpoint = () => document.querySelector<HTMLButtonElement>(".open-checkpoint")?.click();

export function stopAll(state: HostState) {
  const fact = stopsAll(state);
  if (fact === NOTHING_RUNS) return Promise.resolve(NOTHING_RUNS);
  return api.stopAll().then((done) => (done ? `${fact.replace(/^stops/, "stopped")} · ${clock(new Date().toISOString())}` : ""));
}

export function stopHost(state: HostState) {
  const { hostname, pid } = state.host;
  const runs = state.trajectories.filter((t) => t.state === "running").length;
  return ask(
    `Stop host ${hostname}?`,
    [
      `host process ${pid} exits`,
      `${runs} of ${state.trajectories.length} agents are running; their runs end`,
      `${state.commands.length} live ${state.commands.length === 1 ? "command is" : "commands are"} cancelled`,
      `${state.terminals.length} ${state.terminals.length === 1 ? "terminal hangs" : "terminals hang"} up`,
      "this view loses its host until it is started again from a terminal",
    ],
    "Stop host",
  ).then((yes) => yes && api.stopHost());
}

const compact = new Intl.NumberFormat([], { notation: "compact", maximumFractionDigits: 1 }).format;

const field = (form: HTMLFormElement, name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;

function BashMeter({ bash, lost }: { bash: HostState["bash"]; lost: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const cells = bash.total > 0 && bash.total <= 16 ? Math.ceil(bash.total) : 16;
  const filled = bash.total > 0 ? Math.min(1, bash.reserved / bash.total) * cells : 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await busy(form, api.setBashBudget(Number(field(form, "total"))))) ref.current?.hidePopover();
  }
  return (
    <>
      <button className="cell bash-meter" popoverTarget="bash-budget" disabled={lost} aria-label={`Bash ${bash.reserved} of ${bash.total} reserved, ${bash.queued} queued`}>
        <span className="k">Bash</span>
        <span className={`gauge${bash.total > 0 ? "" : " none"}`} aria-hidden="true">
          {Array.from({ length: cells }, (_, k) => (
            <i key={k} style={{ "--f": Math.max(0, Math.min(1, filled - k)) } as CSSProperties} />
          ))}
        </span>
        <span className="v">
          {compact(bash.reserved)}
          <span className="k">/{compact(bash.total)}</span>
        </span>
        <span className={`queued${bash.queued > 0 ? "" : " none"}`}>{bash.queued} queued</span>
      </button>
      <div popover="auto" id="bash-budget" ref={ref}>
        <form className="form" onSubmit={submit}>
          <span className="label">Bash budget</span>
          <p className="fact-line">
            {bash.reserved} of {bash.total} reserved · {bash.queued} queued
          </p>
          <label>
            Total
            <input name="total" type="number" min={0} step="any" defaultValue={bash.total} />
          </label>
          <div className="row">
            <button className="btn primary">Set budget</button>
          </div>
        </form>
      </div>
    </>
  );
}

function CheckpointDialog({ lost }: { lost: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [written, setWritten] = useState<Checkpoint | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setWritten(await busy(form, api.checkpoint(field(form, "dir"))));
  }
  return (
    <>
      <button className="btn open-checkpoint" disabled={lost} onClick={() => (setWritten(null), ref.current?.showModal())}>
        Checkpoint…
      </button>
      <dialog ref={ref} className="checkpoint" onClick={(e) => e.target === ref.current && ref.current.close()}>
        <form className="form" onSubmit={submit}>
          <h2>Write a checkpoint</h2>
          <p>Every task directory and the workspace database, copied into an empty directory.</p>
          <label>
            <span className="label">Directory</span>
            <input name="dir" placeholder="/path/to/an/empty/directory" required />
          </label>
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
              <p>
                {written.dependencies.length === 0
                  ? "No unresolved dependencies."
                  : `Unresolved dependencies, not captured:\n${written.dependencies.map((d) => `task ${d.task} ${d.path} → ${d.target} (${d.reason})`).join("\n")}`}
              </p>
              <span className="label">Restore, from the working directory the restored agents will use</span>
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
            <button className="btn primary">Write checkpoint</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

function HostPlate({ state, live, lastEvent, working }: { state: HostState; live: boolean; lastEvent: string; working: boolean }) {
  const now = useNow();
  const { host } = state;
  return (
    <>
      <button className={`cell host-plate${live ? "" : " down"}`} popoverTarget="host-facts" aria-label={`Host ${host.hostname}, pid ${host.pid}, ${live ? "live" : "no answer"}`}>
        <i className={`live-dot${live && working ? " working" : ""}`} />
        <b className="hn">{host.hostname}</b>
        <span className="pid">pid {host.pid}</span>
        <span className="up">{live ? elapsed(host.started_at, now) : <Last at={lastEvent} />}</span>
      </button>
      <div popover="auto" id="host-facts" className="host-facts">
        <span className="label">Host</span>
        <dl>
          <dt>name</dt>
          <dd>{host.hostname}</dd>
          <dt>id</dt>
          <dd className="copyable">
            {host.id}
            <Copy value={host.id} />
          </dd>
          <dt>pid</dt>
          <dd className="copyable">
            {host.pid}
            <Copy value={String(host.pid)} />
          </dd>
          <dt>state</dt>
          <dd>
            {live ? (
              working ? (
                "live · work in progress"
              ) : (
                "live · nothing running"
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
            <Copy value={host.state_dir} />
          </dd>
        </dl>
        <div className="row">
          <button className="btn stop open-stop-host" disabled={!live} onClick={() => stopHost(state)}>
            Stop host…
          </button>
        </div>
      </div>
    </>
  );
}

function StopAll({ state, lost }: { state: HostState; lost: boolean }) {
  const [said, setSaid] = useState("");
  const fact = stopsAll(state);
  const working = fact !== NOTHING_RUNS;
  useEffect(() => {
    if (working) setSaid("");
  }, [working]);
  return (
    <span className="stop-all">
      <button className="btn stop" disabled={lost} data-tip={said ? undefined : fact} onClick={async () => setSaid(await stopAll(state))} onBlur={() => setSaid("")}>
        Stop all
      </button>
      {said && (
        <span className="said" role="status">
          {said}
        </span>
      )}
    </span>
  );
}

export function HostBar({ state, connected, lastEvent, waiting, onPalette }: { state?: HostState; connected: boolean; lastEvent: string; waiting: number; onPalette: () => void }) {
  const { place } = useRoute();
  const lost = Boolean(state) && !connected;
  const spend = state?.trajectories.reduce((sum, t) => sum + t.cost, 0) ?? 0;
  const working = Boolean(state && (state.trajectories.some((t) => t.state === "running") || state.commands.some((c) => c.state === "running")));
  return (
    <header className="hostbar">
      <button className="cell drawer-open" popoverTarget="drawer" aria-label={waiting ? `Agents, tasks and machine; ${waiting} waiting for you` : "Agents, tasks and machine"}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
        </svg>
        {waiting > 0 && (
          <span className="drawer-count">
            <i />
            {waiting}
          </span>
        )}
      </button>
      <a className="brand" href="/" aria-label="Floor" title="Floor" onClick={(e) => (e.preventDefault(), go(paths.floor))}>
        <Glyph />
        <span className="brand-name">Apple Pi</span>
        {place.view !== "floor" && <span className="back">Floor</span>}
      </a>
      {state ? <HostPlate state={state} live={connected} lastEvent={lastEvent} working={working} /> : <span className="cell host-plate down">connecting</span>}
      <span className="spacer" />
      {state && (
        <>
          <button className="cell do-anything" onClick={onPalette} title="Go anywhere or do anything" aria-label="Go to or do anything">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" />
            </svg>
            <span className="wide">Go to or do anything</span>
            <Kbd of={KEYS.anywhere.palette} />
          </button>
          <button className="cell needs-tile" data-waiting={waiting > 0} aria-disabled={waiting === 0} onClick={() => waiting > 0 && openNeeds()} aria-label={waiting ? `${waiting} waiting for you; n opens the oldest` : "Nothing waits for you"}>
            <i />
            <b>{waiting}</b>
            <span className="w">waiting</span>
            <Kbd of={KEYS.anywhere.needs} />
          </button>
          <span className="group meters">
            <BashMeter bash={state.bash} lost={lost} />
            <span className="cell spend" title="Spend of all agents, from their recorded usage">
              <span className="k">Spend</span>
              <span className="v">{dollars(spend)}</span>
            </span>
          </span>
          <span className="group acts">
            <CheckpointDialog lost={lost} />
            <button className="btn theme" title="Light or dark" aria-label="Light or dark" onClick={toggleTheme}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="5.5" />
                <path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor" />
              </svg>
            </button>
            <StopAll state={state} lost={lost} />
          </span>
        </>
      )}
    </header>
  );
}

function Glyph() {
  return (
    <svg className="brand-glyph" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="8.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 7h8M8 7v7M12 7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" />
    </svg>
  );
}

export function LostBanner({ state, lastEvent }: { state: HostState; lastEvent: string }) {
  return (
    <div className="downbar" role="alert">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M2 2l12 12M5 5.5A4 4 0 0 0 8 13M11 10.5A4 4 0 0 0 8 3" />
      </svg>
      <span>
        <b>Host {state.host.hostname} does not answer.</b> Last event <Last at={lastEvent} />. Nothing here is live; work may still run on that machine. To stop it, press Ctrl-C in the
        host's own terminal (pid {state.host.pid}). This view reconnects when the host answers.
      </span>
    </div>
  );
}

export function SignedOut() {
  return (
    <div className="signed-out" role="alert">
      <Glyph />
      <h1>This view has no identity.</h1>
      <p className="no-view">Press Enter in the host's terminal to open a view.</p>
    </div>
  );
}

export function Refusal({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <p className="refusal" role="alert">
      <span>Refused: {message}</span>
      <button className="link" onClick={onDismiss}>
        Dismiss
      </button>
    </p>
  );
}

// The time of the last event from the host, if one came.
const Last = ({ at }: { at: string }) => (at ? <When at={at} /> : "—");

// A time as people read it: seconds, minutes or hours ago while recent, the clock today, the date before; the full
// time on hover. It keeps one width per kind, so a ticking value never moves what is beside it.
export function when(iso: string, now: number) {
  const at = new Date(iso);
  const s = Math.max(0, Math.round((now - at.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 3 * 3600) return `${Math.floor(s / 3600)}h`;
  const clock = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const today = new Date(now);
  if (at.toDateString() === today.toDateString()) return clock;
  return `${at.toLocaleDateString([], { day: "numeric", month: "short", year: at.getFullYear() === today.getFullYear() ? undefined : "numeric" })} ${clock}`;
}

export const fullTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "full", timeStyle: "medium", hour12: false });

export function When({ at }: { at: string }) {
  const text = when(at, useNow());
  return (
    <time className="when" dateTime={at} title={fullTime(at)} data-kind={/^\d+[smh]$/.test(text) ? "ago" : text.length === 5 ? "clock" : "date"}>
      {text}
    </time>
  );
}

// Copies a value; the control says "copied" until it returns to rest.
export function Copy({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const rest = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(rest);
  }, [copied]);
  return (
    <button type="button" className="copy" data-copied={copied} title={`Copy ${value}`} onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}>
      <span aria-live="polite">{copied ? "copied" : "copy"}</span>
    </button>
  );
}
