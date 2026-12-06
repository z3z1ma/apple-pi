// A trajectory's record, read as a document: a margin of host facts beside each entry's body. Tool calls and
// deliveries are printed lines; what the agent or a person wrote is drawn beneath them.
import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import { bytes, clock, type BashDetails, type CommandRecord, type DeliveryDetails, type HostState, type Inference, type ScriptCall, type StoredEntry, type TrajectoryInfo } from "./api.ts";
import { contextOf, dollars, elapsed, focusOf, Live, tokens, useNow } from "./facts.ts";
import { streamingText } from "./floor.tsx";
import { Workspace } from "./instruments.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import "./record.css";

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
export const blocksText = (content: unknown) =>
  typeof content === "string" ? content : (content as any[]).map((block) => (block.type === "text" ? block.text : text(block))).join("\n\n");

// Long output shows its end; the rest unfolds in place.
export function Output({ value, kind = "" }: { value: string; kind?: "stdout" | "stderr" | "" }) {
  const [open, setOpen] = useState(false);
  const lines = value.replace(/\n$/, "").split("\n");
  const folded = lines.length > 16 && !open ? lines.length - 12 : 0;
  return (
    <div className={`output ${kind}`}>
      {kind && <span className="stream-label">{kind}</span>}
      {lines.length > 16 && (
        <button className="fold" onClick={() => setOpen(!open)}>
          {open ? `fold to the last 12 lines` : `… ${folded} lines folded · ${bytes(new Blob([value]).size)} in all`}
        </button>
      )}
      <pre className={kind === "stderr" ? "err-lines" : ""}>{folded ? lines.slice(-12).join("\n") : lines.join("\n")}</pre>
    </div>
  );
}

function BashOutput({ details }: { details: BashDetails }) {
  if (!details.stdout && !details.stderr) return null;
  return (
    <div className="rail-out">
      {details.stdout && <Output value={details.stdout} kind="stdout" />}
      {details.stderr && <Output value={details.stderr} kind="stderr" />}
    </div>
  );
}

function SqlRows({ value }: { value: string }) {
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
    return <Output value={value} />;
  }
}

const seconds = (from: string | null, to: string | null) => (from && to ? `${((Date.parse(to) - Date.parse(from)) / 1000).toFixed(1)}s` : null);

// One printed line for a bash call, from the host's record of the command.
function BashLine({ command, record, args }: { command: string; record?: CommandRecord; args: Record<string, unknown> }) {
  const now = useNow();
  if (args.terminal)
    return (
      <p className="tool-line" data-tool="bash">
        <span className="dot" />
        Typed into terminal {String(args.terminal).slice(0, 8)}: <code>{command || "(nothing, observed only)"}</code>
      </p>
    );
  const verb = !record
    ? "Called bash"
    : record.state === "queued"
      ? "Queued"
      : record.state === "running"
        ? record.background
          ? "Runs in the background"
          : "Running"
        : record.state === "exited"
          ? "Ran"
          : record.state === "timed_out"
            ? "Timed out"
            : record.state === "failed"
              ? "Could not start"
              : record.state === "cancelled"
                ? "Cancelled"
                : "Interrupted";
  return (
    <p className={`tool-line${record?.state === "queued" ? " queued-fact" : ""}`} data-tool="bash">
      <span className={`dot${record?.state === "running" ? " run" : ""}`} />
      <span className="verb">{verb}</span>
      <code className="cmd">{command}</code>
      {record?.exit_code != null && <span className={`exit${record.exit_code === 0 ? "" : " bad"}`}>exit {record.exit_code}</span>}
      {record?.state === "running" && record.started_at && <span>{elapsed(record.started_at, now)}</span>}
      {record && seconds(record.started_at, record.ended_at) && <span>{seconds(record.started_at, record.ended_at)}</span>}
      {record?.expect && <span className={record.mismatch ? "fail-fact" : ""}>expected {record.expect}</span>}
      {record && <span>command {record.id}</span>}
      {record?.steer_lines ? <span>each stdout line wakes it</span> : null}
    </p>
  );
}

function ToolCall({ block, records }: { block: any; records: CommandRecord[] }) {
  const args = block.arguments ?? {};
  if (block.name === "bash" && typeof args.command === "string") return <BashLine command={args.command} record={records.find((r) => r.call_id === block.id)} args={args} />;
  const { message, ...rest } = args;
  if ((block.name === "start" || block.name === "fork") && typeof args.name === "string") delete rest.name;
  const target = (block.name === "start" || block.name === "fork") && typeof args.name === "string" ? args.name : null;
  return (
    <div className="tool-call" data-tool={block.name}>
      <p className="tool-line">
        <span className="dot" />
        <span className="verb">{target ? (block.name === "fork" ? "Forked" : "Started") : `Called ${block.name}`}</span>
        {target && (
          <button className="link" onClick={() => go(paths.trajectory(target))}>
            {target}
          </button>
        )}
      </p>
      {Object.keys(rest).length > 0 && (
        <dl className="args">
          {Object.entries(rest).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{text(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {typeof message === "string" && message && (
        <div className="said">
          <p className="prose">{message}</p>
        </div>
      )}
    </div>
  );
}

function Blocks({ content, records, name }: { content: unknown; records: CommandRecord[]; name: string }) {
  if (typeof content === "string") return <div className="said"><p className="prose">{content}</p></div>;
  return (
    <>
      {(content as any[]).map((block, index) => {
        if (block.type === "text") return block.text.trim() ? <div key={index} className="said"><p className="prose">{block.text}</p></div> : null;
        if (block.type === "thinking")
          return (
            <details key={index} className="thinking">
              <summary>thinking</summary>
              <p className="prose">{block.thinking}</p>
            </details>
          );
        if (block.type === "toolCall") return <ToolCall key={index} block={block} records={records} />;
        return <Output key={index} value={text(block)} />;
      })}
    </>
  );
}

function ToolResult({ message, records, onFork }: { message: any; records: CommandRecord[]; onFork: () => void }) {
  const value = blocksText(message.content);
  const bash: BashDetails | undefined = message.toolName === "bash" && message.details?.command !== undefined ? message.details : undefined;
  const record = bash && records.find((r) => r.id === bash.command);
  return (
    <>
      {bash ? (
        <BashOutput details={bash} />
      ) : (
        <div className="rail-out">{message.toolName === "workspace_sql" ? <SqlRows value={value} /> : <Output value={value} />}</div>
      )}
      {message.isError && !bash && <p className="host-note fail-fact">The host recorded this result as an error.</p>}
      {record?.mismatch ? (
        <p className="mismatch">
          ✕ Expected {record.expect}, got {record.state === "exited" ? `exit ${record.exit_code}` : record.state}. The host recorded this entry as a fork point.
          <button className="btn small" popoverTarget="fork-form" onClick={onFork}>
            Fork here
          </button>
        </p>
      ) : null}
    </>
  );
}

// A delivered message: who sent it is printed from its details; what was delivered is drawn beneath.
function Delivery({ entry, source, name }: { entry: SessionEntry & { type: "custom_message" }; source: string; name: string }) {
  const value = blocksText(entry.content);
  const details = entry.details as DeliveryDetails | undefined;
  if (source === "watcher") return <p className="host-note">{value}</p>;
  if (source === "note") return <p className="host-note">{value}</p>;
  const [head, ...rest] = value.startsWith("From: ") ? value.split("\n\n") : ["", value];
  const sender = details?.sender ?? "you";
  return (
    <>
      <p className="tool-line delivery">
        <span className="dot hollow" />
        {sender} → {name}
        {details?.messageId !== undefined && <span>message {details.messageId}</span>}
        {details?.task != null && <span>task {details.task}</span>}
      </p>
      {head && <p className="delivered-head">{head}</p>}
      <div className={`said${source === "human" ? " human" : ""}`}>
        <p className="prose">{rest.join("\n\n")}</p>
      </div>
    </>
  );
}

function EntryBody({ entry, source, name, records, onFork }: { entry: SessionEntry; source: string; name: string; records: CommandRecord[]; onFork: () => void }) {
  if (entry.type === "custom_message") return <Delivery entry={entry} source={source} name={name} />;
  if (entry.type !== "message")
    return (
      <details className="raw">
        <summary>{entry.type.replaceAll("_", " ")}</summary>
        <pre>{text({ ...entry, id: undefined, parentId: undefined, timestamp: undefined })}</pre>
      </details>
    );
  const message = entry.message as any;
  if (message.role === "toolResult") return <ToolResult message={message} records={records} onFork={onFork} />;
  if (message.role === "user")
    return (
      <>
        <p className="tool-line delivery">
          <span className="dot hollow" />
          you → {name}
        </p>
        <div className="said human">
          <p className="prose">{blocksText(message.content)}</p>
        </div>
      </>
    );
  return (
    <>
      <Blocks content={message.content} records={records} name={name} />
      {message.errorMessage && <p className="host-note fail-fact">{message.errorMessage}</p>}
      {message.stopReason && message.stopReason !== "stop" && message.stopReason !== "toolUse" && <p className="host-note">stopped: {message.stopReason}</p>}
    </>
  );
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
    <article className="entry setup">
      <div className="mg">
        <b>setup</b>
        {clock(entries[0].entry.timestamp)}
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
    <article className="entry script" data-script-call={call.id}>
      <div className="mg">
        <b>script</b>
        {clock(call.created_at)}
        <br />
        no inference
      </div>
      <div className="bd">
        <p className="tool-line">
          <span className="dot hollow" />A script of {name} called <span className="verb">{call.name}</span> without an inference · script call {call.id}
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
    </article>
  );
}

// The host's readings at one inference, with the response's recorded usage.
function Readings({ inference, response, open }: { inference: Inference; response?: StoredEntry; open: boolean }) {
  const context = contextOf(inference.readings);
  const usage = (response?.entry as any)?.message?.usage;
  return (
    <div className="entry readings-entry">
      <div className="mg">inference {inference.id}</div>
      <div className="bd readings" title={inference.readings}>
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
    </div>
  );
}

function PartialBody({ event, name }: { event: AgentSessionEvent; name: string }) {
  const streamed = streamingText(event);
  if (streamed)
    return (
      <div className="said">
        <p className="prose">
          {streamed}
          <span className="caret" />
        </p>
      </div>
    );
  if (event.type === "tool_execution_update")
    return (
      <>
        <p className="tool-line">
          <span className="dot run" />
          {name} is running {event.toolName}
        </p>
        {event.partialResult?.details?.command !== undefined ? <BashOutput details={event.partialResult.details} /> : <div className="rail-out"><Output value={blocksText(event.partialResult?.content ?? [])} /></div>}
      </>
    );
  return null;
}

const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

function ModelForm({ name, info, fallback }: { name: string; info?: TrajectoryInfo; fallback?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    if (await api.setModel(name, { model: field("model"), effort: field("effort") })) ref.current?.hidePopover();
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
    if (!(await api.operation("fork", { name, from, entry: entry.id, message: field("message") }))) return;
    form.reset();
    ref.current?.hidePopover();
    go(paths.trajectory(name));
  }
  return (
    <div popover="auto" id="fork-form" ref={ref}>
      <form className="form fork" onSubmit={submit}>
        <span className="label">
          Fork {from} at entry #{entry?.seq}
        </span>
        <p>The fork shares {from}'s history through this entry and starts from the stack it had there.</p>
        <input name="name" placeholder="Name of the fork" required />
        <input name="message" className="words" placeholder="First message (optional)" />
        <div className="row">
          <button className="btn primary">Fork</button>
        </div>
      </form>
    </div>
  );
}

function kindOf(entry: SessionEntry, source: string, records: CommandRecord[]): ReactNode {
  if (entry.type === "custom_message") return source === "note" ? "host" : source === "watcher" ? "watcher line" : "message";
  if (entry.type !== "message") return entry.type.replaceAll("_", " ");
  const message = entry.message as any;
  if (message.role === "toolResult") return `${message.toolName} result`;
  if (message.role === "user") return "message";
  const call = (message.content as any[]).find?.((block) => block.type === "toolCall");
  const record = call && records.find((r) => r.call_id === call.id);
  if (record)
    return (
      <>
        bash · load {record.load}
        {record.expect && (
          <>
            <br />
            expects {record.expect}
          </>
        )}
      </>
    );
  return call ? call.name : "prose";
}

export function TrajectoryView({ name, state, entries, partial, highlight, panel }: { name: string; state?: HostState; entries: StoredEntry[]; partial: AgentSessionEvent | null; highlight: string | null; panel: string | null }) {
  const { pick } = useContext(Workspace);
  const live = useContext(Live);
  const info = state?.trajectories.find((t) => t.name === name);
  const [inferences, setInferences] = useState<Inference[]>([]);
  const [calls, setCalls] = useState<ScriptCall[]>([]);
  const [records, setRecords] = useState<CommandRecord[]>([]);
  const [forkAt, setForkAt] = useState<{ id: string; seq: number } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(!highlight);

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
  useEffect(() => {
    if (stick.current) logRef.current?.scrollTo(0, logRef.current.scrollHeight);
  }, [entries, partial, inferences]);

  const byLeaf = new Map<string, Inference[]>();
  for (const inference of inferences) if (inference.leaf_entry_id) byLeaf.set(inference.leaf_entry_id, [...(byLeaf.get(inference.leaf_entry_id) ?? []), inference]);
  const callsAfter = new Map<number, ScriptCall[]>();
  for (const call of calls) callsAfter.set(call.seq, [...(callsAfter.get(call.seq) ?? []), call]);
  const scriptCalls = (seq: number) => callsAfter.get(seq)?.map((call) => <ScriptCallRow key={`c${call.id}`} call={call} name={name} />);
  const setupCount = entries.findIndex(({ entry }) => !setupEntry(entry));
  const setup = entries.slice(0, setupCount < 0 ? entries.length : setupCount);
  const responseAfter = (seq: number) => entries.find((e) => e.seq > seq && e.entry.type === "message" && (e.entry.message as any).role === "assistant");
  const forks = state?.trajectories.filter((t) => t.parent === name) ?? [];
  const started = (seq: number) => forks.filter((t) => t.parent_seq === seq);
  const focus = state && focusOf(state, name);
  const openStack = panel?.startsWith("stack:") ? Number(panel.slice(6)) : null;

  return (
    <section className="record-view" style={info ? agentStyle(info.id) : undefined}>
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
              <b>{info?.model ?? `${state?.model} (host default)`}</b>
            </span>
            <span>effort {info?.effort ?? "default"}</span>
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
      <ForkForm from={name} entry={forkAt} />
      <div
        className="doc log"
        ref={logRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
        }}
      >
        {entries.length === 0 && !partial && <p className="empty">No entries yet. Send {name} a message to begin.</p>}
        {scriptCalls(-1)}
        {setup.length > 0 && <Setup entries={setup} />}
        {setup.flatMap(({ seq }) => scriptCalls(seq) ?? [])}
        {entries.slice(setup.length).map(({ seq, source, entry }) => {
          const ancestral = info?.parent && info.parent_seq !== null && seq <= info.parent_seq;
          return (
            <div key={seq} className={ancestral ? "ancestral" : ""}>
              <article
                className={`entry ${source}${entry.id === highlight ? " arrived highlight" : ""}`}
                data-entry={entry.id}
                data-seq={seq}
                ref={entry.id === highlight ? (element) => element?.scrollIntoView({ block: "center" }) : undefined}
              >
                <div className="mg">
                  <b>#{seq}</b>
                  {clock(entry.timestamp)}
                  <br />
                  {kindOf(entry, source, records)}
                  {ancestral && (
                    <>
                      <br />
                      {info!.parent}'s
                    </>
                  )}
                  <span className="entry-actions">
                    <button className="pick" title="Add this entry to the message references" onClick={() => pick(`entry:${name}/${entry.id}`)}>
                      select
                    </button>
                    <button className="fork-here" popoverTarget="fork-form" title="Fork a new trajectory from this entry" onClick={() => setForkAt({ id: entry.id, seq })}>
                      fork
                    </button>
                  </span>
                </div>
                <div className="bd">
                  <EntryBody entry={entry} source={source} name={name} records={records} onFork={() => setForkAt({ id: entry.id, seq })} />
                  {started(seq).map((t) => (
                    <button key={t.name} className="forkpin" onClick={() => go(paths.trajectory(t.name))}>
                      {state && <Mark state={state} name={t.name} size="sm" />}
                      {t.name} was forked from this entry
                    </button>
                  ))}
                </div>
              </article>
              {info?.parent && seq === info.parent_seq && (
                <p className="fork-cut">
                  ⑂ {name} was forked from {info.parent} here; the entries above are {info.parent}'s history through #{seq}.
                </p>
              )}
              {byLeaf.get(entry.id)?.map((inference) => (
                <Readings key={inference.id} inference={inference} response={responseAfter(seq)} open={openStack === inference.id} />
              ))}
              {scriptCalls(seq)}
            </div>
          );
        })}
        {partial && (
          <article className="entry self streaming">
            <div className="mg">
              <b>now</b>streaming
            </div>
            <div className="bd">
              <PartialBody event={partial} name={name} />
            </div>
          </article>
        )}
      </div>
    </section>
  );
}
