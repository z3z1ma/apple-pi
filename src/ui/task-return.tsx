import { useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import type { HostState, TaskInfo, TaskLinks, TaskSummary } from "./api.ts";
import { localOwner, personalKey } from "./identity.ts";
import { paneGeneration } from "./pane.ts";
import { decodePreference } from "./preferences.ts";
import { isRef, RefChip, WorkspaceChip } from "./ref-chip.tsx";
import { mainCovered } from "./route.ts";
import { fullTime, Live } from "./time.tsx";
import "./task-return.css";

type Reading = { task: TaskInfo; state: HostState; summary: TaskSummary; links: TaskLinks };
type Props = {
  task: TaskInfo;
  state: HostState | undefined;
  summary: TaskSummary | undefined;
  links: TaskLinks | undefined;
};

// Compare the two readings themselves, not browser vs. host clocks. Store no
// prose, agent names, paths or reference targets in browser storage.
const cursor = z.object({
  at: z.iso.datetime(),
  status: z.enum(["ready", "draft", "closed", "blocked"]),
  statusAt: z.string().nullable(),
  completion: z.string().nullable(),
  mode: z.enum(["enabled", "paused", "cancelled"]),
  children: z.record(z.string(), z.string()),
  link: z.int().nonnegative(),
  revision: z.int().nonnegative(),
  failures: z.int().nonnegative().nullable(),
  reports: z.int().nonnegative().nullable(),
});
type Cursor = z.infer<typeof cursor>;
function prior(key: string) {
  try {
    return decodePreference(sessionStorage.getItem(key), cursor.nullable(), null);
  } catch {
    return null;
  }
}
function statusKey(child: TaskInfo) {
  return `${child.status}:${child.status_changed_at ?? ""}`;
}
function snapshot({ task, summary, links }: Reading, children: TaskInfo[]): Cursor {
  // A peer without run summaries has no baseline, not zero failures.
  const total = (outcome: "failure" | "success") =>
    summary.runReturns ? (summary.runReturns.find((row) => row.outcome === outcome)?.total ?? 0) : null;
  return {
    at: new Date().toISOString(),
    status: task.status,
    statusAt: task.status_changed_at ?? null,
    mode: summary.execution.mode,
    completion: summary.completion?.id ?? null,
    children: Object.fromEntries(children.map((child) => [child.id, statusKey(child)])),
    link: links.links[0]?.id ?? 0,
    revision: summary.state.reduce((max, row) => Math.max(max, row.revision), 0),
    failures: total("failure"),
    reports: total("success"),
  };
}

type Change = { label: string; detail: ReactNode; failed?: boolean };
function closure(record: NonNullable<TaskSummary["completion"]>): Change {
  const label = record.outcome === "unspecified" ? "Closed" : `Closed · ${record.outcome}`;
  const ref = `task:${record.task}@${record.id}`;
  return {
    label,
    detail: localOwner() ? <WorkspaceChip value={ref}>Outcome #{record.id}</WorkspaceChip> : `Outcome #${record.id}`,
    failed: record.outcome === "failure",
  };
}
function situation(before: Cursor, { task, summary }: Reading): Change[] {
  const changes: Change[] = [];
  const record = summary.completion;
  const closed = record && record.id !== before.completion;
  if (closed) changes.push(closure(record));
  const previous = closed ? "closed" : before.status;
  if (task.status !== previous) {
    changes.push({ label: `${previous} → ${task.status}`, detail: task.blocked_reason ?? task.title });
  } else if (task.status === "blocked" && (task.status_changed_at ?? null) !== before.statusAt) {
    changes.push({ label: "Blocker updated", detail: task.blocked_reason });
  }
  return changes;
}
function runChanges(before: Cursor, summary: TaskSummary): Change[] {
  return (summary.runReturns ?? []).flatMap(({ outcome, total, agent, runId }) => {
    const failed = outcome === "failure";
    const count = total - (failed ? (before.failures ?? total) : (before.reports ?? total));
    if (count <= 0) return [];
    const label = failed
      ? `${count} ${count === 1 ? "run" : "runs"} failed`
      : `${count} ${count === 1 ? "report" : "reports"}`;
    return [
      {
        label,
        failed,
        detail: (
          <WorkspaceChip value={`run:${runId}`}>
            {count > 1 ? "Latest · " : ""}
            {agent} · #{runId}
          </WorkspaceChip>
        ),
      },
    ];
  });
}
function childChange(child: TaskInfo): Change {
  const status = child.outcome ?? child.status;
  const verb = {
    closed: "closed",
    unspecified: "closed",
    success: "succeeded",
    failure: "failed",
    cancelled: "cancelled",
    blocked: "blocked",
    ready: "ready",
    draft: "draft",
  }[status];
  return {
    label: `Subtask ${verb}`,
    detail: <WorkspaceChip value={`task:${child.id}`} />,
    failed: status === "failure",
  };
}
function linkedWork({ links }: TaskLinks, after: number): Change[] {
  return links.flatMap(({ id, outbound, relation, other }) => {
    if (id <= after || !outbound || (relation !== "produces" && relation !== "requires")) return [];
    const label = relation === "produces" ? "Output linked" : "Dependency linked";
    const detail = isRef(other) || /^(https?:\/\/|task:[1-9]\d*$)/.test(other) ? <RefChip value={other} /> : other;
    return [{ label, detail }];
  });
}
function changes(before: Cursor, reading: Reading, children: TaskInfo[]) {
  const { summary, links } = reading;
  const rows = situation(before, reading);
  if (before.mode !== summary.execution.mode)
    rows.push({ label: "Admission", detail: `${before.mode} → ${summary.execution.mode}` });
  const runs = runChanges(before, summary);
  rows.push(...runs.filter((run) => run.failed));
  const subtasks = children.filter((child) => before.children[child.id] !== statusKey(child)).map(childChange);
  rows.push(...subtasks.filter((child) => child.failed));
  rows.push(...linkedWork(links, before.link));
  rows.push(...runs.filter((run) => !run.failed), ...subtasks.filter((child) => !child.failed));
  const updates = summary.state.filter((row) => row.revision > before.revision).sort((a, b) => b.revision - a.revision);
  const latest = updates[0];
  if (latest)
    rows.push({
      label: updates.length === 1 ? "State updated" : `${updates.length} keys updated`,
      detail: localOwner() ? <RefChip value={latest.ref} /> : latest.key,
    });
  return rows;
}

// Returning from a linked record with Back should not wipe out the rest of
// the comparison. Keep just the baseline for this history entry, not the data.
const visits = new WeakMap<NavigationHistoryEntry, { key: string; before: Cursor | null }>();
function arrive(key: string, reading: Reading, restore = true) {
  const historyEntry = window.navigation?.currentEntry;
  const saved = restore && historyEntry ? visits.get(historyEntry) : undefined;
  const before = saved?.key === key ? saved.before : prior(key);
  const children = reading.state.tasks.filter((child) => child.parent_id === reading.task.id);
  return {
    historyEntry,
    before,
    now: snapshot(reading, children),
    rows: before ? changes(before, reading, children) : [],
  };
}

// Background panes and quick passes through the task list don't spend a visit.
// A refreshed snapshot must never displace the links under a reader's pointer.
function useVisit(key: string, reading: Reading | undefined) {
  const [visit, setVisit] = useState<ReturnType<typeof arrive>>();
  const section = useRef<HTMLElement>(null);
  if (!visit && reading) setVisit(arrive(key, reading));
  // If the task stayed mounted behind another tab, prefer fresh highlights
  // on return. Don't collapse an open comparison just for switching windows.
  const resume = useEffectEvent(() => {
    if (!reading || document.hidden || !document.hasFocus() || section.current?.contains(document.activeElement))
      return;
    const next = arrive(key, reading, false);
    if (next.rows.length || !visit?.rows.length) setVisit(next);
  });
  useEffect(() => {
    const returned = () => resume();
    addEventListener("focus", returned);
    document.addEventListener("visibilitychange", returned);
    return () => {
      removeEventListener("focus", returned);
      document.removeEventListener("visibilitychange", returned);
    };
  }, []);
  const ready = !!reading;
  useEffect(() => {
    if (!visit || !ready) return;
    const { historyEntry, now, before } = visit;
    if (historyEntry && visit.rows.length) visits.set(historyEntry, { key, before });
    let visible = !section.current;
    let timer: number | undefined;
    function schedule() {
      clearTimeout(timer);
      if (!visible || document.hidden || !document.hasFocus()) return;
      timer = window.setTimeout(() => {
        if (mainCovered() || document.activeElement instanceof HTMLIFrameElement || !document.hasFocus()) return;
        try {
          if ((prior(key)?.at ?? "") < now.at) sessionStorage.setItem(key, JSON.stringify(now));
        } catch {
          /* A read-only browser still has the live overview. */
        }
      }, 1000);
    }
    const observer = new IntersectionObserver((entries) => {
      visible = entries.at(-1)!.isIntersecting;
      schedule();
    });
    if (section.current) observer.observe(section.current);
    addEventListener("focus", schedule);
    addEventListener("blur", schedule);
    document.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      removeEventListener("focus", schedule);
      removeEventListener("blur", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [key, visit, ready]);
  return { section, visit };
}
function ReturnNotes({ address, reading }: { address: string; reading: Reading | undefined }) {
  const { section, visit } = useVisit(address, reading);
  const [expanded, expand] = useState(false);
  if (!visit?.rows.length || !visit.before) return null;
  const { rows, before, now } = visit;
  return (
    <section ref={section} className="task-return" aria-label="Since your last visit">
      <header className="task-section-head">
        <h2>Since your last visit</h2>
        <time dateTime={now.at} title={`${fullTime(before.at)} – ${fullTime(now.at)}`}>
          As of {new Date(now.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
        </time>
        {rows.length > 3 && (
          <button className="link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? "Show less" : `${rows.length - 3} more`}
          </button>
        )}
      </header>
      <ul>
        {rows.slice(0, expanded ? rows.length : 3).map(({ label, detail, failed }, i) => (
          <li key={i}>
            <span data-failed={failed || undefined}>{label}</span>
            <div title={typeof detail === "string" ? detail : undefined}>{detail}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}
function coherent(task: TaskInfo, summary: TaskSummary) {
  if (task.execution_mode && task.execution_mode !== summary.execution.mode) return false;
  if (task.status_changed_at && task.status_changed_at !== summary.status?.created_at) return false;
  return !summary.status || task.status === summary.status.status;
}
export function TaskReturn({ task, state, summary, links }: Props) {
  const live = useContext(Live);
  const address = personalKey(`apple-pi-task-visit:${state?.host.id}:${task.id}:${task.created_at}`);
  const reading =
    live && state && summary && links && coherent(task, summary) ? { task, state, summary, links } : undefined;
  return <ReturnNotes key={`${address}:${paneGeneration()}`} address={address} reading={reading} />;
}
