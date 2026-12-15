import { humanAuthor } from "./identity.ts";
// The floor: the agents in the order of their need when the human arrives (what asks them, what failed, what was cut
// off, what works, then pinned and recently active quiet agents), as desks or as rows. While the human looks nothing
// drawn moves; a new agent takes the next free place. A desk is a fixed frame that reads like a short conversation:
// its newest text sits at the bottom and older turns are clipped from the top.
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as api from "./api.ts";
import type { BashDetails, DeliveryDetails, HostState, StoredEntry, TrajectoryInfo } from "./api.ts";
import { markSeen, openNeeds, pinsOf, useTiers, writtenThrough, type Need, type Tiers } from "./attention.ts";
import {
  activity,
  below,
  contextOf,
  dollars,
  focusOf,
  indexOf,
  Live,
  needOf,
  primaryAgents,
  stops,
  tokens,
  topOf,
  useNow,
} from "./facts.ts";
import { startAgent } from "./composer.tsx";
import { Path } from "./instruments.tsx";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, HumanMark, Mark, PinGlyph } from "./marks.tsx";
import { DescendantActions } from "./descendant-actions.tsx";
import { retryAgent } from "./agent-menu.tsx";
import { browserControl, Pin, roster, Unread } from "./rail.tsx";
import { When } from "./shell.tsx";
import { attachmentSummary, blocksText, deliveredWords, FEW, streamingText } from "./record-facts.ts";
export { streamingText } from "./record-facts.ts";
import { Words } from "./words.tsx";
import { go, paths, setParam } from "./route.ts";
import { terminalFacts } from "./terminal.tsx";
import { useWindow } from "./windowing.ts";
import "./floor.css";

// While text streams, its last word may be half written; it appears once it is whole.
const wholeWords = (text: string) => text.replace(/\S+$/, "").trimEnd();

// The newest text in a fixed frame: output while a command runs, else the reply as it streams, else the last reply.
export function Tail({
  t,
  partial,
  running,
}: {
  t: TrajectoryInfo;
  partial?: AgentSessionEvent | null | undefined;
  running: boolean;
}) {
  const bash =
    partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  const streamed = streamingText(partial);
  if (running && bash)
    return (
      <div className="tail out">
        <div className="clip">
          <pre>
            {bash.stdout.replace(/\n$/, "")}
            {bash.stderr && <span className="err">{bash.stderr.replace(/\n$/, "")}</span>}
          </pre>
        </div>
      </div>
    );
  if (streamed)
    return (
      <div className="tail words">
        <div className="clip">
          <Words text={wholeWords(streamed)}>
            <span className="caret" />
          </Words>
        </div>
      </div>
    );
  return t.last_text ? (
    <div className="tail words said">
      <div className="clip">
        <Words text={t.last_text.trim()} />
      </div>
    </div>
  ) : null;
}

// Each desk's newest entries, read once as a window at the end and then extended by the host's entry events, or by
// reading what came after when an event was missed.
const transcripts = new Map<string, StoredEntry[]>();

function useTranscript(name: string, last: number | null) {
  const [entries, setEntries] = useState(() => transcripts.get(name) ?? []);
  useEffect(
    () =>
      api.onHostEvent((event) => {
        if (event.type !== "entry" || event.trajectory !== name) return;
        const next = [...(transcripts.get(name) ?? []).filter((e) => e.seq !== event.entry.seq), event.entry];
        transcripts.set(name, next);
        setEntries(next);
      }),
    [name],
  );
  const have = entries.at(-1)?.seq;
  useEffect(() => {
    if (last === null || (have ?? -1) >= last) return;
    api.entriesWindow(name, have === undefined ? {} : { after: have }).then(
      (list) => {
        const next = [...(transcripts.get(name) ?? []).filter((e) => e.seq < (list[0]?.seq ?? Infinity)), ...list];
        transcripts.set(name, next);
        setEntries(next);
      },
      () => {},
    );
  }, [name, last, have]);
  return entries;
}

type Call = { id: string; name: string; command?: string | undefined; result?: ToolResultMessage };
type Part = { key: string; seq: number } & (
  | { kind: "said"; who: string | null; human?: string; text: string }
  | { kind: "words"; text: string }
  | { kind: "work"; calls: Call[] }
);

// A record as a desk tells it: who wrote to the agent, what it said, and its calls run together into one line of work.
function partsOf(entries: StoredEntry[]) {
  const parts: Part[] = [];
  const calls = new Map<string, Call>();
  for (const record of entries) {
    const { entry, seq } = record;
    const said = spokenPart(record);
    if (said) parts.push(said);
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "toolResult") {
      const call = calls.get(message.toolCallId);
      if (call) call.result = message;
    }
    if (message.role === "assistant") appendAssistant(parts, calls, entry.id, seq, message.content);
  }
  return parts;
}

function spokenPart({ entry, source, seq }: StoredEntry): Part | undefined {
  if (entry.type === "custom_message" && (source === "human" || source === "peer")) {
    const details = entry.details as DeliveryDetails | undefined;
    const value = deliveredWords(entry.content, details);
    const text = value.startsWith("From: ") ? value.split("\n\n").slice(1).join("\n\n") : value;
    return {
      kind: "said",
      key: entry.id,
      seq,
      who: details?.sender ?? null,
      human: humanAuthor(details),
      text: text.trim() || attachmentSummary(details),
    };
  }
  if (entry.type === "message" && entry.message.role === "user")
    return { kind: "said", key: entry.id, seq, who: null, text: blocksText(entry.message.content) };
  return undefined;
}

function appendAssistant(
  parts: Part[],
  calls: Map<string, Call>,
  key: string,
  seq: number,
  content: AssistantMessage["content"],
) {
  if (!Array.isArray(content)) return;
  const words = content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n\n")
    .trim();
  if (words) parts.push({ kind: "words", key, seq, text: words });
  for (const block of content.filter((block) => block.type === "toolCall")) {
    const last = parts.at(-1);
    const work = last?.kind === "work" ? last : { kind: "work" as const, key: `${key} work`, seq, calls: [] };
    if (work !== last) parts.push(work);
    const call = {
      id: block.id,
      name: block.name,
      command: typeof block.arguments?.command === "string" ? block.arguments.command : undefined,
    };
    work.calls.push(call);
    calls.set(block.id, call);
  }
}

// A desk shows the end of a command's output; the record holds the rest.
const tail = (text: string) => text.split("\n").slice(-FEW).join("\n");

const outputOf = (call: Call, partial?: AgentSessionEvent | null) => {
  const live =
    partial?.type === "tool_execution_update" && partial.toolCallId === call.id
      ? (partial.partialResult?.details as BashDetails | undefined)
      : undefined;
  const details = live ?? (call.result?.details as BashDetails | undefined);
  if (details && "stdout" in details)
    return { stdout: details.stdout.replace(/\n$/, ""), stderr: details.stderr.replace(/\n$/, "") };
  return call.result ? { stdout: blocksText(call.result.content).replace(/\n$/, ""), stderr: "" } : null;
};

// One line for a run of calls: how many, the last one, and how it ended.
function WorkLine({ calls }: { calls: Call[] }) {
  const last = calls.at(-1)!;
  const exit = (last.result?.details as BashDetails | undefined)?.exitCode;
  return (
    <p className="work">
      {calls.length > 1 && <span className="n">{calls.length} calls</span>}
      <code>{last.name === "bash" && last.command ? `$ ${last.command}` : last.name}</code>
      {!last.result ? (
        <span className="running">running</span>
      ) : typeof exit === "number" ? (
        <span className={`exit${exit === 0 ? "" : " bad"}`}>exit {exit}</span>
      ) : (
        last.result.isError && <span className="fail-fact">failed</span>
      )}
    </p>
  );
}

function Author({ state, who, human }: { state: HostState; who: string | null; human?: string | undefined }) {
  return who ? (
    <p className="by" data-agent={who}>
      <Mark state={state} name={who} size="xs" />
      {who}
    </p>
  ) : (
    <p className="by">
      <HumanMark size="xs" />
      {human ?? "human"}
    </p>
  );
}

// The desk's text: the latest turns of its record, as many as the frame holds, ending at what it says or runs now.
// Reading it here counts as seen once the last of it is wholly in view.
function Spoken({ part, state }: { part: Extract<Part, { kind: "said" }>; state: HostState }) {
  if (part.who?.includes("/"))
    return (
      <>
        <p className="by">Network · {part.who}</p>
        <p className="network-delivery">{part.text}</p>
      </>
    );
  return (
    <>
      <Author state={state} who={part.who} human={part.human} />
      <Words text={part.text.trim()} />
    </>
  );
}

function Conversation({
  state,
  t,
  partial,
  deferred,
}: {
  state: HostState;
  t: TrajectoryInfo;
  partial?: AgentSessionEvent | null | undefined;
  deferred: boolean;
}) {
  const entries = useTranscript(t.name, t.last_seq);
  const parts = useMemo(() => partsOf(entries), [entries]);
  const [turns, setTurns] = useState(1);
  const clip = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  const heads = parts.flatMap((part, i) => (part.kind === "said" ? [i] : []));
  const from = heads.length > turns ? (heads[heads.length - turns] ?? 0) : 0;
  const shown = parts.slice(from);
  const work = shown.findLast((part) => part.kind === "work");
  const call = work?.kind === "work" ? work.calls.findLast((c) => c.name === "bash") : undefined;
  const output = call && outputOf(call, partial);
  const streamed = wholeWords(streamingText(partial));
  const seen = entries.at(-1)?.seq;

  useLayoutEffect(() => {
    const more = () => {
      const fits = lines.current!.offsetHeight <= clip.current!.clientHeight;
      clip.current!.dataset.over = String(!fits);
      if (fits && from > 0) setTurns((n) => n + 1);
    };
    more();
    const observer = new ResizeObserver(more);
    observer.observe(clip.current!);
    return () => observer.disconnect();
  });

  useEffect(() => {
    const last = lines.current?.lastElementChild;
    if (!last || seen === undefined || deferred) return;
    const observer = new IntersectionObserver(
      ([e]) =>
        e &&
        e.intersectionRatio > 0.99 &&
        document.visibilityState === "visible" &&
        markSeen(t, seen, writtenThrough(t, entries, seen)),
      { threshold: 1 },
    );
    observer.observe(last);
    return () => observer.disconnect();
  }, [t.id, seen, streamed, deferred]);

  const drawn: ReactNode[] = shown.map((part) =>
    part.kind === "said" ? (
      <div key={part.key} className="said">
        <Spoken state={state} part={part} />
      </div>
    ) : part.kind === "words" ? (
      <div key={part.key} className="reply">
        <Author state={state} who={t.name} />
        <Words text={part.text} said={{ ref: `entry:${t.name}/${part.key}`, agent: t.name }} />
      </div>
    ) : (
      <div key={part.key} className="did">
        <WorkLine calls={part.calls} />
        {part === work && output && (output.stdout || output.stderr) && (
          <pre className="out">
            {tail(output.stdout)}
            {output.stderr && <span className="err">{tail(output.stderr)}</span>}
          </pre>
        )}
      </div>
    ),
  );
  if (streamed)
    drawn.push(
      <div key="streaming" className="reply">
        <Author state={state} who={t.name} />
        <Words text={streamed}>
          <span className="caret" />
        </Words>
      </div>,
    );
  return (
    <div className="talk">
      <div className="clip" ref={clip}>
        <div className="lines" ref={lines}>
          {drawn}
        </div>
      </div>
    </div>
  );
}

// What waits on the desk: the question it asks with the host's one control to answer, a failure with Retry,
// messages queued for it, its live sessions.
function Now({ state, t, needs }: { state: HostState; t: TrajectoryInfo; needs: Need[] }) {
  const doing = activity(state, t, 0);
  const browser = state.browsers?.find((b) => b.opened_by === t.name || b.driver === t.name);
  const terminal = state.terminals.find((term) => term.opened_by === t.name || term.controller === t.name);
  const ask = needs.find((need) => need.who === t.name);
  const reachable = useContext(Live);
  return (
    <div className="now">
      {t.pending > 0 && (
        <p className="pending">
          {t.pending} message{t.pending > 1 ? "s" : ""} queued
        </p>
      )}
      {browser && (
        <p className="term-fact pieces">
          <b>browser {browser.id.slice(0, 8)}</b>
          <span>{browserControl(browser.driver)}</span>
          {!ask && (
            <button className="link" onClick={() => go(paths.browser(browser.id))}>
              open
            </button>
          )}
        </p>
      )}
      {terminal && (
        <p className="term-fact pieces">
          <b>terminal {terminal.id.slice(0, 8)}</b>
          {terminalFacts(terminal)
            .split(" · ")
            .map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          {!ask && (
            <button className="link" onClick={() => go(paths.terminal(terminal.id))}>
              open
            </button>
          )}
        </p>
      )}
      {doing.failed && (
        <div className="desk-fail">
          <i className="fail-mark" />
          <p className="fail-fact" title={doing.detail}>
            {doing.detail}
          </p>
          <button className="btn small" disabled={!reachable} onClick={() => retryAgent(t.name)}>
            Retry
          </button>
        </div>
      )}
      {ask && (
        <div className="desk-ask">
          <i className="need-dot" />
          <p className="q">{ask.what}</p>
          <button className="btn small primary" disabled={!reachable} onClick={() => openNeeds(ask.key)}>
            Answer
          </button>
        </div>
      )}
    </div>
  );
}

function activityClass(t: TrajectoryInfo, doing: ReturnType<typeof activity>) {
  if (doing.needs && t.state !== "running") return "attn-fact";
  return doing.failed ? "fail-fact" : "";
}

function emptyDesk(t: TrajectoryInfo, doing: ReturnType<typeof activity>) {
  return t.last_seq === null && !t.pending && !doing.needs && !doing.failed && t.state === "idle";
}

function Desk({
  state,
  t,
  partial,
  now,
  fresh,
  needs,
  quiet,
  pinned,
  deferred,
}: {
  state: HostState;
  t: TrajectoryInfo;
  partial?: AgentSessionEvent | null | undefined;
  now: number;
  fresh: number;
  needs: Need[];
  quiet: boolean;
  pinned: boolean;
  deferred: boolean;
}) {
  const doing = activity(state, t, now);
  const live = Boolean(streamingText(partial)) || doing.foreground?.state === "running" || doing.ring === "inferring";
  return (
    <article
      className="desk"
      style={agentStyle(state, t.name)}
      data-name={t.name}
      data-live={live}
      data-quiet={quiet}
      data-empty={emptyDesk(t, doing)}
    >
      <div className="desk-top">
        <button className="desk-h" data-agent={t.name} onClick={() => go(paths.trajectory(t.name))}>
          <Mark state={state} name={t.name} size="lg" ring={quiet ? null : doing.ring} needs={doing.needs} />
          <span className="titles">
            <span className="nm">
              {t.name}
              {deferred && " · snoozed"}
            </span>
            {/* each fact is whole or absent: one that does not fit wraps onto the hidden second line */}
            <span className="state pieces">
              <b className={activityClass(t, doing)}>{doing.word}</b>
              {!doing.failed && doing.detail.split(" · ").map((fact, i) => fact && <span key={i}>{fact}</span>)}
              {t.state === "running" && doing.ask && (
                <span className="attn-fact">
                  asked you · {doing.ask.kind} {doing.ask.id}
                </span>
              )}
            </span>
          </span>
          <Unread count={fresh} />
        </button>
        <Pin t={t} pinned={pinned} />
      </div>
      <div className="desk-b">
        <Conversation state={state} t={t} partial={partial} deferred={deferred} />
        <Now state={state} t={t} needs={needs} />
      </div>
      <DeskFooter state={state} t={t} />
    </article>
  );
}

function DeskFooter({ state, t }: { state: HostState; t: TrajectoryInfo }) {
  const focus = focusOf(state, t.name);
  const context = t.inference ? contextOf(t.inference.readings) : null;
  const reachable = useContext(Live);
  return (
    <footer className="desk-f">
      {/* the less important facts drop first; spend and context are never cut */}
      <span className="facts pieces">
        <span className="spend">
          <span className="label">Spend</span>
          {dollars(t.cost)}
        </span>
        {context && (
          <span className="ctx" title="The host's estimate of the context its last inference sent">
            <span className="label">Context · est.</span>
            <span className="bar">
              <i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} />
            </span>
            {tokens(context.used)} / {tokens(context.window)}
          </span>
        )}
        <span className="model">
          <span className="label">Model</span>
          {(t.model ?? state.model).split("/").pop()}
          <span className="effort"> · effort {t.effort ?? "default"}</span>
        </span>
        {t.cwd !== state.cwd && <Path value={t.cwd} />}
        {focus && (
          <button className="link focus" title={focus.title} onClick={() => go(paths.task(focus.id))}>
            <span className="label">Task</span>
            {focus.title}
          </button>
        )}
      </span>
      <button
        className="btn small stop"
        disabled={!reachable}
        aria-label={`Stop ${t.name}`}
        aria-description={stops(state, t.name)}
        onClick={() => api.stopTrajectory(t.name)}
      >
        Stop
      </button>
    </footer>
  );
}

// The last line an agent wrote, as plain words.
const lastLine = (text: string | null) =>
  (text ?? "")
    .trim()
    .split("\n")
    .filter((line) => line.trim())
    .at(-1)
    ?.replace(/^\s*([-*>#]+|\d+\.)\s+/, "")
    .replace(/[*`]/g, "") ?? "";

// One line per agent: its mark and state, its purpose, the last line it wrote or ran, spend, age, and the control its
// ask needs.
function Lane({
  state,
  t,
  now,
  fresh,
  needs,
  quiet,
  pinned,
}: {
  state: HostState;
  t: TrajectoryInfo;
  now: number;
  fresh: number;
  needs: Need[];
  quiet: boolean;
  pinned: boolean;
}) {
  const doing = activity(state, t, now);
  const ask = needs.find((need) => need.who === t.name);
  return (
    <div className="lane" style={agentStyle(state, t.name)} data-name={t.name} data-quiet={quiet}>
      <button className="lane-open" data-agent={t.name} onClick={() => go(paths.trajectory(t.name))}>
        <Mark state={state} name={t.name} size="sm" ring={quiet ? null : doing.ring} needs={doing.needs} />
        <span className="nm">
          <span className="name">{t.name}</span>
          {pinned && <PinGlyph on />}
        </span>
        <span className={`word ${activityClass(t, doing)}`} title={doing.words}>
          {doing.word}
        </span>
        <span className="line">
          {t.purpose && <span className="purpose">{t.purpose}</span>}
          <LaneLast t={t} ask={ask} doing={doing} />
        </span>
        <span className="unread">{fresh > 0 && `${fresh} new`}</span>
        <span className="cost">{dollars(t.cost)}</span>
        <span className="age">{t.last_entry_at && <When at={t.last_entry_at} />}</span>
      </button>
      <LaneActions t={t} ask={ask} failed={doing.failed} />
    </div>
  );
}

function LaneActions({ t, ask, failed }: { t: TrajectoryInfo; ask: Need | undefined; failed: boolean }) {
  const reachable = useContext(Live);
  return (
    <>
      {ask && (
        <button className="btn small primary" disabled={!reachable} onClick={() => openNeeds(ask.key)}>
          Answer
        </button>
      )}
      {failed && !ask && (
        <button className="btn small" disabled={!reachable} onClick={() => retryAgent(t.name)}>
          Retry
        </button>
      )}
    </>
  );
}

function LaneLast({ t, ask, doing }: { t: TrajectoryInfo; ask: Need | undefined; doing: ReturnType<typeof activity> }) {
  const command = doing.foreground ?? doing.watcher;
  return (
    <>
      {ask ? (
        <span className="last">{ask.what}</span>
      ) : doing.failed ? (
        <span className="last fact fail-fact">{doing.detail}</span>
      ) : command ? (
        <code className="last fact">$ {command.command}</code>
      ) : (
        <span className="last">{lastLine(t.last_text)}</span>
      )}
    </>
  );
}

function Lanes({
  state,
  drawn,
  now,
  fresh,
  needs,
  quiet,
  pins,
}: {
  state: HostState;
  drawn: TrajectoryInfo[];
  now: number;
  fresh: Map<string, number>;
  needs: Need[];
  quiet: Set<string>;
  pins: Set<string>;
}) {
  const { ref, start, end, style } = useWindow<HTMLDivElement>(drawn.length);
  return (
    <div className="lanes" ref={ref} style={style}>
      {drawn.slice(start, end).map((t) => (
        <Lane
          key={t.name}
          state={state}
          t={t}
          now={now}
          fresh={fresh.get(t.name)!}
          needs={needs}
          quiet={quiet.has(t.name)}
          pinned={pins.has(t.name)}
        />
      ))}
    </div>
  );
}

// What changed since the human last looked, each clause naming what it counts.
function Since({ state, needs, changed, now }: { state: HostState; needs: Need[]; changed: Set<string>; now: number }) {
  const agents = primaryAgents(state).filter((t) => changed.has(t.name));
  const finished = agents.filter((t) => ["finished", "settled"].includes(activity(state, t, now).word));
  const interrupted = agents.filter((t) => activity(state, t, now).word === "interrupted");
  const failed = agents.filter((t) => activity(state, t, now).failed);
  const asking = needs.filter((need) => need.who && changed.has(need.who));
  const clauses = [
    {
      verb: asking.length > 1 ? "ask you" : "asks you",
      items: asking.map((need) => ({ key: need.key, name: need.who!, open: need.act })),
    },
    {
      verb: "failed",
      items: failed.map((t) => ({ key: t.name, name: t.name, open: () => go(paths.trajectory(t.name)) })),
    },
    {
      verb: "interrupted",
      items: interrupted.map((t) => ({ key: t.name, name: t.name, open: () => go(paths.trajectory(t.name)) })),
    },
    {
      verb: "finished",
      items: finished.map((t) => ({ key: t.name, name: t.name, open: () => go(paths.trajectory(t.name)) })),
    },
  ].filter((clause) => clause.items.length);
  if (!clauses.length) return null;
  return (
    <p className="since fact-line">
      <span className="label">Since you looked</span>
      {clauses.map((clause) => (
        <span key={clause.verb} className={`clause ${clause.verb.replace(/ /g, "-")}`}>
          <span>
            <b>{clause.items.length}</b> {clause.verb}
          </span>
          {clause.items.slice(0, 2).map((item) => (
            <button key={item.key} className="link" data-agent={item.name} onClick={item.open} title={item.name}>
              <Mark state={state} name={item.name} size="xs" />
              <span>{item.name}</span>
            </button>
          ))}
        </span>
      ))}
    </p>
  );
}

// The quiet agents on marks with names, grouped under their top-level agent when there is more than one group, on one
// line; what does not fit is counted, and the count opens them all. An agent that came onto a desk keeps its empty
// slot until the view changes, so no name on the bench moves.
function Bench({
  state,
  agents,
  grouped,
  away,
}: {
  state: HostState;
  agents: TrajectoryInfo[];
  grouped: boolean;
  away: Set<string>;
}) {
  const line = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(0);
  const [open, setOpen] = useState(false);
  // No item is narrower than the widest spacing step, so the line never holds more than its width in those steps.
  const [room, setRoom] = useState(0);
  const groupsOf = (list: TrajectoryInfo[]) => {
    const groups = new Map<string, TrajectoryInfo[]>();
    for (const t of list) {
      const top = grouped ? (topOf(state, t) ?? t).name : "";
      groups.set(top, [...(groups.get(top) ?? []), t]);
    }
    return groups;
  };
  const groups = groupsOf(agents.slice(0, room + away.size));
  const named = groups.size > 1 && groups.size < agents.length;
  useLayoutEffect(() => {
    const element = line.current!;
    const measure = () => {
      setRoom(Math.ceil(element.clientWidth / parseFloat(getComputedStyle(element).getPropertyValue("--s6"))));
      const fits = [...element.querySelectorAll<HTMLElement>(".bench-item:not([hidden])")].filter(
        (item) => item.offsetTop < element.clientHeight,
      ).length;
      setOver(agents.filter((t) => !away.has(t.name)).length - fits);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [agents.length, away.size, room]);
  const list = (all: boolean) =>
    [...(all ? groupsOf(agents) : groups)].map(([top, members]) => (
      <span key={top} className="bench-group">
        {members.map((t, i) => {
          const item = (
            <button
              key={t.name}
              className="bench-item"
              data-name={all ? undefined : t.name}
              data-agent={t.name}
              hidden={away.has(t.name)}
              onClick={() => go(paths.trajectory(t.name))}
            >
              <Mark state={state} name={t.name} size="xs" />
              {t.name}
            </button>
          );
          // A group's name travels with its first agent, so it never ends a line alone.
          return named && i === 0 ? (
            <span key={t.name} className="bench-lead">
              <span className="bench-of label">{top}</span>
              {item}
            </span>
          ) : (
            item
          );
        })}
      </span>
    ));
  return (
    <section className="bench" aria-label="Bench">
      <h2 className="label">
        Bench <span className="count">{agents.filter((t) => !away.has(t.name)).length}</span>
      </h2>
      <div className="bench-line" ref={line}>
        {list(false)}
      </div>
      <button
        className="bench-more"
        popoverTarget="bench-all"
        aria-label={`Show bench, ${over} more agents`}
        hidden={over === 0}
      >
        +{over}
      </button>
      <div popover="auto" id="bench-all" className="bench-all" onToggle={(event) => setOpen(event.newState === "open")}>
        {open && list(true)}
      </div>
    </section>
  );
}

// The columns of desks, set by the floor's width.
function useColumns() {
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(0);
  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() =>
      setCols(element.clientWidth < 560 ? 1 : element.clientWidth < 900 ? 2 : 3),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [box, cols] as const;
}

type Density = "desks" | "rows";
const switchDensity = (to: Density) => setParam("density", to);

type FloorPlan = { at: string; density: Density; drawn: string[]; bench: string[]; changed: Set<string> };

function initialPlan({
  state,
  tiers,
  place,
  at,
  cols,
  kept,
  seated,
  changed,
  params,
}: {
  state: HostState;
  tiers: Tiers;
  place: Map<string, number>;
  at: string;
  cols: number;
  kept: TrajectoryInfo[];
  seated: TrajectoryInfo[];
  changed: string[];
  params: URLSearchParams;
}): FloorPlan {
  const ranks = new Map(
    seated.map((t) => [t.name, tiers.snoozed.has(t.name) ? 6 : tiers.quiet.has(t.name) ? 5 : needOf(state, t)]),
  );
  const first = [...seated].sort(
    (a, b) => ranks.get(a.name)! - ranks.get(b.name)! || place.get(a.name)! - place.get(b.name)!,
  );
  const sat = new Set(seated);
  const rest = kept
    .filter((t) => !sat.has(t))
    .sort((a, b) => (b.last_entry_at ?? "").localeCompare(a.last_entry_at ?? ""));
  // Desks while every desk is in view; rows once they would not be.
  const requested = params.get("density");
  const density =
    requested === "desks" || requested === "rows" ? requested : seated.length <= cols * 2 ? "desks" : "rows";
  const drawn = [...first, ...(density === "rows" ? rest : rest.slice(0, Math.max(0, cols - first.length)))].map(
    (t) => t.name,
  );
  const onFloor = new Set(drawn);
  return {
    at,
    density,
    drawn,
    bench: kept.map((t) => t.name).filter((name) => !onFloor.has(name)),
    changed: new Set(changed),
  };
}

function extendPlan(
  plan: FloorPlan,
  kept: TrajectoryInfo[],
  keptNames: Set<string>,
  seated: TrajectoryInfo[],
  changed: string[],
) {
  const wanted = plan.density === "rows" ? kept : seated;
  const drawn = plan.drawn.filter((name) => keptNames.has(name));
  const onFloor = new Set(drawn);
  plan.drawn = [...drawn, ...wanted.map((t) => t.name).filter((name) => !onFloor.has(name))];
  for (const name of changed) plan.changed.add(name);
  return plan;
}

function useFloorPlan(state: HostState, tiers: Tiers | null, pins: Set<string>, cols: number) {
  // What the floor drew when the human arrived; it changes only by adding, until they navigate again.
  const held = useRef<FloorPlan | null>(null);
  const params = new URLSearchParams(location.search);
  const { byName, order: place } = indexOf(state);
  const lead = byName.get(params.get("team") ?? "");
  const order = lead
    ? [lead, ...below(state, lead.name)].filter((t) => !t.sideThread)
    : roster(state).map(({ t }) => t);
  const ready = tiers !== null && cols > 0;
  const kept = tiers ? order.filter((t) => !tiers.done.has(t.name)) : [];
  const keptNames = new Set(kept.map((t) => t.name));
  const fresh = new Map(order.map((t) => [t.name, tiers?.unseen.get(t.name) ?? 0]));
  if (tiers && ready) {
    const seated = kept.filter((t) => (!tiers.quiet.has(t.name) && !tiers.snoozed.has(t.name)) || pins.has(t.name));
    const at = `${location.pathname}${location.search} ${cols}`;
    const changed = order.filter((t) => (fresh.get(t.name) ?? 0) > 0 && !tiers.snoozed.has(t.name)).map((t) => t.name);
    held.current =
      held.current?.at === at
        ? extendPlan(held.current, kept, keptNames, seated, changed)
        : initialPlan({ state, tiers, place, at, cols, kept, seated, changed, params });
    for (const name of tiers.snoozed.keys()) held.current.changed.delete(name);
  }
  return readPlan(held.current, ready, byName, kept, tiers, lead, order, fresh);
}

function readPlan(
  held: FloorPlan | null,
  ready: boolean,
  byName: Map<string, TrajectoryInfo>,
  kept: TrajectoryInfo[],
  tiers: Tiers | null,
  lead: TrajectoryInfo | undefined,
  order: TrajectoryInfo[],
  fresh: Map<string, number>,
) {
  const density = held?.density ?? "desks";
  const drawn = held && ready ? held.drawn.map((name) => byName.get(name)!) : [];
  const benched = new Set(held?.bench);
  const bench = held && ready ? kept.filter((t) => benched.has(t.name)) : [];
  const active = tiers ? kept.filter((t) => !tiers.quiet.has(t.name)) : [];
  return { density, drawn, bench, lead, fresh, ready, active, order, kept, changed: held?.changed };
}

function useDensitySwitch(density: Density) {
  const other: Density = density === "desks" ? "rows" : "desks";
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "v" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target) ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      switchDensity(other);
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [other]);
}

function FloorHeader({
  state,
  floor,
  tiers,
  needs,
  now,
}: {
  state: HostState;
  tiers: Tiers | null;
  floor: ReturnType<typeof useFloorPlan>;
  needs: Need[];
  now: number;
}) {
  const { lead, order, active, kept, density, changed } = floor;
  const activities = active.map((t) => activity(state, t, now));
  const asking = activities.filter((doing) => doing.needs).length;
  const failed = activities.filter((doing) => doing.failed).length;
  return (
    <header className="floor-head">
      <h1 className={lead ? "floor-title team-title" : "floor-title"}>
        {lead ? (
          <>
            <span className="label">Team</span>
            <Mark state={state} name={lead.name} size="sm" />
            <span className="team-name">{lead.name}</span>
          </>
        ) : (
          "Floor"
        )}
      </h1>
      <p className="fact-line">
        {lead && <span>{order.length} agents</span>}
        <span>
          <b>{active.length}</b> active
        </span>
        <span>
          <b>{kept.length - active.length}</b> quiet
        </span>
        {asking > 0 && (
          <span className="attn-fact">
            <b>{asking}</b> {asking === 1 ? "asks" : "ask"} you
          </span>
        )}
        {failed > 0 && (
          <span className="fail-fact">
            <b>{failed}</b> failed
          </span>
        )}
      </p>
      {lead && (
        <>
          <button className="link all" onClick={() => go(paths.floor)}>
            All agents
          </button>
          {tiers && <DescendantActions state={state} lead={lead} tiers={tiers} needs={needs} />}
        </>
      )}
      <span className="density" role="group" aria-label="Density">
        <button className="btn small" aria-pressed={density === "desks"} onClick={() => switchDensity("desks")}>
          Desks
        </button>
        <button className="btn small" aria-pressed={density === "rows"} onClick={() => switchDensity("rows")}>
          Rows
        </button>
        <Kbd of={KEYS.floor.density} />
      </span>
      {changed && <Since state={state} needs={needs} changed={changed} now={now} />}
    </header>
  );
}

export function Floor({
  state,
  partials,
  needs,
}: {
  state: HostState;
  partials: Record<string, AgentSessionEvent | null>;
  needs: Need[];
}) {
  const tiers = useTiers(state, needs);
  const pins = pinsOf(state);
  const now = useNow();
  const [box, cols] = useColumns();
  const floor = useFloorPlan(state, tiers, pins, cols);
  const { density, drawn, bench, lead, fresh, ready } = floor;
  useDensitySwitch(density);
  return (
    <section className="floor-view" data-density={density}>
      <FloorHeader tiers={tiers} state={state} floor={floor} needs={needs} now={now} />
      <div className="floor-desks" ref={box}>
        {drawn.length > 0 && density === "desks" && (
          <div className="floor">
            {drawn.map((t) => (
              <Desk
                key={t.name}
                state={state}
                t={t}
                partial={partials[t.name]}
                now={now}
                deferred={tiers!.snoozed.has(t.name)}
                fresh={fresh.get(t.name)!}
                needs={needs}
                quiet={tiers!.quiet.has(t.name)}
                pinned={pins.has(t.name)}
              />
            ))}
          </div>
        )}
        {drawn.length > 0 && density === "rows" && (
          <Lanes state={state} drawn={drawn} now={now} fresh={fresh} needs={needs} quiet={tiers!.quiet} pins={pins} />
        )}
        {ready && !drawn.length && (
          <div className="floor-empty">
            <p>No agents on the floor</p>
            {!lead && (
              <button className="btn primary" onClick={() => startAgent(state)}>
                Start an agent
              </button>
            )}
          </div>
        )}
      </div>
      {density === "desks" && bench.length > 0 && (
        <Bench state={state} agents={bench} grouped={!lead} away={new Set(drawn.map((t) => t.name))} />
      )}
    </section>
  );
}
