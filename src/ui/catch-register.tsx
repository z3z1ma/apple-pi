import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { HostState } from "./api.ts";
import type { Need } from "./attention.ts";
import { type Preview, preview, record } from "./catch-result.tsx";
import { Mark, agentStyle } from "./marks.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { summary } from "./reply-summary.ts";
import { openSplit } from "./route.ts";
import { When } from "./time.tsx";
import "./catch-register.css";

export type Filter = { query: string; kind: "All" | "Unread at load" | "Issues"; thread?: Preview };
export const initial: Filter = { query: "", kind: "All" };
export const sameThread = (a: Preview, b: Preview) => a.trajectory_id === b.trajectory_id && a.task_id === b.task_id;
export function issue(row: Preview) {
  if (row.outcome === "failure") return "Failed";
  if (row.outcome === "interrupted") return "Interrupted";
  if (row.surprises) return `${row.surprises} unexpected`;
  return "";
}
type Selection = {
  selecting: boolean;
  items: Map<number, string>;
  toggle: (row: Preview) => void;
};
export type Reading = {
  state: HostState;
  tasks: Map<number, string>;
  unread: (row: Preview) => boolean;
  current: number | undefined;
  open: (id: number) => void;
  collection: Selection;
};
const previews = new WeakMap<Preview, string>();
function snippet(row: Preview) {
  const text = previews.get(row) ?? preview(row);
  previews.set(row, text);
  return text;
}
function topic(row: Preview, tasks: Reading["tasks"]) {
  if (row.task_id === null) return "";
  return `#${row.task_id} ${tasks.get(row.task_id) ?? ""}`;
}
export function matching(rows: Preview[], tasks: Reading["tasks"], filter: Filter) {
  const terms = filter.query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter.thread && !sameThread(row, filter.thread)) return false;
    if (filter.kind === "Unread at load" && !row.unread) return false;
    if (filter.kind === "Issues" && !issue(row)) return false;
    if (!terms.length) return true;
    const line =
      `${row.agent} ${topic(row, tasks)} ${snippet(row)} ${issue(row)} run:${row.run_id}`.toLocaleLowerCase();
    return terms.every((word) => line.includes(word));
  });
}
function Highlight({ text, query }: { text: string; query: string }) {
  const lower = text.toLocaleLowerCase();
  const hits = query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ at: lower.indexOf(word), word }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at);
  const match = hits[0];
  if (!match) return text;
  const { at, word } = match,
    end = at + word.length;
  return (
    <>
      {at > 30 ? `…${text.slice(at - 22, at)}` : text.slice(0, at)}
      <mark>{text.slice(at, end)}</mark>
      {text.slice(end)}
    </>
  );
}
function Line({ row, reading, query }: { row: Preview; reading: Reading; query: string }) {
  const { collection, state, unread, current, open, tasks } = reading;
  const pending = unread(row),
    task = topic(row, tasks),
    status = issue(row);
  const title = snippet(row);
  const checked = collection.items.has(row.run_id);
  return (
    <div className="catch-line" data-selected={checked} style={agentStyle(state, row.agent, row.trajectory_id)}>
      {collection.selecting && (
        <input
          type="checkbox"
          checked={checked}
          disabled={!row.entry_id}
          aria-label={`Collect reply from ${row.agent} · run ${row.run_id}`}
          onChange={() => collection.toggle(row)}
        />
      )}
      <button
        className="catch-item"
        data-run={row.run_id}
        aria-current={current === row.run_id ? "true" : undefined}
        data-unread={pending}
        onClick={(event) => (event.shiftKey ? openSplit(record(row)) : open(row.run_id))}
        title={`${task}\n${title}`.trim()}
      >
        <span className="catch-source">
          <Mark state={state} id={row.trajectory_id} name={row.agent} size="sm" />
          <b>{row.agent}</b>
          {pending && <span className="catch-light" role="img" aria-label="Unread" />}
          {status && <strong>{status}</strong>}
          <When at={row.ended_at} />
        </span>
        <span className="catch-excerpt">
          <Highlight text={title} query={query} />
        </span>
        {task && (
          <span className="catch-subject">
            <Highlight text={task} query={query} />
          </span>
        )}
      </button>
    </div>
  );
}
function Waiting({ needs, reading }: { needs: Need[]; reading: Reading }) {
  const first = needs[0];
  if (!first) return null;
  return (
    <button
      className="catch-wait"
      aria-current={reading.current === 0 ? "true" : undefined}
      data-run="0"
      onClick={() => reading.open(0)}
    >
      <span>
        <i className="attn-sq" />
        Needs you <b>{needs.length}</b>
        <span aria-hidden="true">→</span>
      </span>
      <span className="catch-excerpt">{summary(first.what) || first.kind}</span>
    </button>
  );
}
function Filters({ filter, update, rows }: { filter: Filter; update: (next: Filter) => void; rows: Preview[] }) {
  const kinds = [
    ["All", rows.length, "All loaded replies"],
    ["Unread at load", rows.filter((r) => r.unread).length, "Unread when loaded, including replies you’ve since read"],
    ["Issues", rows.filter(issue).length, "Failures, interruptions and unexpected command outcomes"],
  ] as const;
  return (
    <div className="catch-filters" role="group" aria-label="Filter loaded replies">
      {kinds.map(([kind, count, tip]) => (
        <button key={kind} aria-pressed={filter.kind === kind} title={tip} onClick={() => update({ ...filter, kind })}>
          {kind} <span>{count}</span>
        </button>
      ))}
    </div>
  );
}
export function navigationKey(event: KeyboardEvent<HTMLElement>) {
  return (
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.nativeEvent.isComposing &&
    ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  );
}
export function moveRows(event: KeyboardEvent<HTMLElement>, selector: string, field?: HTMLInputElement | null) {
  const { target, currentTarget, key } = event;
  const rows = [...currentTarget.querySelectorAll<HTMLElement>(selector)];
  if (!rows.length) return;
  const index = rows.findIndex((row) => row === target);
  event.preventDefault();
  if (key === "Home" || (index < 0 && key === "ArrowDown")) return rows[0]!.focus();
  if (key === "End" || index < 0) return rows.at(-1)!.focus();
  const next = index + (key === "ArrowDown" ? 1 : -1);
  (next < 0 ? field : rows[next])?.focus();
}

type RegisterProps = {
  activity: ReactNode;
  reading: Reading;
  rows: Preview[];
  visible: Preview[];
  needs: Need[];
  filter: Filter;
  change: (next: Filter) => void;
  children: ReactNode;
};
export function Register({ reading, rows, visible, needs, filter, change, children, activity }: RegisterProps) {
  const index = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const active = !!filter.query.trim() || !!filter.thread || filter.kind !== "All";
  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0);
  }, [filter]);
  function focusResult(i: 0 | -1) {
    const items = index.current!.querySelectorAll<HTMLButtonElement>(".catch-item");
    (items[i === 0 ? 0 : items.length - 1] ?? index.current?.querySelector<HTMLButtonElement>(".catch-wait"))?.focus();
  }
  return (
    <nav
      className="catch-register"
      aria-label="Requests and replies"
      ref={index}
      onKeyDown={(event) => {
        if (navigationKey(event) && event.target instanceof HTMLButtonElement && event.target.hasAttribute("data-run"))
          moveRows(event, "button[data-run]", index.current?.querySelector("input[type=search]"));
      }}
    >
      <Waiting needs={needs} reading={reading} />
      {activity}
      {!!rows.length && (
        <div className="catch-search">
          <RegisterFilter
            place="catchUp"
            placeholder="Agent, task or preview…"
            value={filter.query}
            update={(query) => change({ ...filter, query })}
            focusResult={focusResult}
            openFirst={() => {
              if (visible[0]) reading.open(visible[0].run_id);
            }}
          />
          <Filters filter={filter} update={change} rows={rows} />
          {active && (
            <div className="catch-matches">
              <span role="status">
                {visible.length}{" "}
                {filter.thread
                  ? `in conversation with ${filter.thread.agent}`
                  : filter.kind === "Unread at load"
                    ? "unread when loaded"
                    : "matches"}
              </span>
              <button className="link" onClick={() => change(initial)}>
                Reset
              </button>
            </div>
          )}
        </div>
      )}
      <div className="catch-lines" ref={list}>
        {visible.map((row) => (
          <Line key={row.run_id} reading={reading} row={row} query={filter.query} />
        ))}
        {!visible.length && !!rows.length && (
          <p className="catch-empty" role="status">
            No matches in loaded replies.
          </p>
        )}
        {children}
      </div>
    </nav>
  );
}
