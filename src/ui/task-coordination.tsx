import { useContext, useState, type ReactNode } from "react";
import { clock, operation, type HostState, type TaskSummary } from "./api.ts";
import { TaskBudgetForm } from "./budget.tsx";
import { ask } from "./controls.tsx";
import { dollars, indexOf, Live } from "./facts.ts";
import { session } from "./identity.ts";
import { Mark } from "./marks.tsx";
import { Path } from "./path.tsx";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import "./task-coordination.css";

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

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

export function Coordination({ summary, state }: { summary: TaskSummary | undefined; state: HostState | undefined }) {
  if (!summary)
    return (
      <p role="status" className="empty">
        Loading execution…
      </p>
    );
  return (
    <div className="task-coordination" key={summary.execution.task}>
      <Consumption usage={summary.usage} />
      <ActiveWork execution={summary.execution} state={state} />
      <div className="coord-limits">
        <Admission summary={summary} />
        <TaskResources summary={summary} />
      </div>
      <div className="coord-log">
        {summary.completion && (
          <Section title="Latest completion">
            <dl className="coord-metrics">
              <Metric label="Outcome">{summary.completion.outcome}</Metric>
              <Metric label="Completed at">
                <time dateTime={summary.completion.completedAt}>
                  {new Date(summary.completion.completedAt).toLocaleString()}
                </time>
              </Metric>
            </dl>
            {summary.completion.result != null && (
              <StateValue value={JSON.stringify(summary.completion.result, null, 2)} />
            )}
          </Section>
        )}
        <TaskClaims summary={summary} />
        <TaskState summary={summary} />
        <p className="coord-workspace fact-line">
          Execution workspace: <Path value={summary.workspace} />
        </p>
      </div>
    </div>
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

function ActiveWork({ execution, state }: { execution: Execution; state: HostState | undefined }) {
  const [all, expand] = useState(false);
  const owners = byOwner(execution);
  if (!owners.length)
    return (
      <Section title="Active work">
        <p className="coord-note">{execution.idle ? "No active runs or commands" : "Consultation in progress"}</p>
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
  enabled: "Pausing blocks new work but lets active work finish.",
  paused: "New work is paused. Active work can finish.",
  cancelled: "Resume to allow new work. Cancelled runs won’t restart.",
};

function Admission({ summary }: { summary: TaskSummary }) {
  const { execution } = summary;
  return (
    <Section title="Admission" action={<span data-admission={execution.mode}>{execution.mode}</span>}>
      {summary.status?.status === "blocked" && <p className="coord-note">Blocking a task doesn’t pause execution.</p>}
      {session()?.person.role === "owner" && <ExecutionControls execution={execution} />}
    </Section>
  );
}

function ExecutionControls({ execution }: { execution: TaskSummary["execution"] }) {
  const live = useContext(Live);
  const [busy, setBusy] = useState(false);
  async function control(action: "pause" | "resume" | "cancel") {
    if (
      action === "cancel" &&
      !(await ask(
        "Cancel task execution?",
        "Stop this task’s runs and commands and block new work. Task status, membership, pending mail and subtasks stay unchanged.",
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
      <p className="coord-note">{admissionNote[execution.mode]} Controls apply to this task only, not its subtasks.</p>
      <div className="coord-actions" aria-busy={busy}>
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
    </>
  );
}

const money = (value: number) => `$${value.toFixed(4)}`;
const count = (value: number) => value.toLocaleString();

const small = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
function Consumption({ usage }: { usage: TaskSummary["usage"] }) {
  const [include, setInclude] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const current = include ? usage.subtree : usage.direct;
  return (
    <section className="coord-consumption task-pulse">
      <header>
        <h2>Usage</h2>
        <div className="task-chart-head" role="group" aria-label="Usage scope">
          <button aria-pressed={!include} onClick={() => setInclude(false)}>
            This task
          </button>
          <button aria-pressed={include} onClick={() => setInclude(true)}>
            With subtasks
          </button>
        </div>
        <button className="link coord-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide details" : "Compare totals"}
        </button>
      </header>
      <div className="coord-totals">
        <dl className="task-readings">
          <Metric label="Recorded cost">
            {current.usd >= 100000 ? `$${small.format(current.usd)}` : dollars(current.usd)}
          </Metric>
          <Metric label="Responses">
            {current.responses >= 1000000 ? small.format(current.responses) : count(current.responses)}
          </Metric>
        </dl>
        <TokenMix value={current} />
      </div>
      {current.unknown_cost > 0 && <p>Responses without recorded cost: {count(current.unknown_cost)}</p>}
      {expanded && <Usage usage={usage} />}
    </section>
  );
}

function TokenMix({ value }: { value: TaskSummary["usage"]["direct"] }) {
  const parts = [
    ["Input", value.input_tokens],
    ["Cache writes", value.cache_write_tokens],
    ["Cache reads", value.cache_read_tokens],
    ["Output", value.output_tokens],
  ] as const;
  const total = parts.reduce((sum, [, amount]) => sum + amount, 0);
  if (!total) return <p className="coord-note">No token usage recorded</p>;
  return (
    <div className="task-token">
      <span>{count(total)} tokens</span>
      <div className="task-token-bar" aria-hidden="true">
        {parts.map(([label, amount]) => (
          <i key={label} style={{ flex: amount }} />
        ))}
      </div>
      <dl>
        {parts.map(([label, amount]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd title={count(amount)}>{small.format(amount)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Usage({ usage }: { usage: TaskSummary["usage"] }) {
  function row(label: string, field: keyof typeof usage.direct, format = count) {
    return (
      <tr>
        <th scope="row">{label}</th>
        <td>{format(usage.direct[field])}</td>
        <td>{format(usage.subtree[field])}</td>
      </tr>
    );
  }
  return (
    <div className="coord-usage">
      <table aria-label="Task usage">
        <thead>
          <tr>
            <th scope="col">Resource</th>
            <th scope="col">This task</th>
            <th scope="col">With subtasks</th>
          </tr>
        </thead>
        <tbody>
          {row("Cost", "usd", money)}
          {row("Responses", "responses")}
          {usage.subtree.unknown_cost > 0 && row("Without recorded cost", "unknown_cost")}
          {row("Input tokens", "input_tokens")}
          {row("Output tokens", "output_tokens")}
          {row("Cache reads (tokens)", "cache_read_tokens")}
          {row("Cache writes (tokens)", "cache_write_tokens")}
          {row("Runs", "runs")}
          {row("Commands", "commands")}
          {row("Terminals", "terminals")}
        </tbody>
      </table>
    </div>
  );
}

function TaskResources({ summary }: { summary: TaskSummary }) {
  const { budgets } = summary;
  return (
    <Section title="Budget" action={session()?.person.role === "owner" && <TaskBudgetForm summary={summary} />}>
      {budgets.length ? (
        <p className="coord-note">
          Cost and response targets are advisory. Run and command caps are enforced across each budget’s subtree.
        </p>
      ) : (
        <p className="empty">No budget limits</p>
      )}
      {budgets.map((b) => (
        <BudgetReading key={b.task_id} budget={b} own={b.task_id === summary.execution.task} />
      ))}
    </Section>
  );
}

function BudgetReading({ budget: b, own }: { budget: TaskSummary["budgets"][number]; own: boolean }) {
  function reading(label: string, value: number, limit: number | null, format = count) {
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
            {difference === 0 ? "Reached" : `${format(difference)} ${reached ? "over" : "left"}`}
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
        {own ? "Own" : "Shared"} budget ·{" "}
        <button className="link" onClick={() => go(paths.task(b.task_id))}>
          task {b.task_id}
          {!own && ` · ${b.title}`}
        </button>
      </h3>
      <dl>
        {reading("Cost target", b.spent, b.usd, money)}
        {reading("Response target", b.completed, b.responses)}
        {reading("Concurrent run cap", b.active_runs, b.max_concurrent_runs)}
        {reading("Outstanding command cap", b.active_commands, b.max_active_commands)}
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
      {!rows.length && <p className="empty">{filter ? "No matching keys" : "No state recorded"}</p>}
      <dl className="coord-state">
        {rows.map((row) => (
          <div key={row.key}>
            <dt>
              {row.key} <span className="count">r{row.revision}</span>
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
      {!summary.claims.length && <p className="empty">No active claims</p>}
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
