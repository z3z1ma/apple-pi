import { type KeyboardEvent, useState } from "react";
import type { HostState } from "./api.ts";
import { type Preview, preview } from "./catch-result.tsx";
import { elapsed } from "./facts.ts";
import { agentStyle } from "./marks.tsx";
import { fullTime, When } from "./time.tsx";

// The index is newest first. Plot the same replies left to right in finish
// order, one bar per run (not per minute); don't imply coverage of the gaps
// between a page of history and older unread replies.
const duration = (r: Preview) => Math.max(0, Date.parse(r.ended_at) - Date.parse(r.started_at));
function describe(row: Preview) {
  return `${row.agent} · ${fullTime(row.ended_at)} · ${elapsed(row.started_at, Date.parse(row.ended_at))} elapsed`;
}
function scan(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!(event.target instanceof HTMLButtonElement)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
  const index = buttons.indexOf(event.target);
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  buttons[index + (event.key === "ArrowLeft" ? -1 : 1)]?.focus();
}
type Props = {
  state: HostState;
  rows: Preview[];
  current: number | undefined;
  read: (id: number) => void;
};
export function Activity({ state, rows, current, read }: Props) {
  const [hover, inspect] = useState<number>();
  if (rows.length < 2) return null;
  const limit = 24;
  const selected = rows.findIndex((row) => row.run_id === current);
  const first = Math.max(0, Math.min(rows.length - limit, selected - Math.floor(limit / 2)));
  const window = rows.slice(first, first + limit).reverse();
  const longest = window.reduce((a, b) => (duration(a) > duration(b) ? a : b));
  const peak = Math.max(1, duration(longest));
  const active = selected < 0 ? window.at(-1)?.run_id : current;
  const focus = window.find((r) => r.run_id === hover);
  return (
    <div
      className="catch-activity"
      role="group"
      aria-label="Run times by reply, oldest to newest"
      onPointerLeave={() => inspect(undefined)}
      onBlur={() => inspect(undefined)}
      onKeyDown={scan}
    >
      <div className="catch-scale">
        {focus ? (
          <>
            <b>{focus.agent}</b>
            <When at={focus.ended_at} />
            <span>{elapsed(focus.started_at, Date.parse(focus.ended_at))} elapsed</span>
          </>
        ) : (
          <>
            <span>Run time · max {elapsed(longest.started_at, Date.parse(longest.ended_at))}</span>
            <span>
              {first + 1}–{first + window.length} of {rows.length}
            </span>
            <span>Newer →</span>
          </>
        )}
      </div>
      <div className="catch-bars">
        {window.map((row) => (
          <button
            key={row.run_id}
            tabIndex={active === row.run_id ? 0 : -1}
            aria-keyshortcuts="ArrowLeft ArrowRight Enter"
            onFocus={() => inspect(row.run_id)}
            style={agentStyle(state, row.agent, row.trajectory_id)}
            aria-label={describe(row)}
            title={`${describe(row)}\n${preview(row)}`}
            data-issue={row.outcome === "failure" || row.outcome === "interrupted"}
            aria-current={current === row.run_id ? "true" : undefined}
            onPointerEnter={() => inspect(row.run_id)}
            onClick={() => read(row.run_id)}
          >
            <span style={{ height: `${Math.max(6, (duration(row) / peak) * 100)}%` }} />
          </button>
        ))}
      </div>
    </div>
  );
}
