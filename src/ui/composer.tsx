import type { ReferenceRule } from "../core/reference-rules.ts";
import { workObject } from "../core/work-object.ts";
import { canPropose } from "../apps/catalog.ts";
import { operationPath } from "../core/operation-names.ts";
import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
import { actRefusal, checking, commitViewAct, grants } from "./view-commit.ts";
import { PromptStash, draftTarget } from "./prompt-stash.tsx";
import { useLaunchCatalog } from "./model-catalog.ts";
import { NewSpawn, spawnIssues } from "./new-spawn.tsx";
import { ContextFinder } from "./context-finder.tsx";
import { ReplyChip, includeRefs, replyTo, useReplyDestination } from "./entry-reply.tsx";
import { AnchorReview } from "./anchor-review.tsx";
import {
  AnchorRecipient,
  useAttachmentPositions,
  composerAnchor,
  releaseComposer,
  type ComposerAnchor,
} from "./composer-anchor.tsx";
import { focusDraft, followSend, useDraftRange } from "./reading-composer.ts";
import { useNetworkAdvance } from "./network-keys.ts";
import { networkPeer } from "./network-scope.ts";
import { pane, networkFrame, networkNew, paneGeneration } from "./pane.ts";
import { chooseMachine } from "./remote-start.tsx";
import { personalKey, namedViewer, personAddress, recipientLabel, session } from "./identity.ts";
// The one place a human writes: to agents, on a task, or to a new agent, with the exact references picked anywhere.
// It always shows whom it addresses and when the message will arrive.
import {
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { bareName, isAgentId, isNameWord, isHumanName } from "../core/trajectory-name.ts";
import { expandReference, expandReferences, withReferences } from "../references.ts";
import * as api from "./api.ts";
import { operation, type HostState } from "./api.ts";
import { searchAgents } from "./agent-search.ts";
import { AgentName } from "./agent-picker.tsx";
import { DirectoryPicker } from "./directory-picker.tsx";
import { useViewRoot } from "./view-root.ts";
import { isArchived, useTiers, type Tiers } from "./attention.ts";
import {
  EMPTY,
  LAUNCH,
  classicNotice,
  listStash,
  stashChanged,
  parkDraft,
  portableDraft,
  readDraft,
  removeParked,
  draftStore,
  type Act,
  type Fresh,
  type Message,
  type Parked,
  type Placement,
} from "./drafts.ts";
import { activity, focusOf, indexOf, needOf } from "./facts.ts";
import {
  AttachmentButton,
  clipboardFiles,
  ComposerAttachments,
  useComposerAttachments,
  usePublication,
} from "./composer-attachments.tsx";
import { Workspace, viewRef, type Act as ViewAct, type Draft, type Proposal } from "./views/host.tsx";
import { RefChip } from "./words.tsx";
import { short } from "./views/evidence.tsx";
import { revealCodebaseComposer, useCodebaseAudience } from "./codebase-compose-events.ts";
import { KEYS, KeyHint } from "./keys.tsx";
import { agentStyle, authorOf, Mark, viewTitle } from "./marks.tsx";
import { Path } from "./path.tsx";
import {
  type Spell,
  matchingPrompts,
  matchingSkills,
  slashAt,
  usePrompts,
  useSkills,
  usePublishPromptRoot,
} from "./prompts.ts";
import { offerUndo } from "./presentation-undo.tsx";
import { go, paths, directionReference, ideaReference, codebaseAgent, setParam, place, revealMain } from "./route.ts";
import { EFFORTS } from "./model-efforts.ts";
import { FEW } from "./record-facts.ts";
import { ideaRef } from "../core/ideas.ts";
import { parseStateRef } from "../core/state-ref.ts";
import { refPattern } from "./words.tsx";
import "./composer.css";

export type Addressee = { kind: "trajectory"; name: string } | { kind: "task"; id: number; title: string };
// A draft a view places, with the exact references it cites.
export type Placed = Draft & { recipientIds?: Record<string, string> };
export type ComposerHandle = {
  attachment: { key: string; add: (file: File) => Promise<void> };
  draft: (draft: Placed) => void;
  propose: (act: Proposal) => string | undefined;
  withdraw: (id: string) => void;
  pick: (ref: string) => boolean;
  insert: (text: string) => void;
  quote: (words: string, ref: string) => void;
  annotate: (text: string, ref: string | string[]) => boolean;
  toParticipants: (task: number) => void;
};

// An act the host was asked to do on this page: running, or what it answered.
type Done = { act: Act; status: ViewAct["status"]; ref?: string | undefined; refused?: string | undefined };
type Row = {
  key: string;
  group: string;
  label: string;
  purpose?: string;
  hint?: string;
  mark?: string;
  positions?: Set<number>;
  lead?: string;
  pick: () => void;
};

const SENT = "preview-v2:apple-pi-sent:";

const read = <T,>(key: string, fallback: T): T =>
  JSON.parse(sessionStorage.getItem(personalKey(key)) ?? "null") ?? fallback;
function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(personalKey(key), JSON.stringify(value));
  } catch {
    // Optional recall history must not turn an accepted host write into a retryable draft.
  }
}

const reference = (draft: Draft | Placement) => viewRef(draft.path, draft.revision);
const lines = (draft: Draft) => {
  const count = draft.text.split("\n").length;
  return count > 1 ? ` · ${count} lines` : "";
};
const mention = (name: string) =>
  new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_.-]) ?`, "u");
const isRef = (value: string, rules?: readonly ReferenceRule[]) =>
  value.startsWith("state:")
    ? !!parseStateRef(value)
    : !!workObject(value, rules) || value.match(refPattern)?.[0] === value;

// The `@` word that ends at the caret, if any.
function mentionAt(text: string, caret: number) {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return match?.[2] !== undefined ? { start: caret - match[2].length - 1, query: match[2] } : null;
}

// Only a newly typed $ starts a lookup. Pasted text, stored drafts and
// revisiting a literal in prose are not invitations to expand it on Enter.
function skillAt(text: string, caret: number, start: number) {
  if (start < 0 || caret <= start || text[start] !== "$" || (start && !/\s/.test(text[start - 1]!))) return null;
  const query = text.slice(start + 1, caret);
  if (!/^(?:[a-z][a-z0-9-]*)?$/.test(query) || !/^(?:\s|$|[.,;:!?])/.test(text.slice(caret))) return null;
  return { kind: "skill" as const, start, query };
}

function editedSkillStart(text: string, at: number, previous: number, event?: InputEvent) {
  if (!event || event.inputType === "insertFromPaste") return -1;
  const start = event.inputType === "insertText" && event.data === "$" ? at - 1 : previous;
  return skillAt(text, at, start)?.start ?? -1;
}

function tokenAt(text: string, caret: number, skillStart = -1) {
  const skill = skillAt(text, caret, skillStart);
  if (skill) return skill;
  const mention = mentionAt(text, caret);
  if (mention) return { ...mention, kind: "mention" as const };
  const slash = slashAt(text, caret);
  return slash ? { ...slash, kind: "prompt" as const } : null;
}

// Where the caret is drawn, measured on a copy of the field's text.
function caretPoint(area: HTMLTextAreaElement, at: number) {
  const style = getComputedStyle(area);
  const mirror = document.createElement("div");
  for (const p of ["font", "letterSpacing", "padding", "borderWidth", "boxSizing", "width", "lineHeight"] as const)
    mirror.style[p] = style[p];
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    borderStyle: "solid",
  });
  mirror.textContent = area.value.slice(0, at);
  const mark = mirror.appendChild(document.createElement("span"));
  mark.textContent = "​";
  document.body.append(mirror);
  const box = area.getBoundingClientRect();
  const point = { x: box.left + mark.offsetLeft - area.scrollLeft, y: box.top + mark.offsetTop - area.scrollTop };
  mirror.remove();
  return point;
}

// Use the space beside the visible caret, not the form's top: delivery context can be taller than the editor.
function placePicker(layer: HTMLDivElement, area: HTMLTextAreaElement, start: number) {
  if (!layer.matches(":popover-open")) layer.showPopover();
  const point = caretPoint(area, start);
  const field = area.getBoundingClientRect();
  const line = Number.parseFloat(getComputedStyle(area).lineHeight);
  const {
    offsetLeft: left,
    offsetTop: top,
    width,
    height,
  } = visualViewport ?? {
    offsetLeft: 0,
    offsetTop: 0,
    width: innerWidth,
    height: innerHeight,
  };
  const right = left + width;
  const bottom = top + height;
  const edge = 8;
  const caretTop = Math.min(bottom, Math.max(top, field.top, Math.min(point.y, field.bottom)));
  const caretBottom = Math.max(top, Math.min(bottom, field.bottom, caretTop + line));
  const above = Math.max(0, caretTop - top - 2 * edge);
  const below = Math.max(0, bottom - caretBottom - 2 * edge);
  const fitsAbove = above >= Math.min(160, below);
  const room = fitsAbove ? above : below;
  layer.style.setProperty("--picker-width", `${Math.max(0, right - left - 2 * edge)}px`);
  layer.style.setProperty("--picker-room", `${room}px`);
  layer.style.left = `${Math.max(left + edge, Math.min(point.x - 12, right - layer.offsetWidth - edge))}px`;
  layer.style.top = `${fitsAbove ? caretTop - layer.offsetHeight - edge : caretBottom + edge}px`;
}

function sameWorkspace(url: URL) {
  return url.origin === location.origin && url.searchParams.get("network") === networkPeer;
}

// Pasting into an existing sentence or Markdown link should still insert the URL there.
function pastedReferences(
  text: string,
  { value, selectionStart, selectionEnd }: HTMLTextAreaElement,
  rules?: readonly ReferenceRule[],
) {
  const refs = referenceColumn(text, rules);
  if (!refs?.some((value) => workObject(value, rules))) return refs;
  const before = value.slice(value.lastIndexOf("\n", selectionStart - 1) + 1, selectionStart);
  const after = value.slice(selectionEnd).split("\n", 1)[0];
  return before.trim() || after?.trim() ? null : refs;
}

// A copied column of exact references is a single attachment action. A
// Markdown list, mixed prose, or a large paste stays text, verbatim. Never
// let URL parsing silently join two separate lines into a single address.
function referenceColumn(text: string, rules?: readonly ReferenceRule[]) {
  if (!text || text.length >= 12_000) return null;
  const lines = text.split(/\r\n?|\n/);
  if (lines.length > 64) return null;
  const refs: string[] = [];
  for (const line of lines) {
    if (!line || /\s/.test(line)) return null;
    const ref = isRef(line, rules) ? line : (linkedEdition(line) ?? linkedRef(line));
    if (!ref) return null;
    refs.push(ref);
  }
  return refs;
}

// Keep live and section links as prose: a whole-edition pin would change their meaning.
function linkedEdition(text: string) {
  const direction = directionReference(text);
  if (direction?.address?.includes("@")) return direction.address;
  const idea = ideaReference(text);
  return idea?.slug && idea.revision && !idea.section ? ideaRef(idea.slug, idea.revision) : null;
}

// A link to an entry, an output line, a file or a view of this interface, as the exact reference it shows.
function linkedRef(text: string) {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (!sameWorkspace(url)) return null;
  const panel = url.searchParams.get("panel") ?? "";
  if (panel.startsWith("file:")) return panel;
  if (panel.startsWith("view:")) return `file:${panel.slice("view:".length)}`;
  const view = url.searchParams.get("app");
  if (view) return `file:${view}`;
  return linkedEntry(url);
}

function linkedEntry(url: URL) {
  const agent = /^\/(?:agent|t)\/([^/]+)$/.exec(url.pathname)?.[1];
  const entry = url.searchParams.get("entry");
  if (!agent || !entry) return null;
  try {
    return `entry:${decodeURIComponent(agent)}/${entry}${lineSuffix(url.searchParams.get("line"))}`;
  } catch {
    return null; // A malformed escape sequence should paste as plain text.
  }
}

function lineSuffix(value: string | null) {
  const line = /^(?:(stdout|stderr):)?(\d+)$/.exec(value ?? "");
  return line ? `#${line[1] ? `${line[1]}:` : ""}L${line[2]}-L${line[2]}` : "";
}

const gets = (name: string) => `${name} gets it when it finishes this step`;

const isReference = (value: string) =>
  !!parseStateRef(value) || /^(entry|file|message|task|link|trajectory|agent|view):\S+$/.test(value);

// A parameter's value as printed: a reference by what it points to, words quoted unless plain, anything else as written.
function Value({ value, plain }: { value: unknown; plain?: boolean }): ReactNode {
  const rules = useContext(Workspace).state?.referenceRules?.rules;
  if (typeof value === "string")
    return isReference(value) || workObject(value, rules) ? (
      <RefChip value={value} />
    ) : plain ? (
      <span>{value}</span>
    ) : (
      <span className="act-words">“{value}”</span>
    );
  if (Array.isArray(value)) return value.map((v, i) => <Value key={i} value={v} />);
  return <span>{JSON.stringify(value)}</span>;
}

// The few operations whose parameters read better as a phrase; the parameters each phrase names.
const phrases: Record<string, [string[], (p: Record<string, unknown>) => ReactNode]> = {
  task: [["id", "action"], (p) => `#${p.id} · ${p.action}`],
  record: [
    ["from", "relation", "to"],
    (p) => (
      <>
        <Value value={p.from} plain />
        <Value value={p.relation} plain />
        <Value value={p.to} plain />
      </>
    ),
  ],
};

// A view by its name; one written in a message with its author's mark.
function ViewName({ draft, state }: { draft: Draft | Placement; state?: HostState | undefined }) {
  const author = /^(entry|message):/.test(draft.path) ? (authorOf(draft.path) ?? draft.to?.[0]) : undefined;
  return (
    <>
      {author && (
        <>
          <Mark state={state} name={author} size="xs" />{" "}
        </>
      )}
      {"title" in draft ? draft.title : viewTitle(draft.path, draft.source)}
    </>
  );
}

// Print every parameter, never the view’s label for the act.
function ActLine({ act }: { act: Proposal }) {
  const phraseKey = act.operation === "record" && !("from" in act.params) ? "" : act.operation;
  const [named, phrase] = (Object.hasOwn(phrases, phraseKey) ? phrases[phraseKey] : null) ?? [[], () => null];
  const rest = Object.entries(act.params).filter(([key]) => !named.includes(key));
  return (
    <span className="act-line">
      <b className="act-op" title={`${viewTitle(act.path)} · ${short(act.revision)}`}>
        {act.operation}
      </b>
      {phrase(act.params)}
      {rest.map(([key, value]) => (
        <Fragment key={key}>
          <span className="act-key">{key}</span>
          <Value value={value} />
        </Fragment>
      ))}
    </span>
  );
}

// The host's acceptance of a send, as one printed line: the message, then who gets it and when.
function Recorded({ text, state }: { text: string; state?: HostState | undefined }) {
  const started = /^Started (\S+)/.exec(text)?.[1];
  if (started)
    return (
      <p className="recorded" role="status">
        <span className="label">started</span>
        <button type="button" className="link" data-agent={started} onClick={() => go(paths.trajectory(started))}>
          <Mark state={state} name={started} size="xs" />
          {started}
        </button>
      </p>
    );
  const id = /message (\d+)/.exec(text)?.[1];
  const audience = [...text.matchAll(/(\S+) \((wakes|at next turn)\)/g)].map(([, name, when]) =>
    when === "wakes" ? `wakes ${name} now` : gets(name!),
  );
  if (/the human/.test(text)) audience.push(namedViewer() ? "reaches everyone" : "reaches you");
  for (const address of text.match(/person:[\w.-]+/g) ?? [])
    audience.push(`reaches ${recipientLabel(address.replace(/\.$/, ""))}`);
  return (
    <p className="recorded" role="status">
      <span className="label">recorded</span>
      {id && <RefChip value={`message:${id}`} />}
      {audience.length > 0 && <span>{audience.join(" · ")}</span>}
    </p>
  );
}

type AgentLocation = { cwd?: string; suggested?: string; brief?: string; chooseFolder?: boolean };
let newAgent: ((location: AgentLocation) => void) | null = null;
let newAgentPending: AgentLocation | null = null;
let focusFor: string | null = null;
let focusNow: (() => void) | null = null;
let insertPrompt: ((id: string, root: string) => void) | null = null;

if (typeof window !== "undefined")
  window.addEventListener("paneactivate", () => {
    focusFor = null;
    newAgentPending = null;
  });

// The palette and slash picker both put literal text into the current draft.
export function choosePrompt(id: string, root: string) {
  revealMain();
  insertPrompt?.(id, root);
}

// Opens an agent's record with the composer focused and addressed to that agent; a draft already there stays.
export function writeTo(name: string) {
  releaseComposer();
  document.querySelectorAll("dialog[open]").forEach((dialog) => (dialog as HTMLDialogElement).close());
  focusFor = `agent:${name}`;
  go(paths.trajectory(name));
  focusNow?.();
}

// Opens the composer addressed to a new agent; from a view without a composer it opens Nucleus first.
export function startAgent(state: HostState | undefined) {
  if (state?.network) chooseMachine(() => startAgentIn({}));
  else startAgentIn({});
}

export function startAgentIn(location: AgentLocation) {
  if (newAgent) {
    revealMain();
    return newAgent(location);
  }
  newAgentPending = location;
  go(paths.home);
}

// Preview never touches the draft. On insertion the composer reads the file afresh.
function SpellPreview({ item, root }: { item: Spell; root: string }) {
  const [body, setBody] = useState("Loading…");
  useEffect(() => {
    let current = true;
    api.prompt(item.id, root).then(
      ({ text }) => current && setBody(text),
      () => current && setBody("Could not read spell"),
    );
    return () => void (current = false);
  }, [item.id, root]);
  return (
    <div className="spell-preview">
      <p role="status">{body}</p>
      {item.names.length > 1 && (
        <p className="count">
          Also{" "}
          {item.names
            .slice(1)
            .map((name) => `/${name}`)
            .join(" · ")}
        </p>
      )}
    </div>
  );
}

function SpellRow({ item, root, insert }: { item: Spell; root: string; insert: () => void }) {
  const [reading, setReading] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reading) row.current?.scrollIntoView({ block: "start" });
  }, [reading]);
  return (
    <div className="spell-row" ref={row}>
      <button className="spell-insert" type="button" title="Insert in draft" onClick={insert}>
        <strong>/{item.name}</strong>
        <span className="count">{item.source}</span>
        {item.description && <span className="description">{item.description}</span>}
      </button>
      <button
        className="spell-read"
        type="button"
        aria-expanded={reading}
        aria-label={`Preview /${item.name}`}
        onClick={() => setReading(!reading)}
      >
        Preview
      </button>
      {reading && <SpellPreview item={item} root={root} />}
    </div>
  );
}

// Browsing the library is not typing a slash: leave both the words and the selection alone until a choice.
function PromptLibrary({ disabled, root, spawn }: { disabled: boolean; root: string; spawn: boolean }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const catalog = usePrompts(open, root);
  const [shelf, setShelf] = useState("");
  const shelves = new Set(catalog?.map((item) => item.shelf));
  const templates = catalog && matchingPrompts(catalog, filter).filter((item) => !shelf || item.shelf === shelf);
  const groups = Map.groupBy(templates ?? [], (item) => item.shelf);
  const layer = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className="composer-attach"
        popoverTarget="prompt-library"
        disabled={disabled}
        aria-label="Open spellbook"
        title="Open spellbook (/) · Type $ for skills"
      >
        <svg
          viewBox="0 0 20 20"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M10 6Q6 3 1.5 4v12Q6 15 10 18q4-3 8.5-2V4Q14 3 10 6v12M7 7l-2 6" />
        </svg>
        <span className="composer-tool-label">{spawn ? "Prompts" : "Spells"}</span>
      </button>
      <div
        popover="auto"
        className="prompt-library"
        id="prompt-library"
        ref={layer}
        onToggle={(event) => {
          const visible = event.newState === "open";
          setOpen(visible);
          if (!visible) {
            setFilter("");
            setShelf("");
          }
          if (visible && matchMedia("(pointer: fine)").matches) layer.current?.querySelector("input")?.focus();
        }}
      >
        <div className="prompt-filter">
          <h2>Spellbook</h2>
          <input
            type="search"
            placeholder="Find a spell"
            aria-label="Find a spell"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !["Enter", "ArrowDown"].includes(e.key)) return;
              e.preventDefault();
              const first = layer.current?.querySelector("button");
              if (e.key === "Enter") first?.click();
              else first?.focus();
            }}
          />
          <select aria-label="Browse by situation" value={shelf} onChange={(event) => setShelf(event.target.value)}>
            <option value="">All spells · Browse by situation</option>
            {[...shelves].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="spell-shelves" key={JSON.stringify([root, filter, shelf])}>
          {[...groups].map(([name, items]) => (
            <section key={name}>
              <h3>
                {name}
                <span className="count">{items.length}</span>
              </h3>
              {items.map((item) => (
                <SpellRow
                  key={item.id}
                  item={item}
                  root={root}
                  insert={() => {
                    layer.current?.hidePopover();
                    choosePrompt(item.id, root);
                  }}
                />
              ))}
            </section>
          ))}
          {!templates?.length && (
            <p className="empty" role="status">
              {catalog?.length ? "No matching spells" : templates ? "No spells" : "Loading…"}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function DraftSize({ expanded, toggle }: { expanded: boolean; toggle: () => void }) {
  const label = expanded ? "Collapse draft" : "Expand draft";
  return (
    <button
      className="composer-attach draft-size"
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      onClick={toggle}
    >
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d={expanded ? "M2 9h5v5m2-12v5h5M7 9l-5 5m7-7 5-5" : "M2 9v5h5m2-12h5v5M2 14l5-5m2-2 5-5"} />
      </svg>
    </button>
  );
}

function useDraftRoot(anchor: ComposerAnchor | null) {
  const root = useViewRoot();
  return anchor?.root ?? root;
}

function anchorable(context: string, base: Addressee | null, name: string, placed: Placement | null) {
  return (
    base?.kind === "trajectory" &&
    base.name === name &&
    !placed?.to &&
    (context.startsWith("agent:") || context.startsWith("codebase:"))
  );
}

function recallHistory(context: string, anchor: ComposerAnchor | null) {
  const sent = read<Message[]>(SENT + context, []);
  return anchor ? sent.filter((m) => !m.fresh && !m.portable) : sent;
}

function draftFor(context: string, root: string, draft = readDraft(context)) {
  // An attachment can arrive while its composer is unmounted. Never silently
  // assign pre-existing words or files to a new holder on reopening.
  if (context.startsWith("agent:") && needsPagePin(draft) && draft.pageId === undefined)
    return { ...draft, pageId: "" };
  if (context !== LAUNCH || draft.fresh || draft.portable) return draft;
  // An empty launch URL is safe to revisit, including after a successful send.
  return { ...draft, fresh: { name: "", model: "", effort: "", cwd: root, suggested: true } };
}
function openProjectLaunch(context: string, cwd: string | undefined) {
  // Let the project switch to its own new-agent draft before touching the message.
  if (cwd) {
    const query = new URLSearchParams(context.slice("codebase:".length));
    query.set("agent", "new");
    const target = `codebase:${query}`;
    const draft = readDraft(target);
    if (!draft.fresh && emptyForRecall(draft))
      draftStore(target).save({ ...draft, fresh: { name: "", model: "", effort: "", cwd } });
    else if (draft.fresh?.cwd !== cwd)
      api.showRefusal("Your new-agent draft uses a different directory. Park it or change its directory here.");
  }
  setParam("agent", "new");
}
function hasModelSettings(fresh: Fresh | null) {
  return fresh && (fresh.name || fresh.model || fresh.effort || fresh.additionalModels?.length);
}
function untouchedLaunch(draft: Message, fresh: Fresh) {
  return (
    fresh.suggested &&
    !fresh.partial &&
    !hasModelSettings(fresh) &&
    emptyForRecall(draft) &&
    !draft.launchCheck &&
    !draft.deliveryCheck &&
    noLaunchAudience(draft)
  );
}
function noLaunchAudience(draft: Message) {
  return (
    !draft.portable &&
    !draft.placed &&
    !draft.acts.length &&
    draft.task === null &&
    draft.broadcast === null &&
    !draft.to.length &&
    !draft.fixedTo?.length
  );
}
function chatDraftBlocked(message: Message, agent: api.TrajectoryInfo | undefined) {
  if (!noLaunchAudience(message) || message.launchCheck || message.deliveryCheck) return true;
  if (agent) return !!message.fresh || stalePage(message, agent.name, agent.id);
  return Boolean(message.fresh?.partial || message.fresh?.additionalModels?.length);
}

// Captions and images added outside the composer must land together, only in
// the chosen agent's own draft. Never adopt an old page or a retry's audience.
export function prepareChatDraft(agent: api.TrajectoryInfo | undefined, root: string) {
  const context = agent ? `agent:${agent.name}` : LAUNCH;
  const store = draftStore(context);
  const snapshot = store.snapshot();
  if (snapshot.sending || snapshot.uploading) throw new Error("That draft is busy. Try again in a moment.");
  const message = draftFor(context, root, snapshot.message);
  if (chatDraftBlocked(message, agent))
    throw new Error("That draft has other recipients or a pending action. Finish or park it first.");
  return {
    attached: message.attachments,
    append(file: Message["attachments"][number], caption: string) {
      if (store.snapshot() !== snapshot) throw new Error("The draft changed. Review it before trying again.");
      // Leave the cursor in the human's words, above the reference. Delivery
      // trims the blank writing line if they choose to send only the image.
      const text = `${message.text}\n\n${caption}`;
      const { end, top } = store.range ?? { end: message.text.length, top: 0 };
      const next = { ...message, text, attachments: [...message.attachments, file] };
      store.save(pinPage(next, agent?.name ?? null, agent?.id));
      store.range = { start: end, end, direction: "none", top };
    },
  };
}
// A suggested brief is for a fresh agent only. Never fold a launch draft, its audience or a pending upload into it.
function draftNewAgent(cwd: string, text: string) {
  const store = draftStore(LAUNCH);
  const { message, uploading, sending } = store.snapshot();
  const draft = draftFor(LAUNCH, cwd, message);
  if (uploading || sending || !draft.fresh || !untouchedLaunch(draft, draft.fresh)) {
    api.showRefusal("Your new-agent draft is in use. Stash or finish it before drafting another request.");
    return;
  }
  store.save({ ...draft, text, fresh: { ...draft.fresh, cwd, suggested: false } });
  setParam("compose", "new");
}
function openLaunch(cwd: string | undefined, fallback: string, brief?: string) {
  const root = cwd ?? fallback;
  if (brief) return draftNewAgent(root, brief);
  draftStore(LAUNCH).save(launchIn(draftFor(LAUNCH, root), root, !cwd));
  setParam("compose", "new");
}
function launchIn(draft: Message, root: string, suggested: boolean) {
  const fresh = draft.fresh;
  if (fresh && untouchedLaunch(draft, fresh)) {
    return { ...draft, fresh: { ...fresh, cwd: root, suggested, reviewRoot: undefined } };
  } else if (fresh && root) {
    return { ...draft, fresh: { ...fresh, reviewRoot: root === fresh.cwd ? undefined : root } };
  }
  return draft;
}
// Prepare the peer's own draft before mounting its editor. A launch must
// never land in the previously visible conversation or an anchored draft.
export function prepareRemoteLaunch(root: string, cwd?: string) {
  const store = draftStore("network:new");
  const { message, sending, uploading } = store.snapshot();
  if (sending || uploading) throw new Error("Your new-agent draft is busy. Try again in a moment.");
  const draft = draftFor(LAUNCH, cwd ?? root, message);
  if (cwd && !draft.fresh) throw new Error("Finish or stash your saved prompt before starting another agent.");
  releaseComposer();
  store.save(cwd ? launchIn(draft, cwd, true) : draft);
}
function closeLaunch() {
  const url = new URL(location.href);
  url.searchParams.delete("compose");
  go(url.pathname + url.search, true);
}
type ComposerProps = {
  anchor: ComposerAnchor | null;
  away: boolean;
  state?: HostState | undefined;
  to: Addressee | null;
  context: string;
  input: RefObject<HTMLTextAreaElement | null>;
  handle: RefObject<ComposerHandle | null>;
  live: boolean;
  onActs: (acts: ViewAct[]) => void;
  onAdvance?: (name: string) => void;
  codebase?: boolean;
};

// A host can start with one idle agent already selected. This is a hint for
// that unused recipient, not evidence that the person or workspace is new.
function unusedRoot(t: api.TrajectoryInfo) {
  if (t.sideThread || t.parent || t.started_by || t.starterRetired || t.detached) return false;
  return t.state === "idle" && t.last_seq === null && !t.inference && !t.addressed && !t.pending;
}
function readyForFirstMessage(state: HostState, t: api.TrajectoryInfo) {
  if (t.held || t.interrupted || t.directoryError || t.last_completion || t.select_wait) return false;
  return unusedRoot(t) && !state.tasks.length && needOf(state, t) === 4;
}
function localNucleusHome() {
  return !networkPeer && !pane && !location.search && [paths.home, paths.nucleus()].includes(location.pathname);
}

function stalePage(message: Message, pageName: string | null, pageId: string | undefined) {
  return Boolean(pageName && needsPagePin(message) && (!pageId || message.pageId !== pageId));
}
function draftPage(
  context: string,
  to: Addressee | null,
  state: HostState | undefined,
  anchor: ComposerAnchor | null,
  message: Message,
) {
  const pageName = context.startsWith("agent:") ? context.slice(6) : null;
  const id = pageName && state ? indexOf(state).byName.get(pageName)?.id : undefined;
  const pageId = to?.kind === "trajectory" && to.name === pageName && (!anchor || anchor.id === id) ? id : undefined;
  const pageStale = stalePage(message, pageName, pageId);
  return { pageName, pageId, pageStale };
}
function useClassicNotice(context: string) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const earlier = classicNotice(context);
  const noticeKey = earlier === "stash" ? "stash" : `draft:${context}`;
  const notice = earlier && !dismissed.includes(noticeKey) ? earlier : null;
  return { notice, dismissNotice: () => setDismissed((keys) => [...keys, noticeKey]) };
}
function usePromptStash(message: Message) {
  const [stash, setStash] = useState(listStash);
  useEffect(() => {
    const refresh = (e: StorageEvent) => {
      if (stashChanged(e)) setStash(listStash());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const [parked, setParked] = useState("");
  useEffect(() => {
    if (!parked) return;
    const timeout = setTimeout(() => setParked(""), 3000);
    return () => clearTimeout(timeout);
  }, [parked]);
  const [stashOpen, setStashOpen] = useState(false);
  const justSaved = Boolean(parked && stash[0]?.id === parked && !stashOpen && !message.text);
  const [stashError, setStashError] = useState("");
  return { stash, setStash, setParked, stashOpen, setStashOpen, justSaved, stashError, setStashError };
}
function useFreshCatalog(fresh: Fresh | null, state: HostState | undefined) {
  return useLaunchCatalog(Boolean(fresh), state?.modelRevision);
}

export function Composer({
  anchor,
  away,
  state,
  to,
  context,
  input,
  handle,
  live,
  onActs,
  onAdvance,
  codebase,
}: ComposerProps) {
  const viewRoot = useDraftRoot(anchor);
  const draft = draftStore(context);
  const subscribe = useCallback((listener: () => void) => draft.subscribe(listener, window), [draft]);
  const snapshot = useSyncExternalStore(subscribe, draft.snapshot);
  const { stored: draftStored, earlier } = snapshot;
  const sending = Boolean(snapshot.sending);
  const message = useMemo(() => draftFor(context, viewRoot, snapshot.message), [context, viewRoot, snapshot.message]);
  function currentDraft() {
    return draftFor(context, viewRoot, draft.snapshot().message);
  }
  function replaceMessage(next: Message) {
    draft.save(next);
  }
  const { pageName, pageId, pageStale } = draftPage(context, to, state, anchor, message);
  function setMessage(edit: (m: Message) => Message) {
    replaceMessage(pinPage(edit(currentDraft()), pageName, pageId));
  }
  const { notice, dismissNotice } = useClassicNotice(context);
  const launching = context === LAUNCH;
  const spawnPage = Boolean((launching || message.fresh) && !codebase && state);
  const [shownFor, setShownFor] = useState(context);
  const generation = paneGeneration();
  function stillShowing() {
    return generation === paneGeneration() && currentContext.current === shownFor;
  }
  useAttachmentPositions(message.refs);
  const placed = message.placed ?? null;
  const [offered, setOffered] = useState<Placed | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [recorded, setRecorded] = useState<string | null>(null);
  const [done, setDone] = useState<Done[]>([]);
  const [allDone, setAllDone] = useState(false);
  const [recall, setRecall] = useState<{ index: number; original: Message; shown: Message } | null>(null);
  const [caret, setCaret] = useState(0);
  useDraftRange(draft, message.text, input, setCaret);
  const [skillStart, setSkillStart] = useState(-1);
  const [closedAt, setClosedAt] = useState(-1);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const caretNext = useRef<number | null>(null);
  const tiers = useTiers(state);
  const prepareAdvance = useNetworkAdvance(state, onAdvance);
  const promptRequest = useRef(0);
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  const [promptError, setPromptError] = useState("");
  const { stash, setStash, setParked, stashOpen, setStashOpen, justSaved, stashError, setStashError } =
    usePromptStash(message);
  const [pasteOffer, setPasteOffer] = useState<{ text: string; start: number; value: string } | null>(null);
  const currentContext = useRef(context);
  currentContext.current = context;
  const [postConflict, warnPost] = useState<Message>();
  const [launches, setLaunches] = useState<string[]>([]);

  // Accepted view drafts travel with their message; only the pending offer is transient.
  const [underlay, setUnderlay] = useState<{
    context: string;
    offered: Placed | null;
    expanded: boolean;
    paste: typeof pasteOffer;
  } | null>(null);
  if (context !== shownFor) switchDraft();
  function switchDraft() {
    const resume = underlay?.context === context ? underlay : { expanded: false, offered: null, paste: null };
    setUnderlay(launching ? { context: shownFor, offered, expanded, paste: pasteOffer } : null);
    setExpanded(resume.expanded);
    setShownFor(context);
    if (shownFor !== LAUNCH) setRecorded(null);
    setDone([]);
    setAllDone(false);
    setRecall(null);
    setOffered(resume.offered);
    setStashOpen(false);
    setParked("");
    setStashError("");
    setPasteOffer(resume.paste);
    if (shownFor !== LAUNCH) setLaunches([]);
  }

  useLayoutEffect(() => {
    if (caretNext.current === null || !input.current) return;
    // Picking @new replaces the inline field with the first-message editor.
    if (spawnPage && document.activeElement === document.body) focusDraft(input.current);
    input.current.setSelectionRange(caretNext.current, caretNext.current);
    setCaret(caretNext.current);
    caretNext.current = null;
  });

  useLayoutEffect(() => {
    if ((launching || context === "network:new") && !matchMedia("(pointer: coarse)").matches)
      focusDraft(input.current, { preventScroll: true });
  }, [launching, context]);
  const attachments = useComposerAttachments(draft, snapshot, setMessage);
  const update = (change: Partial<Message>) => setMessage((m) => ({ ...m, ...change }));
  const { base, task, taskInfo, broadcast, agents, reached, addressed } = addressingOf(message, to, state);
  const delivery = resolveDelivery(message, agents, state, anchor, pageName);
  const publication = usePublication(message, delivery.targets, task);
  useCodebaseAudience(() => audienceLabel(message.fresh, reached, task, anchor));
  const project = composerProject(message.fresh, viewRoot);
  usePublishPromptRoot(project);
  const [focused, setFocused] = useState(false);
  // Clear offers and deferred insertions, never the shared draft or its send
  // lock. Context and URL can both stay identical on sibling activation.
  useLayoutEffect(() => {
    function reset() {
      ++promptRequest.current;
      caretNext.current = null;
      setFocused(false);
      setSkillStart(-1);
      setUnderlay(null);
      setOffered(null);
      setPasteOffer(null);
      setStashOpen(false);
      setRecall(null);
      warnPost(undefined);
    }
    addEventListener("paneactivate", reset);
    return () => removeEventListener("paneactivate", reset);
  }, []);
  const token = tokenAt(message.text, caret, skillStart);
  const { open, query, roots, folder, leaf, entriesOf } = mentionContext(
    live && focused,
    sending,
    token,
    closedAt,
    taskInfo,
    project,
    agents,
  );

  const promptOpen = pickerOpen(open, token, "prompt");
  const mentionOpen = pickerOpen(open, token, "mention");
  const skillOpen = pickerOpen(open, token, "skill");
  const skills = useSkills(skillOpen, project);
  const prompts = usePrompts(promptOpen, project);
  const entries = useMentionEntries(mentionOpen ? entriesOf : null, query);
  const searchingEntries = awaitingEntries(mentionOpen, entriesOf, entries);

  // A response belongs to the exact draft and caret where it was requested.
  useLayoutEffect(() => {
    setLoadingPrompt(false);
    setPromptError("");
    return () => void ++promptRequest.current;
  }, [context, message.text, live, project, generation]);

  const listed = useMentionDirectories(mentionOpen, project, roots, folder);

  function replaceToken(insert: string) {
    const text = message.text.slice(0, token!.start) + insert + message.text.slice(caret);
    caretNext.current = token!.start + insert.length;
    return text;
  }

  function pickAgent(name: string, id?: string) {
    if (agents.includes(name)) return update({ text: replaceToken("") });
    setMessage((m) => ({
      ...m,
      text: replaceToken(`@${name} `),
      to: [...new Set([...m.to, name])],
      ...(id && { recipientIds: { ...m.recipientIds, [name]: id } }),
    }));
  }

  function pickFresh(name: string) {
    if (anchor) return void api.showRefusal(`Unanchor from ${anchor.name} before starting a new agent.`);
    setMessage((m) => ({ ...m, text: replaceToken(""), fresh: { cwd: viewRoot, name, model: "", effort: "" } }));
  }

  async function pickFile(path: string) {
    const request = promptRequest.current;
    const at = await api.pathAt(path, project).catch(() => ({ revision: undefined }));
    if (request !== promptRequest.current) return;
    const text = replaceToken("");
    addRefs([`file:${path}${at.revision ? `@${at.revision}` : ""}`], { text });
  }

  const expand = (value: string) => expandReference(value, state?.referenceRules?.rules);
  function addRefs(refs: string[], change: Partial<Message> = {}) {
    setMessage((m) => includeRefs({ ...m, ...change }, refs.map(expand)));
  }

  function expandPrompt(id: string, start: number, end: number) {
    if (!live) return;
    // Refocusing from the prompt library can dispatch select after the request starts.
    // Compare the actual DOM selection, not a render's potentially stale caret.
    const area = input.current!;
    const { selectionStart, selectionEnd } = area;
    const request = ++promptRequest.current;
    setLoadingPrompt(true);
    setPromptError("");
    api.prompt(id, project).then(
      ({ text }) => {
        if (request !== promptRequest.current) return;
        setLoadingPrompt(false);
        if (area.selectionStart !== selectionStart || area.selectionEnd !== selectionEnd) return;
        const expanded = message.text.slice(0, start) + text + message.text.slice(end);
        setClosedAt(tokenAt(expanded, start + text.length)?.start ?? -1);
        caretNext.current = start + text.length;
        // Text only: not a send, operation, reference or recipient selection.
        setMessage((m) => ({ ...m, text: m.text.slice(0, start) + text + m.text.slice(end) }));
      },
      (error: unknown) => {
        if (request !== promptRequest.current) return;
        setLoadingPrompt(false);
        setPromptError(error instanceof Error ? error.message : "Could not read spell");
      },
    );
  }

  function pickSkill(instruction: string) {
    setSkillStart(-1);
    update({ text: replaceToken(instruction + (caret === message.text.length ? " " : "")) });
  }

  const rows = pickerRows(open, prompts, skills, query, token, expandPrompt, pickSkill, () =>
    mentionRows({
      query,
      viewRoot,
      taskInfo,
      open: mentionOpen,
      state,
      agents,
      message,
      base,
      roots,
      project,
      listed,
      token,
      leaf,
      entries,
      searchingEntries,
      update,
      replaceToken,
      pickFile,
      addRefs,
      pickAgent,
      pickFresh,
    }),
  );
  const skillStatus = skillMessage(skillOpen, rows, skills);
  const at = Math.min(active, rows.length - 1);

  useEffect(() => setActive(0), [query, open]);

  useLayoutEffect(() => {
    const layer = list.current;
    if (!layer) return;
    if (!open || (!rows.length && !skillStatus)) return void (layer.matches(":popover-open") && layer.hidePopover());
    const area = input.current!;
    const position = () => placePicker(layer, area, token!.start);
    position();
    layer.querySelector(`[aria-selected="true"]`)?.scrollIntoView({ block: "nearest" });
    const viewport = visualViewport;
    addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    area.addEventListener("scroll", position);
    area.form?.addEventListener("scroll", position);
    return () => {
      removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      area.removeEventListener("scroll", position);
      area.form?.removeEventListener("scroll", position);
    };
  });

  // The draft keeps the references it brought, so Discard takes away those and no reference the human picked.
  function acceptDraft(next: Placed) {
    if (anchor && next.to) return void api.showRefusal(`Unanchor from ${anchor.name} before using an addressed draft.`);
    const refs = [...(next.refs ?? []), reference(next)];
    addRefs(refs, {
      text: next.text,
      placed: placementOf(
        next,
        refs.filter((ref) => !message.refs.includes(ref)),
      ),
    });
    setOffered(null);
    setEditing(false);
  }

  function appendDraft(next: Placed) {
    addRefs([...(next.refs ?? []), reference(next)], { text: `${message.text}\n\n${next.text}` });
    setOffered(null);
    input.current?.focus();
  }

  function discard() {
    const before = message;
    const attribution = placed;
    const after = { ...message, text: "", refs: message.refs.filter((ref) => !placed!.refs.includes(ref)) };
    delete after.placed;
    if (!needsPagePin(after)) delete after.pageId;
    writeOrigin(() => after);
    offerUndo("Discarded view draft", () => {
      // An Undo offered before anchoring must not replace the new recipient.
      if (attribution?.to && composerAnchor()) return api.showRefusal("Unanchor before restoring an addressed draft.");
      // Never overwrite newer words, recipients, attachments or acts.
      if (JSON.stringify(readDraft(shownFor)) !== JSON.stringify(after)) return;
      writeOrigin(() => before);
    });
  }

  // A draft or an act lands only for its own task, or an agent on it, or from an agent's own view, which only its page
  // shows. A draft lands only in an empty field; otherwise it waits as an offer, so text the human read never changes
  // under Send.
  const mine = (from: { task: number | null }) =>
    !sending &&
    !launching &&
    (from.task === null ||
      task === from.task ||
      Boolean(state?.tasks.find((t) => t.id === from.task)?.participants.some((p) => agents.includes(p.name))));
  // The pending acts as of the last propose or withdraw, which a view can call twice before the next render.
  const pending = useRef(message.acts);
  pending.current = message.acts;
  useEffect(() => {
    handle.current = {
      attachment: {
        key: JSON.stringify([generation, shownFor, pageId]),
        async add(file) {
          if (!live || !stillShowing() || pageStale) throw new Error("Reconnect or reopen this draft to attach.");
          if (!(await attachments.add([file])))
            throw new Error(draft.snapshot().error || "The draft is busy. Try again in a moment.");
        },
      },
      draft: (next) => {
        if (!mine(next)) return;
        const draft = pinViewDraft(next, state);
        if (message.text.trim() || (anchor && draft.to)) setOffered(draft);
        else acceptDraft(draft);
      },
      propose: (act) => {
        if (!mine(act) || !canPropose(act.operation) || grants(act)) return;
        const same = pending.current.find(
          (a) =>
            a.path === act.path &&
            a.revision === act.revision &&
            a.operation === act.operation &&
            JSON.stringify(a.params) === JSON.stringify(act.params),
        );
        if (same) return same.id;
        const id = crypto.randomUUID();
        const proposed = { ...act, id, endpoint: operationPath(act.operation) };
        if (act.direct) void commitDirect(proposed);
        else {
          pending.current = [...pending.current, proposed];
          setMessage((m) => ({ ...m, acts: [...m.acts, proposed] }));
        }
        return id;
      },
      withdraw: (id) => (
        (pending.current = pending.current.filter((a) => a.id !== id)),
        setMessage((m) => ({ ...m, acts: m.acts.filter((a) => a.id !== id) }))
      ),
      pick: (ref) => {
        if (sending) return false;
        addRefs([ref]);
        return true;
      },
      insert: (text) => {
        if (sending) return;
        setMessage((m) => ({ ...m, text: text + m.text }));
        focusDraft(input.current);
      },
      quote: (words, ref) => {
        if (sending) return;
        setMessage((m) => ({
          ...includeRefs(m, [expand(ref)]),
          text: `${words.trim().replace(/^/gm, "> ")}\n\n${m.text}`,
        }));
        focusDraft(input.current);
      },
      annotate: (text, ref) => {
        if (!live || sending || input.current?.form?.hasAttribute("aria-busy")) return false;
        setMessage((m) => ({
          ...includeRefs(m, [ref].flat().map(expand)),
          text: m.text ? `${m.text}\n\n${text}` : text,
        }));
        focusDraft(input.current);
        return true;
      },
      toParticipants: (next) => {
        if (sending || shownFor !== `task:${next}`) return;
        focusDraft(input.current);
        const participants = Boolean(taskInfo?.participants.length);
        // A direct or quiet draft belongs to its existing audience. Never widen it.
        if (hasSeparateAudience(message) || (hasWords(message) && !broadcast && participants)) {
          warnPost(message);
          return;
        }
        update({ broadcast: participants });
      },
    };
    newAgent = openNewAgent;
    if (newAgentPending) {
      newAgent(newAgentPending);
      newAgentPending = null;
    }
    focusNow = () => {
      if (focusFor !== shownFor || sending || input.current?.closest("[inert]")) return;
      focusFor = null;
      focusDraft(input.current);
    };
    focusNow();
    insertPrompt = (id, root) => {
      if (root !== project) return;
      const area = input.current;
      if (!area || !live || sending) return;
      focusDraft(area);
      const start = area.selectionStart;
      const end = area.selectionEnd;
      expandPrompt(id, start, end);
    };
    return () => {
      handle.current = null;
      newAgent = focusNow = insertPrompt = null;
    };
  });

  // Don't encode a one-time request to browse in the saved draft or URL.
  const browseOnOpen = useRef(false);
  function browseFolder() {
    const picker = input.current?.form?.querySelector<HTMLButtonElement>('button[popovertarget="agent-directories"]');
    if (picker) picker.click();
    else api.showRefusal("Finish or stash your saved prompt before choosing a new agent folder.");
  }
  useLayoutEffect(() => {
    if (!browseOnOpen.current || !launching) return;
    browseOnOpen.current = false;
    browseFolder();
  }, [launching]);
  function openNewAgent(location: AgentLocation) {
    const { cwd, suggested } = location;
    if (anchor) return void api.showRefusal(`Unanchor from ${anchor.name} before starting a new agent.`);
    if (sending) return;
    if (codebase && codebaseAgent() !== "new") return openProjectLaunch(context, cwd);
    if (codebase || networkNew()) return configureInlineAgent(cwd, suggested);
    openStandaloneAgent(location);
  }
  function openStandaloneAgent({ cwd, suggested, brief, chooseFolder }: AgentLocation) {
    if (launching && !cwd) return chooseFolder ? browseFolder() : focusDraft(input.current);
    browseOnOpen.current = !!chooseFolder;
    openLaunch(cwd, suggested ?? viewRoot, brief);
  }
  function configureInlineAgent(cwd: string | undefined, suggested: string | undefined) {
    setMessage((m) => ({
      ...m,
      fresh: {
        ...(m.fresh ?? { name: "", model: "", effort: "" }),
        cwd: cwd ?? m.fresh?.cwd ?? suggested ?? viewRoot,
      },
    }));
    if (!codebase || !revealCodebaseComposer(true)) focusDraft(input.current);
  }
  // Wait until the new, project-specific draft and its composer handle are installed.
  useEffect(() => {
    if (!anchor && codebase && codebaseAgent() === "new") newAgent?.({ suggested: viewRoot });
  }, [shownFor, codebase, viewRoot, anchor]);

  // Runs each pending act in order as the human; a refused one stays with the host's refusal and the rest still run.
  async function commit(acts: Act[]) {
    const left: Act[] = [];
    const refs: string[] = [];
    for (const [index, act] of acts.entries()) {
      // Persist the uncertain state BEFORE dispatch. A reload must never retry a write with a lost reply.
      const replace = (next: Act) =>
        writeOrigin((m) => ({ ...m, acts: m.acts.map((a) => (a.id === act.id ? next : a)) }));
      const stored = writeOrigin((m) => {
        const pending = m.acts.find((a) => a.id === act.id);
        if (!pending || pending.uncertain) return null;
        return { ...m, acts: m.acts.map((a) => (a === pending ? checking(a) : a)) };
      });
      if (!stored) {
        // A missing or already uncertain step is not ours to rewrite. A quota failure is safe to retry.
        if (stored === false) {
          const refused = "Not run. Free tab storage or attach large text, then submit again.";
          const failed = { ...act, refused };
          replace(failed);
          left.push(failed, ...acts.slice(index + 1));
        } else left.push(...acts.slice(index));
        break;
      }
      const result = await commitViewAct(act);
      if (result.error !== undefined) {
        const failed = { ...act, refused: result.error, uncertain: "uncertain" in result && result.uncertain === true };
        replace(failed);
        left.push(failed);
        if (failed.uncertain) {
          left.push(...acts.slice(index + 1));
          break;
        }
        continue;
      }
      const ref = result.ref;
      if (ref) refs.push(ref);
      if (stillShowing()) setDone((d) => [...d, { act, status: "recorded", ref }]);
      writeOrigin((m) => ({
        ...m,
        refs: ref && hasWords(message) ? [...new Set([...m.refs, ref])] : m.refs,
        acts: m.acts.filter((a) => a.id !== act.id),
      }));
    }
    return { left, refs };
  }

  // An act from a view revision the human lets act directly: done at once, its refusal shown where its record would be.
  async function commitDirect(act: Act) {
    setDone((d) => [...d, { act, status: "pending" }]);
    const result = await commitViewAct(act);
    const answer: Done =
      result.error !== undefined
        ? { act, status: "refused", refused: result.error }
        : { act, status: "recorded", ref: result.ref };
    setDone((d) => d.map((x) => (x.act.id === act.id ? answer : x)));
  }

  const pendingActs = message.acts.map((act) => ({ act, refused: actRefusal(act, sending) }));
  const viewActs: ViewAct[] = [
    ...done.map(({ act, status, ref, refused }) => ({
      ...act,
      status,
      ...(ref !== undefined && { record: ref }),
      ...(refused !== undefined && { refusal: refused }),
    })),
    ...pendingActs.map(({ act, refused }) => ({
      ...act,
      status: refused ? ("refused" as const) : ("pending" as const),
      ...(refused !== undefined && { refusal: refused }),
    })),
  ];
  const told = JSON.stringify(viewActs);
  useEffect(() => onActs(viewActs), [told]);

  const saying = hasPayload(message) && addressed;
  function needsLocalPicker() {
    return !anchor && !prepareAdvance && !message.fresh && (!codebase || saying);
  }
  const unread = useUnreadAdvance(state, tiers, to, codebase, viewRoot, needsLocalPicker());

  // Async steps retain their original store, even across navigation. A
  // detached sender cannot complete or clear a subsequent attempt.
  let sendingAs: symbol | null = null;
  function writeOrigin(fn: (m: Message) => Message | null) {
    const next = fn(currentDraft());
    if (!next) return;
    return draft.save(next, sendingAs);
  }

  // Commits the pending acts, then sends the words, if any, with the records the acts made; words wait while an act is refused.
  function afterSend(advance: boolean) {
    if (message.fresh) return;
    if (anchor || !advance) return followSend(soleRecipient(state, reached));
    if (prepareAdvance) return prepareAdvance();
    const target = unread.nextName();
    return target ? () => (onAdvance ?? writeTo)(target) : undefined;
  }
  const catalog = useFreshCatalog(message.fresh, state);
  const idleLaunch = isIdleLaunch();
  function isIdleLaunch() {
    return Boolean(
      spawnPage &&
      message.fresh &&
      !message.text.trim() &&
      !message.attachments.length &&
      !message.refs.length &&
      !message.acts.length,
    );
  }
  const invalidLaunch = launchInvalid();
  function launchInvalid() {
    if (message.fresh && !state?.model) return true;
    return Boolean(
      spawnPage &&
      state &&
      (Object.values(spawnIssues(state, message.fresh, task, catalog)).some(Boolean) ||
        (idleLaunch && (agents.length || task !== null))),
    );
  }
  // The other pane may have restored a parked draft with its own audience.
  // Don't let a still-anchored editor silently send somewhere else.
  function displacedAnchor() {
    return anchor && (message.fresh || message.portable || placed?.to);
  }
  function channelSupported() {
    return !broadcast || state?.passiveChannel;
  }
  function deliveryBlocked(explicitIdle = idleLaunch) {
    if (!stillShowing() || idleLaunch !== explicitIdle || !channelSupported()) return true;
    return Boolean(displacedAnchor() || message.launchCheck || invalidLaunch || pageStale || delivery.stale.length);
  }
  async function send(advance = false, explicitIdle = false) {
    if (deliveryBlocked(explicitIdle)) return;
    const words = message.text.trim();
    const saying = hasPayload(message);
    if (!canSend(live, message.acts.length, addressed, saying)) return;
    const field = input.current!;
    const form = field.form!;
    if (sendBlocked(form, loadingPrompt, attachments.busy())) return;
    const jump = afterSend(advance);
    const origin = location.href;
    const attempt = draft.begin("sending", window, snapshot.message);
    if (!attempt) return;
    sendingAs = attempt.token;
    try {
      field.focus({ preventScroll: true });
      const succeeded = await performSend(words, saying, advance);
      if (succeeded && stillHere(form, origin)) jump?.();
    } finally {
      attempt.finish();
    }
  }

  async function performSend(words: string, saying: boolean, advance: boolean) {
    if (message.acts.length) setRecorded(null);
    const committed = message.acts.length ? await commit(message.acts) : { left: [], refs: [] };
    if (committed.left.length || !addressed || !saying) return false;
    const refs = [...new Set([...message.refs, ...committed.refs])];
    const body = withReferences(words, refs);
    const sent = { ...message, refs, acts: [] };
    if (message.fresh) return sendFresh(message.fresh, body, sent, advance);
    return sendExisting(body, sent);
  }

  function guardLaunch(requested: string, selected: string) {
    // Spawn has no idempotency key. Persist the interruption guard *before* dispatch,
    // so even a tab reload cannot silently submit this same model again.
    const launchCheck = { name: requested, model: selected, at: Date.now() };
    if (!writeOrigin((m) => ({ ...m, launchCheck }))) {
      writeOrigin((m) => ({ ...m, launchCheck: undefined }));
      api.showRefusal("Couldn’t save launch progress. Free tab storage before starting this agent.");
      return false;
    }
    return true;
  }
  async function sendFresh(fresh: Fresh, body: string, sent: Message, advance: boolean) {
    const origin = location.href;
    let launched: unknown;
    const { model, effort, cwd } = fresh;
    const choices = [model, ...(fresh.additionalModels ?? [])];
    const started: string[] = [];
    for (const [i, selected] of choices.entries()) {
      const requested = i === 0 ? fresh.name.trim() : "";
      if (!guardLaunch(requested, selected)) return false;
      let response;
      try {
        response = await launchFresh(requested, selected, effort, body, sent);
      } catch {
        return false;
      }
      const result = confirmedLaunch(response, requested);
      if (!result) return false;
      const name = result.name;
      launched = result.id;
      started.push(name);
      remember(sent, [`agent:${name}`]);
      // Never retry an already accepted launch. Keep just the unsent choices in the draft.
      writeOrigin((m) => ({
        ...m,
        launchCheck: undefined,
        ...(i === choices.length - 1 && {
          portable: true,
          fixedTo: agents,
          recipientIds: delivery.ids,
          to: [],
          task,
          broadcast,
        }),
        fresh:
          i === choices.length - 1
            ? null
            : {
                name: "",
                partial: true,
                effort,
                cwd,
                model: choices[i + 1]!,
                additionalModels: choices.slice(i + 2),
              },
      }));
      reportLaunches(started);
    }
    if (!(await alsoSend(body, sent))) return false;
    finishSend(advance ? { name: "", model, effort, cwd } : null);
    navigateAfterLaunch(started, advance, launched, origin);
    return true;
  }

  function stillHere(form: HTMLElement | null, origin: string) {
    // The parent document still reports focus when its iframe owns the keys.
    // A late send must not redirect subsequent keystrokes into another draft.
    if (!document.hasFocus() || document.activeElement !== input.current) return false;
    return stillShowing() && form?.isConnected && location.href === origin;
  }
  function navigateAfterLaunch(started: string[], advance: boolean, launched: unknown, origin: string) {
    if (!stillHere(input.current, origin)) return;
    if (!launching || advance) return followLaunch(started, advance, codebase ? launched : undefined);
    if (started.length === 1 && typeof launched === "string" && followNewAgent()) go(paths.trajectory(launched), true);
    else closeLaunch();
  }
  function followNewAgent() {
    return (
      launching &&
      !networkFrame &&
      !pane &&
      !message.portable &&
      singleLaunch(message.fresh) &&
      !agents.length &&
      task === null
    );
  }
  function reportLaunches(started: string[]) {
    if (!stillShowing()) return;
    setRecorded(started.length === 1 ? `Started ${started[0]}` : null);
    setLaunches(started.length > 1 ? started.slice() : []);
  }

  async function deliver(body: string, sent: Message) {
    const params = {
      message: body,
      ...attachmentParams(sent),
      ...publication.params,
      to: delivery.targets,
      ...(task !== null && { task, broadcast }),
    };
    const payload = JSON.stringify(params);
    const previous = sent.deliveryCheck;
    const id = previous?.payload === payload ? previous.id : crypto.randomUUID();
    if (!writeOrigin((m) => ({ ...m, deliveryCheck: { payload, id } }))) {
      writeOrigin((m) => ({ ...m, deliveryCheck: previous }));
      api.showRefusal("Couldn’t save the retry ID. Free tab storage or attach large text as a file before sending.");
      return null;
    }
    try {
      const result = await operation("send", { ...params, id });
      if (result?.status === "accepted" || result?.status === "queued") return result;
    } catch {
      // Preserve the same ID for the same request, even across reloads.
    }
    return null;
  }

  async function alsoSend(body: string, sent: Message) {
    // The last confirmed launch already left only the extra audience in the draft.
    return (!agents.length && task === null) || Boolean(await deliver(body, sent));
  }

  function finishSend(fresh: Fresh | null = null) {
    attachments.dismiss();
    writeOrigin((m) => ({ ...EMPTY, fresh, acts: m.acts }));
    if (stillShowing()) {
      setExpanded(false);
      setPasteOffer(null);
      // The user may already be typing in another pane by the time a
      // slow send completes. Return focus only if it is still ours.
      if (document.hasFocus() && document.activeElement === document.body) focusFor = shownFor;
    }
  }

  async function sendExisting(body: string, sent: Message) {
    const result = await deliver(body, sent);
    if (!result) return false;
    remember({ ...sent, deliveryCheck: undefined });
    finishSend();
    if (stillShowing()) {
      setRecorded(result.text);
      setLaunches([]);
      if (launching) closeLaunch();
    }
    return true;
  }

  // Up recalls the last message to an addressee wherever it was written: here, on its agent's record or its task's page.
  function remember(sent: Message, more: string[] = []) {
    for (const key of new Set([
      shownFor,
      ...more,
      ...reached.map((name) => `agent:${name}`),
      ...(task === null ? [] : [`task:${task}`]),
    ]))
      write(SENT + key, [...read<Message[]>(SENT + key, []), { ...sent, reply: undefined }]);
    if (stillShowing()) setRecall(null);
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (skipDraftShortcut(event)) return;
    if (stashKey(event)) {
      event.preventDefault();
      stashAction();
      return;
    }
    if (pendingPromptKey(event)) return;
    if (mentionKey(event)) return;
    if (recallKey(event)) return;
    if (sendKey(event)) {
      event.preventDefault();
      void send(event.metaKey || event.ctrlKey);
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (expanded) setExpanded(false);
      else event.currentTarget.blur();
    }
  }

  function pendingPromptKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (loadingPrompt && ["Enter", "Tab", "Escape"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Escape") {
        ++promptRequest.current;
        setLoadingPrompt(false);
        setClosedAt(token?.start ?? -1);
      }
      return true;
    }
    return false;
  }

  function mentionKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open) return false;
    if (chooseRow(event)) return true;
    if (waitingForPicker(searchingEntries, promptOpen, prompts, skillStatus, skills, event.key)) {
      event.preventDefault();
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setSkillStart(-1);
      setClosedAt(token!.start);
      return true;
    }
    return false;
  }

  function chooseRow(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (rows.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        rows[at]?.pick();
        return true;
      }
    }
    return false;
  }
  function showRecall(sent: Message[], previous: typeof recall) {
    const next = previous ? Math.max(0, previous.index - 1) : sent.length - 1;
    const original = previous ? previous.original : message;
    const item = sent[next]!;
    // A launch is also remembered on each recipient. Recalling its words must never relaunch a team,
    // add historical recipients or change how the current task delivers a message.
    const shown = pinPage(
      { ...original, text: item.text, refs: item.refs ?? [], attachments: item.attachments ?? [] },
      pageName,
      pageId,
    );
    replaceMessage(shown);
    setRecall({ index: next, original, shown: draft.snapshot().message });
    caretNext.current = shown.text.length;
  }
  function recallKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Identity, not just equal text: attaching a file or changing a recipient commits the edit.
    const wasRecalled = recall?.shown === message;
    if (event.key === "ArrowUp" && !event.shiftKey && (emptyForRecall(message) || wasRecalled)) {
      const sent = recallHistory(shownFor, anchor);
      if (!sent.length) return false;
      event.preventDefault();
      showRecall(sent, wasRecalled ? recall : null);
      return true;
    } else if (event.key === "Escape" && wasRecalled) {
      event.preventDefault();
      setRecall(null);
      replaceMessage(recall.original);
      return true;
    }
    return false;
  }

  function stashBlocked() {
    return message.launchCheck || sending || attachments.busy() || loadingPrompt || message.acts.length || offered;
  }

  function focusStash() {
    const panel = input.current?.form?.querySelector(".spawn-compact-stash");
    if (panel instanceof HTMLDetailsElement && panel.offsetWidth) panel.open = true;
    input.current?.form?.querySelectorAll<HTMLInputElement>(".prompt-stash input").forEach((field) => {
      if (field.offsetWidth) field.focus();
    });
  }
  function stashAction() {
    if (stashBlocked()) return;
    if (spawnPage && !protectSetup && emptyForRecall(message)) {
      focusStash();
      return;
    }
    if (hasWords(message)) {
      try {
        setParked(
          parkDraft({
            context: shownFor,
            message: { ...message, recipientIds: delivery.ids },
            placed: null,
            delivery: { to: agents, task, broadcast },
          }).id,
        );
      } catch {
        setStashError("The tab has no room to park this draft. Your words are still here.");
        return;
      }
      setStashError("");
      writeOrigin(() => afterStash());
      setExpanded(false);
      setPasteOffer(null);
      setStash(listStash());
      setStashOpen(false);
      setRecall(null);
      focusDraft(input.current);
    } else {
      setParked("");
      setStashOpen((open) => !open);
    }
  }

  function afterStash(): Message {
    if (!spawnPage) return EMPTY;
    const cwd = message.fresh?.reviewRoot ?? project;
    return { ...EMPTY, fresh: { name: "", model: "", effort: "", cwd, suggested: message.fresh?.suggested } };
  }
  const restorationBlocked = cannotRestore();
  function cannotRestore() {
    return Boolean((spawnPage ? !emptyForRecall(message) : hasWords(message)) || stashBlocked());
  }
  const protectSetup = spawnPage && hasSetup();
  function hasSetup() {
    const fresh = message.fresh;
    return Boolean(hasModelSettings(fresh) || task !== null || agents.length || fresh?.cwd !== viewRoot);
  }
  function discardParked(id: string) {
    try {
      removeParked(id);
      setStash(listStash());
      setStashError("");
    } catch {
      setStashError("Could not remove this prompt from the stash.");
    }
  }
  function restoreParked(record: Parked, here: boolean) {
    if (restorationBlocked || (!here && (anchor || protectSetup))) return;
    if (!listStash().some((row) => row.id === record.id)) {
      setStash(listStash());
      return;
    }
    const restored = here ? restoreHere(record.message, spawnPage ? message : EMPTY) : portableDraft(record);
    const origin = parkedAttribution(record);
    delete restored.pageId;
    // A large prompt can fit once but not twice. Never delete the only
    // durable copy when restoring it exceeded tab storage.
    if (writeOrigin(() => pinPage({ ...restored, placed: origin }, pageName, pageId))) discardParked(record.id);
    else setStashError("The original prompt is still in your stash because the draft could not be saved.");
    setStashOpen(false);
    setRecall(null);
    caretNext.current = restored.text.length;
    requestAnimationFrame(() => {
      if (stillShowing()) focusDraft(input.current);
    });
  }

  async function attachPaste() {
    const offer = pasteOffer;
    if (!offer || message.text !== offer.value || sending || attachments.busy()) return;
    const added = await attachments.add([new File([offer.text], "pasted-text.txt", { type: "text/plain" })]);
    if (!added) return;
    const remove = (m: Message) =>
      m.text === offer.value
        ? { ...m, text: m.text.slice(0, offer.start) + m.text.slice(offer.start + offer.text.length) }
        : m;
    // Attachment completion and the next render may be batched; never replace the attachment list.
    setMessage(remove);
    if (stillShowing()) setPasteOffer(null);
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (sending) return;
    const files = clipboardFiles(event.clipboardData);
    if (files.length) {
      // Preserve a plain-text portion of a mixed clipboard payload.
      if (!event.clipboardData.getData("text/plain")) event.preventDefault();
      if (live && !event.currentTarget.form?.hasAttribute("aria-busy")) void attachments.add(files);
      return;
    }
    const pasted = event.clipboardData.getData("text").trim();
    const refs = pastedReferences(pasted, event.currentTarget, state?.referenceRules?.rules);
    if (refs) {
      event.preventDefault();
      addRefs(refs);
      return;
    }
    offerPaste(event);
  }

  function offerPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const raw = event.clipboardData.getData("text");
    if (raw.length < 12_000 || !live || sending) return;
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    const value = message.text.slice(0, selectionStart) + raw + message.text.slice(selectionEnd);
    caretNext.current = selectionStart + raw.length;
    edit(value, selectionStart + raw.length);
    setPasteOffer({ text: raw, start: selectionStart, value });
  }

  function edit(text: string, at: number, event?: InputEvent) {
    const nextStart = editedSkillStart(text, at, skillStart, event);
    setSkillStart(nextStart);
    setCaret(at);
    if (pasteOffer && text !== pasteOffer.value) setPasteOffer(null);
    if (closedAt >= 0 && tokenAt(text, at, nextStart)?.start !== closedAt) setClosedAt(-1);
    setMessage((m) => pruneRecipients(m, text));
  }

  // The chips say whom it reaches and where it is filed, so the control names only who gets it.
  function sendLabelOf() {
    return message.fresh
      ? message.fresh.additionalModels?.length
        ? `Start ${1 + message.fresh.additionalModels.length} agents${agents.length ? ` + send to ${agents.join(" + ")}` : ""}`
        : `Start ${[message.fresh.name || "a new agent", ...agents].join(" + ")}`
      : reached.length
        ? `Send to ${reached.join(" + ")}`
        : task !== null
          ? "Record"
          : "Send";
  }
  const sendLabel = sendLabelOf();
  const acts = message.acts.length;
  const label = makeSendLabel(acts, saying, sendLabel);
  const folded = isFolded(placed, editing);
  const why = inactiveReason(live);
  const addressing = isAddressing(acts, saying, reached, task, message.fresh);
  const shownDone = shownRecords(done, allDone);

  function renderCompleted() {
    return (
      <>
        {done.length > 0 && (
          <ol className="acts-done" role="status" data-all={allDone || undefined}>
            {done.length > FEW && (
              <li>
                <button
                  type="button"
                  className="link acts-more"
                  aria-expanded={allDone}
                  onClick={() => setAllDone(!allDone)}
                >
                  {allDone ? "fewer" : `${done.length - FEW} more`}
                </button>
              </li>
            )}
            {shownDone.map(({ act, status, ref, refused }) => (
              <li key={act.id} className="recorded" data-status={status}>
                <span className="label">{status}</span>
                <ActLine act={act} />
                {ref && <RefChip value={ref} />}
                {refused && <span className="act-refused">{refused}</span>}
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }
  function renderTaskChip() {
    return (
      <>
        {task !== null && (
          <span className="picked task-chip">
            <span className="addr">task {task}</span>
            <select
              name="delivery"
              aria-label="Delivery"
              value={broadcast ? "broadcast" : "quiet"}
              onChange={(e) => update({ broadcast: e.target.value === "broadcast" })}
            >
              <option value="quiet">Record only</option>
              <option value="broadcast">{state?.passiveChannel ? "Channel · passive" : "Update host to post"}</option>
            </select>
            {message.task === task && base?.kind !== "task" && (
              <button
                type="button"
                className="remove"
                aria-label={`Do not file on task ${task}`}
                onClick={() => update({ task: null })}
              >
                ×
              </button>
            )}
          </span>
        )}
      </>
    );
  }
  function renderAdditionalModels(fresh: Fresh) {
    return (
      <>
        {fresh.additionalModels?.map((model, i) => (
          <div className="additional-model" key={i}>
            <input
              placeholder={`Additional model ${i + 1}`}
              aria-label={`Additional model ${i + 1}`}
              list="new-agent-models"
              value={model}
              onChange={(e) =>
                update({
                  fresh: {
                    ...fresh,
                    additionalModels: fresh.additionalModels!.map((m, j) => (i === j ? e.target.value : m)),
                  },
                })
              }
            />
            <button
              type="button"
              className="btn model-remove"
              aria-label={`Remove model ${i + 1}`}
              onClick={() =>
                update({
                  fresh: {
                    ...fresh,
                    additionalModels: fresh.additionalModels!.filter((_, j) => i !== j),
                  },
                })
              }
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn small"
          onClick={() =>
            update({
              fresh: { ...fresh, additionalModels: [...(fresh.additionalModels ?? []), ""] },
            })
          }
        >
          + Model
        </button>
        {Boolean(fresh.additionalModels?.length) && (
          <p className="model-note">
            {fresh.additionalModels!.length + 1} agents receive the same prompt, references, attachments and effort. The
            host names extra agents and fills blank models.
          </p>
        )}
      </>
    );
  }
  function renderFreshChip() {
    return (
      <>
        {message.fresh && (
          <span className="picked starts">
            <button
              type="button"
              className="addr"
              popoverTarget="new-agent"
              aria-label="Name, model and effort of the new agent"
            >
              <span className="plus">+</span>
              {message.fresh.name || "New agent"}
              <span className="model" title={message.fresh.model || state?.model}>
                {freshDescription(message.fresh, state?.model)}
              </span>
            </button>
            <button
              type="button"
              className="remove"
              aria-label="Do not start a new agent"
              onClick={() => {
                update({ fresh: null });
                if (codebase && codebaseAgent() === "new") setParam("agent", null);
              }}
            >
              ×
            </button>
            <div
              popover="auto"
              id="new-agent"
              className="new-agent"
              onToggle={(e) => {
                if (e.newState === "open")
                  e.currentTarget.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
              }}
              onKeyDown={(e) => {
                // Editing launch settings must not implicitly submit the draft.
                if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing)
                  e.preventDefault();
              }}
            >
              <div className="form">
                <header>
                  <h2>New agent</h2>
                </header>
                <label>
                  Name{" "}
                  <input
                    name="name"
                    value={message.fresh.name}
                    placeholder="the host picks one"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => update({ fresh: { ...message.fresh!, name: e.target.value } })}
                  />
                </label>
                <label>
                  Model
                  <input
                    name="model"
                    list="new-agent-models"
                    value={message.fresh.model}
                    placeholder={state?.model ? `${state.model} (host default)` : "No default model"}
                    autoComplete="off"
                    onChange={(e) => update({ fresh: { ...message.fresh!, model: e.target.value } })}
                  />
                </label>
                <datalist id="new-agent-models">
                  {catalog.map((m) => (
                    <option key={m.model} value={m.model} />
                  ))}
                </datalist>
                {renderAdditionalModels(message.fresh)}
                <label>
                  Effort
                  <select
                    name="effort"
                    value={message.fresh.effort}
                    onChange={(e) => update({ fresh: { ...message.fresh!, effort: e.target.value } })}
                  >
                    <option value="">Default · {state?.defaultEffort}</option>
                    {EFFORTS.map((e) => (
                      <option key={e}>{e}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn launch-done"
                  popoverTarget="new-agent"
                  popoverTargetAction="hide"
                  onClick={() => focusDraft(input.current)}
                >
                  Done
                </button>
              </div>
            </div>
          </span>
        )}
      </>
    );
  }
  function openMentions() {
    // Append at a word boundary without replacing the draft's selection or words.
    const words = message.text;
    const start = words.length && !/\s$/.test(words) ? `${words} ` : words;
    const text = `${start}@`;
    input.current?.focus();
    caretNext.current = text.length;
    setClosedAt(-1);
    edit(text, text.length);
  }
  function toggleSize() {
    setExpanded(!expanded);
    input.current?.focus({ preventScroll: true });
  }
  function renderDirectory() {
    const fresh = message.fresh;
    if (!fresh || !state) return null;
    return (
      <DirectoryPicker
        state={state}
        cwd={fresh.cwd ?? ""}
        root={viewRoot}
        disabled={!live || sending}
        choose={(cwd) => update({ fresh: { ...fresh, cwd, suggested: false, reviewRoot: undefined } })}
      />
    );
  }
  const route = place();
  const otherChat = readingChat();
  function readingChat() {
    if (!away || !anchor || route.view !== "trajectory") return undefined;
    return state?.trajectories.find((t) => t.id === route.name || t.name === route.name);
  }
  // An unobstructed one-to-one draft may use the compact layout. A plain reply
  // keeps the same geometry while typing; only an empty field can be resting.
  function clearOfWarnings() {
    return (
      !notice &&
      !earlier &&
      !pageStale &&
      draftStored &&
      !attachments.uploading &&
      !attachments.error &&
      !promptError &&
      !loadingPrompt &&
      !stashError
    );
  }
  function plainConversation() {
    return (
      base?.kind === "trajectory" &&
      reached.length === 1 &&
      task === null &&
      !message.to.length &&
      !message.fixedTo?.length
    );
  }
  function compactDraft() {
    return (
      clearOfWarnings() && plainConversation() && !expanded && !anchor && !placed && !stashOpen && !offered && !acts
    );
  }
  function canReplyInline() {
    return (
      compactDraft() &&
      route.view === "trajectory" &&
      !codebase &&
      base?.kind === "trajectory" &&
      base.name.length <= 28 && // Never abbreviate a destination.
      !message.refs.length &&
      !message.attachments.length &&
      !pasteOffer
    );
  }
  function replyUnavailable() {
    return !live || away || codebase || sending || deliveryBlocked() || loadingPrompt;
  }
  function replyDestination() {
    if (replyUnavailable()) return;
    if (!plainConversation() || hasSeparateAudience(message) || broadcast || placed) return;
    const agent = soleRecipient(state, reached);
    if (!agent || agent.id !== pageId || (tiers && isArchived(tiers, agent))) return;
    return pageId;
  }
  useReplyDestination(replyDestination(), (source) => {
    const field = input.current;
    if (!field?.isConnected || field.disabled || field.closest("[inert]")) return false;
    if (draft.snapshot() !== snapshot || composerAnchor() !== anchor) return false;
    const current = place();
    if (current.view !== "trajectory" || (current.name !== pageId && current.name !== pageName)) return false;
    setMessage((m) => replyTo(m, source));
    focusDraft(field, { preventScroll: true });
    return true;
  });
  const inlineReply = canReplyInline();
  function pristineDraft() {
    if (justSaved || pasteOffer || !compactDraft() || message.text) return false;
    // Match the draft store's exact blank record, including the absence of overrides.
    return JSON.stringify(message) === JSON.stringify(EMPTY);
  }
  function firstMessageRecipient() {
    if (!localNucleusHome() || !state || state.network || state.trajectories.length !== 1) return;
    const agent = state.trajectories[0]!;
    if (!readyForFirstMessage(state, agent) || !tiers || tiers.snoozed.has(agent.name)) return;
    if (!pristineDraft() || replyDestination() !== agent.id) return;
    return agent;
  }
  const seed = firstMessageRecipient();
  function resting() {
    return !seed && compactDraft() && !message.text && !hasWords(message);
  }
  function recipient(name: string) {
    if (otherChat && anchor?.name === name)
      return (
        <button
          type="button"
          className="addr composer-back"
          title={`Writing to ${name} · Go back to ${name}’s conversation`}
          aria-label={`Writing to ${name} · Go back to ${name}’s conversation`}
          onClick={() => go(paths.trajectory(name))}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 3 2 7l4 4M2 7h7q5 0 5 5" />
          </svg>
          <Mark state={state} name={name} size="sm" /> To {name}
        </button>
      );

    if (state && anchorable(context, base, name, placed)) {
      return (
        <AnchorRecipient
          state={state}
          name={name}
          context={context}
          root={viewRoot}
          showDetail={Boolean(codebase)}
          anchored={Boolean(anchor)}
          away={away}
        />
      );
    }
    return (
      <span className="addr" tabIndex={0} data-agent={name.startsWith("person:") ? undefined : name}>
        {!name.startsWith("person:") && <Mark state={state} name={name} size="sm" />}
        {recipientLabel(name)}
      </span>
    );
  }
  const { evidenceRecipient, destinationStyle } = composerDestination(state, reached, anchor, message.fresh);
  function hideRecipients() {
    return !delivery.stale.length && !anchor && !codebase && !addressing && acts > 0 && !message.refs.length;
  }
  function renderContextFinder() {
    if (!state) return null;
    return (
      <ContextFinder
        key={`finder:${generation}:${context}`}
        name={evidenceRecipient}
        state={state}
        refs={message.refs}
        attach={(refs) => {
          addRefs(refs);
          // The modal closes synchronously and restores its trigger first.
          // Return to the previous insertion point, never another draft.
          const area = input.current;
          queueMicrotask(() => {
            if (
              area?.isConnected &&
              area === input.current &&
              stillShowing() &&
              (document.activeElement === document.body || document.activeElement?.matches(".find-context"))
            )
              area.focus({ preventScroll: true });
          });
        }}
      />
    );
  }
  function renderRecipientTools() {
    return (
      <>
        {!spawnPage && renderFreshChip()}
        {!spawnPage && renderDirectory()}
        {codebase && renderMentionButton()}
        {codebase && renderContextFinder()}
        {!addressed && !codebase && (
          <button
            className="composer-attach new-recipient"
            type="button"
            disabled={!live || loadingPrompt}
            onClick={() => startAgent(state)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M8 2v12M2 8h12" />
            </svg>
            New agent
          </button>
        )}
      </>
    );
  }
  function showRailSize() {
    return !inlineReply && !otherChat && !codebase && !spawnPage;
  }
  function renderRecipients() {
    return (
      <>
        <div className="to" hidden={hideRecipients()}>
          {!otherChat && <span className="label">To</span>}
          {codebase && !addressed && (
            <span className="composer-no-recipient" id="codebase-no-recipient">
              No recipient yet
            </span>
          )}
          {reached.map((name) => (
            <span key={name} className="picked recipient" data-name={name}>
              {recipient(name)}
              {(message.to.includes(name) || message.fixedTo?.includes(name) || placed?.to?.includes(name)) && (
                <button
                  type="button"
                  className="remove"
                  aria-label={`Do not send to ${name}`}
                  onClick={() => setMessage((m) => pruneRecipients(m, m.text.replace(mention(name), "$1"), name))}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {renderTaskChip()}
          {renderRecipientTools()}
          {renderReferences()}
          {otherChat && (
            <button
              type="button"
              className="composer-follow"
              title={`Unanchor from ${anchor?.name}. Your draft stays there.`}
              onClick={releaseComposer}
            >
              Reply to {otherChat.name}
            </button>
          )}
          {showRailSize() && <DraftSize expanded={expanded} toggle={toggleSize} />}
        </div>
      </>
    );
  }
  function renderPendingActs() {
    return (
      <>
        {acts > 0 && (
          <ol className="acts" aria-label="Pending acts">
            {pendingActs.map(({ act, refused }) => (
              <li key={act.id} data-refused={refused ? "" : undefined}>
                <div className="act-inspect">
                  <details>
                    <summary>
                      <ActLine act={act} />
                      <span>Arguments</span>
                    </summary>
                    <div className="act-origin">{viewRef(act.path, act.revision)}</div>
                    <pre>{JSON.stringify(act.params, null, 2)}</pre>
                  </details>
                  {refused && (
                    <span role="alert" className="act-refused">
                      {refused}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="remove"
                  aria-label={`Remove ${act.operation}`}
                  onClick={() => update({ acts: message.acts.filter((a) => a !== act) })}
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }
  function directReply() {
    return plainConversation() && !pageStale && !delivery.stale.length && !broadcast && !placed?.to;
  }
  function cancelReply() {
    setMessage((m) => {
      const reply = m.reply;
      if (!reply || reply !== message.reply) return m;
      const refs = directReply() && reply.attached ? m.refs : m.refs.filter((ref) => ref !== reply.ref);
      return { ...m, refs, reply: undefined };
    });
    focusDraft(input.current, { preventScroll: true });
  }
  function renderReferences() {
    return (
      <>
        {message.refs.length > 0 && (
          <div className="refs-row" data-single={message.refs.length === 1 || undefined}>
            <AnchorReview
              key={context}
              name={evidenceRecipient}
              refs={message.refs}
              change={(refs) => {
                update({ refs });
                if (!refs.length) focusDraft(input.current);
              }}
            />
            {message.refs.map((ref) =>
              message.reply?.ref === ref ? (
                <ReplyChip key={ref} reply={message.reply} direct={directReply()} cancel={cancelReply} />
              ) : (
                <span key={ref} className="picked">
                  <RefChip value={ref} />
                  <button
                    type="button"
                    className="remove"
                    aria-label={`Remove ${ref}`}
                    onClick={() => update({ refs: message.refs.filter((r) => r !== ref) })}
                  >
                    ×
                  </button>
                </span>
              ),
            )}
            <button type="button" className="link clear-refs" onClick={() => update({ refs: [] })}>
              clear
            </button>
          </div>
        )}
      </>
    );
  }
  function renderDrafts() {
    return (
      <>
        {offered ? (
          <div className="drafting" title={reference(offered)}>
            <span className="from">
              <ViewName draft={offered} state={state} /> offers a draft{lines(offered)}
            </span>
            <span className="q">{offered.text}</span>
            <button type="button" className="btn small" onClick={() => acceptDraft(offered)}>
              Use
            </button>
            <button type="button" className="link" onClick={() => appendDraft(offered)}>
              Append
            </button>
            <button type="button" className="link" onClick={() => setOffered(null)}>
              Dismiss
            </button>
          </div>
        ) : (
          placed && (
            <div className="drafting" title={reference(placed)}>
              <span className="from">
                draft from <ViewName draft={placed} state={state} />
                {placed.lines}
              </span>
              {folded && (
                <button type="button" className="link" onClick={() => input.current?.focus()}>
                  Edit
                </button>
              )}
              <button type="button" className="link" onClick={discard}>
                Discard
              </button>
            </div>
          )
        )}
      </>
    );
  }
  function placeholder() {
    if (!live) return why;
    if (justSaved) return "Draft parked in this tab";
    if (seed) return `What should ${seed.name} work on?`;
    if (inlineReply) return "Write a message…";
    if (message.fresh) return spawnPage ? "What should this agent work on?" : "First message";
    return addressPlaceholder();
  }
  function addressPlaceholder() {
    if (base?.kind === "trajectory" && !message.to.length) return `Write to ${base.name}`;
    if (base?.kind === "task") return `Write on task ${base.id}`;
    if (addressed) return "Write";
    return codebase ? "Write a draft…" : "Write to @…";
  }
  function posting() {
    return base?.kind === "task" && broadcast && !agents.length && !acts && reached.length;
  }
  function sendCaption() {
    if (posting()) return `Post to ${reached.length}`;
    if (inlineReply) return "Send";
    if (idleLaunch) {
      const count = 1 + (message.fresh?.additionalModels?.length ?? 0);
      return count > 1 ? `Create ${count} idle agents` : "Create idle agent";
    }
    if (!acts && followNewAgent()) return "Start and open";
    return label;
  }
  function sendTitle() {
    if (why) return why;
    if (idleLaunch) return "Create without sending a message";
    if (posting()) return "Participants read this on their next inference. Add an @recipient to wake them.";
    return inlineReply && !tapToSend ? `${label} (Enter) · Shift+Enter for a new line` : label;
  }
  function renderSendButton() {
    const explicit = idleLaunch || tapToSend;
    return (
      <button
        type={explicit ? "button" : "submit"}
        onClick={explicit ? () => void send(false, idleLaunch) : undefined}
        className={`btn send${reached.length || message.fresh || acts ? " primary" : ""}`}
        disabled={sendDisabled() || !canSend(live, acts, addressed, saying)}
        aria-label={inlineReply ? label : undefined}
        title={sendTitle()}
      >
        <span>{sending ? "Sending…" : sendCaption()}</span>
        <svg
          className="send-glyph"
          viewBox="0 0 16 16"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M2 8h12M8 2l6 6-6 6" />
        </svg>
      </button>
    );
  }
  function sendDisabled() {
    return deliveryBlocked() || !live || sending || loadingPrompt || attachments.uploading;
  }
  function renderMentionButton() {
    return (
      <button
        type="button"
        className="composer-attach composer-mention"
        disabled={!live || loadingPrompt}
        aria-label="Mention an agent, task, or file"
        title="Mention an agent, task, or file (@)"
        onClick={openMentions}
      >
        <span className="composer-mention-glyph" aria-hidden="true">
          @
        </span>
        <span className="mention-label">{addressed || codebase ? "Mention" : "Choose recipient"}</span>
      </button>
    );
  }
  function shouldOfferAdvance() {
    return (
      !anchor &&
      (!codebase || saying) &&
      Boolean(message.fresh || (prepareAdvance ? prepareAdvance() : unread.available))
    );
  }
  function renderAdvanceButton() {
    if (idleLaunch || !shouldOfferAdvance()) return null;
    const advanceLabel = message.fresh ? "Start and draft another" : "Send and next";
    return (
      <button
        type="button"
        className="btn send-advance"
        disabled={sendDisabled() || !saying}
        title={tapToSend ? advanceLabel : `${advanceLabel} (Ctrl/⌘+Enter)`}
        onClick={() => void send(true)}
      >
        {advanceLabel}
      </button>
    );
  }
  function renderStashButton() {
    return (
      <button
        type="button"
        className="composer-attach stash-button"
        data-saved={justSaved || undefined}
        disabled={!live || Boolean(stashBlocked())}
        title="Park or restore prompt (Ctrl/⌘+S)"
        aria-label={hasWords(message) ? "Park prompt" : "Prompt stash"}
        aria-expanded={stashOpen}
        onClick={stashAction}
      >
        <svg
          viewBox="0 0 20 20"
          width="20"
          height="20"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          {justSaved ? <path d="m3 10 5 5 9-10" /> : <path d="M5 2.5h11v13H5zM2 6v12h11M8 6.5h5M8 9.5h5" />}
        </svg>
        <span className="composer-tool-label">{hasWords(message) ? "Park" : "Stash"}</span>
        {stash.length > 0 && <span className="stash-count">{stash.length}</span>}
      </button>
    );
  }
  function renderSendActions() {
    return (
      <div className="composer-send-actions">
        {renderAdvanceButton()}
        {renderSendButton()}
      </div>
    );
  }
  function renderWritingControls() {
    const prompts = (
      <PromptLibrary spawn={spawnPage} key={`prompts:${context}`} disabled={!live || loadingPrompt} root={project} />
    );
    return (
      <div className="composer-toolbar">
        <div className="composer-tools" aria-label="Draft tools">
          {!codebase && !spawnPage && renderContextFinder()}
          {!codebase && renderMentionButton()}
          {spawnPage && prompts}
          <AttachmentButton
            key={publication.chat}
            workspace={!!publication.chat}
            disabled={!live || attachments.uploading}
            add={(files) => void attachments.add(files)}
            input={input}
          />
          {!spawnPage && prompts}
          {renderStashButton()}
          {inlineReply && <DraftSize expanded={false} toggle={toggleSize} />}
        </div>
        {renderSendActions()}
      </div>
    );
  }
  function draftLabel() {
    if (codebase) return "Codebase draft";
    return spawnPage && message.fresh ? "First message" : "Message draft";
  }
  function launchHint() {
    if (idleLaunch) return "Leave blank to create without starting work.";
    return tapToSend ? "Enter for a new line" : "Enter to start · Shift + Enter for a new line";
  }
  function writingHint() {
    const shortcuts = "Type @ to mention, / for spells or $ for skills.";
    if (tapToSend) return `Enter for a new line. Tap the send button to send. ${shortcuts}`;
    if (inlineReply) return `${label}. Enter to send, Shift+Enter for a new line. ${shortcuts}`;
    return shortcuts;
  }
  function renderWriting(toolbar: ReactNode) {
    const showOptions = open && rows.length;
    return (
      <>
        <div className="write">
          <textarea
            ref={input}
            name="text"
            enterKeyHint={messageEnterHint}
            className={folded ? "folded" : undefined}
            rows={1}
            disabled={!live && !sending}
            readOnly={sending}
            value={message.text}
            aria-controls={showOptions ? "mention-list" : undefined}
            aria-activedescendant={showOptions ? `mention-${at}` : undefined}
            aria-autocomplete="list"
            aria-label={draftLabel()}
            aria-describedby={codebase && !addressed ? "codebase-no-recipient" : undefined}
            placeholder={placeholder()}
            aria-description={writingHint()}
            onChange={(e) => edit(e.target.value, e.target.selectionStart, e.nativeEvent as InputEvent)}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKey}
            onPaste={onPaste}
            onBlur={() => (setFocused(false), setSkillStart(-1), setClosedAt(token?.start ?? -1))}
            onFocus={() => (setFocused(true), setClosedAt(-1), setEditing(true))}
          />
          {toolbar}
        </div>
      </>
    );
  }
  function pickerLabel() {
    return skillOpen ? "Skills" : promptOpen ? "Spells" : "Mention";
  }
  function renderMentions() {
    return (
      <>
        <div
          ref={list}
          popover="manual"
          id="mention-list"
          className="mentions"
          role={skillStatus ? "group" : "listbox"}
          aria-label={pickerLabel()}
          onPointerDown={(e) => e.preventDefault()}
        >
          <ul role="presentation">
            {skillStatus && (
              <li className="skill-status" role="status">
                {skillStatus}
              </li>
            )}
            {rows.map((row, i) => (
              <Fragment key={row.key}>
                {row.group !== rows[i - 1]?.group && (
                  <li className="label group-h" role="presentation">
                    {row.group}
                    {row.group === "Spells" && !query && " · Type $ for skills"}
                  </li>
                )}
                <li
                  id={`mention-${i}`}
                  role="option"
                  data-group={row.group}
                  data-agent={row.mark}
                  aria-selected={i === at}
                  onPointerMove={() => setActive(i)}
                  onClick={row.pick}
                >
                  <span className="lead">{row.mark ? <Mark state={state} name={row.mark} size="xs" /> : row.lead}</span>
                  <span className="what">
                    {row.positions ? (
                      <AgentName name={row.label} positions={row.positions} />
                    ) : row.group === "Files" ? (
                      <Path value={row.label} />
                    ) : (
                      row.label
                    )}
                    {row.purpose && <span className="purpose">{row.purpose}</span>}
                  </span>
                  {row.hint && (
                    <span className="hint" title={row.hint}>
                      {row.hint}
                    </span>
                  )}
                </li>
              </Fragment>
            ))}
          </ul>
          <p className="mention-keys">
            {!skillStatus && <KeyHint of={KEYS.composer.choose} />}
            {!skillStatus && <KeyHint of={KEYS.composer.pick} />}
            <KeyHint of={KEYS.composer.close} />
            {mentionOpen && !message.fresh && !query && <span>@new · Start an agent</span>}
          </p>
        </div>
      </>
    );
  }
  function closeStash() {
    setStashOpen(false);
    focusDraft(input.current);
  }
  function renderStash() {
    if (!stashOpen && !spawnPage) return null;
    const current = spawnPage ? message : EMPTY;
    const destination = addressingOf(current, to, state);
    return (
      <PromptStash
        records={stash}
        here={draftTarget(
          { to: destination.agents, task: destination.task, broadcast: destination.broadcast },
          current.fresh,
        )}
        anchor={Boolean(anchor)}
        blocked={restorationBlocked}
        protectSetup={protectSetup}
        close={spawnPage ? null : closeStash}
        remove={discardParked}
        restore={restoreParked}
      />
    );
  }
  function renderEarlierDraft() {
    if (!earlier) return null;
    const blocked = restorationBlocked || message.text || message.deliveryCheck || (spawnPage && protectSetup);
    return (
      <p role="status">
        An earlier split draft is saved.{" "}
        {anchor ? (
          "Unanchor to restore it."
        ) : blocked ? (
          "Finish or park this draft to restore it."
        ) : (
          <button type="button" className="link" onClick={() => draft.restore(snapshot.message)}>
            Restore split draft
          </button>
        )}
      </p>
    );
  }
  function renderStorageWarnings() {
    return (
      <>
        {renderEarlierDraft()}
        {displacedAnchor() && (
          <p role="alert">
            This draft now has its own recipients.{" "}
            <button type="button" className="link" onClick={releaseComposer}>
              Unanchor to review
            </button>
          </p>
        )}
        {notice && (
          <p role="status">
            Earlier {notice} in Classic. Check recipients there before sending.{" "}
            <button type="button" className="link" onClick={dismissNotice}>
              Dismiss
            </button>
          </p>
        )}
        {pageStale && (
          <p role="alert">
            Can’t verify the original {pageName}. Park this draft or choose a recipient again.{" "}
            {pageId && (!anchor || anchor.id === pageId) && (
              <button type="button" className="link" onClick={() => update({ pageId })}>
                Use the current {pageName}
              </button>
            )}
          </p>
        )}
        {!draftStored && (
          <p role="alert">
            This draft exceeds tab storage. Its words are held in memory; attach large text before reloading.
          </p>
        )}
        {stashError && <p role="alert">{stashError}</p>}
      </>
    );
  }
  function renderDeliveryWarnings() {
    return (
      <>
        {postConflict === message && (
          <p role="alert" className="composer-check">
            Existing draft kept. Review its recipients, or park it and choose Post again.
          </p>
        )}
        {!sending && message.launchCheck && (
          <div className="composer-check" role="alert" ref={spawnPage ? revealLaunchCheck : undefined}>
            <strong>
              Start not confirmed · {message.launchCheck.name || "Automatic name"} ·{" "}
              {message.launchCheck.model || "Default model"}
            </strong>
            <span>
              Check Nucleus for a start at {new Date(message.launchCheck.at).toLocaleTimeString()} before trying again.
              A retry could start a second agent. No later models were started.
            </span>
            <button type="button" className="btn small" onClick={() => update({ launchCheck: undefined })}>
              I checked · unlock sending
            </button>
          </div>
        )}
        {!sending && message.deliveryCheck && (
          <p role="alert" className="composer-check">
            Delivery not confirmed. Retrying unchanged uses the same send ID. {publication.notice}
          </p>
        )}
        {delivery.stale.length > 0 && (
          <p role="alert">
            Can’t verify the original recipient: {delivery.stale.join(", ")}. Remove the recipient, then use @ to choose
            again.
          </p>
        )}
      </>
    );
  }
  function renderBody(toolbar?: ReactNode) {
    return (
      <>
        {(!spawnPage || reached.length > 0 || task !== null || message.refs.length > 0) && renderRecipients()}
        {renderPendingActs()}
        <ComposerAttachments
          files={message.attachments}
          remove={(id) => update({ attachments: message.attachments.filter((f) => f.id !== id) })}
          uploading={attachments.uploading}
          error={attachments.error}
          dismiss={attachments.dismiss}
        />
        {publication.control}
        {renderDrafts()}
        {!spawnPage && renderStash()}
        {renderPasteOffer()}
        {renderStorageWarnings()}
        {renderDeliveryWarnings()}
        {promptError && <p role="alert">{promptError}</p>}
        {loadingPrompt && <p role="status">Reading spell…</p>}
        {renderWriting(toolbar)}
      </>
    );
  }
  function renderPasteOffer() {
    return (
      <>
        {pasteOffer && message.text === pasteOffer.value && (
          <div className="paste-offer">
            <span>{pasteOffer.text.length.toLocaleString()} pasted characters</span>
            <button
              type="button"
              className="link"
              disabled={sending || attachments.uploading}
              onClick={() => void attachPaste()}
            >
              Attach as text file
            </button>
            <button type="button" className="link" onClick={() => setPasteOffer(null)}>
              Keep as text
            </button>
          </div>
        )}
      </>
    );
  }
  function renderEditor() {
    return spawnPage && state ? (
      <NewSpawn
        toolbar={renderWritingControls()}
        hint={launchHint()}
        catalog={catalog}
        stashCount={stash.length}
        blankCopy={idleLaunch && Boolean(agents.length || task !== null)}
        broadcast={broadcast}
        state={state}
        fresh={message.fresh}
        change={(fresh) => update({ fresh })}
        task={task}
        setTask={(task) => update({ task, broadcast: null })}
        root={viewRoot}
        disabled={!live || sending}
        stash={renderStash()}
        park={stashBlocked() || (!protectSetup && emptyForRecall(message)) ? undefined : stashAction}
        separate={launching}
        close={() => (launching ? closeLaunch() : update({ fresh: null }))}
      >
        {renderBody()}
      </NewSpawn>
    ) : (
      renderBody(renderWritingControls())
    );
  }
  function renderReceipts() {
    return (
      <>
        {recorded && <Recorded text={recorded} state={state} />}
        {launches.length > 0 && (
          <p className="recorded" role="status">
            <span className="label">started</span>
            {launches.map((name) => (
              <button type="button" className="link" key={name} onClick={() => go(paths.trajectory(name))}>
                <Mark state={state} name={name} size="xs" />
                {name}
              </button>
            ))}
          </p>
        )}
      </>
    );
  }
  useLayoutEffect(() => (sending && input.current ? lockSendControls(input.current) : undefined));
  function renderForm() {
    return (
      <form
        className="composer"
        data-spawn={spawnPage || undefined}
        {...composerSurface(codebase, context, placed)}
        data-expanded={expanded}
        data-inline-reply={inlineReply || undefined}
        data-empty={emptyDraft(message, offered, anchor) || undefined}
        data-resting={resting() || undefined}
        data-seed={seed ? true : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (!tapToSend) void send();
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          if (live && !attachments.uploading) event.currentTarget.dataset.dropping = "";
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            delete event.currentTarget.dataset.dropping;
        }}
        onDrop={(event) => {
          delete event.currentTarget.dataset.dropping;
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          if (live && !event.currentTarget.hasAttribute("aria-busy"))
            void attachments.add(Array.from(event.dataTransfer.files));
        }}
        {...destinationStyle}
        aria-busy={sending || undefined}
        aria-disabled={!live}
      >
        {renderEditor()}
      </form>
    );
  }
  return (
    <>
      {renderCompleted()}
      {renderReceipts()}
      {renderForm()}
      {renderMentions()}
    </>
  );
}

// Showing the button only needs one eligible conversation. Rank the unread
// set once, at send time, before the host can change the working set.
function useUnreadAdvance(
  state: HostState | undefined,
  tiers: Tiers | null,
  to: Addressee | null,
  codebase: boolean | undefined,
  root: string,
  enabled: boolean,
) {
  const current = to?.kind === "trajectory" ? to.name : undefined;
  function* candidates() {
    if (!state || !tiers) return;
    const eligible = (name: string) =>
      name !== current && !tiers.done.has(name) && !tiers.snoozed.has(name) && (tiers.unseen.get(name) ?? 0) > 0;
    if (codebase) {
      for (const { agent } of searchAgents(state.trajectories, "", root)) if (eligible(agent.name)) yield agent;
    } else {
      for (const { t } of indexOf(state).roster) if (eligible(t.name)) yield t;
    }
  }
  const available = useMemo(
    () => enabled && !candidates().next().done,
    [enabled, state, tiers, current, codebase, root],
  );
  function nextName() {
    let best: string | undefined;
    let priority = Infinity;
    for (const agent of candidates()) {
      const need = needOf(state!, agent);
      // Keep the picker's first match on ties.
      if (need < priority) {
        best = agent.name;
        priority = need;
        if (need === 0) break;
      }
    }
    return best;
  }
  return { available, nextName };
}

function composerSurface(codebase: boolean | undefined, context: string, placed: Placement | null) {
  return {
    "data-addressed-draft": placed?.to ? context : undefined,
    ...(codebase ? { "data-codebase": true, "aria-label": "Codebase composer" } : {}),
  };
}

function awaitingEntries(open: boolean, name: string | null, entries: ReturnType<typeof useMentionEntries>) {
  return Boolean(open && name && !entries);
}

function waitingForPicker(
  searchingEntries: boolean,
  promptOpen: boolean,
  prompts: ReturnType<typeof usePrompts>,
  skillStatus: string,
  skills: ReturnType<typeof useSkills>,
  key: string,
) {
  if (skillStatus) return key === "Enter" || (skills === null && key === "Tab");
  return (searchingEntries || (promptOpen && prompts === null)) && ["Enter", "Tab"].includes(key);
}

function pickerOpen(open: boolean, token: ReturnType<typeof tokenAt>, kind: "mention" | "prompt" | "skill") {
  return open && token?.kind === kind;
}

function skillMessage(open: boolean, rows: Row[], skills: ReturnType<typeof useSkills>) {
  if (!open || rows.length) return "";
  if (skills === null) return "Looking for skills…";
  if (!skills) return "Couldn’t load skills. Type $ again to retry.";
  return skills.length ? "No matching skills" : "No project or personal skills found";
}

function pickerRows(
  open: boolean,
  prompts: ReturnType<typeof usePrompts>,
  skills: ReturnType<typeof useSkills>,
  query: string,
  token: ReturnType<typeof tokenAt>,
  expand: (id: string, start: number, end: number) => void,
  pickSkill: (instruction: string) => void,
  mentions: () => Row[],
): Row[] {
  if (!open) return [];
  if (token?.kind === "skill")
    return matchingSkills(skills ?? [], query).map((skill) => ({
      key: skill.path,
      group: "Skills",
      label: `$${skill.name}`,
      purpose: skill.description,
      hint: skill.manual ? `${skill.source} · manual` : skill.source,
      pick: () => pickSkill(`$${skill.name} (read and follow ${JSON.stringify(skill.path)})`),
    }));
  if (token?.kind !== "prompt") return mentions();
  return matchingPrompts(prompts ?? [], query).map((prompt) => ({
    key: `prompt:${prompt.id}`,
    group: "Spells",
    label: `/${prompt.name}`,
    purpose: prompt.description,
    hint: prompt.source,
    pick: () => expand(prompt.id, token.start, token.end),
  }));
}

function audienceNames(fresh: Fresh | null, reached: string[], task: number | null) {
  const names = reached.map(recipientLabel);
  if (fresh) names.unshift(fresh.name.trim() ? `New agent: ${fresh.name.trim()}` : "New agent");
  if (task !== null) names.push(`Task ${task}`);
  return names;
}

function audienceLabel(fresh: Fresh | null, reached: string[], task: number | null, anchor: ComposerAnchor | null) {
  const names = audienceNames(fresh, reached, task);
  if (anchor && names[0] !== anchor.name) return `Review anchor · ${anchor.name}`;
  if (!names.length) return "";
  const count = names.length - 1 + (fresh?.additionalModels?.length ?? 0);
  const prefix = anchor ? "Anchored to " : fresh ? "" : "To ";
  return `${prefix}${names[0]}${count ? ` +${count}` : ""}`;
}

function addressingOf(message: Message, to: Addressee | null, state: HostState | undefined) {
  const base = message.fresh || message.portable ? null : to;
  const task = base?.kind === "task" ? base.id : message.task;
  const taskInfo = addressedTask(state, base, task);
  const { broadcast, agents } = recipientsOf(message, base, taskInfo);
  const reached = [...new Set([...agents, ...(broadcast ? (taskInfo?.participants.map((p) => p.name) ?? []) : [])])];
  const addressed = Boolean(message.fresh || agents.length || task !== null);
  return { base, task, taskInfo, broadcast, agents, reached, addressed };
}

function fileRootHint(root: string, cwd: string, taskId: number | undefined) {
  return !root ? "absolute path" : root === `${cwd}/` ? "working directory" : `task ${taskId}`;
}

function appendFileRows({
  rows,
  roots,
  listed,
  token,
  leaf,
  project,
  taskInfo,
  update,
  replaceToken,
  pickFile,
}: RowInputs & {
  rows: Row[];
  state: HostState;
  token: NonNullable<ReturnType<typeof tokenAt>>;
}) {
  const folder = token.query.slice(0, token.query.lastIndexOf("/") + 1);
  for (const root of roots)
    for (const item of listed[`${root}${folder}`] ?? [])
      if (matchesFile(item.name, leaf)) {
        const relative = `${folder}${item.name}`;
        const where = fileRootHint(root, project, taskInfo?.id);
        rows.push({
          key: `file:${root}${relative}`,
          group: "Files",
          label: item.dir ? `${relative}/` : relative,
          hint: where,
          lead: item.dir ? "/" : "·",
          pick: item.dir
            ? () => update({ text: replaceToken(`@${relative}/`) })
            : () => void pickFile(`${root}${relative}`),
        });
      }
}

type RowInputs = {
  query: string;
  viewRoot: string;
  taskInfo: ReturnType<typeof addressingOf>["taskInfo"];
  open: boolean;
  state: HostState | undefined;
  agents: string[];
  message: Message;
  base: Addressee | null;
  roots: string[];
  project: string;
  listed: Record<string, { name: string; dir: boolean }[]>;
  token: ReturnType<typeof tokenAt>;
  leaf: string;
  entries: ReturnType<typeof useMentionEntries>;
  searchingEntries: boolean;
  update: (change: Partial<Message>) => void;
  replaceToken: (insert: string) => string;
  pickFile: (path: string) => Promise<void>;
  addRefs: (refs: string[], change?: Partial<Message>) => void;
  pickAgent: (name: string, id?: string) => void;
  pickFresh: (name: string) => void;
};
function appendPeople(rows: Row[], has: (value: string) => boolean, pickAgent: (name: string) => void) {
  if (namedViewer()) {
    for (const person of session()!.people) {
      const address = personAddress(person.id);
      if (has(person.name) || has(address))
        rows.push({
          key: address,
          group: "People",
          label: person.name,
          hint: address,
          lead: "@",
          pick: () => pickAgent(address),
        });
    }
  }
}
function appendAgentRows(rows: Row[], state: HostState, { agents, query, viewRoot, pickAgent }: RowInputs) {
  const alreadyAdded: Row[] = [];
  const now = Date.now();
  for (const { agent, group, positions } of searchAgents(state.trajectories, query, viewRoot)) {
    const added = agents.includes(agent.name);
    const target = added ? alreadyAdded : rows;
    target.push({
      key: `agent:${agent.id}`,
      group: added ? "Already added" : query ? "Agents" : group,
      label: agent.name,
      positions,
      purpose: agent.purpose ?? "",
      hint: added ? "added" : activity(state, agent, now).words,
      mark: agent.name,
      pick: () => pickAgent(agent.name, agent.id),
    });
  }
  rows.push(...alreadyAdded);
}

function mentionRows(options: RowInputs) {
  const { query, open, state, message, base, token, update, replaceToken, pickAgent, pickFresh } = options;
  const has = (value: string) => value.toLowerCase().includes(query);
  const rows: Row[] = [];
  if (open && state) {
    appendAgentRows(rows, state, options);
    appendPeople(rows, has, pickAgent);
    const fresh = (name: string) => ({
      key: "new",
      group: "A new agent",
      label: name ? `A new agent named ${name}` : "A new agent",
      lead: "+",
      pick: () => pickFresh(name),
    });
    if (!message.fresh && has("a new agent")) {
      if (query === "new" && !rows.some((row) => row.label.toLowerCase() === query)) rows.unshift(fresh(""));
      else rows.push(fresh(""));
    }
    if (base?.kind !== "task")
      rows.push(
        ...state.tasks
          .filter((t) => t.id !== message.task && (has(`task ${t.id}`) || has(t.title)))
          .map((t) => ({
            key: `task:${t.id}`,
            group: "Tasks",
            label: t.title,
            hint: `task ${t.id} · ${t.status}`,
            lead: "T",
            pick: () => update({ text: replaceToken(""), task: t.id }),
          })),
      );
    appendFileRows({ ...options, rows, state, token: token! });
    appendEntryRows({ ...options, rows });
    const named = token!.query;
    if (canNameFresh(options, has("a new agent"), named, state)) rows.push(fresh(named));
  }
  return rows;
}

function canNameFresh(options: RowInputs, hasNewAgent: boolean, named: string, state: HostState) {
  return !options.searchingEntries && !options.message.fresh && !hasNewAgent && unusedName(named, state);
}

// Snapshot when the view makes its offer, not when the human later clicks Use.
function pinViewDraft(draft: Draft, state: HostState | undefined): Placed {
  if (draft.refs) draft = { ...draft, refs: expandReferences(draft.refs, state?.referenceRules?.rules) };
  if (!draft.to) return draft;
  const to = draft.to.map(bareName);
  const recipientIds = Object.fromEntries(
    (state?.trajectories ?? []).filter((agent) => to.includes(agent.name)).map((agent) => [agent.name, agent.id]),
  );
  return { ...draft, to, recipientIds };
}

function placementOf(draft: Placed, refs: string[]): Placement {
  return {
    path: draft.path,
    revision: draft.revision,
    title: viewTitle(draft.path, draft.source),
    lines: lines(draft),
    refs,
    ...(draft.to && { to: draft.to, recipientIds: draft.recipientIds ?? {} }),
  };
}

function parkedAttribution(record: Parked) {
  const origin = record.message.placed ?? (record.placed && placementOf(record.placed, record.placed.refs ?? []));
  return withoutPlacedRecipients(origin);
}
function restoreHere(parked: Message, current: Message): Message {
  return {
    ...parked,
    portable: false,
    fixedTo: current.fixedTo ?? [],
    to: current.to,
    recipientIds: current.recipientIds ?? {},
    task: current.task,
    broadcast: current.broadcast,
    fresh: current.fresh,
  };
}
function withoutPlacedRecipients(placed: Placement | null) {
  if (!placed) return null;
  const copy = { ...placed };
  delete copy.to;
  delete copy.recipientIds;
  return copy;
}
function freshDescription(fresh: Fresh, defaultModel?: string) {
  const model = (fresh.model || defaultModel)?.split("/").pop() || "No default model";
  const extra = fresh.additionalModels?.length ? ` + ${fresh.additionalModels.length} more` : "";
  return `${model}${extra}${fresh.effort ? ` · ${fresh.effort}` : ""}`;
}
// Keep the read-only draft focused so typing during delivery cannot become a
// record or rail shortcut. Lock its siblings up to the form, including setup
// and toolbar controls. Recheck each commit as a launch can replace the editor.
function lockSendControls(field: HTMLTextAreaElement) {
  const locked: HTMLElement[] = [];
  let branch: HTMLElement = field;
  while (field.form && branch !== field.form && branch.parentElement) {
    for (const sibling of branch.parentElement.children) {
      if (sibling !== branch && sibling instanceof HTMLElement && !sibling.inert) {
        sibling.inert = true;
        locked.push(sibling);
      }
    }
    branch = branch.parentElement;
  }
  return () => {
    for (const sibling of locked) sibling.inert = false;
  };
}

function skipDraftShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return true;
  if (event.currentTarget.readOnly) {
    if (stashKey(event)) event.preventDefault();
    return true;
  }
  // Shift+Enter stays a newline even over a highlighted @ recipient. A held
  // Enter must not pick a recipient then send, or send the next unread draft.
  if (event.key !== "Enter") return false;
  if (tapToSend || !sendKey(event)) return true;
  if (event.repeat) event.preventDefault();
  return event.repeat;
}

function stashKey(event: KeyboardEvent) {
  return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s";
}
function sendKey(event: KeyboardEvent) {
  return event.key === "Enter" && (!event.shiftKey || event.metaKey || event.ctrlKey);
}
function singleLaunch(fresh: Fresh | null) {
  return fresh && !fresh.partial && !fresh.additionalModels?.length;
}
function followLaunch(started: string[], advance: boolean, pair: unknown) {
  if (advance || started.length !== 1) return;
  if (typeof pair === "string") setParam("agent", pair);
  else if (networkNew()) go(paths.trajectory(started[0]!));
}
// Bring an unconfirmed launch into view without taking focus from the draft.
function revealLaunchCheck(node: HTMLDivElement | null) {
  node?.scrollIntoView({ block: "start" });
}

function confirmedLaunch(result: Awaited<ReturnType<typeof launchFresh>>, requested: string) {
  return !!result &&
    typeof result.name === "string" &&
    isNameWord(result.name) &&
    (!requested || bareName(requested) === result.name) &&
    typeof result.id === "string" &&
    isAgentId(result.id)
    ? { name: result.name, id: result.id }
    : null;
}
function launchFresh(name: string, model: string, effort: string, body: string, sent: Message) {
  if (!sent.fresh?.cwd) return api.showRefusal("Choose a working directory for the new agent.");
  return operation("spawn", {
    cwd: sent.fresh.cwd,
    message: body,
    ...attachmentParams(sent),
    ...(name && { name }),
    ...(model && { model }),
    ...(effort && { effort }),
  });
}

function makeSendLabel(acts: number, saying: boolean, sendLabel: string) {
  return acts && !saying ? `Do ${acts}` : acts ? `Do ${acts} · ${sendLabel}` : sendLabel;
}
function attachmentParams(message: Message) {
  return message.attachments.length ? { attachments: message.attachments.map((file) => file.id) } : {};
}

function emptyDraft(message: Message, offered: Placed | null, anchor: ComposerAnchor | null) {
  return !anchor && !hasWords(message) && !message.acts.length && !offered;
}

// A Reply gesture alone is not a reason to wake an agent with its own words.
// It still pins the recipient and counts as a draft for stash and restoration.
function hasPayload(message: Message) {
  if (message.reply && !message.reply.attached && message.refs.length === 1)
    return Boolean(message.text.trim() || message.attachments.length || message.fresh);
  return hasWords(message);
}
function hasWords(message: Message) {
  return Boolean(message.text.trim() || message.refs.length || message.attachments.length || message.fresh);
}
function isAddressing(acts: number, saying: boolean, reached: string[], task: number | null, fresh: Fresh | null) {
  return (!acts || saying) && Boolean(reached.length || task !== null || fresh);
}
function soleRecipient(state: HostState | undefined, reached: string[]) {
  return reached.length === 1 && state ? indexOf(state).byName.get(reached[0]!) : undefined;
}
function composerDestination(
  state: HostState | undefined,
  reached: string[],
  anchor: ComposerAnchor | null,
  fresh: Fresh | null,
) {
  // Tint by the anchor even when copied to others. Only name the destination
  // in the evidence picker when there is exactly one recipient.
  const single = soleRecipient(state, reached);
  const destination = anchor ?? single;
  return {
    evidenceRecipient: fresh ? undefined : single?.name,
    destinationStyle: {
      "data-anchored": anchor ? true : undefined,
      style: destination ? agentStyle(state, destination.name) : undefined,
    },
  };
}
function isFolded(placed: Placement | null, editing: boolean) {
  return Boolean(placed && !editing);
}
function inactiveReason(live: boolean) {
  return live ? "" : "The host does not answer";
}
function shownRecords(done: Done[], allDone: boolean) {
  return allDone ? done : done.slice(-FEW);
}

function mentionContext(
  live: boolean,
  sending: boolean,
  token: ReturnType<typeof tokenAt>,
  closedAt: number,
  taskInfo: ReturnType<typeof addressingOf>["taskInfo"],
  project: string,
  agents: string[],
) {
  const open = Boolean(live && !sending && token && token.start !== closedAt);
  const path = token?.query ?? "";
  const query = path.toLowerCase();
  const roots = path.startsWith("/")
    ? [""]
    : [...new Set([taskInfo?.dir, project].filter((dir): dir is string => Boolean(dir)).map((dir) => `${dir}/`))];
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const leaf = query.slice(folder.length);
  const entriesOf = agents[0] ?? null;
  return { open, query, roots, folder, leaf, entriesOf };
}

function sendBlocked(form: HTMLFormElement, loadingPrompt: boolean, uploading: boolean) {
  return loadingPrompt || uploading || form.hasAttribute("aria-busy");
}

function canSend(live: boolean, acts: number, addressed: boolean, saying: boolean) {
  return live && Boolean(acts || (addressed && saying));
}

function addressedTask(state: HostState | undefined, base: Addressee | null, task: number | null) {
  if (task !== null) return state?.tasks.find((t) => t.id === task);
  return state && base?.kind === "trajectory" ? focusOf(state, base.name) : undefined;
}
function recipientsOf(message: Message, base: Addressee | null, taskInfo: ReturnType<typeof addressedTask>) {
  // A task with no participants is a quiet record, never an implicit DM to the
  // creator. This also holds on the next blank draft after posting or parking.
  const broadcast = message.broadcast ?? Boolean(base?.kind === "task" && taskInfo?.participants.length);
  const defaults = base?.kind === "trajectory" ? [base.name] : [];
  const agents = [...new Set([...(message.placed?.to ?? defaults), ...message.to, ...(message.fixedTo ?? [])])];
  return { broadcast, agents };
}

function retainRecipientIds(next: Message, recipientIds: Record<string, string>) {
  const keep = new Set([...next.to, ...(next.fixedTo ?? [])]);
  const ids = Object.entries(recipientIds).filter(([name]) => keep.has(name));
  if (ids.length) next.recipientIds = Object.fromEntries(ids);
  else delete next.recipientIds;
}
function pruneRecipients(message: Message, text: string, remove?: string) {
  const to = message.to.filter((name) => (remove === undefined ? mention(name).test(text) : name !== remove));
  const fixedTo = message.fixedTo?.filter((name) => name !== remove);
  const next = { ...message, text, to, ...(fixedTo && { fixedTo }) };
  if (remove !== undefined && message.placed?.to) {
    const placed = { ...message.placed, to: message.placed.to.filter((name) => name !== remove) };
    next.placed = placed;
  }
  if (message.recipientIds && (remove !== undefined || to.length !== message.to.length)) {
    retainRecipientIds(next, message.recipientIds);
  }
  return next;
}

function needsPagePin(message: Message) {
  return !message.portable && !message.fresh && !message.placed?.to && (hasWords(message) || message.acts.length > 0);
}

function pinPage(message: Message, name: string | null, id: string | undefined) {
  if (!name) return message;
  if (needsPagePin(message)) return message.pageId === undefined ? { ...message, pageId: id ?? "" } : message;
  if (message.pageId === undefined || message.fresh || message.placed?.to) return message;
  const empty = { ...message };
  delete empty.pageId;
  return empty;
}

function verifiedRecipient(id: string | undefined, current: string | undefined, destination: string | undefined) {
  return Boolean(id && id === current && id === destination);
}
function needsResolution(name: string) {
  return isNameWord(name) && !isHumanName(name) && !isAgentId(name);
}
// Freeze the direct audience before any async acts or launches. Broadcast participants
// are intentionally absent: the host resolves them at delivery. Never upgrade a legacy
// name-only selection to whoever holds that name now, even when parking the draft.
function resolveDelivery(
  message: Message,
  agents: string[],
  state: HostState | undefined,
  anchor: ComposerAnchor | null,
  pageName: string | null = null,
) {
  const explicit = new Set([...message.to, ...(message.fixedTo ?? [])]);
  const ids = new Map<string, string>();
  const stale: string[] = [];
  function destinationFor(name: string) {
    const current = state && indexOf(state).byName.get(name)?.id;
    const destination =
      pageName === name && needsPagePin(message) ? message.pageId : anchor?.name === name ? anchor.id : current;
    return { current, destination };
  }
  function selectionFor(name: string, destination: string | undefined) {
    const fromView = message.placed?.to?.includes(name);
    const selected = explicit.has(name);
    const viewId = fromView ? message.placed?.recipientIds?.[name] : destination;
    const id = selected ? message.recipientIds?.[name] : viewId;
    return { selected, fromView, viewId, id };
  }
  const targets = agents.map((name) => {
    if (!needsResolution(name)) return name;
    const { current, destination } = destinationFor(name);
    const { selected, fromView, viewId, id } = selectionFor(name, destination);
    // A view and a manual selection may name different holders of the same name.
    if (selected && fromView && id !== viewId) {
      stale.push(name);
      return name;
    }
    if ((selected || fromView) && !verifiedRecipient(id, current, destination)) stale.push(name);
    if (typeof id === "string") ids.set(name, id);
    return id ?? name;
  });
  return { targets, ids: Object.fromEntries(ids), stale };
}

function hasSeparateAudience(message: Message) {
  return Boolean(
    message.fresh ||
    message.portable ||
    message.placed?.to ||
    message.fixedTo?.length ||
    message.to.length ||
    message.acts.length ||
    message.deliveryCheck,
  );
}

function appendEntryRows({ entries, addRefs, replaceToken, rows }: RowInputs & { rows: Row[] }) {
  if (entries)
    for (const e of entries.list)
      rows.push({
        key: `entry:${e.id}`,
        group: `Entries of ${entries.name}`,
        label: e.label,
        lead: `#${e.seq}`,
        pick: () => addRefs([`entry:${entries.name}/${e.id}`], { text: replaceToken("") }),
      });
}

// A new agent can target a different directory without navigating the pane.
function composerProject(fresh: Fresh | null, viewRoot: string) {
  return fresh?.cwd ?? viewRoot;
}

function useMentionDirectories(open: boolean, project: string, roots: string[], folder: string) {
  const [listing, setListing] = useState<{ key: string; dirs: RowInputs["listed"] }>();
  const key = JSON.stringify([project, roots, folder]);
  useEffect(() => {
    setListing(undefined);
    if (!open) return;
    let current = true;
    for (const root of roots) {
      const dir = `${root}${folder}`;
      api.pathAt(dir, project).then(
        ({ entries }) => {
          if (!current || !entries) return;
          setListing((prior) => ({ key, dirs: { ...prior?.dirs, [dir]: entries } }));
        },
        () => {}, // An inaccessible directory does not prevent other suggestions.
      );
    }
    return () => void (current = false);
  }, [open, key]);
  return listing?.key === key ? listing.dirs : {};
}

// Fetch only matching entry labels, rather than downloading and filtering the whole record on every key.
function useMentionEntries(name: string | null, query: string) {
  const [found, setFound] = useState<{
    name: string;
    query: string;
    list: Awaited<ReturnType<typeof api.mentionEntries>>;
  } | null>(null);
  useEffect(() => {
    if (!name) {
      setFound(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        api.mentionEntries(name, query, controller.signal).then(
          (list) => {
            if (!controller.signal.aborted) setFound({ name, query, list });
          },
          () => {
            if (!controller.signal.aborted) setFound({ name, query, list: [] });
          },
        );
      },
      query ? 100 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [name, query]);
  return found?.name === name && found.query === query ? found : null;
}

function unusedName(named: string, state: HostState) {
  return isNameWord(named) && !isHumanName(named) && !state.trajectories.some((t) => t.name === named);
}

function matchesFile(name: string, leaf: string) {
  return name.toLowerCase().startsWith(leaf) && (leaf.startsWith(".") || !name.startsWith("."));
}

function emptyForRecall(message: Message) {
  return message.text === "" && !message.refs.length && !message.attachments.length;
}
