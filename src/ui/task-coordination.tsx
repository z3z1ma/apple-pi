import { useContext, useState, type ReactNode } from "react";
import { clock, operation, type HostState, type TaskSummary } from "./api.ts";
import { TaskBudgetForm } from "./budget.tsx";
import { ask } from "./controls.tsx";
import { indexOf, Live } from "./facts.ts";
import { session } from "./identity.ts";
import { Mark } from "./marks.tsx";
import { Path } from "./path.tsx";
import { go, paths } from "./route.ts";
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
        <h2 className="label">{title}</h2>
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
    <div className="task-coordination">
      <TaskExecution summary={summary} state={state} />
      <TaskResources summary={summary} />
      <TaskClaims summary={summary} />
      <TaskState summary={summary} />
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
            <pre className="coord-value">{JSON.stringify(summary.completion.result, null, 2)}</pre>
          )}
        </Section>
      )}
      <p className="coord-workspace fact-line">
        Execution workspace: <Path value={summary.workspace} />
      </p>
    </div>
  );
}

// Task ownership is recorded at dispatch and may differ from current focus or membership.
// Resolve display names by ID; only the host's execution reading determines which rows belong here.
function ActiveWork({ execution, state }: { execution: TaskSummary["execution"]; state: HostState | undefined }) {
  if (!execution.runs.length && !execution.commands.length) {
    return execution.idle ? null : <p className="coord-note">Consultation in progress</p>;
  }
  const roster = state && indexOf(state).byId;
  const commands = new Map(state?.commands.map((command) => [command.id, command]));
  function owner(id: string) {
    const name = roster?.get(id)?.name;
    return (
      <button className="link coord-owner" onClick={() => go(paths.trajectory(id))}>
        {name && <Mark name={name} id={id} state={state} size="xs" />}
        {name ?? id}
      </button>
    );
  }
  return (
    <details className="coord-active">
      <summary>Active work</summary>
      <ul>
        {execution.runs.map(({ runId, trajectoryId }) => (
          <li key={runId}>
            <span>Run {runId}</span>
            {owner(trajectoryId)}
          </li>
        ))}
        {execution.commands.map(({ id, trajectoryId }) => {
          const command = commands.get(id);
          return (
            <li key={id}>
              <span>Command {id}</span>
              {owner(trajectoryId)}
              {command && <span>{command.state}</span>}
              {command && <code>{command.command}</code>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

const admissionNote = {
  enabled: "Pausing blocks new work but lets active work finish.",
  paused: "New work is paused. Active work can finish.",
  cancelled: "Resume to allow new work. Cancelled runs won’t restart.",
};

function TaskExecution({ summary, state }: { summary: TaskSummary; state: HostState | undefined }) {
  const { execution } = summary;
  return (
    <Section title="Execution">
      <dl className="coord-metrics">
        <Metric label="Admission">
          <span data-admission={execution.mode}>{execution.mode}</span>
        </Metric>
        <Metric label="Active runs">{execution.runs.length}</Metric>
        <Metric label="Active commands">{execution.commands.length}</Metric>
      </dl>
      <ActiveWork execution={execution} state={state} />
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

function Usage({ usage }: { usage: TaskSummary["usage"] }) {
  const [expanded, setExpanded] = useState(false);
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
          {expanded && (
            <>
              {row("Input tokens", "input_tokens")}
              {row("Output tokens", "output_tokens")}
              {row("Cache reads (tokens)", "cache_read_tokens")}
              {row("Cache writes (tokens)", "cache_write_tokens")}
              {row("Runs", "runs")}
              {row("Commands", "commands")}
              {row("Terminals", "terminals")}
            </>
          )}
        </tbody>
      </table>
      <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Show less" : "Tokens, runs and commands"}
      </button>
    </div>
  );
}

function TaskResources({ summary }: { summary: TaskSummary }) {
  const { usage, budgets } = summary;
  return (
    <Section title="Usage & budget" action={session()?.person.role === "owner" && <TaskBudgetForm summary={summary} />}>
      <Usage usage={usage} />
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
    <details>
      <summary>
        <span>
          {value.slice(0, 120)}
          {value.length > 120 && "…"}
        </span>
        <span>Hide value</span>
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
