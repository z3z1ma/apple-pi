import { TaskDecisions } from "./task-decisions.tsx";
import { quiescenceWakeEstimate } from "./attentiveness.tsx";
import { Coordination } from "./task-coordination.tsx";
import { BlockTaskDialog, BlockerDetails } from "./task-blocker.tsx";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import { DeadlineForm } from "./deadline.tsx";
import { namesView } from "../instruments/validate.ts";
import {
  Fragment,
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
  bytes,
  clock,
  instruments,
  operation,
  showRefusal,
  PAGE,
  taskFile,
  taskFiles,
  taskLinks,
  taskMessages,
  taskSummary,
  watchPath,
  type HostState,
  type Instrument,
  type TaskFile,
  type TaskFiles,
  type TaskInfo,
  type TaskLinks,
  type TaskMessage,
  type TaskSummary,
} from "./api.ts";
import type { Need } from "./attention.ts";
import { InstrumentView, Linked, openView, Path, taskHome, Workspace } from "./instruments.tsx";
import { indexOf, Live } from "./facts.ts";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, HumanMark, Mark, viewTitle } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import { Copy, When } from "./shell.tsx";
import { externalLabel, RefChip, Words } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import { useFileMenu } from "./file-menu.tsx";
import "./tasks.css";
import "./tasks-index.css";

function audience(message: TaskMessage) {
  if (!message.audience.length) return "no one (task record)";
  const groups = Object.groupBy(message.audience, (a) => a.reason);
  return Object.entries(groups)
    .map(([reason, list]) => `${reason} ${list!.map((a) => `${a.name}${a.delivered ? "" : " (pending)"}`).join(", ")}`)
    .join(" · ");
}

function MessageAuthor({ message, state }: { message: TaskMessage; state?: HostState | undefined }) {
  return (
    <p className="author">
      {message.sender ? (
        <Mark state={state} name={message.sender} size="xs" />
      ) : (
        message.kind === "message" && <span className="you-mark" aria-hidden="true" />
      )}
      <b>{message.sender ?? (message.kind === "message" ? "you" : "host")}</b>
      <span>→ {audience(message)}</span>
      {message.responder && (
        <span className={message.answered_by === null ? "request open" : "request"}>
          request to {message.responder} ·{" "}
          {message.answered_by === null ? "open" : `answered by m${message.answered_by}`}
        </span>
      )}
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
        <MessageAuthor message={message} state={state} />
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

function statusFact(summary: TaskSummary | undefined) {
  const s = summary?.status;
  if (!s) return null;
  const result = summary?.completion?.outcome;
  const classified = result && result !== "unspecified" ? ` (${result})` : "";
  const status = s.status === "closed" ? `closed${classified}` : `set ${s.status}`;
  return `${status} by ${s.changed_by ?? "you"} at ${clock(s.created_at)}`;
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

function CloseTaskForm({ task, done, cancel }: { task: TaskInfo; done: () => void; cancel: () => void }) {
  const live = useContext(Live);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState("Closed by the human");
  const [completion, setCompletion] = useState<Completion>("unspecified");
  return (
    <form
      className="form status-form task-close-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving || !live || !outcome.trim()) return;
        setSaving(true);
        try {
          if (await setTaskStatus(task, "closed", outcome.trim(), completion)) done();
        } finally {
          setSaving(false);
        }
      }}
    >
      <label>
        Completion outcome
        <select
          aria-label="Completion outcome"
          value={completion}
          onChange={(e) => setCompletion(e.target.value as typeof completion)}
        >
          <option value="unspecified">Unspecified outcome</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
      <label>
        Outcome note
        <input
          name="outcome"
          aria-label="Outcome"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          autoFocus
        />
      </label>
      <p>Closing releases task assignments and quietly notifies affected agents. Active work is not stopped.</p>
      <div className="row">
        <button type="button" className="btn" onClick={cancel}>
          Keep {task.status}
        </button>
        <button className="btn primary" aria-busy={saving} disabled={saving || !live || !outcome.trim()}>
          Close
        </button>
      </div>
    </form>
  );
}

// Closing asks for an outcome; blocking asks what must change before the task can proceed.
function StatusControl({ task }: { task: TaskInfo }) {
  const live = useContext(Live);
  const [closing, setClosing] = useState(false);
  const [blocking, setBlocking] = useState(false);
  function change(status: string) {
    if (status === "closed") setClosing(true);
    else if (status === "blocked") setBlocking(true);
    else void setTaskStatus(task, status);
  }
  return (
    <>
      <form className="actions status-form" onSubmit={(event) => event.preventDefault()}>
        <select
          name="status"
          aria-label="State"
          value={task.status}
          disabled={!live}
          onChange={(e) => change(e.target.value)}
        >
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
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
function TaskDetail({ task, state, messages }: { task: TaskInfo; state: HostState | undefined; messages: number }) {
  const id = `task-${useId()}`;
  return (
    <>
      <button className="btn" popoverTarget={id} aria-label={`About task ${task.id}`}>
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
          <div>
            <dt className="label">Record</dt>
            <dd>{messages} messages</dd>
          </div>
          {task.creator && (
            <div>
              <dt className="label">Origin</dt>
              <dd>
                <Origin task={task} state={state} />
              </dd>
            </div>
          )}
        </dl>
      </div>
    </>
  );
}

function Participants({ task, state }: { task: TaskInfo; state: HostState | undefined }) {
  return (
    <div className="participants">
      <dt className="label">Participants</dt>
      <dd>
        {task.participants.length === 0 && <span className="nobody">Nobody</span>}
        {task.participants.map((p) => (
          <button
            key={p.id}
            className="participant"
            onClick={() => go(paths.trajectory(p.name))}
            title={p.focused ? `${p.name} · focused here` : p.name}
          >
            <Mark state={state} name={p.name} id={p.id} size="sm" />
            <b>{p.name}</b>
            {p.focused && <span className="focus">focus</span>}
          </button>
        ))}
      </dd>
    </div>
  );
}

function TaskHeader({
  task,
  state,
  summary,
  parentTitle,
  messages,
}: {
  task: TaskInfo;
  state: HostState | undefined;
  summary: TaskSummary | undefined;
  parentTitle: string | undefined;
  messages: number;
}) {
  const status = statusFact(summary);
  return (
    <header className="viewhead task-bar">
      <div className="task-header-top">
        <nav className="task-crumbs" aria-label="Task hierarchy">
          <button className="link" onClick={() => backToTasks(task)}>
            Tasks
          </button>
          {task.parent_id !== null && (
            <>
              <span aria-hidden="true">/</span>
              <button className="link" onClick={() => go(paths.task(task.parent_id!))}>
                {parentTitle ?? `Task ${task.parent_id}`}
              </button>
            </>
          )}
        </nav>
        <TaskDetail task={task} state={state} messages={messages} />
      </div>
      <div className="task-title-row">
        <h1>{task.title}</h1>
        <div className="task-controls">
          <StatusControl key={`${task.id}:${task.status}`} task={task} />
          <DeadlineForm target={{ task: task.id }} deadline={task.deadline} closed={task.status === "closed"} />
        </div>
      </div>
      <div className="task-status-line">
        {status && (
          <p className="status-fact">
            {status}
            {summary?.status?.outcome && (
              <>
                {": "}
                <span className="task-outcome">{summary.status.outcome}</span>
              </>
            )}
          </p>
        )}
        <AdmissionNotice task={task} summary={summary} />
      </div>
      {task.status === "blocked" && <BlockerDetails task={task} />}
      <dl className="task-facts">
        <Participants task={task} state={state} />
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

function AdmissionNotice({ task, summary }: { task: TaskInfo; summary: TaskSummary | undefined }) {
  const mode = summary?.execution.mode;
  if (!mode || mode === "enabled") return null;
  return (
    <button className="link task-admission" onClick={() => go(taskPartPath(task, "coordination"))}>
      Admission {mode}
    </button>
  );
}

function taskPartPath(task: TaskInfo, path: string | null) {
  if (path === "files") return `${paths.task(task.id)}?files=${encodeURIComponent(task.dir)}`;
  if (path === "coordination" || path === "decisions") return `${paths.task(task.id)}?part=${path}`;
  return paths.task(task.id, path ?? undefined);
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
  const [list, setList] = useState<Instrument[] | null>(null);
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  const [summary, setSummary] = useState<TaskSummary>();
  useEffect(() => {
    instruments(task.id).then(setList, () => {});
    taskMessages(task.id).then(setMessages, () => {});
    taskSummary(task.id).then(setSummary, () => {});
  }, [task.id, state]);
  const open = list?.find((i) => i.path === instrument);
  const here = {
    ...workspace,
    open: (ref: string, from?: string) =>
      /^(file|entry|message):/.test(ref) && !namesView(ref) ? setParam("panel", ref) : workspace.open(ref, from),
  };

  const params = new URLSearchParams(location.search);
  const folder = params.get("files");
  const requestedPart = params.get("part");
  const part = requestedPart === "coordination" || requestedPart === "decisions" ? requestedPart : null;
  const view = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (view.current) view.current.scrollTop = 0;
  }, [part, folder]);
  const toPart = (path: string | null) => go(taskPartPath(task, path));
  const tabs = (
    <Tabs
      list={list ?? []}
      current={open ? open.path : folder !== null ? "files" : part}
      messages={messages.length}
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
  if (instrument !== null && !list) return null;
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
      <section className="task-view" ref={view}>
        <TaskHeader task={task} state={state} summary={summary} parentTitle={parentTitle} messages={messages.length} />
        {tabs}
        <TaskBody task={task} state={state} folder={folder} part={part} messages={messages} summary={summary} />
      </section>
    </Workspace.Provider>
  );
}

function TaskBody({
  task,
  state,
  folder,
  part,
  messages,
  summary,
}: {
  task: TaskInfo;
  state: HostState | undefined;
  folder: string | null;
  part: string | null;
  messages: TaskMessage[];
  summary: TaskSummary | undefined;
}) {
  return (
    <div className="task-body">
      {folder !== null ? (
        <Files task={task} at={folder} />
      ) : part === "coordination" ? (
        <Coordination summary={summary} />
      ) : part === "decisions" ? (
        <TaskDecisions task={task.id} state={state} />
      ) : (
        <TaskRecord task={task} messages={messages} state={state} />
      )}
      <Links task={task.id} state={state} />
    </div>
  );
}

function TaskRecord({
  task,
  state,
  messages,
}: {
  task: TaskInfo;
  state: HostState | undefined;
  messages: TaskMessage[];
}) {
  const [first, setFirst] = useState<number | null>(null);
  const older =
    first === null
      ? Math.max(0, messages.length - PAGE)
      : Math.max(
          0,
          messages.findIndex((message) => message.id === first),
        );
  useEffect(() => {
    if (first === null && messages[older]) setFirst(messages[older].id);
  }, [first, older, messages]);
  return (
    <div className="task-record">
      <Description dir={task.dir} title={task.title} />
      <Subtasks task={task.id} state={state} />
      <section className="task-conversation" aria-label="Messages">
        <header className="task-section-head">
          <h2>Messages</h2>
          <span className="count">{messages.length}</span>
        </header>
        {older > 0 && (
          <button className="btn task-older" onClick={() => setFirst(messages[Math.max(0, older - PAGE)]!.id)}>
            {older} older · show more
          </button>
        )}
        <Messages messages={messages.slice(older)} state={state} dated />
      </section>
    </div>
  );
}

function Subtasks({ task, state }: { task: number; state: HostState | undefined }) {
  const children = state?.tasks.filter((t) => t.parent_id === task) ?? [];
  const [expanded, setExpanded] = useState(false);
  if (!children.length) return null;
  return (
    <section className="task-children" aria-label="Subtasks">
      <header className="task-section-head">
        <h2>Subtasks</h2>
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
function Origin({ task, state }: { task: TaskInfo; state?: HostState | undefined }) {
  const { open } = useContext(Workspace);
  const from = task.source_task_id;
  return (
    <span>
      made by{" "}
      {task.source_entry_id ? <RefChip value={`entry:${task.creator}/${task.source_entry_id}`} /> : task.creator}
      {from !== null && (
        <>
          {" · while on "}
          <button className="ref" onClick={() => open(`task:${from}`)}>
            {taskTitle(state, from) ?? `task ${from}`}
          </button>
        </>
      )}
    </span>
  );
}

// The task's description: task.md in its directory, read again when the directory changes, set as words, without a
// first heading that repeats the title above it.
function Description({ dir, title }: { dir: string; title: string }) {
  const path = `${dir}/task.md`;
  const [file, setFile] = useState<TaskFile>();
  const [changes, setChanges] = useState(0);
  useEffect(() => watchPath(dir, false, () => setChanges((n) => n + 1)), [dir]);
  useEffect(() => {
    taskFile(path).then(setFile, () => {});
  }, [path, changes]);
  if (!file?.ok || !file.text.trim()) return null;
  let invalid = "";
  try {
    parse(file.text, "markdown");
  } catch (error) {
    invalid = `front matter does not parse: ${(error as Error).message}`;
  }
  const top = /^((?:---\n[\s\S]*?\n---\n)?\s*)#[ \t]+(.*?)[ \t#]*(?:\n|$)/.exec(file.text);
  return (
    <article className="task-description">
      <header className="task-section-head">
        <h2>Brief</h2>
        <RefChip value={`file:${path}@${file.revision}`} />
      </header>
      <div className="task-brief">
        {invalid && <p className="fail-fact fact-line">{invalid}</p>}
        <Words
          text={
            top && loose(top[2] ?? "") === loose(title) ? (top[1] ?? "") + file.text.slice(top[0].length) : file.text
          }
        />
      </div>
    </article>
  );
}

const loose = (text: string) => text.replace(/\s+/g, "").toLowerCase();

// One level of the task's directory at a time, folders first, read when opened and again when it changes.
function Files({ task, at }: { task: TaskInfo; at: string }) {
  const menu = useFileMenu();
  const { open } = useContext(Workspace);
  const [pages, setPages] = useState(1);
  const [level, setLevel] = useState<TaskFiles | { error: string }>();
  const [changes, setChanges] = useState(0);
  useEffect(() => (setPages(1), watchPath(at, false, () => setChanges((n) => n + 1))), [at]);
  useEffect(() => {
    taskFiles(task.id, at, PAGE * pages).then(setLevel, (error: Error) => setLevel({ error: error.message }));
  }, [task.id, at, pages, changes]);
  const into = (path: string) => go(`${paths.task(task.id)}?files=${encodeURIComponent(path)}`);
  const steps = at.slice(task.dir.length).split("/").filter(Boolean);
  return (
    <div className="task-files">
      <p className="fact-line crumbs">
        <button className="link" onClick={() => into(task.dir)}>
          {task.dir.split("/").pop()}
        </button>
        {steps.map((step, i) => (
          <button key={i} className="link" onClick={() => into(`${task.dir}/${steps.slice(0, i + 1).join("/")}`)}>
            {step}
          </button>
        ))}
      </p>
      {level && "error" in level && <p className="fail-fact fact-line">{level.error}</p>}
      {level && "entries" in level && level.total === 0 && <p className="empty">Empty</p>}
      {level && "entries" in level && (
        <div className="file-rows">
          {level.entries.map((entry) => {
            const path = `${at}/${entry.name}`;
            return (
              <div
                key={entry.name}
                className="file-row"
                data-dir={entry.dir || undefined}
                onContextMenu={(event) =>
                  menu.file(event, path, () => (entry.dir ? into(path) : open(`file:${path}`)), entry.dir)
                }
              >
                <button className="name" onClick={() => (entry.dir ? into(path) : open(`file:${path}`))}>
                  {entry.name}
                  {entry.dir && "/"}
                </button>
                <span className="size">{entry.dir || entry.size === null ? "" : bytes(entry.size)}</span>
                {entry.modified ? <When at={entry.modified} /> : <span />}
                {entry.dir ? <span /> : <Copy value={`file:${path}`} />}
              </div>
            );
          })}
          {level.total > level.entries.length && (
            <button className="fold more" onClick={() => setPages(pages + 1)}>
              {level.total - level.entries.length} more · show more
            </button>
          )}
        </div>
      )}
      {menu.layer}
    </div>
  );
}

function taskTitle(state: HostState | undefined, id: number) {
  return state?.tasks.find((t) => t.id === id)?.title;
}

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
  if (kind === "task")
    return (
      <button className="ref" onClick={() => open(`task:${key}`)}>
        {taskTitle(state, Number(key)) ?? value}
      </button>
    );
  if (/^https?:\/\//i.test(value))
    return (
      <a className="ref external-ref" href={value} title={value} target="_blank" rel="noopener noreferrer">
        {externalLabel(value)}
      </a>
    );
  if (/^(entry|file|message|observation):/.test(value)) return <RefChip value={value} />;
  return <span className="end">{value}</span>;
}

// The links with this task at an end, newest first and a page at a time, grouped by direction and relation.
function Links({ task, state }: { task: number; state?: HostState | undefined }) {
  const [pages, setPages] = useState(1);
  const [read, setRead] = useState<TaskLinks>();
  useEffect(() => {
    taskLinks(task, PAGE * pages).then(setRead, () => {});
  }, [task, state, pages]);
  if (!read?.total) return null;
  const older = read.total - read.links.length;
  return (
    <section className="task-links" aria-label="Links">
      <header className="task-section-head">
        <h2>Links</h2>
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

// The task's places on one line: its messages, then each view by name. What does not fit is behind one control, and the
// open view goes first when space is tight, so it cannot be clipped while the new order is measured.
function Tabs({
  list,
  current,
  messages,
  onOpen,
}: {
  list: Instrument[];
  current: string | null;
  messages: number;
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
    <div className="tabs instruments" role="tablist" aria-label="Task views">
      <div className="tabs-builtins">
        <button
          className="btn"
          role="tab"
          aria-selected={!current}
          aria-current={!current}
          onClick={() => onOpen(null)}
        >
          Messages <span className="count">{messages}</span>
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
        <button
          className="btn"
          role="tab"
          aria-selected={current === "files"}
          aria-current={current === "files"}
          onClick={() => onOpen("files")}
        >
          Files
        </button>
        <button
          className="btn"
          role="tab"
          aria-selected={current === "coordination"}
          aria-current={current === "coordination"}
          onClick={() => onOpen("coordination")}
        >
          Coordination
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

function taskTree(tasks: TaskInfo[]): TaskInfo[] {
  const children = new Map<number | null, TaskInfo[]>();
  for (const task of tasks) {
    const siblings = children.get(task.parent_id);
    if (siblings) siblings.push(task);
    else children.set(task.parent_id, [task]);
  }
  const ordered: TaskInfo[] = [];
  const walk = (parent: number | null) => {
    for (const task of children.get(parent) ?? []) {
      ordered.push(task);
      walk(task.id);
    }
  };
  walk(null);
  return ordered;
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

const GROUPS = [
  ["in work", (task: TaskInfo) => (task.status === "draft" || task.status === "ready") && task.participants.length > 0],
  ["ready", (task: TaskInfo) => task.status === "ready" && !task.participants.length],
  ["blocked", (task: TaskInfo) => task.status === "blocked"],
  ["draft", (task: TaskInfo) => task.status === "draft" && !task.participants.length],
] as const;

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
  const read = useRef(new Map<number, string>());
  useEffect(() => {
    for (const task of tasks) {
      const moved = movedAt(state, task);
      if (read.current.get(task.id) === moved) continue;
      read.current.set(task.id, moved);
      instruments(task.id).then(
        (list) => {
          if (read.current.get(task.id) === moved) setViews((all) => new Map(all).set(task.id, list));
        },
        () => {},
      );
    }
  });
  return views;
}

// Each word matches the start of a word of the task's name, of an agent on it, of one of its views, or of its state.
function matches(task: TaskInfo, group: string, views: Instrument[], words: string[]) {
  if (!words.length) return true;
  const parts = [
    task.title,
    ...task.participants.map((p) => p.name),
    ...views.map((v) => viewTitle(v.path)),
    group,
    task.status,
    task.blocked_reason ?? "",
    ...(task.quiescent_since ? ["quiescent"] : []),
  ].flatMap((part) => part.toLowerCase().split(/\W+/));
  return words.every((word) => parts.some((part) => part.startsWith(word)));
}

function TaskCloseDialog({ task, close }: { task: TaskInfo; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const dismiss = () => dialog.current?.close();
  return (
    <dialog className="confirm task-close-dialog" ref={dialog} onClose={close}>
      <h2>Close {task.title}?</h2>
      <CloseTaskForm task={task} done={dismiss} cancel={dismiss} />
    </dialog>
  );
}

function TaskContextMenu({ task, id, openTask }: { task: TaskInfo; id: string; openTask: (files?: boolean) => void }) {
  const live = useContext(Live);
  const [closing, setClosing] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const close = () => document.getElementById(id)?.hidePopover();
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
        <button role="menuitem" onClick={() => (close(), openTask(true))}>
          <span>Open files</span>
        </button>
        <button role="menuitem" onClick={() => copy(`task:${task.id}`)}>
          <span>Copy reference</span>
        </button>
        <button role="menuitem" onClick={() => copy(new URL(paths.task(task.id), location.href).href)}>
          <span>Copy link</span>
        </button>
        {task.status !== "ready" && (
          <button role="menuitem" disabled={!live} onClick={() => (close(), void setTaskStatus(task, "ready"))}>
            <span>Set ready</span>
          </button>
        )}
        {task.status !== "draft" && (
          <button role="menuitem" disabled={!live} onClick={() => (close(), void setTaskStatus(task, "draft"))}>
            <span>Set draft</span>
          </button>
        )}
        <button role="menuitem" disabled={!live} onClick={() => (close(), setBlocking(true))}>
          <span>{task.status === "blocked" ? "Edit blocker…" : "Set blocked…"}</span>
        </button>
        {task.status !== "closed" && (
          <button role="menuitem" disabled={!live} onClick={() => (close(), setClosing(true))}>
            <span>Close task…</span>
          </button>
        )}
      </div>
      {closing && <TaskCloseDialog task={task} close={() => setClosing(false)} />}
      {blocking && <BlockTaskDialog task={task} close={() => setBlocking(false)} />}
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

function TaskLine({
  state,
  task,
  depth,
  views,
  waits,
  selected,
  onSelect,
}: {
  state: HostState;
  task: TaskInfo;
  depth: number;
  views: Instrument[];
  waits: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const menuId = useId();
  const openTask = (files = false) => {
    onSelect();
    listAt = location.pathname + location.search;
    go(`${paths.task(task.id)}${files ? `?files=${encodeURIComponent(task.dir)}` : ""}`);
  };
  return (
    <div
      className="task-line"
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
      <button className="t" title={task.title} onFocus={onSelect} onClick={() => openTask()}>
        {waits && <i className="need-dot" aria-label="Needs you" />}
        <span className="task-name">{task.title}</span>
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
      </button>
      <TaskLineViews views={views} task={task.id} onSelect={onSelect} />
      <Fits className="on">
        {task.participants.map((p) => (
          <span key={p.name} data-fit data-agent={p.name} title={p.name}>
            <Mark state={state} name={p.name} size="xs" />
            <span className="participant-name">{p.name}</span>
          </span>
        ))}
      </Fits>
      <When at={movedAt(state, task)} />
      <button
        className="task-row-actions"
        aria-label={`Actions for ${task.title}`}
        title="Task actions"
        popoverTarget={menuId}
      >
        <span aria-hidden="true">···</span>
      </button>
      <TaskContextMenu task={task} id={menuId} openTask={openTask} />
    </div>
  );
}

function TaskListHead({
  total,
  open,
  closed,
  expanded,
}: {
  total: number;
  open: number;
  closed: number;
  expanded: boolean;
}) {
  if (!total) return <p className="empty">No tasks yet</p>;
  if (!open && !closed) return <p className="empty">No match</p>;
  if (!open && !expanded) return null;
  return (
    <div className="task-column-head label" aria-hidden="true">
      <span>Task</span>
      <span>Views</span>
      <span>Agents</span>
      <span>Updated</span>
    </div>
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

// Every task on one page: in work, ready, blocked and draft, each nested by parent, then the closed ones as one count that opens in
// place. One field filters them all. The selected task and the filter are in the address, so the list returns as it was.
export function TasksPage({ state, needs }: { state: HostState; needs: Need[] }) {
  const params = new URLSearchParams(location.search);
  const [filter, setFilter] = useState(params.get("q") ?? "");
  const [at, setAt] = useState(Number(params.get("at")) || null);
  const [closedOpen, setClosedOpen] = useState(params.get("closed") === "1");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const closedToggle = useRef<HTMLButtonElement>(null);
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const open = state.tasks.filter((task) => task.status !== "closed");
  const views = useTaskViews(state, closedOpen ? state.tasks : open);
  const viewsOf = (task: TaskInfo) => views.get(task.id) ?? [];
  const tree = useMemo(() => taskTree(state.tasks), [state.tasks]);
  const waiting = new Set(needs.map((need) => need.task));

  function remember(next: { q?: string; at?: number | null; closed?: boolean }) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(next))
      value ? url.searchParams.set(key, value === true ? "1" : String(value)) : url.searchParams.delete(key);
    history.replaceState(null, "", url.pathname + url.search);
  }
  const select = (id: number | null) => (setAt(id), remember({ at: id }));
  const rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>(".task-line > .t")];

  useEffect(() => {
    if (at) list.current?.querySelector<HTMLElement>(`.task-line[data-id="${at}"] > .t`)?.focus();
    list.current?.querySelector(`.task-line[data-id="${at}"]`)?.scrollIntoView({ block: "center" });
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "f" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target) ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      field.current?.focus();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  function onKeyDown(event: KeyEvent) {
    if (event.key === "Escape" && at && isTaskListKey(event)) {
      event.preventDefault();
      select(null);
      return;
    }
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
    if (!step || !isTaskListKey(event)) return;
    event.preventDefault();
    const all = rows();
    const now = all.indexOf(document.activeElement as HTMLButtonElement);
    all[now < 0 ? (step > 0 ? 0 : all.length - 1) : Math.max(0, Math.min(all.length - 1, now + step))]?.focus();
  }

  const lines = (group: TaskInfo[]) => {
    const depths = groupDepths(group);
    return group.map((task) => (
      <TaskLine
        key={task.id}
        state={state}
        task={task}
        depth={depths.get(task.id) ?? 0}
        views={viewsOf(task)}
        waits={waiting.has(task.id)}
        selected={at === task.id}
        onSelect={() => select(task.id)}
      />
    ));
  };
  const closed = tree.filter((task) => task.status === "closed" && matches(task, "closed", viewsOf(task), words));
  const groups = GROUPS.map(
    ([name, holds]) => [name, tree.filter((task) => holds(task) && matches(task, name, viewsOf(task), words))] as const,
  );
  const visibleOpen = groups.reduce((sum, [, group]) => sum + group.length, 0);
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
    if (list.current?.parentElement) list.current.parentElement.scrollTop = 0;
  }

  return (
    <section
      className="tasks-page"
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if (
          at &&
          !(event.target as HTMLElement).closest("button, input, .filter, [popover], dialog") &&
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
              {words.length ? `${visibleOpen} of ${open.length} open` : `${open.length} open`}
            </span>
          </h1>
        </div>
        <div className="filter">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="6.5" cy="6.5" r="4" />
            <path d="m9.5 9.5 4 4" />
          </svg>
          <input
            ref={field}
            type="search"
            placeholder="Filter tasks"
            aria-label="Filter tasks"
            value={filter}
            onChange={(event) => updateFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                updateFilter("");
                event.currentTarget.blur();
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                (rows().at(event.key === "ArrowDown" ? 0 : -1) ?? closedToggle.current)?.focus();
              }
              if (event.key === "Enter") openFirstMatch();
            }}
            autoComplete="off"
            spellCheck={false}
          />
          {filter ? (
            <button
              type="button"
              className="filter-clear"
              aria-label="Clear task filter"
              onClick={() => (updateFilter(""), field.current?.focus())}
            >
              <span aria-hidden="true">×</span>
            </button>
          ) : (
            <Kbd of={KEYS.tasks.filter} />
          )}
        </div>
      </header>
      <div className="task-list" ref={list}>
        <TaskListHead total={state.tasks.length} open={visibleOpen} closed={closed.length} expanded={closedOpen} />
        {groups.map(
          ([name, group]) =>
            group.length > 0 && (
              <div key={name} className="task-group" data-group={name}>
                <h2 className="group-h">
                  {name} <span className="count">{group.length}</span>
                </h2>
                {lines(group)}
              </div>
            ),
        )}
        {closed.length > 0 && (
          <div className="ended">
            <button
              className="fold"
              ref={closedToggle}
              aria-expanded={closedOpen}
              onClick={() => (setClosedOpen(!closedOpen), remember({ closed: !closedOpen }))}
            >
              <span className="chev" aria-hidden="true">
                {closedOpen ? "▾" : "▸"}
              </span>
              <span>{closed.length} closed</span>
            </button>
            {closedOpen && lines(closed)}
          </div>
        )}
      </div>
    </section>
  );
}
