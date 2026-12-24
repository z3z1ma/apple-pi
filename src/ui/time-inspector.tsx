import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { showRefusal, type HostState, type Score } from "./api.ts";
import { actionTitle } from "./action-title.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { lasted } from "./record-facts.ts";
import { Workspace } from "./views/host.tsx";
import { useCompactRail, useDesktopRail } from "./layout.tsx";
import { useWindow } from "./windowing.ts";
import { go, paths, writeRoute } from "./route.ts";
export function timeRoute(values: Record<string, string | null>, replace = false) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  writeRoute(url, replace);
  dispatchEvent(new Event("route"));
}
export function selectInterval(value: string, full: boolean, zoom: boolean) {
  // A brush on the day strip while already in Time retains the source commit,
  // agent filter and clock setting. Elsewhere it opens Time in this pane.
  if (!full && location.pathname !== paths.timeline()) go(`${paths.timeline()}?range=${value}&selection=${value}`);
  else timeRoute({ selection: value, ...(zoom || !full ? { range: value } : {}) });
}

type Entry = Score["entries"][number];
type Range = { from: number; to: number };
export type TimeEvent = {
  at: number;
  lane: string | null;
  label: string;
  fact: string;
  kind: string;
  until?: number | undefined;
  ref?: { entry: Entry } | undefined;
  receiver?: string;
  message?: number;
  snippet?: string;
  record?: Pick<Entry, "lane" | "id"> | undefined;
};
export function showEvent(at: number, entry?: Pick<Entry, "lane" | "id">, kind?: string) {
  timeRoute({
    at: entry ? `${entry.lane}/${entry.id}` : null,
    moment: String(at),
    selection: null,
    timeKind: kind ?? null,
    handoffs: null,
  });
}
function handoffInScope(event: TimeEvent, lane: string) {
  const names = new URLSearchParams(location.search).get("names")?.split(",");
  return names?.includes(lane) && "from" in event && typeof event.from === "string" && names.includes(event.from);
}
export function showActivity(event: TimeEvent, via?: string) {
  if (event.kind === "handoff" && event.record) {
    const inside = handoffInScope(event, event.record.lane);
    timeRoute({
      ...(!inside && { names: null }),
      handoffs: via ?? null,
      at: `${event.record.lane}/${event.record.id}`,
      moment: String(event.at),
      selection: null,
      timeKind: event.kind,
    });
    return;
  }
  showEvent(event.at, event.record ?? event.ref?.entry, event.kind);
}
export function matchesActivity(event: TimeEvent, moment: number | undefined, at: string | null, kind: string | null) {
  const entry = event.record ?? event.ref?.entry;
  return event.at === moment && (!kind || kind === event.kind) && (entry ? `${entry.lane}/${entry.id}` : null) === at;
}
export function signal(e: TimeEvent) {
  return e.kind === "handoff" || e.kind === "said" || e.kind === "wait" || e.kind === "reply";
}
const activityNames = new Map([
  ["handoff", "Handoff"],
  ["said", "Message"],
  ["reply", "Latest reply"],
  ["work", "Inference"],
  ["edit", "Context"],
  ["fork", "Fork"],
  ["background", "Pipe"],
  ["command", "Command"],
]);
export function activityType(e: TimeEvent) {
  if (e.kind === "wait") return e.until === Infinity ? "Open question" : "Question";
  if (e.kind === "fail") return e.fact.startsWith("command ") ? "Command" : "Failure";
  return activityNames.get(e.kind) ?? "Host";
}
const clockFormat = new Intl.DateTimeFormat([], {
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const localStamp = (at: number) => clockFormat.format(at);
const precision = (at: number) => `${localStamp(at)}.${new Date(at).toISOString().slice(20, 23)}`;
const stamp = (at: number) => new Date(at).toISOString();
// The timestamp from Git is a point on the clock, not attribution to a lane.
export function commitIn(range: Range) {
  const query = new URLSearchParams(location.search);
  const id = query.get("commit");
  const at = Number(query.get("committed") ?? query.get("authored") ?? NaN);
  if (!id || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(id) || !Number.isSafeInteger(at)) return null;
  return at >= range.from && at <= range.to
    ? { id, at, label: query.has("committed") ? "Git" : "Git · authored" }
    : null;
}
export function CommitTime({ range }: { range: Range }) {
  const commit = commitIn(range);
  if (!commit) return null;
  return (
    <button
      className="btn small time-commit"
      title={`${commit.id} · ${stamp(commit.at)}`}
      onClick={() => showEvent(commit.at)}
    >
      {commit.label} · {commit.id.slice(0, 8)} · {localStamp(commit.at)}
    </button>
  );
}
const countText = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

type EventProps = {
  pick?: (event: TimeEvent) => void;
  opened?: boolean;
  preview?: TimeEvent | undefined;
  state: HostState;
  events: TimeEvent[];
  moment?: number | undefined;
};
export const commandTitle = (command: string) => actionTitle({ name: "bash", arguments: { command } });
export function eventLabel({ kind, label, fact }: TimeEvent) {
  if (kind === "fail" && fact.startsWith("command ")) {
    const command = fact.split(" · ")[3];
    if (command) return `${commandTitle(command)} · ${label}`;
  }
  if (kind === "edit") return label === "rollback" ? "Restored context" : "Updated context";
  if (kind === "command" || kind === "background") return commandTitle(label.replace(/^(?:pipe|monitor) · /, ""));
  if (kind !== "said" && kind !== "wait") return label;
  return quotedLabel(fact, label);
}
function quotedLabel(fact: string, label: string) {
  const quote = fact.indexOf(" · “");
  const end = fact.lastIndexOf("”");
  return quote < 0 || end <= quote + 4 ? label : fact.slice(quote + 4, end);
}
function eventTitle({ at, until, fact, kind }: TimeEvent, label: string) {
  if (kind === "command" || kind === "background" || kind === "fail") return label;
  if (until === undefined || !Number.isFinite(until)) return fact;
  return `${precision(at)} – ${precision(until)} · ${fact}`;
}
function eventLane(event: TimeEvent) {
  return event.record?.lane ?? event.ref?.entry.lane ?? event.lane;
}
function EventRow({
  state,
  event,
  selected,
  pick,
}: {
  state: HostState;
  event: TimeEvent;
  selected: boolean;
  pick: EventProps["pick"];
}) {
  const { at, ref, kind } = event;
  const lane = eventLane(event);
  const label = eventLabel(event);
  const agent = lane === "human" ? null : lane;
  return (
    <button
      className="time-event"
      aria-current={selected}
      title={eventTitle(event, label)}
      style={agent ? agentStyle(state, agent) : undefined}
      data-kind={kind}
      onClick={() => (pick ?? showActivity)(event)}
    >
      {agent ? <Mark state={state} name={agent} size="sm" /> : <span className="t-you" />}
      <strong>{event.message ? label : (agent ?? lane ?? "Host")}</strong>
      <time dateTime={stamp(at)}>{localStamp(at)}</time>
      <span className="time-event-type">{event.message ? `Message ${event.message}` : activityType(event)}</span>
      <span className="time-event-text">{event.snippet || label}</span>
      {ref && <span className="time-seq">#{ref.entry.seq}</span>}
    </button>
  );
}
function activeEvent(events: TimeEvent[], moment?: number) {
  if (moment === undefined) return -1;
  const params = new URLSearchParams(location.search);
  const at = params.get("at"),
    kind = params.get("timeKind");
  return events.findIndex((e) => matchesActivity(e, moment, at, kind));
}
function EventList({ events, state, moment, preview, pick, opened }: EventProps) {
  const { ref, start, end, style } = useWindow<HTMLDivElement>(events.length);
  const list = useRef<HTMLDivElement>(null);
  const active = preview ? events.indexOf(preview) : activeEvent(events, moment);
  // A closed dialog has no row height. Wait for the virtual list to reserve
  // the offscreen space before revealing a deep-linked result on first open.
  const measured = end === events.length || !!style.marginBottom;
  useLayoutEffect(() => {
    const parent = list.current;
    const row = ref.current?.firstElementChild?.getBoundingClientRect().height;
    if (!parent || !row || active < 0 || preview || !measured) return;
    const y = active * row;
    if (y < parent.scrollTop || y + row > parent.scrollTop + parent.clientHeight)
      parent.scrollTop = y - parent.clientHeight / 3;
  }, [active, opened, measured]);
  return (
    <div className="time-history-scroll" ref={list}>
      <div ref={ref} style={style}>
        {events.slice(start, end).map((event, i) => (
          <EventRow pick={pick} key={start + i} state={state} event={event} selected={start + i === active} />
        ))}
      </div>
    </div>
  );
}
// Each sample produces immutable events. Index only those actually searched;
// typing another character shouldn't reformat every clock and shell command.
const searchable = new WeakMap<TimeEvent, string>();
function activityText(e: TimeEvent) {
  const cached = searchable.get(e);
  if (cached !== undefined) return cached;
  const seq = e.ref ? `#${e.ref.entry.seq}` : "";
  const mail = e.message ? `message #${e.message} ${e.snippet ?? ""}` : "";
  const text =
    `${eventLane(e) ?? "Host"} ${activityType(e)} ${eventLabel(e)} ${localStamp(e.at)} ${seq} ${mail}`.toLowerCase();
  searchable.set(e, text);
  return text;
}
function useHistoryResults(events: TimeEvent[], pair: boolean) {
  const params = new URLSearchParams(location.search);
  const query = params.get("findActivity") ?? "";
  const selected = params.get("activityFeed");
  return useMemo(() => historyResults(events, pair, query, selected), [events, pair, query, selected]);
}
function historyResults(events: TimeEvent[], pair: boolean, query: string, selected: string | null) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const defaultFeed = pair ? "exchange" : terms.length || !events.some(signal) ? "all" : "signals";
  const filter =
    selected === "all" || selected === "issues" || selected === (pair ? "exchange" : "signals")
      ? selected
      : defaultFeed;
  const filtered = events
    .filter((e) => {
      if (filter === "signals" && !signal(e)) return false;
      if (filter === "exchange" && e.kind !== "handoff") return false;
      if (filter === "issues" && e.kind !== "fail") return false;
      if (!terms.length) return true;
      const text = activityText(e);
      return terms.every((term) => text.includes(term));
    })
    .reverse();
  return { query, filter, filtered };
}
function HistoryDates({ first, last }: { first: TimeEvent; last: TimeEvent | undefined }) {
  const shortDay = (e: TimeEvent) => new Date(e.at).toLocaleDateString([], { day: "numeric", month: "short" });
  const zone = new Intl.DateTimeFormat([], { timeZoneName: "short" })
    .formatToParts(first.at)
    .find((p) => p.type === "timeZoneName")?.value;
  return (
    <div className="time-day">
      <span>
        {last && shortDay(last) !== shortDay(first)
          ? `${shortDay(last)} – ${shortDay(first)}`
          : new Date(first.at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}
      </span>
      <span>{zone}</span>
    </div>
  );
}
function useHistoryTarget() {
  const desktop = useDesktopRail();
  const compact = useCompactRail();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setTarget(compact || !desktop ? null : document.getElementById("time-navigation"));
  }, [compact, desktop]);
  return target;
}
function HistoryCount({
  unavailable,
  ready,
  filter,
  count,
}: {
  unavailable: boolean | undefined;
  ready: boolean;
  filter: string;
  count: number;
}) {
  if (unavailable) return "Unavailable";
  if (!ready) return "Loading…";
  return countText(count, filter === "exchange" ? "message" : "event");
}
function HistoryScope({ filter, query }: { filter: string; query: string }) {
  if (filter !== "exchange" && !query) return null;
  return (
    <small className="time-scope">
      Messages sampled by send time · first 600 characters. Delayed arrivals may be missing.
    </small>
  );
}
function feedStatus(ready: boolean, unavailable: boolean | undefined, filter: string, mailStatus: string | undefined) {
  if (filter !== "exchange") return { ready, unavailable };
  return { ready: ready && mailStatus === "ready", unavailable: unavailable || mailStatus === "unavailable" };
}
function useHistoryDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  function open() {
    dialog.current!.showModal();
    dialog.current!.querySelector("input")?.focus();
    setOpened(true);
  }
  function pick(event: TimeEvent) {
    const view = dialog.current?.closest(".timeline-view");
    dialog.current?.close();
    showActivity(event);
    // A second visit to the same result does not change the playhead.
    if (view)
      requestAnimationFrame(() => {
        const bar = view.querySelector<HTMLElement>(".time-inspect-bar");
        bar?.scrollIntoView({ block: "start" });
        bar?.querySelector("button")?.focus({ preventScroll: true });
      });
  }
  return { dialog, open, opened, pick, close: () => setOpened(false) };
}
export function HistoryRail({
  ready,
  unavailable,
  pair,
  mailStatus,
  ...props
}: EventProps & { ready: boolean; unavailable?: boolean; pair: boolean; mailStatus: string | undefined }) {
  const target = useHistoryTarget();
  const sheet = useHistoryDialog();
  const { query, filter, filtered } = useHistoryResults(props.events, pair);
  const status = feedStatus(ready, unavailable, filter, mailStatus);
  const feeds: Record<string, string> = pair
    ? { exchange: "Exchange", all: "Activity", issues: "Issues" }
    : { signals: "Signals", all: "Activity", issues: "Issues" };
  const first = filtered[0];
  const find = (value: string) => timeRoute({ findActivity: value || null }, true);
  const nav = (
    <nav className="time-history" aria-label="Time events">
      <div className="time-history-head">
        <strong>Time</strong>
        <span>
          <HistoryCount {...status} filter={filter} count={filtered.length} />
        </span>
        {!target && (
          <button className="btn small" onClick={() => sheet.dialog.current?.close()}>
            Close
          </button>
        )}
      </div>
      <label className="time-find">
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          aria-hidden="true"
        >
          <circle cx="6.8" cy="6.8" r="4.7" />
          <path d="m10.4 10.4 3.7 3.7" />
        </svg>
        <input
          type="search"
          aria-label="Find activity"
          value={query}
          placeholder={filter === "exchange" ? "Find text, name or ID" : "Find activity or agent"}
          onChange={(e) => find(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && first) {
              e.preventDefault();
              sheet.pick(first);
            }
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              e.preventDefault();
              find("");
            }
          }}
        />
      </label>
      <div className="time-filters" role="group" aria-label="Filter events">
        {Object.entries(feeds).map(([key, label]) => (
          <button key={key} aria-pressed={filter === key} onClick={() => timeRoute({ activityFeed: key }, true)}>
            {label}
          </button>
        ))}
      </div>
      <HistoryScope filter={filter} query={query} />
      {first && <HistoryDates first={first} last={filtered.at(-1)} />}
      {status.ready && !filtered.length ? (
        <div className="time-no-events">
          <p>{filter === "exchange" ? "No matching messages in this sample" : "No matching activity"}</p>
          {props.events.length > 0 && (
            <button className="btn small" onClick={() => timeRoute({ activityFeed: "all", findActivity: null }, true)}>
              Show all activity
            </button>
          )}
        </div>
      ) : (
        <EventList key={`${filter}:${query}`} {...props} pick={sheet.pick} opened={sheet.opened} events={filtered} />
      )}
    </nav>
  );
  if (target) return createPortal(nav, target);
  return <HistoryBrowser {...{ sheet, nav, status }} feed={feeds[filter]!} count={filtered.length} />;
}
function HistoryBrowser({
  sheet,
  nav,
  status,
  feed,
  count,
}: {
  sheet: ReturnType<typeof useHistoryDialog>;
  nav: React.ReactNode;
  status: ReturnType<typeof feedStatus>;
  feed: string;
  count: number;
}) {
  return (
    <>
      <button className="time-browse" aria-haspopup="dialog" onClick={sheet.open} title="Find events in this window">
        Find events{" "}
        <span>
          {feed} · {status.unavailable ? "—" : status.ready ? count : "…"}
        </span>
      </button>
      <dialog ref={sheet.dialog} onClose={sheet.close} className="time-browser" aria-label="Find time events">
        {nav}
      </dialog>
    </>
  );
}
export function TimeEvents({ selection, ...props }: EventProps & { selection: Range | null }) {
  const events = selection
    ? props.events.filter((e) => (e.until ?? e.at) >= selection.from && e.at <= selection.to)
    : props.events;
  if (!events.length) return null;
  const moment = props.moment;
  const active = activeEvent(events, moment);
  const nearby =
    moment === undefined || selection
      ? []
      : events.filter((e, i) => i !== active && e.at <= moment && (e.until ?? e.at) >= moment);
  return (
    <section className="time-events">
      {nearby.length > 0 && (
        <>
          <div className="time-history-head">
            <strong>At the same time</strong>
            <span>{nearby.length}</span>
          </div>
          <EventList {...props} events={nearby} />
        </>
      )}
      <details key={selection ? "selection" : "activity"} open={Boolean(selection)}>
        <summary className="time-history-head">
          <strong>{selection ? "In this interval" : "All activity"}</strong>
          <span>{events.length}</span>
          <small>Drag across tracks to select time</small>
        </summary>
        <EventList {...props} events={selection ? events : events.toReversed()} />
      </details>
    </section>
  );
}
function Arrow({ forward = false }: { forward?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d={forward ? "m6 3 5 5-5 5" : "m10 3-5 5 5 5"} />
    </svg>
  );
}
export function TimeJumps({ events, moment }: Pick<EventProps, "events" | "moment">) {
  const failures = events.filter((e) => e.kind === "fail");
  if (!failures.length) return null;
  function jump(forward: boolean) {
    const prev = () => failures.findLast((e) => e.at < (moment ?? Infinity)) ?? failures.at(-1)!;
    const next = () =>
      moment === undefined ? failures.at(-1)! : (failures.find((e) => e.at > moment) ?? failures[0]!);
    const e = forward ? next() : prev();
    showActivity(e);
  }
  return (
    <div className="time-jumps" role="group" aria-label="Failures">
      <button aria-label="Previous failure" onClick={() => jump(false)}>
        <Arrow />
      </button>
      <button title="Next failure" onClick={() => jump(true)}>
        {countText(failures.length, "issue")}
      </button>
      <button aria-label="Next failure" onClick={() => jump(true)}>
        <Arrow forward />
      </button>
    </div>
  );
}

// The score is sampled by pixel, not a complete transcript. Only cite real entries inside
// the selected bounds, with a hard cap on owner lookups and chips for a long interval.
const MAX_REFS = 16;
function evidence(entries: Entry[], range: Range, ids: Map<string, string>) {
  const within = entries.filter((e) => ids.has(e.lane) && e.at >= range.from && e.at <= range.to);
  const sample =
    within.length <= MAX_REFS
      ? within
      : Array.from({ length: MAX_REFS }, (_, i) => within[Math.round((i * (within.length - 1)) / (MAX_REFS - 1))]!);
  return sample.map((e) => `entry:${ids.get(e.lane)}/${e.id}`);
}
function intervalSummary({ from, to }: Range, scope: string[] | undefined) {
  return `Time · ${stamp(from)} – ${stamp(to)}${scope?.length ? ` · ${scope.join(", ")}` : ""}`;
}
export function Interval({
  range,
  entries,
  ids,
  combined,
  ready,
  names,
}: {
  range: Range;
  entries: Entry[];
  ids: Map<string, string>;
  combined: boolean;
  ready: boolean;
  names: string[] | undefined;
}) {
  const { annotate } = useContext(Workspace);
  const { from, to } = range;
  const refs = evidence(entries, range, ids);
  const duration = to - from;
  const commit = commitIn(range);
  const summary = intervalSummary(range, names);
  const origin = commit ? `\n${commit.label} · ${commit.id} · ${stamp(commit.at)}` : "";
  function attach() {
    const text = refs.length
      ? `${summary}${origin}\n${countText(refs.length, "entry reference")} sampled in this interval.`
      : summary + origin;
    if (!annotate?.(text, refs)) showRefusal("Could not attach this interval to the draft.");
  }
  return (
    <section className="time-interval" aria-label="Selected interval">
      <div className="time-detail">
        <span className="label">Selection</span>
        {commit && (
          <span title={origin}>
            {commit.label} · {commit.id.slice(0, 8)}
          </span>
        )}
        <strong title={summary}>
          <time dateTime={stamp(from)}>{precision(from)}</time> – <time dateTime={stamp(to)}>{precision(to)}</time>
        </strong>
        <span>
          {duration < 1000 ? `${duration}ms` : lasted(duration)}
          {ready && refs.length > 0 ? ` · ${countText(refs.length, "sampled reference")}` : ""}
          {ready && combined && " · References omit names shared by multiple agents"}
        </span>
      </div>
      <div className="time-acts">
        <button className="btn small" onClick={() => timeRoute({ selection: null })}>
          Clear
        </button>
        <button className="btn" disabled={!ready || !annotate} onClick={attach}>
          <span aria-hidden="true">＋</span>Attach interval
        </button>
      </div>
    </section>
  );
}
