import { useContext, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { budgetText, type BudgetReading } from "../budgets.ts";
import { operation, type TrajectoryInfo } from "./api.ts";
import { busy, Live } from "./facts.ts";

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

export function BudgetForm({ info }: { info: TrajectoryInfo }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const own = info.budgets.find((b) => b.trajectory_id === info.id);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!live || saving) return;
    const form = event.currentTarget;
    const value = (key: Dimension) => (form.elements.namedItem(key) as HTMLInputElement).value;
    const budget = {
      ...(value("usd") !== "" && { usd: Number(value("usd")) }),
      ...(value("responses") !== "" && { responses: Number(value("responses")) }),
    };
    setSaving(true);
    try {
      if (await busy(form, operation("budget", { name: info.name, budget }))) ref.current?.hidePopover();
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <button className="link" popoverTarget={id} disabled={!live}>
        {info.budgets.length ? "Advisory budget" : "Set budget"}
      </button>
      <div
        popover="auto"
        id={id}
        className="budget-picker"
        ref={ref}
        onBeforeToggle={(event) => {
          if (event.newState === "open") setRevision((n) => n + 1);
        }}
      >
        <form className="form" onSubmit={submit} key={`${info.id}:${own?.usd}:${own?.responses}:${revision}`}>
          <h2>
            Budget <span className="label">Advisory only</span>
          </h2>
          {info.budgets.length > 0 && (
            <div className="budget-scopes">
              {info.budgets.map((b) => (
                <ScopeGauge key={b.trajectory_id} reading={b} own={b.trajectory_id === info.id} />
              ))}
            </div>
          )}
          <span className="label">Shared headroom, not reserved or enforced</span>
          <BudgetDial dimension="usd" initial={own?.usd ?? null} />
          <BudgetDial dimension="responses" initial={own?.responses ?? null} />
          <div className="row">
            <button className="btn primary" disabled={saving || !live}>
              Set budget
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

// Task budgets include enforceable admission limits, unlike per-trajectory advisory targets.
const taskDimensions = [
  ["usd", "USD target"],
  ["responses", "Response target"],
  ["max_concurrent_runs", "Concurrent run cap"],
  ["max_active_commands", "Outstanding command cap"],
] as const;

export function TaskBudgetForm({ summary }: { summary: import("./api.ts").TaskSummary }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const task = summary.execution.task;
  const own = summary.budgets.find((b) => b.task_id === task);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!live || saving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const budget = Object.fromEntries(
      taskDimensions.flatMap(([key]) => {
        const value = data.get(key);
        return typeof value === "string" && value !== "" ? [[key, Number(value)]] : [];
      }),
    );
    setSaving(true);
    try {
      if (await busy(form, operation("budget", { task, budget }))) ref.current?.hidePopover();
    } finally {
      setSaving(false);
    }
  }
  const initial = taskDimensions.map(([key]) => own?.[key] ?? "");
  return (
    <>
      <button className="btn small" popoverTarget={id} disabled={!live}>
        {own ? "Edit budget" : "Set budget"}
      </button>
      <div
        popover="auto"
        id={id}
        className="budget-picker"
        ref={ref}
        onBeforeToggle={(event) => {
          if (event.newState === "open") setRevision((n) => n + 1);
        }}
      >
        <form className="form" key={`${task}:${initial.join(":")}:${revision}`} onSubmit={submit}>
          <h2>Budget · Task {task}</h2>
          <p className="label">
            Applies to this task and its subtasks. Targets are advisory. A cap of zero blocks new work of that type.
            Leave a field blank to remove only this task’s limit. Shared limits still apply.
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
          <div className="row">
            <button className="btn primary" disabled={!live || saving}>
              Save task budget
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
