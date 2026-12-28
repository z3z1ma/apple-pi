import { createPortal } from "react-dom";
import { useContext, useState } from "react";
import type { WorkerAction, WorkerInfo, WorkerRun, WorkerSpec, WorkerTarget } from "../core/page-api.d.ts";
import { appWorker, type App, type HostState, type TaskInfo } from "./api.ts";
import { AppShelfDialog } from "./app-library.tsx";
import { localOwner } from "./identity.ts";
import { appTitle } from "./navigation.tsx";
import { Live } from "./time.tsx";
import { short } from "./views/file-facts.ts";
import { useLive, Workspace } from "./views/host.tsx";
import "./app-workers.css";

type Place = HostState["views"][number];
type Entry = WorkerTarget & { title: string; owner: string; spec: WorkerSpec; active?: WorkerInfo };
type Origin = { app?: App | Place; task?: TaskInfo | null };

function ownerName(state: HostState, id: string) {
  return state.trajectories.find((t) => t.id === id)?.name ?? id;
}
// An unopened page can offer a worker. Include all registrations, even those belonging to other tasks.
function entries(state: HostState, { app, task }: Origin) {
  const rows = new Map<string, Entry>();
  function offer(view: App | Place, owner: string, task?: number) {
    const { appId, worker: spec, path, revision } = view;
    if (appId && spec)
      rows.set(appId, {
        appId,
        spec,
        path,
        revision,
        owner,
        title: appTitle(view),
        ...(task ? { task } : {}),
      });
  }
  for (const view of state.views) offer(view, view.agent);
  if (task && app) offer(app, ownerName(state, task.created_by ?? "workspace"), task.id);
  for (const active of state.appWorkers ?? []) {
    const title = rows.get(active.appId)?.title ?? appTitle(active);
    rows.set(active.appId, { ...active, owner: ownerName(state, active.owner), title, active });
  }
  return [...rows.values()].sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
}
function appStatus(state: HostState, app: App | Place) {
  if (!app.worker) return "Workers";
  const active = state.appWorkers?.find((w) => w.appId === app.appId);
  return `Worker · ${status(app.worker, active)}`;
}
function status(spec: WorkerSpec, active: WorkerInfo | undefined) {
  if (spec.error) return "Invalid";
  if (!active) return "Off";
  if (active.paused) return "Paused";
  if (active.running) return "Running";
  if (active.error) return "Error";
  return active.queued ? "Queued" : "Enabled";
}
function interval(ms: number) {
  for (const [size, unit] of [
    [86400000, "day"],
    [3600000, "hour"],
    [60000, "minute"],
    [1000, "second"],
  ] as const) {
    if (ms % size === 0) return ms === size ? `Every ${unit}` : `Every ${ms / size} ${unit}s`;
  }
  return `Every ${ms} ms`;
}
function visibleDirection(text: string) {
  return text.replace(/\p{Bidi_Control}/gu, (c) => `⟨U+${c.charCodeAt(0).toString(16).padStart(4, "0")}⟩`);
}
function triggers(spec: WorkerSpec) {
  return [
    spec.every && interval(spec.every),
    spec.startup && "On enable and host startup",
    spec.manual && "On request",
    spec.file && `File change: ${spec.file}`,
    spec.on && `Event: ${JSON.stringify(spec.on)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
const timestamp = (time: number) => new Date(time).toLocaleString();
function Activity({ worker }: { worker: WorkerInfo }) {
  return (
    <>
      <p>
        {worker.running ? `Running #${worker.running.id}` : worker.paused ? "Paused" : "Enabled"} · {worker.queued}{" "}
        queued
        {!worker.paused && worker.next && ` · Next scheduled run: ${timestamp(worker.next)}`}
      </p>
      {worker.error && <p className="fail-fact">{worker.error}</p>}
    </>
  );
}
function History({ runs }: { runs: WorkerRun[] }) {
  return (
    <div className="worker-history">
      <h4>Recent results</h4>
      {!runs.length && "No finished runs."}
      {runs.map((run) => (
        <details key={run.id}>
          <summary>
            <span className={run.error ? "fail-fact" : ""}>
              #{run.id} · {run.type} · {run.status}
            </span>{" "}
            <time>{timestamp(run.queued)}</time>
          </summary>
          <div>
            Revision {short(run.revision)} · Queued {timestamp(run.queued)}
            {run.started && ` · Started ${timestamp(run.started)}`}
            {run.finished && ` · Finished ${timestamp(run.finished)}`}
          </div>
          {run.error && <pre className="fail-fact">{run.error}</pre>}
        </details>
      ))}
    </div>
  );
}

// Inspect only the selected revision. Re-read when its registration or run changes, not on every host event.
const noWatch = () => () => {};
function useWorker(row: Entry) {
  const live = useContext(Live);
  const [attempt, reload] = useState(0);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => reload((n) => n + 1);
  const inspect = useLive(
    live && !row.spec.error ? () => appWorker(row, "inspect").catch((e: Error) => ({ error: e.message })) : null,
    row.revision,
    JSON.stringify([row.active?.last?.id, attempt]),
    noWatch,
  );
  async function change(action: WorkerAction) {
    setBusy(true);
    fail("");
    try {
      await appWorker(row, action);
    } catch (e) {
      fail(`Change not confirmed. ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }
  return { live, inspect, refresh, error, busy, change };
}
type Controls = { worker: WorkerInfo; disabled: boolean; change: (action: WorkerAction) => void };
function Actions({ worker, disabled, change }: Controls) {
  const [confirm, ask] = useState(false);
  if (confirm)
    return (
      <footer>
        <p>Stop running and queued work and remove permission for this worker? Saved data stays here.</p>
        <button className="btn" onClick={() => ask(false)}>
          Cancel
        </button>
        <button className="btn stop" disabled={disabled} onClick={() => change("disable")}>
          Disable worker
        </button>
      </footer>
    );
  return (
    <footer>
      <button className="btn" disabled={disabled} onClick={() => ask(true)}>
        Disable…
      </button>
      <button className="btn" disabled={disabled} onClick={() => change(worker.paused ? "resume" : "pause")}>
        {worker.paused ? "Resume" : "Pause"}
      </button>
      <button
        className="btn stop"
        disabled={disabled || !(worker.running || worker.queued)}
        onClick={() => change("stop")}
      >
        Stop
      </button>
      {worker.spec.manual && (
        <button className="btn" disabled={disabled || worker.paused} onClick={() => change("run")}>
          Run now
        </button>
      )}
    </footer>
  );
}
function Source({
  row,
  code,
  disabled,
  change,
}: {
  row: Entry;
  code: string;
  disabled: boolean;
  change: Controls["change"];
}) {
  const display = visibleDirection(code);
  const source = (
    <>
      {display !== code && <p role="alert">Text direction controls in the source are shown as ⟨U+…⟩.</p>}
      <pre tabIndex={0} dir="ltr" aria-label="Worker source">
        {display}
      </pre>
    </>
  );
  if (row.active)
    return (
      <details>
        <summary>Worker source</summary>
        {source}
      </details>
    );
  return (
    <>
      <h4>Review worker source</h4>
      {source}
      <p>
        Enable this revision to run on the host as{" "}
        <strong>
          <bdi>{row.owner}</bdi>
        </strong>
        , even with the app closed. It can read workspace data, run commands, change files and start billable agents.
        External files and commands can change.
      </p>
      <button className="btn primary" disabled={disabled} onClick={() => change("enable")}>
        Enable worker
      </button>
    </>
  );
}
function Inspection({ row, read }: { row: Entry; read: ReturnType<typeof useWorker> }) {
  const { inspect, refresh, live, busy, change } = read;
  if (row.spec.error || !live) return null;
  if (!inspect) return <p role="status">Reading worker…</p>;
  if ("error" in inspect)
    return (
      <p role="alert">
        {inspect.error}{" "}
        <button className="link" onClick={refresh}>
          Retry
        </button>
      </p>
    );
  return (
    <>
      {inspect.code && <Source row={row} code={inspect.code} disabled={busy} change={change} />}
      {inspect.runs && <History runs={inspect.runs.filter((r) => r.finished !== undefined)} />}
    </>
  );
}
function Details({ row }: { row: Entry }) {
  const read = useWorker(row);
  const { live, error, busy, change } = read;
  const { active } = row;
  return (
    <section className="app-details">
      <div className="app-reading worker-reading">
        <h3 tabIndex={-1}>
          <bdi>{row.title}</bdi>
        </h3>
        <p>
          Runs as <bdi>{row.owner}</bdi> · Revision {short(row.revision)}
          {row.task && ` · Task ${row.task}`}
        </p>
        <code>
          <bdi>{visibleDirection(row.path)}</bdi>
        </code>
        {row.spec.error ? <p role="alert">{row.spec.error}</p> : <p>{visibleDirection(triggers(row.spec))}</p>}
        {active && <Activity worker={active} />}
        {active && (
          <p>
            Pause stops the current run and keeps the queue. Stop clears both without changing future triggers. Neither
            undoes previous actions.
          </p>
        )}
        <Inspection row={row} read={read} />
      </div>
      {error && <p role="alert">{error}</p>}
      {active && <Actions worker={active} change={change} disabled={busy || !live} />}
    </section>
  );
}
function Workers({ rows, initial, close }: { rows: Entry[]; initial: Entry | undefined; close: () => void }) {
  const live = useContext(Live);
  const [selected, choose] = useState(initial ?? rows[0]);
  const [showing, show] = useState(!!initial);
  const row = rows.find((r) => r.appId === selected?.appId && r.revision === selected.revision);
  return (
    <AppShelfDialog
      name="Background workers"
      selected={selected?.appId}
      close={close}
      showing={showing}
      hide={() => show(false)}
    >
      {!live && <p role="status">Disconnected. Showing last known status.</p>}
      <div className="app-body worker-body">
        <nav aria-label="Workers by app" className="app-shelf">
          {rows.map((r) => (
            <button
              key={r.appId}
              data-app={r.appId}
              aria-current={r === row || undefined}
              onClick={() => {
                choose(r);
                show(true);
              }}
            >
              <span>
                <strong>
                  <bdi>{r.title}</bdi>
                </strong>
                <span>
                  {status(r.spec, r.active)} · <bdi>{r.owner}</bdi>
                  {r.task && ` · Task ${r.task}`}
                </span>
              </span>
            </button>
          ))}
        </nav>
        {row ? (
          <Details key={row.appId + row.revision} row={row} />
        ) : (
          <section className="app-details">
            <p className="app-reading" role="status">
              This worker changed or is no longer listed. Select a worker to review it.
            </p>
          </section>
        )}
      </div>
    </AppShelfDialog>
  );
}
function available(state: HostState, { app }: Origin) {
  if (app) return !!app.worker;
  return state.appWorkers?.length || state.views.some((view) => view.worker);
}
function workerDialog(state: HostState, origin: Origin, close: () => void) {
  const rows = entries(state, origin);
  const initial = rows.find((row) => row.appId === origin.app?.appId);
  const dialog = <Workers rows={rows} initial={initial} close={close} />;
  // Keep global dialogs inside the navigation popover; isolate app dialogs from review styles.
  return origin.app ? createPortal(dialog, document.body) : dialog;
}
export function AppWorkersButton(origin: Origin) {
  const { state } = useContext(Workspace);
  const [shown, setShown] = useState(false);
  if (!state || !localOwner()) return null;
  const { app } = origin;
  if (!shown && !available(state, origin)) return null;
  const label = app ? appStatus(state, app) : "Workers";
  return (
    <>
      <button
        className={app ? "btn small worker-button" : "btn small workers-button"}
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setShown(true);
        }}
      >
        {label}
      </button>
      {shown && workerDialog(state, origin, () => setShown(false))}
    </>
  );
}
