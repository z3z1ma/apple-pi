import { useContext, useRef, useId, useState, useEffect, type ReactNode, type Ref } from "react";
import { bareName, isHumanName } from "../core/trajectory-name.ts";
import { chatDetailPreference } from "../core/desktop-preferences.ts";
import { personalKey } from "./identity.ts";
import { decodePreference, savePreference } from "./preferences.ts";
import { go, paths } from "./route.ts";
import { pane } from "./pane.ts";
import { backgroundKind } from "./chat-focus.ts";
import type { CommandRecord } from "./api.ts";
import { assistantOf, callsOf, factsOf, type Item } from "./record-facts.ts";
import { ActivityWindow, TimeJump } from "./record-score.tsx";
import "./chat-focus.css";
import { LedgerMemory, ToolLedger, ledgerOf, duration, type LedgerFilter } from "./tool-ledger.tsx";

export type ChatDetail = ReturnType<typeof chatDetailPreference.parse>;
const preference = "apple-pi-chat-detail";
export function preferredChatDetail(): ChatDetail {
  return decodePreference(localStorage.getItem(personalKey(preference)), chatDetailPreference, "conversation");
}
const modes = {
  conversation: { label: "Conversation", next: "tools", rows: [] },
  tools: { label: "Tools", next: "full", rows: [6.5, 9.5] },
  full: { label: "Full", next: "conversation", rows: [5, 8, 11] },
} as const;

export function ChatFullscreen() {
  const [expanded, setExpanded] = useState(false);
  const label = expanded ? "Exit full screen chat" : "Full screen chat";
  useEffect(() => {
    if (!expanded) return;
    // Let the composer, Find and transient layers consume Escape first.
    function close(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
      if (document.querySelector("dialog[open], :popover-open")) return;
      event.preventDefault();
      setExpanded(false);
    }
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [expanded]);
  if (pane) return null;
  return (
    <button
      className="chat-fullscreen"
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      title={expanded ? `${label} · Esc` : label}
      onClick={() => setExpanded(!expanded)}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path
          d={
            expanded
              ? "M2 5.5h3.5V2M10.5 2v3.5H14M14 10.5h-3.5V14M5.5 14v-3.5H2"
              : "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
          }
        />
      </svg>
    </button>
  );
}

export function ChatMode({ detail, onChange }: { detail: ChatDetail; onChange: (detail: ChatDetail) => void }) {
  const { label, next, rows } = modes[detail];
  const hint = `Record detail: ${label}. Switch to ${modes[next].label}`;
  return (
    <button
      className="chat-mode"
      type="button"
      value={detail}
      aria-label={hint}
      title={hint}
      onClick={() => {
        onChange(next);
        savePreference(preference, next);
      }}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3.5 2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7l-4 3v-3a2 2 0 0 1-1.5-2V4a2 2 0 0 1 2-2Z" />
        {rows.map((y, i) => (
          <line key={y} x1="5" x2={i === rows.length - 1 ? 10.5 : 13} y1={y} y2={y} />
        ))}
      </svg>
    </button>
  );
}

const peerName = (name: unknown) =>
  typeof name === "string" &&
  Boolean(bareName(name)) &&
  !isHumanName(bareName(name)) &&
  !bareName(name).startsWith("person:");

function sendsToPeer(item: Item, call: ReturnType<typeof callsOf>[number]) {
  if (call.name !== "send") return false;
  const { to, request, answers, broadcast } = call.arguments ?? {};
  if (peerName(request) || (Array.isArray(to) && to.some(peerName))) return true;
  if (!broadcast && answers === undefined) return false;
  // Task broadcasts and implicit answers can have peer recipients without naming them in the call.
  return item.entries.some(({ entry }) => {
    if (entry.type !== "message" || entry.message.role !== "toolResult" || entry.message.toolCallId !== call.id)
      return false;
    const receipt = entry.message.content.find((block) => block.type === "text")?.text ?? "";
    return !entry.message.isError && /^Accepted message \d+ for [^\n]+ \((?:wakes|at next turn)\)/.test(receipt);
  });
}

function messageCount(items: Item[]) {
  let count = 0;
  for (const item of items) {
    if (item.entries[0].source === "peer") count++;
    count += callsOf(assistantOf(item)).filter((call) => sendsToPeer(item, call)).length;
  }
  return count;
}

export const backgroundLabel = (kind: ReturnType<typeof backgroundKind>) =>
  ({ peer: "Agent coordination", monitor: "Monitor activity", mixed: "Background activity" })[kind];

const plural = (count: number, noun: string, many = `${noun}s`) => `${count} ${count === 1 ? noun : many}`;

function activityCounts(messages: number, monitorLines: number, calls: number, items: number) {
  const counts = [
    messages && plural(messages, "message"),
    monitorLines && plural(monitorLines, "monitor line"),
    calls && plural(calls, "call"),
  ].filter(Boolean);
  return counts.length ? counts : [plural(items, "activity entry", "activity entries")];
}

function ActivityFacts({
  messages,
  monitorLines,
  items,
  turns,
  working,
  facts,
}: {
  messages: number;
  monitorLines: number;
  items: number;
  turns: number | undefined;
  working: boolean;
  facts: ReturnType<typeof factsOf>;
}) {
  return (
    <>
      {activityCounts(messages, monitorLines, facts.calls, items).map((count) => (
        <span key={count}>{count}</span>
      ))}
      {facts.calls > 0 && !messages && <span>{facts.took === "0s" ? "<1s" : facts.took}</span>}
      {turns !== undefined && <span>{plural(turns, "turn")}</span>}
      {(working || facts.running.length > 0) && <span className="coordination-working">working</span>}
    </>
  );
}

type ActivityFoldProps = {
  owner: string;
  items: Item[];
  open: boolean;
  working: boolean;
  onToggle: () => void;
  onInspect?: () => void;
  seeking?: boolean;
  children: ReactNode;
  tail?: ReactNode;
  renderItem?: (item: Item) => ReactNode;
  records: Map<string, CommandRecord>;
  now: number;
};

type CoordinationFoldProps = ActivityFoldProps & {
  turns?: number | undefined;
  fallback?: "peer" | "monitor" | undefined;
};

export function CoordinationFold({ items, turns, fallback, ...props }: CoordinationFoldProps) {
  return (
    <ActivityFold
      items={items}
      turns={turns}
      label={backgroundLabel(backgroundKind(items, fallback))}
      kind="coordination"
      {...props}
    />
  );
}

export function ToolActivityFold(props: ActivityFoldProps & { mixed?: boolean }) {
  const { mixed, ...rest } = props;
  return (
    <ActivityFold
      kind={mixed ? "mixed-activity" : "tool-activity"}
      label={mixed ? "Activity" : "Tool activity"}
      {...rest}
    />
  );
}

function useActivityFilter(items: Item[], seeking: boolean | undefined) {
  const memory = useContext(LedgerMemory);
  const [filter, setFilter] = useState<LedgerFilter>(() => {
    for (const item of items) {
      const saved = memory?.filters.get(item.entries[0].entry.id);
      if (saved) return saved;
    }
    return "All";
  });
  useEffect(() => {
    if (!memory) return;
    for (const item of items) {
      const id = item.entries[0].entry.id;
      if (filter === "All") memory.filters.delete(id);
      else memory.filters.set(id, filter);
    }
  }, [filter, items, memory]);
  const [restore, setRestore] = useState<LedgerFilter | null>(null);
  // A waveform jump can target a row hidden by the current filter.
  if (seeking && filter !== "All") {
    setRestore(filter);
    setFilter("All");
  }
  function changeFilter(next: LedgerFilter) {
    setRestore(null);
    setFilter(next);
  }
  return { filter, restore, changeFilter };
}

function needsLedger(
  items: Item[],
  records: Map<string, CommandRecord>,
  open: boolean,
  facts: ReturnType<typeof factsOf>,
) {
  if (!facts.calls && items.length <= 8) return false;
  if (open || facts.failed.length || items.length <= 8) return true;
  return items.some((item) => callsOf(assistantOf(item)).some((call) => records.get(call.id)?.mismatch));
}

function activitySummary({ items, records, now, open, renderItem }: ActivityFoldProps) {
  const first = items[0]!.entries[0].seq;
  const last = items.reduce((seq, item) => Math.max(seq, item.entries.at(-1)!.seq), first);
  const messages = messageCount(items);
  const monitorLines = items.filter((item) => item.entries[0].source === "watcher").length;
  const facts = factsOf(items, records, now);
  const ledger = renderItem && needsLedger(items, records, open, facts) ? ledgerOf(items, records, now) : null;
  const issues = ledger ? ledger.rows.filter((row) => row.failed).map((row) => row.item) : facts.failed;
  const expected = ledger?.rows.filter((row) => row.expected).length ?? 0;
  return {
    first,
    last,
    messages,
    monitorLines,
    ledger,
    issues,
    expected,
    facts: ledger ? { ...facts, took: duration(ledger.span) } : facts,
    toolsOnly: !messages && !monitorLines && facts.calls > 0,
  };
}

function IssueButton({
  owner,
  issues,
  ledger,
  open,
  filter,
  onToggle,
}: {
  owner: string;
  issues: Item[];
  ledger: boolean;
  open: boolean;
  filter: LedgerFilter;
  onToggle: (next: LedgerFilter) => void;
}) {
  const failure = issues[0]?.entries[0];
  if (!failure) return null;
  const pressed = ledger ? open && filter === "Issues" : undefined;
  return (
    <button
      className="fail-fact"
      type="button"
      title={
        !ledger ? `Open first issue · #${failure.seq}` : pressed ? "Show all activity" : "Show issues in this activity"
      }
      aria-pressed={pressed}
      onClick={
        !ledger ? () => go(paths.trajectory(owner, failure.entry.id)) : () => onToggle(pressed ? "All" : "Issues")
      }
    >
      {plural(issues.length, "issue")} {!ledger && <span aria-hidden="true">↗</span>}
    </button>
  );
}

type FoldProps = ActivityFoldProps & {
  turns?: number | undefined;
  label: string;
  kind: "coordination" | "tool-activity" | "mixed-activity";
};

function ActivityTrigger({
  fold,
  summary,
  trigger,
  content,
  toggle,
}: {
  fold: FoldProps;
  summary: ReturnType<typeof activitySummary>;
  trigger: Ref<HTMLButtonElement>;
  content: string;
  toggle: () => void;
}) {
  const { kind, open, label, items, turns, working } = fold;
  const { toolsOnly, messages, monitorLines, facts, expected } = summary;
  return (
    <button
      type="button"
      ref={trigger}
      className={`activity-fold ${kind}-fold`}
      aria-expanded={open}
      aria-controls={open ? content : undefined}
      title={open ? "Collapse activity" : "Show the entries behind this summary"}
      onClick={toggle}
    >
      <span className="activity-label">
        <b>{toolsOnly ? "Tool activity" : label}</b>
      </span>
      <span className="activity-facts">
        <ActivityFacts
          messages={messages}
          monitorLines={monitorLines}
          items={items.length}
          turns={turns}
          working={working}
          facts={facts}
        />
        {!!expected && (
          <span>
            {expected} expected {expected === 1 ? "failure" : "failures"}
          </span>
        )}
      </span>
      <span className="activity-action">{open ? "Hide" : "Show"}</span>
    </button>
  );
}

function ActivityFold(props: FoldProps) {
  const { owner, items, kind, open, onToggle, onInspect, seeking, children, renderItem, tail, records, now } = props;
  const content = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const { filter, restore, changeFilter } = useActivityFilter(items, seeking);
  if (!items.length) return null;
  const summary = activitySummary(props);
  const { first, last, ledger, issues } = summary;
  function toggle() {
    changeFilter("All");
    onToggle();
  }
  return (
    <div className={kind} data-open={open}>
      <article
        data-activity={first}
        className={`entry activity-summary ${kind}-summary`}
        data-seq={open ? undefined : first}
        data-last={open ? undefined : last}
      >
        <div className="mg">
          <b>#{first}</b>
        </div>
        <div className="activity-controls">
          <ActivityTrigger fold={props} summary={summary} trigger={trigger} content={content} toggle={toggle} />
          <IssueButton
            owner={owner}
            issues={issues}
            ledger={!!ledger}
            open={open}
            filter={filter}
            onToggle={(next) => {
              changeFilter(next);
              if (!open) onToggle();
              else onInspect?.();
            }}
          />
          {open && restore && (
            <button type="button" className="link" onClick={() => changeFilter(restore)}>
              Restore {restore} filter
            </button>
          )}
          <TimeJump name={owner} at={items[0]!.entries[0]} compact />
        </div>
      </article>
      {open && (
        <div
          id={content}
          onClickCapture={(event) => {
            if ((event.target as Element).closest(".ledger-row, .ledger-tabs button:not(.ledger-close)")) onInspect?.();
          }}
        >
          <ActivityWindow items={items} records={records} now={now}>
            {ledger && renderItem ? (
              <>
                <ToolLedger
                  ledger={ledger}
                  renderItem={renderItem}
                  filter={filter}
                  onFilter={changeFilter}
                  onCollapse={() => {
                    trigger.current?.focus({ preventScroll: true });
                    toggle();
                  }}
                />
                {tail}
              </>
            ) : (
              children
            )}
          </ActivityWindow>
        </div>
      )}
    </div>
  );
}
