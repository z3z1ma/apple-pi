import { quiescenceWakeEstimate } from "./attentiveness.tsx";
import { TaskBudgetForm } from "./budget.tsx";
import { BlockTaskDialog, BlockerDetails } from "./task-blocker.tsx";
import { ask } from "./controls.tsx";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import { DeadlineForm } from "./deadline.tsx";
import { namesView } from "../instruments/validate.ts";
import {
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
import { RefChip, Words } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import { useFileMenu } from "./file-menu.tsx";
import "./tasks.css";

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

function Messages({
  messages,
  state,
  children,
}: {
  messages: TaskMessage[];
  state?: HostState | undefined;
  children?: ReactNode;
}) {
  return (
    <div className="task-messages">
      {children}
      {messages.length === 0 && <p className="empty">No messages yet</p>}
      {messages.map((message) => {
        const printed = message.kind !== "message";
        return (
          <article
            key={message.id}
            id={`m${message.id}`}
            className="task-message"
            style={message.sender ? agentStyle(state, message.sender) : undefined}
          >
            <div className="mg">
              <b>m{message.id}</b>
              {clock(message.created_at)}
              {message.kind !== "message" && <span className="kind">{message.kind}</span>}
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
      })}
    </div>
  );
}

function statusFact(summary: TaskSummary | undefined) {
  const s = summary?.status;
  if (!s) return null;
  const result = summary?.completion?.outcome;
  const classified = result && result !== "unspecified" ? ` (${result})` : "";
  const status = s.status === "closed" ? `closed${classified}` : `set ${s.status}`;
  const detail = s.outcome ? `: ${s.outcome}` : "";
  return `${status} by ${s.changed_by ?? "you"} at ${clock(s.created_at)}${detail}`;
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
  const [outcome, setOutcome] = useState("Closed by the human");
  const [completion, setCompletion] = useState<Completion>("unspecified");
  return (
    <form
      className="actions status-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await setTaskStatus(task, "closed", outcome.trim(), completion)) done();
      }}
    >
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
      <input
        name="outcome"
        aria-label="Outcome"
        value={outcome}
        onChange={(e) => setOutcome(e.target.value)}
        autoFocus
      />
      <button className="btn primary" disabled={!live || !outcome.trim()}>
        Close
      </button>
      <button type="button" className="link" onClick={cancel}>
        Keep {task.status}
      </button>
    </form>
  );
}

// Closing asks for an outcome; blocking asks what must change before the task can proceed.
function StatusControl({ task }: { task: TaskInfo }) {
  const live = useContext(Live);
  const [closing, setClosing] = useState(false);
  const [blocking, setBlocking] = useState(false);
  if (closing) return <CloseTaskForm task={task} done={() => setClosing(false)} cancel={() => setClosing(false)} />;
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
      {blocking && <BlockTaskDialog task={task} close={() => setBlocking(false)} />}
    </>
  );
}

// A task's id and counts, one step away.
function TaskDetail({ task, messages }: { task: TaskInfo; messages: number }) {
  const id = `task-${useId()}`;
  return (
    <>
      <button
        className="btn small view-info"
        popoverTarget={id}
        aria-label={`About task ${task.id}`}
        title="About this task"
      >
        i
      </button>
      <div popover="auto" id={id} className="view-info-layer">
        <dl className="view-facts-host">
          <div>
            <dt className="label">task</dt> <dd>{task.id}</dd>
          </div>
          <div>
            <dt className="label">record</dt> <dd>{messages} messages</dd>
          </div>
        </dl>
      </div>
    </>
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
      <div className="titles">
        <p className="fact-line">
          {status && <span className="status-fact">{status}</span>}
          {parentTitle && <span>part of {parentTitle}</span>}
          {task.creator && <Origin task={task} state={state} />}
          <Path value={task.dir} />
        </p>
        <h1>{task.title}</h1>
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
          <div className="participants">
            <dt className="label">on it</dt>{" "}
            <dd>
              {task.participants.length === 0 && <span className="nobody">nobody</span>}
              {task.participants.map((p) => (
                <span key={p.id} className="participant" style={agentStyle(state, p.name)}>
                  <Mark state={state} name={p.name} size="xs" />
                  <b>{p.name}</b>
                  {p.focused ? <span className="focus">focus</span> : null}
                </span>
              ))}
            </dd>
          </div>
        </dl>
      </div>
      <span className="task-controls">
        <StatusControl key={`${task.id}:${task.status}`} task={task} />
        <DeadlineForm target={{ task: task.id }} deadline={task.deadline} closed={task.status === "closed"} />
        <TaskDetail task={task} messages={messages} />
      </span>
      {task.status === "blocked" && <BlockerDetails task={task} />}
    </header>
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

  const folder = new URLSearchParams(location.search).get("files");
  const toPart = (path: string | null) =>
    go(
      path === "files"
        ? `${paths.task(task.id)}?files=${encodeURIComponent(task.dir)}`
        : paths.task(task.id, path ?? undefined),
    );
  const tabs = (
    <Tabs
      list={list ?? []}
      current={open ? open.path : folder !== null ? "files" : null}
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
      go(listAt ?? `${paths.tasks}?at=${task.id}`);
      listAt = null;
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, task.id]);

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
      <section className="task-view">
        <TaskHeader task={task} state={state} summary={summary} parentTitle={parentTitle} messages={messages.length} />
        {tabs}
        <div className="task-body">
          {folder !== null ? (
            <Files task={task} at={folder} />
          ) : (
            <Messages messages={messages} state={state}>
              <Description dir={task.dir} title={task.title} />
              <Coordination summary={summary} />
            </Messages>
          )}
          <Links task={task.id} state={state} />
        </div>
      </section>
    </Workspace.Provider>
  );
}

function Coordination({ summary }: { summary: TaskSummary | undefined }) {
  if (!summary) return null;
  return (
    <details className="task-coordination" open>
      <summary>Coordination</summary>
      <TaskExecution summary={summary} />
      {summary.completion && (
        <p>
          Latest completion: <b>{summary.completion.outcome}</b> · {clock(summary.completion.completedAt)}
          {summary.completion.result != null && <code> {JSON.stringify(summary.completion.result)}</code>}
        </p>
      )}
      {!!summary.state.length && (
        <dl>
          {summary.state.map((row) => (
            <div key={row.key}>
              <dt>
                {row.key} <small>r{row.revision}</small>
              </dt>
              <dd>
                <code>{row.value}</code>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!!summary.claims.length && (
        <ul>
          {summary.claims.map((claim) => (
            <li key={claim.id}>
              <code>{claim.resource}</code> · {claim.mode} · claimed by {claim.owner}
              {claim.expires_at && ` · expires ${clock(claim.expires_at)}`}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function TaskExecution({ summary }: { summary: TaskSummary }) {
  const live = useContext(Live);
  const { execution, usage, budgets } = summary;
  const [busy, setBusy] = useState(false);
  async function control(action: "pause" | "resume" | "cancel") {
    if (
      action === "cancel" &&
      !(await ask(
        "Cancel task execution?",
        "Stop exact task-owned runs and commands and block new admissions. The task, membership and pending mail are preserved.",
        "Cancel execution",
      ))
    )
      return;
    setBusy(true);
    try {
      await operation("task_control", { task: execution.task, action });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        Execution: <b>{execution.mode}</b> · {execution.runs.length} active runs · {execution.commands.length} active
        commands
      </p>
      <div className="actions">
        <button
          className="btn small"
          disabled={!live || busy || execution.mode !== "enabled"}
          onClick={() => void control("pause")}
        >
          Pause admission
        </button>
        <button
          className="btn small"
          disabled={!live || busy || execution.mode === "enabled"}
          onClick={() => void control("resume")}
        >
          Resume
        </button>
        <button
          className="btn small"
          disabled={!live || busy || execution.mode === "cancelled"}
          onClick={() => void control("cancel")}
        >
          Cancel execution
        </button>
      </div>
      <p>
        Recorded usage: ${usage.direct.usd.toFixed(4)} direct · ${usage.subtree.usd.toFixed(4)} subtree ·{" "}
        {usage.subtree.responses} subtree responses
        {usage.subtree.unknown_cost ? ` (${usage.subtree.unknown_cost} without recorded cost)` : ""}
      </p>
      {budgets.map((b) => (
        <p key={b.task_id}>
          Budget · task {b.task_id}: {b.usd !== null && ` $${b.spent.toFixed(4)}/$${b.usd.toFixed(4)}`}
          {b.responses !== null && ` · ${b.completed}/${b.responses} responses`}
          {b.max_concurrent_runs !== null && ` · ${b.active_runs}/${b.max_concurrent_runs} runs`}
          {b.max_active_commands !== null && ` · ${b.active_commands}/${b.max_active_commands} commands`}
        </p>
      ))}
      <TaskBudgetForm summary={summary} />
      <p>
        Execution workspace: <Path value={summary.workspace} />
      </p>
    </>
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
    <article className="task-message task-description">
      <div className="mg">
        <b>task.md</b>
        <span title={file.revision}>{file.revision.slice(7, 15)}</span>
      </div>
      <div className="bd">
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
      <a className="ref" href={value} title={value} target="_blank" rel="noopener noreferrer">
        {value}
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
  }, [count, dep]);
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
// open view is always on the line, in the last place that fits.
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
  const at = list.findIndex((view) => view.path === current);
  const fit = Math.max(1, list.length - over);
  const active = list[at];
  const order =
    active && at >= fit
      ? [...list.slice(0, fit - 1), active, ...list.slice(fit - 1).filter((view) => view !== active)]
      : list;
  const tab = (view: Instrument) => (
    <button
      key={view.path}
      data-fit
      className="btn"
      role="tab"
      aria-current={view.path === current}
      onClick={() => onOpen(view.path)}
      onContextMenu={(event) => menu.view(event, view.path, view.revision, () => onOpen(view.path))}
    >
      {viewTitle(view.path)}
    </button>
  );
  return (
    <div className="tabs instruments">
      <div className="tabs-line" role="tablist" ref={line}>
        <button className="btn" role="tab" aria-current={!current} onClick={() => onOpen(null)}>
          Messages <span className="count">{messages}</span>
        </button>
        <button className="btn" role="tab" aria-current={current === "files"} onClick={() => onOpen("files")}>
          Files
        </button>
        {order.map(tab)}
      </div>
      {over > 0 && (
        <>
          <button className="btn tabs-more" popoverTarget={id} aria-label={`${over} more views`}>
            +{over}
          </button>
          <div popover="auto" id={id} className="tabs-rest" role="menu">
            {order.slice(list.length - over).map((view) => (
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
      {menu.layer}
    </div>
  );
}

// The list the human opened a task from, so Escape on the task returns to it.
let listAt: string | null = null;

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
  ["draft", (task: TaskInfo) => task.status === "draft" && !task.participants.length],
  ["blocked", (task: TaskInfo) => task.status === "blocked"],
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
          Open task
        </button>
        <button role="menuitem" onClick={() => (close(), openTask(true))}>
          Open files
        </button>
        <button role="menuitem" onClick={() => copy(`task:${task.id}`)}>
          Copy reference
        </button>
        <button role="menuitem" onClick={() => copy(new URL(paths.task(task.id), location.href).href)}>
          Copy link
        </button>
        {task.status !== "ready" && (
          <button role="menuitem" disabled={!live} onClick={() => (close(), void setTaskStatus(task, "ready"))}>
            Set ready
          </button>
        )}
        {task.status !== "draft" && (
          <button role="menuitem" disabled={!live} onClick={() => (close(), void setTaskStatus(task, "draft"))}>
            Set draft
          </button>
        )}
        <button role="menuitem" disabled={!live} onClick={() => (close(), setBlocking(true))}>
          {task.status === "blocked" ? "Edit blocker…" : "Set blocked…"}
        </button>
        {task.status !== "closed" && (
          <button role="menuitem" disabled={!live} onClick={() => (close(), setClosing(true))}>
            Close task…
          </button>
        )}
      </div>
      {closing && <TaskCloseDialog task={task} close={() => setClosing(false)} />}
      {blocking && <BlockTaskDialog task={task} close={() => setBlocking(false)} />}
    </>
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
  const viewMenu = useFileMenu();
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
      style={{ paddingLeft: `calc(6px + ${depth} * var(--s4))` }}
      onContextMenu={(event) => {
        if (event.defaultPrevented || (event.target as HTMLElement).closest(".view-link, [popover], dialog")) return;
        const menu = document.getElementById(menuId);
        const button = event.currentTarget.querySelector<HTMLElement>(".t");
        if (!menu || !button) return;
        event.preventDefault();
        showMenu(menu, button, { x: event.clientX, y: event.clientY });
      }}
    >
      <button className="t" title={task.blocked_reason ?? undefined} onFocus={onSelect} onClick={() => openTask()}>
        {task.title}
        {task.blocked_reason && <small className="blocker-tag"> · {task.blocked_reason}</small>}
        {task.quiescent_since && <small className="quiescent-tag"> · quiescent</small>}
      </button>
      <Fits className="task-views">
        {views.map((view) => (
          <button
            key={view.path}
            data-fit
            className="view-link"
            onClick={() => (onSelect(), openView(task.id, view.path))}
            onContextMenu={(event) =>
              viewMenu.view(event, view.path, view.revision, () => (onSelect(), openView(task.id, view.path)))
            }
          >
            {viewTitle(view.path)}
          </button>
        ))}
      </Fits>
      {viewMenu.layer}
      {waits ? <i className="need-dot" /> : <span />}
      <Fits className="on">
        {task.participants.map((p) => (
          <span key={p.name} data-fit data-agent={p.name}>
            <Mark state={state} name={p.name} size="xs" />
          </span>
        ))}
      </Fits>
      <When at={movedAt(state, task)} />
      <TaskContextMenu task={task} id={menuId} openTask={openTask} />
    </div>
  );
}

function EmptyTaskList({ total, shown }: { total: number; shown: boolean }) {
  if (!total) return <p className="empty">No tasks yet</p>;
  if (!shown) return <p className="empty">No match</p>;
  return null;
}

// Every task on one page: in work, ready, draft and blocked, each nested by parent, then the closed ones as one count that opens in
// place. One field filters them all. The selected task and the filter are in the address, so the list returns as it was.
export function TasksPage({ state, needs }: { state: HostState; needs: Need[] }) {
  const params = new URLSearchParams(location.search);
  const [filter, setFilter] = useState(params.get("q") ?? "");
  const [at, setAt] = useState(Number(params.get("at")) || null);
  const [closedOpen, setClosedOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const open = state.tasks.filter((task) => task.status !== "closed");
  const views = useTaskViews(state, closedOpen ? state.tasks : open);
  const viewsOf = (task: TaskInfo) => views.get(task.id) ?? [];
  const tree = useMemo(() => taskTree(state.tasks), [state.tasks]);
  const waiting = new Set(needs.map((need) => need.task));

  function remember(next: { q?: string; at?: number | null }) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(next))
      value ? url.searchParams.set(key, String(value)) : url.searchParams.delete(key);
    history.replaceState(null, "", url.pathname + url.search);
  }
  const select = (id: number) => (setAt(id), remember({ at: id }));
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
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
    if (!step || event.metaKey || event.ctrlKey || event.altKey || (typing(event.target) && event.key.length === 1))
      return;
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
  const shown = groups.some(([, group]) => group.length) || closed.length;

  return (
    <section className="tasks-page" onKeyDown={onKeyDown}>
      <header className="viewhead">
        <div className="titles">
          <h1>Tasks</h1>
        </div>
        <label className="filter">
          <input
            ref={field}
            type="search"
            placeholder="Filter"
            aria-label="Filter tasks"
            value={filter}
            onChange={(event) => (setFilter(event.target.value), remember({ q: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setFilter("");
                remember({ q: "" });
                event.currentTarget.blur();
              }
              if (event.key === "Enter") rows()[0]?.click();
            }}
            autoComplete="off"
            spellCheck={false}
          />
          {!filter && <Kbd of={KEYS.tasks.filter} />}
        </label>
      </header>
      <div className="task-list" ref={list}>
        <EmptyTaskList total={state.tasks.length} shown={Boolean(shown)} />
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
            <button className="fold" aria-expanded={closedOpen} onClick={() => setClosedOpen(!closedOpen)}>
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
