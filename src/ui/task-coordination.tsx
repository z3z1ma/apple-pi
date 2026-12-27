import { useContext, useState, type ReactNode } from "react";
import { clock, operation, showRefusal, type HostState, type TaskSummary } from "./api.ts";
import { TaskBudgetForm } from "./budget.tsx";
import { ask } from "./controls.tsx";
import { indexOf, Live } from "./facts.ts";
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

// Task ownership is recorded at dispatch and may differ from current focus or membership.
// Resolve display names by ID; only the host's execution reading determines which rows belong here.
type Execution = TaskSummary["execution"];
type Work = { runs: string[]; commands: number[] };
function byOwner(execution: Execution) {
  const owners = new Map<string, Work>();
  function work(id: string) {
    const row = owners.get(id) ?? { runs: [], commands: [] };
    owners.set(id, row);
    return row;
  }
  for (const run of execution.runs) work(run.trajectoryId).runs.push(run.runId);
  for (const command of execution.commands) work(command.trajectoryId).commands.push(command.id);
  return [...owners];
}

function CommandLine({ id, command }: { id: number; command: HostState["commands"][number] | undefined }) {
  return (
    <div className="coord-command">
      <div>
        Command {id}
        {command && (
          <>
            {" "}
            · {command.state} · <When at={command.started_at ?? command.queued_at} />
          </>
        )}
      </div>
      {command && <StateValue value={command.command} />}
    </div>
  );
}

// The roster is live; unlike usage it describes the agent, not the cost or duration of a particular run.
function AgentInference({ person }: { person: HostState["trajectories"][number] | undefined }) {
  if (person?.state !== "running" || person.inference?.stop_reason !== null) return null;
  const inference = person.inference;
  return (
    <p className="coord-inference">
      Inferring · {inference.model} · <When at={inference.created_at} />
    </p>
  );
}

function WorkCounts({ execution }: { execution: Execution }) {
  return (
    <span className="coord-counts">
      {execution.runs.length} {execution.runs.length === 1 ? "run" : "runs"} · {execution.commands.length}{" "}
      {execution.commands.length === 1 ? "command" : "commands"}
    </span>
  );
}

export function ActiveWork({ execution, state }: { execution: Execution; state: HostState | undefined }) {
  const [all, expand] = useState(false);
  const owners = byOwner(execution);
  if (execution.idle) return null;
  if (!owners.length)
    return (
      <Section title="Active work">
        <p className="coord-note">Consultation in progress</p>
      </Section>
    );
  const roster = state && indexOf(state).byId;
  const commands = new Map(state?.commands.map((command) => [command.id, command]));
  return (
    <Section title="Active work" action={<WorkCounts execution={execution} />}>
      <ul className="coord-active">
        {owners.slice(0, all ? owners.length : 5).map(([id, work]) => {
          const person = roster?.get(id);
          const name = person?.name ?? id;
          return (
            <li key={id}>
              <button className="coord-owner" onClick={() => go(paths.trajectory(id))}>
                <Mark name={name} id={id} state={state} />
                <bdi title={name}>{name}</bdi>
                <span>{work.runs.length ? `Run ${work.runs.join(", ")}` : "Command only"}</span>
              </button>
              {person?.purpose && (
                <p className="coord-purpose" title={person.purpose}>
                  {person.purpose}
                </p>
              )}
              {work.runs.length > 0 && <AgentInference person={person} />}
              {work.commands.slice(0, all ? work.commands.length : 2).map((command) => (
                <CommandLine key={command} id={command} command={commands.get(command)} />
              ))}
            </li>
          );
        })}
      </ul>
      {(owners.length > 5 || owners.some(([, work]) => work.commands.length > 2)) && (
        <button className="link coord-more" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? "Show fewer" : "Show all active work"}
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
