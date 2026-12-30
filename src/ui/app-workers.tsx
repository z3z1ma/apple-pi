import { go, paths } from "./route.ts";
import { useOptions } from "./app-options.ts";
import { createPortal } from "react-dom";
import { useContext, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { interval, scheduleLabel } from "../core/app-schedule.ts";
import { AppPreferences } from "./app-settings.tsx";
import type {
  AppSettings,
  AppSettingsSpec,
  WorkerAction,
  WorkerInfo,
  WorkerRun,
  WorkerSpec,
  WorkerTarget,
} from "../core/page-api.d.ts";
import { workerTimeoutLabel } from "../core/worker-timeout.ts";
import { appWorker, type App, type HostState, type TaskInfo } from "./api.ts";
import { AppShelfDialog } from "./app-library.tsx";
import { localOwner } from "./identity.ts";
import { AppGlyph, appTitle } from "./navigation.tsx";
import { Live } from "./time.tsx";
import { short } from "./views/file-facts.ts";
import { AppSettingsHost, useLive, Workspace } from "./views/host.tsx";
import "./app-workers.css";

type Place = HostState["views"][number];
type Entry = WorkerTarget & {
  title: string;
  owner: string;
  icon?: string | undefined;
  settings?: AppSettingsSpec;
  spec?: WorkerSpec;
  active?: WorkerInfo;
};
type Origin = { review?: boolean; app?: App | Place; task?: TaskInfo | null };

function ownerName(state: HostState, id: string) {
  return state.trajectories.find((t) => t.id === id)?.name ?? id;
}
// An unopened page can offer a worker. Include all registrations, even those belonging to other tasks.
function entries(state: HostState, { app, task }: Origin) {
  const rows = new Map<string, Entry>();
  function offer(view: App | Place, owner: string, task?: number) {
    const { appId, worker: spec, settings, path, revision } = view;
    if (appId && (spec || settings))
      rows.set(appId, {
        appId,
        ...(spec && { spec }),
        ...(settings && { settings }),
        path,
        revision,
        owner,
        title: appTitle(view),
        icon: view.icon,
        ...(task ? { task } : {}),
      });
  }
  for (const view of state.views) offer(view, view.agent);
  if (task && app) offer(app, ownerName(state, task.created_by ?? "workspace"), task.id);
  for (const active of state.appWorkers ?? []) {
    const listed = rows.get(active.appId);
    const current = listed?.revision === active.revision ? listed : undefined;
    const title = appTitle(current ?? active);
    rows.set(active.appId, { ...current, ...active, owner: ownerName(state, active.owner), title, active });
  }
  return [...rows.values()].sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
}
function status(spec: WorkerSpec, active: WorkerInfo | undefined) {
  if (spec.error) return "Invalid";
  if (!active) return "Off";
  if (active.paused) return "Paused";
  if (active.running) return "Running";
  if (active.error) return "Error";
  return active.queued ? "Queued" : "Enabled";
}
function visibleDirection(text: string) {
  return text.replace(/\p{Bidi_Control}/gu, (c) => `⟨U+${c.charCodeAt(0).toString(16).padStart(4, "0")}⟩`);
}
function triggers(spec: WorkerSpec, schedule: AppSettings["schedule"]) {
  return [
    schedule ? scheduleLabel(schedule) : spec.every && interval(spec.every),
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
        {!worker.paused && worker.next && ` · Next run (your time): ${timestamp(worker.next)}`}
      </p>
      {worker.error && <p className="fail-fact">{worker.error}</p>}
    </>
  );
}
function History({ runs }: { runs: WorkerRun[] }) {
  return (
    <div className="worker-history">
      <h4>
        Run history <span className="count">{runs.length}</span>
      </h4>
      {!runs.length && <p>No finished runs yet.</p>}
      {runs.map((run) => (
        <details key={run.id}>
          <summary className="worker-receipt">
            <span className="worker-run">
              <span className={run.status === "failed" ? "fail-fact" : ""}>{run.status}</span>
              <span>{run.type === "schedule" ? "Scheduled" : run.type}</span>
              <span>#{run.id}</span>
              <time title="Finished">{timestamp(run.finished!)}</time>
            </span>
          </summary>
          <div className="worker-times">
            <span>Revision {short(run.revision)}</span>
            <span>Queued {timestamp(run.queued)}</span>
            {run.started && <span>Started {timestamp(run.started)}</span>}
            {run.error && <pre>{visibleDirection(run.error)}</pre>}
          </div>
        </details>
      ))}
      <details className="worker-retention">
        <summary>History keeps up to 50 finished runs</summary>
        Queued and running jobs don’t count toward this limit. Older runs are pruned as work finishes or is cancelled.
        Starts in the past 15 minutes stay on the host for rate limiting until a later cleanup.
      </details>
    </div>
  );
}

// Inspect only the selected revision. Re-read when its registration or run changes, not on every host event.
const noWatch = () => () => {};
type Worker = Entry & { spec: WorkerSpec };
function useWorker(row: Worker, saved: AppSettings | undefined) {
  const live = useContext(Live);
  const [attempt, reload] = useState(0);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => reload((n) => n + 1);
  const inspect = useLive(
    live && !row.spec.error ? () => appWorker(row, "inspect").catch((e: Error) => ({ error: e.message })) : null,
    row.revision,
    JSON.stringify([row.active?.last?.id, row.active?.running?.id, attempt]),
    noWatch,
  );
  async function change(action: WorkerAction) {
    setBusy(true);
    fail("");
    try {
      await appWorker(row, action, action === "enable" ? saved?.revision : undefined);
      refresh();
    } catch (e) {
      fail(`Change not confirmed. ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }
  return { live, inspect, refresh, error, busy, change };
}
type Controls = { worker: WorkerInfo; disabled: boolean; change: (action: WorkerAction) => void };
function Actions({ worker, disabled, change, dirty }: Controls & { dirty: boolean }) {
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
      <button
        className="btn"
        disabled={disabled || (dirty && worker.paused)}
        onClick={() => change(worker.paused ? "resume" : "pause")}
      >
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
        <button className="btn" disabled={disabled || worker.paused || dirty} onClick={() => change("run")}>
          Run now
        </button>
      )}
    </footer>
  );
}
function Source({ code }: { code: string }) {
  const display = visibleDirection(code);
  const lines = code.trim().split("\n").length;
  return (
    <details className="worker-source">
      <summary>
        <span>Worker source</span>
        <span className="count">
          {lines.toLocaleString()} {lines === 1 ? "line" : "lines"}
        </span>
      </summary>
      {display !== code && <p role="alert">Text direction controls in the source are shown as ⟨U+…⟩.</p>}
      <pre tabIndex={0} dir="ltr" aria-label="Worker source">
        {display}
      </pre>
    </details>
  );
}
function Grant({ row, read, blocked }: { row: Worker; read: ReturnType<typeof useWorker>; blocked: boolean }) {
  const { inspect, live, busy, change } = read;
  if (!live || !inspect || !("code" in inspect) || !inspect.code) return null;
  return (
    <footer>
      <p>
        This revision can read workspace data, run commands, change files and start billable agents as{" "}
        <strong>
          <bdi>{row.owner}</bdi>
        </strong>
        , even with the app closed. Settings and dependencies can change.
      </p>
      <button className="btn primary" disabled={busy || blocked} onClick={() => change("enable")}>
        Enable worker
      </button>
    </footer>
  );
}
function Inspection({ row, read }: { row: Worker; read: ReturnType<typeof useWorker> }) {
  const { inspect, refresh, live } = read;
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
      {inspect.code && <Source code={inspect.code} />}
      {inspect.runs && <History runs={inspect.runs.filter((r) => r.finished !== undefined)} />}
    </>
  );
}
function triggerSummary(row: Worker, saved: AppSettings | undefined) {
  if (row.spec.error) return { unknown: true, summary: <p role="alert">{row.spec.error}</p> };
  if (row.settings && !row.active && !saved)
    return { unknown: true, summary: <p role="status">Check Preferences before enabling.</p> };
  const schedule = row.active ? row.active.schedule : saved?.schedule;
  return {
    unknown: false,
    summary: (
      <p>
        {visibleDirection(triggers(row.spec, schedule))}
        {schedule && ` · Host time${saved ? ` (${saved.timeZone})` : ""}`}
        {row.spec.timeout && ` · Up to ${workerTimeoutLabel(row.spec.timeout)} per run`}
      </p>
    ),
  };
}
function Background({ row, saved, dirty }: { row: Worker; saved: AppSettings | undefined; dirty: boolean }) {
  const read = useWorker(row, saved);
  const { live, error, busy, change } = read;
  const { active } = row;
  const { unknown, summary } = triggerSummary(row, saved);
  return (
    <>
      <div className="app-reading worker-reading">
        <strong>
          Runs as <bdi>{row.owner}</bdi> · Revision {short(row.revision)}
          {row.task && ` · Task ${row.task}`}
        </strong>
        <code>
          <bdi>{visibleDirection(row.path)}</bdi>
        </code>
        {summary}
        {dirty && (
          <p role="status">
            Only saved preferences apply. Save or discard your changes in Preferences before starting work.
          </p>
        )}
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
      {!active && <Grant row={row} read={read} blocked={unknown || dirty} />}
      {active && <Actions worker={active} change={change} disabled={busy || !live} dirty={dirty} />}
    </>
  );
}
function Discovery({ row, open }: { row: Entry; open: (() => void) | undefined }) {
  const page = useOptions(row);
  if (page || !row.settings?.fields.some((f) => f.type === "picker")) return null;
  return (
    <p>
      {open && !row.task ? (
        <button className="btn" onClick={open}>
          Open app to find options
        </button>
      ) : (
        "Open the app to find options."
      )}
    </p>
  );
}
function Details({
  open,
  row,
  dirty,
  onDirty,
  done,
}: {
  open: (() => void) | undefined;
  done?: (() => void) | undefined;
  row: Entry;
  dirty: boolean;
  onDirty: (value: boolean) => void;
}) {
  const [background, select] = useState(!row.settings);
  const [saved, setSaved] = useState<AppSettings>();
  return (
    <section className="app-details">
      <div className="worker-heading">
        <h3 tabIndex={-1} title={visibleDirection(row.path)}>
          <bdi>{row.title}</bdi>
        </h3>
        {!background && <Discovery row={row} open={open} />}
        {!row.settings && row.spec && <p>Background worker · {status(row.spec, row.active)}</p>}

        {row.settings && row.spec && (
          <div role="group" aria-label="App settings sections">
            <button aria-pressed={!background} onClick={() => select(false)}>
              Preferences{dirty && " · Edited"}
            </button>
            <button aria-pressed={background} onClick={() => select(true)}>
              Background worker <span>· {status(row.spec, row.active)}</span>
            </button>
          </div>
        )}
      </div>
      {row.settings && (
        <div className="app-reading" hidden={background}>
          <AppPreferences
            done={done}
            target={row}
            title={row.title}
            active={row.active}
            onDirty={onDirty}
            onSettings={setSaved}
          />
        </div>
      )}
      {row.spec && background && <Background row={{ ...row, spec: row.spec }} saved={saved} dirty={dirty} />}
    </section>
  );
}
function Settings({ rows, app, close }: { rows: Entry[]; app: Origin["app"]; close: () => void }) {
  const live = useContext(Live);
  const [dirty, setDirty] = useState(false);
  const [selected, choose] = useState(app ?? rows[0]);
  const [showing, show] = useState(!!app);
  const row = rows.find((r) => r.appId === selected?.appId && r.revision === selected.revision);
  const leave = () =>
    !row ||
    !dirty ||
    confirm("Leave app settings? Unsubmitted changes will be lost. A save in progress can still finish.");
  return (
    <AppShelfDialog
      name="App settings"
      selected={selected?.appId}
      close={() => {
        if (leave()) close();
      }}
      showing={showing}
      hide={app ? undefined : () => show(false)}
    >
      {!live && <p role="status">Disconnected. Showing last known status.</p>}
      <div className="app-body worker-body">
        {!app && (
          <nav aria-label="Configurable apps" className="app-shelf">
            {rows.map((r) => (
              <button
                key={r.appId}
                data-app={r.appId}
                aria-current={r === row || undefined}
                onClick={() => {
                  if (row !== r && !leave()) return;
                  if (row !== r) setDirty(false);
                  choose(r);
                  show(true);
                }}
              >
                <AppGlyph icon={r.icon} />
                <span>
                  <strong>
                    <bdi>{r.title}</bdi>
                  </strong>
                  <span>
                    <bdi>{r.owner}</bdi>
                    {r.task && ` · Task ${r.task}`}
                    {r.spec && ` · Worker ${status(r.spec, r.active).toLowerCase()}`}
                  </span>
                </span>
              </button>
            ))}
          </nav>
        )}
        {row ? (
          <Details
            open={
              !app
                ? () => {
                    if (leave()) {
                      close();
                      go(paths.place(row.owner, row.path));
                    }
                  }
                : undefined
            }
            done={app && !row.spec ? close : undefined}
            key={row.appId + row.revision}
            row={row}
            dirty={dirty}
            onDirty={setDirty}
          />
        ) : (
          <section className="app-details">
            <p className="app-reading" role="status">
              This app changed or is no longer listed. Check the current version in Apps.
            </p>
          </section>
        )}
      </div>
    </AppShelfDialog>
  );
}
function available(state: HostState, { app }: Origin) {
  if (app) return !!(app.worker || app.settings);
  return state.appWorkers?.length || state.views.some((view) => view.worker || view.settings);
}
function settingsDialog(state: HostState, origin: Origin, close: () => void) {
  const rows = entries(state, origin);
  const dialog = <Settings rows={rows} app={origin.app} close={close} />;
  // Keep global dialogs inside the navigation popover; isolate app dialogs from review styles.
  return origin.app ? createPortal(dialog, document.body) : dialog;
}
function useSettingsDialog(app: Origin["app"]) {
  const [shown, setShown] = useState(false);
  const host = useContext(AppSettingsHost);
  const pending = useRef<(() => void) | undefined>(undefined);
  useImperativeHandle(
    app?.worker || app?.settings ? host : null,
    () => (closed: () => void) => {
      if (pending.current || document.querySelector("dialog[open]")) return closed();
      pending.current = closed;
      setShown(true);
    },
    [],
  );
  // Reply only once native close has restored focus to the requesting iframe.
  useLayoutEffect(() => {
    if (shown) return;
    pending.current?.();
    pending.current = undefined;
  }, [shown]);
  return { shown, setShown };
}
export function AppSettingsButton(origin: Origin) {
  const { state } = useContext(Workspace);
  const { app, review } = origin;
  const { shown, setShown } = useSettingsDialog(app);
  if (!state || !localOwner() || (!shown && !available(state, origin))) return null;
  return (
    <>
      <button
        className={app ? "btn small worker-button" : "btn small workers-button"}
        title="App settings and background workers"
        aria-label="App settings"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setShown(true);
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M8.5 1h3l.75 2.25 2 1.15 2.25-.45L18 6.6l-1.55 1.85v3.1L18 13.4l-1.5 2.65-2.25-.45-2 1.15L11.5 19h-3l-.75-2.25-2-1.15-2.25.45L2 13.4l1.55-1.85v-3.1L2 6.6l1.5-2.65 2.25.45 2-1.15Z" />
          <circle cx="10" cy="10" r="3" />
        </svg>
        {(!app || review) && "App settings"}
      </button>
      {shown && settingsDialog(state, origin, () => setShown(false))}
    </>
  );
}
