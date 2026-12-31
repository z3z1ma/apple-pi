import { recordedCommandNames } from "../core/operation-names.ts";
import { useFollowSend } from "./reading-composer.ts";
import { actionKey, actionTitle } from "./action-title.ts";
import type { CommandIndex } from "./record-tail.ts";
import { useLaunchCatalog } from "./model-catalog.ts";
import { EFFORTS } from "./model-efforts.ts";
import { LedgerMemory, type LedgerFilter } from "./tool-ledger.tsx";
import { Contents } from "./record-contents.tsx";
import { RetryAgent } from "./retry-agent.tsx";
import { ReplyAction } from "./entry-reply.tsx";
import { AttachmentPosition } from "./composer-anchor.tsx";
import { publicSight } from "./chat-sight.ts";
import { inFront, watchVisibility } from "./reading-visibility.ts";
import { useVisibleReplies } from "./catch-up-mark.ts";
import { visibleReading } from "../core/maintenance.ts";
import { RecordPreview } from "./record-preview.tsx";
import { humanAuthor, myMessage, session } from "./identity.ts";
import { DecisionCard } from "./decision-card.tsx";
import { DecisionHistory } from "./decision-history.tsx";
import { RecordFind, findScope, revealHit } from "./record-find.tsx";
import { hitLine, type RecordHit } from "./record-find-model.ts";
import { AnnotationButton, useAnnotation } from "./annotations.tsx";
import {
  RECORD_DEPTH,
  RECORD_CONTEXT,
  useRecordData,
  useDecisionAnchors,
  useRecordFolds,
  useRecordContext,
  useRecordIndex,
  savedPlace,
  savePlace,
  type Place,
  type Retired,
} from "./record-model.ts";
import { ForkSharing, NetworkSharing } from "./network-sharing.tsx";
import { agentSettingsId, AttentivenessControl } from "./attentiveness.tsx";
import { DeadlineForm } from "./deadline.tsx";
import {
  conversationTurns,
  conversationGaps,
  conversationTurnWork,
  type ConversationGapPart,
  conversationalHuman,
  humanVisibleCalls,
  backgroundContext,
  backgroundHead,
  backgroundKind,
} from "./chat-focus.ts";
import {
  ChatFullscreen,
  ChatWidth,
  useChatWidth,
  CoordinationFold,
  ToolActivityFold,
  backgroundLabel,
} from "./chat-focus-controls.tsx";
import { splitRefs } from "../references.ts";
import { SendForm } from "./send-form.tsx";
import { BudgetForm } from "./budget.tsx";
// An agent's record, read as a conversation and as a document. A turn opens with a message to the agent and runs
// until it settles; earlier turns fold to their head, their facts and the agent's last words. Each item has a margin
// of host facts beside its body; a tool call and its result are one item; a run of calls without words is one group.
import {
  Component,
  memo,
  Fragment,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  type Ref,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import { networkSplit, pane, paneSlot } from "./pane.ts";
import { nextPaneFrame } from "./pane-effects.ts";
import { startSideThread } from "./side-thread.ts";
import {
  clock,
  type BashDetails,
  type CommandRecord,
  type DecisionAnchor,
  type DeliveryDetails,
  type HostState,
  type Inference,
  type ScriptCall,
  type StoredEntry,
  type TrajectoryInfo,
} from "./api.ts";
import {
  archiveAgent,
  isArchived,
  markSeen,
  notDone,
  openNeeds,
  useTiers,
  writtenThrough,
  type Need,
} from "./attention.ts";
import { manualArchiveBlockReason } from "./archive-policy.ts";
import { activity, busy, contextOf, dollars, elapsed, focusOf, Live, origin, stops, tokens, useNow } from "./facts.ts";
import {
  itemsOf,
  kindOf,
  fromHuman,
  networkSender,
  asksHuman,
  finalOf,
  partsOf,
  factsOf,
  type Item,
  type Turn,
  type Edit,
  endOf,
  VERB,
  lasted,
  setupEntry,
  text,
  blocksText,
  FEW,
  assistantOf,
  callsOf,
  wordsOf,
  headText,
  deliveredWords,
  entryLine,
  rewindPoint,
  rewindCut,
} from "./record-facts.ts";
export { text, blocksText } from "./record-facts.ts";
import { Output, lineOf, type LineSelection, type Selecting, type End } from "./output.tsx";
export { Output, type LineSelection } from "./output.tsx";
import { FocusViews, Path, Workspace } from "./apps.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { Kbd, KEYS, pickedLines, sideTabKey, typing } from "./keys.tsx";
import { inspectable } from "./ref-chip.tsx";
import { shareOrigin, workspaceHref, go, referencePath, mainCovered, paths, setParam, useRoute } from "./route.ts";
import { ask } from "./controls.tsx";
import { copyEvidence, isMenuKey, menuPoint, selectionContainsPoint, useEvidenceMenu } from "./evidence-menu.tsx";
import { flushSync } from "react-dom";
import { clearMenuPoint, menuItems, onMenuKeys, showMenu, type MenuPoint } from "./context-menu.ts";
import { Copy, When } from "./shell.tsx";
import { useClock } from "./time.tsx";
import { CommandBar, TurnScore, TimeJump } from "./record-score.tsx";
import { LocalAfterglow } from "./nucleus/afterglow.tsx";
import { changeDepth } from "./nucleus/depth.ts";
import { Icon, outside } from "./nucleus/controls.tsx";
import { retireAgent, retireBlockReason } from "./agent-retire.tsx";
import { RefChip, RefName, Words } from "./words.tsx";
import { viewBlocks } from "../apps/validate.ts";
import { NetworkEvidence, LocalCopies } from "./network-evidence.tsx";
import { Picture, Pictures } from "./record-attachments.tsx";
import { MobileRecordTitle, useMobileHeader } from "./mobile-switcher-header.tsx";
import "./record.css";

const lineRef = (name: string, s: LineSelection) =>
  `entry:${name}/${s.entry}#${s.stream ? `${s.stream}:` : ""}L${s.from}-L${s.to}`;

// The address of an entry, or of lines picked in it, that opens the record there.
const selectedLine = (s?: LineSelection | null) =>
  s ? `${s.stream ? `${s.stream}:` : ""}${s.from}${s.to !== s.from ? `-${s.to}` : ""}` : undefined;
const linkOf = (owner: string, entry: string, s?: LineSelection | null) =>
  `${shareOrigin()}${workspaceHref(paths.trajectory(owner, entry, selectedLine(s)))}`;

function CopyLink({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const rest = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(rest);
  }, [copied]);
  return (
    <button onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}>
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

function BashOutput({
  details,
  entry,
  selecting,
  end,
}: {
  details: BashDetails;
  entry?: string | undefined;
  selecting?: Selecting | undefined;
  end?: End | undefined;
}) {
  if (!details.stdout && !details.stderr) return null;
  return (
    <div className="outputs">
      {details.stdout && (
        <Output
          value={details.stdout}
          kind="stdout"
          entry={entry}
          selecting={selecting}
          end={details.stderr ? undefined : end}
        />
      )}
      {details.stderr && <Output value={details.stderr} kind="stderr" entry={entry} selecting={selecting} end={end} />}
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
            <tr>
              {columns.map((c: string, i: number) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row: unknown[], i: number) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{text(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } catch {
    return <Output value={value} entry={entry} selecting={selecting} />;
  }
}

const seconds = (from: string | null, to: string | null) =>
  from && to ? `${((Date.parse(to) - Date.parse(from)) / 1000).toFixed(1)}s` : null;

// A call's result as the item needs it: the entry that holds it, its text, and whether the host recorded an error.
type Outcome = { entry: StoredEntry; message: any; value: string };

function outcomeOf(entry: StoredEntry): Outcome {
  const message = (entry.entry as any).message;
  const content = Array.isArray(message.content)
    ? message.content.filter((block: any) => block.type !== "image")
    : message.content;
  return { entry, message, value: blocksText(content) };
}

// The lines shown on the face of a long list, such as recorded acts or a command; the rest open from their count.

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
function Tail({
  value,
  kind = "",
  entry,
  selecting,
  end,
}: {
  value: string;
  kind?: "stdout" | "stderr" | "";
  entry?: string | undefined;
  selecting?: Selecting | undefined;
  end?: End | undefined;
}) {
  const lines = value.replace(/\n$/, "").split("\n");
  return (
    <Output
      value={lines.slice(-FEW).join("\n")}
      start={Math.max(1, lines.length - FEW + 1)}
      kind={kind}
      entry={entry}
      selecting={selecting}
      end={end}
    />
  );
}

// A call opens in place from its line; a link to one of its lines opens it too.
function useOpen(entry: string | undefined, selecting: Selecting) {
  const [open, setOpen] = useState(false);
  const shown = open || (entry !== undefined && selecting.selection?.entry === entry);
  return [shown, () => setOpen(!shown)] as const;
}

const lastLine = (value: string) => value.trimEnd().split("\n").at(-1) ?? "";

// Operations whose result is a one-line acknowledgment printed on the call's line; spawn and fork already say it.
const ACKNOWLEDGED = new Set([
  "spawn",
  "fork",
  "send",
  "link",
  "observe",
  "task_create",
  "task_join",
  "task_leave",
  "task_status",
  "task_draft",
  "task_ready",
  "task_block",
  "task_close",
  "task_rename",
]);

function terminalId(args: any, outcome: Outcome | undefined) {
  return args.id === undefined ? /^Terminal (\S+)/.exec(outcome?.value ?? "")?.[1] : String(args.id);
}

function TerminalCall({
  args,
  outcome,
  scripts,
  selecting,
}: {
  args: any;
  outcome?: Outcome | undefined;
  scripts: ReactNode;
  selecting: Selecting;
}) {
  const entry = outcome?.entry.entry.id;
  const [open, toggle] = useOpen(entry, selecting);
  const id = terminalId(args, outcome);
  const verb = args.id === undefined ? "Opened" : args.input ? "Typed into" : "Read";
  return (
    <div className="tool-call" data-tool="terminal">
      <p className="tool-line" data-tool="terminal">
        <span className="dot" />
        <button type="button" className="call-open" aria-expanded={open} onClick={toggle}>
          <span className="verb">{verb} terminal</span>
          {args.input ? <Gist value={String(args.input)} /> : null}
        </button>
        <CallError outcome={outcome} />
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

function CallError({ outcome }: { outcome?: Outcome | undefined }) {
  return outcome?.message.isError && <span className="exit bad">error</span>;
}

function bashDetails(tool: string, outcome: Outcome | undefined): BashDetails | undefined {
  return tool === "bash" && outcome?.message.details?.command !== undefined ? outcome.message.details : undefined;
}

function bashVerb(tool: string, record: CommandRecord | undefined, outcome: Outcome | undefined) {
  if (!record) return outcome ? `Called ${tool}` : `Calling ${tool}`;
  if (record.background && record.state === "running") return "Running in background";
  if (record.background && record.state === "exited") return "Ran in background";
  return VERB[record.state] ?? record.state;
}

function CommandTiming({ record, now }: { record: CommandRecord; now: number }) {
  const duration = seconds(record.started_at, record.ended_at);
  return (
    <>
      {record.state === "running" && record.started_at && <span>{elapsed(record.started_at, now)}</span>}
      {duration && <span>{duration}</span>}
    </>
  );
}

function CommandFacts({ record, now }: { record: CommandRecord; now: number }) {
  return (
    <>
      <CommandBar record={record} />
      {record.exit_code != null && (
        <span className={`exit${record.exit_code === 0 ? "" : " bad"}`}>exit {record.exit_code}</span>
      )}
      <CommandTiming record={record} now={now} />
      {record.expect && <span className={record.mismatch ? "fail-fact" : ""}>expected {record.expect}</span>}
      <span>{record.background && record.pgid ? `pid ${record.pgid}` : `command ${record.id}`}</span>
    </>
  );
}

function liveEnd(record: CommandRecord | undefined, now: number): End | undefined {
  return record?.state === "running" && record.started_at
    ? { ok: true, running: true, label: `running · ${elapsed(record.started_at, now)}` }
    : undefined;
}

type BashCallProps = {
  tool: string;
  args: any;
  record?: CommandRecord | undefined;
  outcome?: Outcome | undefined;
  live?: BashDetails | undefined;
  scripts: ReactNode;
  selecting: Selecting;
};

function OpenBashCall({
  args,
  details,
  live,
  outcome,
  ended,
  runningEnd,
  selecting,
}: {
  args: any;
  details?: BashDetails | undefined;
  live?: BashDetails | undefined;
  outcome?: Outcome | undefined;
  ended?: End | undefined;
  runningEnd?: End | undefined;
  selecting: Selecting;
}) {
  const entry = outcome?.entry.entry.id;
  return (
    <>
      <pre className="cmd-box">{args.command}</pre>
      {details ? (
        <BashOutput details={details} entry={entry} selecting={selecting} end={ended} />
      ) : live ? (
        <BashOutput details={live} end={runningEnd} />
      ) : null}
      {outcome && !details && (
        <Output value={outcome.value} entry={entry} selecting={selecting} end={errorEnd(outcome)} />
      )}
    </>
  );
}

function errorEnd(outcome: Outcome): End | undefined {
  return outcome.message.isError ? { ok: false, label: "error" } : undefined;
}

function failureStream(shown: BashDetails | undefined, outcome: Outcome | undefined) {
  if (shown?.stderr) return { value: shown.stderr, kind: "stderr" as const };
  if (shown?.stdout) return { value: shown.stdout, kind: "stdout" as const };
  return { value: outcome?.value, kind: "" as const };
}

function BashFailure({
  shown,
  outcome,
  ended,
  selecting,
}: {
  shown?: BashDetails | undefined;
  outcome?: Outcome | undefined;
  ended?: End | undefined;
  selecting: Selecting;
}) {
  if (!(ended ? !ended.ok : Boolean(outcome?.message.isError))) return null;
  const { value, kind } = failureStream(shown, outcome);
  if (!value) return null;
  return (
    <Tail
      value={value}
      kind={kind}
      entry={outcome?.entry.entry.id}
      selecting={selecting}
      end={ended ?? { ok: false, label: "error" }}
    />
  );
}

function LiveCommandGist({ live }: { live: BashDetails }) {
  return <span className="outcome">{lastLine(live.stdout || live.stderr)}</span>;
}

function BashCallLine({
  tool,
  args,
  record,
  outcome,
  live,
  open,
  toggle,
  now,
}: BashCallProps & {
  open: boolean;
  toggle: () => void;
  now: number;
}) {
  const running = record?.state === "running";
  return (
    <p className={`tool-line${record?.state === "queued" ? " queued-fact" : ""}`} data-tool={tool}>
      <span className={`dot${running ? " run" : ""}`} />
      <button type="button" className="call-open" aria-expanded={open} onClick={toggle}>
        <span className="verb">{bashVerb(tool, record, outcome)}</span>
        <Gist value={String(args.command ?? "")} />
      </button>
      {record && <CommandFacts record={record} now={now} />}
      {running && !open && live && <LiveCommandGist live={live} />}
    </p>
  );
}

function BashCall(props: BashCallProps) {
  const { tool, record, outcome, live, scripts, selecting, args } = props;
  const now = useClock((time) => (record?.state === "running" ? time : 0));
  const details = bashDetails(tool, outcome);
  const [open, toggle] = useOpen(outcome?.entry.entry.id, selecting);
  const ended = endOf(record);
  return (
    <div className="tool-call" data-tool={tool}>
      <BashCallLine {...props} open={open} toggle={toggle} now={now} />
      {scripts}
      {open ? (
        <OpenBashCall
          args={args}
          details={details}
          live={live}
          outcome={outcome}
          ended={ended}
          runningEnd={liveEnd(record, now)}
          selecting={selecting}
        />
      ) : (
        <BashFailure shown={details ?? live} outcome={outcome} ended={ended} selecting={selecting} />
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
        {key}{" "}
        <Gist
          value={
            typeof value === "string"
              ? value
              : Array.isArray(value) && value.every((v) => typeof v === "string")
                ? value.join(", ")
                : JSON.stringify(value)
          }
        />
      </span>
    ));
}

type OperationProps = {
  name: string;
  block: any;
  outcome?: Outcome | undefined;
  live?: any;
  scripts: ReactNode;
  selecting: Selecting;
};

function operationTarget(block: any, rest: Record<string, unknown>): string | null {
  return (block.name === "spawn" || block.name === "fork") && typeof rest.name === "string" ? rest.name : null;
}

function acknowledged(block: any, outcome: Outcome | undefined) {
  return Boolean(
    outcome && ACKNOWLEDGED.has(actionKey(block)) && !outcome.message.isError && !outcome.value.includes("\n"),
  );
}

function OperationTitle({
  block,
  target,
  rest,
  open,
  toggle,
}: {
  block: any;
  target: string | null;
  rest: Record<string, unknown>;
  open: boolean;
  toggle: () => void;
}) {
  if (target)
    return (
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
    );
  return (
    <button type="button" className="call-open" aria-expanded={open} onClick={toggle}>
      <span className="verb">{block.name}</span>
      <Gists args={block.arguments ?? {}} />
    </button>
  );
}

function OperationStatus({
  outcome,
  live,
  open,
  showAck,
}: {
  outcome?: Outcome | undefined;
  live?: any;
  open: boolean;
  showAck: boolean;
}) {
  if (!outcome)
    return (
      <>
        <span>no result yet</span>
        {live && !open && <span className="outcome">{lastLine(blocksText(live.content ?? []))}</span>}
      </>
    );
  return (
    <>
      {showAck && <span className="outcome">{outcome.value}</span>}
      <CallError outcome={outcome} />
    </>
  );
}

function OperationArguments({ args }: { args: Record<string, unknown> }) {
  if (!Object.keys(args).length) return null;
  return (
    <dl className="args">
      {Object.entries(args).map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>
            {typeof value === "string" &&
            (/^(entry|file|message):\S+$/.test(value) || inspectable(value) || referencePath(value)) ? (
              <RefChip value={value} />
            ) : (
              text(value)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function OperationMessage({
  name,
  block,
  message,
  outcome,
}: {
  name: string;
  block: any;
  message: unknown;
  outcome?: Outcome | undefined;
}) {
  if (typeof message !== "string" || !message) return null;
  const sent =
    ["send", "elicit"].includes(block.name) && !outcome?.message.isError
      ? /message (\d+)/.exec(outcome?.value ?? "")?.[1]
      : undefined;
  return <Words className="said" text={message} said={sent ? { ref: `message:${sent}`, agent: name } : null} />;
}

function OperationResult({
  block,
  outcome,
  live,
  open,
  target,
  selecting,
}: {
  block: any;
  outcome?: Outcome | undefined;
  live?: any;
  open: boolean;
  target: string | null;
  selecting: Selecting;
}) {
  if (!outcome) return open && live ? <Output value={blocksText(live.content ?? [])} /> : null;
  const entry = outcome.entry.entry.id;
  const end = errorEnd(outcome);
  if (!open) return end ? <Tail value={outcome.value} entry={entry} selecting={selecting} end={end} /> : null;
  if (acknowledged(block, outcome) || (target && !end)) return null;
  return <OperationOutput block={block} outcome={outcome} selecting={selecting} end={end} />;
}

function OperationOutput({
  block,
  outcome,
  selecting,
  end,
}: {
  block: any;
  outcome: Outcome;
  selecting: Selecting;
  end?: End | undefined;
}) {
  const entry = outcome.entry.entry.id;
  return block.name === "introspect" && !end ? (
    <SqlRows value={outcome.value} entry={entry} selecting={selecting} />
  ) : (
    <Output value={outcome.value} entry={entry} selecting={selecting} end={end} />
  );
}

function operationParts(block: OperationProps["block"]) {
  const { message, ...rest } = block.arguments ?? {};
  const notice = block.name === "elicit" ? rest.notice : undefined;
  if (notice) delete rest.notice;
  return { message: notice ?? message, rest };
}
function OperationCall({ name, block, outcome, live, scripts, selecting }: OperationProps) {
  const { message, rest } = operationParts(block);
  const [open, toggle] = useOpen(outcome?.entry.entry.id, selecting);
  const target = operationTarget(block, rest);
  if (target) delete rest.name;
  return (
    <div className="tool-call" data-tool={block.name}>
      <p className="tool-line">
        <span className={`dot${!outcome ? " pending" : ""}`} />
        <OperationTitle block={block} target={target} rest={rest} open={open} toggle={toggle} />
        <OperationStatus outcome={outcome} live={live} open={open} showAck={!target && acknowledged(block, outcome)} />
      </p>
      {open && !target && <OperationArguments args={rest} />}
      {open && <OperationMessage name={name} block={block} message={message} outcome={outcome} />}
      {scripts}
      <OperationResult block={block} outcome={outcome} live={live} open={open} target={target} selecting={selecting} />
    </div>
  );
}

type Context = {
  name: string;
  state?: HostState | undefined;
  records: CommandIndex;
  outcomes: Map<string, Outcome>;
  partial: AgentSessionEvent | null;
  scripts: (from: number, to: number) => ReactNode;
  selecting: Selecting;
  marks?: ReactNode;
  concise?: boolean | undefined;
  humanCalls?: ReadonlySet<string> | undefined;
};

// Who wrote an entry: an agent with its mark, or the human with theirs, and to whom it went.
function Author({
  state,
  who,
  human,
  to,
  children,
}: {
  state?: HostState | undefined;
  who: string | null;
  human?: string;
  to?: string | undefined;
  children?: ReactNode;
}) {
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
          <b>{human ?? "human"}</b>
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

function BlockCall({
  block,
  outcome,
  live,
  scripts,
  ctx,
}: {
  block: any;
  outcome?: Outcome | undefined;
  live?: any;
  scripts: ReactNode;
  ctx: Context;
}) {
  const { name, records, selecting } = ctx;
  const pictures = outcome && (
    <Pictures content={outcome.message.content} reference={`entry:${name}/${outcome.entry.entry.id}`} />
  );
  return (
    <div className="call">
      {block.name === "terminal" ? (
        <TerminalCall args={block.arguments ?? {}} outcome={outcome} scripts={scripts} selecting={selecting} />
      ) : recordedCommandNames.includes(block.name) ? (
        <BashCall
          tool={block.name}
          args={block.arguments ?? {}}
          record={records.first.get(block.id)}
          outcome={outcome}
          live={live?.details}
          scripts={scripts}
          selecting={selecting}
        />
      ) : (
        <OperationCall
          name={name}
          block={block}
          outcome={outcome}
          live={live}
          scripts={scripts}
          selecting={selecting}
        />
      )}
      {pictures}
    </div>
  );
}

function OtherBlock({ block, reference }: { block: any; reference: string }) {
  if (block.type === "thinking")
    return (
      <details className="thinking">
        <summary className="fold-summary">thinking</summary>
        <p className="prose">{block.thinking}</p>
      </details>
    );
  if (block.type === "image")
    return (
      <Picture
        src={`data:${block.mimeType};base64,${block.data}`}
        alt={`image, ${block.mimeType}`}
        reference={reference}
      />
    );
  return <Output value={text(block)} />;
}

function declaredOutcome(args: Record<string, unknown>): string {
  if (typeof args.outcome === "string") return args.outcome;
  return args.status === "failure" || args.status === "cancelled" ? args.status : "success";
}
function ExitPreview({ block, outcome, name }: { block: any; outcome?: Outcome | undefined; name: string }) {
  if (outcome?.message.isError) return <p className="host-note fail-fact">Exit failed.</p>;
  const args = block.arguments ?? {};
  const message = outcome?.value ?? args.message ?? args.status;
  return (
    <>
      <OperationMessage name={name} block={block} message={message} outcome={outcome} />
      {outcome ? (
        <span className={declaredOutcome(args) === "success" ? "host-note" : "attn-fact"}>
          Outcome: {declaredOutcome(args)}
        </span>
      ) : (
        <span className="attn-fact">Finishing…</span>
      )}
      {Object.hasOwn(args, "result") && <Output value={JSON.stringify(args.result, null, 2)} />}
    </>
  );
}
function ElicitPreview({ block, outcome }: { block: any; outcome?: Outcome | undefined }) {
  // Successful questions have their own anchored decision card.
  if (outcome?.message.isError) return <p className="host-note fail-fact">Question was not sent.</p>;
  return outcome ? null : (
    <p className="attn-fact">{typeof block.arguments?.title === "string" ? block.arguments.title : "Asking…"}</p>
  );
}
function HumanCallPreview({ block, outcome, name }: { block: any; outcome?: Outcome | undefined; name: string }) {
  if (block.name === "exit") return <ExitPreview block={block} outcome={outcome} name={name} />;
  const { message } = operationParts(block);
  if (block.name === "elicit" && message === undefined) return <ElicitPreview block={block} outcome={outcome} />;
  return (
    <>
      <OperationMessage name={name} block={block} message={message} outcome={outcome} />
      {outcome?.message.isError && <p className="host-note fail-fact">Message was not sent.</p>}
      {!outcome && <span className="attn-fact">Sending…</span>}
    </>
  );
}
function toolDetailsCount(message: any, ctx: Context) {
  const calls = callsOf(message);
  const failed = calls.filter(
    (call) => ctx.outcomes.get(call.id)?.message.isError || endOf(ctx.records.first.get(call.id))?.ok === false,
  ).length;
  return `${calls.length} ${calls.length === 1 ? "call" : "calls"}${failed ? ` · ${failed} failed` : ""}`;
}
function Blocks(props: { entry: SessionEntry; seq: number; ctx: Context; stopped: boolean }) {
  const [expanded, setExpanded] = useState(false);
  if (!props.ctx.concise) return <DetailedBlocks {...props} />;
  const message = (props.entry as any).message;
  return (
    <>
      {expanded ? <DetailedBlocks {...props} /> : <ConciseBlocks {...props} />}
      {callsOf(message).length > 0 && (
        <button
          type="button"
          className="disclosure-toggle concise-details"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Tool details <span>{toolDetailsCount(message, props.ctx)}</span>
        </button>
      )}
    </>
  );
}
// Keep reference line numbers and inline-view offsets identical at every detail level.
function renderAssistantBlocks(
  entry: SessionEntry,
  ctx: Context,
  content: any[],
  renderOther: (block: any, index: number, reference: string) => ReactNode,
) {
  const said = { ref: `entry:${ctx.name}/${entry.id}`, agent: ctx.name };
  let line = 1;
  let views = 0;
  return content.map((block, index) => {
    const at = line;
    line += block.type === "text" ? linesIn(block.text) : 1;
    if (block.type !== "text")
      return renderOther(block, index, block.type === "image" ? `${said.ref}#image=${index}` : said.ref);
    const before = views;
    views += viewBlocks(block.text).length;
    return block.text.trim() ? (
      <Words
        key={index}
        className="said"
        text={block.text}
        source={{ entry: entry.id, selecting: ctx.selecting, line: at }}
        said={{ ...said, before }}
      />
    ) : null;
  });
}
function ConciseBlocks({ entry, ctx, stopped }: { entry: SessionEntry; ctx: Context; stopped: boolean }) {
  const message = (entry as any).message;
  const content =
    typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content as any[]);
  return (
    <>
      {(content.length > 0 || message.errorMessage) && <Author state={ctx.state} who={ctx.name} />}
      {renderAssistantBlocks(entry, ctx, content, (block, index, reference) => {
        if (block.type === "toolCall" && ctx.humanCalls?.has(block.id))
          return <HumanCallPreview key={index} block={block} outcome={ctx.outcomes.get(block.id)} name={ctx.name} />;
        return block.type === "image" ? <OtherBlock key={index} block={block} reference={reference} /> : null;
      })}
      <AssistantStatus message={message} stopped={stopped} />
    </>
  );
}
function AssistantStatus({ message, stopped }: { message: any; stopped: boolean }) {
  return (
    <>
      {message.errorMessage && <p className="host-note fail-fact">{message.errorMessage}</p>}
      {!stopped && message.stopReason === "aborted" && <p className="host-note">The host stopped this inference.</p>}
      {message.stopReason && !["stop", "toolUse", "aborted", "error"].includes(message.stopReason) && (
        <p className="host-note">stopped: {message.stopReason}</p>
      )}
    </>
  );
}
function DetailedBlocks({
  entry,
  seq,
  ctx,
  stopped,
}: {
  entry: SessionEntry;
  seq: number;
  ctx: Context;
  stopped: boolean;
}) {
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
  return (
    <>
      {((content as any[]).length > 0 || message.errorMessage) && (
        <Author state={ctx.state} who={ctx.name}>
          {ctx.marks}
        </Author>
      )}
      {renderAssistantBlocks(entry, ctx, content, (block, index, reference) => {
        if (block.type === "toolCall") {
          const outcome = ctx.outcomes.get(block.id);
          const live =
            ctx.partial?.type === "tool_execution_update" && ctx.partial.toolCallId === block.id
              ? ctx.partial.partialResult
              : undefined;
          const scripts = ctx.scripts(from, outcome ? outcome.entry.seq : Infinity);
          if (outcome) from = outcome.entry.seq;
          return <BlockCall key={index} block={block} outcome={outcome} live={live} scripts={scripts} ctx={ctx} />;
        }
        return <OtherBlock key={index} block={block} reference={reference} />;
      })}
      <AssistantStatus message={message} stopped={stopped} />
    </>
  );
}

// A delivered message: who sent it, its id and its other facts are printed from its details; what was delivered is
// drawn beneath. The "From:" line the model reads repeats those facts, so it is not drawn when the details say them.
function DeliveryFacts({ details, more }: { details?: DeliveryDetails | undefined; more: string[] }) {
  return (
    <>
      {details?.messageId !== undefined && <span className="message-tag">message {details.messageId}</span>}
      {details?.task != null && <span>task {details.task}</span>}
      {more.map((part) => (
        <span key={part} className={part === "response needed from human" ? "attn-fact" : undefined}>
          {part}
        </span>
      ))}
    </>
  );
}

function FollowWork({ entry, source, close }: { entry: StoredEntry["entry"]; source: string; close?: () => void }) {
  if (source !== "human" || entry.type !== "custom_message" || networkSender(entry)) return null;
  const id = (entry.details as DeliveryDetails | undefined)?.messageId;
  if (!id) return null;
  return (
    <button
      type="button"
      role={close ? "menuitem" : undefined}
      className={close ? undefined : "link follow-work"}
      onClick={() => {
        close?.();
        setParam("panel", `work:${id}`);
      }}
    >
      Follow work
    </button>
  );
}

function deliverySaid(details: DeliveryDetails | undefined) {
  return details?.sender && details.messageId !== undefined
    ? { ref: `message:${details.messageId}`, agent: details.sender }
    : null;
}

function deliveryHeading(value: string, details: DeliveryDetails | undefined) {
  const [head, ...rest] = value.startsWith("From: ") ? value.split("\n\n") : ["", value];
  const more =
    details && head
      ? head
          .split(" · ")
          .slice(1)
          .filter((part) => !/^(message|task) \d+$/.test(part))
      : [];
  return { head, rest, more };
}

// Never resolve another host's text as local views, files, URLs or workspace references.
function NetworkDelivery({
  sender,
  value,
  details,
}: {
  sender: string;
  value: string;
  details: DeliveryDetails | undefined;
}) {
  const { head, rest } = deliveryHeading(value, undefined);
  return (
    <>
      <p className="author delivery">
        <span className="by">
          <b title={sender}>
            <bdi>{details?.networkOwner ?? sender}</bdi>
          </b>
        </span>
        <span>Network · {sender.endsWith("/human") ? "Collaborator" : "Agent"}</span>
      </p>
      {head && (
        <details className="network-attribution">
          <summary className="fold-summary">Message details</summary>
          {head}
        </details>
      )}
      <p className="said network-delivery">{rest.join("\n\n")}</p>
    </>
  );
}

function Delivery({
  entry,
  source,
  name,
  state,
}: {
  entry: SessionEntry & { type: "custom_message" };
  source: string;
  name: string;
  state?: HostState | undefined;
}) {
  const details = entry.details as DeliveryDetails | undefined;
  const value = deliveredWords(entry.content, details);
  if (source === "watcher" || source === "note")
    return <p className={`host-note${source === "watcher" ? " watcher" : ""}`}>{value}</p>;
  const sender = networkSender(entry);
  if (sender)
    return (
      <>
        <NetworkDelivery sender={sender} details={details} value={value} />
        <NetworkEvidence details={details} />
      </>
    );
  const { head, rest, more } = deliveryHeading(value, details);
  return (
    <>
      <Author state={state} who={details?.sender ?? null} human={humanAuthor(details)} to={name}>
        <DeliveryFacts details={details} more={more} />
        <FollowWork entry={entry} source={source} />
      </Author>
      {head && !details && <p className="delivered-head">{head}</p>}
      <Words className="said" text={rest.join("\n\n")} said={deliverySaid(details)} />
      <Pictures content={entry.content} reference={`entry:${name}/${entry.id}`} />
      <LocalCopies details={details} />
    </>
  );
}

// A result whose call is not in this record.
function LoneResult({ entry, ctx }: { entry: StoredEntry; ctx: Context }) {
  const outcome = outcomeOf(entry);
  return (
    <>
      <p className="tool-line">
        <span className="dot" />
        <span className="verb">{outcome.message.toolName} result</span>
        {outcome.message.isError && <span className="exit bad">error</span>}
      </p>
      <Output
        value={outcome.value}
        entry={entry.entry.id}
        selecting={ctx.selecting}
        end={outcome.message.isError ? { ok: false, label: "error" } : undefined}
      />
      <Pictures content={outcome.message.content} reference={`entry:${ctx.name}/${entry.entry.id}`} />
    </>
  );
}

function ItemBody({ item, ctx }: { item: Item; ctx: Context }) {
  const first = item.entries[0];
  if (!first) return null;
  const { entry, source, seq } = first;
  if (entry.type === "custom_message")
    return <Delivery entry={entry} source={source} name={ctx.name} state={ctx.state} />;
  if (entry.type !== "message")
    return (
      <details className="raw">
        <summary className="fold-summary">{entry.type.replaceAll("_", " ")}</summary>
        <Output value={text({ ...entry, id: undefined, parentId: undefined, timestamp: undefined })} head />
      </details>
    );
  const message = entry.message as any;
  if (message.role === "toolResult") return <LoneResult entry={first} ctx={ctx} />;
  if (message.role === "user")
    return (
      <>
        <Author state={ctx.state} who={null} to={ctx.name} />
        <Words
          className="said"
          text={blocksText(
            typeof message.content === "string"
              ? message.content
              : message.content.filter((b: any) => b.type !== "image"),
          )}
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

function Setup({ entries, highlight }: { entries: StoredEntry[]; highlight: string | null }) {
  const linked = entries.some(({ entry }) => entry.id === highlight);
  const first = entries[0];
  if (!first) return null;
  const parts = entries.map(({ entry }) => {
    const e = entry as any;
    if (e.type === "model_change") return `model ${e.provider}/${e.modelId}`;
    if (e.type === "thinking_level_change") return `thinking ${e.thinkingLevel}`;
    return `system prompt and ${e.message.toolsAdded?.length ?? 0} tools`;
  });
  return (
    <article
      className={`entry setup${linked ? " arrived highlight" : ""}`}
      data-seq={first.seq}
      data-last={entries.at(-1)!.seq}
    >
      <div className="mg">
        <b>setup</b>
        <When at={first.entry.timestamp} />
      </div>
      <details className="bd raw">
        <summary className="fold-summary">{parts.join(" · ")}</summary>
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
function messageCallArguments(block: any) {
  return block.name === "bash" && Object.keys(block.arguments ?? {}).length === 1
    ? block.arguments.command
    : JSON.stringify(block.arguments);
}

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
  const blocks: any[] =
    typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
  return (
    <>
      {blocks.map((block, i) => {
        if (block.type === "text")
          return (
            <Output
              key={i}
              value={block.text}
              head
              end={
                message.role === "toolResult" && message.isError && i === blocks.length - 1
                  ? { ok: false, label: "error" }
                  : undefined
              }
            />
          );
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
              <code>{messageCallArguments(block)}</code>
              <span>call {block.id}</span>
            </p>
          );
        if (block.type === "image")
          return (
            <Picture key={i} src={`data:${block.mimeType};base64,${block.data}`} alt={`image, ${block.mimeType}`} />
          );
        return <Output key={i} value={text(block)} head />;
      })}
    </>
  );
}

// An operation a program of this agent called through the host's HTTP API. No model saw it, so it is not a transcript entry.
function ScriptCallResult({ call, open }: { call: ScriptCall; open: boolean }) {
  return (
    <>
      {open && <Output value={call.arguments} head />}
      {open && call.result && <Output value={call.result} head label="result" />}
      {!open && call.is_error && call.result ? <Tail value={call.result} end={{ ok: false, label: "failed" }} /> : null}
    </>
  );
}

function ScriptCallRow({ call }: { call: ScriptCall }) {
  const [open, setOpen] = useState(false);
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call.arguments);
  } catch {
    // Shown as written when opened.
  }
  const request = { name: call.name, arguments: args };
  const intent = actionKey(request) !== call.name ? actionTitle(request) : null;
  return (
    <div className="entry script" data-script-call={call.id}>
      <p className="tool-line">
        <span className="dot hollow" />
        <button type="button" className="call-open" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="verb">{call.name}</span>
          {intent && <span>{intent}</span>}
          {args && typeof args === "object" && <Gists args={args} />}
        </button>
        <span>by a script</span>
        <span>script call {call.id}</span>
        <When at={call.created_at} />
        {call.is_error ? <span className="exit bad">failed</span> : null}
      </p>
      <ScriptCallResult call={call} open={open} />
    </div>
  );
}

// The host's readings at one inference, with the response's recorded usage.
function ReadingUsage({ usage }: { usage: any }) {
  return (
    <>
      {usage && (
        <span>
          in {tokens(usage.input)} · out {tokens(usage.output)}
        </span>
      )}
      {usage?.cost && <span>{dollars(usage.cost.total)}</span>}
    </>
  );
}

function Readings({
  inference,
  response,
  open,
}: {
  inference: Inference;
  response?: StoredEntry | undefined;
  open: boolean;
}) {
  const context = contextOf(inference.readings);
  const usage = (response?.entry as any)?.message?.usage;
  return (
    <div className="readings" title={visibleReading(inference.readings)}>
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
      <ReadingUsage usage={usage} />
      <When at={inference.created_at} />
      {response && <span>{seconds(inference.created_at, response.entry.timestamp)}</span>}
      {inference.stop_reason === "error" && <span className="fail-fact">failed: {inference.error}</span>}
      <button
        className={`saw${open ? " open" : ""}`}
        aria-pressed={open}
        onClick={() => setParam("panel", open ? null : `stack:${inference.id}`)}
      >
        Context
      </button>
    </div>
  );
}

// The readings of a turn's inferences on one line: the latest model and context, tokens, cost and model time summed.
function TurnReadings({
  answered,
  openStack,
}: {
  answered: { inference: Inference; response: StoredEntry }[];
  openStack: number | null;
}) {
  const last = answered.at(-1)!.inference;
  const context = contextOf(last.readings);
  const usages = answered.map(({ response }) => (response.entry as any).message?.usage).filter(Boolean);
  const sum = (read: (usage: any) => number) => usages.reduce((total, usage) => total + (read(usage) ?? 0), 0);
  const took = answered.reduce(
    (total, { inference, response }) => total + Date.parse(response.entry.timestamp) - Date.parse(inference.created_at),
    0,
  );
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
      <button
        className={`saw${openStack === last.id ? " open" : ""}`}
        aria-pressed={openStack === last.id}
        onClick={() => setParam("panel", openStack === last.id ? null : `stack:${last.id}`)}
      >
        Context
      </button>
    </div>
  );
}

const price = (n: number | null) => (n === null ? "?" : `$${n}`);

type ModelChoice = Pick<TrajectoryInfo, "model" | "effort">;

function fieldDefaults(state: HostState | undefined, inherited?: ModelChoice) {
  const model = state?.model ? `${state.model} (host default)` : "No default model";
  return {
    model: inherited?.model ? `${inherited.model} (inherited)` : model,
    effort: inherited?.effort ? `Inherited · ${inherited.effort}` : `Host default · ${state?.defaultEffort ?? "—"}`,
  };
}

// The model and effort fields of a form that sets or creates an agent, prefilled with an agent's choice.
export function ModelFields({
  info,
  state,
  models,
  fork = false,
}: {
  info?: ModelChoice | undefined;
  state: HostState | undefined;
  fork?: boolean;
  models: Awaited<ReturnType<typeof api.models>>;
}) {
  const list = useId();
  const defaults = fieldDefaults(state, fork ? info : undefined);
  return (
    <>
      <label>
        Model{" "}
        <input
          name="model"
          list={list}
          defaultValue={info?.model ?? ""}
          placeholder={defaults.model}
          autoComplete="off"
        />
      </label>
      <datalist id={list}>
        {models.map((m) => (
          <option
            key={m.model}
            value={m.model}
            label={`${tokens(m.context_window)} context · ${price(m.input_price)} in · ${price(m.output_price)} out per M tokens`}
          />
        ))}
      </datalist>
      <label>
        Effort
        <select name="effort" defaultValue={info?.effort ?? ""}>
          <option value="">{defaults.effort}</option>
          {EFFORTS.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
      </label>
    </>
  );
}

function ModelForm({
  name,
  info,
  state,
  children,
}: {
  name: string;
  info: TrajectoryInfo;
  state: HostState;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const [open, setOpen] = useState(false);
  const models = useLaunchCatalog(open, state.modelRevision);
  const formKey = `${info.id}:${info.model}:${info.effort}`;
  const [draft, setDraft] = useState<{ key: string; model: string }>();
  const choice = draft?.key === formKey ? draft.model : info.model;
  const selected = models.find((m) => m.model === (choice || state.model));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!live || form.hasAttribute("aria-busy")) return;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    try {
      if (await busy(form, api.setModel(name, { model: field("model"), effort: field("effort") })))
        ref.current?.hidePopover();
    } catch {
      api.showRefusal(`Could not confirm the model for ${name}. Check the current settings before retrying.`);
    }
  }
  return (
    <>
      <button className="link model-fact" popoverTarget="model-form" disabled={!live}>
        <span className="model-summary">
          <span>Model & effort · {name}</span>
          <span>{children}</span>
        </span>
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="m6 3 5 5-5 5" />
        </svg>
      </button>
      <div
        popover="auto"
        id="model-form"
        className="model-form"
        ref={ref}
        role="dialog"
        aria-label={`Model & effort for ${name}`}
        onToggle={(event) => {
          setOpen(event.newState === "open");
          if (event.newState !== "open") return;
          event.currentTarget.querySelector<HTMLInputElement>("input")?.focus();
        }}
      >
        <form
          className="form"
          onSubmit={submit}
          key={formKey}
          onInput={({ target }) => {
            if (target instanceof HTMLInputElement && target.name === "model")
              setDraft({ key: formKey, model: target.value });
          }}
        >
          <h2>Model & effort · {name}</h2>
          <ModelFields info={info} state={state} models={models} />
          <div className="model-preview" role="status">
            {!live ? (
              "Disconnected · settings unavailable"
            ) : selected ? (
              <>
                <span>
                  {!choice && "Host default · "}
                  {tokens(selected.context_window)} context
                </span>
                <span>
                  {price(selected.input_price)} in · {price(selected.output_price)} out per M tokens
                </span>
              </>
            ) : (
              <span>Leave Model blank to use the host default.</span>
            )}
          </div>
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={(event) => {
                event.currentTarget.form?.reset();
                setDraft(undefined);
                ref.current?.hidePopover();
              }}
            >
              Cancel
            </button>
            <button className="btn primary" disabled={!live}>
              Set
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

// Where a fork starts: the entry it is cut after, and for an edit of the human's message, that message and its text.
type Passage = { words: string; reference: string };
type ForkPoint = { id: string; seq: number; edit?: { seq: number; text: string }; passage?: Passage };
function passagePrompt(passage: Passage) {
  return `Selected passage (${passage.reference}):\n${passage.words.replace(/^/gm, "> ")}`;
}

function forkFormKey(at: ForkPoint | null, info: TrajectoryInfo | undefined) {
  return at ? `${at.id}:${at.edit?.seq ?? ""}:${info?.model}:${info?.effort}:${at.passage?.words ?? ""}` : "";
}

function forkTitle(from: string, at: ForkPoint | null) {
  return at?.edit ? `Edit and fork ${from} from #${at.edit.seq}` : `Fork ${from} from #${at?.seq}`;
}
function ForkForm({
  from,
  at,
  info,
  state,
}: {
  from: string;
  at: ForkPoint | null;
  info?: TrajectoryInfo | undefined;
  state: HostState | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const models = useLaunchCatalog(open, state?.modelRevision);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!at) return;
    const form = event.currentTarget;
    const field = (key: string) => (form.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    const beside = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "beside";
    if (
      !(await busy(
        form,
        api.operation("fork", {
          name,
          from,
          entry: at.id,
          message: field("message"),
          ...(field("model") && { model: field("model") }),
          ...(field("effort") && { effort: field("effort") }),
        }),
      ))
    )
      return;
    form.reset();
    ref.current?.hidePopover();
    if (beside) setParam("panel", `agent:${name}`);
    else go(paths.trajectory(name));
  }
  const edit = at?.edit;
  const firstMessage = edit?.text ?? "";
  const formKey = forkFormKey(at, info);
  return (
    <div
      popover="auto"
      id="fork-form"
      className="entry-form"
      ref={ref}
      onToggle={(e) => {
        setOpen(e.newState === "open");
        if (e.newState === "open") ref.current?.querySelector<HTMLInputElement>("input")?.focus();
      }}
    >
      <form className="form fork" onSubmit={submit} key={formKey}>
        <span className="label">{forkTitle(from, at)}</span>
        <ForkSharing id={info?.id} />
        <input name="name" placeholder="Name" aria-label="Name of the new agent" required autoComplete="off" />
        <textarea
          name="message"
          className="words"
          rows={firstMessage ? Math.min(12, linesIn(firstMessage) + 1) : 2}
          defaultValue={firstMessage}
          placeholder="First message"
          aria-label="First message"
        />
        <ModelFields fork info={info} state={state} models={models} />
        <div className="row">
          <button className="btn primary">Fork</button>
          <button className="btn" value="beside">
            Fork beside
          </button>
        </div>
      </form>
    </div>
  );
}

// An ordinary fork at the committed selection, with an automatically assigned internal name.
function SideThreadForm({ from, at, sourceId }: { from: string; at: ForkPoint | null; sourceId: string | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const passage = at?.passage;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sourceId || !at || !passage || inFlight.current) return;
    const form = event.currentTarget;
    const question = (form.elements.namedItem("question") as HTMLTextAreaElement).value.trim();
    if (!question) return;
    inFlight.current = true;
    setWorking(true);
    setError("");
    try {
      const result = await startSideThread({
        from: sourceId,
        entry: at.id,
        question: `${passagePrompt(passage)}\n\n${question}`,
        refs: [passage.reference],
      });
      ref.current?.hidePopover();
      form.reset();
      setParam("panel", `agent:${result.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
  }
  return (
    <div
      id="side-thread-form"
      className="entry-form"
      popover="auto"
      ref={ref}
      onToggle={(e) => {
        if (e.newState === "open") {
          setError("");
          ref.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
        }
      }}
    >
      <form className="form" key={forkFormKey(at, undefined)} onSubmit={submit} aria-busy={working}>
        <span className="label">
          Side-Thread from this selection · {from} #{at?.seq}
        </span>
        <ForkSharing id={sourceId} />
        {passage && (
          <blockquote className="side-thread-quote" title={passage.reference}>
            {passage.words}
          </blockquote>
        )}
        <textarea
          name="question"
          className="words"
          rows={3}
          aria-label="Question"
          required
          defaultValue="Please independently assess this passage."
        />
        <p className="label">
          Explore from this entry and answer without making edits. The answer stays in this side thread.
        </p>
        {error && (
          <p className="fail-fact" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={working || !sourceId}>
          Start Side-Thread
        </button>
      </form>
    </div>
  );
}

function RecordForkForms({
  from,
  at,
  info,
  state,
}: {
  from: string;
  at: ForkPoint | null;
  info?: TrajectoryInfo | undefined;
  state: HostState | undefined;
}) {
  const passage = at?.passage ? at : null;
  return (
    <>
      <ForkForm from={from} at={passage ? null : at} info={info} state={state} />
      <SideThreadForm from={from} at={passage} sourceId={info?.id} />
    </>
  );
}

// A run of calls without words between them, as one printed line that opens to the calls. Calls that failed or
// still run are drawn while it is closed.
function Group({
  items,
  open,
  onToggle,
  records,
  now,
  render,
}: {
  items: Item[];
  open: boolean;
  onToggle: () => void;
  records: Map<string, CommandRecord>;
  now: number;
  render: (item: Item) => ReactNode;
}) {
  const facts = factsOf(items, records, now);
  const commands = facts.bash === facts.calls;
  const outcome = facts.running.length
    ? `${facts.running.length} running`
    : facts.failed.length
      ? `${facts.failed.length} failed`
      : commands
        ? "all exit 0"
        : "no errors";
  const first = items[0]!.entries[0];
  return (
    <div className={`group${open ? " open" : ""}`}>
      <div className="entry group-line">
        <div className="mg">
          <b>#{first.seq}</b>
          <When at={first.entry.timestamp} />
        </div>
        <button className="group-fold" aria-expanded={open} onClick={onToggle}>
          <b>
            {facts.calls} {commands ? "commands" : "tool calls"}
          </b>
          <span
            className={
              facts.failed.length && !facts.running.length ? "fail-fact" : facts.running.length ? "" : "ok-fact"
            }
          >
            {outcome}
          </span>
          <span>{facts.took}</span>
          <code className="said-calls">{facts.said.join(" · ")}</code>
        </button>
      </div>
      {open
        ? items.map(render)
        : items.filter((item) => facts.failed.includes(item) || facts.running.includes(item)).map(render)}
    </div>
  );
}

// What an item's controls do; one object for the record, so items need not be drawn again when it is.
type Acts = {
  choose: (item: Item | null) => void;
  select: (selection: LineSelection | null) => void;
  fork: (item: Item, at: ForkPoint) => void;
  editFork: (item: Item) => void;
  attach: (reference: string) => void;
  send: (item: Item, reference: string) => void;
  more: (item: Item, button: HTMLElement, point?: MenuPoint) => void;
  selectionMenu: (source: HTMLElement, point?: MenuPoint) => boolean;
};

// The props an item is drawn from; an item is drawn again only when one of them changes.
type ItemProps = {
  item: Item;
  replyAgent: string | null;
  lastAnswer: boolean;
  name: string;
  owner: string;
  people?: HostState | undefined;
  decisionState?: HostState | undefined;
  records: CommandIndex;
  calls: ScriptCall[];
  live: AgentSessionEvent | null;
  picked: LineSelection | null;
  chosen: boolean;
  highlighted: boolean;
  match: { hit: RecordHit } | null;
  inference?: Inference | undefined;
  answers: Inference[];
  orphans: Inference[];
  openStack: number | null;
  edit?: Edit | undefined;
  forked: string[];
  cut: string | null;
  discarded: number | null;
  rewindPoint: boolean;
  fresh: number;
  concise: boolean;
  turn: number | null;
  act: Acts;
};

const sameProps = (a: ItemProps, b: ItemProps) =>
  (Object.keys(a) as (keyof ItemProps)[]).every((key) => {
    const [x, y] = [a[key], b[key]];
    return (
      x === y ||
      (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((value, i) => value === y[i]))
    );
  });

function ItemForkAction({ props, controls, livePage }: ItemActionProps) {
  const { owner, picked, chosen } = props;
  const { human, forkHere } = controls;
  return picked ? (
    <CopyLink value={linkOf(owner, picked.entry, picked)} />
  ) : (
    <button className={`fork-here${human ? " edit-fork" : ""}`} disabled={!livePage} onClick={forkHere}>
      {human ? "Edit and fork" : "Fork"}
      {chosen && <Kbd of={KEYS.record.fork} />}
    </button>
  );
}

function ItemContextActions({ props, controls }: Omit<ItemActionProps, "livePage">) {
  const { chosen, inference } = props;
  const { compare, keys } = controls;
  return (
    <>
      <button className="saw-here" disabled={!inference} onClick={keys.w}>
        Context{chosen && <Kbd of={KEYS.record.saw} />}
      </button>
      {compare && (
        <button className="compare" onClick={keys.c}>
          Compare{chosen && <Kbd of={KEYS.record.compare} />}
        </button>
      )}
    </>
  );
}

type ItemActionProps = { props: ItemProps; controls: ReturnType<typeof itemControls>; livePage: boolean };
function itemReply({ item, owner, replyAgent, lastAnswer }: ItemProps, below: boolean) {
  if (!replyAgent || lastAnswer !== below) return null;
  return <ReplyAction item={item} owner={owner} id={replyAgent} />;
}
function ItemActions({ props, controls, livePage }: ItemActionProps) {
  const { chosen, act, item } = props;
  const { lines, keys, reference } = controls;
  return (
    <div
      className="entry-actions"
      role="toolbar"
      aria-label={lines ? `Actions for ${lines}` : "Actions for this entry"}
    >
      {lines && <span className="sel">{lines}</span>}
      {itemReply(props, false)}
      <ItemForkAction props={props} controls={controls} livePage={livePage} />
      <button className="pick" onClick={keys.a}>
        Attach
        {(chosen || lines) && <Kbd of={KEYS.record.attach} />}
      </button>
      {lines && <AnnotationButton reference={reference} label={`${props.owner} · ${lines}`} />}
      {!lines && <ItemContextActions props={props} controls={controls} />}
      <button
        className="more"
        aria-label="More actions"
        aria-haspopup="menu"
        onClick={(event) => act.more(item, event.currentTarget)}
      >
        More{(chosen || lines) && <Kbd of={KEYS.record.more} />}
      </button>
    </div>
  );
}

function useItemContext({
  item,
  calls,
  answers,
  openStack,
  owner,
  people,
  records,
  live,
  picked,
  act,
  concise,
}: ItemProps) {
  const outcomes = new Map<string, Outcome>();
  for (const stored of item.entries.slice(1))
    if (stored.entry.type === "message") outcomes.set((stored.entry.message as any).toolCallId, outcomeOf(stored));
  const scripts = (from: number, to: number) => {
    const shown = calls.filter((call) => call.seq >= from && call.seq < to);
    return shown.length ? shown.map((call) => <ScriptCallRow key={`c${call.id}`} call={call} />) : null;
  };
  const [shown, setShown] = useState<number[]>([]);
  const marks = answers.map((answer) => {
    const open = shown.includes(answer.id) || openStack === answer.id;
    return (
      <button
        key={answer.id}
        className={`inf${answer.stop_reason === "error" ? " bad" : ""}`}
        aria-expanded={open}
        title="Its readings and context"
        onClick={() => setShown(open ? shown.filter((id) => id !== answer.id) : [...shown, answer.id])}
      >
        inference {answer.id}
      </button>
    );
  });
  const ctx: Context = {
    name: owner,
    ...(people && { state: people }),
    records,
    outcomes,
    partial: live,
    scripts,
    selecting: { selection: picked, select: act.select },
    marks,
    concise,
    humanCalls: concise ? new Set(humanVisibleCalls(item).map((call) => call.id)) : undefined,
  };
  return { ctx, shown };
}

function selectionLabel(picked: LineSelection | null) {
  if (!picked) return null;
  return `${picked.stream ? `${picked.stream} ` : ""}L${picked.from}${picked.to !== picked.from ? `–L${picked.to}` : ""}`;
}
function itemControls(
  { item, edit, picked, owner, act, inference }: ItemProps,
  articleRef: { current: HTMLElement | null },
  livePage: boolean,
) {
  const first = item.entries[0];
  const last = item.entries.at(-1)!;
  const compare = compareOf(edit);
  const lines = selectionLabel(picked);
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
  return { compare, lines, human, forkHere, keys, reference };
}
function compareOf(edit: Edit | undefined) {
  return edit?.before && edit.after ? `compare:${edit.before.id}:${edit.after.id}` : null;
}

function editLabel(version: Edit["version"]) {
  const cut = rewindCut(version);
  if (cut === null) return `stack ${version.origin} ${version.id}`;
  const interval =
    version.base_seq > cut
      ? ` · entries #${cut + 1}–#${version.base_seq} discarded from context (retained in record)`
      : "";
  return `Context rewound to #${cut}${interval}`;
}

function ItemEdit({ edit }: { edit: Edit }) {
  const compare = compareOf(edit);
  return (
    <p className="host-note edit-fact">
      <span>
        {editLabel(edit.version)}
        {edit.before &&
          edit.after &&
          ` · context ≈ ${tokens(contextOf(edit.before.readings)?.used ?? 0)} → ${tokens(contextOf(edit.after.readings)?.used ?? 0)}`}
        {!edit.after && " · not sent yet"}
      </span>
      {compare && (
        <button className="link" onClick={() => setParam("panel", compare)}>
          Compare
        </button>
      )}
    </p>
  );
}

function DecisionAnchors({ rows, state }: { rows?: DecisionAnchor[] | undefined; state?: HostState | undefined }) {
  return rows?.map((row) => (
    <div key={`${row.type}:${row.id}`} data-decision-anchor={`${row.type}:${row.id}`}>
      <DecisionCard type={row.type} id={row.id} summary={row} state={state} compact />
    </div>
  ));
}

function ItemNotes({ props, livePage }: { props: ItemProps; livePage: boolean }) {
  const { forked, people, item, records, act } = props;
  return (
    <>
      {forked.map((fork) => (
        <button key={fork} className="forkpin" data-agent={fork} onClick={() => setParam("panel", `agent:${fork}`)}>
          {people && <Mark state={people} name={fork} size="sm" />}
          {fork} forked here
        </button>
      ))}
      {item.entries.map((stored) => {
        const record = records.mismatch.get((stored.entry as any).message?.toolCallId);
        return record ? (
          <p key={stored.seq} className="host-note mismatch">
            <i aria-hidden="true" />
            expected {record.expect}, got {record.state === "exited" ? `exit ${record.exit_code}` : record.state} · fork
            point #{stored.seq}
            <button
              className="link"
              disabled={!livePage}
              onClick={() => act.fork(item, { id: stored.entry.id, seq: stored.seq })}
            >
              Fork here
            </button>
          </p>
        ) : null;
      })}
    </>
  );
}

function ItemMargin({ props, ancestral }: { props: ItemProps; ancestral: boolean }) {
  const { item, records, turn, owner, discarded, rewindPoint } = props;
  const first = item.entries[0];
  return (
    <div className="mg">
      {turn !== null && <span className="turn-no">turn {turn}</span>}
      <b>
        <AttachmentPosition reference={`entry:${owner}/${first.entry.id}`} />#{first.seq}
      </b>
      {props.concise ? (
        <time dateTime={first.entry.timestamp} title={new Date(first.entry.timestamp).toLocaleString()}>
          {clock(first.entry.timestamp).slice(0, 5)}
        </time>
      ) : (
        <When at={first.entry.timestamp} />
      )}
      {kindOf(item, records)
        .split(" · ")
        .filter((part) => !props.concise || !["you", "prose", "message"].includes(part))
        .map((part) => (
          <span key={part}>{part}</span>
        ))}
      {ancestral && <span>{owner}'s</span>}
      {rewindPoint && <span>Rewind point</span>}
      {discarded !== null && <span>History after rewind point #{discarded}</span>}
    </div>
  );
}

function ItemFoot({ props, shown }: { props: ItemProps; shown: number[] }) {
  const { item, cut, answers, openStack, orphans, calls, concise } = props;
  const first = item.entries[0];
  const last = item.entries.at(-1)!;
  return (
    <>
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
      {!concise &&
        orphans.map((orphan) => <Readings key={orphan.id} inference={orphan} open={openStack === orphan.id} />)}
      {!concise &&
        calls.filter((call) => call.seq === last.seq).map((call) => <ScriptCallRow key={`c${call.id}`} call={call} />)}
    </>
  );
}

const entrySteps: Record<string, number> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };
// Dialog controls (including Picture) live inside the entry. Their events still
// bubble through it; leave them to the widget without cancelling native behavior.
const insideEntryWidget = (target: EventTarget | null) =>
  target instanceof Element && Boolean(target.closest("dialog, [data-decision-anchor]"));
function handledInEntry(event: import("react").SyntheticEvent<HTMLElement>) {
  return event.defaultPrevented || typing(event.target) || insideEntryWidget(event.target);
}
function modifiedEntryKey(event: import("react").KeyboardEvent<HTMLElement>) {
  return event.metaKey || event.ctrlKey || event.altKey || handledInEntry(event);
}
function entrySelectionMenuKey(event: import("react").KeyboardEvent<HTMLElement>, act: Acts) {
  if (!isMenuKey(event) || !act.selectionMenu(event.currentTarget)) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}
function handleEntryKey(event: import("react").KeyboardEvent<HTMLElement>, keys: Record<string, () => void>) {
  const step = entrySteps[event.key];
  if ((step || keys[event.key]) && revealOffscreen(event.currentTarget)) {
    event.preventDefault();
    return;
  }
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
}
function itemEvents({ act, item, chosen }: ItemProps, keys: Record<string, () => void>) {
  return {
    onFocus: (event: import("react").FocusEvent<HTMLElement>) =>
      event.target === event.currentTarget && event.currentTarget.matches(":focus-visible") && act.choose(item),
    onClick: (event: import("react").MouseEvent<HTMLElement>) =>
      !insideEntryWidget(event.target) &&
      !(event.target as HTMLElement).closest("button, a, summary, pre, input, textarea") &&
      getSelection()?.isCollapsed !== false &&
      act.choose(chosen ? null : item),
    onPointerDown: (event: import("react").PointerEvent<HTMLElement>) => {
      if (event.button === 2 && !typing(event.target) && !insideEntryWidget(event.target)) event.preventDefault();
    },
    onContextMenu: (event: import("react").MouseEvent<HTMLElement>) => {
      if (handledInEntry(event)) return;
      const point = { x: event.clientX, y: event.clientY };
      if (act.selectionMenu(event.currentTarget, point)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const button = event.currentTarget.querySelector<HTMLElement>(".entry-actions .more");
      if (!button) return;
      event.preventDefault();
      act.more(item, button, point);
    },
    onKeyDown: (event: import("react").KeyboardEvent<HTMLElement>) => {
      if (modifiedEntryKey(event)) return;
      if (entrySelectionMenuKey(event, act)) return;
      if (event.key === "Escape" && chosen && event.target === event.currentTarget) {
        event.stopPropagation();
        return act.choose(null);
      }
      handleEntryKey(event, keys);
    },
  };
}

const ItemView = memo(function ItemView(props: ItemProps) {
  const { item, name, owner, chosen, highlighted, picked, fresh, turn, edit } = props;
  const livePage = useContext(Live);
  const articleRef = useRef<HTMLElement>(null);
  const first = item.entries[0];
  const last = item.entries.at(-1)!;
  const ancestral = owner !== name;
  // A collapsed group can render a failed call before expanding its complete
  // transcript. Reveal on the mounted article, including its replacement.
  useLayoutEffect(() => {
    if (props.match && articleRef.current) revealHit(articleRef.current, props.match.hit);
  }, [props.match]);
  const { ctx, shown } = useItemContext(props);
  const controls = itemControls(props, articleRef, livePage);
  const { keys } = controls;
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
        data-sight={ancestral ? undefined : publicSight(first)}
        data-discarded={props.discarded !== null || undefined}
        data-seq={first.seq}
        data-last={last.seq}
        tabIndex={0}
        aria-label={`Entry ${first.seq}`}
        {...itemEvents(props, keys)}
      >
        <ItemMargin props={props} ancestral={ancestral} />
        <div className="bd">
          <ItemBody item={item} ctx={ctx} />
          <DecisionAnchors rows={item.decisions} state={props.decisionState} />
          {edit && <ItemEdit edit={edit} />}
          <ItemNotes props={props} livePage={livePage} />
          {itemReply(props, true)}
        </div>
        <ItemActions props={props} controls={controls} livePage={livePage} />
      </article>
      <ItemFoot props={props} shown={shown} />
    </div>
  );
}, sameProps);

// An item as Markdown, with its exact reference, for pasting anywhere.
const markdownFence = (value: string, lang = "") => `\`\`\`\`${lang}\n${value.replace(/\n$/, "")}\n\`\`\`\``;

function markdownMessage(item: Item, message: any) {
  const parts: string[] = [];
  const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
  for (const block of blocks) {
    if (block.type === "text" && block.text.trim()) parts.push(block.text);
    if (block.type !== "toolCall") continue;
    parts.push(
      block.name === "bash"
        ? markdownFence(`$ ${block.arguments?.command ?? ""}`, "sh")
        : `\`${block.name}\` ${JSON.stringify(block.arguments)}`,
    );
    const result = item.entries.find((e) => (e.entry as any).message?.toolCallId === block.id);
    if (result) parts.push(markdownFence(outcomeOf(result).value));
  }
  return parts;
}

function markdownOf(item: Item, owner: string) {
  const { entry, seq, source } = item.entries[0];
  const parts: string[] = [];
  if (entry.type === "custom_message") {
    const details = entry.details as DeliveryDetails | undefined;
    parts.push(
      `**${details?.sender ?? (source === "human" ? humanAuthor(details) : "host")}** → ${owner} · #${seq} · ${clock(entry.timestamp)}`,
      headText(item),
    );
  } else if (entry.type === "message") {
    const message = entry.message as any;
    parts.push(`**${message.role === "user" ? "human" : owner}** · #${seq} · ${clock(entry.timestamp)}`);
    parts.push(...markdownMessage(item, message));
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
  return sentExchange(item, owner);
}

function sentExchange(item: Item, owner: string) {
  const send = callsOf(assistantOf(item)).find((call) => call.name === "send");
  if (!send) return null;
  if (typeof send.arguments?.task === "number") return `exchange:task:${send.arguments.task}`;
  const to = send.arguments?.to;
  return Array.isArray(to) && to.length === 1 ? `exchange:${owner}:${to[0]}` : null;
}

// Where the human was reading each record and which turns and groups they opened or folded, for this tab's session.

// The items drawn in the log, top to bottom.
const drawn = (log: HTMLElement) => [
  ...log.querySelectorAll<HTMLElement>("article.entry[data-seq], button.ledger-row[data-seq]"),
];
function movedToOldEnd(top: number, previous: number, oldEnd: number) {
  return oldEnd > 0 && top > previous + 1 && top >= oldEnd - 8;
}
const scrollEnd = (log: HTMLElement) => Math.max(0, log.scrollHeight - log.clientHeight);
function readAtEdges(log: HTMLElement, older: (() => void) | null, newer: (() => void) | null) {
  if (log.scrollTop < 2 * log.clientHeight) older?.();
  if (log.scrollHeight - log.scrollTop - log.clientHeight < log.clientHeight) newer?.();
}
// The first drawn item whose bottom is below the log's top edge.
function firstVisible(log: HTMLElement) {
  const top = log.getBoundingClientRect().top;
  const all = drawn(log);
  let [lo, hi, found] = [0, all.length - 1, -1];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid]!.getBoundingClientRect().bottom > top) [found, hi] = [mid, mid - 1];
    else lo = mid + 1;
  }
  return found < 0 ? null : { element: all[found]!, top };
}
// The drawn item at a seq, or the last drawn one before it when it is folded away.
const drawnAt = (log: HTMLElement, seq: number) =>
  drawn(log).findLast((element) => Number(element.dataset.seq) <= seq) ?? null;
// The last item whose top is above the log's bottom edge: what the human has had in view.
function lastInView(log: HTMLElement) {
  const bottom = log.getBoundingClientRect().bottom;
  const all = drawn(log);
  let [lo, hi] = [0, all.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid]!.getBoundingClientRect().top < bottom) lo = mid + 1;
    else hi = mid;
  }
  return all[lo - 1];
}
const placeAt = (log: HTMLElement, at: { seq: number; offset: number }) => {
  const element = drawnAt(log, at.seq);
  if (!element) return false;
  log.scrollTop += element.getBoundingClientRect().top - log.getBoundingClientRect().top - at.offset;
  return true;
};

// Keep the full index for the waveform, search, and instant return trips. Move the
// mounted span by whole conversations, never through a call/result or a disclosure.
const mountedTurns = 36;
function turnWindow(parts: ReturnType<typeof conversationTurns>, center: number | null, entries: StoredEntry[]) {
  const key = (part: (typeof parts)[number]) => (part.kind === "turn" ? part.turn.key : part.key);
  const index = center === null ? parts.length : parts.findLastIndex((part) => key(part) <= center);
  const start = Math.max(0, Math.min(parts.length - mountedTurns, index - mountedTurns / 2));
  const end = start + mountedTurns;
  const first = parts[start] ? key(parts[start]) : 0;
  const after = parts[end] ? key(parts[end]) : Infinity;
  return {
    parts: parts.slice(start, end),
    origin: start ? first : (entries[0]?.seq ?? 0),
    includes: (seq: number) => seq >= first && seq < after,
    earlier: start > 0,
    later: end < parts.length,
  };
}

type PageProps = {
  first: number;
  log: { current: HTMLDivElement | null };
  anchored: (log: HTMLDivElement, row: HTMLElement) => void;
  children: ReactNode;
};
type PageAnchor = { seq: number; offset: number };

// Measure just before React changes the DOM, not at request time: a fast reader may
// have moved several screens in the meantime. A slide in either direction can move
// the same row; explicit jumps position their own destination after this correction.
class PageBoundary extends Component<PageProps, Record<string, never>, PageAnchor[] | null> {
  override getSnapshotBeforeUpdate(previous: PageProps) {
    const { first, log } = this.props;
    if (previous.first === first || !log.current) return null;
    const top = log.current.getBoundingClientRect().top;
    // The first group may coalesce with older work. Prefer a surviving row nearby.
    const candidates: PageAnchor[] = [];
    for (const row of drawn(log.current)) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= top) continue;
      candidates.push({ seq: Number(row.dataset.seq), offset: rect.top - top });
      if (candidates.length === 3) break;
    }
    return candidates;
  }

  override componentDidUpdate(_previous: PageProps, _state: Record<string, never>, snapshot: PageAnchor[] | null) {
    const log = this.props.log.current;
    if (!log || !snapshot?.length) return;
    const rows = drawn(log);
    const at = snapshot.find(({ seq }) => rows.some((row) => Number(row.dataset.seq) === seq));
    if (!at) return;
    // Correct the remaining displacement only; some browsers already anchor part of it.
    const row = rows.findLast((element) => Number(element.dataset.seq) <= at.seq);
    if (!row) return;
    log.scrollTop += row.getBoundingClientRect().top - log.getBoundingClientRect().top - at.offset;
    this.props.anchored(log, row);
  }

  override render() {
    return this.props.children;
  }
}

function FailedEndState({ info }: { info: TrajectoryInfo }) {
  const failure =
    info.inference?.stop_reason === "error"
      ? `Inference ${info.inference.id} failed`
      : `Run ${info.last_completion?.runId} failed`;
  return (
    <div className="end-state" role="status">
      <p className="end-fact">
        <i className="fail-mark" aria-hidden="true" />
        {failure}
      </p>
      <RetryAgent info={info} />
    </div>
  );
}

function AskedEndState({
  name,
  ask,
  state,
  anchors,
}: {
  name: string;
  ask: NonNullable<ReturnType<typeof activity>["ask"]>;
  state: HostState;
  anchors: DecisionAnchor[];
}) {
  const { kind, id } = ask;
  const linked = kind === "elicitation" ? state.consultations?.find((c) => c.elicitationId === id) : undefined;
  if (anchors.some((a) => (linked ? a.type === "consultation" && a.id === linked.id : a.type === kind && a.id === id)))
    return null;
  return (
    <div className="end-state needs" role="status">
      <p className="end-fact">
        <i className="ask" aria-hidden="true" />
        {name} asked you · {ask.kind} {ask.id} · <When at={ask.at} />
      </p>
      <p>
        <button className="btn primary" onClick={() => openNeeds(`${ask.kind}:${ask.id}`)}>
          Answer
        </button>
      </p>
    </div>
  );
}

function DirectoryError({ info }: { info: TrajectoryInfo }) {
  const live = useContext(Live);
  return (
    <div className="end-state" role="alert">
      <p className="fail-fact">{info.directoryError}</p>
      <p>Retry accepts the current folder at this path, even if it was replaced. Check the mount and contents first.</p>
      <button
        className="btn"
        disabled={!live}
        onClick={() =>
          void api
            .operation("retry_directory", { agent: info.name, id: info.id })
            .catch((error: unknown) => api.showRefusal(String(error)))
        }
      >
        Retry directory
      </button>
    </div>
  );
}

function EndState({
  name,
  state,
  info,
  empty,
  anchors,
  onWrite,
}: {
  name: string;
  state?: HostState | undefined;
  info?: TrajectoryInfo | undefined;
  empty: boolean;
  anchors: DecisionAnchor[];
  onWrite: (text: string) => void;
}) {
  const now = useNow();
  if (!state) return null;
  if (!info) return <p className="end-state">No agent named {name}.</p>;
  if (info.directoryError) return <DirectoryError info={info} />;
  if (info.state === "running") return null;
  const doing = activity(state, info, now);
  if (doing.ask) return <AskedEndState name={name} ask={doing.ask} state={state} anchors={anchors} />;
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
  if (doing.failed) return <FailedEndState info={info} />;
  return <WaitingEndState selecting={Boolean(info.select_wait)} doing={doing} empty={empty} />;
}

function WaitingEndState({
  selecting,
  doing,
  empty,
}: {
  selecting: boolean;
  doing: ReturnType<typeof activity>;
  empty: boolean;
}) {
  if (selecting)
    return (
      <p className="end-state" role="status">
        Waiting for selected events · {doing.detail}
      </p>
    );
  if (empty) return <p className="end-state">No entries yet.</p>;
  if (doing.watcher) return <p className="end-state">Waiting for a line from process {doing.watcher.pgid}</p>;
  return null;
}

function Streaming({
  state,
  name,
  text,
  info,
  partial,
}: {
  state?: HostState | undefined;
  name: string;
  text: string;
  info: TrajectoryInfo | undefined;
  partial: AgentSessionEvent | null;
}) {
  const event = partial?.type === "message_update" && partial.assistantMessageEvent.type;
  const writing = info?.state === "running" && (event === "text_start" || event === "text_delta");
  if (!text && !writing) return null;
  return (
    <article className="entry self streaming">
      <div className="mg">
        <b>now</b>
        <span>writing</span>
      </div>
      <div className="bd">
        <Author state={state} who={name} />
        <Words className="said" text={text} typing={writing} />
      </div>
    </article>
  );
}

export type ChosenEntry = { trajectory: string; id: string; seq: number };

const logClass = (away: number | null) => `doc log${away === null ? " following" : ""}`;

function arrivalsSince(items: Item[], away: number | null) {
  const arrivals: Item[] = [];
  if (away === null) return arrivals;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.entries[0].seq <= away) break;
    if (!fromHuman(item)) arrivals.unshift(item);
  }
  return arrivals;
}
// While reading above the tail, distinguish coordination from messages/work the conversation actually shows.
function compactItems(part: ReturnType<typeof conversationTurns>[number], records: Map<string, CommandRecord>) {
  if (part.kind === "coordination") return part.turns.flatMap((turn) => turn.items);
  const { turn } = part;
  const background = backgroundContext(turn);
  return conversationGaps(conversationTurnWork(turn), background, records).flatMap((piece) =>
    piece.kind === "activity" ? piece.items : [],
  );
}

function arrivalSummary(
  arrivals: Item[],
  projected: ReturnType<typeof conversationTurns>,
  records: Map<string, CommandRecord>,
) {
  const compact = new Set(!arrivals.length ? [] : projected.flatMap((part) => compactItems(part, records)));
  const visible = arrivals.filter((item) => !compact.has(item));
  const coordination = arrivals.length - visible.length;
  return { visible, coordination, first: visible[0] ?? arrivals[0] };
}
function arrivalLabel(visible: number, coordination: number, asking: number) {
  return [
    visible ? `${visible} new` : null,
    coordination ? `${coordination} background ${coordination === 1 ? "update" : "updates"}` : null,
    asking ? `${asking} ${asking === 1 ? "asks" : "ask"} you` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Native Tab would walk from the very first (or last) mounted entry, pages
// away from the reading position. Skip whole off-page branches for this one
// traversal, descending only at the viewport edges. Don't leave them inert:
// selection, find, assistive tech and explicit j/k navigation need the history.
function tabThroughPage(log: HTMLElement) {
  if (mainCovered() || !log.clientHeight) return;
  const position = log.scrollTop;
  const { top, bottom } = log.getBoundingClientRect();
  const skipped: HTMLElement[] = [];
  function placement(el: HTMLElement) {
    const box = el.getBoundingClientRect();
    if (!box.height) return getComputedStyle(el).display === "contents" ? "edge" : "skip";
    if (box.bottom <= top || box.top >= bottom) return "outside";
    // Numbered output is one keyboard stop, not one per line.
    if (el.matches("pre[data-stream]")) return "skip";
    return box.top < top || box.bottom > bottom ? "edge" : "skip";
  }
  function visit(parent: HTMLElement) {
    for (const el of parent.children) {
      if (!(el instanceof HTMLElement) || el.inert) continue;
      const where = placement(el);
      if (where === "edge") visit(el);
      else if (where === "outside" && !el.contains(document.activeElement)) skipped.push(el);
    }
  }
  visit(log);
  for (const el of skipped) el.inert = true;
  function restore(event?: FocusEvent) {
    document.removeEventListener("focus", restore, true);
    clearTimeout(timer);
    for (const el of skipped) el.inert = false;
    // Focusing an entry shouldn't align a multi-page answer to its edge.
    // Let the browser reveal individual controls that are partially clipped.
    if (event?.target instanceof HTMLElement && event.target.matches("article.entry")) log.scrollTop = position;
  }
  // Focus is synchronous unless Tab leaves the document or is cancelled.
  const timer = setTimeout(restore, 0);
  document.addEventListener("focus", restore, true);
}

function focusLanding(log: HTMLElement, head: HTMLElement) {
  if (document.activeElement === log && head.matches("article.entry[tabindex]")) head.focus({ preventScroll: true });
}
// An explicit choice survives scrolling. Reveal it on the first shortcut,
// rather than attaching or forking from an entry the reader can't see.
function entryInView(log: HTMLElement, article: HTMLElement) {
  const box = article.getBoundingClientRect();
  const frame = log.getBoundingClientRect();
  const pin = article.closest(".tool-ledger")?.querySelector(".ledger-pin");
  const top = Math.max(frame.top, pin?.getBoundingClientRect().bottom ?? frame.top);
  return Math.min(frame.bottom, box.bottom) - Math.max(top, box.top) >= Math.min(20, box.height) && box.height > 0;
}
function revealOffscreen(article: HTMLElement) {
  const log = article.closest<HTMLElement>(".log");
  if (!log || entryInView(log, article)) return false;
  article.scrollIntoView({ block: "center" });
  return true;
}
function keyboardArticle(log: HTMLElement) {
  const picked =
    log.querySelector<HTMLElement>("article.entry.has-lines") ?? log.querySelector<HTMLElement>("article.entry.chosen");
  if (picked) return { picked, article: picked };
  const entries = [...log.querySelectorAll<HTMLElement>("article.entry[tabindex]")];
  const visible = (el: HTMLElement) => entryInView(log, el);
  return { picked, article: log.classList.contains("following") ? entries.findLast(visible) : entries.find(visible) };
}
function plainRecordKey(event: globalThis.KeyboardEvent) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !mainCovered();
}
function recordKey(event: globalThis.KeyboardEvent, target: HTMLElement) {
  return (
    event.key.length === 1 &&
    "jkfaswc.".includes(event.key) &&
    plainRecordKey(event) &&
    !sideTabKey(event) &&
    !typing(target) &&
    !target.closest?.("dialog, [popover], .log article.entry[tabindex], .ledger-row, [data-decision-anchor]")
  );
}
const nodeElement = (node: Node | null) => (node instanceof Element ? node : node?.parentElement) ?? null;
function selectedReference(chosen: Selection, article: HTMLElement) {
  const pre = nodeElement(chosen.anchorNode)?.closest<HTMLElement>("pre[data-entry]");
  const [a, b] = [lineOf(chosen.anchorNode), lineOf(chosen.focusNode)];
  const owner = article.dataset.owner!;
  return pre && a && b && pre.contains(b)
    ? lineRef(owner, {
        entry: pre.dataset.entry!,
        stream: pre.dataset.stream ?? "",
        from: Math.min(Number(a.dataset.n), Number(b.dataset.n)),
        to: Math.max(Number(a.dataset.n), Number(b.dataset.n)),
      })
    : `entry:${owner}/${article.dataset.entry}`;
}
type SelectedQuote = Passage & { entry: string; prose: boolean };
function proseSelection(chosen: Selection, article: HTMLElement) {
  const anchor = nodeElement(chosen.anchorNode)?.closest(".said");
  const focus = nodeElement(chosen.focusNode)?.closest(".said");
  return Boolean(anchor && focus && article.contains(anchor) && article.contains(focus));
}
function selectedEntryArticle(chosen: Selection) {
  const a = nodeElement(chosen.anchorNode),
    b = nodeElement(chosen.focusNode);
  if (insideEntryWidget(a) || insideEntryWidget(b)) return;
  const article = a?.closest<HTMLElement>("article.entry[data-entry]");
  return article === b?.closest("article.entry[data-entry]") ? article : undefined;
}
function quoteSelection(log: HTMLElement | null): SelectedQuote | undefined {
  const chosen = getSelection();
  if (!chosen || chosen.isCollapsed || !log?.contains(chosen.anchorNode) || !chosen.toString().trim()) return;
  const article = selectedEntryArticle(chosen);
  if (!article) return;
  const reference = selectedReference(chosen, article);
  return { words: chosen.toString(), reference, entry: article.dataset.entry!, prose: proseSelection(chosen, article) };
}
// Only a committed assistant passage can seed an independent fork. The exact entry remains the cut point.
function selectionMenuPoint(source: HTMLElement, point?: MenuPoint) {
  if (point) return point;
  const rect = getSelection()!.getRangeAt(0).getBoundingClientRect();
  return rect.width ? { x: rect.left, y: rect.bottom } : menuPoint(source);
}
function selectionForkPoint(
  quote: SelectedQuote,
  item: Item | undefined,
  live: boolean,
  archived: boolean,
): ForkPoint | undefined {
  if (!live || archived || !quote.prose || !item || !assistantOf(item)) return;
  const first = item.entries[0];
  return { id: first.entry.id, seq: first.seq, passage: quote };
}
function selectionContextAvailable(info: TrajectoryInfo | undefined, live: boolean) {
  return Boolean(live && info && info.id !== "workspace");
}
function AskForkSelection({
  quote,
  item,
  live,
  archived,
  ask,
}: {
  quote: SelectedQuote;
  item: Item | undefined;
  live: boolean;
  archived: boolean;
  ask: (item: Item, at: ForkPoint) => void;
}) {
  const at = selectionForkPoint(quote, item, live, archived);
  if (!item || !at) return null;
  return (
    <button type="button" onClick={() => ask(item, at)}>
      Side-Thread
    </button>
  );
}
function itemLive(item: Item, partial: AgentSessionEvent | null) {
  return partial?.type === "tool_execution_update" &&
    callsOf(assistantOf(item)).some((call) => call.id === partial.toolCallId)
    ? partial
    : null;
}
function itemCut(item: Item, info: TrajectoryInfo | undefined, name: string) {
  return info?.parent && item.entries.some((e) => e.seq === info.parent_seq)
    ? `${info.parent} until #${info.parent_seq} · ${name} from here`
    : null;
}
function rewindPointFor(info: TrajectoryInfo | undefined, item: Item | undefined) {
  if (!info || info.id === "workspace" || !item) return null;
  const point = rewindPoint(item);
  return point && point.seq > (info.inheritedThrough ?? info.parent_seq ?? -1) ? point : null;
}
function RewindMenuItem({
  point,
  disabled,
  onRewind,
}: {
  point: StoredEntry | null;
  disabled: boolean;
  onRewind: (entry: StoredEntry) => void;
}) {
  const live = useContext(Live);
  return (
    point && (
      <button role="menuitem" disabled={!live || disabled} onClick={() => onRewind(point)}>
        <span>Rewind to here</span>
      </button>
    )
  );
}
function selectionIn(item: Item | undefined, selection: LineSelection | null) {
  return selection && item?.entries.some((e) => e.entry.id === selection.entry) ? selection : null;
}
function itemReference(item: Item, owner: string, selection: LineSelection | null) {
  return selection ? lineRef(owner, selection) : `entry:${owner}/${item.entries[0].entry.id}`;
}
function RecordOrigin({
  state,
  info,
  retired,
}: {
  state: HostState | undefined;
  info: TrajectoryInfo | undefined;
  retired: Retired | undefined;
}) {
  return (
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
      {info && (
        <>
          {" "}
          <When at={info.created_at} />
        </>
      )}
      {retired && (
        <>
          retired <When at={retired.retired_at} />
        </>
      )}
    </span>
  );
}
function ActiveFacts({
  state,
  info,
  name,
  entryCount,
}: {
  state: HostState;
  info: TrajectoryInfo;
  name: string;
  entryCount: number;
}) {
  return (
    <>
      {info.pending > 0 && <span>{info.pending} queued</span>}
      <span>
        <ModelForm name={name} info={info} state={state}>
          <span title={info.model ?? `${state.model} (host default)`}>
            {(info.model ?? state.model).split("/").pop() || "No default model"}
          </span>{" "}
          · effort {info.effort ?? state.defaultEffort}
        </ModelForm>
      </span>
      <Path value={info.cwd} />
      <span>{dollars(info.cost ?? 0)}</span>
      <BudgetForm info={info} state={state} />
      <DeadlineForm target={{ name }} deadline={info.deadline} />
      <AttentivenessControl info={info} />
      <NetworkSharing key={info.id} info={info} />
      <span className="head-extra">{entryCount} entries</span>
    </>
  );
}
function turnClass(inProgress: boolean, open: boolean) {
  return `turn${inProgress ? " working" : ""}${open ? "" : " folded"}`;
}
function turnSummary(
  turn: Turn,
  lastTurn: Turn | undefined,
  working: boolean,
  byCall: Map<string, CommandRecord>,
  now: number,
  summarize = true,
) {
  const final = finalOf(turn);
  const work = turn.items.filter((item) => item !== turn.head && item !== final);
  const inProgress = turn === lastTurn && working;
  const facts = summarize && work.length ? factsOf(work, byCall, now) : null;
  const end = inProgress ? now : Date.parse(turn.items.at(-1)!.entries.at(-1)!.entry.timestamp);
  return { final, work, inProgress, facts, end };
}
function turnAnswers(turn: Turn, open: boolean, byResponse: Map<string, Inference[]>) {
  return open && turn.head
    ? turn.items.flatMap((item) =>
        (byResponse.get(item.entries[0].entry.id) ?? []).map((inference) => ({
          inference,
          response: item.entries[0],
        })),
      )
    : [];
}
function TurnFold({
  head,
  facts,
  open,
  inProgress,
  end,
  onToggle,
}: {
  head: Item;
  facts: ReturnType<typeof factsOf>;
  open: boolean;
  inProgress: boolean;
  end: number;
  onToggle: () => void;
}) {
  return (
    <div className="turn-line">
      <button className="turn-fold" aria-expanded={open} onClick={() => onToggle()}>
        {inProgress && <b>working</b>}
        <span>
          {facts.calls} tool {facts.calls === 1 ? "call" : "calls"}
        </span>
        {facts.failed.length > 0 && <span className="fail-fact">{facts.failed.length} failed</span>}
        <span>{lasted(end - Date.parse(head.entries[0].entry.timestamp))}</span>
      </button>
    </div>
  );
}
function RecordFocus({
  state,
  info,
  name,
}: {
  state: HostState | undefined;
  info: TrajectoryInfo | undefined;
  name: string;
}) {
  const focus = info && state && focusOf(state, name);
  return focus ? (
    <span>
      task{" "}
      <button className="link" onClick={() => go(paths.task(focus.id))}>
        {focus.title}
      </button>
    </span>
  ) : null;
}
// Keep the identifying end of a long agent name visible when the chat is narrow.
function RecordName({ name }: { name: string }) {
  const letters = Array.from(name);
  if (letters.length < 7) return name;
  return (
    <span className="record-name">
      <span>{letters.slice(0, -3).join("")}</span>
      <span>{letters.slice(-3).join("")}</span>
    </span>
  );
}
function ManageAgent({ state, info, needs }: { state: HostState; info: TrajectoryInfo; needs: Need[] }) {
  const id = useId();
  const live = useContext(Live);
  const tiers = useTiers(state, needs);
  const archived = tiers && isArchived(tiers, info);
  const archiveReason = manualArchiveBlockReason(state, info, new Set());
  const retireReason = !live ? "The host is disconnected." : retireBlockReason(state, info);
  const close = () => document.getElementById(id)?.hidePopover();
  return (
    <>
      <h1 aria-label={info.name}>
        <button
          className="manage-agent"
          popoverTarget={id}
          aria-label={`Manage agent ${info.name}`}
          title={`Manage agent · ${info.name}`}
        >
          <RecordName name={info.name} />
        </button>
      </h1>
      <div popover="auto" className="manage-agent-menu" id={id}>
        {archived ? (
          <button onClick={() => (close(), notDone(info.id))}>Restore</button>
        ) : (
          <button aria-disabled={Boolean(archiveReason)} onClick={() => (close(), archiveAgent(state, info.name))}>
            Leave {archiveReason && <small>{archiveReason}</small>}
          </button>
        )}
        <button
          aria-disabled={Boolean(retireReason)}
          onClick={() => {
            close();
            if (retireReason) return api.showRefusal(retireReason);
            void retireAgent(state, info);
          }}
        >
          Retire {retireReason && <small>{retireReason}</small>}
        </button>
      </div>
    </>
  );
}
function recordStatus(state: HostState | undefined, info: TrajectoryInfo | undefined, connected: boolean) {
  if (connected && state && info) return activity(state, info, Date.now());
  return { word: connected ? "retired" : "last known", ring: null, needs: false, failed: false };
}
// Escape is a last resort. Find and full screen can be open without owning focus.
function chatEscapeBlocked() {
  return (
    pane ||
    networkSplit ||
    pickedLines.clear ||
    document.fullscreenElement ||
    document.querySelector(
      '.downbar, .record-find:not([hidden]), .chat-fullscreen[aria-expanded="true"], .composer[data-expanded="true"]',
    )
  );
}
function orbitShortcut(e: KeyboardEvent) {
  if (e.key !== "o" && e.key !== "Escape") return false;
  if (e.isComposing || e.keyCode === 229 || e.repeat || !plainRecordKey(e) || outside(e)) return false;
  return e.key === "o" || (!e.shiftKey && !chatEscapeBlocked());
}
function useRevealOrbit(info: TrajectoryInfo | undefined) {
  const id = info && !info.sideThread && info.id !== "workspace" ? info.id : undefined;
  useEffect(() => {
    if (!id) return;
    function key(e: KeyboardEvent) {
      if (!orbitShortcut(e)) return;
      const el = e.target as HTMLElement;
      if (el !== document.body && el.id !== "main" && !el.closest(".record-view")) return;
      if (el.closest(".inline-view, [role=slider], [role=grid]")) return;
      e.preventDefault();
      changeDepth(paths.nucleus(id));
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [id]);
  return id;
}
// Track the entry in the header, not the entire transcript: crossing a row
// should move the caret without repainting hundreds of entries.
function readingIndex(turns: Turn[], seq: number | null) {
  return Math.max(0, seq === null ? turns.length - 1 : turns.findLastIndex((turn) => turn.key <= seq));
}
function readingEntry(chapter: Turn | undefined, readingKey: number | null) {
  return (
    readingKey === null ? chapter?.items.at(-1) : chapter?.items.findLast((item) => item.entries[0].seq <= readingKey)
  )?.entries[0];
}

function RecordHeader({
  hasNewer,
  replyBelow,
  first,
  state,
  info,
  name,
  retired,
  entries,
  needs,
  turns,
  byCall,
  ownerAt,
  cursor,
  toTurn,
  previousTurn,
  coordination,
  width,
  jumpToHit,
  panel,
}: {
  hasNewer: boolean;
  replyBelow: boolean;
  first: number;
  state: HostState | undefined;
  info: TrajectoryInfo | undefined;
  name: string;
  retired: Retired | undefined;
  entries: StoredEntry[];
  needs: Need[];
  turns: Turn[];
  byCall: Map<string, CommandRecord>;
  ownerAt: (seq: number) => string;
  cursor: Ref<(seq: number | null) => void>;
  toTurn: (index: number, at?: StoredEntry) => void;
  previousTurn: () => void;
  coordination: Map<number, BackgroundSection>;
  width: ReturnType<typeof useChatWidth>;
  jumpToHit: (hit: RecordHit, replace: boolean) => void;
  panel: string | null;
}) {
  const connected = useContext(Live);
  const [readingKey, setReading] = useState<number | null>(null);
  useImperativeHandle(cursor, () => setReading, []);
  const reading = readingIndex(turns, readingKey);
  const [previewKey, setPreviewKey] = useState<number | undefined>();
  const preview = previewKey === undefined ? -1 : turns.findLastIndex((turn) => turn.key <= previewKey);
  const status = recordStatus(state, info, connected);
  const orbit = useRevealOrbit(info);
  const hasFacts = info ?? retired;
  const fallbackId = useId();
  const facts = info ? agentSettingsId(info) : fallbackId;
  const at = readingEntry(turns[reading], readingKey);
  const partialHistory = first > 0 || hasNewer;
  const mobile = useMobileHeader();
  const mark = state && (
    <Mark state={state} name={name} id={retired?.id} size="lg" ring={status.ring} needs={status.needs} />
  );
  function drawTitle() {
    return (
      <div className="titles">
        {state && info ? (
          <ManageAgent state={state} info={info} needs={needs} />
        ) : (
          <h1 title={name}>
            <RecordName name={name} />
          </h1>
        )}
        {hasFacts && (
          <span className="head-state" data-failed={status.failed} data-needs={status.needs}>
            {status.word.charAt(0).toUpperCase() + status.word.slice(1)}
          </span>
        )}
        <TurnScore
          partial={partialHistory}
          mark={<Mark state={state} name={name} id={retired?.id} size="sm" />}
          turns={turns}
          records={byCall}
          reading={readingKey}
          preview={previewKey}
          onPreview={setPreviewKey}
          onSeek={toTurn}
        />
      </div>
    );
  }
  function drawJumps() {
    if (!orbit && !at) return null;
    return (
      <div className="record-jumps">
        {orbit && (
          <button
            type="button"
            className="record-orbit"
            title={`Reveal ${name} in Nucleus · O`}
            aria-label={`Nucleus · Reveal ${name}`}
            aria-keyshortcuts="o"
            onClick={() => changeDepth(paths.nucleus(orbit))}
          >
            <Icon name="orbit" />
            <span>Nucleus</span>
          </button>
        )}
        {at && <TimeJump at={at} name={ownerAt(at.seq)} />}
      </div>
    );
  }
  function drawToolbar() {
    const scope = findScope(retired, info);
    return (
      <div className="record-toolbar">
        <ChatWidth {...width} />
        <RecordFind entries={entries} trajectory={scope} onJump={jumpToHit} />
        <DecisionHistory state={state} requesterId={scope} />
        <TurnBar
          replyBelow={replyBelow}
          partial={partialHistory}
          first={first}
          name={retired?.id ?? name}
          scope={scope}
          turns={turns}
          preview={preview}
          reading={reading}
          toTurn={toTurn}
          previousTurn={previousTurn}
          coordination={coordination}
        />
        <ChatFullscreen key={`${mainCovered()}:${panel}`} />
      </div>
    );
  }
  function drawHead() {
    return (
      <header className="viewhead record-head">
        {mobile ? (
          <MobileRecordTitle name={name} subtitle={info?.cwd.split("/").at(-1) || status.word} mark={mark} />
        ) : (
          <>
            {mark}
            {drawTitle()}
          </>
        )}
        <div className="actions">
          {!mobile && drawJumps()}
          {hasFacts && (
            <button
              className="btn head-more"
              popoverTarget={facts}
              aria-label="Record details"
              title={info ? "Record details & agent settings" : "Record details"}
            >
              ⋯
            </button>
          )}
        </div>
        {hasFacts && (
          <RecordHeaderFacts
            state={state}
            info={info}
            name={name}
            entryCount={entries.length}
            retired={retired}
            id={facts}
          >
            {mobile && (
              <>
                {drawTitle()}
                {drawJumps()}
              </>
            )}
          </RecordHeaderFacts>
        )}
      </header>
    );
  }
  return (
    <>
      {drawHead()}
      {drawToolbar()}
    </>
  );
}
function RecordHeaderFacts({
  children,
  state,
  info,
  name,
  retired,
  entryCount,
  id,
}: {
  children: ReactNode;
  state: HostState | undefined;
  info: TrajectoryInfo | undefined;
  name: string;
  retired: Retired | undefined;
  entryCount: number;
  id: string;
}) {
  const active = state && info;
  const live = useContext(Live);
  return (
    <div
      popover="auto"
      id={id}
      className="fact-line head-facts"
      aria-label={`Record details for ${name}`}
      role="dialog"
      tabIndex={-1}
      onToggle={({ currentTarget, newState }) => {
        if (newState !== "open" || currentTarget.contains(document.activeElement)) return;
        currentTarget.scrollTop = 0;
        (currentTarget.querySelector<HTMLElement>(".model-fact:enabled") ?? currentTarget).focus({
          preventScroll: true,
        });
      }}
    >
      {children}
      {info && session()?.person.role === "owner" && (
        <button
          className="btn stop"
          aria-label={`Stop ${name}`}
          disabled={!live}
          data-tip={state ? stops(state, name) : undefined}
          onClick={() => api.stopTrajectory(name)}
        >
          <span>
            Stop <span className="stop-name">{name}</span>
          </span>{" "}
          <Kbd of={KEYS.anywhere.stop} />
        </button>
      )}
      {active && <ActiveFacts state={state} info={info} name={name} entryCount={entryCount} />}
      <span className={active ? "head-extra" : undefined}>
        <RecordOrigin state={state} info={info} retired={retired} />
      </span>
      <RecordFocus state={state} info={info} name={name} />
      {active && <FocusViews state={state} name={name} />}
    </div>
  );
}
function conversationHead(turn: Turn) {
  return backgroundHead(turn.head) ? turn.items.find(conversationalHuman) : turn.head;
}
type BackgroundSection = { count: number; label: string };
function TurnName({ turn, grouped }: { turn: Turn; grouped: BackgroundSection | undefined }) {
  if (grouped)
    return (
      <span>
        {grouped.label} · {grouped.count} {grouped.count === 1 ? "turn" : "turns"}
      </span>
    );
  const head = conversationHead(turn);
  if (!head) return <span>{turn.head ? backgroundLabel(backgroundKind([turn.head])) : "Earlier activity"}</span>;
  return (
    <>
      <b>
        {fromHuman(head)
          ? humanAuthor((head.entries[0].entry as any).details)
          : ((head.entries[0].entry as any).details?.sender ?? "host")}
      </b>
      <span className={fromHuman(head) ? "turn-words" : "turn-fact"}>{entryLine(head.entries[0])}</span>
      {!networkSender(head.entries[0].entry) &&
        splitRefs(headText(head)).refs.map((ref) => <RefName key={ref} value={ref} />)}
    </>
  );
}
function TurnBar({
  replyBelow,
  partial,
  name,
  scope,
  first,
  turns,
  reading,
  preview,
  toTurn,
  previousTurn,
  coordination,
}: {
  replyBelow: boolean;
  turns: Turn[];
  reading: number;
  preview: number;
  toTurn: (index: number) => void;
  previousTurn: () => void;
  coordination: Map<number, BackgroundSection>;
  name: string;
  scope: string | undefined;
  first: number;
  partial: boolean;
}) {
  const index = preview < 0 ? reading : preview;
  const current = turns[index];
  if (!current) return null;
  const next =
    reading + 1 < turns.length
      ? { label: "Next turn", text: "Next" }
      : replyBelow
        ? { label: "End of reply", text: "End of reply" }
        : { label: "End of record", text: "End" };
  const prior = coordination.has(current.key)
    ? turns.slice(0, index).findLast((t) => t.head && conversationalHuman(t.head))
    : undefined;
  return (
    <nav className="turn-bar" aria-label="Turns">
      <Contents
        partial={partial}
        first={first}
        name={name}
        scope={scope}
        turns={turns}
        reading={reading}
        position={index}
        seek={toTurn}
      />
      <button className="turn-name" onClick={() => toTurn(reading)}>
        {preview >= 0 && <time>{clock(current.items[0]!.entries[0].entry.timestamp)}</time>}
        {prior?.head ? (
          <>
            <span className="turn-words">{entryLine(prior.head.entries[0])}</span>
            <span className="turn-followup">{coordination.get(current.key)?.label}</span>
          </>
        ) : (
          <TurnName turn={current} grouped={coordination.get(current.key)} />
        )}
      </button>
      <button className="turn-step" title="Previous turn · [" aria-label="Previous turn" onClick={previousTurn}>
        <span className="turn-step-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.4" fill="none">
            <path d="m4 10 4-4 4 4" />
          </svg>
        </span>
        <span className="turn-step-label">Previous</span> <Kbd of={KEYS.record.previous} />
      </button>
      <button
        className="turn-step"
        title={`${next.label} · ]`}
        aria-label={next.label}
        onClick={() => toTurn(reading + 1)}
      >
        <span className="turn-step-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.4" fill="none">
            <path d="m4 6 4 4 4-4" />
          </svg>
        </span>
        <span className="turn-step-label">{next.text}</span> <Kbd of={KEYS.record.next} />
      </button>
    </nav>
  );
}

function conversationNavigation(projected: ReturnType<typeof conversationTurns>) {
  const coordination = new Map<number, BackgroundSection>();
  const navigation = projected.map((part) => {
    if (part.kind === "turn") return part.turn;
    const items = part.turns.flatMap((turn) => turn.items);
    coordination.set(part.key, {
      count: part.turns.length,
      label: backgroundLabel(backgroundKind(items)),
    });
    return { ...part.turns[0]!, items };
  });
  // A person can interject while an agent keeps working for hours. Give each
  // message a chapter in the reader, without inventing a run boundary, folding
  // the current work, or changing reply attribution in the underlying record.
  const chapters: Turn[] = [];
  for (const turn of navigation) {
    let start = 0;
    for (let i = 1; i <= turn.items.length; i++) {
      if (i !== turn.items.length && !conversationalHuman(turn.items[i]!)) continue;
      if (!start && i === turn.items.length) chapters.push(turn);
      else {
        const first = turn.items[start]!;
        chapters.push({
          key: first.entries[0].seq,
          head: start ? first : turn.head,
          items: turn.items.slice(start, i),
        });
      }
      start = i;
    }
  }
  return { navigation: chapters, coordination };
}

function settledRecord(state: HostState | undefined, info: TrajectoryInfo | undefined) {
  if (!state || !info || info.pending || info.interrupted || info.directoryError) return false;
  if (info.last_completion && info.last_completion.outcome !== "success") return false;
  const doing = activity(state, info, Date.now());
  return doing.ring === "settled" && !doing.failed;
}

// Only a mounted answer qualifies, never a folded row near its sequence.
function openingAnswer(log: HTMLElement, turn: Turn | undefined) {
  if (!turn || !log.clientHeight) return null;
  const reply = finalOf(turn);
  if (!reply) return null;
  const message = assistantOf(reply);
  if (message.stopReason !== "stop" || message.errorMessage || !wordsOf(message)) return null;
  const seq = reply.entries[0].seq;
  const row = log.querySelector<HTMLElement>(`article.entry.self[data-seq="${seq}"]:not([data-discarded])`);
  if (!row || row.offsetHeight <= log.clientHeight) return null;
  return { row, seq };
}

// The same End shortcut still goes to the tail. Give it a visible label only
// while there really is more of the answer, not just bottom padding.
function useReplyBelow(
  logRef: { current: HTMLElement | null },
  seq: number | null,
  span: ReturnType<typeof turnWindow>,
  folds: Record<string, boolean>,
) {
  const [below, setBelow] = useState(false);
  // A prepend can join the turn to its question, remounting the same seq.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || seq === null) return;
    const row = log.querySelector<HTMLElement>(`article.entry.self[data-seq="${seq}"]`);
    if (!row) return setBelow(false);
    const measure = () => setBelow(row.getBoundingClientRect().bottom > log.getBoundingClientRect().bottom + 1);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(row);
    resize.observe(log);
    log.addEventListener("scroll", measure);
    return () => {
      resize.disconnect();
      log.removeEventListener("scroll", measure);
    };
  }, [seq, span, folds]);
  return seq !== null && below;
}

function recordIdentity(name: string, retired: Retired | undefined, state: HostState | undefined) {
  const info = retired ? undefined : state?.trajectories.find((t) => t.name === name);
  const key = retired?.id ?? name;
  return { info, key, identity: info?.id ?? key };
}

// A detour to Codebase or another agent unmounts the record. Remember only
// coordinates and filters in this document, never entry bodies or DOM nodes.
function freshInspection() {
  return {
    rows: new Set<string>(),
    filters: new Map<string, LedgerFilter>(),
    chosen: null as { first: number; last: ChosenEntry } | null,
    selection: null as LineSelection | null,
  };
}
const inspections = new Map<string, ReturnType<typeof freshInspection>>();
function useInspection(identity: string, linked: boolean, onChoose: (entry: ChosenEntry | null) => void) {
  const inspection = useMemo(() => {
    const prior = inspections.get(identity);
    if (!prior) return freshInspection();
    if (!linked) return prior;
    return { ...freshInspection(), rows: new Set(prior.rows), filters: new Map(prior.filters) };
  }, [identity, linked]);
  const [current, setCurrent] = useState(inspection);
  const [chosen, setChosen] = useState(inspection.chosen);
  const [selection, select] = useState(inspection.selection);
  if (inspection !== current) {
    setCurrent(inspection);
    setChosen(inspection.chosen);
    select(inspection.selection);
  }
  useLayoutEffect(() => {
    if (linked) return;
    inspections.delete(identity);
    inspections.set(identity, inspection);
    if (inspections.size > 24) inspections.delete(inspections.keys().next().value!);
  }, [identity, inspection, linked]);
  useLayoutEffect(() => {
    inspection.chosen = chosen;
    inspection.selection = selection;
  }, [inspection, chosen, selection]);
  useLayoutEffect(() => onChoose(chosen?.last ?? null), [chosen, onChoose]);
  return { inspection, chosen: chosen?.first, setChosen, selection, select };
}

export function TrajectoryView({
  name,
  retired,
  state,
  partial,
  needs,
  highlight,
  panel,
  onChoose,
  onWrite,
  onQuote,
}: {
  name: string;
  // A retired agent's record, read by its id: its name may have a new holder.
  retired?: { id: string; retired_at: string };
  state?: HostState | undefined;
  partial: AgentSessionEvent | null;
  needs: Need[];
  highlight: string | null;
  panel: string | null;
  onChoose: (entry: ChosenEntry | null) => void;
  onWrite: (text: string) => void;
  onQuote: (words: string, reference: string) => void;
}) {
  const { pick } = useContext(Workspace);
  const live = useContext(Live);
  const now = useNow();
  const { info, key, identity } = recordIdentity(name, retired, state);
  const selectionLive = selectionContextAvailable(info, live);
  const {
    entries,
    older,
    loadingOlder,
    olderFailed,
    newer,
    jumpToLatest,
    openingFailed,
    retryOpening,
    newerFailed,
    windowReady,
    preview,
    since,
    inferences,
    calls,
    records,
    stackEdits,
    refresh,
  } = useRecordData(name, key, highlight, retired, info);
  const [rewinding, setRewinding] = useState(false);
  // The confirmation dialog can outlive this record or a connection. Even a
  // reconnect to the same agent requires a fresh confirmation.
  const rewindSession = useRef(0);
  useLayoutEffect(() => {
    return () => {
      rewindSession.current++;
    };
  }, [live, info?.id, name]);
  const rewinds = useMemo(
    () =>
      stackEdits.flatMap((version) => {
        const cut = rewindCut(version);
        return cut === null ? [] : [{ cut, end: version.base_seq }];
      }),
    [stackEdits],
  );
  const [forkAt, setForkAt] = useState<ForkPoint | null>(null);
  const [sendRef, setSendRef] = useState<string | null>(null);
  const { inspection, chosen, setChosen, selection, select } = useInspection(
    JSON.stringify([paneSlot(), identity]),
    Boolean(highlight),
    onChoose,
  );
  const [center, setCenter] = useState<number | null>(null);
  const [away, setAway] = useState<number | null>(null);
  const readingKey = useRef<number | null>(null);
  const cursor = useRef<((seq: number | null) => void) | null>(null);
  function setReading(seq: number | null) {
    readingKey.current = seq;
    cursor.current?.(seq);
  }
  const { wide, toggle } = useChatWidth();
  const [findJump, setFindJump] = useState<{ hit: RecordHit } | null>(null);
  function jumpToHit(hit: RecordHit, replace: boolean) {
    setFindJump({ hit });
    go(paths.trajectory(key, hit.entry, hitLine(hit)), replace);
  }
  const projectionPlace = useRef<Place | null>(null);
  const [menu, setMenu] = useState<{ item: Item; owner: string } | null>(null);
  const [quote, setQuote] = useState<SelectedQuote | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const quoteRef = useRef<HTMLDivElement>(null);
  const textMenu = useEvidenceMenu();
  const annotate = useAnnotation();
  const follow = useRef(true);
  const placed = useRef(false);
  const where = useRef<Place | null>(null);
  const frame = useRef(0);
  const pagePin = useRef<{ row: HTMLElement; offset: number; top: number } | null>(null);
  const lastTop = useRef(0);
  const lastEnd = useRef(0);
  const scrollInputUntil = useRef(0);
  const noteScrollInput = () => {
    scrollInputUntil.current = performance.now() + 200;
  };
  const rememberScroll = (log: HTMLElement) => {
    lastTop.current = log.scrollTop;
    lastEnd.current = scrollEnd(log);
  };
  // Remember our own scrolls immediately, rather than waiting for a queued scroll event.
  const followEnd = (log: HTMLDivElement) => {
    log.scrollTop = log.scrollHeight;
    rememberScroll(log);
  };
  const resumeFollowing = (log: HTMLDivElement) => {
    sought.current = null;
    follow.current = true;
    setCenter(null);
    setAway(null);
    followEnd(log);
    saveReading(log);
  };
  // Replacing a streaming preview can temporarily clamp scrollTop before the final layout is measured.
  // Trust upward motion during reflow only with recent input. With stable geometry also respect navigation
  // and scrollbar jumps, which don't necessarily deliver a wheel or key event to the log.
  const readingUp = (log: HTMLDivElement, end: number) => {
    const up = Math.min(lastTop.current, end) - log.scrollTop;
    if (performance.now() < scrollInputUntil.current) return up > 1;
    return end === lastEnd.current && up >= 8;
  };
  const pinIfFollowing = (log: HTMLDivElement) => {
    if (follow.current && !readingUp(log, scrollEnd(log))) followEnd(log);
  };
  const toHighlight = useRef<string | null>(highlight);
  const lastSeq = useRef(-1);
  const { line } = useRoute();
  const arriving = useRef<LineSelection | null>(null);

  const anchors = useDecisionAnchors(key, findScope(retired, info), entries, state);
  const { setup, items, turns, commands, byCall, byLeaf, itemOf, sawAt, byResponse, answered } = useRecordIndex(
    entries,
    inferences,
    records,
    anchors,
  );
  const projected = useMemo(() => conversationTurns(turns, byCall), [turns, byCall]);
  const span = useMemo(() => turnWindow(projected, center, entries), [projected, center, entries]);
  const { navigation, coordination } = useMemo(() => conversationNavigation(projected), [projected]);
  const turnIndex = useMemo(() => new Map(turns.map((turn, index) => [turn.key, index])), [turns]);
  // Streaming text, cursor motion and roster updates should not reclassify
  // the entire transcript, or replace the item lists under each disclosure.
  const gaps = useMemo(() => {
    const index = new Map<Turn, ConversationGapPart[]>();
    for (const part of span.parts) {
      if (part.kind !== "turn") continue;
      const { turn } = part;
      index.set(turn, conversationGaps(conversationTurnWork(turn), backgroundContext(turn), byCall));
    }
    return index;
  }, [span, byCall]);
  const sought = useRef<{ key: number; top: number } | null>(null);

  const { forks, openStack, streaming, people, ownerAt, edits } = useRecordContext(
    name,
    state,
    info,
    panel,
    partial,
    inferences,
    entries,
    stackEdits,
  );
  const { newFrom, newCount, highlightItem, working, lastTurn, isOpen, fold, folds, setFolds } = useRecordFolds(
    name,
    items,
    entries,
    turns,
    itemOf,
    since,
    highlight,
    info,
    partial,
    !newer,
  );
  function changeWidth() {
    const log = logRef.current;
    const top = log && !follow.current && firstVisible(log);
    if (top)
      projectionPlace.current = {
        seq: Number(top.element.dataset.seq),
        offset: top.element.getBoundingClientRect().top - top.top,
        follow: false,
      };
    toggle();
  }
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || !projectionPlace.current) return;
    const summary = log.querySelector<HTMLElement>(
      `article.activity-summary[data-activity="${projectionPlace.current.seq}"]`,
    );
    if (summary)
      log.scrollTop +=
        summary.getBoundingClientRect().top - log.getBoundingClientRect().top - projectionPlace.current.offset;
    else placeAt(log, projectionPlace.current);
    projectionPlace.current = null;
    rememberScroll(log);
    saveReading(log);
  }, [wide, folds]);
  function choose(item: Item | null) {
    const last = item?.entries.at(-1);
    setChosen(
      item && last
        ? { first: item.entries[0].seq, last: { trajectory: name, id: last.entry.id, seq: last.seq } }
        : null,
    );
  }
  // A form for one entry opens beside it: the record first brings the entry into view and gives it focus, so the
  // form never floats away from it and Escape returns there.
  function float(id: string, item: Item) {
    nextPaneFrame(() => {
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
      // If the anchored layer needs more room below its source, bring the source up rather than flipping the
      // form above the entry. The browser still uses its fallback for entries too near the end to scroll further.
      const box = layer.getBoundingClientRect();
      const overflow = margin.getBoundingClientRect().top + box.height + 16 - innerHeight;
      if (overflow > 0) {
        follow.current = false;
        setAway(lastSeq.current);
        log.scrollTop += overflow;
      }
    });
  }
  function codebaseActions(item: Item | undefined, clear: () => void) {
    if (!item || !pane?.paired) return [];
    const first = item.entries[0];
    const owner = ownerAt(first.seq);
    const id = retired?.id ?? state?.trajectories.find((t) => t.name === owner)?.id ?? owner;
    return [
      {
        label: "Attach message to Codebase",
        run: () => {
          clear();
          if (!pane?.paired || !pane.attachToCodebase(`entry:${id}/${first.entry.id}`))
            api.showRefusal("Could not attach this message to the Codebase draft.");
        },
      },
    ];
  }
  function openSelectionMenu(source: HTMLElement, point?: MenuPoint) {
    const quote = quoteSelection(source);
    if (!quote || (point && !selectionContainsPoint(point))) return false;
    const at = selectionMenuPoint(source, point);
    const clear = () => {
      getSelection()?.removeAllRanges();
      setQuote(null);
    };
    const actions = [
      {
        label: "Quote",
        run: () => {
          clear();
          onQuote(quote.words, quote.reference);
        },
      },
      {
        label: "Attach",
        run: () => {
          clear();
          pick(quote.reference);
        },
      },
    ];
    const item = itemOf.get(quote.entry);
    actions.push(...codebaseActions(item, clear));
    const forkPoint = selectionForkPoint(quote, item, selectionLive, Boolean(retired));
    if (item && forkPoint)
      actions.push({
        label: "Side-Thread",
        run: () => {
          clear();
          act.fork(item, forkPoint);
        },
      });
    if (annotate)
      actions.push({
        label: "Comment",
        run: () => {
          clear();
          annotate({ reference: quote.reference, label: `${name} · selection`, quote: quote.words });
        },
      });
    actions.push({
      label: "Copy text",
      run: () => copyEvidence(quote.words),
    });
    if (quoteRef.current?.matches(":popover-open")) quoteRef.current.hidePopover();
    setQuote(null);
    textMenu.open(source, at, "Selected text", actions, true);
    return true;
  }
  const latest = useRef({ choose, entries, pick, ownerAt, float, openSelectionMenu });
  latest.current = { choose, entries, pick, ownerAt, float, openSelectionMenu };
  const act = useMemo<Acts>(
    () => ({
      choose: (item) => latest.current.choose(item),
      select,
      fork: (item, at) => {
        setForkAt(at);
        latest.current.float(at.passage ? "side-thread-form" : "fork-form", item);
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
      selectionMenu: (source, point) => latest.current.openSelectionMenu(source, point),
      more: (item, button, point) => {
        getSelection()?.removeAllRanges();
        setQuote(null);
        // Mount the actions before moving focus. A later frame could target another tab.
        flushSync(() => setMenu({ item, owner: latest.current.ownerAt(item.entries[0].seq) }));
        const menu = menuRef.current;
        if (!menu || !button.isConnected) return;
        document.querySelector(".more[aria-expanded]")?.removeAttribute("aria-expanded");
        button.setAttribute("aria-expanded", "true");
        showMenu(menu, button, point);
        menu.scrollTop = 0;
        menuItems(menu)[0]?.focus({ preventScroll: true });
      },
    }),
    [],
  );

  // Inspecting a deep link is a detour. Back restores the original reading
  // place, not the last excerpt inspected via a link.
  const linked = useRef(Boolean(highlight));
  useLayoutEffect(() => {
    if (linked.current && !highlight) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      placed.current = false;
      where.current = null;
      setFindJump(null);
      const saved = savedPlace(key);
      setCenter(saved && !saved.follow ? saved.seq : null);
      arriving.current = null;
    }
    linked.current = Boolean(highlight);
  }, [highlight]);
  useLayoutEffect(() => {
    pagePin.current = null;
  }, [wide, folds, highlight, windowReady]);
  const [openedAnswer, setOpenedAnswer] = useState<number | null>(null);
  function currentAnswer() {
    if (away === null || highlight || working || span.later || newer) return null;
    return openedAnswer === entries.at(-1)?.seq ? openedAnswer : null;
  }
  const replyBelow = useReplyBelow(logRef, currentAnswer(), span, folds);
  function openLongAnswer(log: HTMLDivElement) {
    if (working || newer || span.later) return false;
    if (!retired && !settledRecord(state, info)) return false;
    const answer = openingAnswer(log, lastTurn);
    if (!answer) return false;
    const { row, seq } = answer;
    const divider = row.previousElementSibling;
    const start = divider?.matches(".new-since") ? divider : row;
    // At fractional seams, keep the divider intact but the preceding row out of the saved place.
    const shift = start.getBoundingClientRect().top - log.getBoundingClientRect().top;
    log.scrollTop += start === row ? Math.ceil(shift) : Math.floor(shift);
    follow.current = false;
    setCenter(seq);
    setAway(lastSeq.current);
    setOpenedAnswer(seq);
    anchored(log, row);
    return true;
  }
  function openAboveTail(log: HTMLDivElement) {
    // A saved follow=true is a choice too (including an explicit End jump).
    const saved = savedPlace(key);
    if (!saved) return openLongAnswer(log);
    if (saved.follow || saved.seq > entries.at(-1)!.seq || !placeAt(log, saved)) return false;
    follow.current = false;
    rememberScroll(log);
    setAway(lastSeq.current);
    saveReading(log);
    return true;
  }
  // A link or saved place wins. Only cold, settled long replies start above the tail.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || placed.current || !windowReady || since === undefined || !items.length || highlight) return;
    placed.current = true;
    // What the record holds now is not new, however much of it the window has read.
    lastSeq.current = Math.max(entries.at(-1)!.seq, info?.last_seq ?? -1);
    if (!openAboveTail(log)) resumeFollowing(log);
  }, [items.length, since, windowReady, highlight]);
  function highlightedArticle(log: HTMLElement, id: string | null) {
    if (!id) return;
    if (setup.some((row) => row.entry.id === id)) return log.querySelector<HTMLElement>("article.entry.setup");
    const item = itemOf.get(id);
    return item && log.querySelector<HTMLElement>(`article.entry[data-seq="${item.entries[0].seq}"]`);
  }
  // A link to an entry opens its turn and group, then puts the entry under the header once.
  useLayoutEffect(() => {
    toHighlight.current = highlight;
  }, [highlight, findJump]);
  // Reveal only the path to an explicit link or search hit, never unrelated work.
  useLayoutEffect(() => {
    if (!toHighlight.current) return;
    if (highlightItem) {
      setCenter(highlightItem.entries[0].seq);
      setSeek({ entry: highlightItem.entries[0], viaLink: true });
    } else if (highlight && setup.some((row) => row.entry.id === highlight)) setCenter(0);
  }, [highlight, findJump, Boolean(highlightItem), setup.length]);
  useLayoutEffect(() => {
    const log = logRef.current;
    const element = log && highlightedArticle(log, toHighlight.current);
    if (!log || !element || since === undefined) return;
    toHighlight.current = null;
    placed.current = true;
    lastSeq.current = Math.max(lastSeq.current, info?.last_seq ?? -1, entries.at(-1)?.seq ?? -1);
    follow.current = false;
    setAway(lastSeq.current);
    element.scrollIntoView({ block: "start" });
    rememberScroll(log);
    saveReading(log);
  });
  useEffect(() => {
    pickedLines.clear = selection ? () => select(null) : null;
    return () => void (pickedLines.clear = null);
  }, [selection]);
  // A link to an output line picks it; once it is drawn it comes into view and fades from a tint, once.
  useEffect(() => {
    const [, stream = "", from, to = from] = /^(?:(stdout|stderr):)?(\d+)(?:-(\d+))?$/.exec(line ?? "") ?? [];
    if (!highlight || !from) {
      if (highlight) {
        arriving.current = null;
        select(null);
      }
      return;
    }
    arriving.current = { entry: highlight, stream, from: Number(from), to: Number(to) };
    select(arriving.current);
  }, [highlight, line, findJump]);
  useEffect(() => {
    const at = arriving.current;
    const pre =
      at &&
      logRef.current?.querySelector<HTMLElement>(
        `pre[data-entry="${at.entry}"][data-stream="${at.stream}"]:not(.measure)`,
      );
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
    if (!fresh.some(myMessage)) return;
    resumeFollowing(logRef.current!);
  }, [entries]);
  // Pin after every React commit while following, including streaming text updates.
  // ResizeObserver also handles delayed layout (fonts, rendered Markdown, images).
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || !placed.current) return;
    // A scroll to the old bottom may still be queued when the next chunk arrives.
    if (follow.current) pinIfFollowing(log);
    else if (!span.later && !newer && movedToOldEnd(log.scrollTop, lastTop.current, lastEnd.current))
      resumeFollowing(log);
    else lastEnd.current = scrollEnd(log);
  });
  // At the end the record follows what is written; above it nothing moves. When the log's width changes (the side
  // panel, the window), the item at the top stays where it was.
  useEffect(() => {
    const log = logRef.current!;
    const grow = new ResizeObserver(() => {
      if (!placed.current) return;
      if (follow.current) return pinIfFollowing(log);
      // Older Markdown and images may settle after commit. Stop correcting as soon
      // as the reader moves, even if the scroll event hasn't arrived yet.
      const pin = pagePin.current;
      if (!pin || !pin.row.isConnected || pin.top !== log.scrollTop) return;
      const shift = pin.row.getBoundingClientRect().top - log.getBoundingClientRect().top - pin.offset;
      if (Math.abs(shift) < 1) return;
      log.scrollTop += shift;
      anchored(log, pin.row);
    });
    let width = log.clientWidth,
      height = log.clientHeight;
    const resize = new ResizeObserver(() => {
      const reflow = log.clientWidth !== width;
      if (!reflow && log.clientHeight === height) return;
      width = log.clientWidth;
      height = log.clientHeight;
      if (follow.current) pinIfFollowing(log);
      else if (reflow && where.current) placeAt(log, where.current);
    });
    grow.observe(innerRef.current!);
    resize.observe(log);
    return () => {
      grow.disconnect();
      resize.disconnect();
    };
  }, []);
  useVisibleReplies(logRef, info, span.parts, highlight, folds);
  useEffect(() => {
    const log = logRef.current!;
    function tab(event: KeyboardEvent) {
      if (event.key !== "Tab" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.shiftKey || log.contains(document.activeElement)) tabThroughPage(log);
    }
    document.addEventListener("keydown", tab);
    return () => document.removeEventListener("keydown", tab);
  }, []);
  // Scroll intersection alone includes entries behind a phone panel or dialog.
  // Keep the intersecting set so uncovering the log needs no scroll to catch up.
  useEffect(() => {
    const log = logRef.current;
    if (!log || !info) return;
    const visible = new Set<Element>();
    const read = () => {
      let last = -1;
      for (const row of visible) {
        const seq = Number((row as HTMLElement).dataset.last);
        if (seq > last && inFront(row, log)) last = seq;
      }
      if (last >= 0) markSeen(info, last, writtenThrough(info, entries, last));
    };
    const observer = new IntersectionObserver(
      (changes) => {
        for (const { target, isIntersecting } of changes) {
          if (isIntersecting) visible.add(target);
          else visible.delete(target);
        }
        read();
      },
      { root: log, threshold: [0, 0.001] },
    );
    log.querySelectorAll("[data-last]").forEach((element) => observer.observe(element));
    const stop = watchVisibility(read);
    return () => {
      stop();
      observer.disconnect();
    };
  }, [items, span, folds, highlight, info?.id]);

  // Paint one page first. Fill a few screens in the background, one request at a time.
  // The scroll edge always outranks idle work, even with an activity ledger open.
  const earlierIntent = useRef(false);
  const nearStart = (log: HTMLElement) => log.scrollTop < 2 * log.clientHeight;
  function needsEarlierContext(log: HTMLElement) {
    if (span.earlier) return false;
    if (earlierIntent.current && nearStart(log)) return true;
    if (projected.length >= 12 && log.scrollHeight > 6 * log.clientHeight) return false;
    if (log.scrollHeight <= log.clientHeight + 2 || entries.length < RECORD_DEPTH) return true;
    // Local runs can span thousands of tool calls. Fill until there's conversational context.
    return entries.length < RECORD_CONTEXT && !highlight && navigation.length < 5;
  }
  function approachStart(log: HTMLElement) {
    if (!placed.current || !windowReady || !nearStart(log)) return;
    moveSpan(log);
    if (span.earlier || !live || olderFailed) return;
    earlierIntent.current = true;
    if (!loadingOlder) older?.();
  }
  useEffect(() => {
    const log = logRef.current;
    if (!log || !windowReady || !older || loadingOlder || olderFailed || !live) return;
    let timer = 0;
    const fill = () => {
      if (document.hidden || !log.clientHeight || !placed.current) return;
      if (!needsEarlierContext(log)) return;
      // A page may arrive between pointer-down and pointer-up. Hold that page in memory
      // until the lens closes, so the exact stop under the pointer remains the target.
      older(
        () =>
          Boolean(log.closest(".record-view")?.querySelector(".turn-lens")) ||
          (!priorPage.current &&
            !(earlierIntent.current && nearStart(log)) &&
            (!!log.querySelector(
              ".ledger-tabs button[aria-pressed=true]:not(:first-child), .ledger-row[aria-expanded=true]",
            ) ||
              getSelection()?.isCollapsed === false ||
              performance.now() < scrollInputUntil.current)),
      );
    };
    const start = () => {
      clearTimeout(timer);
      timer = window.setTimeout(
        fill,
        earlierIntent.current && nearStart(log)
          ? 45
          : entries.length <= api.PAGE
            ? 100
            : entries.length < 250
              ? 430
              : 1250,
      );
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [entries[0], windowReady, highlight, loadingOlder, olderFailed, live, !!older]);

  // Restoring a folded conversation away from the tail can leave no
  // scrollbar at all. Page forward until the viewport has a reading margin;
  // don't let an older prepend or an error trigger a retry loop.
  const lastLoaded = entries.at(-1)?.seq;
  useEffect(() => {
    if (span.later || !live || !windowReady || !newer || newerFailed) return;
    const timer = window.setTimeout(() => {
      const log = logRef.current;
      if (
        log &&
        placed.current &&
        log.clientHeight &&
        !document.hidden &&
        scrollEnd(log) - log.scrollTop < log.clientHeight
      )
        newer();
    }, 180);
    return () => clearTimeout(timer);
  }, [lastLoaded, span.later, live, windowReady, !!newer, newerFailed, highlight, folds]);

  function anchored(log: HTMLDivElement, row: HTMLElement) {
    if (!placed.current || follow.current) return;
    pagePin.current = {
      row,
      offset: row.getBoundingClientRect().top - log.getBoundingClientRect().top,
      top: log.scrollTop,
    };
    if (sought.current && Math.abs(sought.current.top - lastTop.current) <= 1) sought.current.top = log.scrollTop;
    rememberScroll(log);
    saveReading(log);
  }

  function releaseTurn(log: HTMLElement) {
    if (sought.current && Math.abs(sought.current.top - log.scrollTop) > 1) sought.current = null;
  }
  function releaseScrollAnchors(log: HTMLElement) {
    if (priorPage.current && Math.abs(log.scrollTop - priorPage.current.top) > 1) priorPage.current = null;
    if (pagePin.current?.top !== log.scrollTop) pagePin.current = null;
    releaseTurn(log);
  }
  function updateFollowing(log: HTMLDivElement, end: number) {
    if (follow.current && readingUp(log, end)) {
      follow.current = false;
      setAway(lastSeq.current);
    } else if (
      !follow.current &&
      !sought.current &&
      !span.later &&
      !newer &&
      (end - log.scrollTop < 8 || movedToOldEnd(log.scrollTop, lastTop.current, lastEnd.current))
    ) {
      follow.current = true;
      setCenter(null);
      setAway(null);
    }
  }
  function moveSpan(log: HTMLElement) {
    const range = getSelection();
    if (range && !range.isCollapsed && log.contains(range.anchorNode)) return;
    const top = firstVisible(log);
    if (top) setCenter(Number(top.element.dataset.seq));
  }
  function approachEnd(log: HTMLElement) {
    if (!follow.current) moveSpan(log);
    if (!span.later && !newerFailed) newer?.();
  }
  function onScroll() {
    const log = logRef.current!;
    if (!placed.current) return;
    const end = scrollEnd(log);
    const towardStart = log.scrollTop < lastTop.current;
    releaseScrollAnchors(log);
    updateFollowing(log, end);
    if (follow.current && end - log.scrollTop > 1) followEnd(log);
    else rememberScroll(log);
    if (!nearStart(log)) earlierIntent.current = false;
    if (!follow.current && center === null) moveSpan(log);
    if (windowReady) readAtEdges(log, towardStart ? () => approachStart(log) : null, () => approachEnd(log));
    saveReading(log);
  }

  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);

  function saveReading(log: HTMLElement) {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const top = firstVisible(log);
      if (top) {
        const seq = Number(top.element.dataset.seq);
        where.current = { seq, offset: top.element.getBoundingClientRect().top - top.top, follow: follow.current };
        if (!linked.current && placed.current) savePlace(key, where.current);

        // A short turn near the end may not be able to align at the top. Keep
        // the explicitly sought turn until the reader actually scrolls away.
        releaseTurn(log);
        const target = sought.current?.key;
        setReading(target ?? (follow.current ? null : seq));
      }
      const seenTo = lastInView(log);
      if (seenTo) setAway((at) => (at === null ? at : Math.max(at, Number(seenTo.dataset.last))));
    });
  }

  // Reveal just the disclosures on the target's path. Collect their keys during
  // this render, then retain them on commit like manually opened disclosures.
  const [seek, setSeek] = useState<{ entry: StoredEntry; viaLink?: boolean } | null>(null);
  const seekEntry = seek?.entry;
  const seekItem = seekEntry && itemOf.get(seekEntry.entry.id);
  const target = seekItem?.entries[0].entry.id;
  const ledgerMemory = useMemo(
    () => ({ ...inspection, target, lane: highlight ? "linked" : "reading" }),
    [inspection, target, Boolean(highlight)],
  );
  const revealed: Record<string, boolean> = {};
  function reveal(key: string, list: Item[]) {
    if (!seekItem || !list.includes(seekItem)) return false;
    revealed[key] = true;
    return true;
  }
  useLayoutEffect(() => {
    if (!seekEntry) return;
    setSeek(null);
    if (!seekItem) return;
    if (Object.keys(revealed).length) setFolds((all) => ({ ...all, ...revealed }));
    if (!seek?.viaLink) land(seekEntry.seq, seekItem === navigation.at(-1)?.items.at(-1));
  }, [seek]);
  const priorPage = useRef<{ seq: number; top: number; first: number } | null>(null);
  useLayoutEffect(() => {
    const request = priorPage.current;
    if (!request) return;
    if (!windowReady || olderFailed || !live) {
      priorPage.current = null;
      return;
    }
    if ((entries[0]?.seq ?? Infinity) >= request.first) return;
    priorPage.current = null;
    const target = navigation.findLastIndex((t) => t.key < request.seq);
    if (target >= 0) toTurn(target);
  }, [entries[0], windowReady, olderFailed, live]);
  function humanTurnStart(turn: Turn) {
    return turn.head && conversationalHuman(turn.head) ? turn.head.entries[0] : undefined;
  }
  function seekTurnEntry(log: HTMLElement, target: StoredEntry, latestTurn: boolean, turn: Turn) {
    follow.current = false;
    const row = drawnAt(log, target.seq);
    if (!row || row.matches(".activity-summary,.ledger-entry") || Number(row.dataset.seq) !== target.seq) {
      setSeek({ entry: target });
      return;
    }
    land(target.seq, latestTurn && target === turn.items.at(-1)?.entries[0]);
  }
  function toTurn(index: number, at?: StoredEntry) {
    priorPage.current = null;
    const log = logRef.current!;
    const turn = navigation[index];
    if (index < 0) return;
    sought.current = null;
    if (!turn) return newer ? latestRecord() : resumeFollowing(log);
    const target = at ?? humanTurnStart(turn);
    const seq = target?.seq ?? turn.key;
    if (!span.includes(seq)) {
      follow.current = false;
      setCenter(seq);
      setSeek({ entry: target ?? turn.items[0]!.entries[0] });
      return;
    }
    const latestTurn = index === navigation.length - 1;
    if (target) seekTurnEntry(log, target, latestTurn, turn);
    else land(turn.key, latestTurn);
  }
  function land(seq: number, latest: boolean) {
    const log = logRef.current!;
    const head = drawnAt(log, seq);
    if (!head) return;
    head.scrollIntoView({ block: "start" });
    if (!selection) focusLanding(log, head);
    follow.current = latest && !newer && !span.later && scrollEnd(log) - log.scrollTop < 8;
    if (follow.current) setCenter(null);
    if (!follow.current) sought.current = { key: seq, top: log.scrollTop };
    setReading(follow.current ? null : seq);
    setAway(follow.current ? null : lastSeq.current);
    rememberScroll(log);
    saveReading(log);
  }
  function previousTurn() {
    const log = logRef.current!;
    const reading = readingIndex(navigation, readingKey.current);
    const turn = navigation[reading];
    const head = turn && drawnAt(log, turn.key);
    const above = head && head.getBoundingClientRect().top < log.getBoundingClientRect().top - 1;
    if (above) return toTurn(reading);
    if (!reading && turn && older && live && windowReady && entries[0]) {
      priorPage.current = { seq: turn.key, top: log.scrollTop, first: entries[0].seq };
      earlierIntent.current = true;
      older();
    } else toTurn(reading - 1);
  }
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (event.defaultPrevented || !["[", "]"].includes(event.key) || !plainRecordKey(event)) return;
      if (target.closest?.("input, textarea, select, .xterm, [contenteditable], dialog")) return;
      event.preventDefault();
      // Move focus off the old entry now, including across an async page load.
      // land() only takes focus if the reader hasn't moved on in the meantime.
      logRef.current?.focus({ preventScroll: true });
      if (event.key === "[") previousTurn();
      else toTurn(readingIndex(navigation, readingKey.current) + 1);
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  // A selected row can be behind a fold, filter or window boundary. The
  // first shortcut reveals that exact row; never act on an unrelated entry.
  function revealPicked(log: HTMLElement) {
    const id = selection?.entry ?? inspection.chosen?.last.id;
    if (!id || log.querySelector(selection ? "article.has-lines" : "article.chosen")) return false;
    const item = itemOf.get(id);
    if (!item) go(paths.trajectory(key, id, selectedLine(selection)));
    else {
      follow.current = false;
      setCenter(item.entries[0].seq);
      setSeek({ entry: item.entries[0] });
    }
    return true;
  }
  // With no explicit choice, start at the reading edge of the viewport.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement;
      const log = logRef.current;
      if (!log || !recordKey(event, target)) return;
      if (revealPicked(log)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const { picked, article } = keyboardArticle(log);
      if (!article) return;
      event.preventDefault();
      event.stopPropagation();
      article.focus({ preventScroll: true });
      if (!picked && (event.key === "j" || event.key === "k")) return;
      article.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, bubbles: true, cancelable: true }));
    }
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });

  // Text selected inside one entry can be quoted into the human's message with the entry's exact reference.
  useEffect(() => {
    function offer() {
      if (mainCovered()) return;
      const selected = quoteSelection(logRef.current);
      if (selected) setQuote(selected);
    }
    const clear = () => getSelection()?.isCollapsed && setQuote(null);
    const keyed = (event: globalThis.KeyboardEvent) => event.shiftKey && !textMenu.isOpen() && offer();
    const log = logRef.current!;
    const pointer = (event: PointerEvent) => {
      if (event.button === 0 && !menuRef.current?.matches(":popover-open") && !textMenu.isOpen()) offer();
    };
    addEventListener("pointerup", pointer);
    addEventListener("keyup", keyed);
    document.addEventListener("selectionchange", clear);
    function resetQuote() {
      const selection = getSelection();
      if (selection && log.contains(selection.anchorNode)) selection.removeAllRanges();
      setQuote(null);
    }
    addEventListener("paneactivate", resetQuote);
    log.addEventListener("scroll", placeQuote);
    return () => {
      removeEventListener("pointerup", pointer);
      removeEventListener("keyup", keyed);
      document.removeEventListener("selectionchange", clear);
      removeEventListener("paneactivate", resetQuote);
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
    layer.style.left = `${Math.max(4, Math.min(rect.left, innerWidth - layer.offsetWidth - 4))}px`;
    layer.style.top = `${rect.bottom + 8}px`;
    layer.style.visibility = rect.bottom < frame.top || rect.bottom > frame.bottom ? "hidden" : "";
  }
  useEffect(() => {
    const layer = quoteRef.current;
    if (quote && layer && !layer.matches(":popover-open")) layer.showPopover();
    if (!quote && layer?.matches(":popover-open")) layer.hidePopover();
    placeQuote();
  }, [quote]);

  const arrivals = useMemo(() => arrivalsSince(items, away), [items, away]);
  const asking = arrivals.filter(asksHuman).length;
  const arrival = useMemo(() => arrivalSummary(arrivals, projected, byCall), [arrivals, projected, byCall]);

  function itemHighlight(item: Item) {
    const highlighted = highlight !== null && item.entries.some((e) => e.entry.id === highlight);
    const match = highlight && findJump?.hit.entry === highlight && highlighted ? findJump : null;
    return { highlighted, match };
  }
  function replyAgent(item: Item, owner: string) {
    const first = item.entries[0];
    if (first.source !== "self" || owner !== name || !info || rewinding || !live) return null;
    if (rewinds.some(({ cut, end }) => first.seq > cut && first.seq <= end)) return null;
    return info.id;
  }
  function lastAnswer(item: Item) {
    if (!lastTurn || newer) return false;
    return item === finalOf(lastTurn);
  }
  const draw = (item: Item, turn: number | null = null, concise = false) => {
    const first = item.entries[0];
    const last = item.entries.at(-1)!;
    const { highlighted, match } = itemHighlight(item);
    const owner = ownerAt(first.seq);
    return (
      <ItemView
        key={first.seq}
        item={item}
        name={name}
        owner={owner}
        replyAgent={replyAgent(item, owner)}
        lastAnswer={lastAnswer(item)}
        people={people}
        decisionState={item.decisions?.length ? state : undefined}
        records={commands}
        calls={calls}
        live={itemLive(item, partial)}
        picked={selectionIn(item, selection)}
        chosen={chosen === first.seq}
        highlighted={highlighted}
        match={match}
        inference={sawAt(last.seq)}
        answers={byResponse.get(first.entry.id) ?? []}
        orphans={item.entries.flatMap(({ entry }) =>
          (byLeaf.get(entry.id) ?? []).filter(
            (inference) => inference.stop_reason !== null && !answered.has(inference.id),
          ),
        )}
        openStack={openStack}
        edit={item.entries.map((e) => edits.get(e.seq)).find(Boolean)}
        forked={forks
          .filter((t) => t.parent_seq !== null && item.entries.some((e) => e.seq === t.parent_seq))
          .map((t) => t.name)}
        cut={itemCut(item, info, name)}
        discarded={rewinds.findLast(({ cut, end }) => first.seq > cut && first.seq <= end)?.cut ?? null}
        rewindPoint={rewinds.some(({ cut }) => first.seq === cut)}
        fresh={item === newFrom ? newCount : 0}
        concise={concise && !highlighted}
        turn={turn}
        act={act}
      />
    );
  };

  function drawWork(
    open: boolean,
    work: Item[],
    facts: ReturnType<typeof factsOf> | null,
    groupOpen: (key: number) => boolean,
  ) {
    return open
      ? partsOf(work).map((part) => {
          if (!("group" in part)) return draw(part.item);
          const key = part.group[0]!.entries[0].seq;
          return (
            <Group
              key={`g${key}`}
              items={part.group}
              open={reveal(`g${key}`, part.group) || groupOpen(key)}
              onToggle={() => fold(`g${key}`, !groupOpen(key))}
              records={byCall}
              now={now}
              render={(item) => draw(item)}
            />
          );
        })
      : work.filter((item) => item.decisions?.length || facts?.failed.includes(item)).map((item) => draw(item));
  }
  function toggleActivity(prefix: "p" | "w", key: number, open: boolean) {
    const log = logRef.current;
    const row = log?.querySelector<HTMLElement>(`article.activity-summary[data-activity="${key}"]`);
    if (log && row) {
      follow.current = false;
      setAway(lastSeq.current);
      projectionPlace.current = {
        seq: key,
        offset: Math.max(
          0,
          Math.min(log.clientHeight * 0.3, row.getBoundingClientRect().top - log.getBoundingClientRect().top),
        ),
        follow: false,
      };
    }
    fold(`${prefix}${key}`, !open);
  }
  function drawCoordination(
    key: number,
    items: Item[],
    render: () => ReactNode,
    active: boolean,
    count?: number,
    fallback?: "peer" | "pipe",
  ) {
    const open = reveal(`p${key}`, items) || isOpen(`p${key}`, false);
    return (
      <CoordinationFold
        key={`p${key}`}
        owner={ownerAt(key)}
        items={items}
        turns={count}
        fallback={fallback}
        open={open}
        working={active}
        onToggle={() => toggleActivity("p", key, open)}
        records={byCall}
        now={now}
      >
        {open && render()}
      </CoordinationFold>
    );
  }
  const streamRow = <Streaming state={state} name={name} text={streaming} info={info} partial={partial} />;
  function activityDisclosure({ key, items, activity }: Extract<ConversationGapPart, { kind: "activity" }>) {
    const ledger = activity === "tools" && items.some((item) => callsOf(assistantOf(item)).length > 0);
    const seeking = reveal(`w${key}`, items);
    const inspected = items.some(
      (item) => inspection.rows.has(item.entries[0].entry.id) || inspection.filters.has(item.entries[0].entry.id),
    );
    const open = seeking || isOpen(`w${key}`, inspected);
    return { ledger, seeking, open };
  }
  function drawConversationActivity(
    part: Extract<ConversationGapPart, { kind: "activity" }>,
    turn: Turn,
    active: boolean,
  ) {
    const { key, items, activity } = part;
    const { ledger, seeking, open } = activityDisclosure(part);
    const renderItem = (item: Item) => draw(item, item === turn.head ? (turnIndex.get(turn.key) ?? 0) + 1 : null);
    const props = {
      renderItem,
      seeking,
      items,
      open,
      working: active,
      owner: ownerAt(key),
      onToggle: () => toggleActivity("w", key, open),
      onInspect: () => {
        follow.current = false;
        setAway(lastSeq.current);
        // Keep this disclosure open even if another call takes it past the automatic folding threshold.
        if (!folds[`w${key}`]) fold(`w${key}`, true);
      },
      records: byCall,
      now,
      children: open && !ledger && items.map(renderItem),
    };
    return activity === "coordination" ? (
      <CoordinationFold
        key={`w${key}`}
        fallback={turn.head?.entries[0].source === "watcher" ? "pipe" : "peer"}
        {...props}
      />
    ) : (
      <ToolActivityFold key={`w${key}`} mixed={activity === "mixed"} {...props} />
    );
  }
  function drawConversationWork(turn: Turn, active: boolean) {
    return gaps
      .get(turn)!
      .map((part) =>
        part.kind === "activity"
          ? drawConversationActivity(part, turn, active && part.items.at(-1) === turn.items.at(-1))
          : draw(part.item, part.item === turn.head ? (turnIndex.get(turn.key) ?? 0) + 1 : null, true),
      );
  }
  function drawBackgroundTurn(turn: Turn, index: number) {
    const inProgress = turn === lastTurn && working;
    return (
      <section key={turn.key} className={turnClass(inProgress, true)} data-turn={index}>
        {drawConversationWork(turn, inProgress)}
      </section>
    );
  }
  function drawTurnHead(turn: Turn, index: number, focused: boolean) {
    const head = turn.head;
    if (!head) return null;
    if (focused && backgroundHead(head)) return null;
    return draw(head, index + 1, focused);
  }
  function drawTurn(turn: Turn, index: number, expanded = false) {
    return !expanded && backgroundContext(turn)
      ? drawBackgroundTurn(turn, index)
      : drawOrdinaryTurn(turn, index, expanded);
  }
  function drawTurnFold(
    turn: Turn,
    concise: boolean,
    facts: ReturnType<typeof factsOf> | null,
    open: boolean,
    inProgress: boolean,
    end: number,
  ) {
    if (concise || !turn.head || !facts) return null;
    return (
      <TurnFold
        head={turn.head}
        facts={facts}
        open={open}
        inProgress={inProgress}
        end={end}
        onToggle={() => fold(`t${turn.key}`, !open)}
      />
    );
  }
  function drawOrdinaryTurn(turn: Turn, index: number, expanded: boolean) {
    const concise = !expanded;
    const open = concise || reveal(`t${turn.key}`, turn.items) || isOpen(`t${turn.key}`, true);
    const { final, work, inProgress, facts, end } = turnSummary(turn, lastTurn, working, byCall, now, !concise);
    const answers = turnAnswers(turn, open && !concise, byResponse);
    const groupOpen = (key: number) => isOpen(`g${key}`, true);
    return (
      <section key={turn.key} className={turnClass(inProgress, open)} data-turn={index}>
        {drawTurnHead(turn, index, concise)}
        {drawTurnFold(turn, concise, facts, open, inProgress, end)}
        {answers.length > 0 && <TurnReadings answered={answers} openStack={openStack} />}
        {concise ? drawConversationWork(turn, inProgress) : drawWork(open, work, facts, groupOpen)}
        {final && draw(final, null, concise)}
      </section>
    );
  }
  function drawConversation() {
    return span.parts.map((part) => {
      if (part.kind === "turn") return drawTurn(part.turn, turnIndex.get(part.turn.key) ?? 0);
      const all = part.turns.flatMap((turn) => turn.items);
      return drawCoordination(
        part.key,
        all,
        () => part.turns.map((turn) => drawTurn(turn, turnIndex.get(turn.key) ?? 0, true)),
        part.turns.includes(lastTurn!) && working,
        part.turns.length,
      );
    });
  }

  function drawSetup() {
    const setupDecisions = anchors.filter((row) => row.seq === -1 || setup.some((e) => e.seq === row.seq));
    return (
      <>
        {calls
          .filter((call) => call.seq === -1)
          .map((call) => (
            <ScriptCallRow key={`c${call.id}`} call={call} />
          ))}
        <DecisionAnchors rows={setupDecisions.filter((row) => row.seq === -1)} state={state} />
        {setup.length > 0 && <Setup entries={setup} highlight={highlight} />}
        {setup.map(({ seq }) => (
          <Fragment key={seq}>
            {calls
              .filter((call) => call.seq === seq)
              .map((call) => (
                <ScriptCallRow key={`c${call.id}`} call={call} />
              ))}
            <DecisionAnchors rows={setupDecisions.filter((row) => row.seq === seq)} state={state} />
          </Fragment>
        ))}
      </>
    );
  }
  function drawEndState() {
    return (
      !retired &&
      windowReady &&
      !newer && (
        <EndState
          name={name}
          state={state}
          info={info}
          empty={info?.last_seq === null && !partial}
          anchors={anchors}
          onWrite={onWrite}
        />
      )
    );
  }
  function pageError(earlier: boolean) {
    const retry = earlier ? older : newer;
    if (!retry || !(earlier ? olderFailed : newerFailed)) return null;
    return (
      <div className="history-failed" role="status">
        Couldn’t fetch {earlier ? "earlier history" : "newer entries"}.{" "}
        <button className="btn small" type="button" onClick={() => retry()} disabled={!live}>
          Retry
        </button>
      </div>
    );
  }
  function drawLog() {
    return (
      <div className="log-in" ref={innerRef}>
        <RecordPreview preview={preview} empty={!entries.length} live={live} />
        {!span.earlier && drawSetup()}
        {!span.earlier && pageError(true)}
        {drawConversation()}
        {/* Pending text belongs to the chat tail, never to the last activity disclosure. */}
        {!span.later && !newer && (turns.length ? working : windowReady) && streamRow}
        {!span.later && pageError(false)}
        {!span.later && drawEndState()}
      </div>
    );
  }
  // Home on the log means the start of the record, not the start of the
  // mounted span. Use a link so Back returns to the exact place we left.
  const firstRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => firstRequest.current?.abort(), [identity, highlight]);
  async function firstRecord(log: HTMLDivElement) {
    firstRequest.current?.abort();
    const request = new AbortController();
    firstRequest.current = request;
    const path = location.href;
    const top = log.scrollTop;
    const current = () => !request.signal.aborted && path === location.href && log.scrollTop === top;
    try {
      const list =
        entries[0]?.seq === 0 ? entries : await api.entriesWindow(identity, { before: 1 }, api.PAGE, request.signal);
      if (!current()) return;
      const id = list[0]?.entry.id;
      if (!id) return;
      if (id !== highlight) go(paths.trajectory(key, id));
      else {
        follow.current = false;
        toHighlight.current = id;
        setCenter(0);
        log.scrollTop = 0;
      }
    } catch {
      if (current()) api.showRefusal("Couldn’t load the beginning of this conversation. Try Home again.");
    }
  }
  // The entry echo is best effort. A successful send from this chat also
  // follows the tail when the host skipped that echo under backpressure.
  useFollowSend(identity, highlight, latestRecord);
  function latestRecord() {
    firstRequest.current?.abort();
    const log = logRef.current;
    if (!log) return;
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    where.current = null;
    sought.current = null;
    follow.current = true;
    setCenter(null);
    setAway(null);
    savePlace(key, { seq: 0, offset: 0, follow: true });
    if (highlight) {
      go(paths.trajectory(key));
    }
    if (newer) jumpToLatest();
    else followEnd(log);
  }
  function drawArrivals() {
    if (away !== null && (span.later || newer || (!arrivals.length && highlight)))
      return (
        <button className="arrivals record-latest" onClick={latestRecord}>
          Latest <span aria-hidden="true">↓</span>
        </button>
      );
    return (
      arrivals.length > 0 && (
        <button
          className="arrivals"
          onClick={() =>
            logRef.current && drawnAt(logRef.current, arrival.first!.entries[0].seq)?.scrollIntoView({ block: "start" })
          }
        >
          {asking > 0 && <i className="ask" aria-hidden="true" />}
          {arrivalLabel(arrival.visible.length, arrival.coordination, asking)} <span aria-hidden="true">↓</span>
        </button>
      )
    );
  }
  async function rewindTo(target: StoredEntry) {
    if (!info || !live || rewinding) return;
    const session = rewindSession.current;
    setRewinding(true);
    try {
      if (
        !(await ask(
          `Rewind ${name} to #${target.seq}?`,
          [
            "The agent's context will be restored through this message. Later conversation stays in the record but is discarded from its context.",
            "An active run will be interrupted. Already-started background work may continue.",
            "Files, tool effects, messages to other agents, and task state are not rolled back.",
          ],
          "Rewind",
        ))
      )
        return;
      if (session !== rewindSession.current) {
        api.showRefusal("Rewind cancelled: the record or connection changed. Review the current record and try again.");
        return;
      }
      if ((await api.rewind(info.id, target.entry.id)) && session === rewindSession.current) refresh();
    } catch (error) {
      api.showRefusal(
        `Could not confirm rewind; check the current record before retrying. ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setRewinding(false);
    }
  }
  function menuReply(item: Item, owner: string, close: () => void) {
    if (!itemOf.has(item.entries[0].entry.id)) return null;
    const id = replyAgent(item, owner);
    return id && <ReplyAction item={item} owner={owner} id={id} close={close} />;
  }
  function drawMenu() {
    const menuItem = menu?.item;
    const menuLines = selectionIn(menuItem, selection);
    const menuReference = menu ? itemReference(menu.item, menu.owner, menuLines) : "";
    const exchange = menu && exchangeOf(menu.item, menu.owner);
    const point = rewindPointFor(info, menuItem);
    const menuEdit = menuItem?.entries.map((e) => edits.get(e.seq)).find(Boolean);
    const menuCompare = compareOf(menuEdit);
    const closeMenu = () => menuRef.current?.hidePopover();
    const copy = (value: string) => navigator.clipboard.writeText(value).then(closeMenu);
    function quoteEntry(item: Item, reference: string) {
      const words = splitRefs(assistantOf(item) ? wordsOf(assistantOf(item)) : headText(item)).words.trim();
      if (words) onQuote(words, reference);
      else pick(reference);
    }

    return (
      <div
        popover="auto"
        id="entry-menu"
        className="entry-menu"
        ref={menuRef}
        role="menu"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Tab") closeMenu();
          else onMenuKeys(event);
        }}
        onToggle={(e) => {
          if (e.newState !== "closed") return;
          clearMenuPoint(e.currentTarget);
          setMenu(null);
          document.querySelector(".more[aria-expanded]")?.removeAttribute("aria-expanded");
        }}
      >
        {menu && (
          <>
            <span className="label">
              #{menu.item.entries[0].seq} · {menu.owner}
            </span>
            {menuReply(menu.item, menu.owner, closeMenu)}
            <button
              role="menuitem"
              className="narrow"
              disabled={!live}
              onClick={() =>
                fromHuman(menu.item)
                  ? act.editFork(menu.item)
                  : act.fork(menu.item, { id: menu.item.entries.at(-1)!.entry.id, seq: menu.item.entries.at(-1)!.seq })
              }
            >
              <span>{fromHuman(menu.item) ? "Edit and fork" : "Fork"}</span>
            </button>
            <button
              role="menuitem"
              onClick={() => {
                closeMenu();
                go(paths.trajectory(key, menu.item.entries[0].entry.id));
              }}
            >
              <span>Inspect entry</span>
            </button>
            <FollowWork entry={menu.item.entries[0].entry} source={menu.item.entries[0].source} close={closeMenu} />
            <RewindMenuItem
              point={point}
              disabled={rewinding}
              onRewind={(point) => (closeMenu(), void rewindTo(point))}
            />
            <button role="menuitem" onClick={() => (pick(menuReference), closeMenu())}>
              <span>Attach</span>
            </button>
            {codebaseActions(menu.item, closeMenu).map(({ label, run }) => (
              <button key={label} role="menuitem" onClick={run}>
                <span>{label}</span>
              </button>
            ))}
            <button role="menuitem" disabled={!live} onClick={() => act.send(menu.item, menuReference)}>
              <span>Send to an agent</span>
            </button>
            {exchange && (
              <button
                role="menuitem"
                className="show-exchange"
                onClick={() => (setParam("panel", exchange), closeMenu())}
              >
                <span>Show exchange</span>
              </button>
            )}
            {menuCompare && (
              <button role="menuitem" onClick={() => (setParam("panel", menuCompare), closeMenu())}>
                <span>Compare stack</span>
              </button>
            )}
            <button
              role="menuitem"
              className="quote-entry"
              onClick={() => (quoteEntry(menu.item, menuReference), closeMenu())}
            >
              <span>Quote</span>
            </button>
            <button
              role="menuitem"
              onClick={() => copy(linkOf(menu.owner, menuLines?.entry ?? menu.item.entries[0].entry.id, menuLines))}
            >
              <span>Copy link</span>
            </button>
            <button role="menuitem" onClick={() => copy(markdownOf(menu.item, menu.owner))}>
              <span>Copy text</span>
            </button>
          </>
        )}
      </div>
    );
  }
  function drawHeader() {
    return (
      <>
        <RecordHeader
          replyBelow={replyBelow}
          hasNewer={Boolean(newer)}
          first={entries[0]?.seq ?? 0}
          state={state}
          info={info}
          name={name}
          retired={retired}
          entries={entries}
          needs={needs}
          turns={navigation}
          byCall={byCall}
          ownerAt={ownerAt}
          cursor={cursor}
          toTurn={toTurn}
          previousTurn={previousTurn}
          coordination={coordination}
          width={{ wide, toggle: changeWidth }}
          jumpToHit={jumpToHit}
          panel={panel}
        />
        {!retired && <RecordForkForms from={name} at={forkAt} info={info} state={state} />}
        <SendForm from={name} reference={sendRef} state={state} />
      </>
    );
  }
  function drawLogStatus() {
    return openingFailed ? (
      <div className="history-failed record-retry" role="status">
        {openingFailed === "missing"
          ? "Entry not found in this record."
          : highlight
            ? "Couldn’t open this entry."
            : "Couldn’t open this record."}{" "}
        <button className="btn small" type="button" onClick={retryOpening} disabled={!live}>
          Retry
        </button>
        {highlight && (
          <button className="btn small" type="button" onClick={latestRecord}>
            Latest
          </button>
        )}
      </div>
    ) : (
      drawArrivals()
    );
  }
  return (
    <section
      className="record-view conversation"
      data-wide={wide || undefined}
      style={agentStyle(state, name, retired?.id)}
    >
      {drawHeader()}
      <div className="log-frame">
        <LocalAfterglow info={info} state={state} needs={needs.some((n) => n.who === name)} phase={partial} />
        <div
          className={logClass(away)}
          role="region"
          aria-label={`${name} record`}
          ref={logRef}
          onScroll={onScroll}
          onWheel={(event) => {
            const log = event.currentTarget;
            if (event.deltaY < 0) {
              noteScrollInput();
              approachStart(log);
            } else if (
              event.deltaY > 0 &&
              !span.later &&
              !newer &&
              !follow.current &&
              scrollEnd(log) - log.scrollTop < 8
            )
              resumeFollowing(log);
          }}
          onTouchMove={(event) => {
            noteScrollInput();
            if (event.currentTarget.scrollTop <= 1) approachStart(event.currentTarget);
          }}
          onPointerMove={(event) => {
            if (event.buttons) noteScrollInput();
          }}
          onKeyDown={(event) => {
            if (handledInEntry(event)) return;
            if (event.key === "Home" && event.target === event.currentTarget) {
              event.preventDefault();
              void firstRecord(event.currentTarget);
            } else if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.shiftKey && event.key === " ")) {
              noteScrollInput();
              approachStart(event.currentTarget);
            } else if (event.key === "End" && event.target === event.currentTarget) {
              event.preventDefault();
              latestRecord();
            }
          }}
          tabIndex={0}
          onClick={(event) =>
            !(event.target as HTMLElement).closest("article.entry, button, a, input, textarea, summary") &&
            getSelection()?.isCollapsed !== false &&
            choose(null)
          }
        >
          <PageBoundary first={span.origin} log={logRef} anchored={anchored}>
            <LedgerMemory.Provider key={ledgerMemory.lane} value={ledgerMemory}>
              {drawLog()}
            </LedgerMemory.Provider>
          </PageBoundary>
        </div>
        {drawLogStatus()}
      </div>
      {drawMenu()}
      {textMenu.menu}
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
            <button type="button" onClick={() => pick(quote.reference)}>
              Attach
            </button>
            <AskForkSelection
              quote={quote}
              item={itemOf.get(quote.entry)}
              live={selectionLive}
              archived={Boolean(retired)}
              ask={(item, at) => {
                getSelection()?.removeAllRanges();
                setQuote(null);
                act.fork(item, at);
              }}
            />
            <AnnotationButton reference={quote.reference} label={`${name} · selection`} quote={quote.words} />
            <Copy value={quote.words} />
          </>
        )}
      </div>
    </section>
  );
}

export { Author, itemsOf, ItemBody, kindOf, outcomeOf, setupEntry, type Context, type Outcome };
