import { useContext, useState, type ReactNode } from "react";
import { clock, operation, showRefusal, type HostState, type TaskInfo, type TaskSummary } from "./api.ts";
import { TaskBudgetForm } from "./budget.tsx";
import { ask } from "./controls.tsx";
import { useRowFacts } from "./rail-facts.tsx";
import { focusOf, indexOf, Live } from "./facts.ts";
import { localOwner, session } from "./identity.ts";
import { Workspace } from "./views/host.tsx";
import { Mark } from "./marks.tsx";
import { Path } from "./path.tsx";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import "./task-coordination.css";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="coord-section">
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function TaskRecords({ summary }: { summary: TaskSummary }) {
  return (
    <section className="coord-log" aria-label="Coordination">
      {summary.claims.length > 0 && <TaskClaims summary={summary} />}
      {summary.state.length > 0 && <TaskState summary={summary} />}
      <p className="coord-workspace fact-line">
        Execution workspace: <Path value={summary.workspace} />
      </p>
    </section>
  );
}

// Only the host's execution reading establishes work on this task. Membership and
// agent activity can both change after dispatch, even before a run finishes.
type Execution = TaskSummary["execution"];
type Participant = TaskInfo["participants"][number];
type Person = { id: string; member?: Participant; runs: string[]; commands: number[] };
function people(task: TaskInfo, execution: Execution | undefined) {
  const rows = new Map<string, Person>();
  function person(id: string): Person {
    const row = rows.get(id) ?? { id, runs: [], commands: [] };
    rows.set(id, row);
    return row;
  }
  for (const run of execution?.runs ?? []) person(run.trajectoryId).runs.push(run.runId);
  for (const command of execution?.commands ?? []) person(command.trajectoryId).commands.push(command.id);
  for (const member of task.participants) person(member.id).member = member;
  return [...rows.values()];
}

function WorkCounts({ execution }: { execution: Execution | undefined }) {
  const live = useContext(Live);
  if (!live) return <span className="coord-counts">Last known</span>;
  if (!execution) return null;
  const runs = execution.runs.length;
  const commands = execution.commands.length;
  if (execution.idle) return <span className="coord-counts">No active work</span>;
  if (!runs && !commands) return <span className="coord-counts">Consultation in progress</span>;
  return (
    <span className="coord-counts" data-active>
      {[
        runs && `${runs} ${runs === 1 ? "run" : "runs"}`,
        commands && `${commands} ${commands === 1 ? "command" : "commands"}`,
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

function Relationship({ member, state }: { member: Participant | undefined; state: HostState | undefined }) {
  if (!member) return "Not joined";
  if (member.focused) return "Focused here";
  const focus = state && focusOf(state, member.name);
  return focus ? <span title={focus.title}>Joined · focused on #{focus.id}</span> : "Joined · not focused here";
}

type Commands = Map<number, HostState["commands"][number]>;
function CommandDetails({ ids, commands }: { ids: number[]; commands: Commands }) {
  if (!ids.length) return null;
  return (
    <details className="coord-commands">
      <summary>{ids.length === 1 ? `Command ${ids[0]}` : `${ids.length} commands`}</summary>
      {ids.map((id) => {
        const command = commands.get(id);
        return (
          <div className="coord-command" key={id}>
            {ids.length > 1 && `Command ${id} · `}
            {command ? (
              <>
                {command.state} · <When at={command.started_at ?? command.queued_at} />
                <pre className="coord-value">{command.command}</pre>
              </>
            ) : (
              "Details unavailable"
            )}
          </div>
        );
      })}
    </details>
  );
}

function Purpose({ person, row }: { person: HostState["trajectories"][number] | undefined; row: Person }) {
  if (!person || (!row.runs.length && !row.commands.length)) return null;
  const inference = person.state === "running" && person.inference?.stop_reason === null ? person.inference : null;
  return (
    <>
      {person.purpose && (
        <p className="coord-purpose" title={person.purpose}>
          {person.purpose}
        </p>
      )}
      {row.runs.length > 0 && inference && (
        <p className="coord-inference">
          {inference.model} · <When at={inference.created_at} />
        </p>
      )}
    </>
  );
}

function RunLabel({ row, running }: { row: Person; running: boolean }) {
  if (row.runs.length) return <span className="coord-run">Run {row.runs.join(", ")}</span>;
  if (row.commands.length) return <span className="coord-run">Command only</span>;
  if (running)
    return (
      <span className="coord-run" data-away>
        No run here
      </span>
    );
  return null;
}

function useAgentInfo({ id, member }: Person, state: HostState | undefined) {
  const person = state && indexOf(state).byId.get(id);
  const name = (person ?? member)?.name ?? id;
  const agent = useRowFacts(state, person, false)?.doing;
  if (!agent) return { person, name };
  const status = agent.needs && person?.state === "running" ? `${agent.word} · needs you` : agent.word;
  return { person, name, agent, status };
}

function PersonRow({
  row,
  state,
  commands,
  known,
}: {
  row: Person;
  state: HostState | undefined;
  commands: Commands;
  known: boolean;
}) {
  const { id, member } = row;
  const { person, name, agent, status } = useAgentInfo(row, state);
  const live = useContext(Live);
  return (
    <li>
      <button className="coord-owner" onClick={() => go(paths.trajectory(id))}>
        <Mark
          name={name}
          id={id}
          state={state}
          ring={live && agent ? agent.ring : null}
          needs={agent?.needs ?? false}
        />
        <bdi title={name}>{name}</bdi>
        {known && <RunLabel row={row} running={person?.state === "running"} />}
        <span className="coord-relation">
          <Relationship member={member} state={state} />
          {agent && <span title={`Agent activity: ${agent.words}`}> · {status}</span>}
        </span>
      </button>
      <Purpose person={person} row={row} />
      <CommandDetails ids={row.commands} commands={commands} />
    </li>
  );
}

export function TaskPeople({
  task,
  summary,
  state,
}: {
  task: TaskInfo;
  summary: TaskSummary | undefined;
  state: HostState | undefined;
}) {
  const [all, expand] = useState(false);
  const execution = summary?.execution;
  const rows = people(task, execution);
  if (!rows.length && (!execution || execution.idle)) return null;
  const commands = new Map(state?.commands.map((command) => [command.id, command]));
  return (
    <Section
      title="People"
      action={
        <>
          <span className="count">{task.participants.length} joined</span>
          <WorkCounts execution={execution} />
        </>
      }
    >
      {rows.length > 0 && (
        <ul className="coord-people" data-expanded={all}>
          {rows.slice(0, all ? rows.length : 5).map((row) => (
            <PersonRow key={row.id} row={row} state={state} commands={commands} known={!!execution} />
          ))}
        </ul>
      )}
      {rows.length > 2 && (
        <button
          className="link coord-more"
          data-compact={rows.length <= 5}
          aria-expanded={all}
          onClick={() => expand(!all)}
        >
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </Section>
  );
}

const admissionNote = {
  enabled: "Pausing lets active work finish.",
  paused: "Active work can finish. Resume to admit new work.",
  cancelled: "Resuming won’t restart cancelled runs.",
};

export function TaskControls({ summary }: { summary: TaskSummary }) {
  const { execution, budgets } = summary;
  const owner = session()?.person.role === "owner";
  return (
    <section className="coord-limits" aria-label="Task controls and budget" tabIndex={-1}>
      <div className="coord-bar">
        <div>
          <h2 data-admission={execution.mode}>Admission {execution.mode}</h2>
          {execution.mode !== "enabled" && <span>{admissionNote[execution.mode]}</span>}
          {budgets.length === 0 && execution.mode === "enabled" && <span>No budget limits</span>}
          {summary.status?.status === "blocked" && <p>Blocking the task doesn’t pause execution.</p>}
        </div>
        {owner && (
          <div className="coord-actions">
            <TaskBudgetForm summary={summary} />
            <ExecutionControls execution={execution} />
          </div>
        )}
      </div>
      {budgets.map((b) => (
        <BudgetReading key={b.task_id} budget={b} own={b.task_id === execution.task} />
      ))}
    </section>
  );
}

function ExecutionControls({ execution }: { execution: TaskSummary["execution"] }) {
  const live = useContext(Live);
  const [busy, setBusy] = useState(false);
  async function control(action: "pause" | "resume" | "cancel") {
    if (
      action === "cancel" &&
      !(await ask(
        `Cancel execution for task ${execution.task}?`,
        "Stop this task’s runs and commands and block new work. Task status, membership, pending mail and subtasks stay unchanged.",
        "Cancel execution",
      ))
    )
      return;
    setBusy(true);
    try {
      await operation("task_control", { task: execution.task, action });
    } catch {
      showRefusal("Couldn’t confirm the change. Check task admission before trying again.");
    } finally {
      setBusy(false);
    }
  }
  const enabled = execution.mode === "enabled";
  return (
    <>
      <button
        className="btn small"
        disabled={!live || busy}
        onClick={() => void control(enabled ? "pause" : "resume")}
        title={`${admissionNote[execution.mode]} Applies to this task only.`}
      >
        {enabled ? "Pause admission" : "Resume admission"}
      </button>
      {execution.mode !== "cancelled" && (
        <button className="btn small coord-cancel" disabled={!live || busy} onClick={() => void control("cancel")}>
          Cancel execution
        </button>
      )}
    </>
  );
}

const money = (value: number) => `$${value.toFixed(4)}`;
const count = (value: number) => value.toLocaleString();

function BudgetReading({ budget: b, own }: { budget: TaskSummary["budgets"][number]; own: boolean }) {
  function reading(label: string, value: number, limit: number | null, blocked?: string, format = count) {
    if (limit === null) return null;
    const reached = value >= limit;
    const difference = Math.abs(value - limit);
    return (
      <div data-reached={reached || undefined}>
        <dt>{label}</dt>
        <dd>
          <span>
            {format(value)} / {format(limit)}
          </span>
          <span className="coord-remaining">
            {reached && blocked
              ? blocked
              : difference === 0
                ? "Reached"
                : `${format(difference)} ${reached ? "over" : "left"}`}
          </span>
          {limit > 0 && (
            <span className="coord-meter" aria-hidden="true">
              <span style={{ width: `${Math.min(100, (100 * value) / limit)}%` }} />
            </span>
          )}
        </dd>
      </div>
    );
  }
  return (
    <div className="coord-budget">
      <h3>
        {own ? (
          "This task and subtasks"
        ) : (
          <>
            Shared with{" "}
            <button className="link" onClick={() => go(paths.task(b.task_id))}>
              #{b.task_id} · {b.title}
            </button>{" "}
            and its subtasks
          </>
        )}
      </h3>
      <dl>
        {reading("Cost · advisory", b.spent, b.usd, undefined, money)}
        {reading("Responses · advisory", b.completed, b.responses)}
        {reading("Concurrent run cap", b.active_runs, b.max_concurrent_runs, "New runs blocked")}
        {reading("Outstanding command cap", b.active_commands, b.max_active_commands, "New commands blocked")}
      </dl>
      {b.usd !== null && b.unknown > 0 && (
        <p className="coord-note">Responses without recorded cost: {count(b.unknown)}</p>
      )}
    </div>
  );
}

function StateValue({ value }: { value: string }) {
  const content = <pre className="coord-value">{value}</pre>;
  if (value.length <= 120 && !value.includes("\n")) return content;
  return (
    <details className="coord-preview">
      <summary>
        <span>
          {value.slice(0, 120)}
          {value.length > 120 && "…"}
        </span>
        <span>Show less</span>
      </summary>
      {content}
    </details>
  );
}

function TaskState({ summary }: { summary: TaskSummary }) {
  const { open } = useContext(Workspace);
  const owner = localOwner();
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const rows = query ? summary.state.filter(({ key }) => key.toLowerCase().includes(query)) : summary.state;
  const action = (
    <>
      <span className="count">
        {filter && `${rows.length} / `}
        {summary.state.length}
      </span>
      {(summary.state.length > 8 || filter) && (
        <input
          type="text"
          aria-label="Filter state keys"
          placeholder="Filter keys…"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      )}
    </>
  );
  return (
    <Section title="State" action={action}>
      {!rows.length && <p className="empty">No matching keys</p>}
      <dl className="coord-state">
        {rows.map((row) => (
          <div key={row.key}>
            <dt>
              {row.key}{" "}
              {owner ? (
                <button
                  className="link"
                  title={row.ref}
                  aria-label={`Inspect ${row.key} revision ${row.revision}`}
                  onClick={() => open(row.ref)}
                >
                  r{row.revision}
                </button>
              ) : (
                <span className="count">r{row.revision}</span>
              )}
            </dt>
            <dd>
              <StateValue value={row.value} />
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function TaskClaims({ summary }: { summary: TaskSummary }) {
  return (
    <Section title="Claims" action={<span className="count">{summary.claims.length}</span>}>
      <ul className="coord-claims">
        {summary.claims.map((claim) => (
          <li key={claim.id}>
            <code>{claim.resource}</code>
            <span>
              {claim.mode} · claimed by {claim.owner}
              {claim.expires_at && ` · expires ${clock(claim.expires_at)}`}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
