// Feed, Calendar and Tags: things that happened or are planned, by day, and short labels.
import { useMemo, useRef, type CSSProperties, type KeyboardEvent } from "react";
import type { display as schemas } from "../../instruments/components/display.ts";
import { RefButton, rowKeys, StatusMark, tone, useSelection, when } from "./common.tsx";
import { useAgents } from "./host.tsx";
import { useHeld } from "./layout.tsx";
import type { Renderers } from "./registry.tsx";
import { useWindow } from "./window.ts";

const DAY = 86_400_000;
const dayOf = (t: number) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
// A date without a time is that day where the human is, not at UTC midnight.
const moment = (t: string | number) =>
  typeof t === "string" && /^\d{4}-\d\d-\d\d$/.test(t) ? new Date(`${t}T00:00`).getTime() : when(t);
const dayName = (t: number) => {
  const today = dayOf(Date.now());
  if (t === today) return "Today";
  if (t === today - DAY) return "Yesterday";
  return new Date(t).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
};
const hhmm = (t: number) =>
  new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const monthOf = (t: number) => `${new Date(t).getFullYear()}-${String(new Date(t).getMonth() + 1).padStart(2, "0")}`;
const step = (month: string, by: number) => {
  const [y = NaN, m = NaN] = month.split("-").map(Number);
  return monthOf(new Date(y, m - 1 + by, 1).getTime());
};

type Calendar = (typeof schemas)["Calendar"]["props"]["_zod"]["output"];
type Item = Calendar["items"][number];

// Each week's items in lanes, so an item that spans days is one bar at one height.
function weeks(month: string, items: Item[]) {
  const [y = NaN, m = NaN] = month.split("-").map(Number);
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const spans = items.map((item) => {
    const from = dayOf(moment(item.start));
    return { item, from, to: Math.max(from, item.end == null ? from : dayOf(moment(item.end))) };
  });
  const out = [];
  for (let w = 0; w < 6; w++) {
    const date = (d: number) => new Date(y, m - 1, 1 - offset + w * 7 + d).getTime();
    const days = [date(0), date(1), date(2), date(3), date(4), date(5), date(6)] as const;
    const lo = days[0];
    const hi = days[6];
    if (w > 3 && new Date(lo).getMonth() !== m - 1) break;
    const here = spans.filter((s) => s.to >= lo && s.from <= hi).sort((a, b) => a.from - b.from || b.to - a.to);
    const lanes: number[] = [];
    const placed = here.map((s) => {
      let lane = lanes.findIndex((end) => end < s.from);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = s.to;
      return { ...s, lane };
    });
    out.push({ days, lo, hi, placed, lanes: lanes.length });
  }
  return out;
}

type FeedItem = (typeof schemas)["Feed"]["props"]["_zod"]["output"]["items"][number];
function feedLines(items: FeedItem[]) {
  const ordered = items.map((item) => ({ item, at: moment(item.at) })).sort((a, b) => b.at - a.at);
  const lines: (FeedItem | number)[] = [];
  let previous: number | undefined;
  for (const { item, at } of ordered) {
    const day = dayOf(at);
    if (day !== previous) lines.push(day);
    lines.push(item);
    previous = day;
  }
  return lines;
}

function CalendarBarLabel({ item, starts, day, to }: { item: Item; starts: boolean; day: number; to: number }) {
  const timed = typeof item.start === "string" && item.start.includes("T");
  return (
    <>
      {item.status && <i aria-hidden="true" />}
      {timed && starts && <span className="cal-time">{hhmm(moment(item.start))}</span>}
      <span className="cal-title">{item.title}</span>
      {to > day && (
        <span className="cal-until">
          → {new Date(to).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
        </span>
      )}
    </>
  );
}

// Only the first visible cell of a bar owns its width and keyboard stop. Continuations fill the remaining lanes.
function barGeometry(p: { from: number; to: number }, day: number, column: number, last: number) {
  const head = p.from === day || column === 0;
  return {
    "data-cont": head ? undefined : "",
    "data-long": head && p.to > day && column < 6 ? "" : undefined,
    style: head ? ({ "--span": Math.round((Math.min(p.to, last) - day) / DAY) + 1 } as CSSProperties) : undefined,
    tabIndex: head ? 0 : -1,
  };
}

function CalendarBar({
  placed: p,
  day,
  column,
  last,
  selection,
}: {
  placed: { item: Item; from: number; to: number };
  day: number;
  column: number;
  last: number;
  selection: ReturnType<typeof useSelection>;
}) {
  return (
    <button
      type="button"
      className="cal-item"
      data-tone={p.item.status ? tone(p.item.status) : undefined}
      data-from={p.from === day || undefined}
      data-to={p.to === day || undefined}
      aria-selected={selection.is(p.item)}
      {...barGeometry(p, day, column, last)}
      title={p.item.title}
      onClick={() => selection.select(p.item)}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), selection.select(p.item, true))}
    >
      <CalendarBarLabel item={p.item} starts={p.from === day} day={day} to={p.to} />
    </button>
  );
}

export const dated: Renderers<Pick<typeof schemas, "Feed" | "Calendar" | "Tags">> = {
  Feed: (view) => {
    const agentOf = useAgents();
    const { items } = view.props;
    const selection = useSelection(view, items);
    const lines = useMemo(() => feedLines(items), [items]);
    const drawn = useWindow<HTMLOListElement>(lines.length);
    if (!items.length) return <p className="empty">Nothing yet.</p>;
    return (
      <ol className="feed" ref={drawn.ref} aria-label="activity">
        {drawn.before > 0 && <li aria-hidden="true" style={{ height: drawn.before }} />}
        {lines.slice(drawn.start, drawn.end).map((line, k) =>
          typeof line === "number" ? (
            <li key={`d${line}`} data-row="" className="feed-day label">
              {dayName(line)}
            </li>
          ) : (
            <li
              key={`${line.id ?? ""}${drawn.start + k}`}
              data-row=""
              className="feed-item"
              tabIndex={0}
              aria-selected={selection.is(line)}
              onClick={() => selection.select(line)}
              onKeyDown={rowKeys((now) => selection.select(line, now))}
            >
              <time className="feed-time" dateTime={new Date(moment(line.at)).toISOString()}>
                {hhmm(moment(line.at))}
              </time>
              <span className="item-main">
                <span className="item-title">
                  {line.who && (
                    <span className="feed-who" style={agentOf(line.who)?.style}>
                      {agentOf(line.who)?.mark}
                      {line.who}
                    </span>
                  )}
                  {line.title}
                </span>
                {line.text && <span className="item-text">{line.text}</span>}
              </span>
              <span className="item-end">
                {line.status && <StatusMark status={line.status} />}
                {line.ref && <RefButton value={line.ref} />}
              </span>
            </li>
          ),
        )}
        {drawn.after > 0 && <li aria-hidden="true" style={{ height: drawn.after }} />}
      </ol>
    );
  },

  Calendar: (view) => {
    const { props, bindings } = view;
    const first = props.items.length
      ? monthOf(Math.min(...props.items.map((i) => moment(i.start))))
      : monthOf(Date.now());
    const [month, setMonth] = useHeld(props.month ?? first, bindings?.month);
    const shown = month ?? first;
    const selection = useSelection(view, props.items);
    const today = dayOf(Date.now());
    const [y = NaN, m = NaN] = shown.split("-").map(Number);
    const grid = useRef<HTMLDivElement>(null);
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "PageUp" && e.key !== "PageDown") return;
      e.preventDefault();
      setMonth(step(shown, e.key === "PageUp" ? -1 : 1));
      grid.current?.focus();
    };
    const names = Array.from({ length: 7 }, (_, d) =>
      new Date(2024, 0, 1 + d).toLocaleDateString(undefined, { weekday: "short" }),
    );
    const monthWeeks = weeks(shown, props.items);
    return (
      <div className="calendar" onKeyDown={keys}>
        <div className="cal-head">
          <h4 className="cal-month">
            {new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          </h4>
          <button
            type="button"
            className="btn small"
            aria-label="Previous month"
            title="Previous month · PageUp"
            onClick={() => setMonth(step(shown, -1))}
          >
            ←
          </button>
          <button
            type="button"
            className="btn small"
            aria-label="Next month"
            title="Next month · PageDown"
            onClick={() => setMonth(step(shown, 1))}
          >
            →
          </button>
        </div>
        <div
          ref={grid}
          className="cal-grid"
          role="grid"
          tabIndex={-1}
          aria-label={new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        >
          <div className="cal-week cal-names" role="row">
            {names.map((n) => (
              <span key={n} className="label" role="columnheader">
                {n}
              </span>
            ))}
          </div>
          {monthWeeks.map(({ days, lo, hi, placed, lanes }) => (
            <div key={lo} className="cal-week" role="row" style={{ "--lanes": lanes } as CSSProperties}>
              {days.map((day, d) => {
                const here = placed.filter((p) => p.from <= day && p.to >= day);
                return (
                  <div
                    key={day}
                    className="cal-day"
                    role="gridcell"
                    data-out={new Date(day).getMonth() !== m - 1 || undefined}
                    data-today={day === today || undefined}
                    data-busy={here.some((p) => p.from === day || d === 0) || undefined}
                  >
                    <span className="cal-date">
                      <span className="cal-weekday">{names[d]}</span>
                      {new Date(day).getDate()}
                      {new Date(day).getMonth() !== m - 1 && (
                        <span className="cal-weekday">
                          {new Date(day).toLocaleDateString(undefined, { month: "short" })}
                        </span>
                      )}
                    </span>
                    {Array.from({ length: lanes }, (_, lane) => {
                      const p = here.find((p) => p.lane === lane);
                      if (!p) return <span key={lane} className="cal-gap" aria-hidden="true" />;
                      return <CalendarBar key={lane} placed={p} day={day} column={d} last={hi} selection={selection} />;
                    })}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {!monthWeeks.some((w) => w.placed.length) && <p className="cal-empty empty">No events this month.</p>}
      </div>
    );
  },

  Tags: ({ props }) => (
    <ul className="tags">
      {props.items.map((t, i) => {
        const [label, status] = typeof t === "string" ? [t, undefined] : [t.label, t.status];
        return (
          <li key={i} className="tag" data-tone={status ? tone(status) : undefined}>
            {status && tone(status) !== "plain" && <i aria-hidden="true" />}
            {label}
          </li>
        );
      })}
    </ul>
  ),
};
