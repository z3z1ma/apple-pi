import { Files } from "./task-files.tsx";
import { Pulse } from "./task-pulse.tsx";
import { useTaskRead } from "./task-read.ts";
import type { TaskCompletion } from "../core/task-outcome.ts";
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
import { GROUPS, matches, moveTask, taskWords, TaskNavigator, taskTree } from "./task-navigator.tsx";
import { TaskEditor } from "./task-editor.tsx";
import { taskViewQueue } from "./task-view-queue.ts";
import { humanAuthor, recipientLabel, session } from "./identity.ts";
import { TaskDecisions } from "./task-decisions.tsx";
import { quiescenceWakeEstimate } from "./attentiveness.tsx";
import { Coordination } from "./task-coordination.tsx";
import { BlockTaskDialog, BlockerDetails } from "./task-blocker.tsx";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import { DeadlineForm } from "./deadline.tsx";
import { namesView } from "../instruments/validate.ts";
import {
  Fragment,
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
import { parse } from "../instruments/parse.ts";
import {
  clock,
  instruments,
  operation,
  showRefusal,
  PAGE,
  taskFile,
  taskLinks,
  taskMessages,
  taskSummary,
  watchPath,
  type HostState,
  type Instrument,
  type TaskFile,
  type TaskInfo,
  type TaskMessage,
  type TaskSummary,
} from "./api.ts";
import type { Need } from "./attention.ts";
import { InstrumentView, Linked, openView, Path, taskHome, Workspace } from "./instruments.tsx";
import { indexOf, Live, useMarkRoster } from "./facts.ts";
import { typing } from "./keys.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { agentStyle, HumanMark, Mark, viewTitle } from "./marks.tsx";
import { workspaceHref, writeRoute, go, paths, setParam } from "./route.ts";
import { When } from "./shell.tsx";
import { WorkspaceChip } from "./ref-chip.tsx";
import { RefChip, Words } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import { useFileMenu } from "./file-menu.tsx";
import "./tasks.css";
import "./task-overview.css";
import "./tasks-index.css";

// Task messages, links, decisions and coordination are shared. Workspace files,
// instruments and task mutations require an owner (see checkMemberAccess).
const hostOwner = () => session()?.person.role === "owner";

function audience(message: TaskMessage) {
  if (!message.audience.length) return "no one (task record)";
  const groups = Object.groupBy(message.audience, (a) => a.reason);
  return Object.entries(groups)
    .map(
      ([reason, list]) =>
        `${reason} ${list!.map((a) => `${recipientLabel(a.name)}${a.delivered ? "" : " (pending)"}`).join(", ")}`,
    )
    .join(" · ");
}

function RequestStatus({ message }: { message: TaskMessage }) {
  if (message.decision_id) return <RefChip value={`decision:${message.decision_id}`} />;
  const status = message.dismissed_at
    ? message.dismissed_by_person_id
      ? `dismissed by ${humanAuthor({ person_id: message.dismissed_by_person_id, person_name: message.dismissed_by_person_name ?? null })}`
      : "dismissed"
    : message.answered_by === null
      ? "open"
      : `answered by m${message.answered_by}`;
  return (
    <span className={status === "open" ? "request open" : "request"}>
      request to {recipientLabel(message.responder ?? "human")} · {status}
    </span>
  );
}

function MessageAuthor({ message, state }: { message: TaskMessage; state?: HostState | undefined }) {
  return (
    <p className="author">
      {message.sender ? (
        <Mark state={state} name={message.sender} size="xs" />
      ) : (
        message.kind === "message" && <span className="you-mark" aria-hidden="true" />
      )}
      <b>{message.sender ?? (message.kind === "message" ? humanAuthor(message) : "host")}</b>
      <span>→ {audience(message)}</span>
      {(message.decision_id || message.responder) && <RequestStatus message={message} />}
      {message.answers !== null && <span>answers request m{message.answers}</span>}
    </p>
  );
}

const messageDay = (at: string) => new Date(at).toLocaleDateString([], { dateStyle: "full" });

function Messages({
  messages,
  state,
  dated = false,
}: {
  messages: TaskMessage[];
  state?: HostState | undefined;
  dated?: boolean;
}) {
  return (
    <div className="task-messages">
      {messages.length === 0 && <p className="empty">No messages yet</p>}
      {messages.map((message, i) => (
        <Fragment key={message.id}>
          {dated &&
            (!messages[i - 1] || messageDay(message.created_at) !== messageDay(messages[i - 1]!.created_at)) && (
              <h3 className="task-message-day">{messageDay(message.created_at)}</h3>
            )}
          <MessageRow message={message} state={state} />
        </Fragment>
      ))}
    </div>
  );
}

function MessageTrail({ message }: { message: TaskMessage }) {
  const hasAgent = message.audience.some(({ name }) => name !== "human" && !name.startsWith("person:"));
  if (message.kind !== "message" || message.sender || !hasAgent) return null;
  return (
    <button className="link task-follow" onClick={() => setParam("panel", `work:${message.id}`)}>
      Follow work
    </button>
  );
}

function MessageRow({ message, state }: { message: TaskMessage; state: HostState | undefined }) {
  const printed = message.kind !== "message";
  return (
    <article
      id={`m${message.id}`}
      className="task-message"
      data-kind={message.kind}
      style={message.sender ? agentStyle(state, message.sender) : undefined}
    >
      <div className="mg">
        <b>m{message.id}</b>
        <time dateTime={message.created_at} title={new Date(message.created_at).toLocaleString()}>
          {clock(message.created_at)}
        </time>
        {printed && <span className="kind">{message.kind}</span>}
      </div>
      <div className="bd">
        <div className="task-message-head">
          <MessageAuthor message={message} state={state} />
          <MessageTrail message={message} />
        </div>
        {printed ? (
          <p className="host-note">{message.body}</p>
        ) : (
          <div className="said">
            <Linked
              text={message.body}
              said={message.sender ? { ref: `message:${message.id}`, agent: message.sender } : null}
            />
            {message.refs && (
              <p className="refs">
                {(JSON.parse(message.refs) as string[]).map((ref, i) => (
                  <RefChip key={i} value={ref} />
                ))}
              </p>
            )}
          </div>
        )}
        <SentAttachments ids={message.attachments} reference={`message:${message.id}`} />
      </div>
    </article>
  );
}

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
  const preview = note.slice(0, 210).split("\n", 3).join("\n");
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

type Completion = "unspecified" | "success" | "failure" | "cancelled";
const setTaskStatus = (task: TaskInfo, status: string, outcome?: string, completion: Completion = "unspecified") =>
  operation("task_status", {
    task: task.id,
    status,
    outcome,
    ...(status === "closed" && completion !== "unspecified" ? { completion } : {}),
  });

function TaskCloseDialog({ task, close }: { task: TaskInfo; close: () => void }) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const effects = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState("");
  const [completion, setCompletion] = useState<Completion>("unspecified");
  const ready = live && !saving && (completion !== "unspecified" || !!outcome.trim());
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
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
            if (await setTaskStatus(task, "closed", outcome.trim() || undefined, completion)) {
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
            <select value={completion} disabled={saving} onChange={(e) => setCompletion(e.target.value as Completion)}>
              <option value="unspecified">Unspecified</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>
          <label>
            Outcome note {completion === "unspecified" ? "(required)" : "(optional)"}
            <textarea
              name="outcome"
              rows={3}
              required={completion === "unspecified"}
              disabled={saving}
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              placeholder="What changed, or why is work ending?"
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
    else void setTaskStatus(task, status);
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

// Keep provenance off the face, but always one click away.
function TaskDetail({ task }: { task: TaskInfo }) {
  const id = `task-${useId()}`;
  return (
    <>
      <button className="btn small" popoverTarget={id} aria-label={`About task ${task.id}`}>
        Details
      </button>
      <div popover="auto" id={id} className="view-info-layer task-detail">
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
  task,
  summary,
  parentTitle,
}: {
  task: TaskInfo;
  summary: TaskSummary | undefined;
  parentTitle: string | undefined;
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
        <span className="count" aria-current="page">
          #{task.id}
        </span>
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
        {closed && owner && (
          <p className="status-fact">Reopening keeps outcomes but won’t restore assignments or cancelled decisions.</p>
        )}
      </div>
      {expanded && <OutcomeRecords latest={latest} owner={owner} />}
    </div>
  );
}

function OutcomeRecords({ latest, owner }: { latest: TaskCompletion; owner: boolean }) {
  const [records, setRecords] = useState<TaskCompletion[] | null>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    operation("task_results", { task: latest.task }).then(
      (result) => {
        if (active) setRecords(Array.isArray(result?.completions) ? (result.completions as TaskCompletion[]) : null);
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
            {record.result != null && (
              <details>
                <summary>Recorded result</summary>
                <pre>{JSON.stringify(record.result, null, 2)}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

function TaskStatus({ task, summary }: { task: TaskInfo; summary: TaskSummary | undefined }) {
  if (!summary) return null;
  // The live task can change before its status record catches up.
  const status = summary.status?.status === task.status ? summary.status : null;
  return (
    <>
      <div className="task-status-line">
        {status && <StatusFact summary={summary} />}
        <AdmissionNotice task={task} summary={summary} />
      </div>
      {status?.outcome && <TaskOutcome key={status.created_at} note={status.outcome} />}
      {summary.completion?.task === task.id && (
        <OutcomeHistory key={summary.completion.id} latest={summary.completion} closed={task.status === "closed"} />
      )}
    </>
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
function AdmissionNotice({ task, summary }: { task: TaskInfo; summary: TaskSummary }) {
  const { execution } = summary;
  if (execution.mode === "enabled" && execution.idle) return null;
  return (
    <button
      className="link task-admission"
      data-mode={execution.mode}
      onClick={() => go(taskPartPath(task, "execution"))}
    >
      {execution.mode === "enabled" ? workLabel(summary.execution) : `Admission ${execution.mode}`}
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
  const summary = reading.data;
  const open = list.find((i) => i.path === instrument);
  const here = {
    ...workspace,
    open: (ref: string, from?: string) =>
      /^(file|entry|message):/.test(ref) && !namesView(ref) ? setParam("panel", ref) : workspace.open(ref, from),
  };

  const { folder, part } = taskPart(instrument);
  const view = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (view.current) view.current.scrollTop = 0;
  }, [part, folder]);
  const toPart = (path: string | null) => go(taskPartPath(task, path));
  const tabs = (
    <Tabs
      list={list}
      current={open ? open.path : folder !== null ? "files" : part}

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
        {state && (
          <TaskNavigator tasks={state.tasks} runs={state.taskRuns} current={task} back={() => backToTasks(task)} />
        )}
        <section className="task-view" ref={view}>
          <TaskHeader task={task} summary={summary} parentTitle={parentTitle} />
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
  const { part, folder, task, state, summary } = props;
  if (folder !== null) return <Files key={task.id} task={task} at={folder} />;
  if (part === "restricted")
    return (
      <p className="task-record" role="status">
        Only a host owner can open task files and instrument views.
      </p>
    );
  if (part === "execution")
    return (
      <div className="task-body">
        <Coordination summary={summary} state={state} />
      </div>
    );
  if (part === "decisions")
    return (
      <div className="task-body">
        <TaskDecisions task={task.id} state={state} />
      </div>
    );
  if (part === "messages")
    return (
      <div className="task-body">
        <TaskHistory task={task.id} state={state} />
      </div>
    );
  return <Overview {...props} />;
}
function Overview({ task, state, summary, list }: TaskPageProps) {
  return (
    <div className="task-overview">
      <div className="task-paper">
        {hostOwner() ? (
          <Description dir={task.dir} title={task.title} />
        ) : (
          <p className="task-private">The brief is in task.md, visible only to host owners.</p>
        )}
        {hostOwner() && <Outputs task={task} list={list} />}
        <Subtasks task={task.id} state={state} />
        <Links task={task.id} state={state} />
      </div>
      <aside className="task-desk" aria-label="Task activity">
        {summary && <Pulse summary={summary} />}
        {summary && <ActiveRuns summary={summary} state={state} />}
        {task.participants.length > 0 && <Participants task={task} state={state} />}
      </aside>
    </div>
  );
}
function ActiveRuns({ summary, state }: { summary: TaskSummary; state: HostState | undefined }) {
  const [all, expand] = useState(false);
  const { runs } = summary.execution;
  const roster = state && indexOf(state).byId;
  if (!runs.length) return null;
  return (
    <section className="task-live-runs">
      <header className="task-section-head">
        <h2>Active runs</h2>
        <span className="count">{runs.length}</span>
        {runs.length > 5 && (
          <button className="link" aria-expanded={all} onClick={() => expand(!all)}>
            {all ? "Show fewer" : `Show all ${runs.length}`}
          </button>
        )}
      </header>
      {runs.slice(0, all ? runs.length : 5).map(({ runId, trajectoryId: id }) => {
        const name = roster?.get(id)?.name;
        return (
          <button key={runId} className="task-running" onClick={() => go(paths.trajectory(id))}>
            {name && <Mark state={state} name={name} id={id} size="sm" />}
            <bdi>{name ?? id}</bdi>
            <span>#{runId}</span>
            <i />
          </button>
        );
      })}
    </section>
  );
}
function Outputs({ task, list }: { task: TaskInfo; list: Instrument[] }) {
  const [all, expand] = useState(false);
  return (
    <section className="task-outputs">
      <header className="task-section-head">
        <h2>Workspace</h2>
        <button className="link" onClick={() => go(taskPartPath(task, "files"))}>
          Browse files →
        </button>
      </header>
      <div>
        {list.slice(0, all ? list.length : 4).map((view) => (
          <button key={view.path} onClick={() => go(taskPartPath(task, view.path))} title={view.name}>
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
      {!list.length && <Path value={task.dir} />}
    </section>
  );
}
const windowSize = 24;
function TaskHistory({ task, state }: { task: number; state: HostState | undefined }) {
  const { data, failed, retry } = useTaskRead(state, () => taskMessages(task), String(task), 10000);
  const [anchor, move] = useState<number>();
  const [filter, search] = useState("");
  const heading = useRef<HTMLElement>(null);
  const matches = useMemo(() => {
    const words = filter.trim().toLocaleLowerCase();
    const rows = data?.toReversed() ?? [];
    if (!words) return rows;
    return rows.filter((m) =>
      [m.sender, m.person_name, m.body, `m${m.id}`].some((v) => v?.toLocaleLowerCase().includes(words)),
    );
  }, [data, filter]);
  const first =
    anchor === undefined
      ? 0
      : Math.max(
          0,
          matches.findIndex((m) => m.id === anchor),
        );
  const end = Math.min(matches.length, first + windowSize);
  const jump = (index: number) => {
    move(index <= 0 ? undefined : matches[index]?.id);
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  };
  const nav = (
    <div className="task-pages">
      <button className="btn small" disabled={!first} onClick={() => jump(first - windowSize)}>
        Newer
      </button>
      <button className="btn small" disabled={end === matches.length} onClick={() => jump(end)}>
        Older
      </button>
    </div>
  );
  return (
    <section className="task-record task-conversation" aria-label="Messages">
      <header ref={heading} tabIndex={-1} className="task-section-head">
        <h2>Newest first</h2>
        {matches.length > 0 && (
          <span className="count">
            {first + 1}–{end} of {matches.length}
          </span>
        )}
        {matches.length > windowSize && nav}
      </header>
      <input
        type="search"
        placeholder="Find a message, author or ID"
        aria-label="Search task messages"
        value={filter}
        onChange={(e) => {
          search(e.target.value);
          move(undefined);
        }}
      />
      {failed && (
        <p role="status">
          Couldn’t refresh messages.{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {!data && !failed && <p role="status">Loading messages…</p>}
      {data && <MessagePage rows={matches.slice(first, end)} state={state} filtered={!!filter} />}
      {matches.length > windowSize && nav}
    </section>
  );
}
function MessagePage({
  rows,
  state,
  filtered,
}: {
  rows: TaskMessage[];
  state: HostState | undefined;
  filtered: boolean;
}) {
  if (!rows.length && filtered) return <p className="empty">No matching messages</p>;
  return <Messages messages={rows} state={state} dated />;
}

function Subtasks({ task, state }: { task: number; state: HostState | undefined }) {
  const children = state?.tasks.filter((t) => t.parent_id === task) ?? [];
  const [expanded, setExpanded] = useState(false);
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
            <button className="link" onClick={() => go(paths.task(child.id))}>
              {child.title}
            </button>
            <span className="count">{child.status}</span>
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

export { Messages };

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
function Brief({ file, path, title }: { file: TaskFile; path: string; title: string }) {
  let invalid = "";
  try {
    parse(file.text, "markdown");
  } catch (error) {
    invalid = `front matter does not parse: ${(error as Error).message}`;
  }
  const top = /^((?:---\n[\s\S]*?\n---\n)?\s*)#[ \t]+(.*?)[ \t#]*(?:\n|$)/.exec(file.text);
  const body =
    top && loose(top[2] ?? "") === loose(title) ? (top[1] ?? "") + file.text.slice(top[0].length) : file.text;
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
        {body.trim() ? (
          <Words text={body} />
        ) : (
          <p className="task-private">No brief yet. Add a description in task.md.</p>
        )}
      </div>
    </article>
  );
}

const loose = (text: string) => text.replace(/\s+/g, "").toLowerCase();

// The other end of a link: an agent by its mark, a task by its name, a URL as a link, a record as a chip, the rest as written.
function LinkEnd({ value, state }: { value: string; state?: HostState | undefined }) {
  const { open } = useContext(Workspace);
  const [, kind, key = ""] = /^([a-z][\w+.-]*):([^@#]*)/i.exec(value) ?? [];
  if (value === "human")
    return (
      <span className="end">
        <HumanMark size="xs" />
        <b>you</b>
      </span>
    );
  if (kind === "trajectory")
    return (
      <button className="ref" style={agentStyle(state, key)} onClick={() => open(`agent:${key}`)}>
        <Mark state={state} name={key} size="xs" />
        <b>{key}</b>
      </button>
    );
  if (kind === "task") return <RefChip value={value} />;
  if (/^(?:https?:\/\/|(?:entry|file|message|observation):)/i.test(value)) return <RefChip value={value} />;
  return <span className="end">{value}</span>;
}

// The links with this task at an end, newest first and a page at a time, grouped by direction and relation.
function Links({ task, state }: { task: number; state?: HostState | undefined }) {
  const [pages, setPages] = useState(1);
  const { data: read } = useTaskRead(state, () => taskLinks(task, PAGE * pages), `${task}:${pages}`, 5000);
  if (!read?.total) return null;
  const older = read.total - read.links.length;
  return (
    <section className="task-links" aria-label="Links">
      <header className="task-section-head">
        <h2 className="label">Links</h2>
        <span className="count">{read.total}</span>
      </header>
      {[1, 0].map((outbound) => {
        const relations = Object.entries(
          Object.groupBy(
            read.links.filter((l) => l.outbound === outbound),
            (l) => l.relation,
          ),
        );
        if (!relations.length) return null;
        return (
          <div key={outbound} className="link-side" data-side={outbound ? "from" : "to"}>
            <h2 className="group-h">{outbound ? "from this task" : "to this task"}</h2>
            {relations.map(([relation, links]) => (
              <div key={relation} className="link-group">
                <h3 className="relation">{relation}</h3>
                {links!.map((l) => (
                  <div key={l.id} className="link-row" data-link={l.id}>
                    <LinkEnd value={l.other} state={state} />
                    <span className="by">
                      {l.author ? (
                        <Mark state={state} name={l.author} size="xs" />
                      ) : (
                        <span className="you-mark" aria-hidden="true" />
                      )}
                      {l.author ?? "you"} · <When at={l.created_at} />
                    </span>
                    {l.note && <p className="note">{l.note}</p>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
      {older > 0 && (
        <button className="fold more" onClick={() => setPages(pages + 1)}>
          {older} older · show more
        </button>
      )}
    </section>
  );
}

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
      <div className="tabs-builtins">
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
          Messages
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
            Files
          </button>
        ) : (
          current === "restricted" && (
            <button className="btn" role="tab" disabled aria-current="true" aria-selected="true">
              Owner only
            </button>
          )
        )}
        <button
          className="btn"
          role="tab"
          aria-selected={current === "execution"}
          aria-current={current === "execution"}
          onClick={() => onOpen("execution")}
        >
          Execution
        </button>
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
let listAt: string | null = null;

function backToTasks(task: TaskInfo) {
  go(listAt ?? `${paths.tasks}?at=${task.id}${task.status === "closed" ? "&closed=1" : ""}`);
  listAt = null;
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

// When a task last moved: its creation, or the latest entry of an agent whose focus it is.
function movedAt(state: HostState, task: TaskInfo) {
  let latest = task.created_at;
  const { byName } = indexOf(state);
  for (const participant of task.participants) {
    if (!participant.focused) continue;
    const at = byName.get(participant.name)?.last_entry_at;
    if (at && at > latest) latest = at;
  }
  return latest;
}

// Each task's views, read again when the task moves.
function useTaskViews(state: HostState, tasks: TaskInfo[]) {
  const [views, setViews] = useState(new Map<number, Instrument[]>());
  const queue = useRef<ReturnType<typeof taskViewQueue<Instrument[]>> | null>(null);
  useEffect(() => {
    const reads = taskViewQueue(instruments, (updates) =>
      setViews((prior) => {
        const next = new Map(prior);
        for (const [id, list] of updates) next.set(id, list);
        return next;
      }),
    );
    queue.current = reads;
    return () => reads.close();
  }, []);
  useEffect(() => {
    if (!hostOwner()) return;
    for (const task of tasks) queue.current!.request(task.id, movedAt(state, task));
  }, [tasks, state.trajectories]);
  return views;
}

// A running agent can finish while the owner types. Keep the form above the filtered rows,
// but never apply it to a task that has changed state under us.
type RegisterEdit = { task: TaskInfo; action: "block" | "close" };
type BeginEdit = (edit: RegisterEdit) => void;
function RegisterDialog({ edit, tasks, close }: { edit: RegisterEdit; tasks: TaskInfo[]; close: () => void }) {
  const current = tasks.find((task) => task.id === edit.task.id);
  const stale =
    !current ||
    current.status !== edit.task.status ||
    current.blocked_reason !== edit.task.blocked_reason ||
    current.blocked_refs !== edit.task.blocked_refs;
  useEffect(() => {
    if (stale) close();
  }, [stale, close]);
  if (stale) return null;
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
  const action = task.status === "closed" ? "Reopen as" : "Set";
  // The register can move a task to another group, or fold it out of sight.
  useLayoutEffect(() => {
    const row = document.getElementById(id)?.closest(".task-line");
    const page = row?.closest(".tasks-page");
    return () => {
      if (!page || !row?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (!page.isConnected || document.activeElement !== document.body) return;
        const moved = page.querySelector<HTMLElement>(`.task-line[data-id="${task.id}"] > .t`);
        const fold = page.querySelector<HTMLElement>(".ended > .fold");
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
        onToggle={(event) => event.newState === "closed" && clearMenuPoint(event.currentTarget)}
      >
        <button role="menuitem" onClick={() => (close(), openTask())}>
          <span>Open task</span>
        </button>
        {hostOwner() && (
          <button role="menuitem" onClick={() => (close(), openTask(true))}>
            <span>Open files</span>
          </button>
        )}
        <button role="menuitem" onClick={() => copy(`task:${task.id}`)}>
          <span>Copy reference</span>
        </button>
        <button role="menuitem" onClick={() => copy(new URL(workspaceHref(paths.task(task.id)), location.href).href)}>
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
      </div>
    </>
  );
}

function TaskLineViews({ views, task, onSelect }: { views: Instrument[]; task: number; onSelect: () => void }) {
  const menu = useFileMenu();
  const id = useId();
  const [first, ...remaining] = views;
  const launch = (path: string) => {
    document.getElementById(id)?.hidePopover();
    onSelect();
    listAt = location.pathname + location.search;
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

function LedgerRuns({ runs }: { runs: number }) {
  return runs > 0 ? (
    <span className="ledger-runs">
      {runs} active {runs === 1 ? "run" : "runs"}
    </span>
  ) : null;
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
    listAt = location.pathname + location.search;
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
            <span className="task-row-title">
              <span className="task-name">{task.title}</span>
              <LedgerRuns runs={runs} />
              <span className="task-row-id" aria-hidden="true">
                #{task.id}
              </span>
            </span>
            {(task.blocked_reason || task.quiescent_since) && (
              <span className="task-row-note">
                {task.blocked_reason && (
                  <small className="blocker-tag" title={task.blocked_reason}>
                    {task.blocked_reason}
                  </small>
                )}
                {task.quiescent_since && <small className="quiescent-tag">quiescent</small>}
              </span>
            )}
          </>
        )}
      </button>
      <TaskLineViews views={views} task={task.id} onSelect={onSelect} />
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
      {pending && <TaskAttention pending={pending} />}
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

function TaskListEmpty({ visible, total }: { visible: number; total: number }) {
  if (visible) return null;
  return (
    <p className="empty" role="status">
      {total ? "No matching tasks" : "No tasks yet"}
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
        {name === "closed" && <span className="count">by parent</span>}
      </h2>
      {stage ? (
        <div className="task-cards">{lines(group, true)}</div>
      ) : (
        <>
          <div className="task-column-head label" aria-hidden="true">
            <span>Views</span>
            <span>Agents</span>
            <span>Updated</span>
          </div>
          {lines(group)}
        </>
      )}
    </div>
  );
}

export function TasksPage({ state, needs }: { state: HostState; needs: Need[] }) {
  const params = new URLSearchParams(location.search);
  const [edit, begin] = useState<RegisterEdit | null>(null);
  const [board, setBoard] = useState(params.get("layout") !== "list");
  const [filter, setFilter] = useState(() => params.get("q") ?? "");
  const [at, setAt] = useState(() => Number(params.get("at")) || null);
  const [scope, setScope] = useState(() => taskScope(params.get("scope")));
  const [closedOpen, setClosedOpen] = useState(params.get("closed") === "1");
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
  const viewTasks = useMemo(() => {
    if (scope === "running") return state.tasks.filter(running);
    if (scope === "closed" || (scope === "all" && closedOpen)) return state.tasks;
    if (scope === "needs") return state.tasks.filter((task) => waiting.has(task.id));
    return scope === "all" && closedHits.length === 1 ? [...open, ...closedHits] : open;
  }, [scope, closedOpen, state.tasks, waiting, closedHits, open, facts]);
  const views = useTaskViews(state, viewTasks);
  const viewsOf = (task: TaskInfo) => views.get(task.id) ?? noViews;

  function remember(next: { layout?: string; scope?: string; q?: string; at?: number | null; closed?: boolean }) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(next))
      value ? url.searchParams.set(key, value === true ? "1" : String(value)) : url.searchParams.delete(key);
    writeRoute(url, true);
  }
  const select = useCallback((id: number | null) => (setAt(id), remember({ at: id })), []);
  const rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>(".task-line > .t")];

  useEffect(() => {
    if (at) list.current?.querySelector<HTMLElement>(`.task-line[data-id="${at}"] > .t`)?.focus();
    list.current?.querySelector(`.task-line[data-id="${at}"]`)?.scrollIntoView({ block: "center" });
  }, []);

  function onKeyDown(event: KeyEvent) {
    if (!isTaskListKey(event)) return;
    if (event.key === "Escape" && at) {
      event.preventDefault();
      select(null);
      return;
    }
    crossLane(event);
    moveTask(event, rows);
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
  const closed = tree.filter((task) => task.status === "closed" && matches(task, "closed", viewsOf(task), words));
  // Dispatch ownership is fixed for the run. A worker can be busy on a ready or draft
  // task that nobody has joined. Never override an explicit block or closure.
  const groups = GROUPS.map(
    ([name, holds]) =>
      [
        name,
        tree.filter((task) => {
          const dispatched = (task.status === "draft" || task.status === "ready") && running(task);
          return (dispatched ? name === "in work" : holds(task)) && matches(task, name, viewsOf(task), words);
        }),
      ] as const,
  );
  const { visible, counts, count } = scopeResults([...groups, ["closed", closed]], waiting, scope, running);
  const activeClosed = closed.filter(running).length;
  const displayed = visible.filter(([name, tasks]) => tasks.length && !(name === "closed" && showFold));
  if (board) displayed.sort(([a], [b]) => laneOrder(a) - laneOrder(b));
  function changeLayout(next: boolean) {
    setBoard(next);
    remember({ layout: next ? "" : "list" });
    list.current?.scrollTo(0, 0);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector(`.task-line[data-id="${at}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  }
  function chooseScope(next: TaskScope) {
    setScope(next);
    setAt(null);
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
    setFilter(value);
    remember({ q: value });
    list.current?.scrollTo(0, 0);
  }

  return (
    <section
      className="tasks-page"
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
          place="tasks"
          placeholder="Name, agent, view or ID…"
          value={filter}
          update={updateFilter}
          openFirst={openFirstMatch}
          focusResult={(index) => (rows().at(index) ?? closedToggle.current)?.focus()}
        />
        <TaskEditor />
        <TaskScopes legacy={!state.taskRuns} scope={scope} counts={counts} choose={chooseScope} />
      </header>
      <div className="task-list" ref={list}>
        <TaskListEmpty visible={count} total={state.tasks.length} />
        {displayed.map(([name, group]) => (
          <TaskGroup key={name} name={name} group={group} lines={lines} board={board} />
        ))}
        {showFold && closed.length > 0 && (
          <div className="ended">
            <button
              className="fold"
              ref={closedToggle}
              aria-expanded={closedOpen}
              onClick={() => (setClosedOpen(!closedOpen), remember({ closed: !closedOpen }))}
            >
              <svg className="archive-chevron" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m6 3 5 5-5 5" />
              </svg>
              <span>{closed.length} closed</span>
              <span className="ledger-runs" hidden={!activeClosed}>
                {activeClosed} still running
              </span>
              <span className="count" hidden={!closedOpen}>
                by parent
              </span>
            </button>
            {closedOpen && lines(closed)}
          </div>
        )}
      </div>
      {edit && <RegisterDialog edit={edit} tasks={state.tasks} close={() => begin(null)} />}
    </section>
  );
}
