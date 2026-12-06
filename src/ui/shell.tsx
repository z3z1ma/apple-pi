// Host chrome: the top bar, confirmations, the lost-connection banner and the signed-out screen. Nothing an agent
// wrote is drawn here, so these stay usable whatever a view shows.
import { useRef, useState, type FormEvent } from "react";
import * as api from "./api.ts";
import type { Checkpoint, HostState } from "./api.ts";
import { clock } from "./api.ts";
import { busy, dollars, elapsed, useNow } from "./facts.ts";
import { Path } from "./instruments.tsx";
import { go, paths } from "./route.ts";
import "./shell.css";

// A modal confirmation; resolves true only for the named action.
export function ask(title: string, body: string, verb: string) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "confirm";
    const form = document.createElement("form");
    form.method = "dialog";
    const heading = document.createElement("h2");
    heading.textContent = title;
    const text = document.createElement("p");
    text.textContent = body;
    const row = document.createElement("div");
    row.className = "row";
    const no = document.createElement("button");
    no.className = "btn";
    no.value = "no";
    no.textContent = "Cancel";
    const yes = document.createElement("button");
    yes.className = "btn stop";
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
function toggleTheme() {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  localStorage.setItem(THEME, dark ? "light" : "dark");
  applyTheme();
}

const field = (form: HTMLFormElement, name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;

function BashMeter({ bash, lost }: { bash: HostState["bash"]; lost: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const filled = bash.total > 0 ? Math.min(1, bash.reserved / bash.total) : bash.reserved > 0 ? 1 : 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await busy(form, api.setBashBudget(Number(field(form, "total"))))) ref.current?.hidePopover();
  }
  return (
    <>
      <button className="meter bash-meter" popoverTarget="bash-budget" title="Host-wide Bash budget" disabled={lost}>
        <span className="k">Bash</span>
        <span className="gauge" aria-hidden="true">
          <i style={{ width: `${filled * 100}%` }} />
          {bash.total <= 12 && Array.from({ length: Math.max(0, Math.ceil(bash.total) - 1) }, (_, k) => <b key={k} style={{ left: `${((k + 1) / bash.total) * 100}%` }} />)}
        </span>
        <span className="v">
          {bash.reserved}
          <span className="k"> / {bash.total}</span>
        </span>
        {bash.queued > 0 && <span className="queued">{bash.queued} queued</span>}
        {lost && <span className="k">last known</span>}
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
            <button className="btn">Set budget</button>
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
          <input name="dir" placeholder="Empty directory for the checkpoint" aria-label="Checkpoint directory" required />
          <div className="row">
            <button type="button" className="btn" onClick={() => ref.current?.close()}>
              Close
            </button>
            <button className="btn">Write checkpoint</button>
          </div>
          {written && (
            <div className="hf checkpoint-result">
              <pre>
                Checkpoint {written.id.slice(0, 8)} written to <Path value={written.dir} />
                {"\n"}
                {written.dependencies.length === 0
                  ? "No unresolved dependencies."
                  : `Unresolved dependencies, not captured:\n${written.dependencies.map((d) => `task ${d.task} ${d.path} → ${d.target} (${d.reason})`).join("\n")}`}
                {"\n\n"}Restore it, from the working directory the restored trajectories will use:
              </pre>
              <pre className="restore">{written.restore}</pre>
            </div>
          )}
        </form>
      </dialog>
    </>
  );
}

export function HostBar({ state, connected, lastEvent, onPalette }: { state?: HostState; connected: boolean; lastEvent: string; onPalette: () => void }) {
  const now = useNow();
  const lost = Boolean(state) && !connected;
  const spend = state?.trajectories.reduce((sum, t) => sum + t.cost, 0) ?? 0;
  return (
    <header className="hostbar">
      <a className="brand" href="/" aria-label="Apple Pi" onClick={(e) => (e.preventDefault(), go(paths.floor))}>
        <Glyph />
        <span>Apple Pi</span>
      </a>
      {state && (
        <span className="host-id" title={`host id ${state.host.id}\nstate ${state.host.state_dir}`}>
          <b>{state.host.hostname}</b>
          <span className="k wide">
            {state.host.id.slice(0, 8)} · pid {state.host.pid}
          </span>
        </span>
      )}
      {state && connected && (
        <span className="live">
          <i />
          live <span className="k">{elapsed(state.host.started_at, now)}</span>
        </span>
      )}
      {lost && (
        <span className="live down">
          <i />
          no answer since {lastEvent}
        </span>
      )}
      {!state && <span className="live down">connecting</span>}
      <span className="spacer" />
      {state && (
        <>
          <button className="do-anything" onClick={onPalette} title="Go anywhere or do anything" aria-label="Do anything">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" />
            </svg>
            <span className="wide">Go to or do anything</span>
            <span className="kbd">⌘K</span>
          </button>
          <span className="group">
            <BashMeter bash={state.bash} lost={lost} />
            <span className="meter spend wide" title="Spend of all trajectories, from their recorded usage">
              <span className="k">Spend</span>
              {dollars(spend)}
            </span>
          </span>
          <span className="group">
            <CheckpointDialog lost={lost} />
            <button className="btn theme" title="Light or dark" aria-label="Light or dark" onClick={toggleTheme}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="5.5" />
                <path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor" />
              </svg>
            </button>
            <button
              className="btn"
              disabled={lost}
              onClick={async () =>
                (await ask(`Stop host ${state.host.hostname}?`, `Pid ${state.host.pid}. This ends every run, command and terminal it owns, and this view loses its host.`, "Stop host")) &&
                api.stopHost()
              }
            >
              Stop host…
            </button>
            <button className="btn stop" disabled={lost} title="Stop every trajectory's run and commands" onClick={() => state.trajectories.forEach((t) => api.stopTrajectory(t.name))}>
              Stop all
            </button>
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
        <b>Host {state.host.hostname} does not answer.</b> Last event {lastEvent}. Nothing here is live; work may still run on that machine. To stop it, press Ctrl-C in the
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

export const lastKnown = (iso: string) => (iso ? clock(iso) : "—");
