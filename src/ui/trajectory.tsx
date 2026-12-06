// A trajectory's record, read as a document: a margin of host facts beside each item's body. A tool call and its
// result are one item: a printed line with the outcome, its output beneath. Every message opens with its author.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import { bytes, clock, type BashDetails, type CommandRecord, type DeliveryDetails, type HostState, type Inference, type ScriptCall, type StoredEntry, type TrajectoryInfo } from "./api.ts";
import { markSeen, useSeen } from "./attention.ts";
import { busy, contextOf, dollars, elapsed, focusOf, Live, tokens, useNow } from "./facts.ts";
import { streamingText } from "./floor.tsx";
import { RefChip, Workspace } from "./instruments.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import { TimeBand } from "./timeline.tsx";
import "./record.css";

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
export const blocksText = (content: unknown) =>
  typeof content === "string" ? content : (content as any[]).map((block) => (block.type === "text" ? block.text : text(block))).join("\n\n");

// Lines picked inside one entry's output: the entry that holds the output, which stream, and a 1-based range.
export type LineSelection = { entry: string; stream: string; from: number; to: number };
type Selecting = { selection: LineSelection | null; select: (selection: LineSelection | null) => void };

const lineRef = (name: string, s: LineSelection) => `entry:${name}/${s.entry}#${s.stream ? `${s.stream}:` : ""}L${s.from}-L${s.to}`;

const lineOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(".ln");

// Output with numbered lines. Lines are picked with the mouse or, with the output focused, with the arrow keys.
// Output taller than the record folds to its end, so the call line and the end of its output fit on one screen.
export function Output({ value, kind = "", entry, selecting }: { value: string; kind?: "stdout" | "stderr" | ""; entry?: string; selecting?: Selecting }) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const frame = useRef<HTMLPreElement>(null);
  const lines = value.replace(/\n$/, "").split("\n");
  const picked = selecting?.selection && selecting.selection.entry === entry && selecting.selection.stream === kind ? selecting.selection : null;
  useLayoutEffect(() => {
    const element = frame.current!;
    setOverflows(element.scrollHeight > element.clientHeight + 1 || open);
    if (!open) element.scrollTop = element.scrollHeight;
  }, [value, open]);

  function pick(from: number, to: number) {
    if (entry && selecting) selecting.select({ entry, stream: kind, from: Math.min(from, to), to: Math.max(from, to) });
  }
  function onMouseUp() {
    const chosen = getSelection();
    if (!chosen || chosen.isCollapsed) return;
    const [a, b] = [lineOf(chosen.anchorNode), lineOf(chosen.focusNode)];
    if (a && b && frame.current?.contains(a) && frame.current.contains(b)) pick(Number(a.dataset.n), Number(b.dataset.n));
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && picked) return selecting!.select(null);
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const head = picked ? (picked.to === picked.from || step > 0 ? picked.to : picked.from) : step > 0 ? 0 : lines.length + 1;
    const next = Math.min(lines.length, Math.max(1, head + step));
    const anchor = picked && event.shiftKey ? (head === picked.to ? picked.from : picked.to) : next;
    pick(anchor, next);
    frame.current?.querySelector(`[data-n="${next}"]`)?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className={`output ${kind}`}>
      {kind && <span className="stream-label">{kind}</span>}
      <pre
        ref={frame}
        className={`${kind === "stderr" ? "err-lines" : ""}${open ? " open" : ""}`}
        tabIndex={entry ? 0 : undefined}
        aria-label={entry ? `${kind || "output"}, ${lines.length} lines; arrow keys pick lines` : undefined}
        onMouseUp={entry ? onMouseUp : undefined}
        onKeyDown={entry ? onKeyDown : undefined}
      >
        {lines.map((line, i) => (
          <span key={i} className={`ln${picked && i + 1 >= picked.from && i + 1 <= picked.to ? " picked" : ""}`} data-n={i + 1}>
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
      {overflows && (
        <button className="fold" onClick={() => setOpen(!open)}>
          {open ? "fold to the end" : `${lines.length} lines · ${bytes(new Blob([value]).size)} · show all`}
        </button>
      )}
    </div>
  );
}

function BashOutput({ details, entry, selecting }: { details: BashDetails; entry?: string; selecting?: Selecting }) {
  if (!details.stdout && !details.stderr) return null;
  return (
    <div className="rail-out">
      {details.stdout && <Output value={details.stdout} kind="stdout" entry={entry} selecting={selecting} />}
      {details.stderr && <Output value={details.stderr} kind="stderr" entry={entry} selecting={selecting} />}
    </div>
  );
}

function SqlRows({ value, entry, selecting }: { value: string; entry: string; selecting: Selecting }) {
  try {
    const { columns, rows } = JSON.parse(value);
    if (!Array.isArray(columns) || !Array.isArray(rows)) throw new Error();
    return (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>{columns.map((c: string, i: number) => <th key={i}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row: unknown[], i: number) => (
              <tr key={i}>{row.map((cell, j) => <td key={j}>{text(cell)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } catch {
    return <Output value={value} entry={entry} selecting={selecting} />;
  }
}

const seconds = (from: string | null, to: string | null) => (from && to ? `${((Date.parse(to) - Date.parse(from)) / 1000).toFixed(1)}s` : null);

const VERB: Record<CommandRecord["state"], string> = {
  queued: "Queued",
  running: "Running",
  exited: "Ran",
  timed_out: "Timed out",
  failed: "Could not start",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
};

// A call's result as the item needs it: the entry that holds it, its text, and whether the host recorded an error.
type Outcome = { entry: StoredEntry; message: any; value: string };

function outcomeOf(entry: StoredEntry): Outcome {
  const message = (entry.entry as any).message;
  return { entry, message, value: blocksText(message.content) };
}

// Operations whose result is a one-line acknowledgment printed on the call's line; start and fork already say it.
const ACKNOWLEDGED = new Set(["start", "fork", "send", "link", "create_task", "work_on", "leave_task", "set_task_status"]);

function BashCall({ args, record, outcome, live, scripts, selecting }: { args: any; record?: CommandRecord; outcome?: Outcome; live?: BashDetails; scripts: ReactNode; selecting: Selecting }) {
  const now = useNow();
  const details: BashDetails | undefined = outcome?.message.details?.command !== undefined ? outcome.message.details : undefined;
  if (args.terminal)
    return (
      <div className="tool-call" data-tool="bash">
        <p className="tool-line" data-tool="bash">
          <span className="dot" />
          <span className="verb">Typed into terminal {String(args.terminal).slice(0, 8)}</span>
          <code>{args.command || "(nothing, observed only)"}</code>
          {args.private_step && <span className="attn-fact">asked you for a private step</span>}
        </p>
        {scripts}
        {outcome && (
          <div className="rail-out">
            <Output value={outcome.value} entry={outcome.entry.entry.id} selecting={selecting} />
          </div>
        )}
      </div>
    );
  const verb = record ? (record.state === "running" && record.background ? "Runs in the background" : VERB[record.state]) : outcome ? "Called bash" : "Calling bash";
  return (
    <div className="tool-call" data-tool="bash">
      <p className={`tool-line${record?.state === "queued" ? " queued-fact" : ""}`} data-tool="bash">
        <span className={`dot${record?.state === "running" ? " run" : ""}`} />
        <span className="verb">{verb}</span>
        <code className="cmd">{args.command}</code>
        {record?.exit_code != null && <span className={`exit${record.exit_code === 0 ? "" : " bad"}`}>exit {record.exit_code}</span>}
        {record?.state === "running" && record.started_at && <span>{elapsed(record.started_at, now)}</span>}
        {record && seconds(record.started_at, record.ended_at) && <span>{seconds(record.started_at, record.ended_at)}</span>}
        {record?.expect && <span className={record.mismatch ? "fail-fact" : ""}>expected {record.expect}</span>}
        {record && <span>command {record.id}</span>}
        {record?.steer_lines ? <span>each stdout line wakes it</span> : null}
      </p>
      {scripts}
      {details ? <BashOutput details={details} entry={outcome!.entry.entry.id} selecting={selecting} /> : live ? <BashOutput details={live} /> : null}
      {outcome && !details && <div className="rail-out"><Output value={outcome.value} entry={outcome.entry.entry.id} selecting={selecting} /></div>}
    </div>
  );
}

function OperationCall({ block, outcome, live, scripts, selecting }: { block: any; outcome?: Outcome; live?: any; scripts: ReactNode; selecting: Selecting }) {
  const { message, ...rest } = block.arguments ?? {};
  const target = (block.name === "start" || block.name === "fork") && typeof rest.name === "string" ? rest.name : null;
  if (target) delete rest.name;
  const failed = Boolean(outcome?.message.isError);
  const oneLine = outcome && ACKNOWLEDGED.has(block.name) && !failed && !outcome.value.includes("\n");
  return (
    <div className="tool-call" data-tool={block.name}>
      <p className="tool-line">
        <span className={`dot${!outcome ? " pending" : ""}`} />
        <span className="verb">{target ? (block.name === "fork" ? "Forked" : "Started") : block.name}</span>
        {target && (
          <button className="link" onClick={() => go(paths.trajectory(target))}>
            {target}
          </button>
        )}
        {target && block.name === "fork" && <span>from {String(rest.from)} at entry {String(rest.entry).slice(0, 8)}</span>}
        {oneLine && !target && <span className="outcome">{outcome.value}</span>}
        {failed && <span className="exit bad">error</span>}
        {!outcome && <span>no result yet</span>}
      </p>
      {!target && Object.keys(rest).length > 0 && (
        <dl className="args">
          {Object.entries(rest).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{text(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {typeof message === "string" && message && <p className="said prose">{message}</p>}
      {scripts}
      {outcome && !oneLine && !(target && !failed) && (
        <div className={`rail-out${failed ? " failed" : ""}`}>
          {block.name === "workspace_sql" && !failed ? (
            <SqlRows value={outcome.value} entry={outcome.entry.entry.id} selecting={selecting} />
          ) : (
            <Output value={outcome.value} entry={outcome.entry.entry.id} selecting={selecting} />
          )}
        </div>
      )}
      {!outcome && live && <div className="rail-out"><Output value={blocksText(live.content ?? [])} /></div>}
    </div>
  );
}

type Context = { name: string; state?: HostState; records: CommandRecord[]; outcomes: Map<string, Outcome>; partial: AgentSessionEvent | null; scripts: (from: number, to: number) => ReactNode; selecting: Selecting };

// Who wrote an entry: an agent with its mark, or the human with theirs, and to whom it went.
function Author({ state, who, to, children }: { state?: HostState; who: string | null; to?: string; children?: ReactNode }) {
  return (
    <p className={`author${to ? " delivery" : ""}`}>
      {who ? <Mark state={state} name={who} size="xs" /> : <span className="you-mark" aria-hidden="true" />}
      <b>{who ?? "you"}</b>
      {to && ` → ${to}`}
      {children}
    </p>
  );
}

function Blocks({ entry, seq, ctx }: { entry: SessionEntry; seq: number; ctx: Context }) {
  const message = (entry as any).message;
  const content = message.content;
  if (typeof content === "string")
    return (
      <>
        <Author state={ctx.state} who={ctx.name} />
        <p className="said prose">{content}</p>
      </>
    );
  // Script calls made while a call ran sit between its line and its output.
  let from = seq;
  return (
    <>
      <Author state={ctx.state} who={ctx.name} />
      {(content as any[]).map((block, index) => {
        if (block.type === "text") return block.text.trim() ? <p key={index} className="said prose">{block.text}</p> : null;
        if (block.type === "thinking")
          return (
            <details key={index} className="thinking">
              <summary>thinking</summary>
              <p className="prose">{block.thinking}</p>
            </details>
          );
        if (block.type === "toolCall") {
          const outcome = ctx.outcomes.get(block.id);
          const live = ctx.partial?.type === "tool_execution_update" && ctx.partial.toolCallId === block.id ? ctx.partial.partialResult : undefined;
          const scripts = ctx.scripts(from, outcome ? outcome.entry.seq : Infinity);
          if (outcome) from = outcome.entry.seq;
          if (block.name === "bash")
            return <BashCall key={index} args={block.arguments ?? {}} record={ctx.records.find((r) => r.call_id === block.id)} outcome={outcome} live={live?.details} scripts={scripts} selecting={ctx.selecting} />;
          return <OperationCall key={index} block={block} outcome={outcome} live={live} scripts={scripts} selecting={ctx.selecting} />;
        }
        return <Output key={index} value={text(block)} />;
      })}
      {message.errorMessage && <p className="host-note fail-fact">{message.errorMessage}</p>}
      {message.stopReason && message.stopReason !== "stop" && message.stopReason !== "toolUse" && <p className="host-note">stopped: {message.stopReason}</p>}
    </>
  );
}

// A delivered message: who sent it is printed from its details; what was delivered is drawn beneath.
function Delivery({ entry, source, name, state }: { entry: SessionEntry & { type: "custom_message" }; source: string; name: string; state?: HostState }) {
  const value = blocksText(entry.content);
  const details = entry.details as DeliveryDetails | undefined;
  if (source === "watcher" || source === "note") return <p className={`host-note${source === "watcher" ? " watcher" : ""}`}>{value}</p>;
  const [head, ...rest] = value.startsWith("From: ") ? value.split("\n\n") : ["", value];
  return (
    <>
      <Author state={state} who={details?.sender ?? null} to={name}>
        {details?.messageId !== undefined && <span>message {details.messageId}</span>}
        {details?.task != null && <span>task {details.task}</span>}
      </Author>
      {head && <p className="delivered-head">{head}</p>}
      <p className="said prose">{rest.join("\n\n")}</p>
    </>
  );
}

// A result whose call is not in this record, such as one answered after a restore.
function LoneResult({ entry, ctx }: { entry: StoredEntry; ctx: Context }) {
  const outcome = outcomeOf(entry);
  return (
    <>
      <p className="tool-line">
        <span className="dot" />
        <span className="verb">{outcome.message.toolName} result</span>
        {outcome.message.isError && <span className="exit bad">error</span>}
      </p>
      <div className="rail-out">
        <Output value={outcome.value} entry={entry.entry.id} selecting={ctx.selecting} />
      </div>
    </>
  );
}

function ItemBody({ item, ctx }: { item: Item; ctx: Context }) {
  const { entry, source, seq } = item.entries[0];
  if (entry.type === "custom_message") return <Delivery entry={entry} source={source} name={ctx.name} state={ctx.state} />;
  if (entry.type !== "message")
    return (
      <details className="raw">
        <summary>{entry.type.replaceAll("_", " ")}</summary>
        <pre>{text({ ...entry, id: undefined, parentId: undefined, timestamp: undefined })}</pre>
      </details>
    );
  const message = entry.message as any;
  if (message.role === "toolResult") return <LoneResult entry={item.entries[0]} ctx={ctx} />;
  if (message.role === "user")
    return (
      <>
        <Author state={ctx.state} who={null} to={ctx.name} />
        <p className="said prose">{blocksText(message.content)}</p>
      </>
    );
  return <Blocks entry={entry} seq={seq} ctx={ctx} />;
}

// The notes Pi writes before a trajectory's first message: its model, thinking level, system prompt and tools.
const setupEntry = (entry: SessionEntry) =>
  entry.type === "model_change" || entry.type === "thinking_level_change" || (entry.type === "message" && (entry.message as any).role === "system");

function Setup({ entries }: { entries: StoredEntry[] }) {
  const parts = entries.map(({ entry }) => {
    const e = entry as any;
    if (e.type === "model_change") return `model ${e.provider}/${e.modelId}`;
    if (e.type === "thinking_level_change") return `thinking ${e.thinkingLevel}`;
    return `system prompt and ${e.message.toolsAdded?.length ?? 0} tools`;
  });
  return (
    <article className="entry setup" data-seq={entries[0].seq} data-last={entries.at(-1)!.seq}>
      <div className="mg">
        <b>setup</b>
        <span>{clock(entries[0].entry.timestamp)}</span>
      </div>
      <details className="bd raw">
        <summary>{parts.join(" · ")}</summary>
        {entries.map(({ seq, entry }) => {
          const e = entry as any;
          const shown = e.type === "message" ? { sections: e.message.sections, tools: e.message.toolsAdded } : { ...e, id: undefined, parentId: undefined };
          return <pre key={seq}>{text(shown)}</pre>;
        })}
      </details>
    </article>
  );
}

// An operation a script of this trajectory called through ap. No model saw it, so it is not a transcript entry.
function ScriptCallRow({ call, name }: { call: ScriptCall; name: string }) {
  return (
    <div className="entry script" data-script-call={call.id}>
      <p className="tool-line">
        <span className="dot hollow" />A script of {name} called <span className="verb">{call.name}</span> without an inference
        <span>script call {call.id}</span>
        <span>{clock(call.created_at)}</span>
        {call.is_error ? <span className="exit bad">failed</span> : null}
      </p>
      <div className="rail-out">
        <pre>{call.arguments}</pre>
        {call.result && (
          <details className="raw">
            <summary>result</summary>
            <pre>{call.result}</pre>
          </details>
        )}
      </div>
    </div>
  );
}

// The host's readings at one inference, with the response's recorded usage.
function Readings({ inference, response, open }: { inference: Inference; response?: StoredEntry; open: boolean }) {
  const context = contextOf(inference.readings);
  const usage = (response?.entry as any)?.message?.usage;
  return (
    <div className="readings" title={inference.readings}>
      <b>inference {inference.id}</b>
      <span>
        {inference.model.split("/").pop()}
        {inference.effort !== "off" && ` · ${inference.effort}`}
      </span>
      {context && (
        <span title="The host's estimate">
          ctx ≈ {tokens(context.used)} / {tokens(context.window)}
        </span>
      )}
      {usage && (
        <span>
          in {tokens(usage.input)} · out {tokens(usage.output)}
        </span>
      )}
      {usage?.cost && <span>{dollars(usage.cost.total)}</span>}
      <span>{clock(inference.created_at)}</span>
      {response && <span>{seconds(inference.created_at, response.entry.timestamp)}</span>}
      {inference.stop_reason === "error" && <span className="fail-fact">failed: {inference.error}</span>}
      <button className={`saw${open ? " open" : ""}`} aria-pressed={open} onClick={() => setParam("panel", open ? null : `stack:${inference.id}`)}>
        what it saw
      </button>
    </div>
  );
}

const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

function ModelForm({ name, info, fallback }: { name: string; info?: TrajectoryInfo; fallback?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    if (await busy(form, api.setModel(name, { model: field("model"), effort: field("effort") }))) ref.current?.hidePopover();
  }
  return (
    <>
      <button className="btn" popoverTarget="model-form" disabled={!live}>
        Model
      </button>
      <div popover="auto" id="model-form" ref={ref}>
        <form className="form" onSubmit={submit}>
          <span className="label">Model and effort for {name}'s next inference</span>
          <label>
            Model <input name="model" defaultValue={info?.model ?? ""} placeholder={`${fallback} (host default)`} />
          </label>
          <label>
            Effort
            <select name="effort" defaultValue="">
              <option value="">keep {info?.effort ?? "default"}</option>
              {EFFORTS.map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
          </label>
          <div className="row">
            <button className="btn primary">Use for next inference</button>
          </div>
        </form>
      </div>
    </>
  );
}

function ForkForm({ from, entry }: { from: string; entry: { id: string; seq: number } | null }) {
  const ref = useRef<HTMLDivElement>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entry) return;
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    if (!(await busy(form, api.operation("fork", { name, from, entry: entry.id, message: field("message") })))) return;
    form.reset();
    ref.current?.hidePopover();
    go(paths.trajectory(name));
  }
  return (
    <div popover="auto" id="fork-form" ref={ref} onToggle={(e) => e.newState === "open" && ref.current?.querySelector<HTMLInputElement>("input")?.focus()}>
      <form className="form fork" onSubmit={submit}>
        <span className="label">
          Fork {from} at entry #{entry?.seq} · fork
        </span>
        <p>The fork shares {from}'s history through this entry and starts from the stack it had there.</p>
        <input name="name" placeholder="Name of the fork" aria-label="Name of the fork" required />
        <input name="message" className="words" placeholder="First message (optional)" aria-label="First message" />
        <div className="row">
          <button className="btn primary">Fork</button>
        </div>
      </form>
    </div>
  );
}

function SendForm({ from, reference, state }: { from: string; reference: string | null; state?: HostState }) {
  const ref = useRef<HTMLDivElement>(null);
  const others = state?.trajectories.filter((t) => t.name !== from) ?? [];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reference) return;
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    const words = field("message").trim();
    const message = `${words ? `${words}\n\n` : ""}References:\n- ${reference}`;
    if (!(await busy(form, api.operation("send", { to: [field("to")], message })))) return;
    form.reset();
    ref.current?.hidePopover();
  }
  return (
    <div popover="auto" id="send-form" ref={ref} onToggle={(e) => e.newState === "open" && ref.current?.querySelector<HTMLSelectElement>("select")?.focus()}>
      <form className="form send-ref" onSubmit={submit}>
        <span className="label">Send to another trajectory · send</span>
        {reference && <RefChip value={reference} />}
        <select name="to" aria-label="Send to" required defaultValue="">
          <option value="" disabled>
            choose a trajectory
          </option>
          {others.map((t) => (
            <option key={t.name}>{t.name}</option>
          ))}
        </select>
        <input name="message" className="words" placeholder="A few words (optional)" aria-label="Words to send with it" />
        <div className="row">
          <button className="btn primary">Send</button>
        </div>
      </form>
    </div>
  );
}

// One item of the record: an entry, and for a tool call the entries holding its results.
type Item = { entries: StoredEntry[] };

function itemsOf(entries: StoredEntry[]) {
  const items: Item[] = [];
  const owner = new Map<string, Item>();
  for (const stored of entries) {
    const message = stored.entry.type === "message" ? (stored.entry.message as any) : null;
    const item = message?.role === "toolResult" ? owner.get(message.toolCallId) : undefined;
    if (item) {
      item.entries.push(stored);
      continue;
    }
    const next = { entries: [stored] };
    items.push(next);
    if (message?.role === "assistant" && Array.isArray(message.content))
      for (const block of message.content) if (block.type === "toolCall") owner.set(block.id, next);
  }
  return items;
}

function kindOf(item: Item, records: CommandRecord[]): string {
  const { entry, source } = item.entries[0];
  if (entry.type === "custom_message") return source === "note" ? "host" : source === "watcher" ? "watcher" : source === "peer" ? "peer" : "message";
  if (entry.type !== "message") return entry.type.replaceAll("_", " ");
  const message = entry.message as any;
  if (message.role === "toolResult") return "result";
  if (message.role === "user") return "you";
  const calls = Array.isArray(message.content) ? message.content.filter((block: any) => block.type === "toolCall") : [];
  const record = calls[0] && records.find((r) => r.call_id === calls[0].id);
  if (record) return `bash · load ${record.load}`;
  return calls.length ? calls.map((c: any) => c.name).join(" · ") : "prose";
}

function Actions({ chosen, lines, inference, onFork, onAttach, onSend, onSaw }: { chosen: boolean; lines: string | null; inference: Inference | undefined; onFork: () => void; onAttach: () => void; onSend: () => void; onSaw: () => void }) {
  const live = useContext(Live);
  return (
    <div className="entry-actions" role="toolbar" aria-label={lines ? `Actions for ${lines}` : "Actions for this entry"}>
      {lines && <span className="sel">{lines}</span>}
      <button className="fork-here" popoverTarget="fork-form" disabled={!live} onClick={onFork}>
        Fork from here{chosen && <span className="kbd">f</span>}
      </button>
      <button className="pick" onClick={onAttach}>
        {lines ? "Attach lines" : "Attach"}
        {chosen && <span className="kbd">a</span>}
      </button>
      <button className="send-to" popoverTarget="send-form" disabled={!live} onClick={onSend}>
        Send to…{chosen && <span className="kbd">s</span>}
      </button>
      <button className="saw-here" disabled={!inference} title={inference ? `Inference ${inference.id}` : "No inference has seen this entry yet"} onClick={onSaw}>
        What it saw{chosen && <span className="kbd">w</span>}
      </button>
    </div>
  );
}

export type ChosenEntry = { trajectory: string; id: string; seq: number };

export function TrajectoryView({
  name,
  state,
  entries,
  partial,
  highlight,
  panel,
  onChoose,
}: {
  name: string;
  state?: HostState;
  entries: StoredEntry[];
  partial: AgentSessionEvent | null;
  highlight: string | null;
  panel: string | null;
  onChoose: (entry: ChosenEntry | null) => void;
}) {
  const { pick } = useContext(Workspace);
  const live = useContext(Live);
  const info = state?.trajectories.find((t) => t.name === name);
  const seen = useSeen();
  const [inferences, setInferences] = useState<Inference[]>([]);
  const [calls, setCalls] = useState<ScriptCall[]>([]);
  const [records, setRecords] = useState<CommandRecord[]>([]);
  const [forkAt, setForkAt] = useState<{ id: string; seq: number } | null>(null);
  const [sendRef, setSendRef] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [selection, select] = useState<LineSelection | null>(null);
  const [since, setSince] = useState<number | null | undefined>(undefined);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(!highlight);
  const opened = useRef(false);

  useEffect(() => {
    if (name) api.inferences(name).then(setInferences, () => setInferences([]));
  }, [name, entries.length]);
  useEffect(() => {
    if (!name) return;
    api.scriptCalls(name).then(setCalls, () => setCalls([]));
    api.commands(name).then(setRecords, () => setRecords([]));
  }, [name, entries.length, state]);
  useEffect(() => {
    if (highlight) stick.current = false;
  }, [highlight]);
  // Where "new since you last looked" begins is fixed when the record opens, so the line stays while it is read.
  useEffect(() => {
    if (info && since === undefined) setSince(info.id in seen ? seen[info.id] : null);
  }, [info, since, seen]);
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || since === undefined || !entries.length) return;
    if (!opened.current) {
      opened.current = true;
      const marker = log.querySelector(".new-since");
      if (marker && !highlight) {
        marker.scrollIntoView({ block: "start" });
        stick.current = false;
        return;
      }
    }
    if (stick.current) log.scrollTo(0, log.scrollHeight);
  }, [entries, partial, inferences, since]);
  // Seeing an entry moves the point forward, only while the page is visible.
  useEffect(() => {
    const log = logRef.current;
    if (!log || !info) return;
    const observer = new IntersectionObserver(
      (changes) => {
        if (document.visibilityState !== "visible") return;
        const last = Math.max(-1, ...changes.filter((c) => c.isIntersecting).map((c) => Number((c.target as HTMLElement).dataset.last)));
        if (last >= 0) markSeen(info.id, last);
      },
      { root: log },
    );
    log.querySelectorAll("[data-last]").forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [entries, info?.id]);

  const byLeaf = new Map<string, Inference[]>();
  for (const inference of inferences) if (inference.leaf_entry_id) byLeaf.set(inference.leaf_entry_id, [...(byLeaf.get(inference.leaf_entry_id) ?? []), inference]);
  const seqOf = new Map(entries.map((e) => [e.entry.id, e.seq]));
  const sawAt = (seq: number) => inferences.find((inference) => inference.leaf_entry_id && (seqOf.get(inference.leaf_entry_id) ?? -1) >= seq);
  const scripts = (from: number, to: number) => {
    const shown = calls.filter((call) => call.seq >= from && call.seq < to);
    return shown.length ? shown.map((call) => <ScriptCallRow key={`c${call.id}`} call={call} name={name} />) : null;
  };
  const scriptsAfter = (seq: number) => calls.filter((call) => call.seq === seq).map((call) => <ScriptCallRow key={`c${call.id}`} call={call} name={name} />);
  const setupCount = entries.findIndex(({ entry }) => !setupEntry(entry));
  const setup = entries.slice(0, setupCount < 0 ? entries.length : setupCount);
  const items = itemsOf(entries.slice(setup.length));
  const outcomes = new Map<string, Outcome>();
  for (const item of items)
    for (const stored of item.entries.slice(1)) outcomes.set((stored.entry as any).message.toolCallId, outcomeOf(stored));
  const responseAfter = (seq: number) => entries.find((e) => e.seq > seq && e.entry.type === "message" && (e.entry.message as any).role === "assistant");
  const forks = state?.trajectories.filter((t) => t.parent === name) ?? [];
  const focus = state && focusOf(state, name);
  const openStack = panel?.startsWith("stack:") ? Number(panel.slice(6)) : null;
  const selecting: Selecting = { selection, select };
  const ctx: Context = { name, state, records, outcomes, partial, scripts, selecting };
  const streaming = streamingText(partial);
  const newFrom = since === undefined || since === null ? null : items.find((item) => item.entries.at(-1)!.seq > since);
  const newCount = newFrom && info?.last_seq != null ? info.last_seq - since! : 0;

  function choose(item: Item | null) {
    setChosen(item ? item.entries[0].seq : null);
    const last = item?.entries.at(-1);
    if (last) setForkAt({ id: last.entry.id, seq: last.seq });
    onChoose(last ? { trajectory: name, id: last.entry.id, seq: last.seq } : null);
  }

  return (
    <section className="record-view" style={agentStyle(state, name)}>
      <header className="viewhead record-head">
        {state && <Mark state={state} name={name} size="lg" />}
        <div className="titles">
          <h1>{name}</h1>
          <p className="fact-line">
            <span>
              {info?.parent ? (
                <>
                  forked from{" "}
                  <button className="link" onClick={() => go(paths.trajectory(info.parent!))}>
                    {info.parent}
                  </button>{" "}
                  at #{info.parent_seq}
                </>
              ) : (
                <>started by {info?.started_by ?? "you"}</>
              )}
              {info && ` ${clock(info.created_at)}`}
            </span>
            <span>
              state <b>{info?.state ?? "unknown"}</b>
            </span>
            {info?.interrupted && <span className="fail-fact">interrupted: its host stopped without a deliberate shutdown, or the workspace was restored</span>}
            {info && info.pending > 0 && <span>{info.pending} queued</span>}
            <span>
              <b>{info?.model ?? `${state?.model} (host default)`}</b> · effort {info?.effort ?? "default"}
            </span>
            <span>{dollars(info?.cost ?? 0)}</span>
            <span>{entries.length} entries</span>
            {focus && (
              <span>
                focus{" "}
                <button className="link" onClick={() => go(paths.task(focus.id))}>
                  {focus.goal}
                </button>
              </span>
            )}
          </p>
        </div>
        <div className="actions">
          <ModelForm name={name} info={info} fallback={state?.model} />
          <button className="btn stop" disabled={!live} title="Stop this trajectory's run and commands" onClick={() => api.stopTrajectory(name)}>
            Stop {name} <span className="kbd">⌥.</span>
          </button>
        </div>
      </header>
      {state && <TimeBand state={state} size="compact" focus={name} at={highlight ? { lane: name, entry: highlight } : null} />}
      <ForkForm from={name} entry={forkAt} />
      <SendForm from={name} reference={sendRef} state={state} />
      <div
        className="doc log"
        ref={logRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
        }}
      >
        {entries.length === 0 && !partial && <p className="empty">No entries yet. Send {name} a message to begin.</p>}
        {scriptsAfter(-1)}
        {setup.length > 0 && <Setup entries={setup} />}
        {setup.flatMap(({ seq }) => scriptsAfter(seq))}
        {items.map((item) => {
          const first = item.entries[0];
          const last = item.entries.at(-1)!;
          const ancestral = info?.parent && info.parent_seq !== null && first.seq <= info.parent_seq;
          const isChosen = chosen === first.seq;
          const ids = item.entries.map((e) => e.entry.id);
          const picked = selection && ids.includes(selection.entry) ? selection : null;
          const lines = picked ? `${picked.stream ? `${picked.stream} ` : ""}L${picked.from}${picked.to !== picked.from ? `–L${picked.to}` : ""}` : null;
          const reference = picked ? lineRef(name, picked) : `entry:${name}/${first.entry.id}`;
          const inference = sawAt(last.seq);
          const act = {
            onFork: () => setForkAt({ id: last.entry.id, seq: last.seq }),
            onAttach: () => pick(reference),
            onSend: () => setSendRef(reference),
            onSaw: () => inference && setParam("panel", `stack:${inference.id}`),
          };
          const highlighted = highlight !== null && ids.includes(highlight);
          return (
            <div key={first.seq} className={ancestral ? "ancestral" : ""}>
              {item === newFrom && (
                <p className="new-since" role="separator">
                  <span>{newCount} new since you last looked</span>
                </p>
              )}
              <article
                className={`entry ${first.source}${highlighted ? " arrived highlight" : ""}${isChosen ? " chosen" : ""}${picked ? " has-lines" : ""}`}
                data-entry={first.entry.id}
                data-seq={first.seq}
                data-last={last.seq}
                tabIndex={0}
                aria-label={`Entry ${first.seq}`}
                ref={highlighted ? (element) => element?.scrollIntoView({ block: "center" }) : undefined}
                onFocus={(event) => event.target === event.currentTarget && choose(item)}
                onClick={(event) => !(event.target as HTMLElement).closest("button, a, summary, pre, input") && choose(item)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
                  const button = { f: ".fork-here", a: ".pick", s: ".send-to", w: ".saw-here" }[event.key];
                  if (!button) return;
                  event.preventDefault();
                  event.currentTarget.querySelector<HTMLButtonElement>(`.entry-actions ${button}`)?.click();
                }}
              >
                <div className="mg">
                  <b>#{first.seq}</b>
                  <span>{clock(first.entry.timestamp)}</span>
                  {kindOf(item, records).split(" · ").map((part) => (
                    <span key={part}>{part}</span>
                  ))}
                  {ancestral && <span>{info!.parent}'s</span>}
                </div>
                <div className="bd">
                  <ItemBody item={item} ctx={ctx} />
                  {forks
                    .filter((t) => t.parent_seq !== null && ids.some((id) => seqOf.get(id) === t.parent_seq))
                    .map((t) => (
                      <button key={t.name} className="forkpin" onClick={() => go(paths.trajectory(t.name))}>
                        {state && <Mark state={state} name={t.name} size="sm" />}
                        {t.name} was forked from this entry
                      </button>
                    ))}
                  {item.entries.map((stored) => {
                    const record = records.find((r) => r.mismatch && r.call_id === (stored.entry as any).message?.toolCallId);
                    return record ? (
                      <p key={stored.seq} className="mismatch">
                        ✕ Expected {record.expect}, got {record.state === "exited" ? `exit ${record.exit_code}` : record.state}. The host recorded entry #{stored.seq} as a fork point.
                        <button className="btn small" popoverTarget="fork-form" disabled={!live} onClick={() => setForkAt({ id: stored.entry.id, seq: stored.seq })}>
                          Fork here
                        </button>
                      </p>
                    ) : null;
                  })}
                </div>
                <Actions chosen={isChosen} lines={lines} inference={inference} {...act} />
              </article>
              {info?.parent && item.entries.some((e) => e.seq === info.parent_seq) && (
                <p className="fork-cut">
                  ⑂ {name} was forked from {info.parent} here; the entries above are {info.parent}'s history through #{info.parent_seq}.
                </p>
              )}
              {item.entries.flatMap(({ entry }) => byLeaf.get(entry.id) ?? []).map((inference) => (
                <Readings key={inference.id} inference={inference} response={responseAfter(last.seq)} open={openStack === inference.id} />
              ))}
              {scriptsAfter(last.seq)}
            </div>
          );
        })}
        {streaming && (
          <article className="entry self streaming">
            <div className="mg">
              <b>now</b>
              <span>writing</span>
            </div>
            <div className="bd">
              <Author state={state} who={name} />
              <p className="said prose">
                {streaming}
                <span className="caret" />
              </p>
            </div>
          </article>
        )}
      </div>
    </section>
  );
}
