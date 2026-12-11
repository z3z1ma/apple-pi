import { useContext, useState, type ReactNode } from "react";
import { clock, operation, type TaskSummary } from "./api.ts";
import { TaskBudgetForm } from "./budget.tsx";
import { ask } from "./controls.tsx";
import { Live } from "./facts.ts";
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

export function Coordination({ summary }: { summary: TaskSummary | undefined }) {
  if (!summary) return <p className="empty">Reading coordination…</p>;
  return (
    <div className="task-coordination">
      <TaskExecution summary={summary} />
      <TaskResources summary={summary} />
      <TaskState summary={summary} />
      <TaskClaims summary={summary} />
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

function TaskExecution({ summary }: { summary: TaskSummary }) {
  const live = useContext(Live);
  const { execution } = summary;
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
    <Section title="Execution">
      <dl className="coord-metrics">
        <Metric label="Admission">{execution.mode}</Metric>
        <Metric label="Active runs">{execution.runs.length}</Metric>
        <Metric label="Active commands">{execution.commands.length}</Metric>
      </dl>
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
    </Section>
  );
}

function TaskResources({ summary }: { summary: TaskSummary }) {
  const { usage, budgets } = summary;
  return (
    <Section title="Usage & budget" action={<TaskBudgetForm summary={summary} />}>
      <dl className="coord-metrics">
        <Metric label="Direct cost">${usage.direct.usd.toFixed(4)}</Metric>
        <Metric label="Subtree cost">${usage.subtree.usd.toFixed(4)}</Metric>
        <Metric label="Subtree responses">{usage.subtree.responses}</Metric>
      </dl>
      {usage.subtree.unknown_cost > 0 && (
        <p className="fact-line">{usage.subtree.unknown_cost} responses without recorded cost</p>
      )}
      {budgets.map((b) => (
        <BudgetReading key={b.task_id} budget={b} own={b.task_id === summary.execution.task} />
      ))}
      {!budgets.length && <p className="empty">No budget limits</p>}
    </Section>
  );
}

function BudgetReading({ budget: b, own }: { budget: TaskSummary["budgets"][number]; own: boolean }) {
  const rows = [
    { label: "USD", value: b.spent, limit: b.usd, unit: "$" },
    { label: "Responses", value: b.completed, limit: b.responses, suffix: " responses" },
    { label: "Concurrent runs", value: b.active_runs, limit: b.max_concurrent_runs, suffix: " runs" },
    { label: "Outstanding commands", value: b.active_commands, limit: b.max_active_commands, suffix: " commands" },
  ].filter((row) => row.limit != null);
  return (
    <div className="coord-budget">
      <h3>
        {own ? "Own" : "Shared"} budget ·{" "}
        <button className="link" onClick={() => go(paths.task(b.task_id))}>
          task {b.task_id}
        </button>
      </h3>
      <dl>
        {rows.map(({ label, value, limit, unit = "", suffix = "" }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {unit}
              {unit ? value.toFixed(4) : value}/{unit}
              {unit ? limit!.toFixed(4) : limit}
              {suffix}
              {limit != null && limit > 0 && (
                <span className="coord-meter" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, (100 * value) / limit)}%` }} />
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function TaskState({ summary }: { summary: TaskSummary }) {
  return (
    <Section title="State" action={<span className="count">{summary.state.length}</span>}>
      {!summary.state.length && <p className="empty">No state recorded</p>}
      <dl className="coord-state">
        {summary.state.map((row) => (
          <div key={row.key}>
            <dt>
              {row.key} <span className="count">r{row.revision}</span>
            </dt>
            <dd>
              <pre className="coord-value">{row.value}</pre>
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
