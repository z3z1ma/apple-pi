import { agentBudgets } from "../changes.ts";
import {
  useContext,
  useId,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { budgetText, type BudgetReading } from "../budgets.ts";
import { changeBudget, showRefusal, type BudgetChange, type HostState, type TrajectoryInfo } from "./api.ts";
import { busy, Live } from "./facts.ts";

// Closing a popover or switching records must not unlock a pending write.
// Like the editor itself, this guard lives in one workspace document.
const pending = new Set<string>();
const watchers = new Set<() => void>();
function subscribe(listener: () => void) {
  watchers.add(listener);
  return () => void watchers.delete(listener);
}
export function useBudgetWrite(subject: string) {
  const saving = useSyncExternalStore(subscribe, () => pending.has(subject));
  async function save(form: HTMLFormElement, change: BudgetChange) {
    if (pending.has(subject)) return;
    pending.add(subject);
    watchers.forEach((notify) => notify());
    try {
      await saveBudget(form, change);
    } finally {
      pending.delete(subject);
      watchers.forEach((notify) => notify());
    }
  }
  return { saving, save };
}

// Keep a refusal on the exact form that sent the request. Never close a
// newer editor if the user has already moved on while the write was pending.
async function saveBudget(form: HTMLFormElement, change: BudgetChange) {
  const scope =
    "total" in change
      ? "Bash capacity"
      : "task" in change
        ? `Task ${change.task} budget`
        : `${change.agent.name} budget`;
  const receipt = await busy(form, changeBudget(change)).catch(() => null);
  if (!receipt) return showRefusal(`Couldn’t confirm ${scope}. Check the current value before retrying.`, form);
  if (receipt.error !== undefined) return showRefusal(`${scope}: ${receipt.error}`, form);
  showRefusal("", form);
  form.closest<HTMLElement>(":popover-open")?.hidePopover();
}

type Dimension = "usd" | "responses";
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
const amount = (dimension: Dimension, value: number) => `${dimension === "usd" ? "$" : ""}${compact.format(value)}`;
const exact = (dimension: Dimension, value: number) => (dimension === "usd" ? `$${value.toFixed(4)}` : String(value));
const maximum = (dimension: Dimension) => (dimension === "usd" ? Number.MAX_VALUE : Number.MAX_SAFE_INTEGER);

// Keep the scale stable while moving the slider. Extend it when an exact value is typed above the scale.
function ceiling(dimension: Dimension, value: number) {
  const base = dimension === "usd" ? 10 : 100;
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(base, value))));
  const nice = ([1, 2, 5, 10].find((n) => magnitude * n >= value) ?? 10) * magnitude;
  return Math.min(maximum(dimension), Math.max(base, nice));
}

function UsageBar({ dimension, used, target }: { dimension: Dimension; used: number; target: number }) {
  const fraction = target === 0 ? Number(used > 0) : Math.min(1, used / target);
  return (
    <div className="budget-usage">
      <div className="budget-usage-label">
        <span>{dimension === "usd" ? "Cost" : "Responses"}</span>
        <span>
          {exact(dimension, used)} / {exact(dimension, target)}
        </span>
      </div>
      <div
        className="budget-usage-track"
        aria-hidden="true"
        style={{ "--usage": `${fraction * 100}%` } as CSSProperties}
      />
      <span className="budget-remaining">
        {exact(dimension, Math.abs(target - used))} {used > target ? "over target" : "left"}
      </span>
    </div>
  );
}

function ScopeGauge({ reading, own }: { reading: BudgetReading; own: boolean }) {
  return (
    <section className="budget-scope" title={budgetText(reading)}>
      <div className="budget-scope-head">
        <b>{reading.name} subtree</b>
        <span className="label">{own ? "Own" : "Shared"}</span>
      </div>
      {reading.usd !== null && <UsageBar dimension="usd" used={reading.spent} target={reading.usd} />}
      {reading.responses !== null && (
        <UsageBar dimension="responses" used={reading.completed} target={reading.responses} />
      )}
      <span className="budget-remaining">
        {reading.in_flight} in flight{reading.unknown ? ` · ${reading.unknown} responses without recorded cost` : ""}
      </span>
    </section>
  );
}

function DialActions({
  dimension,
  max,
  draft,
  setMax,
  clear,
}: {
  dimension: Dimension;
  max: number;
  draft: string;
  setMax: (value: number) => void;
  clear: () => void;
}) {
  const usd = dimension === "usd";
  const value = Number(draft);
  return (
    <div className="budget-dial-actions">
      <div className="budget-zoom" aria-label="Dial scale">
        <button
          type="button"
          className="btn small"
          aria-label={`Narrow ${usd ? "USD" : "response"} dial range`}
          disabled={max / 10 < (usd ? 1 : 10) || value > max / 10}
          onClick={() => setMax(max / 10)}
        >
          ÷10
        </button>
        <button
          type="button"
          className="btn small"
          aria-label={`Widen ${usd ? "USD" : "response"} dial range`}
          disabled={max >= maximum(dimension)}
          onClick={() => setMax(Math.min(maximum(dimension), max * 10))}
        >
          ×10
        </button>
      </div>
      <button type="button" className="link budget-unlimited" onClick={clear} disabled={draft === ""}>
        {usd ? "Unlimited USD" : "Unlimited responses"}
      </button>
    </div>
  );
}

function BudgetDial({ dimension, initial }: { dimension: Dimension; initial: number | null }) {
  const [draft, setDraft] = useState(initial === null ? "" : String(initial));
  const [max, setMax] = useState(() => ceiling(dimension, initial ?? 0));
  const usd = dimension === "usd";
  const value = Number(draft);
  const rangeValue = Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : 0;
  // A fixed number of steps gives a useful slider even for large targets; the number field retains exact precision.
  const step = Math.max(usd ? 0.01 : 1, max / 100);
  function exactChange(next: string) {
    setDraft(next);
    const n = Number(next);
    if (Number.isFinite(n) && n > max) setMax(ceiling(dimension, n));
  }
  return (
    <div className="budget-dial">
      <label>
        {usd ? "Own subtree USD target" : "Own subtree response target"}
        <input
          type="number"
          min="0"
          step={usd ? "any" : "1"}
          max={usd ? undefined : Number.MAX_SAFE_INTEGER}
          name={dimension}
          value={draft}
          placeholder="Unlimited"
          onChange={(event) => exactChange(event.target.value)}
        />
      </label>
      <div className="budget-dial-track" data-unlimited={draft === ""}>
        <input
          className="budget-slider"
          type="range"
          min={0}
          max={max}
          step={usd ? step : Math.ceil(step)}
          value={rangeValue}
          aria-label={usd ? "USD target dial" : "Response target dial"}
          aria-valuetext={draft === "" ? "Unlimited" : amount(dimension, value)}
          style={{ "--target": `${(rangeValue / max) * 100}%` } as CSSProperties}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="budget-scale" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
            <span key={fraction}>{amount(dimension, max * fraction)}</span>
          ))}
        </div>
      </div>
      <DialActions dimension={dimension} max={max} draft={draft} setMax={setMax} clear={() => setDraft("")} />
    </div>
  );
}

// Task budgets include enforceable admission limits, unlike per-trajectory advisory targets.
const taskDimensions = [
  ["usd", "USD target"],
  ["responses", "Response target"],
  ["max_concurrent_runs", "Concurrent run cap"],
  ["max_active_commands", "Outstanding command cap"],
] as const;

function readTargets(form: HTMLFormElement) {
  const data = new FormData(form);
  return Object.fromEntries(
    taskDimensions.flatMap(([key]) => {
      const value = data.get(key);
      return typeof value === "string" && value !== "" ? [[key, Number(value)]] : [];
    }),
  );
}

function BudgetEditor({
  subject,
  target,
  values,
  label,
  children,
}: {
  subject: string;
  target: { agent: { id: string; name: string } } | { task: number };
  values: string;
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  const live = useContext(Live);
  const [opening, setOpening] = useState({ values, revision: 0 });
  const { saving, save } = useBudgetWrite(subject);
  const reset = () => setOpening((old) => ({ values, revision: old.revision + 1 }));
  const changed = values !== opening.values;
  const disabled = saving || !live || changed;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const form = event.currentTarget;
    await save(form, { ...target, budget: readTargets(form) });
  }
  return (
    <>
      <button className={"task" in target ? "btn small" : "link"} popoverTarget={id} disabled={!live}>
        {label}
      </button>
      <div
        popover="auto"
        id={id}
        className="budget-picker"
        onBeforeToggle={(event) => {
          if (event.newState === "open") reset();
        }}
      >
        <form className="form" data-budget={subject} key={opening.revision} onSubmit={submit}>
          {children}
          <BudgetStatus live={live} saving={saving} changed={changed} reset={reset} />
          <div className="refusals" />
          <div className="row">
            <button className="btn primary" disabled={disabled}>
              {"task" in target ? "Save task budget" : "Set budget"}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

function BudgetStatus({
  live,
  saving,
  changed,
  reset,
}: {
  live: boolean;
  saving: boolean;
  changed: boolean;
  reset: () => void;
}) {
  if (!live) return <p role="status">Disconnected. Changes are unavailable until reconnected.</p>;
  if (saving) return <p role="status">Saving budget…</p>;
  if (!changed) return null;
  return (
    <p role="status">
      This budget changed while you were editing.{" "}
      <button className="link" type="button" onClick={reset}>
        Reset to current values
      </button>
    </p>
  );
}

export function BudgetForm({ info, state }: { info: TrajectoryInfo; state: HostState }) {
  const budgets = agentBudgets(state, info);
  const own = budgets.find((b) => b.trajectory_id === info.id);
  return (
    <BudgetEditor
      key={info.id}
      subject={`agent:${info.id}`}
      target={{ agent: { id: info.id, name: info.name } }}
      label={budgets.length ? "Advisory budget" : "Set budget"}
      values={`${own?.usd}:${own?.responses}`}
    >
      <h2>
        Budget <span className="label">Advisory only</span>
      </h2>
      {budgets.length > 0 && (
        <div className="budget-scopes">
          {budgets.map((b) => (
            <ScopeGauge key={b.trajectory_id} reading={b} own={b.trajectory_id === info.id} />
          ))}
        </div>
      )}
      <span className="label">Shared headroom, not reserved or enforced</span>
      <BudgetDial dimension="usd" initial={own?.usd ?? null} />
      <BudgetDial dimension="responses" initial={own?.responses ?? null} />
    </BudgetEditor>
  );
}

export function TaskBudgetForm({ summary }: { summary: import("./api.ts").TaskSummary }) {
  const task = summary.execution.task;
  const own = summary.budgets.find((b) => b.task_id === task);
  const initial = taskDimensions.map(([key]) => own?.[key] ?? "");
  return (
    <BudgetEditor
      key={task}
      subject={`task:${task}`}
      target={{ task }}
      label={own ? "Edit budget" : "Set budget"}
      values={initial.join(":")}
    >
      <h2>Budget · Task {task}</h2>
      <p className="label">
        Applies to this task and its subtasks. Targets are advisory. A cap of zero blocks new work of that type. Leave a
        field blank to remove only this task’s limit. Shared limits still apply.
      </p>
      {taskDimensions.map(([key, label], i) => (
        <label key={key}>
          {label}
          <input
            name={key}
            type="number"
            min={0}
            step={key === "usd" ? "any" : 1}
            max={maximum(key === "usd" ? "usd" : "responses")}
            defaultValue={initial[i]}
          />
        </label>
      ))}
    </BudgetEditor>
  );
}
