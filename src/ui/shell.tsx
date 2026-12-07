// Host chrome: the top bar, confirmations, the lost-connection banner and the signed-out screen. Nothing an agent
// wrote is drawn here, so these stay usable whatever a view shows.
import { useContext, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from "react";
import { createPortal } from "react-dom";
import * as api from "./api.ts";
import { openNeeds } from "./attention.ts";
import type { Checkpoint, HostState } from "./api.ts";
import { clock } from "./api.ts";
import { busy, dollars, elapsed, Live, stopsAll, useNow } from "./facts.ts";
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
export const isDark = () => (document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
export function toggleTheme() {
  localStorage.setItem(THEME, isDark() ? "light" : "dark");
  applyTheme();
}

export const openCheckpoint = () => document.querySelector<HTMLButtonElement>(".open-checkpoint")?.click();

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
      "this page loses its host",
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
          <label>
            <span className="label">Bash budget</span>
            <input name="total" type="number" min={0} step="any" defaultValue={bash.total} />
          </label>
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
      <button className="btn open-checkpoint" disabled={lost} onClick={() => (setWritten(null), setEmpty(false), setDir(freshDir(stateDir)), ref.current?.showModal())}>
        Checkpoint…
      </button>
      <dialog ref={ref} className="checkpoint" onClick={(e) => e.target === ref.current && ref.current.close()}>
        <form className="form" noValidate onSubmit={submit}>
          <h2>Checkpoint</h2>
          <label>
            <span className="label">Directory</span>
            <input name="dir" value={dir} spellCheck={false} onChange={(e) => (setDir(e.target.value), setEmpty(false))} />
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
              {written.dependencies.length > 0 && <p>{`not captured:\n${written.dependencies.map((d) => `task ${d.task} ${d.path} → ${d.target} (${d.reason})`).join("\n")}`}</p>}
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
      </dialog>
    </>
  );
}

function HostPlate({ state, live, lastEvent, working }: { state: HostState; live: boolean; lastEvent: string; working: boolean }) {
  const now = useNow();
  const { host } = state;
  return (
    <>
      <button className={`cell host-plate${live ? "" : " down"}`} popoverTarget="host-facts" title={host.hostname} aria-label={`Host ${host.hostname}, ${live ? "live" : "no answer"}`}>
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
  return (
    <span className="stop-all">
      <button className="btn stop" disabled={lost} data-tip={stopsAll(state)} onClick={() => api.stopAll()}>
        Stop all
      </button>
    </span>
  );
}

export type Stopped = { agents: string[]; commands: number; at: string };

// What a Stop ended, under the top bar until the human goes elsewhere: each agent a link to its record.
export function StopReceipt({ stopped: { agents, commands, at } }: { stopped: Stopped }) {
  const parts = [
    ...agents.map((name) => (
      <a key={name} className="link" href={paths.trajectory(name)} data-agent={name} onClick={(e) => (e.preventDefault(), go(paths.trajectory(name)))}>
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

export function HostBar({ state, connected, lastEvent, waiting, onPalette }: { state?: HostState; connected: boolean; lastEvent: string; waiting: number; onPalette: () => void }) {
  const { place } = useRoute();
  const lost = Boolean(state) && !connected;
  const spend = state?.trajectories.reduce((sum, t) => sum + t.cost, 0) ?? 0;
  const working = Boolean(state && (state.trajectories.some((t) => t.state === "running") || state.commands.some((c) => c.state === "running")));
  return (
    <header className="hostbar">
      <button className="cell drawer-open" popoverTarget="drawer" aria-label="Agents and tasks">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
        </svg>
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
          <button className="cell do-anything" onClick={onPalette} aria-label="Go to or do anything">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" />
            </svg>
            <Kbd of={KEYS.anywhere.palette} />
          </button>
          <button className="cell needs-tile" data-waiting={waiting > 0} aria-disabled={waiting === 0} onClick={() => waiting > 0 && openNeeds()} aria-label={waiting ? `${waiting} waiting for you` : "Nothing waits for you"}>
            <i />
            <b>{waiting}</b>
            <span className="w">waiting</span>
            <Kbd of={KEYS.anywhere.needs} />
          </button>
          <span className="group meters">
            <BashMeter bash={state.bash} lost={lost} />
            <span className="cell spend" aria-label={`Spend ${dollars(spend)}`}>
              <span className="v">{dollars(spend)}</span>
            </span>
          </span>
          <span className="group acts">
            <CheckpointDialog lost={lost} stateDir={state.host.state_dir} />
            <button className="btn theme" aria-label="Light or dark" onClick={toggleTheme}>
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

// While the host does not answer, this is the one thing on the page that reacts to a key.
export function LostBanner({ state, lastEvent }: { state: HostState; lastEvent: string }) {
  return (
    <div className="downbar" role="alert" tabIndex={-1}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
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

const hourMinute = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", hour12: false });
const dayMonth = new Intl.DateTimeFormat([], { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat([], { day: "numeric", month: "short", year: "numeric" });
const full = new Intl.DateTimeFormat([], { dateStyle: "full", timeStyle: "medium", hour12: false });

// A time as people read it: seconds, minutes or hours ago while recent, the clock today, the date before; the full
// time on hover. It keeps one width per kind, so a ticking value never moves what is beside it.
export function when(iso: string, now: number) {
  const at = new Date(iso);
  const s = Math.max(0, Math.round((now - at.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 3 * 3600) return `${Math.floor(s / 3600)}h`;
  const today = new Date(now);
  if (at.toDateString() === today.toDateString()) return hourMinute.format(at);
  return `${(at.getFullYear() === today.getFullYear() ? dayMonth : dayMonthYear).format(at)} ${hourMinute.format(at)}`;
}

export const fullTime = (iso: string) => full.format(new Date(iso));

// One clock for every time on the page, ticking each second while anything reads it.
export let now = Date.now();
const ticks = new Set<() => void>();
let timer = 0;
export function onTick(tick: () => void) {
  ticks.add(tick);
  if (!timer) {
    now = Date.now();
    timer = window.setInterval(() => {
      now = Date.now();
      ticks.forEach((t) => t());
    }, 1000);
  }
  return () => {
    ticks.delete(tick);
    if (!ticks.size) timer = (clearInterval(timer), 0);
  };
}
const still = () => () => {};

// Re-renders only when its printed text changes; still while the host does not answer.
export function When({ at }: { at: string }) {
  const text = useSyncExternalStore(useContext(Live) ? onTick : still, () => when(at, now));
  return (
    <time
      className="when"
      dateTime={at}
      data-kind={/^\d+[smh]$/.test(text) ? "ago" : text.length === 5 ? "clock" : "date"}
      onPointerEnter={(e) => (e.currentTarget.title ||= fullTime(at))}
    >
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
