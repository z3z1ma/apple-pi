import { actionTitle } from "./action-title.ts";
import { createContext, useContext, memo, useMemo, useState, useEffect, useRef, type ReactNode } from "react";
import { clock, type DeliveryDetails, type CommandRecord } from "./api.ts";
import { processExitTitle } from "./chat-focus.ts";
import { assistantOf, blocksText, duration, itemTiming, type Item, type endOf } from "./record-facts.ts";
import "./tool-ledger.css";

function callLabel(call: Parameters<typeof actionTitle>[0]) {
  const targets = call.arguments?.to;
  if (call.name === "send" && Array.isArray(targets) && targets.every((t) => typeof t === "string") && targets.length)
    return `To ${targets.join(", ")}`;
  return actionTitle(call);
}

function expectedFailure(record: CommandRecord | undefined) {
  return record?.expect === "failure" && record.state === "exited" && record.mismatch === 0;
}

function callOutcome(record: CommandRecord | undefined, status: ReturnType<typeof endOf>, error: boolean | undefined) {
  if (expectedFailure(record)) return { expected: status?.label };
  if (record?.mismatch && status?.ok) return { failed: "exit 0 ≠" };
  if (status && !status.ok) return { failed: status.label };
  return { failed: error ? "failed" : undefined };
}

function entryTitle({ entry, source }: Item["entries"][0], message: boolean, pid: string | undefined) {
  if (message) {
    const sender = entry.type === "custom_message" ? (entry.details as DeliveryDetails | undefined)?.sender : null;
    return sender ? `From ${sender}` : "Agent message";
  }
  if (source === "watcher") return pid ? `Process ${pid}` : "Monitor output";
  if (source !== "note") return "Record entry";
  return (entry.type === "custom_message" && processExitTitle(blocksText(entry.content))) || "Host note";
}

function monitorPid({ entry, source }: Item["entries"][0]) {
  const raw = source === "watcher" && entry.type === "custom_message" ? entry.content : null;
  return typeof raw === "string" ? /^Host: Process (\d+) stdout:/.exec(raw)?.[1] : undefined;
}

// An item is one addressable record. Parallel calls in the same assistant message
// share a disclosure, covering the earliest start through the last completion.
function ledgerRow(item: Item, records: Map<string, CommandRecord>, now: number) {
  const first = item.entries[0];
  let failed: string | undefined;
  let expected: string | undefined;
  let message = first.source === "peer";
  const monitor = first.source === "watcher";
  const labels: string[] = [];
  const timing = itemTiming(item, records, now, (call, record, status, error) => {
    const outcome = callOutcome(record, status, error);
    expected ??= outcome.expected;
    failed ??= outcome.failed;
    if (call.name === "send") message = true;
    labels.push(callLabel(call));
  });
  const pid = monitorPid(first);
  const title = labels.join(" · ") || entryTitle(first, message, pid);
  return {
    item,
    first,
    title,
    ...timing,
    failed,
    expected,
    message,
    monitor,
    pid,
    call: !!labels.length,
  };
}

export function ledgerOf(items: Item[], records: Map<string, CommandRecord>, now: number) {
  let start = Infinity;
  let end = -Infinity;
  const rows = items.map((item) => {
    const row = ledgerRow(item, records, now);
    start = Math.min(start, row.start);
    end = Math.max(end, row.end);
    return row;
  });
  return { rows, start, span: end - start };
}

type Ledger = ReturnType<typeof ledgerOf>;
function ticksOf(ms: number) {
  const scale = 10 ** Math.floor(Math.log10(ms / 4));
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * scale >= ms / 4) ?? 10) * scale;
  const ticks = [0];
  for (let t = step; t < ms * 0.83; t += step) ticks.push(t);
  return ticks;
}

// Only coalesce adjacent output from one process. Never cross a delivery or call boundary.
function batches(rows: Ledger["rows"]) {
  const result: Ledger["rows"][] = [];
  for (const row of rows) {
    const last = result.at(-1);
    if (row.pid && last && last[0]?.pid === row.pid && last.at(-1)!.first.seq + 1 === row.first.seq) last.push(row);
    else result.push([row]);
  }
  return result;
}
function LedgerStatus({ row }: { row: Ledger["rows"][number] }) {
  const { failed, expected, running, call } = row;
  let title: string;
  let indicator: ReactNode;
  if (failed) {
    title = failed === "exit 0 ≠" ? "Expected failure, got exit 0" : failed;
    indicator = failed;
  } else if (expected) {
    title = `Expected failure · ${expected}`;
    indicator = <span aria-label={title}>expected</span>;
  } else if (!call) {
    title = "Received";
    indicator = <span aria-label={title}>↓</span>;
  } else if (running) {
    title = "Working";
    indicator = "…";
  } else {
    title = "Succeeded";
    indicator = (
      <svg width="12" height="12" viewBox="0 0 12 12" role="img" aria-label={title}>
        <path d="M2 6l2.5 2.5L10 3" stroke="currentColor" fill="none" />
      </svg>
    );
  }
  return (
    <span className="ledger-status" title={title}>
      {indicator}
    </span>
  );
}

// Prepending can replace the first turn and its React subtree. Inspection belongs
// to the actual entries, not to the temporary page or mounted disclosure.
export const LedgerMemory = createContext<{
  rows: Set<string>;
  filters: Map<string, LedgerFilter>;
  target: string | undefined;
} | null>(null);
function useLedgerRow(rows: Ledger["rows"]) {
  const memory = useContext(LedgerMemory);
  const [expanded, setExpanded] = useState(() => rows.some((r) => memory?.rows.has(r.first.entry.id)));
  if (!expanded && memory?.target && rows.some((r) => r.first.entry.id === memory.target)) setExpanded(true);
  function toggle() {
    for (const r of rows) {
      if (expanded) memory?.rows.delete(r.first.entry.id);
      else memory?.rows.add(r.first.entry.id);
    }
    setExpanded(!expanded);
  }
  return { expanded, toggle };
}
function rowSummary(row: Ledger["rows"][number], end: number, title: string) {
  const detail = row.running ? "Working" : row.call ? duration(end - row.start) : "Received";
  return `#${row.first.seq}  ${title} · ${row.failed ?? row.expected ?? detail}`;
}
const rowSteps: Record<string, number> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };
function navigateRow(event: import("react").KeyboardEvent<HTMLButtonElement>) {
  if ([event.altKey, event.ctrlKey, event.metaKey, event.shiftKey].some(Boolean)) return;
  const step = rowSteps[event.key];
  if (!step && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  event.stopPropagation();
  const row = event.currentTarget;
  const rows = [...row.closest(".tool-ledger")!.querySelectorAll<HTMLButtonElement>(".ledger-row")];
  const next = step ? rows[rows.indexOf(row) + step] : rows.at(event.key === "Home" ? 0 : -1);
  next?.focus({ preventScroll: true });
  (next ?? row).scrollIntoView({ block: "nearest" });
}
// Only expanded rows (and authored prose) need the current transcript renderer.
// They still receive fresh callbacks, picks and deep-link state when the rest
// of the ledger skips a streaming update.
const ItemRenderer = createContext<(item: Item) => ReactNode>(() => null);
function LedgerItem({ item }: { item: Item }) {
  const render = useContext(ItemRenderer);
  return render(item);
}
function LedgerRow({
  detailed,
  rows,
  start,
  span,
  ticks,
}: Pick<Ledger, "start" | "span"> & {
  detailed: boolean;
  rows: Ledger["rows"];
  ticks: number[];
}) {
  const { expanded, toggle } = useLedgerRow(rows);
  const row = rows[0]!;
  const { first, item, failed, expected, call } = row;
  const last = rows.at(-1)!;
  const end = last.end;
  const title = rows.length > 1 ? `${row.title} · ${rows.length} lines` : row.title;
  if (!call && assistantOf(item)) return <LedgerItem item={item} />;
  const compact = !detailed && !expanded;
  const x = ((row.start - start) / span) * 100;
  const width = ((end - row.start) / span) * 100;
  return (
    <>
      <button
        type="button"
        className="ledger-row ledger-entry"
        data-seq={expanded ? undefined : first.seq}
        data-last={expanded ? undefined : last.item.entries.at(-1)!.seq}
        data-failed={!!failed}
        data-message={row.message}
        data-expected={!!expected}
        data-compact={compact}
        aria-expanded={expanded}
        onKeyDown={navigateRow}
        onClick={toggle}
      >
        {compact ? (
          rowSummary(row, end, title)
        ) : (
          <span className="ledger-cells">
            <span className="ledger-id">#{first.seq}</span>
            <span className="ledger-title" title={title}>
              {title}
            </span>
            <span className="ledger-track" aria-hidden="true">
              {ticks.map((t) => (
                <i key={t} style={{ left: `${(t / span) * 100}%` }} />
              ))}
              <b style={{ left: `min(${x}%, 100% - 3px)`, width: `${width}%` }} />
            </span>
            <span>{call ? duration(end - row.start) : clock(first.entry.timestamp)}</span>
            <LedgerStatus row={row} />
          </span>
        )}
      </button>
      {expanded && rows.map((r) => <LedgerItem key={r.first.seq} item={r.item} />)}
    </>
  );
}

// Keep every row's real button, search text and scroll anchor. Only mount
// the timing graphics and status icons near the viewport. Stable sequence
// bands keep focus and expanded contents intact across prepends and filtering.
function bands(rows: Ledger["rows"]) {
  const groups = new Map<number, Ledger["rows"][]>();
  for (const group of batches(rows)) {
    const key = Math.floor(group[0]!.first.seq / 64);
    const band = groups.get(key);
    if (band) band.push(group);
    else groups.set(key, [group]);
  }
  return groups;
}
function LedgerBand({
  groups,
  small,
  ...props
}: Omit<Parameters<typeof LedgerRow>[0], "rows" | "detailed"> & {
  groups: Ledger["rows"][];
  small: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (small || !node) return;
    const observer = new IntersectionObserver(([entry]) => setNear(Boolean(entry?.isIntersecting)), {
      root: node.closest(".log"),
      rootMargin: "800px 0px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [small]);
  return (
    <div ref={ref}>
      {groups.map((group) => (
        <LedgerRow key={group[0]!.first.seq} rows={group} detailed={small || near} {...props} />
      ))}
    </div>
  );
}

const LedgerBands = memo(function LedgerBands({
  rows,
  start,
  span,
  ticks,
}: Omit<Parameters<typeof LedgerRow>[0], "detailed">) {
  return [...bands(rows)].map(([key, groups]) => (
    <LedgerBand key={key} groups={groups} small={rows.length <= 100} {...{ start, span, ticks }} />
  ));
});

export type LedgerFilter = "All" | "Calls" | "Messages" | "Monitor" | "Issues";
export function ToolLedger({
  ledger,
  renderItem,
  filter,
  onFilter,
  onCollapse,
}: {
  ledger: Ledger;
  renderItem: (item: Item) => ReactNode;
  filter: LedgerFilter;
  onFilter: (next: LedgerFilter) => void;
  onCollapse: () => void;
}) {
  const { start, rows } = ledger;
  const memory = useContext(LedgerMemory);
  useEffect(() => {
    const target = memory?.target;
    if (target && rows.some((row) => row.first.entry.id === target)) memory.rows.add(target);
  }, [memory, rows]);
  const span = Math.max(1, ledger.span);
  const [unit, scale]: [string, number] =
    span < 1000 ? ["ms", 1] : span < 180000 ? ["s", 1000] : span < 7200000 ? ["m", 60000] : ["h", 3600000];
  const ticks = useMemo(() => ticksOf(span / scale).map((t) => t * scale), [span, scale]);
  const label = (t: number) => Number((t / scale).toPrecision(3));
  const sections = useMemo(
    () => ({
      All: rows,
      Calls: rows.filter((r) => r.call),
      Messages: rows.filter((r) => r.message),
      Monitor: rows.filter((r) => r.monitor),
      Issues: rows.filter((r) => r.failed),
    }),
    [rows],
  );
  const active = sections[filter].length ? filter : "All";
  const choices = (Object.keys(sections) as LedgerFilter[]).filter(
    (k) => k === "All" || (sections[k].length && sections[k].length !== rows.length),
  );
  const controls = rows.length > 8 || (choices.length > 1 && (active !== "All" || sections.Messages.length > 0));
  return (
    <div className="tool-ledger">
      {controls && (
        <div className="entry ledger-entry ledger-pin">
          <div className="activity-controls">
            <div className="ledger-tabs" role="group" aria-label="Filter activity entries">
              {choices.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={active === k}
                  onClick={(e) => {
                    const parent = e.currentTarget.closest(".tool-ledger")!;
                    const log = parent.closest(".log")!;
                    const shift = parent.getBoundingClientRect().top - log.getBoundingClientRect().top;
                    if (shift < 0) log.scrollTop += shift;
                    onFilter(k);
                  }}
                >
                  {k} <span>{sections[k].length}</span>
                </button>
              ))}
              <button
                className="ledger-close"
                type="button"
                aria-label="Collapse activity"
                title="Collapse activity"
                onClick={onCollapse}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M2 3h10M3 10l4-4 4 4" stroke="currentColor" strokeWidth="1.4" fill="none" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="entry ledger-entry" aria-hidden="true">
        <div className="activity-controls">
          <div className="ledger-axis">
            <div>
              {ticks.map((t) => (
                <span key={t} style={{ left: `${(t / span) * 100}%` }}>
                  {label(t)}
                </span>
              ))}
              <span style={{ left: "100%" }}>{`${label(ledger.span)}${unit}`}</span>
            </div>
          </div>
        </div>
      </div>
      <ItemRenderer.Provider value={renderItem}>
        <LedgerBands rows={sections[active]} start={start} span={span} ticks={ticks} />
      </ItemRenderer.Provider>
      <div className="entry ledger-entry">
        <div className="activity-controls ledger-bottom" />
      </div>
    </div>
  );
}
