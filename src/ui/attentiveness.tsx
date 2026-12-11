import { useContext, useState } from "react";
import { idleWakeDue, quiescenceWakeDue } from "../core/idle-timing.ts";
import { operation, type TaskInfo, type TrajectoryInfo } from "./api.ts";
import { Live, useNow } from "./facts.ts";
import { fullTime } from "./time.tsx";

const presets = [
  { value: "", label: "Off" },
  { value: "300000", label: "5m" },
  { value: "900000", label: "15m" },
  { value: "3600000", label: "1h" },
];

const eligibility = "Timing is an estimate, subject to admission, other waking events, and availability.";

function nextIdleWake(info: TrajectoryInfo, now: number) {
  if (info.idle_wake_ms === null) return null;
  if (info.held) return { text: "held", title: "Idle wakes suppressed while held." };
  if (info.select_wait)
    return { text: "awaiting events", title: "Idle wakes suppressed during an explicit event wait." };
  if (info.state === "running" || !info.idle_since)
    return { text: "when idle", title: "Idle wake timing starts when the trajectory becomes idle." };
  const due = idleWakeDue(info.idle_since, info.idle_last_wake_at, info.idle_wake_ms);
  if (!Number.isFinite(due)) return null;
  const minutes = Math.ceil((due - now) / 60_000);
  return {
    text: minutes > 0 ? `in ~${minutes}m` : "due when eligible",
    title: `Earliest idle wake: ${fullTime(new Date(due).toISOString())}. ${eligibility}`,
  };
}

export function quiescenceWakeEstimate(task: TaskInfo) {
  if (!task.quiescent_since) return undefined;
  const due = quiescenceWakeDue(task.quiescent_since, task.quiescence_last_wake_at);
  if (!Number.isFinite(due)) return undefined;
  return `Earliest eligible reminder: ${fullTime(new Date(due).toISOString())}. ${eligibility}`;
}

export function AttentivenessControl({ info }: { info: TrajectoryInfo }) {
  const live = useContext(Live);
  const estimate = nextIdleWake(info, useNow());
  const [saving, setSaving] = useState(false);
  const value = info.idle_wake_ms == null ? "" : String(info.idle_wake_ms);
  const custom = !presets.some((preset) => preset.value === value);
  async function save(next: string) {
    setSaving(true);
    try {
      await operation("attentiveness", { agent: info.name, idle_wake_ms: next === "" ? null : Number(next) });
    } finally {
      setSaving(false);
    }
  }
  return (
    <span title="Opt-in periodic idle wakes; may use model time and cost. Explicit waits retain their own conditions.">
      <label>
        Idle wake{" "}
        <select
          className="idle-wake-control"
          aria-label="Idle wake interval"
          value={value}
          disabled={!live || saving}
          onChange={(event) => void save(event.target.value)}
        >
          {custom && <option value={value}>{value}ms</option>}
          {presets.map((preset) => (
            <option key={preset.value} value={preset.value}>
              {preset.label}
            </option>
          ))}
        </select>
      </label>
      {estimate && (
        <span className="idle-wake-estimate" title={estimate.title}>
          {" "}
          · {estimate.text}
        </span>
      )}
    </span>
  );
}
