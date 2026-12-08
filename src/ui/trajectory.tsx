import { DeadlineForm } from "./deadline.tsx";
import { budgetText } from "../budgets.ts";
// An agent's record, read as a conversation and as a document. A turn opens with a message to the agent and runs
// until it settles; earlier turns fold to their head, their facts and the agent's last words. Each item has a margin
// of host facts beside its body; a tool call and its result are one item; a run of calls without words is one group.
import { memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import { bytes, clock, type BashDetails, type CommandRecord, type DeliveryDetails, type HostState, type Inference, type ScriptCall, type StackEdit, type StoredEntry, type TrajectoryInfo } from "./api.ts";
import { markSeen, openNeeds, useSeen, writtenThrough } from "./attention.ts";
import { activity, busy, contextOf, dollars, elapsed, focusOf, Live, origin, stops, tokens, useNow } from "./facts.ts";
import { streamingText } from "./floor.tsx";
import { FocusViews, Path, Workspace } from "./instruments.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { Kbd, KEYS, pickedLines, typing } from "./keys.tsx";
import { go, paths, setParam, useRoute } from "./route.ts";
import { ask, Copy, When } from "./shell.tsx";
import { RefChip, RefName, splitRefs, Words } from "./words.tsx";
import { viewBlocks } from "../instruments/validate.ts";
import "./record.css";

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
export const blocksText = (content: unknown) =>
  typeof content === "string"
    ? content
    : (content as any[]).map((block) => (block.type === "text" ? block.text : block.type === "image" ? `[image, ${block.mimeType}]` : text(block))).join("\n\n");

// Lines picked inside one entry's output: the entry that holds the output, which stream, and a 1-based range.
export type LineSelection = { entry: string; stream: string; from: number; to: number };
export type Selecting = { selection: LineSelection | null; select: (selection: LineSelection | null) => void };

const lineRef = (name: string, s: LineSelection) => `entry:${name}/${s.entry}#${s.stream ? `${s.stream}:` : ""}L${s.from}-L${s.to}`;

// The address of an entry, or of lines picked in it, that opens the record there.
const linkOf = (owner: string, entry: string, s?: LineSelection | null) =>
  `${location.origin}${paths.trajectory(owner, entry, s ? `${s.stream ? `${s.stream}:` : ""}${s.from}${s.to !== s.from ? `-${s.to}` : ""}` : undefined)}`;

function CopyLink({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const rest = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(rest);
  }, [copied]);
  return <button onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</button>;
}

const lineOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(".ln");

// How a run of output ended, printed as a mark at the end of its rail; a run still going is marked as running.
export type End = { ok: boolean; label: string; running?: boolean };

// Output on a hairline rail with numbered lines. Lines are picked with the mouse or, with the output focused, with
// the arrow keys. Output taller than its place folds to whole lines at its end (or its head), with the count of the
// rest printed on the rail; it expands in place. Lines are numbered from start, so a code block counts the lines of
// the message that holds it.
export function Output({
  value,
  kind = "",
  entry,
  selecting,
  end,
  head = false,
  start = 1,
  label,
}: {
  value: string;
  kind?: "stdout" | "stderr" | "";
  entry?: string;
  selecting?: Selecting;
  end?: End;
  head?: boolean;
  start?: number;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [long, setLong] = useState(false);
  const [fits, setFits] = useState<number | null>(null);
  const frame = useRef<HTMLPreElement>(null);
  const lines = useMemo(() => value.replace(/\n$/, "").split("\n"), [value]);
  const picked = selecting?.selection && selecting.selection.entry === entry && selecting.selection.stream === kind ? selecting.selection : null;
  useLayoutEffect(() => setFits(null), [value, open, wrap]);
  useLayoutEffect(() => {
    if (fits !== null || open) return;
    const element = frame.current!;
    if (element.scrollHeight <= element.clientHeight + 1) return setFits(lines.length);
    const rows = [...element.children] as HTMLElement[];
    let used = 0;
    let count = 0;
    for (const row of head ? rows : rows.reverse()) {
      if (used + row.offsetHeight > element.clientHeight) break;
      used += row.offsetHeight;
      count++;
    }
    setFits(Math.max(1, count - 1));
  }, [fits, open]);
  const measuring = fits === null && !open;
  const hidden = open || measuring ? 0 : lines.length - fits!;
  const first = head ? 0 : hidden;
  const shown = lines.slice(first, first + lines.length - hidden);
  // A picked line is always drawn: picking one in the folded part opens the output.
  useLayoutEffect(() => {
    if (picked && !measuring && (picked.from - start < first || picked.to - start >= first + shown.length)) setOpen(true);
  }, [picked, measuring]);
  useLayoutEffect(() => {
    if (measuring) return;
    const pre = frame.current!;
    setLong(wrap ? pre.scrollHeight > shown.length * parseFloat(getComputedStyle(pre).lineHeight) + 1 : pre.scrollWidth > pre.clientWidth);
  }, [measuring, wrap, shown.length, value]);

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
    event.stopPropagation();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const cursor = picked ? (picked.to === picked.from || step > 0 ? picked.to : picked.from) : step > 0 ? start + first - 1 : start + first + shown.length;
    const next = Math.min(start + lines.length - 1, Math.max(start, cursor + step));
    const anchor = picked && event.shiftKey ? (cursor === picked.to ? picked.from : picked.to) : next;
    if (next - start < first || next - start >= first + shown.length) setOpen(true);
    pick(anchor, next);
    requestAnimationFrame(() => frame.current?.querySelector(`[data-n="${next}"]`)?.scrollIntoView({ block: "nearest" }));
  }
  const fold = (where: string) => (
    <button className="out-fold" onClick={() => setOpen(true)}>
      {hidden} {where} {hidden === 1 ? "line" : "lines"} · {bytes(new Blob([value]).size)}
    </button>
  );

  return (
    <div className={`output ${kind}`}>
      {(kind || label) && <span className="stream-label">{label ?? kind}</span>}
      <span className="out-tools">
        {(long || !wrap) && (
          <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
            Wrap
          </button>
        )}
        <Copy value={value} />
      </span>
      {hidden > 0 && !head && fold("earlier")}
      <pre
        ref={frame}
        className={`${kind === "stderr" ? "err-lines" : ""}${measuring ? " measure" : ""}${wrap ? "" : " nowrap"}`}
        tabIndex={entry ? 0 : undefined}
        data-entry={entry}
        data-stream={kind}
        aria-label={entry ? `${label || kind || "output"}, ${lines.length} lines` : undefined}
        onMouseUp={entry ? onMouseUp : undefined}
        onKeyDown={entry ? onKeyDown : undefined}
      >
        {shown.map((line, i) => {
          const n = start + first + i;
          return (
            <span key={n} className={`ln${picked && n >= picked.from && n <= picked.to ? " picked" : ""}`} data-n={n}>
              {line}
              {"\n"}
            </span>
          );
        })}
      </pre>
      {hidden > 0 && head && fold("more")}
      {open && (
        <button className="out-fold" onClick={() => setOpen(false)}>
          fold
        </button>
      )}
      {end && <span className={`out-end${end.running ? " run" : end.ok ? " ok" : " bad"}`}>{end.label}</span>}
    </div>
  );
}

function BashOutput({ details, entry, selecting, end }: { details: BashDetails; entry?: string; selecting?: Selecting; end?: End }) {
  if (!details.stdout && !details.stderr) return null;
  return (
    <div className="outputs">
      {details.stdout && <Output value={details.stdout} kind="stdout" entry={entry} selecting={selecting} end={details.stderr ? undefined : end} />}
      {details.stderr && <Output value={details.stderr} kind="stderr" entry={entry} selecting={selecting} end={end} />}
    </div>
  );
}

function endOf(record?: CommandRecord): End | undefined {
  if (!record || record.state === "queued" || record.state === "running") return undefined;
  if (record.state === "exited") return { ok: record.exit_code === 0, label: `exit ${record.exit_code}` };
  return { ok: false, label: VERB[record.state].toLowerCase() };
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

// A duration as a reader says it: 41s, 3m 12s, 2h 5m.
const lasted = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
};

const VERB: Record<CommandRecord["state"], string> = {
  queued: "Queued",
  running: "Running",
  exited: "Ran",
  timed_out: "Timed out",
  failed: "Could not start",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
};

// An image in a fixed frame that opens larger in a dialog with its reference; with a reference it can be attached.
export function Picture({ src, alt, reference }: { src: string; alt: string; reference?: string }) {
  const { pick } = useContext(Workspace);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="picture" aria-label={`Open ${alt} larger`} onClick={() => dialog.current?.showModal()}>
        <img src={src} alt={alt} />
      </button>
      <dialog ref={dialog} className="picture-dialog" onClick={(event) => event.target === dialog.current && dialog.current.close()}>
        <img src={src} alt={alt} />
        <p className="fact-line">
          <span>{alt}</span>
          {reference && <RefChip value={reference} />}
        </p>
        <div className="row">
          {reference && (
            <button className="btn" onClick={() => (pick(reference), dialog.current?.close())}>
              Attach
            </button>
          )}
          <button className="btn" autoFocus onClick={() => dialog.current?.close()}>
            Close <Kbd of={KEYS.anywhere.close} />
          </button>
        </div>
      </dialog>
    </>
  );
}

function Pictures({ content, reference }: { content: unknown; reference?: string }) {
  if (!Array.isArray(content)) return null;
  return content.map((block, i) => (block.type === "image" ? <Picture key={i} src={`data:${block.mimeType};base64,${block.data}`} alt={`image, ${block.mimeType}`} reference={reference} /> : null));
}

// A call's result as the item needs it: the entry that holds it, its text, and whether the host recorded an error.
type Outcome = { entry: StoredEntry; message: any; value: string };

function outcomeOf(entry: StoredEntry): Outcome {
  const message = (entry.entry as any).message;
  const content = Array.isArray(message.content) ? message.content.filter((block: any) => block.type !== "image") : message.content;
  return { entry, message, value: blocksText(content) };
}

// The lines shown on the face of a long list, such as recorded acts or a command; the rest open from their count.
export const FEW = 3;

// A value in a few words: its first line, and how many lines follow.
function Gist({ value }: { value: string }) {
  const lines = value.trimEnd().split("\n");
  return (
    <>
      <code className="cmd">{lines[0]}</code>
      {lines.length > 1 && <span>{lines.length - 1} more lines</span>}
    </>
  );
}

// The last lines of a failure, numbered as in the whole.
function Tail({ value, kind = "", entry, selecting, end }: { value: string; kind?: "stdout" | "stderr" | ""; entry?: string; selecting?: Selecting; end?: End }) {
  const lines = value.replace(/\n$/, "").split("\n");
  return <Output value={lines.slice(-FEW).join("\n")} start={Math.max(1, lines.length - FEW + 1)} kind={kind} entry={entry} selecting={selecting} end={end} />;
}

// A call opens in place from its line; a link to one of its lines opens it too.
function useOpen(entry: string | undefined, selecting: Selecting) {
  const [open, setOpen] = useState(false);
  const shown = open || (entry !== undefined && selecting.selection?.entry === entry);
  return [shown, () => setOpen(!shown)] as const;
}

const lastLine = (value: string) => value.trimEnd().split("\n").at(-1) ?? "";

// Operations whose result is a one-line acknowledgment printed on the call's line; start and fork already say it.
const ACKNOWLEDGED = new Set(["start", "fork", "send", "link", "observe", "create_task", "work_on", "leave_task", "set_task_status", "set_task_title"]);

const COMMAND_TOOLS = new Set(["bash", "monitor"]);

function TerminalCall({ args, outcome, scripts, selecting }: { args: any; outcome?: Outcome; scripts: ReactNode; selecting: Selecting }) {
  const entry = outcome?.entry.entry.id;
  const [open, toggle] = useOpen(entry, selecting);
  const id = args.id === undefined ? /^Terminal (\S+)/.exec(outcome?.value ?? "")?.[1] : String(args.id);
  const verb = args.id === undefined ? "Opened" : args.input ? "Typed into" : "Read";
  return (
    <div className="tool-call" data-tool="terminal">
      <p className="tool-line" data-tool="terminal">
        <span className="dot" />
        <button type="button" className="call-open" aria-expanded={open} onClick={toggle}>
          <span className="verb">{verb} terminal</span>
          {args.input ? <Gist value={String(args.input)} /> : null}
        </button>
        {outcome?.message.isError && <span className="exit bad">error</span>}
        {id && (
          <button type="button" className="link" onClick={() => go(paths.terminal(id))}>
            terminal {id.slice(0, 8)}
          </button>
        )}
      </p>
      {scripts}
      {open && outcome && <Output value={outcome.value} entry={entry} selecting={selecting} />}
    </div>
  );
}

function BashCall({ tool, args, record, outcome, live, scripts, selecting }: { tool: string; args: any; record?: CommandRecord; outcome?: Outcome; live?: BashDetails; scripts: ReactNode; selecting: Selecting }) {
  const now = useNow();
  const details: BashDetails | undefined = tool === "bash" && outcome?.message.details?.command !== undefined ? outcome.message.details : undefined;
  const entry = outcome?.entry.entry.id;
  const [open, toggle] = useOpen(entry, selecting);
  const running = record?.state === "running";
  const verb = record ? (record.background && running ? "Monitoring" : record.background && record.state === "exited" ? "Monitored" : VERB[record.state]) : outcome ? `Called ${tool}` : `Calling ${tool}`;
  const ended = endOf(record);
  const failed = ended ? !ended.ok : Boolean(outcome?.message.isError);
  const shown = details ?? live;
  return (
    <div className="tool-call" data-tool={tool}>
      <p className={`tool-line${record?.state === "queued" ? " queued-fact" : ""}`} data-tool={tool}>
        <span className={`dot${running ? " run" : ""}`} />
        <button type="button" className="call-open" aria-expanded={open} onClick={toggle}>
          <span className="verb">{verb}</span>
          <Gist value={String(args.command ?? "")} />
        </button>
        {record?.exit_code != null && <span className={`exit${record.exit_code === 0 ? "" : " bad"}`}>exit {record.exit_code}</span>}
        {running && record.started_at && <span>{elapsed(record.started_at, now)}</span>}
        {record && seconds(record.started_at, record.ended_at) && <span>{seconds(record.started_at, record.ended_at)}</span>}
        {record?.expect && <span className={record.mismatch ? "fail-fact" : ""}>expected {record.expect}</span>}
        {record && <span>{record.background && record.pgid ? `pid ${record.pgid}` : `command ${record.id}`}</span>}
        {running && !open && live && <span className="outcome">{lastLine(live.stdout || live.stderr)}</span>}
      </p>
      {scripts}
      {open && <pre className="cmd-box">{args.command}</pre>}
      {open &&
        (details ? (
          <BashOutput details={details} entry={entry} selecting={selecting} end={ended} />
        ) : live ? (
          <BashOutput details={live} end={running && record.started_at ? { ok: true, running: true, label: `running · ${elapsed(record.started_at, now)}` } : undefined} />
        ) : null)}
      {open && outcome && !details && <Output value={outcome.value} entry={entry} selecting={selecting} end={outcome.message.isError ? { ok: false, label: "error" } : undefined} />}
      {!open && failed && (shown?.stderr || shown?.stdout || outcome?.value) && (
        <Tail value={shown?.stderr || shown?.stdout || outcome!.value} kind={shown?.stderr ? "stderr" : shown?.stdout ? "stdout" : ""} entry={entry} selecting={selecting} end={ended ?? { ok: false, label: "error" }} />
      )}
    </div>
  );
}

// A call's identifying arguments in a few words: its first two, each by its name.
function Gists({ args }: { args: Record<string, unknown> }) {
  return Object.entries(args)
    .slice(0, 2)
    .map(([key, value]) => (
      <span key={key} className="gist">
        {key} <Gist value={typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : JSON.stringify(value)} />
      </span>
    ));
}

function OperationCall({ name, block, outcome, live, scripts, selecting }: { name: string; block: any; outcome?: Outcome; live?: any; scripts: ReactNode; selecting: Selecting }) {
  const { message, ...rest } = block.arguments ?? {};
  const entry = outcome?.entry.entry.id;
  const [open, toggle] = useOpen(entry, selecting);
  const sent = block.name === "send" && !outcome?.message.isError ? /message (\d+)/.exec(outcome?.value ?? "")?.[1] : undefined;
  const target = (block.name === "start" || block.name === "fork") && typeof rest.name === "string" ? rest.name : null;
  if (target) delete rest.name;
  const failed = Boolean(outcome?.message.isError);
  const oneLine = outcome && ACKNOWLEDGED.has(block.name) && !failed && !outcome.value.includes("\n");
  return (
    <div className="tool-call" data-tool={block.name}>
      <p className="tool-line">
        <span className={`dot${!outcome ? " pending" : ""}`} />
        {target ? (
          <>
            <span className="verb">{block.name === "fork" ? "Forked" : "Started"}</span>
            <button className="link" data-agent={target} onClick={() => go(paths.trajectory(target))}>
              {target}
            </button>
            {block.name === "fork" && (
              <span title={`entry ${rest.entry}`}>
                from <span data-agent={String(rest.from)}>{String(rest.from)}</span>
              </span>
            )}
          </>
        ) : (
          <button type="button" className="call-open" aria-expanded={open} onClick={toggle}>
            <span className="verb">{block.name}</span>
            <Gists args={block.arguments ?? {}} />
          </button>
        )}
        {oneLine && !target && <span className="outcome">{outcome.value}</span>}
        {failed && <span className="exit bad">error</span>}
        {!outcome && <span>no result yet</span>}
        {!outcome && live && !open && <span className="outcome">{lastLine(blocksText(live.content ?? []))}</span>}
      </p>
      {open && !target && Object.keys(rest).length > 0 && (
        <dl className="args">
          {Object.entries(rest).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{typeof value === "string" && /^(entry|file|message):\S+$/.test(value) ? <RefChip value={value} /> : text(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {open && typeof message === "string" && message && <Words className="said" text={message} said={sent ? { ref: `message:${sent}`, agent: name } : null} />}
      {scripts}
      {open && outcome && !oneLine && !(target && !failed) && (
        (block.name === "introspect" || block.name === "workspace_sql") && !failed ? (
          <SqlRows value={outcome.value} entry={entry!} selecting={selecting} />
        ) : (
          <Output value={outcome.value} entry={entry} selecting={selecting} end={failed ? { ok: false, label: "error" } : undefined} />
        )
      )}
      {!open && failed && <Tail value={outcome!.value} entry={entry} selecting={selecting} end={{ ok: false, label: "error" }} />}
      {open && !outcome && live && <Output value={blocksText(live.content ?? [])} />}
    </div>
  );
}

type Context = { name: string; state?: HostState; records: CommandRecord[]; outcomes: Map<string, Outcome>; partial: AgentSessionEvent | null; scripts: (from: number, to: number) => ReactNode; selecting: Selecting; marks?: ReactNode };

// Who wrote an entry: an agent with its mark, or the human with theirs, and to whom it went.
function Author({ state, who, to, children }: { state?: HostState; who: string | null; to?: string; children?: ReactNode }) {
  return (
    <p className={`author${to ? " delivery" : ""}`}>
      {who ? (
        <span className="by" data-agent={who}>
          <Mark state={state} name={who} size="xs" />
          <b>{who}</b>
        </span>
      ) : (
        <span className="by">
          <span className="you-mark" aria-hidden="true" />
          <b>you</b>
        </span>
      )}
      {to && (
        <span className="to">
          {" → "}
          <span data-agent={to}>{to}</span>
        </span>
      )}
      {children}
    </p>
  );
}

const linesIn = (value: string) => value.split("\n").length;

function Blocks({ entry, seq, ctx, stopped }: { entry: SessionEntry; seq: number; ctx: Context; stopped: boolean }) {
  const message = (entry as any).message;
  const content = message.content;
  const source = (line: number) => ({ entry: entry.id, selecting: ctx.selecting, line });
  const said = { ref: `entry:${ctx.name}/${entry.id}`, agent: ctx.name };
  if (typeof content === "string")
    return (
      <>
        <Author state={ctx.state} who={ctx.name} />
        <Words className="said" text={content} source={source(1)} said={said} />
      </>
    );
  // Script calls made while a call ran sit between its line and its output.
  let from = seq;
  // A code block's lines are counted in the message's text, where its blocks are joined by line breaks.
  let line = 1;
  let views = 0;
  return (
    <>
      {((content as any[]).length > 0 || message.errorMessage) && (
        <Author state={ctx.state} who={ctx.name}>
          {ctx.marks}
        </Author>
      )}
      {(content as any[]).map((block, index) => {
        const at = line;
        line += block.type === "text" ? linesIn(block.text) : 1;
        if (block.type === "text") {
          const before = views;
          views += viewBlocks(block.text).length;
          return block.text.trim() ? <Words key={index} className="said" text={block.text} source={source(at)} said={{ ...said, before }} /> : null;
        }
        if (block.type === "thinking")
          return (
            <details key={index} className="thinking">
              <summary>thinking</summary>
              <p className="prose">{block.thinking}</p>
            </details>
          );
        if (block.type === "image") return <Picture key={index} src={`data:${block.mimeType};base64,${block.data}`} alt={`image, ${block.mimeType}`} reference={`entry:${ctx.name}/${entry.id}`} />;
        if (block.type === "toolCall") {
          const outcome = ctx.outcomes.get(block.id);
          const live = ctx.partial?.type === "tool_execution_update" && ctx.partial.toolCallId === block.id ? ctx.partial.partialResult : undefined;
          const scripts = ctx.scripts(from, outcome ? outcome.entry.seq : Infinity);
          if (outcome) from = outcome.entry.seq;
          const pictures = outcome && <Pictures content={outcome.message.content} reference={`entry:${ctx.name}/${outcome.entry.entry.id}`} />;
          return (
            <div key={index} className="call">
              {block.name === "terminal" ? (
                <TerminalCall args={block.arguments ?? {}} outcome={outcome} scripts={scripts} selecting={ctx.selecting} />
              ) : COMMAND_TOOLS.has(block.name) ? (
                <BashCall tool={block.name} args={block.arguments ?? {}} record={ctx.records.find((r) => r.call_id === block.id)} outcome={outcome} live={live?.details} scripts={scripts} selecting={ctx.selecting} />
              ) : (
                <OperationCall name={ctx.name} block={block} outcome={outcome} live={live} scripts={scripts} selecting={ctx.selecting} />
              )}
              {pictures}
            </div>
          );
        }
        return <Output key={index} value={text(block)} />;
      })}
      {message.errorMessage && <p className="host-note fail-fact">{message.errorMessage}</p>}
      {!stopped && message.stopReason === "aborted" && <p className="host-note">The host stopped this inference.</p>}
      {message.stopReason && !["stop", "toolUse", "aborted", "error"].includes(message.stopReason) && <p className="host-note">stopped: {message.stopReason}</p>}
    </>
  );
}

// A delivered message: who sent it, its id and its other facts are printed from its details; what was delivered is
// drawn beneath. The "From:" line the model reads repeats those facts, so it is not drawn when the details say them.
function Delivery({ entry, source, name, state }: { entry: SessionEntry & { type: "custom_message" }; source: string; name: string; state?: HostState }) {
  const value = blocksText(entry.content);
  const details = entry.details as DeliveryDetails | undefined;
  if (source === "watcher" || source === "note") return <p className={`host-note${source === "watcher" ? " watcher" : ""}`}>{value}</p>;
  const [head, ...rest] = value.startsWith("From: ") ? value.split("\n\n") : ["", value];
  const more = details && head ? head.split(" · ").slice(1).filter((part) => !/^(message|task) \d+$/.test(part)) : [];
  return (
    <>
      <Author state={state} who={details?.sender ?? null} to={name}>
        {details?.messageId !== undefined && <span>message {details.messageId}</span>}
        {details?.task != null && <span>task {details.task}</span>}
        {more.map((part) => (
          <span key={part} className={part === "response needed from human" ? "attn-fact" : undefined}>
            {part}
          </span>
        ))}
      </Author>
      {head && !details && <p className="delivered-head">{head}</p>}
      <Words className="said" text={rest.join("\n\n")} said={details?.sender && details.messageId !== undefined ? { ref: `message:${details.messageId}`, agent: details.sender } : null} />
      <Pictures content={entry.content} reference={`entry:${name}/${entry.id}`} />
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
      <Output value={outcome.value} entry={entry.entry.id} selecting={ctx.selecting} end={outcome.message.isError ? { ok: false, label: "error" } : undefined} />
      <Pictures content={outcome.message.content} reference={`entry:${ctx.name}/${entry.entry.id}`} />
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
        <Output value={text({ ...entry, id: undefined, parentId: undefined, timestamp: undefined })} head />
      </details>
    );
  const message = entry.message as any;
  if (message.role === "toolResult") return <LoneResult entry={item.entries[0]} ctx={ctx} />;
  if (message.role === "user")
    return (
      <>
        <Author state={ctx.state} who={null} to={ctx.name} />
        <Words
          className="said"
          text={blocksText(typeof message.content === "string" ? message.content : message.content.filter((b: any) => b.type !== "image"))}
          source={{ entry: entry.id, selecting: ctx.selecting, line: 1 }}
        />
        <Pictures content={message.content} reference={`entry:${ctx.name}/${entry.id}`} />
      </>
    );
  const notes = item.entries.filter((e) => e.entry.type === "custom_message");
  return (
    <>
      <Blocks entry={entry} seq={seq} ctx={ctx} stopped={notes.length > 0} />
      {notes.map((note) => (
        <p key={note.seq} className="host-note">
          {blocksText((note.entry as any).content)}
        </p>
      ))}
    </>
  );
}

// The notes Pi writes before an agent's first message: its model, thinking level, system prompt and tools.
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
        <When at={entries[0].entry.timestamp} />
      </div>
      <details className="bd raw">
        <summary>{parts.join(" · ")}</summary>
        {entries.map(({ seq, entry }) => {
          const e = entry as any;
          return e.type === "message" ? <MessageView key={seq} message={e.message} /> : null;
        })}
      </details>
    </article>
  );
}

// One message as a model was sent it, drawn for a human and exact: text as text with its line breaks, a tool call
// as the record's printed line, a tool result as output, an image in a fixed frame.
export function MessageView({ message }: { message: any }) {
  if (message.role === "system")
    return (
      <>
        {Object.entries(message.sections ?? {}).map(([section, value]) => (
          <div key={section} className="msg-part">
            <span className="label">{section}</span>
            <Output value={String(value)} head />
          </div>
        ))}
        {typeof message.content === "string" && message.content && <Output value={message.content} head />}
        {message.toolsAdded?.length > 0 && (
          <div className="msg-part">
            <span className="label">{message.toolsAdded.length} tools</span>
            <Output value={text(message.toolsAdded)} head />
          </div>
        )}
      </>
    );
  const blocks: any[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
  return (
    <>
      {blocks.map((block, i) => {
        if (block.type === "text") return <Output key={i} value={block.text} head end={message.role === "toolResult" && message.isError && i === blocks.length - 1 ? { ok: false, label: "error" } : undefined} />;
        if (block.type === "thinking")
          return (
            <div key={i} className="msg-part">
              <span className="label">thinking</span>
              <Output value={block.thinking} head />
            </div>
          );
        if (block.type === "toolCall")
          return (
            <p key={i} className="tool-line">
              <span className="dot" />
              <span className="verb">{block.name}</span>
              <code>{block.name === "bash" && Object.keys(block.arguments ?? {}).length === 1 ? block.arguments.command : JSON.stringify(block.arguments)}</code>
              <span>call {block.id}</span>
            </p>
          );
        if (block.type === "image") return <Picture key={i} src={`data:${block.mimeType};base64,${block.data}`} alt={`image, ${block.mimeType}`} />;
        return <Output key={i} value={text(block)} head />;
      })}
    </>
  );
}

// An operation a program of this agent called through the host's HTTP API. No model saw it, so it is not a transcript entry.
function ScriptCallRow({ call, name }: { call: ScriptCall; name: string }) {
  const [open, setOpen] = useState(false);
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call.arguments);
  } catch {
    // Shown as written when opened.
  }
  return (
    <div className="entry script" data-script-call={call.id}>
      <p className="tool-line">
        <span className="dot hollow" />
        <button type="button" className="call-open" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="verb">{call.name}</span>
          {args && typeof args === "object" && <Gists args={args} />}
        </button>
        <span>by a script</span>
        <span>script call {call.id}</span>
        <When at={call.created_at} />
        {call.is_error ? <span className="exit bad">failed</span> : null}
      </p>
      {open && <Output value={call.arguments} head />}
      {open && call.result && <Output value={call.result} head label="result" />}
      {!open && call.is_error && call.result ? <Tail value={call.result} end={{ ok: false, label: "failed" }} /> : null}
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
      <When at={inference.created_at} />
      {response && <span>{seconds(inference.created_at, response.entry.timestamp)}</span>}
      {inference.stop_reason === "error" && <span className="fail-fact">failed: {inference.error}</span>}
      <button className={`saw${open ? " open" : ""}`} aria-pressed={open} onClick={() => setParam("panel", open ? null : `stack:${inference.id}`)}>
        Context
      </button>
    </div>
  );
}

// The readings of a turn's inferences on one line: the latest model and context, tokens, cost and model time summed.
function TurnReadings({ answered, openStack }: { answered: { inference: Inference; response: StoredEntry }[]; openStack: number | null }) {
  const last = answered.at(-1)!.inference;
  const context = contextOf(last.readings);
  const usages = answered.map(({ response }) => (response.entry as any).message?.usage).filter(Boolean);
  const sum = (read: (usage: any) => number) => usages.reduce((total, usage) => total + (read(usage) ?? 0), 0);
  const took = answered.reduce((total, { inference, response }) => total + Date.parse(response.entry.timestamp) - Date.parse(inference.created_at), 0);
  return (
    <div className="readings turn-readings">
      <b>
        {answered.length} {answered.length === 1 ? "inference" : "inferences"}
      </b>
      <span>
        {last.model.split("/").pop()}
        {last.effort !== "off" && ` · ${last.effort}`}
      </span>
      {context && (
        <span title="The host's estimate at the latest inference">
          ctx ≈ {tokens(context.used)} / {tokens(context.window)}
        </span>
      )}
      {usages.length > 0 && (
        <span>
          in {tokens(sum((u) => u.input))} · out {tokens(sum((u) => u.output))}
        </span>
      )}
      {usages.length > 0 && <span>{dollars(sum((u) => u.cost?.total))}</span>}
      <span>{(took / 1000).toFixed(1)}s in the model</span>
      <button className={`saw${openStack === last.id ? " open" : ""}`} aria-pressed={openStack === last.id} onClick={() => setParam("panel", openStack === last.id ? null : `stack:${last.id}`)}>
        Context
      </button>
    </div>
  );
}

export const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

const price = (n: number | null) => (n === null ? "?" : `$${n}`);

// The model and effort fields of a form that sets or creates an agent, prefilled with an agent's choice.
export function ModelFields({ info, fallback, models }: { info?: Pick<TrajectoryInfo, "model" | "effort">; fallback?: string; models: Awaited<ReturnType<typeof api.models>> }) {
  const list = useId();
  return (
    <>
      <label>
        Model <input name="model" list={list} defaultValue={info?.model ?? ""} placeholder={`${fallback} (host default)`} autoComplete="off" />
      </label>
      <datalist id={list}>
        {models.map((m) => (
          <option key={m.model} value={m.model} label={`${tokens(m.context_window)} context · ${price(m.input_price)} in · ${price(m.output_price)} out per M tokens`} />
        ))}
      </datalist>
      <label>
        Effort
        <select name="effort" defaultValue={info?.effort ?? ""}>
          <option value="">default</option>
          {EFFORTS.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
      </label>
    </>
  );
}

export function useModels() {
  const [models, setModels] = useState<Awaited<ReturnType<typeof api.models>>>([]);
  return [models, () => api.models().then(setModels, () => setModels([]))] as const;
}

function BudgetForm({ info }: { info: TrajectoryInfo }) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const own = info.budgets.find(b => b.trajectory_id === info.id);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const value = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    const budget = { ...(value("usd") !== "" && { usd: Number(value("usd")) }), ...(value("responses") !== "" && { responses: Number(value("responses")) }) };
    if (await busy(form, api.operation("set_budget", { name: info.name, budget }))) ref.current?.hidePopover();
  }
  return <>
    <button className="link" popoverTarget="budget-form" disabled={!live}>{info.budgets.length ? "Advisory budget" : "Set budget"}</button>
    <div popover="auto" id="budget-form" className="model-form" ref={ref}>
      <form className="form" onSubmit={submit} key={`${info.id}:${own?.usd}:${own?.responses}`}>
        {info.budgets.map(b => <span key={b.trajectory_id}>{budgetText(b)}</span>)}
        <span className="label">Shared headroom, not reserved or enforced</span>
        <label>Own subtree USD target <input type="number" min="0" step="any" name="usd" defaultValue={own?.usd ?? ""} placeholder="Unlimited" /></label>
        <label>Own subtree response target <input type="number" min="0" step="1" name="responses" defaultValue={own?.responses ?? ""} placeholder="Unlimited" /></label>
        <div className="row"><button className="btn primary">Set</button></div>
      </form>
    </div>
  </>;
}

function ModelForm({ name, info, fallback, children }: { name: string; info?: TrajectoryInfo; fallback?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const [models, loadModels] = useModels();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    if (await busy(form, api.setModel(name, { model: field("model"), effort: field("effort") }))) ref.current?.hidePopover();
  }
  return (
    <>
      <button className="link model-fact" popoverTarget="model-form" disabled={!live}>
        {children}
      </button>
      <div popover="auto" id="model-form" className="model-form" ref={ref} onToggle={(e) => e.newState === "open" && loadModels()}>
        <form className="form" onSubmit={submit} key={`${info?.model}:${info?.effort}`}>
          <ModelFields info={info} fallback={fallback} models={models} />
          <div className="row">
            <button className="btn primary">Set</button>
          </div>
        </form>
      </div>
    </>
  );
}

// Where a fork starts: the entry it is cut after, and for an edit of the human's message, that message and its text.
type ForkPoint = { id: string; seq: number; edit?: { seq: number; text: string } };

function ForkForm({ from, at, info, fallback }: { from: string; at: ForkPoint | null; info?: TrajectoryInfo; fallback?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [models, loadModels] = useModels();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!at) return;
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    if (!(await busy(form, api.operation("fork", { name, from, entry: at.id, message: field("message"), ...(field("model") && { model: field("model") }), ...(field("effort") && { effort: field("effort") }) })))) return;
    form.reset();
    ref.current?.hidePopover();
    go(paths.trajectory(name));
  }
  const edit = at?.edit;
  return (
    <div popover="auto" id="fork-form" className="entry-form" ref={ref} onToggle={(e) => e.newState === "open" && (loadModels(), ref.current?.querySelector<HTMLInputElement>("input")?.focus())}>
      <form className="form fork" onSubmit={submit} key={at ? `${at.id}:${edit?.seq ?? ""}:${info?.model}:${info?.effort}` : ""}>
        <span className="label">{edit ? `Edit and fork ${from} from #${edit.seq}` : `Fork ${from} from #${at?.seq}`}</span>
        <input name="name" placeholder="Name" aria-label="Name of the new agent" required autoComplete="off" />
        <textarea
          name="message"
          className="words"
          rows={edit ? Math.min(12, linesIn(edit.text) + 1) : 2}
          defaultValue={edit?.text ?? ""}
          placeholder="First message"
          aria-label="First message"
        />
        <ModelFields info={info} fallback={fallback} models={models} />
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
    <div popover="auto" id="send-form" className="entry-form" ref={ref} onToggle={(e) => e.newState === "open" && ref.current?.querySelector<HTMLSelectElement>("select")?.focus()}>
      <form className="form send-ref" onSubmit={submit}>
        <span className="label">Send to an agent</span>
        {reference && <RefChip value={reference} />}
        <select name="to" aria-label="Send to" required defaultValue="">
          <option value="" disabled>
            Agent
          </option>
          {others.map((t) => (
            <option key={t.name}>{t.name}</option>
          ))}
        </select>
        <input name="message" className="words" placeholder="Message" aria-label="Message" />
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
    const last = items.at(-1)?.entries[0];
    const stopped = last?.entry.type === "message" && (last.entry.message as any).stopReason === "aborted";
    const item = message?.role === "toolResult" ? owner.get(message.toolCallId) : stored.source === "note" && stopped ? items.at(-1) : undefined;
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
  if (message.stopReason === "aborted" && !message.content?.length) return "stop";
  const calls = Array.isArray(message.content) ? message.content.filter((block: any) => block.type === "toolCall") : [];
  const record = calls[0] && records.find((r) => r.call_id === calls[0].id);
  if (record) return `${calls[0].name} · load ${record.load}`;
  return calls.length ? calls.map((c: any) => c.name).join(" · ") : "prose";
}

const assistantOf = (item: Item) => {
  const { entry } = item.entries[0];
  return entry.type === "message" && (entry.message as any).role === "assistant" ? (entry.message as any) : null;
};
const callsOf = (message: any): any[] => (Array.isArray(message?.content) ? message.content.filter((block: any) => block.type === "toolCall") : []);
const wordsOf = (message: any): string =>
  typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content)
      ? message.content
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("\n\n")
          .trim()
      : "";
const wakes = (item: Item) => {
  const { entry, source } = item.entries[0];
  return (entry.type === "custom_message" && (source === "human" || source === "peer" || source === "watcher")) || (entry.type === "message" && (entry.message as any).role === "user");
};
const fromHuman = (item: Item) => item.entries[0].source === "human" || (item.entries[0].entry.type === "message" && (item.entries[0].entry.message as any).role === "user");
const asksHuman = (item: Item) => callsOf(assistantOf(item)).some((call) => call.name === "send" && call.arguments?.request === "human");
// A call made without words, whose item holds nothing but the call and its results.
const quiet = (item: Item) => {
  const message = assistantOf(item);
  return callsOf(message).length > 0 && !wordsOf(message) && item.entries.slice(1).every((e) => e.entry.type === "message");
};
const headText = (item: Item) => {
  const { entry } = item.entries[0];
  const value = entry.type === "custom_message" ? blocksText(entry.content) : entry.type === "message" ? blocksText((entry.message as any).content) : "";
  return value.replace(/^From: [^\n]*\n\n/, "");
};

// An entry as the record prints it on one line: its words, then what it ran or called.
export function entryLine(stored: StoredEntry) {
  const item = { entries: [stored] };
  const message = assistantOf(item);
  const calls = callsOf(message).map((call) => (call.name === "bash" ? `Ran ${call.arguments?.command ?? ""}` : `Called ${call.name}`));
  return [splitRefs(message ? wordsOf(message) : headText(item)).words, ...calls].filter(Boolean).join(" · ").replace(/\s+/g, " ").trim();
}

// A turn: a message that woke the agent and everything it did until it settled. Items before the first such
// message form a turn without a head.
type Turn = { key: number; head: Item | null; items: Item[] };

function turnsOf(items: Item[]) {
  const turns: Turn[] = [];
  let settled = true;
  for (const item of items) {
    if (!turns.length || (settled && wakes(item))) turns.push({ key: item.entries[0].seq, head: wakes(item) ? item : null, items: [] });
    turns.at(-1)!.items.push(item);
    const message = assistantOf(item);
    if (message) settled = callsOf(message).length === 0;
  }
  return turns;
}

// The agent's last words in a turn: its final message when that message makes no call.
const finalOf = (turn: Turn) => {
  const last = turn.items.at(-1)!;
  return last !== turn.head && assistantOf(last) && !callsOf(assistantOf(last)).length ? last : null;
};

type Part = { item: Item } | { group: Item[] };

function partsOf(items: Item[]) {
  const parts: Part[] = [];
  for (const item of items) {
    const last = parts.at(-1);
    if (quiet(item) && last && "group" in last) last.group.push(item);
    else if (quiet(item) && last && "item" in last && quiet(last.item)) parts[parts.length - 1] = { group: [last.item, item] };
    else parts.push({ item });
  }
  return parts;
}

// What a run of items did, from host facts: its calls, which failed or still run, how long it took.
function factsOf(items: Item[], records: Map<string, CommandRecord>, now: number) {
  let calls = 0;
  let bash = 0;
  const failed: Item[] = [];
  const running: Item[] = [];
  const said: string[] = [];
  for (const item of items) {
    for (const call of callsOf(assistantOf(item))) {
      calls++;
      const record = records.get(call.id);
      const result = item.entries.find((e) => (e.entry as any).message?.toolCallId === call.id);
      if (call.name === "bash") bash++;
      said.push(call.name === "bash" ? String(call.arguments?.command ?? "") : call.name);
      if (record?.state === "running" || record?.state === "queued" || !result) running.includes(item) || running.push(item);
      else if ((result.entry as any).message.isError || endOf(record)?.ok === false) failed.includes(item) || failed.push(item);
    }
  }
  const from = Date.parse(items[0].entries[0].entry.timestamp);
  const to = running.length ? now : Date.parse(items.at(-1)!.entries.at(-1)!.entry.timestamp);
  return { calls, bash, failed, running, said, took: lasted(to - from) };
}

// A run of calls without words between them, as one printed line that opens to the calls. Calls that failed or
// still run are drawn while it is closed.
function Group({ items, open, onToggle, records, now, render }: { items: Item[]; open: boolean; onToggle: () => void; records: Map<string, CommandRecord>; now: number; render: (item: Item) => ReactNode }) {
  const facts = factsOf(items, records, now);
  const commands = facts.bash === facts.calls;
  const outcome = facts.running.length ? `${facts.running.length} running` : facts.failed.length ? `${facts.failed.length} failed` : commands ? "all exit 0" : "no errors";
  const first = items[0].entries[0];
  return (
    <div className={`group${open ? " open" : ""}`}>
      <div className="entry group-line">
        <div className="mg">
          <b>#{first.seq}</b>
          <When at={first.entry.timestamp} />
        </div>
        <button className="group-fold" aria-expanded={open} onClick={onToggle}>
          <span className="sq" aria-hidden="true" />
          <b>
            {facts.calls} {commands ? "commands" : "tool calls"}
          </b>
          <span className={facts.failed.length && !facts.running.length ? "fail-fact" : facts.running.length ? "" : "ok-fact"}>{outcome}</span>
          <span>{facts.took}</span>
          <code className="said-calls">{facts.said.join(" · ")}</code>
        </button>
      </div>
      {open ? items.map(render) : items.filter((item) => facts.failed.includes(item) || facts.running.includes(item)).map(render)}
    </div>
  );
}

type Edit = { version: StackEdit; before?: Inference; after?: Inference };

// What an item's controls do; one object for the record, so items need not be drawn again when it is.
type Acts = {
  choose: (item: Item | null) => void;
  select: (selection: LineSelection | null) => void;
  fork: (item: Item, at: ForkPoint) => void;
  editFork: (item: Item) => void;
  attach: (reference: string) => void;
  send: (item: Item, reference: string) => void;
  more: (item: Item, button: HTMLElement) => void;
};

// The props an item is drawn from; an item is drawn again only when one of them changes.
type ItemProps = {
  item: Item;
  name: string;
  owner: string;
  people?: HostState;
  records: CommandRecord[];
  calls: ScriptCall[];
  live: AgentSessionEvent | null;
  picked: LineSelection | null;
  chosen: boolean;
  highlighted: boolean;
  inference?: Inference;
  answers: Inference[];
  orphans: Inference[];
  openStack: number | null;
  edit?: Edit;
  forked: string[];
  cut: string | null;
  fresh: number;
  turn: number | null;
  act: Acts;
};

const sameProps = (a: ItemProps, b: ItemProps) =>
  (Object.keys(a) as (keyof ItemProps)[]).every((key) => {
    const [x, y] = [a[key], b[key]];
    return x === y || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((value, i) => value === y[i]));
  });

const ItemView = memo(function ItemView({ item, name, owner, people, records, calls, live, picked, chosen, highlighted, inference, answers, orphans, openStack, edit, forked, cut, fresh, turn, act }: ItemProps) {
  const livePage = useContext(Live);
  const articleRef = useRef<HTMLElement>(null);
  const first = item.entries[0];
  const last = item.entries.at(-1)!;
  const ancestral = owner !== name;
  const outcomes = new Map<string, Outcome>();
  for (const stored of item.entries.slice(1)) if (stored.entry.type === "message") outcomes.set((stored.entry.message as any).toolCallId, outcomeOf(stored));
  const scripts = (from: number, to: number) => {
    const shown = calls.filter((call) => call.seq >= from && call.seq < to);
    return shown.length ? shown.map((call) => <ScriptCallRow key={`c${call.id}`} call={call} name={name} />) : null;
  };
  const [shown, setShown] = useState<number[]>([]);
  const marks = answers.map((answer) => {
    const open = shown.includes(answer.id) || openStack === answer.id;
    return (
      <button key={answer.id} className={`inf${answer.stop_reason === "error" ? " bad" : ""}`} aria-expanded={open} title="Its readings and context" onClick={() => setShown(open ? shown.filter((id) => id !== answer.id) : [...shown, answer.id])}>
        inference {answer.id}
      </button>
    );
  });
  const ctx: Context = { name: owner, state: people, records, outcomes, partial: live, scripts, selecting: { selection: picked, select: act.select }, marks };
  const compare = edit?.before && edit.after ? `compare:${edit.before.id}:${edit.after.id}` : null;
  const lines = picked ? `${picked.stream ? `${picked.stream} ` : ""}L${picked.from}${picked.to !== picked.from ? `–L${picked.to}` : ""}` : null;
  const reference = picked ? lineRef(owner, picked) : `entry:${owner}/${first.entry.id}`;
  const human = fromHuman(item);
  const forkHere = () => (human ? act.editFork(item) : act.fork(item, { id: last.entry.id, seq: last.seq }));
  const keys: Record<string, () => void> = {
    a: () => act.attach(reference),
    w: () => inference && setParam("panel", `stack:${inference.id}`),
    c: () => compare && setParam("panel", compare),
    ".": () => act.more(item, articleRef.current!.querySelector<HTMLElement>(".entry-actions .more")!),
    ...(livePage && { f: forkHere, s: () => act.send(item, reference) }),
  };
  return (
    <div className={`item${ancestral ? " ancestral" : ""}`}>
      {fresh > 0 && (
        <p className="new-since" role="separator">
          <span>{fresh} new</span>
        </p>
      )}
      <article
        ref={articleRef}
        className={`entry ${first.source}${turn !== null ? " turn-head" : ""}${highlighted ? " arrived highlight" : ""}${chosen ? " chosen" : ""}${picked ? " has-lines" : ""}`}
        data-entry={first.entry.id}
        data-owner={owner}
        data-seq={first.seq}
        data-last={last.seq}
        tabIndex={0}
        aria-label={`Entry ${first.seq}`}
        onFocus={(event) => event.target === event.currentTarget && event.currentTarget.matches(":focus-visible") && act.choose(item)}
        onClick={(event) => !(event.target as HTMLElement).closest("button, a, summary, pre, input, textarea") && getSelection()?.isCollapsed !== false && act.choose(chosen ? null : item)}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
          if (event.key === "Escape" && chosen && event.target === event.currentTarget) {
            event.stopPropagation();
            return act.choose(null);
          }
          const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
          if (step) {
            event.preventDefault();
            const all = [...event.currentTarget.closest(".log")!.querySelectorAll<HTMLElement>("article.entry[tabindex]")];
            const next = all[all.indexOf(event.currentTarget) + step];
            next?.focus({ preventScroll: true });
            next?.scrollIntoView({ block: "nearest" });
            return;
          }
          const run = keys[event.key];
          if (!run) return;
          event.preventDefault();
          run();
        }}
      >
        <div className="mg">
          <b>#{first.seq}</b>
          <When at={first.entry.timestamp} />
          {turn !== null && <span className="turn-no">turn {turn}</span>}
          {kindOf(item, records)
            .split(" · ")
            .map((part) => (
              <span key={part}>{part}</span>
            ))}
          {ancestral && <span>{owner}'s</span>}
        </div>
        <div className="bd">
          <ItemBody item={item} ctx={ctx} />
          {edit && (
            <p className="host-note edit-fact">
              <span>
                stack {edit.version.origin} {edit.version.id}
                {edit.before && edit.after && ` · context ≈ ${tokens(contextOf(edit.before.readings)?.used ?? 0)} → ${tokens(contextOf(edit.after.readings)?.used ?? 0)}`}
                {!edit.after && " · not sent yet"}
              </span>
              {compare && (
                <button className="link" onClick={() => setParam("panel", compare)}>
                  Compare
                </button>
              )}
            </p>
          )}
          {forked.map((fork) => (
            <button key={fork} className="forkpin" data-agent={fork} onClick={() => go(paths.trajectory(fork))}>
              {people && <Mark state={people} name={fork} size="sm" />}
              {fork} forked here
            </button>
          ))}
          {item.entries.map((stored) => {
            const record = records.find((r) => r.mismatch && r.call_id === (stored.entry as any).message?.toolCallId);
            return record ? (
              <p key={stored.seq} className="host-note mismatch">
                <i aria-hidden="true" />
                expected {record.expect}, got {record.state === "exited" ? `exit ${record.exit_code}` : record.state} · fork point #{stored.seq}
                <button className="link" disabled={!livePage} onClick={() => act.fork(item, { id: stored.entry.id, seq: stored.seq })}>
                  Fork here
                </button>
              </p>
            ) : null;
          })}
        </div>
        <div className="entry-actions" role="toolbar" aria-label={lines ? `Actions for ${lines}` : "Actions for this entry"}>
          {lines && <span className="sel">{lines}</span>}
          {lines ? (
            <CopyLink value={linkOf(owner, picked!.entry, picked)} />
          ) : (
            <button className={`fork-here${human ? " edit-fork" : ""}`} disabled={!livePage} onClick={forkHere}>
              {human ? "Edit and fork" : "Fork"}
              {chosen && <Kbd of={KEYS.record.fork} />}
            </button>
          )}
          <button className="pick" onClick={keys.a}>
            Attach
            {(chosen || lines) && <Kbd of={KEYS.record.attach} />}
          </button>
          {!lines && (
            <button className="saw-here" disabled={!inference} onClick={keys.w}>
              Context{chosen && <Kbd of={KEYS.record.saw} />}
            </button>
          )}
          {compare && !lines && (
            <button className="compare" onClick={keys.c}>
              Compare{chosen && <Kbd of={KEYS.record.compare} />}
            </button>
          )}
          <button className="more" aria-label="More actions" aria-haspopup="menu" onClick={(event) => act.more(item, event.currentTarget)}>
            More{(chosen || lines) && <Kbd of={KEYS.record.more} />}
          </button>
        </div>
      </article>
      {cut && (
        <p className="fork-cut" role="separator">
          {cut}
        </p>
      )}
      {answers
        .filter((answer) => shown.includes(answer.id) || openStack === answer.id)
        .map((answer) => (
          <Readings key={answer.id} inference={answer} response={first} open={openStack === answer.id} />
        ))}
      {orphans.map((orphan) => (
        <Readings key={orphan.id} inference={orphan} open={openStack === orphan.id} />
      ))}
      {calls
        .filter((call) => call.seq === last.seq)
        .map((call) => (
          <ScriptCallRow key={`c${call.id}`} call={call} name={name} />
        ))}
    </div>
  );
}, sameProps);

// An item as Markdown, with its exact reference, for pasting anywhere.
function markdownOf(item: Item, owner: string) {
  const { entry, seq, source } = item.entries[0];
  const fence = (value: string, lang = "") => `\`\`\`\`${lang}\n${value.replace(/\n$/, "")}\n\`\`\`\``;
  const parts: string[] = [];
  if (entry.type === "custom_message") {
    const details = entry.details as DeliveryDetails | undefined;
    parts.push(`**${details?.sender ?? (source === "human" ? "you" : "host")}** → ${owner} · #${seq} · ${clock(entry.timestamp)}`, headText(item));
  } else if (entry.type === "message") {
    const message = entry.message as any;
    parts.push(`**${message.role === "user" ? "you" : owner}** · #${seq} · ${clock(entry.timestamp)}`);
    for (const block of typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content) {
      if (block.type === "text" && block.text.trim()) parts.push(block.text);
      if (block.type !== "toolCall") continue;
      parts.push(block.name === "bash" ? fence(`$ ${block.arguments?.command ?? ""}`, "sh") : `\`${block.name}\` ${JSON.stringify(block.arguments)}`);
      const result = item.entries.find((e) => (e.entry as any).message?.toolCallId === block.id);
      if (result) parts.push(fence(outcomeOf(result).value));
    }
  }
  parts.push(`entry:${owner}/${entry.id}`);
  return parts.join("\n\n");
}

// The thread an item belongs to: between its sender and its recipient, or on its task.
function exchangeOf(item: Item, owner: string) {
  const { entry } = item.entries[0];
  if (entry.type === "custom_message") {
    const details = entry.details as DeliveryDetails | undefined;
    if (details?.task != null) return `exchange:task:${details.task}`;
    return details?.sender ? `exchange:${details.sender}:${owner}` : null;
  }
  const send = callsOf(assistantOf(item)).find((call) => call.name === "send");
  if (!send) return null;
  if (typeof send.arguments?.task === "number") return `exchange:task:${send.arguments.task}`;
  const to = send.arguments?.to;
  return Array.isArray(to) && to.length === 1 ? `exchange:${owner}:${to[0]}` : null;
}

// Where the human was reading each record and which turns and groups they opened or folded, for this tab's session.
const PLACES = "apple-pi-reading";
const FOLDS = "apple-pi-folds";
type Place = { seq: number; offset: number; follow: boolean };
const stored = <T,>(key: string): Record<string, T> => JSON.parse(sessionStorage.getItem(key) ?? "{}");
const store = <T,>(key: string, name: string, value: T) => sessionStorage.setItem(key, JSON.stringify({ ...stored<T>(key), [name]: value }));

// The items drawn in the log, top to bottom.
const drawn = (log: HTMLElement) => [...log.querySelectorAll<HTMLElement>("article.entry[data-seq]")];
// The first drawn item whose bottom is below the log's top edge.
function firstVisible(log: HTMLElement) {
  const top = log.getBoundingClientRect().top;
  const all = drawn(log);
  let [lo, hi, found] = [0, all.length - 1, -1];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].getBoundingClientRect().bottom > top) [found, hi] = [mid, mid - 1];
    else lo = mid + 1;
  }
  return found < 0 ? null : { element: all[found], top };
}
// The drawn item at a seq, or the last drawn one before it when it is folded away.
const drawnAt = (log: HTMLElement, seq: number) => drawn(log).findLast((element) => Number(element.dataset.seq) <= seq) ?? null;
// The last item whose top is above the log's bottom edge: what the human has had in view.
function lastInView(log: HTMLElement) {
  const bottom = log.getBoundingClientRect().bottom;
  return drawn(log).findLast((element) => element.getBoundingClientRect().top < bottom);
}
const placeAt = (log: HTMLElement, at: { seq: number; offset: number }) => {
  const element = drawnAt(log, at.seq);
  if (element) log.scrollTop += element.getBoundingClientRect().top - log.getBoundingClientRect().top - at.offset;
};

// Keeps an array's identity, and each element's, while the values are the same, so drawn items are not redrawn.
function keep<T>(previous: T[], next: T[]): T[] {
  const known = new Map(previous.map((value) => [JSON.stringify(value), value]));
  const merged = next.map((value) => known.get(JSON.stringify(value)) ?? value);
  return merged.length === previous.length && merged.every((value, i) => value === previous[i]) ? previous : merged;
}

// What the agent is doing at the end of its record when it is not working, and the one thing to do about it.
// Retires the agent with every agent it started; asks first when that is more than the one.
function RetireButton({ state, info }: { state: HostState; info: TrajectoryInfo }) {
  const reach = [info.name];
  for (const name of reach) reach.push(...state.trajectories.filter((t) => t.started_by === name).map((t) => t.name));
  async function retire() {
    if (reach.length > 1 && !(await ask(`Retire ${reach.length} agents?`, `${info.name} and the ${reach.length - 1} it started`, "Retire"))) return;
    if (await api.retire(info.name)) go(paths.trajectory(info.id));
  }
  return (
    <span>
      <button className="link" onClick={retire}>
        Retire{reach.length > 1 ? ` ${reach.length} agents` : ""}
      </button>
    </span>
  );
}

function EndState({ name, state, info, empty, onWrite }: { name: string; state?: HostState; info?: TrajectoryInfo; empty: boolean; onWrite: (text: string) => void }) {
  const now = useNow();
  if (!state) return null;
  if (!info) return <p className="end-state">No agent named {name}.</p>;
  if (info.state === "running") return null;
  const doing = activity(state, info, now);
  if (doing.request)
    return (
      <div className="end-state needs" role="status">
        <p className="end-fact">
          <i className="ask" aria-hidden="true" />
          {name} asked you · request {doing.request.id} · <When at={doing.request.created_at} />
        </p>
        <p>
          <button className="btn primary" onClick={() => openNeeds(`request:${doing.request!.id}`)}>
            Answer
          </button>
        </p>
      </div>
    );
  if (info.interrupted)
    return (
      <div className="end-state" role="status">
        <p className="end-fact">Cut off by a host restart · outcome of the last call unknown</p>
        <p>
          <button className="btn" onClick={() => onWrite("")}>
            Write
          </button>
        </p>
      </div>
    );
  if (doing.failed)
    return (
      <div className="end-state" role="status">
        <p className="end-fact">
          <i className="fail-mark" aria-hidden="true" />
          Inference {info.inference!.id} failed
        </p>
        <p>
          <button className="btn" onClick={() => onWrite("Please try again.")}>
            Retry
          </button>
        </p>
      </div>
    );
  if (empty) return <p className="end-state">No entries yet.</p>;
  if (doing.watcher) return <p className="end-state">Waiting for a line from process {doing.watcher.pgid}</p>;
  return <p className="end-state">Waiting for a message</p>;
}

const Streaming = ({ state, name, text }: { state?: HostState; name: string; text: string }) => (
  <article className="entry self streaming">
    <div className="mg">
      <b>now</b>
      <span>writing</span>
    </div>
    <div className="bd">
      <Author state={state} who={name} />
      <Words className="said" text={text}>
        <span className="caret" />
      </Words>
    </div>
  </article>
);

export type ChosenEntry = { trajectory: string; id: string; seq: number };

// The record is read as a window: a page where it opens, a page more when the reading reaches either edge, and what is
// written while the window holds the end. Undefined `from` waits; null opens at the end.
function useRecordWindow(key: string, name: string, from: { around?: string; at?: number } | null | undefined, last: number | null) {
  const [entries, setEntries] = useState<StoredEntry[]>([]);
  const reading = useRef(false);
  const whole = useRef(true);
  const opened = from === undefined ? undefined : JSON.stringify(from);
  useEffect(() => {
    if (from === undefined) return;
    let current = true;
    api.entriesWindow(key, from ?? {}).then((list) => current && (setEntries(list), (whole.current = from !== null)), () => {});
    return () => void (current = false);
  }, [key, opened]);
  const merge = (list: StoredEntry[]) => setEntries((was) => [...new Map([...was, ...list].map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq));
  const read = (at: { before?: number; after?: number }) => {
    if (reading.current) return;
    reading.current = true;
    api.entriesWindow(key, at).then(
      (list) => {
        reading.current = false;
        if (at.after !== undefined) whole.current = list.length === api.PAGE;
        merge(list);
      },
      () => void (reading.current = false),
    );
  };
  const end = entries.at(-1)?.seq;
  const newer = end !== undefined && (last !== null ? end < last : whole.current);
  const older = (entries[0]?.seq ?? 0) > 0;
  // The human's own message past the window's end opens the window at the end.
  const ends = useRef(end);
  ends.current = end;
  useEffect(
    () =>
      api.onHostEvent((event) => {
        if (event.type !== "entry" || event.trajectory !== name) return;
        if (event.entry.source === "human" && event.entry.seq > (ends.current ?? -1) + 1) return void api.entriesWindow(key, {}).then((list) => ((whole.current = false), setEntries(list)), () => {});
        setEntries((was) => (event.entry.seq === (was.at(-1)?.seq ?? -1) + 1 ? [...was, event.entry] : was));
      }),
    [name],
  );
  // An entry whose event was missed is read once the state's last seq passes the window's end, if the end was in it.
  const known = useRef(last);
  useEffect(() => {
    if (end !== undefined && last !== null && known.current !== null && end >= known.current && end < last) read({ after: end });
    known.current = last;
  }, [last]);
  return { entries, older: older ? () => read({ before: entries[0].seq }) : null, newer: newer ? () => read({ after: end }) : null };
}

export function TrajectoryView({
  name,
  retired,
  state,
  partial,
  highlight,
  panel,
  onChoose,
  onWrite,
  onQuote,
}: {
  name: string;
  // A retired agent's record, read by its id: its name may have a new holder.
  retired?: { id: string; retired_at: string };
  state?: HostState;
  partial: AgentSessionEvent | null;
  highlight: string | null;
  panel: string | null;
  onChoose: (entry: ChosenEntry | null) => void;
  onWrite: (text: string) => void;
  onQuote: (words: string, reference: string) => void;
}) {
  const { pick } = useContext(Workspace);
  const live = useContext(Live);
  const now = useNow();
  const info = retired ? undefined : state?.trajectories.find((t) => t.name === name);
  const key = retired?.id ?? name;
  const { seen } = useSeen();
  const [since, setSince] = useState<number | null | undefined>(undefined);
  // Where the record opens: at the entry the link names, else where the human was reading, else at what is new, else at the end.
  const opening = useMemo(() => {
    if (highlight) return { around: highlight };
    if (since === undefined) return retired ? null : undefined;
    const saved = stored<Place>(PLACES)[name];
    if (saved && !saved.follow) return { at: saved.seq };
    return since !== null && info && info.last_seq !== null && since < info.last_seq ? { at: since + 1 } : null;
  }, [highlight, since === undefined, !retired]);
  const { entries, older, newer } = useRecordWindow(key, name, opening, retired ? null : (info?.last_seq ?? null));
  const [inferences, setInferences] = useState<Inference[]>([]);
  const [calls, setCalls] = useState<ScriptCall[]>([]);
  const [records, setRecords] = useState<CommandRecord[]>([]);
  const [stackEdits, setStackEdits] = useState<StackEdit[]>([]);
  const [forkAt, setForkAt] = useState<ForkPoint | null>(null);
  const [sendRef, setSendRef] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [selection, select] = useState<LineSelection | null>(null);
  const [folds, setFolds] = useState<Record<string, boolean>>(() => stored<Record<string, boolean>>(FOLDS)[name] ?? {});
  const [away, setAway] = useState<number | null>(null);
  const [reading, setReading] = useState(0);
  const [menu, setMenu] = useState<{ item: Item; owner: string } | null>(null);
  const [quote, setQuote] = useState<{ words: string; reference: string } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const quoteRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const placed = useRef(false);
  const where = useRef<Place | null>(null);
  const frame = useRef(0);
  const lastTop = useRef(0);
  const lastEnd = useRef(0);
  // Remember our own scrolls immediately, rather than waiting for a queued scroll event.
  const followEnd = (log: HTMLDivElement) => {
    log.scrollTop = log.scrollHeight;
    lastTop.current = log.scrollTop;
    lastEnd.current = Math.max(0, log.scrollHeight - log.clientHeight);
  };
  const toHighlight = useRef<string | null>(highlight);
  const lastSeq = useRef(-1);
  const itemCache = useRef(new Map<number, Item>());
  const openedAt = useRef<number | null>(null);
  const { line } = useRoute();
  const arriving = useRef<LineSelection | null>(null);

  useEffect(() => {
    if (!name) return;
    api.inferences(key).then((next) => setInferences((previous) => keep(previous, next)), () => setInferences([]));
    api.scriptCalls(key).then((next) => setCalls((previous) => keep(previous, next)), () => setCalls([]));
    api.commands(key).then((next) => setRecords((previous) => keep(previous, next)), () => setRecords([]));
  }, [name, info?.last_seq, info?.inference?.id, info?.state]);
  useEffect(() => {
    if (name) api.stackEdits(key).then(setStackEdits, () => setStackEdits([]));
  }, [name, entries.at(-1)?.stack_version_id]);
  // Where "new since you last looked" begins is fixed when the record opens, so the line stays while it is read.
  useEffect(() => {
    if (info && since === undefined) setSince(info.id in seen ? seen[info.id] : null);
  }, [info, since, seen]);
  useEffect(() => store(FOLDS, name, folds), [folds]);

  const setupCount = entries.findIndex(({ entry }) => !setupEntry(entry));
  const setup = entries.slice(0, setupCount < 0 ? entries.length : setupCount);
  const items = useMemo(() => {
    const cache = itemCache.current;
    return itemsOf(entries.slice(setup.length)).map((item) => {
      const known = cache.get(item.entries[0].seq);
      if (known && known.entries.length === item.entries.length && known.entries.every((e, i) => e === item.entries[i])) return known;
      cache.set(item.entries[0].seq, item);
      return item;
    });
  }, [entries, setup.length]);
  const turns = useMemo(() => turnsOf(items), [items]);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  if (openedAt.current === null && turns.length) openedAt.current = turns.at(-1)!.key;
  const byCall = useMemo(() => new Map(records.map((r) => [r.call_id, r])), [records]);
  const byLeaf = useMemo(() => {
    const map = new Map<string, Inference[]>();
    for (const inference of inferences) if (inference.leaf_entry_id) map.set(inference.leaf_entry_id, [...(map.get(inference.leaf_entry_id) ?? []), inference]);
    return map;
  }, [inferences]);
  const seqOf = useMemo(() => new Map(entries.map((e) => [e.entry.id, e.seq])), [entries]);
  const itemOf = useMemo(() => new Map(items.flatMap((item) => item.entries.map((e) => [e.entry.id, item] as const))), [items]);
  // The first inference whose stack holds an item, by the item's last seq.
  const sawAt = useMemo(() => {
    const leaves = inferences
      .map((inference) => ({ inference, seq: inference.leaf_entry_id ? (seqOf.get(inference.leaf_entry_id) ?? -1) : -1 }))
      .filter((x) => x.seq >= 0)
      .sort((a, b) => a.seq - b.seq);
    return (seq: number) => {
      let [lo, hi] = [0, leaves.length];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (leaves[mid].seq >= seq) hi = mid;
        else lo = mid + 1;
      }
      return leaves[lo]?.inference;
    };
  }, [inferences, seqOf]);
  // The response after each entry, for the readings drawn there: the next assistant entry.
  const responses = useMemo(() => {
    const map = new Map<number, StoredEntry>();
    let next: StoredEntry | undefined;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (next) map.set(entries[i].seq, next);
      if (entries[i].entry.type === "message" && (entries[i].entry as any).message.role === "assistant") next = entries[i];
    }
    return map;
  }, [entries]);
  // The inferences each response answers, by the response's entry: the assistant entry right after what it saw.
  const byResponse = useMemo(() => {
    const map = new Map<string, Inference[]>();
    for (const inference of inferences) {
      const leaf = inference.leaf_entry_id ? seqOf.get(inference.leaf_entry_id) : undefined;
      const response = leaf === undefined ? undefined : responses.get(leaf);
      if (response?.seq === leaf! + 1) map.set(response.entry.id, [...(map.get(response.entry.id) ?? []), inference]);
    }
    return map;
  }, [inferences, seqOf, responses]);
  const answered = useMemo(() => new Set([...byResponse.values()].flat().map((inference) => inference.id)), [byResponse]);
  const forks = state?.trajectories.filter((t) => t.parent === name) ?? [];
  const focus = info && state && focusOf(state, name);
  const openStack = panel?.startsWith("stack:") ? Number(panel.slice(6)) : null;
  const streaming = streamingText(partial);
  // The roster as marks need it: a new object only when an agent is added, renamed or forked.
  const rosterKey = state?.trajectories.map((t) => `${t.id}:${t.name}:${t.parent}:${t.parent_seq}`).join() ?? "";
  const people = useMemo(() => state, [rosterKey]);
  // An inherited entry belongs to the agent it was recorded in: up the fork chain while its seq is at or before the fork point.
  const ownerAt = (seq: number) => {
    let t = info;
    while (t?.parent && t.parent_seq !== null && seq <= t.parent_seq) t = state!.trajectories.find((x) => x.name === t!.parent);
    return t?.name ?? name;
  };
  // Each stack edit of this agent, at the first entry recorded under the edited stack, with the inferences around it.
  const edits = useMemo(() => {
    const map = new Map<number, Edit>();
    const byId = new Map(inferences.map((i) => [i.id, i]));
    for (const version of stackEdits) {
      const first = entries.find((e) => e.stack_version_id === version.id);
      if (first) map.set(first.seq, { version, before: byId.get(version.before ?? -1), after: byId.get(version.after ?? -1) });
    }
    return map;
  }, [stackEdits, inferences, entries]);
  const newFrom = since === undefined || since === null ? null : (items.find((item) => item.entries[0].source !== "human" && item.entries.at(-1)!.seq > since) ?? null);
  const newCount = newFrom ? entries.filter((e) => e.seq > since! && e.source !== "human").length : 0;
  const highlightItem = highlight ? itemOf.get(highlight) : undefined;
  const turnOf = (item: Item | null | undefined) => (item ? turns.findLast((turn) => turn.key <= item.entries[0].seq) : undefined);
  const working = info?.state === "running" || Boolean(partial);
  const lastTurn = turns.at(-1);
  const opened = openedAt.current ?? 0;

  // A turn or group is open as the human left it; otherwise what was finished before the record opened is folded.
  const isOpen = (key: string, base: boolean) => folds[key] ?? base;
  const turnOpen = (turn: Turn) =>
    !turn.head || isOpen(`t${turn.key}`, turn.key >= opened || turn === turnOf(highlightItem) || turn === turnOf(newFrom) || (turn === lastTurn && working));
  const fold = (key: string, open: boolean) => setFolds((all) => ({ ...all, [key]: open }));

  function choose(item: Item | null) {
    setChosen(item ? item.entries[0].seq : null);
    const last = item?.entries.at(-1);
    onChoose(last ? { trajectory: name, id: last.entry.id, seq: last.seq } : null);
  }
  // A form for one entry opens beside it: the record first brings the entry into view and gives it focus, so the
  // form never floats away from it and Escape returns there.
  function float(id: string, item: Item) {
    requestAnimationFrame(() => {
      const log = logRef.current;
      const article = log?.querySelector<HTMLElement>(`article.entry[data-seq="${item.entries[0].seq}"]`);
      const layer = document.getElementById(id);
      if (!log || !article || !layer || layer.matches(":popover-open")) return;
      const margin = article.querySelector<HTMLElement>(".mg")!;
      const [frame, at] = [log.getBoundingClientRect(), margin.getBoundingClientRect()];
      if (at.top < frame.top || at.bottom > frame.bottom) {
        follow.current = false;
        setAway(lastSeq.current);
        article.scrollIntoView({ block: "start" });
      }
      article.focus({ preventScroll: true });
      (layer.showPopover as (options: { source: HTMLElement }) => void)({ source: margin });
    });
  }
  const latest = useRef({ choose, entries, pick, ownerAt, float });
  latest.current = { choose, entries, pick, ownerAt, float };
  const act = useMemo<Acts>(
    () => ({
      choose: (item) => latest.current.choose(item),
      select,
      fork: (item, at) => {
        setForkAt(at);
        latest.current.float("fork-form", item);
      },
      editFork: (item) => {
        const all = latest.current.entries;
        const before = all[all.indexOf(item.entries[0]) - 1];
        if (!before) return;
        setForkAt({ id: before.entry.id, seq: before.seq, edit: { seq: item.entries[0].seq, text: headText(item) } });
        latest.current.float("fork-form", item);
      },
      attach: (reference) => latest.current.pick(reference),
      send: (item, reference) => {
        setSendRef(reference);
        latest.current.float("send-form", item);
      },
      more: (item, button) => {
        setMenu({ item, owner: latest.current.ownerAt(item.entries[0].seq) });
        button.setAttribute("aria-expanded", "true");
        requestAnimationFrame(() => (menuRef.current?.showPopover as ((options: { source: HTMLElement }) => void) | undefined)?.call(menuRef.current, { source: button }));
      },
    }),
    [],
  );

  // Opening: at the entry the link names, else where the human was reading, else at what is new, else at the end.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || placed.current || since === undefined || !items.length || highlight) return;
    placed.current = true;
    // What the record holds now is not new, however much of it the window has read.
    lastSeq.current = Math.max(entries.at(-1)!.seq, info?.last_seq ?? -1);
    const saved = stored<Place>(PLACES)[name];
    const marker = log.querySelector(".new-since");
    if (saved && !saved.follow) placeAt(log, saved);
    else if (marker) marker.scrollIntoView({ block: "start" });
    else return followEnd(log);
    follow.current = false;
    lastTop.current = log.scrollTop;
    lastEnd.current = Math.max(0, log.scrollHeight - log.clientHeight);
    setAway(lastSeq.current);
  }, [items.length, since]);
  // A link to an entry opens its turn and group, then puts the entry under the header once.
  useEffect(() => {
    toHighlight.current = highlight;
    const turn = turnOf(highlightItem);
    if (!highlightItem || !turn) return;
    const group = partsOf(turn.items).find((part) => "group" in part && part.group.includes(highlightItem));
    setFolds((all) => ({ ...all, [`t${turn.key}`]: true, ...(group && "group" in group ? { [`g${group.group[0].entries[0].seq}`]: true } : {}) }));
  }, [highlight, Boolean(highlightItem)]);
  useLayoutEffect(() => {
    const log = logRef.current;
    const item = toHighlight.current ? itemOf.get(toHighlight.current) : undefined;
    const element = item && log?.querySelector<HTMLElement>(`article.entry[data-seq="${item.entries[0].seq}"]`);
    if (!log || !element || since === undefined) return;
    toHighlight.current = null;
    placed.current = true;
    lastSeq.current = Math.max(lastSeq.current, entries.at(-1)?.seq ?? -1);
    follow.current = false;
    setAway(lastSeq.current);
    element.scrollIntoView({ block: "start" });
    lastTop.current = log.scrollTop;
    lastEnd.current = Math.max(0, log.scrollHeight - log.clientHeight);
  });
  useEffect(() => {
    pickedLines.clear = selection ? () => select(null) : null;
    return () => void (pickedLines.clear = null);
  }, [selection]);
  // A link to an output line picks it; once it is drawn it comes into view and fades from a tint, once.
  useEffect(() => {
    const [, stream = "", from, to = from] = /^(?:(stdout|stderr):)?(\d+)(?:-(\d+))?$/.exec(line ?? "") ?? [];
    if (!highlight || !from) return;
    arriving.current = { entry: highlight, stream, from: Number(from), to: Number(to) };
    select(arriving.current);
  }, [highlight, line]);
  useEffect(() => {
    const at = arriving.current;
    const pre = at && logRef.current?.querySelector<HTMLElement>(`pre[data-entry="${at.entry}"][data-stream="${at.stream}"]:not(.measure)`);
    const element = pre?.querySelector<HTMLElement>(`.ln[data-n="${at!.from}"]`);
    if (!element) return;
    arriving.current = null;
    element.scrollIntoView({ block: "center" });
    element.classList.add("arrived");
  });
  // The human's own new message brings the end back into view; other new entries only count while the human reads above.
  useLayoutEffect(() => {
    const last = entries.at(-1);
    if (!placed.current || !last || last.seq <= lastSeq.current) return;
    const fresh = entries.filter((e) => e.seq > lastSeq.current);
    lastSeq.current = last.seq;
    if (!fresh.some((e) => e.source === "human")) return;
    follow.current = true;
    setAway(null);
    followEnd(logRef.current!);
  }, [entries]);
  // Pin after every React commit while following, including streaming text updates.
  // ResizeObserver also handles delayed layout (fonts, rendered Markdown, images).
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || !placed.current) return;
    // A scroll to the old bottom may still be queued when the next chunk arrives.
    if (!follow.current && lastEnd.current > 0 && log.scrollTop > lastTop.current + 1 && log.scrollTop >= lastEnd.current - 8) {
      follow.current = true;
      setAway(null);
    }
    if (follow.current) followEnd(log);
    else lastEnd.current = Math.max(0, log.scrollHeight - log.clientHeight);
  });
  // At the end the record follows what is written; above it nothing moves. When the log's width changes (the side
  // panel, the window), the item at the top stays where it was.
  useEffect(() => {
    const log = logRef.current!;
    const grow = new ResizeObserver(() => {
      if (placed.current && follow.current) followEnd(log);
    });
    let width = log.clientWidth, height = log.clientHeight;
    const resize = new ResizeObserver(() => {
      const reflow = log.clientWidth !== width;
      if (!reflow && log.clientHeight === height) return;
      width = log.clientWidth;
      height = log.clientHeight;
      if (follow.current) followEnd(log);
      else if (reflow && where.current) placeAt(log, where.current);
    });
    grow.observe(innerRef.current!);
    resize.observe(log);
    return () => {
      grow.disconnect();
      resize.disconnect();
    };
  }, []);
  // Seeing an entry moves the point forward, only while the page is visible.
  useEffect(() => {
    const log = logRef.current;
    if (!log || !info) return;
    const observer = new IntersectionObserver(
      (changes) => {
        if (document.visibilityState !== "visible") return;
        const last = Math.max(-1, ...changes.filter((c) => c.isIntersecting).map((c) => Number((c.target as HTMLElement).dataset.last)));
        if (last >= 0) markSeen(info, last, writtenThrough(info, entries, last));
      },
      { root: log },
    );
    log.querySelectorAll("[data-last]").forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [entries, folds, info?.id]);

  // A window shorter than the view, or read back to within a view of its top, reads further back.
  useEffect(() => {
    const log = logRef.current;
    if (log && placed.current && (log.scrollHeight < 2 * log.clientHeight || log.scrollTop < log.clientHeight)) older?.();
  }, [entries, Boolean(older)]);

  function onScroll() {
    const log = logRef.current!;
    if (placed.current && log.scrollTop < log.clientHeight) older?.();
    if (placed.current && log.scrollHeight - log.scrollTop - log.clientHeight < log.clientHeight) newer?.();
    const end = Math.max(0, log.scrollHeight - log.clientHeight);
    const atEnd = end - log.scrollTop < 8 || (lastEnd.current > 0 && log.scrollTop > lastTop.current + 1 && lastEnd.current - log.scrollTop < 8);
    // A shrinking/folding turn can clamp scrollTop without the human scrolling up.
    const up = log.scrollTop < Math.min(lastTop.current, Math.max(0, log.scrollHeight - log.clientHeight)) - 1;
    lastTop.current = log.scrollTop;
    lastEnd.current = end;
    if (placed.current && (atEnd ? !follow.current : follow.current && up)) {
      follow.current = atEnd;
      setAway(atEnd ? null : lastSeq.current);
    }
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const top = firstVisible(log);
      if (top) {
        const seq = Number(top.element.dataset.seq);
        where.current = { seq, offset: top.element.getBoundingClientRect().top - top.top, follow: follow.current };
        store(PLACES, name, where.current);
        setReading(Math.max(0, turnsRef.current.findLastIndex((turn) => turn.key <= seq)));
      }
      const seenTo = lastInView(log);
      if (seenTo) setAway((at) => (at === null ? at : Math.max(at, Number(seenTo.dataset.last))));
    });
  }

  function toTurn(index: number) {
    const log = logRef.current!;
    const turn = turns[index];
    if (index < 0) return;
    if (!turn) return void (log.scrollTop = log.scrollHeight);
    log.querySelector<HTMLElement>(`article.entry[data-seq="${turn.key}"]`)?.scrollIntoView({ block: "start" });
  }
  function previousTurn() {
    const log = logRef.current!;
    const head = log.querySelector<HTMLElement>(`article.entry[data-seq="${turns[reading]?.key}"]`);
    toTurn(head && head.getBoundingClientRect().top < log.getBoundingClientRect().top - 1 ? reading : reading - 1);
  }
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || target.closest?.("input, textarea, select, .xterm, [contenteditable], dialog")) return;
      if (event.key === "[") previousTurn();
      else if (event.key === "]") toTurn(reading + 1);
      else return;
      event.preventDefault();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  // On a record page the record's keys win wherever focus is outside a field: they go to the entry with picked lines,
  // else the chosen entry, else the latest; the first j or k only chooses the latest.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement;
      const log = logRef.current;
      if (event.key.length !== 1 || !"jkfaswc.".includes(event.key) || event.metaKey || event.ctrlKey || event.altKey || typing(target)) return;
      if (!log || target.closest?.("dialog, [popover], .log article.entry[tabindex]")) return;
      const picked = log.querySelector<HTMLElement>("article.entry.has-lines") ?? log.querySelector<HTMLElement>("article.entry.chosen");
      const article = picked ?? [...log.querySelectorAll<HTMLElement>("article.entry[tabindex]")].at(-1);
      if (!article) return;
      event.preventDefault();
      event.stopPropagation();
      article.focus({ preventScroll: true });
      if (!picked && (event.key === "j" || event.key === "k")) return article.scrollIntoView({ block: "nearest" });
      article.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, bubbles: true, cancelable: true }));
    }
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);

  // Text selected inside one entry can be quoted into the human's message with the entry's exact reference.
  useEffect(() => {
    function offer() {
      const chosen = getSelection();
      const log = logRef.current;
      if (!chosen || chosen.isCollapsed || !log?.contains(chosen.anchorNode) || !chosen.toString().trim()) return;
      const element = (node: Node | null) => (node instanceof Element ? node : node?.parentElement) ?? null;
      const article = element(chosen.anchorNode)?.closest<HTMLElement>("article.entry[data-entry]");
      if (!article || article !== element(chosen.focusNode)?.closest("article.entry[data-entry]")) return;
      const pre = element(chosen.anchorNode)?.closest<HTMLElement>("pre[data-entry]");
      const [a, b] = [lineOf(chosen.anchorNode), lineOf(chosen.focusNode)];
      const owner = article.dataset.owner!;
      const reference =
        pre && a && b && pre.contains(b)
          ? lineRef(owner, { entry: pre.dataset.entry!, stream: pre.dataset.stream ?? "", from: Math.min(Number(a.dataset.n), Number(b.dataset.n)), to: Math.max(Number(a.dataset.n), Number(b.dataset.n)) })
          : `entry:${owner}/${article.dataset.entry}`;
      setQuote({ words: chosen.toString(), reference });
    }
    const clear = () => getSelection()?.isCollapsed && setQuote(null);
    const keyed = (event: globalThis.KeyboardEvent) => event.shiftKey && offer();
    const log = logRef.current!;
    addEventListener("pointerup", offer);
    addEventListener("keyup", keyed);
    document.addEventListener("selectionchange", clear);
    log.addEventListener("scroll", placeQuote);
    return () => {
      removeEventListener("pointerup", offer);
      removeEventListener("keyup", keyed);
      document.removeEventListener("selectionchange", clear);
      log.removeEventListener("scroll", placeQuote);
    };
  }, []);
  // The quote tools sit under the selected text and go with it; out of the record's view they are not drawn.
  function placeQuote() {
    const layer = quoteRef.current;
    const chosen = getSelection();
    if (!layer?.matches(":popover-open") || !chosen?.rangeCount) return;
    const rect = chosen.getRangeAt(0).getBoundingClientRect();
    const frame = logRef.current!.getBoundingClientRect();
    layer.style.left = `${rect.left}px`;
    layer.style.top = `${rect.bottom + 8}px`;
    layer.style.visibility = rect.bottom < frame.top || rect.bottom > frame.bottom ? "hidden" : "";
  }
  useEffect(() => {
    const layer = quoteRef.current;
    if (quote && layer && !layer.matches(":popover-open")) layer.showPopover();
    if (!quote && layer?.matches(":popover-open")) layer.hidePopover();
    placeQuote();
  }, [quote]);

  const arrivals: Item[] = [];
  if (away !== null) for (let i = items.length - 1; i >= 0 && items[i].entries[0].seq > away; i--) if (!fromHuman(items[i])) arrivals.unshift(items[i]);
  const asking = arrivals.filter(asksHuman).length;

  const draw = (item: Item, turn: number | null = null) => {
    const first = item.entries[0];
    const last = item.entries.at(-1)!;
    const ids = item.entries.map((e) => e.entry.id);
    return (
      <ItemView
        key={first.seq}
        item={item}
        name={name}
        owner={ownerAt(first.seq)}
        people={people}
        records={records}
        calls={calls}
        live={partial?.type === "tool_execution_update" && callsOf(assistantOf(item)).some((call) => call.id === partial.toolCallId) ? partial : null}
        picked={selection && ids.includes(selection.entry) ? selection : null}
        chosen={chosen === first.seq}
        highlighted={highlight !== null && ids.includes(highlight)}
        inference={sawAt(last.seq)}
        answers={byResponse.get(first.entry.id) ?? []}
        orphans={item.entries.flatMap(({ entry }) => (byLeaf.get(entry.id) ?? []).filter((inference) => inference.stop_reason !== null && !answered.has(inference.id)))}
        openStack={openStack}
        edit={item.entries.map((e) => edits.get(e.seq)).find(Boolean)}
        forked={forks.filter((t) => t.parent_seq !== null && item.entries.some((e) => e.seq === t.parent_seq)).map((t) => t.name)}
        cut={info?.parent && item.entries.some((e) => e.seq === info.parent_seq) ? `${info.parent} until #${info.parent_seq} · ${name} from here` : null}
        fresh={item === newFrom ? newCount : 0}
        turn={turn}
        act={act}
      />
    );
  };

  function drawTurn(turn: Turn, index: number) {
    const open = turnOpen(turn);
    const final = finalOf(turn);
    const work = turn.items.filter((item) => item !== turn.head && item !== final);
    const inProgress = turn === lastTurn && working;
    const facts = work.length ? factsOf(work, byCall, now) : null;
    const end = inProgress ? now : Date.parse(turn.items.at(-1)!.entries.at(-1)!.entry.timestamp);
    const answers = open && turn.head ? turn.items.flatMap((item) => (byResponse.get(item.entries[0].entry.id) ?? []).map((inference) => ({ inference, response: item.entries[0] }))) : [];
    const groupOpen = (key: number) => isOpen(`g${key}`, turn.key >= opened);
    return (
      <section key={turn.key} className={`turn${inProgress ? " working" : ""}${open ? "" : " folded"}${turn === lastTurn ? " last" : ""}`} data-turn={index}>
        {turn.head && draw(turn.head, index + 1)}
        {turn.head && facts && (
          <div className="turn-line">
            <button className="turn-fold" aria-expanded={open} onClick={() => fold(`t${turn.key}`, !open)}>
              <span className="sq" aria-hidden="true" />
              {inProgress && <b>working</b>}
              <span>
                {facts.calls} tool {facts.calls === 1 ? "call" : "calls"}
              </span>
              {facts.failed.length > 0 && <span className="fail-fact">{facts.failed.length} failed</span>}
              <span>{lasted(end - Date.parse(turn.head.entries[0].entry.timestamp))}</span>
            </button>
          </div>
        )}
        {answers.length > 0 && <TurnReadings answered={answers} openStack={openStack} />}
        {open
          ? partsOf(work).map((part) => {
              if (!("group" in part)) return draw(part.item);
              const key = part.group[0].entries[0].seq;
              return <Group key={`g${key}`} items={part.group} open={groupOpen(key)} onToggle={() => fold(`g${key}`, !groupOpen(key))} records={byCall} now={now} render={(item) => draw(item)} />;
            })
          : facts?.failed.map((item) => draw(item))}
        {final && draw(final)}
        {inProgress && streaming && <Streaming state={state} name={name} text={streaming} />}
      </section>
    );
  }

  const current = turns[reading];
  const menuItem = menu?.item;
  const menuLines = selection && menu?.item.entries.some((e) => e.entry.id === selection.entry) ? selection : null;
  const menuReference = menu ? (menuLines ? lineRef(menu.owner, menuLines) : `entry:${menu.owner}/${menu.item.entries[0].entry.id}`) : "";
  const exchange = menu ? exchangeOf(menu.item, menu.owner) : null;
  const menuEdit = menuItem?.entries.map((e) => edits.get(e.seq)).find(Boolean);
  const menuCompare = menuEdit?.before && menuEdit.after ? `compare:${menuEdit.before.id}:${menuEdit.after.id}` : null;
  const closeMenu = () => menuRef.current?.hidePopover();
  const copy = (value: string) => navigator.clipboard.writeText(value).then(closeMenu);
  function quoteEntry(item: Item, reference: string) {
    const words = splitRefs(assistantOf(item) ? wordsOf(assistantOf(item)) : headText(item)).words.trim();
    if (words) onQuote(words, reference);
    else pick(reference);
  }

  return (
    <section className="record-view" style={agentStyle(state, name, retired?.id)}>
      <header className="viewhead record-head">
        {state && <Mark state={state} name={name} id={retired?.id} size="lg" />}
        <div className="titles">
          <h1>{name}</h1>
          {state && info && <span className="head-state">{activity(state, info, Date.now()).word}</span>}
          <div popover="auto" id="record-facts" className="fact-line head-facts">
            <span>
              {info?.parent ? (
                <>
                  forked from{" "}
                  <button className="link" data-agent={info.parent} onClick={() => go(paths.trajectory(info.parent!))}>
                    {info.parent}
                  </button>{" "}
                  at #{info.parent_seq}
                </>
              ) : (
                <>{state && info ? origin(state, info) : ""}</>
              )}
              {info && <> <When at={info.created_at} /></>}
              {retired && (
                <>
                  retired <When at={retired.retired_at} />
                </>
              )}
            </span>
            {state && info && (
              <>
                <b className="state-fact">{activity(state, info, Date.now()).word}</b>
                {info.pending > 0 && <span>{info.pending} queued</span>}
                <span>
                  <ModelForm name={name} info={info} fallback={state.model}>
                    <span title={info.model ?? `${state.model} (host default)`}>{(info.model ?? state.model).split("/").pop()}</span> · effort {info.effort ?? "default"}
                  </ModelForm>
                </span>
                {info.cwd !== state.cwd && <Path value={info.cwd} />}
                <span>{dollars(info.cost ?? 0)}</span>
                <BudgetForm info={info} />
                <DeadlineForm target={{ name }} deadline={info.deadline} />
                <span>{entries.length} entries</span>
              </>
            )}
            {focus && (
              <span>
                task{" "}
                <button className="link" onClick={() => go(paths.task(focus.id))}>
                  {focus.title}
                </button>
              </span>
            )}
            {info && state && <FocusViews state={state} name={name} />}
            {info && state && <RetireButton state={state} info={info} />}
          </div>
        </div>
        {info && (
          <div className="actions">
            <button className="btn stop" disabled={!live} data-tip={state ? stops(state, name) : undefined} onClick={() => api.stopTrajectory(name)}>
              Stop<span className="who"> {name}</span> <Kbd of={KEYS.anywhere.stop} />
            </button>
            <button className="btn head-more" popoverTarget="record-facts" aria-label="Details">
              ⋯
            </button>
          </div>
        )}
      </header>
      {turns.length > 1 && current && (
        <nav className="turn-bar" aria-label="Turns">
          <span className="turn-at">
            turn {reading + 1} of {turns.length}
          </span>
          <button className="turn-name" onClick={() => toTurn(reading)} title={current.head ? headText(current.head) : undefined}>
            {current.head ? (
              <>
                <b>{fromHuman(current.head) ? "you" : ((current.head.entries[0].entry as any).details?.sender ?? "host")}</b>
                <span>{entryLine(current.head.entries[0])}</span>
                {splitRefs(headText(current.head)).refs.map((ref) => (
                  <RefName key={ref} value={ref} />
                ))}
              </>
            ) : (
              <span>before the first message</span>
            )}
          </button>
          <button className="turn-step" onClick={previousTurn}>
            Previous <Kbd of={KEYS.record.previous} />
          </button>
          <button className="turn-step" onClick={() => toTurn(reading + 1)}>
            {reading + 1 < turns.length ? "Next" : "End"} <Kbd of={KEYS.record.next} />
          </button>
        </nav>
      )}
      {!retired && <ForkForm from={name} at={forkAt} info={info} fallback={state?.model} />}
      <SendForm from={name} reference={sendRef} state={state} />
      <div className="log-frame">
        <div className="doc log" ref={logRef} onScroll={onScroll} tabIndex={-1} onClick={(event) => !(event.target as HTMLElement).closest("article.entry, button, a, input, textarea, summary") && getSelection()?.isCollapsed !== false && choose(null)}>
          <div className="log-in" ref={innerRef}>
            {calls
              .filter((call) => call.seq === -1)
              .map((call) => (
                <ScriptCallRow key={`c${call.id}`} call={call} name={name} />
              ))}
            {setup.length > 0 && <Setup entries={setup} />}
            {setup.flatMap(({ seq }) => calls.filter((call) => call.seq === seq).map((call) => <ScriptCallRow key={`c${call.id}`} call={call} name={name} />))}
            {turns.map(drawTurn)}
            {!turns.length && streaming && <Streaming state={state} name={name} text={streaming} />}
            {!retired && <EndState name={name} state={state} info={info} empty={entries.length === 0 && !partial} onWrite={onWrite} />}
          </div>
        </div>
        {arrivals.length > 0 && (
          <button className="arrivals" onClick={() => logRef.current && drawnAt(logRef.current, arrivals[0].entries[0].seq)?.scrollIntoView({ block: "start" })}>
            {asking > 0 && <i className="ask" aria-hidden="true" />}
            {arrivals.length} new{asking > 0 && ` · ${asking} ${asking === 1 ? "asks" : "ask"} you`} <span aria-hidden="true">↓</span>
          </button>
        )}
      </div>
      <div popover="auto" id="entry-menu" className="entry-menu" ref={menuRef} role="menu" onToggle={(e) => e.newState === "closed" && (setMenu(null), document.querySelector(".more[aria-expanded]")?.removeAttribute("aria-expanded"))}>
        {menu && (
          <>
            <span className="label">
              #{menu.item.entries[0].seq} · {menu.owner}
            </span>
            <button role="menuitem" className="narrow" disabled={!live} onClick={() => (fromHuman(menu.item) ? act.editFork(menu.item) : act.fork(menu.item, { id: menu.item.entries.at(-1)!.entry.id, seq: menu.item.entries.at(-1)!.seq }))}>
              {fromHuman(menu.item) ? "Edit and fork" : "Fork"}
            </button>
            <button role="menuitem" className="narrow" onClick={() => (pick(menuReference), closeMenu())}>
              Attach
            </button>
            <button role="menuitem" disabled={!live} onClick={() => act.send(menu.item, menuReference)}>
              Send to an agent
            </button>
            {exchange && (
              <button role="menuitem" className="show-exchange" onClick={() => (setParam("panel", exchange), closeMenu())}>
                Show exchange
              </button>
            )}
            {menuCompare && (
              <button role="menuitem" onClick={() => (setParam("panel", menuCompare), closeMenu())}>
                Compare stack
              </button>
            )}
            <button role="menuitem" className="quote-entry" onClick={() => (quoteEntry(menu.item, menuReference), closeMenu())}>
              Quote
            </button>
            <button role="menuitem" onClick={() => copy(linkOf(menu.owner, menuLines?.entry ?? menu.item.entries[0].entry.id, menuLines))}>
              Copy link
            </button>
            <button role="menuitem" onClick={() => copy(markdownOf(menu.item, menu.owner))}>
              Copy text
            </button>
          </>
        )}
      </div>
      <div popover="manual" className="quote-tools" ref={quoteRef} onPointerDown={(event) => event.preventDefault()}>
        {quote && (
          <>
            <button
              className="quote"
              onClick={() => {
                onQuote(quote.words, quote.reference);
                getSelection()?.removeAllRanges();
                setQuote(null);
              }}
            >
              Quote
            </button>
            <Copy value={quote.words} />
          </>
        )}
      </div>
    </section>
  );
}

export { Author, itemsOf, ItemBody, kindOf, outcomeOf, setupEntry, type Context, type Outcome };
