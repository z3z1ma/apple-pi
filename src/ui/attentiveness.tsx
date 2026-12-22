import { useContext, useId, useState } from "react";
import { idleWakeDue, quiescenceWakeDue } from "../core/idle-timing.ts";
import { operation, showRefusal, type TaskInfo, type TrajectoryInfo } from "./api.ts";
import { Live, useNow } from "./facts.ts";
import { fullTime } from "./time.tsx";
import "./agent-settings.css";

const presets = [
  { value: "", label: "Off" },
  { value: "300000", label: "5m" },
  { value: "900000", label: "15m" },
  { value: "3600000", label: "1h" },
];

export const agentSettingsId = (info: TrajectoryInfo) => `agent-settings-${info.id}`;

export function wakeInterval(ms: number | null) {
  if (ms == null) return "Off";
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
  if (ms % 60_000 === 0) return `${ms / 60_000}m`;
  return `${ms / 1000}s`;
}

const wakeTime = new Intl.DateTimeFormat([], { dateStyle: "short", timeStyle: "short" });
const eligibility = "Timing is an estimate, subject to admission, other waking events, and availability.";

function nextIdleWake(info: TrajectoryInfo, now: number) {
  if (info.idle_wake_ms === null) return null;
  if (info.held) return { text: "Paused · held", title: "Idle wakes suppressed while held." };
  if (info.select_wait)
    return { text: "Paused · awaiting events", title: "Idle wakes suppressed during an explicit event wait." };
  if (info.state === "running" || !info.idle_since)
    return { text: "Timer starts when idle", title: "Idle wake timing starts when the trajectory becomes idle." };
  const due = idleWakeDue(info.idle_since, info.idle_last_wake_at, info.idle_wake_ms);
  if (!Number.isFinite(due)) return null;
  const minutes = Math.ceil((due - now) / 60_000);
  return {
    text: minutes > 0 ? `Next in ~${minutes}m` : "Due when eligible",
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
  const note = useId();
  const [saving, setSaving] = useState(false);
  const value = info.idle_wake_ms == null ? "" : String(info.idle_wake_ms);
  const custom = !presets.some((preset) => preset.value === value);
  async function save(next: string) {
    if (!live || saving || next === value) return;
    setSaving(true);
    try {
      await operation("attentiveness", { agent: info.name, idle_wake_ms: next === "" ? null : Number(next) });
    } catch {
      showRefusal(
        `Could not confirm the idle wake interval for ${info.name}. Check the current setting before retrying.`,
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <span className="wake-setting">
      <label>
        Idle wake
        <select
          className="idle-wake-control"
          aria-label="Idle wake interval"
          aria-describedby={note}
          value={value}
          disabled={!live || saving}
          onChange={(event) => void save(event.target.value)}
        >
          {custom && <option value={value}>{wakeInterval(info.idle_wake_ms)}</option>}
          {presets.map((preset) => (
            <option key={preset.value} value={preset.value}>
              {preset.label}
            </option>
          ))}
        </select>
      </label>
      <span className="wake-status" role="status">
        {!live
          ? "Disconnected · last known setting"
          : saving
            ? "Saving…"
            : estimate && (
                <span className="idle-wake-estimate" title={estimate.title}>
                  {estimate.text}
                </span>
              )}
      </span>
      {info.idle_last_wake_at && Number.isFinite(Date.parse(info.idle_last_wake_at)) && (
        <span className="wake-history">
          Last idle wake{" "}
          <time dateTime={info.idle_last_wake_at} title={fullTime(info.idle_last_wake_at)}>
            {wakeTime.format(new Date(info.idle_last_wake_at))}
          </time>
        </span>
      )}
      <span id={note} className="wake-note">
        Recurring wakes may incur model costs. Holds and explicit waits take priority.
      </span>
    </span>
  );
}
