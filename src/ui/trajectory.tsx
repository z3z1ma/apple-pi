import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import { bytes, clock, type BashDetails, type DeliveryDetails, type HostState, type Inference, type Message, type ScriptCall, type StoredEntry, type TrajectoryInfo as Info } from "./api.ts";
import { Workspace } from "./instruments.tsx";

const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
const blocksText = (content: unknown) =>
  typeof content === "string" ? content : (content as any[]).map((block) => (block.type === "text" ? block.text : text(block))).join("\n\n");

// Long output shows its tail; the rest expands in place.
export function Output({ value, kind = "" }: { value: string; kind?: string }) {
  const [open, setOpen] = useState(false);
  const lines = value.replace(/\n$/, "").split("\n");
  const long = lines.length > 16;
  return (
    <div className={`output ${kind}`}>
      {kind && <span className="stream">{kind}</span>}
      {long && (
        <button className="expand" onClick={() => setOpen(!open)}>
          {open ? "Show the last 12 lines" : `Show all ${lines.length} lines · ${bytes(new Blob([value]).size)}`}
        </button>
      )}
      <pre>{long && !open ? lines.slice(-12).join("\n") : lines.join("\n")}</pre>
    </div>
  );
}

const outcome = (d: BashDetails) => (d.state === "exited" ? `exit ${d.exitCode}` : d.state.replace("_", " "));

function BashOutput({ details }: { details: BashDetails }) {
  return (
    <>
      {details.stdout && <Output value={details.stdout} kind="stdout" />}
      {details.stderr && <Output value={details.stderr} kind="stderr" />}
    </>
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

function ToolCall({ block }: { block: any }) {
  const { command, ...rest } = block.arguments ?? {};
  const bash = block.name === "bash" && typeof command === "string";
  const args = Object.entries(bash ? rest : (block.arguments ?? {}));
  return (
    <div className="call" data-tool={block.name}>
      <div className="call-head">
        <span className="tool-name">{block.name}</span>
        {bash && args.map(([key, value]) => <span key={key} className="arg">{key} {text(value)}</span>)}
      </div>
      {bash ? (
        command ? <pre className="cmd">{command}</pre> : <p className="faint">no input</p>
      ) : (
        <dl className="args">
          {args.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{text(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Blocks({ content }: { content: unknown }) {
  if (typeof content === "string") return <div className="prose">{content}</div>;
  return (
    <>
      {(content as any[]).map((block, index) => {
        if (block.type === "text") return <div key={index} className="prose">{block.text}</div>;
        if (block.type === "thinking")
          return (
            <details key={index} className="thinking">
              <summary>thinking</summary>
              <div className="prose">{block.thinking}</div>
            </details>
          );
        if (block.type === "toolCall") return <ToolCall key={index} block={block} />;
        return <Output key={index} value={text(block)} />;
      })}
    </>
  );
}

function ToolResult({ message }: { message: any }) {
  const value = blocksText(message.content);
  const bash: BashDetails | undefined = message.toolName === "bash" && message.details?.command !== undefined ? message.details : undefined;
  return (
    <>
      <div className="result-head">
        <span className="tool-name">{message.toolName}</span>
        {bash && <span className={`exit ${bash.exitCode === 0 ? "" : "bad"}`}>{bash.command} · {outcome(bash)}</span>}
        {message.isError && !bash && <span className="exit bad">failed</span>}
      </div>
      {bash ? <BashOutput details={bash} /> : message.toolName === "workspace_sql" ? <SqlRows value={value} /> : <Output value={value} />}
    </>
  );
}

// A delivered message exactly as the agent saw it; who sent it comes from its details.
function Delivery({ content, source }: { content: unknown; source: string }) {
  const value = blocksText(content);
  return source === "watcher" ? <pre className="watch">{value}</pre> : <div className="prose">{value}</div>;
}

function label(source: string, entry: SessionEntry, name: string) {
  if (source === "self") return name;
  if (source === "peer" && entry.type === "custom_message") return (entry.details as DeliveryDetails | undefined)?.sender ?? "peer";
  return source;
}

function EntryBody({ entry, source }: { entry: SessionEntry; source: string }) {
  if (entry.type === "custom_message") return <Delivery content={entry.content} source={source} />;
  if (entry.type !== "message")
    return (
      <details className="raw">
        <summary>{entry.type.replaceAll("_", " ")}</summary>
        <pre>{text({ ...entry, id: undefined, parentId: undefined, timestamp: undefined })}</pre>
      </details>
    );
  const message = entry.message as any;
  if (message.role === "system")
    return (
      <details className="raw">
        <summary>system prompt and tools</summary>
        <pre>{text({ sections: message.sections, tools: message.toolsAdded?.map((tool: any) => tool.name) })}</pre>
      </details>
    );
  if (message.role === "toolResult") return <ToolResult message={message} />;
  return (
    <>
      <Blocks content={message.content} />
      {message.errorMessage && <p className="error">{message.errorMessage}</p>}
      {message.stopReason && message.stopReason !== "stop" && message.stopReason !== "toolUse" && <p className="host-fact">stopped: {message.stopReason}</p>}
    </>
  );
}

function failed(entry: SessionEntry) {
  if (entry.type !== "message") return false;
  const message = entry.message as any;
  return Boolean(message.isError || message.errorMessage || message.stopReason === "error");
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
    <article className="entry note margin setup">
      <div className="gutter">
        <span className="who">setup</span>
      </div>
      <details className="body raw">
        <summary>{parts.join(" · ")}</summary>
        {entries.map(({ seq, entry }) => {
          const e = entry as any;
          const shown = e.type === "message" ? { sections: e.message.sections, tools: e.message.toolsAdded } : { ...e, id: undefined, parentId: undefined };
          return (
            <pre key={seq} title={`#${seq} ${entry.timestamp}`}>
              {text(shown)}
            </pre>
          );
        })}
      </details>
    </article>
  );
}

// An operation a script of this trajectory called through ap. No model saw it, so it is not a transcript entry.
function ScriptCallRow({ call, name }: { call: ScriptCall; name: string }) {
  return (
    <article className="entry script" data-script-call={call.id}>
      <div className="gutter">
        <span className="who">script</span>
        <span className="when" title={call.created_at}>
          {clock(call.created_at)}
        </span>
      </div>
      <div className="body">
        <p className="meta">
          A script of {name} called <span className="tool-name">{call.name}</span> without an inference · script call {call.id}
          {call.is_error ? <span className="exit bad"> failed</span> : null}
        </p>
        <code className="args">{call.arguments}</code>
        {call.result && (
          <details className="raw">
            <summary>result</summary>
            <pre>{call.result}</pre>
          </details>
        )}
      </div>
    </article>
  );
}

// A trajectory whose foreground bash call is queued for admission under the host Bash budget.
export const waiting = (state: HostState | undefined, name: string) =>
  Boolean(state?.commands.some((c) => c.trajectory === name && !c.background && c.state === "queued"));

export const interruption = (info: Info) =>
  info.interrupted && "interrupted: its host stopped without a deliberate shutdown, or the workspace was restored; the fact reaches it at its next inference";

const marginal = (source: string, entry: SessionEntry) => source === "note" && !(entry.type === "message" && (entry.message as any).role === "user");

function Readings({ inference }: { inference: Inference }) {
  const [stack, setStack] = useState<Message[] | null>(null);
  return (
    <div className="readings">
      <span>inference {inference.id}</span>
      <span>{inference.model}{inference.effort !== "off" && ` · ${inference.effort}`}</span>
      <span>{inference.readings}</span>
      {inference.stop_reason === "error" && <span className="error">failed: {inference.error}</span>}
      <button className="link" onClick={() => (stack ? setStack(null) : api.stack(inference.id).then(setStack))}>
        {stack ? "hide stack" : "stack"}
      </button>
      {stack && (
        <ol className="dispatched">
          {stack.map((message: any, i) => (
            <li key={i}>
              <span className="role">{message.role}</span>
              <Output value={message.role === "system" ? text(message.sections ?? message.content) : blocksText(message.content)} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Partial({ event }: { event: AgentSessionEvent }) {
  if (event.type === "message_update") return <Blocks content={(event.message as any).content} />;
  if (event.type === "tool_execution_update")
    return (
      <>
        <div className="result-head">
          <span className="tool-name">{event.toolName}</span>
          <span className="exit">running</span>
        </div>
        {event.partialResult?.details?.command !== undefined ? <BashOutput details={event.partialResult.details} /> : <Output value={blocksText(event.partialResult?.content ?? [])} />}
      </>
    );
  return null;
}

function ModelForm({ name, info, fallback }: { name: string; info?: Info; fallback?: string }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    if (await api.setModel(name, { model: field("model"), effort: field("effort") })) form.closest("details")!.open = false;
  }
  return (
    <details className="pop">
      <summary className="button">Model</summary>
      <form onSubmit={submit}>
        <label>
          Model <input name="model" defaultValue={info?.model ?? ""} placeholder={`${fallback} (host default)`} />
        </label>
        <label>
          Effort
          <select name="effort" defaultValue="">
            <option value="">keep {info?.effort ?? "default"}</option>
            {["off", "minimal", "low", "medium", "high", "xhigh", "max"].map((e) => <option key={e}>{e}</option>)}
          </select>
        </label>
        <button>Use for next inference</button>
      </form>
    </details>
  );
}

export function TrajectoryView({
  name,
  state,
  entries,
  partial,
  highlight,
}: {
  name: string;
  state?: HostState;
  entries: StoredEntry[];
  partial: AgentSessionEvent | null;
  highlight: string | null;
}) {
  const { pick } = useContext(Workspace);
  const info = state?.trajectories.find((t) => t.name === name);
  const [inferences, setInferences] = useState<Inference[]>([]);
  const [calls, setCalls] = useState<ScriptCall[]>([]);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(!highlight);

  useEffect(() => {
    if (name) api.inferences(name).then(setInferences, () => setInferences([]));
  }, [name, entries.length]);
  useEffect(() => {
    if (name) api.scriptCalls(name).then(setCalls, () => setCalls([]));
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
  const run = waiting(state, name) ? "waiting" : (info?.state ?? "unknown");
  const interrupted = info && interruption(info);

  return (
    <section className="place trajectory-view">
      <header className="place-head">
        <div className="title">
          <h1>{name}</h1>
          <span className={`state ${run}`} title={run === "waiting" ? "Its foreground bash call is queued for admission under the host Bash budget." : undefined}>
            {run}
          </span>
          {interrupted && <span className="state interrupted">{interrupted}</span>}
          {info && info.pending > 0 && <span className="queued">{info.pending} queued</span>}
        </div>
        <p className="facts">
          <span>started by {info?.started_by ?? "human"}</span>
          <span>{info?.model ?? `${state?.model} (host default)`}</span>
          <span>effort {info?.effort ?? "default"}</span>
          <span>${(info?.cost ?? 0).toFixed(4)}</span>
          <span>{entries.length} entries</span>
        </p>
        <div className="actions">
          <ModelForm name={name} info={info} fallback={state?.model} />
          <button className="stop" title="Stop this trajectory's run and commands (Alt+.)" onClick={() => api.stopTrajectory(name)}>
            Stop {name}
          </button>
        </div>
      </header>
      <div
        className="log"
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
        {entries.slice(setup.length).map(({ seq, source, entry }) => (
          <div key={seq}>
            <article
              className={`entry ${source}${marginal(source, entry) ? " margin" : ""}${failed(entry) ? " failed" : ""}${entry.id === highlight ? " highlight" : ""}`}
              data-entry={entry.id}
              ref={entry.id === highlight ? (element) => element?.scrollIntoView({ block: "center" }) : undefined}
            >
              <div className="gutter" title={`#${seq} ${entry.timestamp}`}>
                <span className="who">{label(source, entry, name)}</span>
                <span className="when" title={entry.timestamp}>
                  #{seq} {clock(entry.timestamp)}
                </span>
              </div>
              <div className="body">
                <EntryBody entry={entry} source={source} />
              </div>
              <button className="pick" title="Add this entry to the message references" onClick={() => pick(`entry:${name}/${entry.id}`)}>
                select
              </button>
            </article>
            {byLeaf.get(entry.id)?.map((inference) => <Readings key={inference.id} inference={inference} />)}
            {scriptCalls(seq)}
          </div>
        ))}
        {partial && (
          <article className="entry self streaming">
            <div className="gutter">
              <span className="who">{name}</span>
              <span className="when">streaming</span>
            </div>
            <div className="body">
              <Partial event={partial} />
            </div>
          </article>
        )}
      </div>
    </section>
  );
}
