import { unchangedTask, useTaskDrag } from "./task-drag.tsx";
import { Files } from "./task-files.tsx";
import { TaskLinksPanel } from "./task-links.tsx";
import { TaskReading, useOverviewReading, useTaskFold } from "./task-reading.ts";
import { TaskReturn } from "./task-return.tsx";
import { TaskUsage } from "./task-usage.tsx";
import { useTaskRead } from "./task-read.ts";
import type { ExplicitTaskOutcome, LocalTaskCompletion as TaskCompletion } from "../core/task-outcome.ts";
import { leaveRegister, registerOrigin, registerAddress, useRegisterPlace } from "./task-register-place.ts";
import { LedgerHeading, outcomeLabel } from "./task-register-facts.tsx";
import { scopeResults, taskScope, TaskScopes, type TaskScope } from "./task-register-scopes.tsx";
import {
  CardHeading,
  CardPeople,
  TaskLayout,
  StageIcon,
  useCardFacts,
  crossLane,
  stageOf,
  type CardFacts,
} from "./task-board.tsx";
import { GROUPS, taskLane } from "./task-lane.ts";
import { matches, moveTask, recentFamilies, taskWords, TaskNavigator, taskTree } from "./task-navigator.tsx";
import { TaskEditor } from "./task-editor.tsx";
import { movedAt, useTaskViews } from "./task-views.ts";
import { paneGeneration } from "./pane.ts";
import { listIdeas } from "./idea-api.ts";
import { localOwner, session } from "./identity.ts";
import { TaskDecisions } from "./task-decisions.tsx";
import { quiescenceWakeEstimate } from "./attentiveness.tsx";
import { ActiveWork, TaskControls as AdmissionControls, TaskRecords } from "./task-coordination.tsx";
import { BlockTaskDialog, BlockerDetails } from "./task-blocker.tsx";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import { DeadlineForm } from "./deadline.tsx";
import { namesView } from "../instruments/validate.ts";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as KeyEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { parse } from "../instruments/parse.ts";
import {
  instruments,
  operation,
  showRefusal,
  taskFile,
  taskLinks,
  taskSummary,
  taskCompletions,
  watchPath,
  type HostState,
  type Instrument,
  type TaskFile,
  type TaskInfo,
  type TaskSummary,
} from "./api.ts";
import { needsOf, type Need } from "./attention.ts";
import { InstrumentView, openView, Path, taskHome, Workspace } from "./instruments.tsx";
import { Live, useMarkRoster } from "./facts.ts";
import { typing } from "./keys.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { Mark, viewTitle } from "./marks.tsx";
import { openSplit, workspaceHref, writeRoute, go, paths, setParam } from "./route.ts";
import { When } from "./shell.tsx";
import { EvidenceRefs, WorkspaceChip } from "./ref-chip.tsx";
import { RefChip, Words } from "./words.tsx";
import { TaskHistory } from "./task-history.tsx";
import { useFileMenu } from "./file-menu.tsx";
import "./tasks.css";
import "./task-overview.css";
import "./task-history.css";
import "./tasks-index.css";

// Task messages, links, decisions and coordination are shared. Workspace files,
// instruments and task mutations require an owner (see checkMemberAccess).
const hostOwner = () => session()?.person.role === "owner";

function StatusFact({ summary }: { summary: TaskSummary }) {
  const s = summary.status;
  if (!s) return null;
  const result = summary.completion?.outcome;
  const classified = result && result !== "unspecified" ? ` (${result})` : "";
  const status = s.status === "closed" ? `Closed${classified}` : `Set ${s.status}`;
  return (
    <p className="status-fact">
      {status} by {s.changed_by ?? "a human"} ·{" "}
      <time dateTime={s.created_at} title={new Date(s.created_at).toLocaleString()}>
        {new Date(s.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
      </time>
    </p>
  );
}

// Keep long completion reports available without pushing every view below the fold.
function TaskOutcome({ note }: { note: string }) {
  const [expanded, setExpanded] = useState(false);
  const preview = note.slice(0, 520).split("\n", 7).join("\n");
  const long = preview.length < note.length;
  return (
    <div className="task-result">
      <p className="task-outcome">{long && !expanded ? `${preview.trimEnd()}…` : note}</p>
      {long && (
        <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Full outcome"}
        </button>
      )}
    </div>
  );
}

const STATUSES = ["draft", "ready", "blocked", "closed"];

const setTaskStatus = (task: TaskInfo, action: "draft" | "ready") => operation("task", { id: task.id, action });

function TaskCloseDialog({ task, close }: { task: TaskInfo; close: () => void }) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const effects = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [evidence, setEvidence] = useState("");
  const [outcome, setOutcome] = useState("");
  const [completion, setCompletion] = useState<ExplicitTaskOutcome | "">("");
  const ready = live && !saving && !!completion;
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => {
      if (document.hasFocus()) modal.close();
    };
  }, []);
  return (
    <dialog
      className="confirm task-close-dialog"
      ref={dialog}
      aria-labelledby={title}
      aria-describedby={effects}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        className="form task-close-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!ready) return;
          setError("");
          setSaving(true);
          try {
            if (
              await operation("task", {
                id: task.id,
                action: "close",
                completion,
                result: outcome.trim() || undefined,
                refs: evidence
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean),
              })
            ) {
              if (dialog.current) close();
            } else setError("The host refused this change. Your note is still here.");
          } catch {
            setError("Could not confirm closure. Check the task status before trying again.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <h2 id={title} tabIndex={-1}>
          Close task #{task.id}?
        </h2>
        <div className="task-close-fields">
          <strong>{task.title}</strong>
          <p id={effects}>
            Closing ends membership and assignments and cancels pending human decisions. Active work continues. Open
            subtasks stay open.
          </p>
          <label>
            Completion outcome
            <select
              required
              value={completion}
              disabled={saving}
              onChange={(e) => setCompletion(e.target.value as ExplicitTaskOutcome)}
            >
              <option value="" disabled>
                Choose an outcome…
              </option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>
          <label>
            Outcome note (optional)
            <textarea
              name="outcome"
              rows={3}
              disabled={saving}
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              placeholder="What changed, or why is work ending?"
            />
          </label>
          <label>
            Evidence (optional, one reference per line)
            <textarea
              rows={2}
              disabled={saving}
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="observation:42 or a pull request URL"
            />
          </label>
        </div>
        <div className="row">
          {(!live || error) && <p role="alert">{!live ? "Reconnect to close this task." : error}</p>}
          <button type="button" className="btn" onClick={close}>
            {saving ? "Dismiss" : "Keep open"}
          </button>
          <button type="submit" className="btn primary stop" aria-busy={saving} disabled={!ready}>
            {saving ? "Closing…" : "Close task"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

// Closing asks for an outcome; blocking asks what must change before the task can proceed.
function StatusControl({ task }: { task: TaskInfo }) {
  const live = useContext(Live);
  const [closing, setClosing] = useState(false);
  const [blocking, setBlocking] = useState(false);
  useLayoutEffect(() => {
    setClosing(false);
    setBlocking(false);
  }, [task.status]);
  function change(status: string) {
    if (status === "closed") setClosing(true);
    else if (status === "blocked") setBlocking(true);
    else if (status === "ready" || status === "draft") void setTaskStatus(task, status);
  }
  return (
    <>
      <form className="actions status-form" data-status={task.status} onSubmit={(event) => event.preventDefault()}>
        <select
          name="status"
          aria-label="State"
          value={task.status}
          disabled={!live}
          onChange={(e) => change(e.target.value)}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {task.status === "closed" && s !== "closed" ? `Reopen as ${s}` : s}
            </option>
          ))}
        </select>
        {task.status === "blocked" && (
          <button type="button" className="btn small" disabled={!live} onClick={() => setBlocking(true)}>
            Edit blocker
          </button>
        )}
      </form>
      {closing && <TaskCloseDialog task={task} close={() => setClosing(false)} />}
      {blocking && <BlockTaskDialog task={task} close={() => setBlocking(false)} />}
    </>
  );
}

function TaskIdeas({ id }: { id: number }) {
  const [offset, page] = useState(0);
  const limit = 10;
  const { data, failed, retry } = useTaskRead(
    undefined,
    () => listIdeas({ task: id, offset, limit }),
    `${id}:${offset}`,
    0,
  );
  if (failed)
    return (
      <div role="status">
        Could not load ideas.{" "}
        <button className="link" onClick={retry}>
          Retry
        </button>
      </div>
    );
  if (!data) return <span role="status">Loading ideas…</span>;
  if (!data.ideas.length && !offset) return null;
  return (
    <div className="task-ideas">
      <h3 className="label">Ideas citing this task</h3>
      {data.ideas.map(({ ref, slug, title, revision }) => (
        <button key={ref} className="link" title={ref} onClick={() => go(paths.ideas(slug, revision))}>
          {title} <span>· revision {revision}</span>
        </button>
      ))}
      {offset > 0 && (
        <button className="link" onClick={() => page(Math.max(0, offset - limit))}>
          Previous ideas
        </button>
      )}
      {data.nextOffset !== null && (
        <button className="link" onClick={() => page(data.nextOffset!)}>
          Next ideas
        </button>
      )}
    </div>
  );
}

// Keep provenance off the face, but always one click away.
function TaskDetail({ task }: { task: TaskInfo }) {
  const id = `task-${useId()}`;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn small" popoverTarget={id} aria-label={`About task ${task.id}`}>
        Details
      </button>
      <div
        popover="auto"
        id={id}
        className="view-info-layer task-detail"
        onToggle={(e) => setOpen(e.newState === "open")}
      >
        <h2>Task details</h2>
        <dl className="view-facts-host">
          <div>
            <dt className="label">Task</dt>
            <dd>#{task.id}</dd>
          </div>
          <div>
            <dt className="label">Created</dt>
            <dd>
              <time dateTime={task.created_at}>{new Date(task.created_at).toLocaleString()}</time>
            </dd>
          </div>
          <div>
            <dt className="label">Directory</dt>
            <dd>
              <Path value={task.dir} />
            </dd>
          </div>
          {task.creator && (
            <div>
              <dt className="label">Origin</dt>
              <dd>
                <Origin task={task} />
              </dd>
            </div>
          )}
        </dl>
        {open && localOwner() && <TaskIdeas key={task.id} id={task.id} />}
      </div>
    </>
  );
}

function Participants({ task, state }: { task: TaskInfo; state: HostState | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const focused = task.participants.filter((p) => p.focused);
  const others = task.participants.filter((p) => !p.focused);
  const total = task.participants.length;
  const limit = expanded ? total : 8;
  const group = (label: string, members: typeof focused) =>
    members.length > 0 && (
      <div className="task-people">
        <h3>{label}</h3>
        <div>
          {members.map((p) => (
            <button
              key={p.id}
              className="participant"
              onClick={() => go(paths.trajectory(p.id))}
              title={p.focused ? `${p.name} · focused here` : p.name}
            >
              <Mark state={state} name={p.name} id={p.id} size="sm" />
              <b>{p.name}</b>
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <section className="participants" aria-label="Participants">
      <header className="task-section-head">
        <h2>Participants</h2>
        <span className="count">{total}</span>
        {total > 8 && (
          <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show fewer" : `Show all ${total}`}
          </button>
        )}
      </header>
      {group("Focused here", focused.slice(0, limit))}
      {group("Not focused here", others.slice(0, Math.max(0, limit - focused.length)))}
    </section>
  );
}

function TaskHeader({
  state,
  task,
  summary,
  parentTitle,
}: {
  task: TaskInfo;
  summary: TaskSummary | undefined;
  parentTitle: string | undefined;
  state: HostState | undefined;
}) {
  return (
    <header className="viewhead task-bar">
      <nav className="task-crumbs" aria-label="Task hierarchy">
        <button className="link" onClick={() => backToTasks(task)}>
          Tasks
        </button>
        {task.parent_id !== null && (
          <>
            <span aria-hidden="true">/</span>
            <button className="link" title={parentTitle} onClick={() => go(paths.task(task.parent_id!))}>
              {parentTitle ?? `Task ${task.parent_id}`}
            </button>
          </>
        )}
        <span aria-hidden="true">/</span>
        {state ? <TaskNavigator state={state} current={task} /> : <span className="count">#{task.id}</span>}
      </nav>
      <div className="task-heading">
        <h1>{task.title}</h1>
        <TaskEditor task={task} compact />
      </div>
      <TaskControls task={task} />
      <TaskStatus task={task} summary={summary} />
      {task.status === "blocked" && <BlockerDetails task={task} />}
      <dl className="task-facts">
        {task.quiescent_since && (
          <div title={quiescenceWakeEstimate(task)}>
            <dt className="label">Quiescent since</dt>
            <dd>
              <When at={task.quiescent_since} />
            </dd>
          </div>
        )}
        {task.quiescence_last_wake_at && (
          <div>
            <dt className="label">Last quiescence wake</dt>
            <dd>
              <When at={task.quiescence_last_wake_at} />
            </dd>
          </div>
        )}
      </dl>
    </header>
  );
}

function TaskControls({ task }: { task: TaskInfo }) {
  return (
    <div className="task-controls">
      {hostOwner() ? (
        <>
          <StatusControl key={task.id} task={task} />
          <DeadlineForm target={{ task: task.id }} deadline={task.deadline} closed={task.status === "closed"} />
        </>
      ) : (
        <>
          <span className="task-read-status">{task.status}</span>
          {task.deadline && <time dateTime={task.deadline}>Deadline {new Date(task.deadline).toLocaleString()}</time>}
        </>
      )}
      <TaskDetail task={task} />
    </div>
  );
}

// The shared summary carries only the latest completion. Earlier records require
// an owner and are read only when the history is opened, not on every update.
function OutcomeHistory({ latest, closed }: { latest: TaskCompletion; closed: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const owner = hostOwner();
  return (
    <div className="task-history">
      <div className="task-status-line">
        <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide outcomes" : owner ? "Outcome history" : "Last outcome"}
        </button>
        {expanded && closed && owner && (
          <p className="status-fact">Reopening keeps outcomes but won’t restore assignments or cancelled decisions.</p>
        )}
      </div>
      {expanded && <OutcomeRecords latest={latest} owner={owner} />}
    </div>
  );
}

const referenceCount = (n: number) => `${n} ${n === 1 ? "reference" : "references"}`;

function RecordedResult({ record }: { record: TaskCompletion }) {
  const [expanded, setExpanded] = useState(false);
  const structured = record.result != null && typeof record.result !== "string";
  if (!structured && !record.refs.length) return null;
  return (
    <details className="task-recorded" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        {[structured && "Recorded result", record.refs.length > 0 && referenceCount(record.refs.length)]
          .filter(Boolean)
          .join(" · ")}
      </summary>
      {expanded && (
        <div>
          {structured && <pre>{JSON.stringify(record.result, null, 2)}</pre>}
          <EvidenceRefs refs={record.refs} />
        </div>
      )}
    </details>
  );
}

function OutcomeRecords({ latest, owner }: { latest: TaskCompletion; owner: boolean }) {
  const [records, setRecords] = useState<TaskCompletion[] | null>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    taskCompletions(latest.task).then(
      (result) => {
        if (active) setRecords(result);
      },
      () => {
        if (active) setRecords(null);
      },
    );
    return () => {
      active = false;
    };
  }, [owner, latest.task]);
  return (
    <>
      {owner && !records && (
        <p role="status">
          {records === null ? "Earlier outcomes unavailable. Hide and show history to retry." : "Reading history…"}
        </p>
      )}
      <ol aria-label="Task outcomes, newest first">
        {(owner && records ? records : [latest]).map((record) => (
          <li key={record.id}>
            <p className="status-fact">
              <strong>{record.outcome}</strong> ·{" "}
              <time dateTime={record.completedAt}>{new Date(record.completedAt).toLocaleString()}</time> ·{" "}
              {record.changedBy ?? "Human"}
            </p>
            {record.detail && <TaskOutcome note={record.detail} />}
            {typeof record.result === "string" && <TaskOutcome note={record.result} />}
            <RecordedResult record={record} />
          </li>
        ))}
      </ol>
    </>
  );
}

// Older closures stored a separate outcome note. A plain text result now serves as that note.
function outcomeNote(summary: TaskSummary) {
  const result = summary.status?.status === "closed" ? summary.completion?.result : undefined;
  return summary.status?.outcome || (typeof result === "string" ? result : null);
}

function TaskStatus({ task, summary }: { task: TaskInfo; summary: TaskSummary | undefined }) {
  if (!summary) return null;
  return (
    <div className="task-status-line">
      {summary.status?.status === task.status && <StatusFact summary={summary} />}
      <AdmissionNotice task={task} summary={summary} />
    </div>
  );
}

function Result({ task, summary }: { task: TaskInfo; summary: TaskSummary }) {
  const record = summary.completion;
  if (!record || record.task !== task.id) return null;
  const closed = task.status === "closed" && summary.status?.status === "closed";
  const note = outcomeNote(summary);
  return (
    <section className="task-conclusion">
      {closed && (
        <>
          <header className="task-section-head">
            <h2>Result · {record.outcome}</h2>
            {localOwner() && <RefChip value={`task:${task.id}@${record.id}`} />}
          </header>
          {note && <TaskOutcome note={note} />}
          {record.result != null && typeof record.result !== "string" && (
            <pre>{JSON.stringify(record.result, null, 2)}</pre>
          )}
          <EvidenceRefs refs={record.refs} />
        </>
      )}
      <OutcomeHistory latest={record} closed={closed} />
    </section>
  );
}

function workNeeds(task: TaskInfo, state: HostState | undefined) {
  return state ? needsOf(state).filter((need) => need.task === task.id) : [];
}
function TaskNeeds({ pending }: { pending: Need[] }) {
  const [all, expand] = useState(false);
  if (!pending.length) return null;
  return (
    <section className="task-needs">
      <header className="task-section-head">
        <h2>Needs you</h2>
        {pending.length > 2 && (
          <button className="link" aria-expanded={all} onClick={() => expand(!all)}>
            {all ? "Show fewer" : `All ${pending.length}`}
          </button>
        )}
      </header>
      {pending.slice(0, all ? pending.length : 2).map((need) => (
        <button key={need.key} className="link" onClick={need.act}>
          <bdi>{need.what}</bdi>
          <span>
            {need.who} · <When at={need.at} />
          </span>
        </button>
      ))}
    </section>
  );
}

function workLabel(execution: TaskSummary["execution"]) {
  const runs = execution.runs.length;
  const commands = execution.commands.length;
  return (
    [
      runs && `${runs} active ${runs === 1 ? "run" : "runs"}`,
      commands && `${commands} ${commands === 1 ? "command" : "commands"}`,
    ]
      .filter(Boolean)
      .join(" · ") || "Consultation in progress"
  );
}
function revealControls(view: HTMLElement | null) {
  const controls = view?.querySelector<HTMLElement>(".coord-limits");
  if (!controls || !view) return false;
  const panel = controls.closest("details");
  if (panel) panel.open = true;
  controls.focus({ preventScroll: true });
  const tabs = view.querySelector(".tabs")?.clientHeight ?? 0;
  view.scrollTop += controls.getBoundingClientRect().top - view.getBoundingClientRect().top - tabs - 12;
  return true;
}
function useTaskViewport(part: string | null, folder: string | null, ready: boolean) {
  const view = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (view.current) view.current.scrollTop = 0;
  }, [part, folder]);
  const showControls = part === "execution" && folder === null && ready;
  useLayoutEffect(() => {
    if (showControls) revealControls(view.current);
  }, [showControls]);
  return view;
}
function AdmissionNotice({ task, summary }: { task: TaskInfo; summary: TaskSummary }) {
  const { execution } = summary;
  const active = execution.idle ? "No active work" : workLabel(execution);
  return (
    <button
      className="link task-admission"
      data-mode={execution.idle && execution.mode === "enabled" ? "idle" : execution.mode}
      onClick={(event) => {
        if (!revealControls(event.currentTarget.closest(".task-view"))) go(taskPartPath(task, "execution"));
      }}
    >
      {execution.mode === "enabled" ? active : `Admission ${execution.mode} · ${active}`}
    </button>
  );
}

function taskPartPath(task: TaskInfo, path: string | null) {
  if (path === "files") return `${paths.task(task.id)}?files=${encodeURIComponent(task.dir)}`;
  if (path === "execution" || path === "decisions" || path === "messages") return `${paths.task(task.id)}?part=${path}`;
  return paths.task(task.id, path ?? undefined);
}

function taskPart(instrument: string | null) {
  const params = new URLSearchParams(location.search);
  const folder = params.get("files");
  if (!hostOwner() && (folder !== null || instrument !== null)) return { folder: null, part: "restricted" };
  const part = params.get("part");
  const requested = part === "coordination" ? "execution" : part;
  return {
    folder,
    part: requested === "execution" || requested === "decisions" || requested === "messages" ? requested : null,
  };
}

type Reading<T> = ReturnType<typeof useTaskRead<T>>;
function TaskNotices({
  reading,
  views,
  instrument,
  toPart,
}: {
  reading: Reading<TaskSummary>;
  views: Reading<Instrument[]>;
  instrument: string | null;
  toPart: (path: string | null) => void;
}) {
  const summary = reading.data;
  const list = views.data;
  return (
    <>
      {" "}
      {reading.failed && (
        <p className="task-retry" role="status">
          {summary ? "Couldn’t refresh execution data." : "Execution data unavailable."}{" "}
          <button className="link" onClick={reading.retry}>
            Retry
          </button>
        </p>
      )}
      {views.failed && (
        <p className="task-retry" role="status">
          Couldn’t read instruments.{" "}
          <button className="link" onClick={views.retry}>
            Retry
          </button>
        </p>
      )}
      {instrument && hostOwner() && list && (
        <p className="task-retry" role="status">
          This instrument is no longer listed.{" "}
          <button className="link" onClick={() => toPart(null)}>
            Overview
          </button>
        </p>
      )}
    </>
  );
}
export function TaskView({
  task,
  version: state,
  parentTitle,
  instrument,
}: {
  task: TaskInfo;
  version?: HostState | undefined;
  parentTitle?: string;
  instrument: string | null;
}) {
  const workspace = useContext(Workspace);
  const views = useTaskRead(
    state,
    () => (hostOwner() ? instruments(task.id) : Promise.resolve([])),
    String(task.id),
    5000,
  );
  const list = views.data ?? [];
  const reading = useTaskRead(state, () => taskSummary(task.id), String(task.id));
  const summary = reading.failed ? undefined : reading.data;
  const open = list.find((i) => i.path === instrument);
  const here = {
    ...workspace,
    open: (ref: string, from?: string) =>
      /^(file|entry|message):/.test(ref) && !namesView(ref) ? setParam("panel", ref) : workspace.open(ref, from),
  };

  const { folder, part } = taskPart(instrument);
  const view = useTaskViewport(part, folder, !!summary);
  const toPart = (path: string | null) => go(taskPartPath(task, path));
  const tabs = (
    <Tabs
      list={list}
      current={open ? open.path : folder !== null ? "files" : part === "execution" ? null : part}
      onOpen={toPart}
    />
  );

  // Escape on the task's own page returns to the list of tasks, at this task; a view's page has its own way back.
  useEffect(() => {
    if (open) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        typing(event.target) ||
        document.querySelector("dialog[open], [popover]:popover-open")
      )
        return;
      backToTasks(task);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, task.id, task.status]);

  // A view is a page of its own under the task's tabs.
  if (instrument !== null && !views.data && !views.failed)
    return (
      <p className="empty" role="status">
        Opening instrument…
      </p>
    );
  if (open)
    return (
      <Workspace.Provider value={here}>
        <InstrumentView
          key={open.path}
          path={open.path}
          revision={open.revision}
          home={taskHome(task)}
          state={state}
          finished={task.status === "closed"}
          tabs={tabs}
        />
      </Workspace.Provider>
    );
  return (
    <Workspace.Provider value={here}>
      <div className="task-workspace">
        <section className="task-view" ref={view}>
          <TaskHeader state={state} task={task} summary={summary} parentTitle={parentTitle} />
          {tabs}
          <TaskNotices reading={reading} views={views} instrument={instrument} toPart={toPart} />
          <TaskBody task={task} state={state} folder={folder} part={part} list={list} summary={summary} />
        </section>
      </div>
    </Workspace.Provider>
  );
}

type TaskPageProps = {
  task: TaskInfo;
  state: HostState | undefined;
  summary: TaskSummary | undefined;
  list: Instrument[];
};
function TaskBody(props: TaskPageProps & { folder: string | null; part: string | null }) {
  const { part, folder, task, state } = props;
  if (folder !== null) return <Files key={task.id} task={task} at={folder} />;
  if (part === "restricted")
    return (
      <p className="task-record" role="status">
        Only a host owner can open task artifacts and instrument views.
      </p>
    );
  if (part === "decisions")
    return (
      <div className="task-body">
        <TaskDecisions key={task.id} task={task.id} state={state} />
      </div>
    );
  if (part === "messages")
    return (
      <div className="task-body">
        <TaskHistory key={task.id} task={task.id} state={state} />
      </div>
    );
  return <Overview {...props} />;
}
function Overview({ task, state, summary, list }: TaskPageProps) {
  const { page, visit } = useOverviewReading(task.id);
  const [count, show] = useState(100);
  const links = useTaskRead(state, () => taskLinks(task.id, count), `${task.id}:${count}`, 3000);
  const pending = useMemo(() => workNeeds(task, state), [task, state]);
  const brief = hostOwner() ? (
    <Description dir={task.dir} title={task.title} />
  ) : (
    <p className="task-private">The brief is in task.md, visible only to host owners.</p>
  );
  return (
    <TaskReading.Provider value={visit}>
      <div ref={page} className="task-overview task-coordination">
        <TaskNeeds pending={pending} />
        <TaskReturn task={task} state={state} summary={summary} links={links.failed ? undefined : links.data} />
        {summary && <Execution summary={summary} />}
        <div className="task-paper" data-closed={task.status === "closed"}>
          {summary && <Result key={summary.completion?.id} task={task} summary={summary} />}
          {task.status !== "closed" && brief}
          <TaskLinksPanel task={task} state={state} links={links} more={() => show(count + 100)} />
          <Outputs task={task} list={list} />
          <Subtasks task={task.id} state={state} />
          {task.status === "closed" && brief}
        </div>
        <aside className="task-desk" aria-label="Task activity">
          {summary && <ActiveWork execution={summary.execution} state={state} />}
          {task.participants.length > 0 && <Participants task={task} state={state} />}
        </aside>
      </div>
    </TaskReading.Provider>
  );
}
function Capacity({ budgets }: { budgets: TaskSummary["budgets"] }) {
  const full = budgets.some((b) => b.max_concurrent_runs !== null && b.active_runs >= b.max_concurrent_runs);
  const busy = budgets.some((b) => b.max_active_commands !== null && b.active_commands >= b.max_active_commands);
  if (!full && !busy) return null;
  return (
    <strong>
      {" "}
      · {full && "Run cap reached"}
      {full && busy ? " · " : ""}
      {busy && "Command cap reached"}
    </strong>
  );
}
function Execution({ summary }: { summary: TaskSummary }) {
  const { direct } = summary.usage;
  const [expanded, show] = useTaskFold("execution");
  return (
    <details open={expanded} className="task-execution" onToggle={(event) => show(event.currentTarget.open)}>
      <summary>
        Execution &amp; usage{" "}
        <span>
          {direct.responses.toLocaleString()} responses · ${direct.usd.toFixed(2)} recorded
          {direct.unknown_cost > 0 ? " (partial)" : ""}
          <Capacity budgets={summary.budgets} />
        </span>
      </summary>
      <AdmissionControls summary={summary} />
      {expanded && (
        <>
          <TaskUsage summary={summary} />
          <TaskRecords summary={summary} />
        </>
      )}
    </details>
  );
}
function Outputs({ task, list }: { task: TaskInfo; list: Instrument[] }) {
  const [all, expand] = useTaskFold("outputs");
  if (!hostOwner() || !list.length) return null;
  return (
    <section className="task-outputs">
      <header className="task-section-head">
        <h2>Instruments</h2>
        <button className="link" onClick={() => go(taskPartPath(task, "files"))}>
          Browse artifacts →
        </button>
      </header>
      <div>
        {list.slice(0, all ? list.length : 4).map((view) => (
          <button
            key={view.path}
            data-waypoint={view.path}
            onClick={() => go(taskPartPath(task, view.path))}
            title={view.name}
          >
            <svg viewBox="0 0 18 18" aria-hidden="true">
              <rect x="2" y="2" width="14" height="14" rx="2" />
              <path d="M2 6h14M8 6v10" />
            </svg>
            <bdi>{viewTitle(view.path)}</bdi>
            <span>{view.path.split(".").at(-1)}</span>
          </button>
        ))}
      </div>
      {list.length > 4 && (
        <button className="link" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? "Show fewer" : `All ${list.length} instruments`}
        </button>
      )}
    </section>
  );
}
function Subtasks({ task, state }: { task: number; state: HostState | undefined }) {
  const children = state?.tasks.filter((t) => t.parent_id === task) ?? [];
  const [expanded, setExpanded] = useTaskFold("children");
  if (!children.length) return null;
  return (
    <section className="task-children" aria-label="Subtasks">
      <header className="task-section-head">
        <h2 className="label">Subtasks</h2>
        <span className="count">{children.length}</span>
      </header>
      <ul>
        {children.slice(0, expanded ? children.length : 5).map((child) => (
          <li key={child.id}>
            <button className="link" data-waypoint={`child:${child.id}`} onClick={() => go(paths.task(child.id))}>
              <span className="count">#{child.id}</span> {child.title}
            </button>
            <span className="count">{child.outcome ?? child.status}</span>
          </li>
        ))}
      </ul>
      {children.length > 5 && (
        <button className="link" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : `${children.length - 5} more`}
        </button>
      )}
    </section>
  );
}

// The agent that made the task, at its entry then, and the task it was focused on.
function Origin({ task }: { task: TaskInfo }) {
  const from = task.source_task_id;
  return (
    <span>
      made by{" "}
      {task.source_entry_id ? <RefChip value={`entry:${task.creator}/${task.source_entry_id}`} /> : task.creator}
      {from !== null && (
        <>
          {" · while on "}
          <WorkspaceChip value={`task:${from}`} titleOnly />
        </>
      )}
    </span>
  );
}

// The task's description: task.md in its directory, read again when the directory changes, set as words, without a
// first heading that repeats the title above it.
function Description({ dir, title }: { dir: string; title: string }) {
  const path = `${dir}/task.md`;
  const [file, setFile] = useState<TaskFile | null>();
  const [changes, setChanges] = useState(0);
  useEffect(() => watchPath(dir, false, () => setChanges((n) => n + 1)), [dir]);
  useEffect(() => {
    let active = true;
    taskFile(path).then(
      (result) => {
        if (active) setFile(result);
      },
      () => {
        if (active) setFile(null);
      },
    );
    return () => {
      active = false;
    };
  }, [path, changes]);
  if (file === undefined)
    return (
      <p className="task-private" role="status">
        Reading task.md…
      </p>
    );
  if (!file?.ok)
    return (
      <p className="task-private">
        Brief unavailable.{" "}
        <button className="link" onClick={() => setChanges((n) => n + 1)}>
          Retry
        </button>
      </p>
    );
  return <Brief file={file} path={path} title={title} />;
}
function briefText(file: TaskFile, title: string) {
  let invalid = "";
  let body = file.text;
  try {
    body = (parse(file.text, "markdown") as { body: string }).body;
  } catch (error) {
    invalid = `front matter does not parse: ${(error as Error).message}`;
  }
  const top = /^\s*#[ \t]+(.*?)[ \t#]*(?:\n|$)/.exec(body);
  if (top && loose(top[1] ?? "") === loose(title)) body = body.slice(top[0].length);
  const preview = body.trim().split(/\n\s*\n/, 1)[0]!;
  const long = !invalid && (body.length > 420 || body.split("\n").length > 7);
  return { invalid, body, preview, long };
}
const Brief = memo(function Brief({ file, path, title }: { file: TaskFile; path: string; title: string }) {
  const [all, expand] = useTaskFold("brief");
  const { invalid, body, preview, long } = briefText(file, title);
  return (
    <article className="task-description">
      <header className="task-section-head">
        <h2>Brief</h2>
        <WorkspaceChip value={`file:${path}@${file.revision}`} ariaLabel="Open task brief at this revision">
          task.md
        </WorkspaceChip>
      </header>
      <div className="task-brief">
        {invalid && <p className="fail-fact fact-line">{invalid}</p>}
        {long && !all ? (
          preview.length > 280 ? (
            <p>{preview.slice(0, 280)}…</p>
          ) : (
            <Words text={preview} />
          )
        ) : body.trim() ? (
          <Words text={body} />
        ) : (
          <p className="task-private">No brief yet. Add a description in task.md.</p>
        )}
      </div>
      {long && (
        <button className="link" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? "Show less" : "Read full brief"}
        </button>
      )}
    </article>
  );
});

const loose = (text: string) => text.replace(/\s+/g, "").toLowerCase();

// A line of items that shows those that fit its width and counts the rest; it is measured, as the bench is.
function useFit(count: number, dep: unknown = null) {
  const line = useRef<HTMLSpanElement & HTMLDivElement>(null);
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    const element = line.current!;
    const measure = () =>
      setOver(
        [...element.querySelectorAll<HTMLElement>(":scope > [data-fit]")].filter(
          (item) => item.offsetTop >= element.clientHeight,
        ).length,
      );
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [count, dep, over]);
  return [line, over] as const;
}

function Fits({ className, children }: { className: string; children: ReactNode[] }) {
  const [line, over] = useFit(children.length);
  return (
    <span className={`fits ${className}`}>
      <span className="fits-line" ref={line}>
        {children}
      </span>
      {over > 0 && <span className="count">+{over}</span>}
    </span>
  );
}

// Focus alone never opens a view or starts a read. Enter/Space activates the focused tab.
function moveView(event: KeyEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([data-overflow], :disabled)'),
  );
  const at = tabs.indexOf(event.target as HTMLButtonElement);
  if (at < 0) return;
  const next = { ArrowLeft: at - 1, ArrowRight: (at + 1) % tabs.length, Home: 0, End: -1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs.at(next)?.focus();
}

// The task's places on one line: its messages, then each view by name. What does not fit is behind one control, and the
// open view goes first when space is tight, so it cannot be clipped while the new order is measured.
function Tabs({
  list,
  current,
  onOpen,
}: {
  list: Instrument[];
  current: string | null;
  onOpen: (path: string | null) => void;
}) {
  const menu = useFileMenu();
  const [line, over] = useFit(list.length, current);
  const builtins = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = builtins.current!;
    const tab = row.querySelector<HTMLElement>('[aria-current="true"]');
    if (!tab) return;
    const reveal = () => {
      const box = row.getBoundingClientRect(),
        active = tab.getBoundingClientRect();
      row.scrollLeft += Math.min(0, active.left - box.left) + Math.max(0, active.right - box.right);
    };
    const resize = new ResizeObserver(reveal);
    resize.observe(row);
    reveal();
    return () => resize.disconnect();
  }, [current]);
  const id = `tabs-${useId()}`;
  const fit = Math.max(1, list.length - over);
  const active = list.find((view) => view.path === current);
  const order = active && over > 0 ? [active, ...list.filter((view) => view !== active)] : list;
  const tab = (view: Instrument, index: number) => (
    <button
      key={view.path}
      data-fit
      data-overflow={index >= fit || undefined}
      className="btn"
      role="tab"
      aria-selected={view.path === current}
      aria-current={view.path === current}
      title={viewTitle(view.path)}
      onClick={() => onOpen(view.path)}
      onContextMenu={(event) => menu.view(event, view.path, view.revision, () => onOpen(view.path))}
    >
      {viewTitle(view.path)}
    </button>
  );
  return (
    <div className="tabs instruments" role="tablist" aria-label="Task views" onKeyDown={moveView}>
      <div className="tabs-builtins" ref={builtins}>
        <button
          className="btn"
          role="tab"
          aria-selected={!current}
          aria-current={!current}
          onClick={() => onOpen(null)}
        >
          Overview
        </button>
        <button
          className="btn"
          role="tab"
          aria-selected={current === "messages"}
          aria-current={current === "messages"}
          onClick={() => onOpen("messages")}
        >
          Channel
        </button>
        <button
          className="btn"
          role="tab"
          aria-selected={current === "decisions"}
          aria-current={current === "decisions"}
          onClick={() => onOpen("decisions")}
        >
          Decisions
        </button>
        {hostOwner() ? (
          <button
            className="btn"
            role="tab"
            aria-selected={current === "files"}
            aria-current={current === "files"}
            onClick={() => onOpen("files")}
          >
            Artifacts
          </button>
        ) : (
          current === "restricted" && (
            <button className="btn" role="tab" disabled aria-current="true" aria-selected="true">
              Owner only
            </button>
          )
        )}
      </div>
      <div className="tabs-extra" hidden={!list.length}>
        <div className="tabs-line" ref={line}>
          {order.map(tab)}
        </div>
        {over > 0 && (
          <>
            <button className="btn tabs-more" popoverTarget={id} aria-label={`${over} more views`}>
              +{over}
            </button>
            <div popover="auto" id={id} className="tabs-rest" role="menu">
              {order.slice(fit).map((view) => (
                <button
                  key={view.path}
                  role="menuitem"
                  onClick={() => (document.getElementById(id)?.hidePopover(), onOpen(view.path))}
                  onContextMenu={(event) =>
                    menu.view(
                      event,
                      view.path,
                      view.revision,
                      () => (document.getElementById(id)?.hidePopover(), onOpen(view.path)),
                    )
                  }
                >
                  {viewTitle(view.path)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {menu.layer}
    </div>
  );
}

// The list the human opened a task from, so Escape on the task returns to it.
function backToTasks(task: TaskInfo) {
  go(registerOrigin(task) ?? `${paths.tasks}?at=${task.id}${task.status === "closed" ? "&closed=1" : ""}`);
}

// Indent only through parents present in this group, preserving its preorder.
function groupDepths(tasks: TaskInfo[]) {
  const depths = new Map<number, number>();
  for (const task of tasks) {
    const parentDepth = task.parent_id === null ? undefined : depths.get(task.parent_id);
    depths.set(task.id, parentDepth === undefined ? 0 : parentDepth + 1);
  }
  return depths;
}

// A running agent can finish while the owner types. Keep the form above the filtered rows,
// but never apply it to a task that has changed state under us.
type RegisterEdit = { task: TaskInfo; action: "block" | "close" };
type BeginEdit = (edit: RegisterEdit) => void;
function RegisterDialog({ edit, tasks, close }: { edit: RegisterEdit; tasks: TaskInfo[]; close: () => void }) {
  const current = unchangedTask(tasks, edit.task);
  useEffect(() => {
    if (!current) close();
  }, [current, close]);
  if (!current) return null;
  return edit.action === "block" ? (
    <BlockTaskDialog task={current} close={close} />
  ) : (
    <TaskCloseDialog task={current} close={close} />
  );
}

function TaskContextMenu({
  task,
  id,
  openTask,
  begin,
}: {
  task: TaskInfo;
  id: string;
  openTask: (files?: boolean) => void;
  begin: BeginEdit;
}) {
  const live = useContext(Live);
  const [open, setOpen] = useState(false);
  const action = task.status === "closed" ? "Reopen as" : "Set";
  // The register can move a task to another group, or fold it out of sight.
  useLayoutEffect(() => {
    const row = document.getElementById(id)?.closest(".task-line");
    const list = row?.closest(".task-list");
    const page = list?.closest(".tasks-page");
    return () => {
      if (!page || !list || !row?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (!list.isConnected || document.activeElement !== document.body || !document.hasFocus()) return;
        const moved = page.querySelector<HTMLElement>(`.task-line[data-id="${task.id}"] > .t`);
        const fold = page.querySelector<HTMLElement>(".ended > .fold");
        if (!moved && !new URLSearchParams(location.search).has("at")) return;
        (moved ?? fold ?? page.querySelector<HTMLElement>(".filter input"))?.focus();
      });
    };
  }, [id, task.id]);
  const close = () => {
    const menu = document.getElementById(id);
    menu?.hidePopover();
    menu?.parentElement?.querySelector<HTMLButtonElement>(".task-row-actions")?.focus();
  };
  const copy = (value: string) => {
    close();
    void navigator.clipboard.writeText(value).catch((error: Error) => showRefusal(error.message));
  };
  return (
    <>
      <div
        popover="auto"
        id={id}
        className="row-menu task-context-menu"
        role="menu"
        aria-label={`Actions for task ${task.id}`}
        onBeforeToggle={(event) => {
          // Pointer menus measure the contents immediately after showPopover.
          if (event.newState === "open") flushSync(() => setOpen(true));
        }}
        onToggle={(event) => {
          if (!event.currentTarget.matches(":popover-open")) {
            clearMenuPoint(event.currentTarget);
            setOpen(false);
          }
        }}
      >
        {open && (
          <>
            <button role="menuitem" onClick={() => (close(), openTask())}>
              <span>Open task</span>
            </button>
            <button
              role="menuitem"
              onClick={() => {
                close();
                openSplit(paths.task(task.id));
              }}
            >
              <span>Open in split</span>
            </button>
            {hostOwner() && (
              <button role="menuitem" onClick={() => (close(), openTask(true))}>
                <span>Open files</span>
              </button>
            )}
            <button role="menuitem" onClick={() => copy(`task:${task.id}`)}>
              <span>Copy reference</span>
            </button>
            <button
              role="menuitem"
              onClick={() => copy(new URL(workspaceHref(paths.task(task.id)), location.href).href)}
            >
              <span>Copy link</span>
            </button>
            {hostOwner() && (
              <>
                {task.status !== "ready" && (
                  <button role="menuitem" disabled={!live} onClick={() => (close(), void setTaskStatus(task, "ready"))}>
                    <span>{action} ready</span>
                  </button>
                )}
                {task.status !== "draft" && (
                  <button role="menuitem" disabled={!live} onClick={() => (close(), void setTaskStatus(task, "draft"))}>
                    <span>{action} draft</span>
                  </button>
                )}
                <button role="menuitem" disabled={!live} onClick={() => (close(), begin({ task, action: "block" }))}>
                  <span>{task.status === "blocked" ? "Edit blocker…" : `${action} blocked…`}</span>
                </button>
                {task.status !== "closed" && (
                  <button role="menuitem" disabled={!live} onClick={() => (close(), begin({ task, action: "close" }))}>
                    <span>Close task…</span>
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

type LineViews = { views: Instrument[]; task: number; onSelect: () => void };
function TaskLineViews(props: LineViews) {
  // Preserve the ledger's grid cell without subscribing every empty row to Workspace.
  return props.views.length ? <TaskViewLinks {...props} /> : <div className="task-views" hidden />;
}
function TaskViewLinks({ views, task, onSelect }: LineViews) {
  const menu = useFileMenu();
  const id = useId();
  const [first, ...remaining] = views;
  const launch = (path: string) => {
    document.getElementById(id)?.hidePopover();
    onSelect();
    leaveRegister(task);
    openView(task, path);
  };
  const view = (instrument: Instrument) => (
    <button
      key={instrument.path}
      className="view-link"
      title={viewTitle(instrument.path)}
      onClick={() => launch(instrument.path)}
      onContextMenu={(event) => menu.view(event, instrument.path, instrument.revision, () => launch(instrument.path))}
    >
      {viewTitle(instrument.path)}
    </button>
  );
  return (
    <div className="task-views" hidden={!first}>
      {first && view(first)}
      {remaining.length > 0 && (
        <>
          <button
            className="btn small task-views-more"
            popoverTarget={id}
            aria-label={`${remaining.length} more task views`}
          >
            +{remaining.length}
          </button>
          <div popover="auto" id={id} className="tabs-rest" aria-label="More task views">
            {remaining.map(view)}
          </div>
        </>
      )}
      {menu.layer}
    </div>
  );
}

function rowTitle(task: TaskInfo, facts: CardFacts | null) {
  return facts && task.participants.length
    ? `${task.title}\nJoined: ${task.participants.map((p) => p.name).join(", ")}`
    : task.title;
}
const noViews: Instrument[] = [];
const TaskLine = memo(function TaskLine({
  state,
  task,
  depth,
  views,
  pending,
  selected,
  select,
  moved,
  facts,
  runs,
  begin,
}: {
  state: HostState;
  task: TaskInfo;
  depth: number;
  views: Instrument[];
  pending: Need[] | undefined;
  selected: boolean;
  select: (id: number) => void;
  moved: string;
  facts: CardFacts | null;
  runs: number;
  begin: BeginEdit;
}) {
  const onSelect = () => select(task.id);
  const menuId = useId();
  const openTask = (files = false) => {
    onSelect();
    leaveRegister(task.id);
    go(`${paths.task(task.id)}${files ? `?files=${encodeURIComponent(task.dir)}` : ""}`);
  };
  return (
    <div
      className={facts ? "task-line task-card" : "task-line task-ledger-row"}
      data-id={task.id}
      data-status={task.status}
      aria-current={selected}
      data-depth={depth}
      style={{ "--task-indent": `calc(var(--s3) + ${depth} * var(--s4))` } as React.CSSProperties}
      onContextMenu={(event) => {
        if (event.defaultPrevented || (event.target as HTMLElement).closest(".task-views, [popover], dialog")) return;
        const menu = document.getElementById(menuId);
        const button = event.currentTarget.querySelector<HTMLElement>(".t");
        if (!menu || !button) return;
        event.preventDefault();
        showMenu(menu, button, { x: event.clientX, y: event.clientY });
      }}
    >
      <button
        className="t"
        title={rowTitle(task, facts)}
        aria-description={`Task ${task.id}`}
        onFocus={onSelect}
        onClick={() => openTask()}
      >
        {facts ? (
          <CardHeading task={task} facts={facts} />
        ) : (
          <>
            {pending && <i className="need-dot" aria-label="Needs you" />}
            <LedgerHeading task={task} runs={runs} />
          </>
        )}
      </button>
      {pending && <TaskAttention pending={pending} />}
      <TaskLineViews views={views} task={task.id} onSelect={onSelect} />
      {!task.participants.length && outcomeLabel(task) && (
        <span className="ledger-outcome" data-outcome={task.outcome}>
          {outcomeLabel(task)}
        </span>
      )}
      {facts ? (
        <CardPeople task={task} facts={facts} state={state} />
      ) : (
        <Fits className="on">
          {task.participants.map((p) => (
            <span key={p.name} data-fit data-agent={p.name} title={p.name}>
              <Mark state={state} name={p.name} size="xs" />
              <span className="participant-name">{p.name}</span>
            </span>
          ))}
        </Fits>
      )}
      <When at={moved} />
      <button
        className="task-row-actions"
        aria-label={`Actions for ${task.title}`}
        title="Task actions"
        popoverTarget={menuId}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="3" cy="8" r="1.25" />
          <circle cx="8" cy="8" r="1.25" />
          <circle cx="13" cy="8" r="1.25" />
        </svg>
      </button>
      <TaskContextMenu task={task} id={menuId} openTask={openTask} begin={begin} />
    </div>
  );
});

// Link to the oldest outstanding item, without making the task title itself a different action.
function TaskAttention({ pending }: { pending: Need[] }) {
  const first = pending[0]!;
  return (
    <button className="task-attention" type="button" onClick={first.act} title={first.what}>
      <strong>{first.kind}</strong>
      <span>{first.what}</span>
      {pending.length > 1 && <small className="count">+{pending.length - 1} more</small>}
    </button>
  );
}

function TaskListEmpty({
  visible,
  total,
  all,
  reset,
}: {
  visible: number;
  total: number;
  all: number;
  reset: () => void;
}) {
  if (visible) return null;
  return (
    <p className="empty" role="status">
      {total ? "No matching tasks" : "No tasks yet"}
      {total > 0 && (
        <>
          {" "}
          ·{" "}
          <button className="link" onClick={reset}>
            {all ? `Show ${resultCount(all)} in All` : "Clear filters"}
          </button>
        </>
      )}
    </p>
  );
}

function isTaskListKey(event: KeyEvent) {
  return (
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !typing(event.target) &&
    !(event.target as HTMLElement).closest("[popover], dialog, select")
  );
}

function resultCount(count: number) {
  return `${count} ${count === 1 ? "task" : "tasks"}`;
}

// A board and a register over the same results. Keep the archive compact even in board mode.
function laneOrder(name: TaskScope) {
  return ["in work", "blocked", "ready", "draft", "closed"].indexOf(name);
}

// Keep every writable lane in place, even when the last card leaves it.
// Never add artificial results to a search, scoped view, or empty board.
function dropLanes(draggable: boolean, scope: TaskScope, words: string[], open: TaskInfo[]) {
  return draggable && scope === "all" && !words.length && open.length > 0;
}

function TaskGroup({
  name,
  group,
  board,
  lines,
}: {
  name: TaskScope;
  group: TaskInfo[];
  board: boolean;
  lines: (group: TaskInfo[], cards?: boolean) => ReactNode;
}) {
  const stage = stageOf(name, board);
  return (
    <div className={stage ? "task-lane" : "task-group"} data-group={name}>
      <h2 className="group-h label">
        {stage && <StageIcon stage={stage} />}
        {name} <span className="count">{group.length}</span>
        {name === "closed" && <span className="count">by parent · recent first</span>}
      </h2>
      {stage ? (
        <div className="task-cards">
          {group.length ? lines(group, true) : <span className="task-drop-hint">Drag a task here</span>}
        </div>
      ) : (
        <>
          <div className="task-column-head label" aria-hidden="true">
            <span>Views</span>
            <span>{name === "closed" ? "Outcome" : "Agents"}</span>
            <span>Updated</span>
          </div>
          {lines(group)}
        </>
      )}
    </div>
  );
}

type RegisterChange = { layout?: string; scope?: TaskScope | ""; q?: string; at?: number | null; closed?: boolean };

// App renders us on route/popstate (including a reused split frame). Our own
// replace doesn't emit either event. Keep the same visit while typing or moving
// between rows; only external navigation resets the list, its menus and scroll.
function useRegisterRoute() {
  const params = new URLSearchParams(location.search);
  const address = registerAddress(params);
  const [visit, setVisit] = useState({ address, id: 0 });
  if (address !== visit.address) setVisit({ address, id: visit.id + 1 });
  const remember = useCallback((next: RegisterChange) => {
    if (location.pathname !== paths.tasks) return;
    const url = new URL(location.href);
    const previous = registerAddress(url.searchParams);
    for (const [key, value] of Object.entries(next))
      value ? url.searchParams.set(key, value === true ? "1" : String(value)) : url.searchParams.delete(key);
    const address = registerAddress(url.searchParams);
    if (address === previous) return;
    writeRoute(url, true);
    setVisit((old) => ({ ...old, address }));
  }, []);
  return {
    board: params.get("layout") !== "list",
    filter: params.get("q") ?? "",
    at: Number(params.get("at")) || null,
    scope: taskScope(params.get("scope")),
    closedOpen: params.get("closed") === "1",
    visit: `${paneGeneration()}:${visit.id}`,
    remember,
  };
}

export function TasksPage({ state, needs }: { state: HostState; needs: Need[] }) {
  const { board, filter, at, scope, closedOpen, visit, remember } = useRegisterRoute();
  // Keep the open form (and its original task) independent of the register below it.
  const [edit, begin] = useState<RegisterEdit | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const closedToggle = useRef<HTMLButtonElement>(null);
  const words = useMemo(() => taskWords(filter), [filter]);
  const roster = useMarkRoster(state);
  const open = useMemo(() => state.tasks.filter((task) => task.status !== "closed"), [state.tasks]);
  // Reveal an unambiguous archived result immediately. Broad searches keep the archive folded
  // until requested, avoiding hundreds of directory reads on the first keystroke.
  const closedHits = useMemo(
    () =>
      words.length ? state.tasks.filter((task) => task.status === "closed" && matches(task, "closed", [], words)) : [],
    [state.tasks, words],
  );
  const showFold = scope === "all" && closedHits.length !== 1;
  const waiting = useMemo(() => Map.groupBy(needs, (need) => need.task), [needs]);
  const tree = useMemo(() => taskTree(state.tasks), [state.tasks]);
  const facts = useCardFacts(state, tree);
  const running = (task: TaskInfo) => Boolean(facts.get(task.id)?.running);
  const drag = useTaskDrag(board, state.tasks, running, (task, status) => {
    if (status === "blocked" || status === "closed") begin({ task, action: status === "blocked" ? "block" : "close" });
    else void setTaskStatus(task, status);
  });
  const viewTasks = useMemo(() => {
    if (scope === "failed") return state.tasks.filter((task) => task.outcome === "failure");
    if (scope === "paused") return state.tasks.filter((task) => task.execution_mode === "paused");
    if (scope === "running") return state.tasks.filter(running);
    if (scope === "closed" || (scope === "all" && closedOpen)) return state.tasks;
    if (scope === "needs") return state.tasks.filter((task) => waiting.has(task.id));
    return scope === "all" && closedHits.length === 1 ? [...open, ...closedHits] : open;
  }, [scope, closedOpen, state.tasks, waiting, closedHits, open, facts]);
  const views = useTaskViews(state, viewTasks);
  const viewsOf = (task: TaskInfo) => views.get(task.id) ?? noViews;

  const select = useCallback((id: number | null) => remember({ at: id }), [remember]);
  const rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>(".task-line > .t")];

  useRegisterPlace(list, visit, at, views);

  function onKeyDown(event: KeyEvent) {
    if (!isTaskListKey(event)) return;
    if (event.key === "Escape" && at) {
      event.preventDefault();
      select(null);
      return;
    }
    crossLane(event);
    if (!event.defaultPrevented) moveTask(event, rows);
  }

  const lines = (group: TaskInfo[], cards = false) => {
    const depths = groupDepths(group);
    const entries = group.map((task) => ({ task, facts: cards ? facts.get(task.id)! : null }));
    if (cards) {
      const rank = ({ task, facts }: (typeof entries)[number]) => (waiting.has(task.id) ? 0 : facts?.running ? 1 : 2);
      entries.sort((a, b) => rank(a) - rank(b));
    }
    return entries.map(({ task, facts: card }) => (
      <TaskLine
        key={task.id}
        state={roster}
        facts={card}
        runs={state.taskRuns ? (facts.get(task.id)?.running ?? 0) : 0}
        begin={begin}
        moved={movedAt(state, task)}
        task={task}
        depth={depths.get(task.id) ?? 0}
        views={viewsOf(task)}
        pending={waiting.get(task.id)}
        selected={at === task.id}
        select={select}
      />
    ));
  };
  const archive = useMemo(() => recentFamilies(tree), [tree]);
  const closed = archive.filter((task) => matches(task, "closed", viewsOf(task), words));
  const groups = GROUPS.map(
    (name) =>
      [
        name,
        tree.filter((task) => taskLane(task, running(task)) === name && matches(task, name, viewsOf(task), words)),
      ] as const,
  );
  const { visible, counts, count } = scopeResults([...groups, ["closed", closed]], waiting, scope, running);
  const activeClosed = closed.filter(running).length;
  const keepLanes = dropLanes(drag.enabled, scope, words, open);
  const displayed = visible.filter(([name, tasks]) => {
    if (name === "closed") return tasks.length && !showFold;
    return tasks.length || (keepLanes && name !== "in work");
  });
  if (board) displayed.sort(([a], [b]) => laneOrder(a) - laneOrder(b));
  function changeLayout(next: boolean) {
    remember({ layout: next ? "" : "list" });
    const current = list.current;
    current?.scrollTo(0, 0);
    requestAnimationFrame(() => {
      if (current?.isConnected)
        current.querySelector(`.task-line[data-id="${at}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  function chooseScope(next: TaskScope) {
    remember({ scope: next === "all" ? "" : next, at: null });
    list.current?.scrollTo(0, 0);
  }
  function openFirstMatch() {
    const first = rows()[0];
    if (first) first.click();
    else if (closedToggle.current && !closedOpen) {
      closedToggle.current.click();
      closedToggle.current.focus();
    }
  }
  function updateFilter(value: string) {
    remember({ q: value, at: null });
    list.current?.scrollTo(0, 0);
  }

  return (
    <section
      className="tasks-page"
      {...drag.handlers}
      data-layout={board ? "board" : "list"}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if (
          at &&
          !(event.target as HTMLElement).closest("button, input, select, .filter, [popover], dialog") &&
          !getSelection()?.toString()
        )
          select(null);
      }}
    >
      <header className="viewhead">
        <div className="titles">
          <h1>
            Tasks{" "}
            <span className="task-open-count" role="status">
              {showFold && !words.length ? `${open.length} open` : resultCount(count)}
            </span>
          </h1>
        </div>
        <TaskLayout board={board} change={changeLayout} />
        <RegisterFilter
          key={visit}
          place="tasks"
          placeholder="Task, agent or ID…"
          value={filter}
          update={updateFilter}
          openFirst={openFirstMatch}
          focusResult={(index) => (rows().at(index) ?? closedToggle.current)?.focus()}
        />
        <TaskEditor />
        {drag.strip}
        <TaskScopes legacy={!state.taskRuns} scope={scope} counts={counts} choose={chooseScope} />
      </header>
      <div key={visit} className="task-list" ref={list}>
        <TaskListEmpty
          visible={count}
          total={state.tasks.length}
          all={counts.get("all")!}
          reset={() => {
            if (counts.get("all")) chooseScope("all");
            else remember({ q: "", scope: "", at: null });
            list.current?.closest(".tasks-page")?.querySelector<HTMLInputElement>(".filter input")?.focus();
          }}
        />
        {displayed.map(([name, group]) => (
          <TaskGroup key={name} name={name} group={group} lines={lines} board={board} />
        ))}
        {showFold && closed.length > 0 && (
          <div className="ended">
            <button
              className="fold"
              ref={closedToggle}
              aria-expanded={closedOpen}
              onClick={() => remember({ closed: !closedOpen })}
            >
              <svg className="archive-chevron" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m6 3 5 5-5 5" />
              </svg>
              <span>{closed.length} closed</span>
              <span className="ledger-runs" hidden={!activeClosed}>
                {activeClosed} still running
              </span>
              <span className="count" hidden={!closedOpen}>
                by parent · recent first
              </span>
            </button>
            {closedOpen && lines(closed)}
          </div>
        )}
      </div>
      {edit && (
        <RegisterDialog edit={edit} tasks={state.tasks} close={() => begin((open) => (open === edit ? null : open))} />
      )}
    </section>
  );
}
