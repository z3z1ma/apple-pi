import { shorthandToken } from "../core/reference-rules.ts";
import { workObject } from "../core/work-object.ts";
import { WorkChip, workLabel } from "./related-work.tsx";
import { parseIdeaRef } from "../core/ideas.ts";
import { parseStateRef } from "../core/state-ref.ts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { parseReference } from "../references.ts";
import { isSideThreadName } from "../core/trajectory-name.ts";
import * as api from "./api.ts";
import { Workspace } from "./views/host.tsx";
import { isImage, fileName } from "./views/file-facts.ts";
import { humanAuthor } from "./identity.ts";
import type { Said } from "./render-context.ts";
import { Citation } from "./citation.tsx";
import { referencePath } from "./route.ts";
import { RefFace } from "./ref-face.tsx";

export const Saying = createContext<Said | null>(null);
// A completion ID is a decimal cursor. Never round-trip it through Number.
export const completionRef = /^task:([1-9]\d*)@([1-9]\d*)$/;
export const inspectable = (value: string) => !!parseStateRef(value) || completionRef.test(value);
const portable = (value: string) =>
  /^(?:run:|task:(?:\d+@|[^/]+\/)|observation:[^/]+\/|entry:[^/]+\/[^/]+\/|file:[^/]+\/.+@sha256:)/.test(value);
const decisionRef = /^(decision|elicitation|consultation):[1-9]\d*(?:@[1-9]\d*)?$/;
export const isRef = (value: string) =>
  !!parseStateRef(value) ||
  decisionRef.test(value) ||
  /^(entry|file|message|observation):/.test(value) ||
  portable(value) ||
  (value.startsWith("git:") && !!workObject(value));

type Parsed =
  | {
      kind: "entry";
      trajectory: string;
      id: string;
      stream: string;
      lines: [number, number] | null;
      view: string | null;
      image: string | null;
      revision: string | null;
      fragment: string | null;
    }
  | { kind: "file"; path: string; revision: string | null; lines: [number, number] | null; fragment: string | null }
  | { kind: "message" | "observation"; id: number; fragment: string | null; revision: string | null }
  | { kind: "task"; id: number }
  | { kind: "other" };

function entrySelection(fragment: string | null) {
  const [, stream = "", from, to, view = null, image = null] =
    /^(?:(?:(stdout|stderr):)?L(\d+)-L(\d+)|view=(\d+)|(image=\d+(?:&rect=\d+,\d+,\d+,\d+)?))$/.exec(fragment ?? "") ??
    [];
  return {
    stream,
    lines: from ? ([Number(from), Number(to)] as [number, number]) : null,
    view,
    image,
    fragment: from || view || image ? null : fragment,
  };
}

function parseEntry(value: string): Parsed | null {
  if (!value.startsWith("entry:") || value.length === 6) return null;
  const { key, revision, fragment } = parseReference(value);
  const [, trajectory, id] = /^(.+)\/([^/]+)$/.exec(key) ?? [];
  if (trajectory === undefined || id === undefined) return null;
  return { kind: "entry", trajectory, id, revision, ...entrySelection(fragment) };
}

function parseFile(value: string): Parsed | null {
  if (!value.startsWith("file:") || value.length === 5) return null;
  const { key: path, revision, fragment } = parseReference(value);
  const lines = /^L(\d+)-L(\d+)$/.exec(fragment ?? "");
  return {
    kind: "file",
    path,
    revision,
    lines: lines ? [Number(lines[1]), Number(lines[2])] : null,
    fragment: lines ? null : fragment,
  };
}

function parse(value: string): Parsed {
  if (portable(value)) return { kind: "other" };
  if (/^task:\d+$/.test(value)) return { kind: "task", id: Number(value.slice(5)) };
  const location = parseEntry(value) ?? parseFile(value);
  if (location) return location;
  if (/^(message|observation):\d/.test(value)) {
    const { kind, key, revision, fragment } = parseReference(value);
    if (/^\d+$/.test(key)) return { kind: kind as "message" | "observation", id: Number(key), revision, fragment };
  }
  return { kind: "other" };
}

// A file directly in a task's instruments/ folder is a view: it opens as the view, not as its source.
const viewOf = (parsed: Parsed) =>
  parsed.kind === "file" && /\/instruments\/[^/]+\.(json|html)$/.test(parsed.path) ? parsed.path : null;

const span = ([from, to]: [number, number]) => (from === to ? `${from}` : `${from}-${to}`);

// Reads shared by every chip and preview of the same target.
const reads = new Map<string, Promise<any>>();
const once = <T,>(key: string, read: () => Promise<T>): Promise<T & { error?: string }> => {
  if (!reads.has(key))
    reads.set(
      key,
      read().catch((error: Error) => ({ error: error.message })),
    );
  return reads.get(key)!;
};
const ownerOf = (trajectory: string, id: string) =>
  once(`owner:${trajectory}/${id}`, () => api.entryOwner(`${trajectory}/${id}`));

// Use the resolving owner's name (including for immutable agent ids), without briefly showing
// the previous target's entry number if a chip is reused.
function useOwner(parsed: Parsed) {
  const key = parsed.kind === "entry" ? `${parsed.trajectory}/${parsed.id}` : "";
  const [resolved, setResolved] = useState<{ key: string; owner: Awaited<ReturnType<typeof ownerOf>> }>();
  useEffect(() => {
    if (parsed.kind !== "entry") return;
    let current = true;
    ownerOf(parsed.trajectory, parsed.id).then((owner) => {
      if (current) setResolved({ key, owner });
    });
    return () => {
      current = false;
    };
  }, [key]);
  return resolved?.key === key ? resolved?.owner : undefined;
}

// Shorten in the middle, never at the end where file names, record ids and extensions live.
function compact(value: string, limit: number) {
  if (value.length <= limit) return value;
  const head = Math.floor((limit - 1) / 3);
  return `${value.slice(0, head)}…${value.slice(-(limit - head - 1))}`;
}

function pathTail(path: string) {
  const parts = path.split("/").filter(Boolean);
  return `${parts.length > 3 ? "…/" : path.startsWith("/") ? "/" : ""}${compact(parts.slice(-3).join("/"), 54)}`;
}

function revisionLabel(revision: string | null) {
  return revision ? ` · @${compact(revision.replace(/^sha256:/, ""), 15)}` : "";
}

// The short face keeps the domain and destination; the original URL remains the href and title.
function externalLabel(value: string) {
  try {
    const url = new URL(value);
    return `${url.host}${url.pathname === "/" ? "" : compact(url.pathname, 48)}${compact(url.search, 32)}${compact(url.hash, 24)}`;
  } catch {
    return value;
  }
}

function entryLabel(
  parsed: Extract<Parsed, { kind: "entry" }>,
  owner: Awaited<ReturnType<typeof ownerOf>> | undefined,
) {
  const name =
    (owner?.seq != null
      ? `${isSideThreadName(owner.trajectory) ? "Side-Thread" : owner.trajectory} #${owner.seq}`
      : `${compact(parsed.trajectory, 20)} · entry ${compact(parsed.id, 14)}`) + revisionLabel(parsed.revision);
  if (parsed.lines) return `${name} · ${parsed.stream || "lines"} ${span(parsed.lines)}`;
  if (parsed.image) return `${name} · ${parsed.image.replace("=", " ")}`;
  if (parsed.view) return `${name} · view ${parsed.view}`;
  return parsed.fragment ? `${name} · ${parsed.fragment}` : name;
}

function fileDetail(parsed: Extract<Parsed, { kind: "file" }>) {
  const name = revisionLabel(parsed.revision);
  if (parsed.lines) return `${name} · lines ${span(parsed.lines)}`;
  return parsed.fragment ? `${name} · ${parsed.fragment.replace("=", " ")}` : name;
}

function recordDetail(parsed: Extract<Parsed, { kind: "message" | "observation" }>) {
  const name = revisionLabel(parsed.revision);
  const attachment = parsed.kind === "message" && /^attachment=([^&]+)(?:&rect=(.*))?$/.exec(parsed.fragment ?? "");
  if (attachment)
    return `${name} · attachment ${compact(attachment[1]!, 15)}${attachment[2] ? ` · rect ${attachment[2]}` : ""}`;
  return parsed.fragment ? `${name} · ${parsed.fragment}` : name;
}

function label(parsed: Parsed, owner: Awaited<ReturnType<typeof ownerOf>> | undefined, value: string) {
  if (parsed.kind === "entry") return entryLabel(parsed, owner);
  if (parsed.kind === "file") {
    const path = pathTail(parsed.path);
    const split = path.lastIndexOf("/") + 1;
    return (
      <>
        {viewOf(parsed) && "View "}
        <span className="ref-detail">{path.slice(0, split)}</span>
        {path.slice(split)}
        <span className="ref-detail">{fileDetail(parsed)}</span>
      </>
    );
  }
  if (parsed.kind === "message" || parsed.kind === "observation") {
    const type = parsed.kind === "message" ? "Message" : "Observation";
    return (
      <>
        {type} #{parsed.id}
        <span className="ref-detail">{recordDetail(parsed)}</span>
      </>
    );
  }
  return stateLabel(value) ?? simpleLabel(value);
}
function stateLabel(value: string) {
  const idea = parseIdeaRef(value);
  if (idea) return `Idea · ${compact(idea.slug, 54)} · ${idea.revision ? `r${idea.revision}` : "latest"}`;
  const state = parseStateRef(value);
  if (state)
    return (
      <>
        <span className="ref-detail">
          {state.scope.startsWith("task:") ? `Task #${state.scope.slice(5)}` : compact(state.scope, 20)} /{" "}
        </span>
        <bdi>{compact(state.key, 54)}</bdi> · {state.revision ? `r${state.revision}` : "latest"}
      </>
    );
  return null;
}
function simpleLabel(value: string) {
  if (decisionRef.test(value))
    return `${value.startsWith("consultation:") ? "Consultation" : "Decision"} #${value.split(":")[1]}`;
  if (completionRef.test(value)) return `Task #${value.slice(5).replace("@", " · completion #")}`;
  if (/^task:\d+$/.test(value)) return `Task #${value.slice(5)}`;
  if (/^run:\d+$/.test(value)) return `Run #${value.slice(4)}`;
  return /^https?:\/\//i.test(value) ? externalLabel(value) : value;
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((b: any) => (b.type === "text" ? b.text : "")).join("\n")
      : "";

type PreviewResult =
  | { lines: string[]; from: number; changed?: boolean }
  | { error: string }
  | { prose: string; author?: string; changed?: boolean };

function cut(text: string, lines: [number, number] | null): PreviewResult {
  const from = lines?.[0] ?? 1;
  const end = Math.min(lines?.[1] ?? Infinity, from + 7);
  const excerpt = text
    .split("\n", end)
    .slice(from - 1, end)
    .map((line) => line.slice(0, 300));
  return excerpt.some(Boolean) ? { lines: excerpt, from } : { error: "No text at this location." };
}

function entryMessage(entries: api.StoredEntry[], id: string) {
  const entry = entries.find?.((e) => e.entry.id === id)?.entry;
  return entry?.type === "custom_message" ? entry : (entry as any)?.message;
}

async function entryPreview(parsed: Extract<Parsed, { kind: "entry" }>): Promise<PreviewResult> {
  const owner = await ownerOf(parsed.trajectory, parsed.id);
  if (!owner || owner.error) return { error: owner?.error ?? "No such entry." };
  // Keep owner metadata, not a whole transcript window for each reviewed reference.
  // A centered window reserves half its rows for predecessors. Two is
  // the smallest count guaranteed to include the target, even mid-record.
  const entries = await api.entriesWindow(owner.trajectory, { around: parsed.id }, 2);
  const message = entryMessage(entries, parsed.id);
  if (!message) return { error: "This entry has no message." };
  if (parsed.stream) return cut(message.details?.[parsed.stream] ?? "", parsed.lines);
  const text = textOf(message.content);
  return parsed.lines ? cut(text, parsed.lines) : { prose: text };
}

function excerpt(value: string) {
  const text = value
    .trim()
    .slice(0, 1200)
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();
  return text.length > 420 ? `${text.slice(0, 419)}…` : text;
}

async function recordPreview(
  parsed: Extract<Parsed, { kind: "message" | "observation" }>,
  state?: api.HostState,
): Promise<PreviewResult> {
  if (parsed.kind === "observation") {
    const row = await api.observation(parsed.id);
    return { prose: row.body };
  }
  const message = await api.message(parsed.id);
  const author = message.sender_id
    ? (state?.trajectories.find((t) => t.id === message.sender_id)?.name ?? "Agent")
    : message.kind === "message"
      ? humanAuthor(message)
      : "Host";
  return { prose: message.body, author };
}

async function filePreview(parsed: Extract<Parsed, { kind: "file" }>): Promise<PreviewResult> {
  const file = await api.taskFile(parsed.path);
  if (!file.ok) return { error: "File unavailable." };
  const changed = Boolean(parsed.revision && file.revision !== parsed.revision);
  if (!parsed.lines && /\.(?:md|mdx|txt|rst)$/i.test(parsed.path)) return { prose: file.text, changed };
  return { ...cut(file.text, parsed.lines), changed };
}

async function taskPreview(task?: api.TaskInfo): Promise<PreviewResult> {
  if (!task) return { error: "Task unavailable." };
  if (task.blocked_reason) return { prose: task.blocked_reason };
  const file = await api.taskFile(`${task.dir}/task.md`);
  if (!file.ok) return { error: "Brief unavailable." };
  const text = excerpt(file.text);
  const brief = text.split("\n")[0] === task.title ? text.slice(task.title.length).trim() : text;
  return { prose: brief || task.participants.map((p) => p.name).join(", ") || "No brief yet." };
}
async function previewOf(parsed: Parsed, task?: api.TaskInfo, state?: api.HostState): Promise<PreviewResult> {
  if (parsed.kind === "task") return taskPreview(task);
  if (parsed.kind === "entry")
    return parsed.image ? { prose: "Open this image in the evidence panel." } : entryPreview(parsed);
  if (parsed.kind === "file") return filePreview(parsed);
  return parsed.kind === "other" ? { error: "No preview." } : recordPreview(parsed, state);
}

function ImagePreview({ path }: { path: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let current = true;
    let objectUrl = "";
    void api.taskFileUrl(path).then(
      (src) => {
        if (current) setUrl((objectUrl = src));
        else URL.revokeObjectURL(src);
      },
      () => setUrl(""),
    );
    return () => {
      current = false;
      URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  return url ? (
    <img src={url} alt={fileName(path)} />
  ) : (
    <span>{url === "" ? "Image unavailable." : "Loading image…"}</span>
  );
}

function PreviewBody({ parsed, task }: { parsed: Parsed; task: api.TaskInfo | undefined }) {
  const { state } = useContext(Workspace);
  const [shown, setShown] = useState<PreviewResult>();
  useEffect(() => {
    let current = true;
    void previewOf(parsed, task, state)
      .catch(() => ({ error: "Preview unavailable." }))
      .then((result) => {
        if (current) setShown(result);
      });
    return () => {
      current = false;
    };
  }, [task?.dir, task?.blocked_reason, task?.description_revision]);
  if (!shown) return <span className="ref-detail">Loading preview…</span>;
  if ("error" in shown) return <span className="ref-detail">{shown.error}</span>;
  return (
    <>
      {shown.changed && <span className="ref-changed">Current file · differs from cited revision</span>}
      {"prose" in shown ? (
        <div className="ref-excerpt">
          {shown.author && <strong>{shown.author} · </strong>}
          {excerpt(shown.prose) || "No text to preview."}
        </div>
      ) : (
        <div className="ref-code">
          {shown.lines.map((line, i) => (
            <span key={i} data-line={shown.from + i}>
              {line}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

// A reference by what it points to, as plain text where a chip cannot go.
export function RefName({ value }: { value: string }) {
  const parsed = parse(value);
  const work = workObject(value, useContext(Workspace).state?.referenceRules?.rules);
  const owner = useOwner(parsed);
  return (
    <span className="ref-name" title={value}>
      {work ? workLabel(work) : label(parsed, owner, value)}
    </span>
  );
}

// Keep the real destination on the anchor. In particular, let the browser or
// webview offer its native link menu instead of the enclosing entry/agent menu.
export function WebLink({ href, children }: { href: string; children?: ReactNode }) {
  return (
    <a
      className={children == null ? "ref external-ref" : undefined}
      href={href}
      title={href}
      target="_blank"
      rel="noopener noreferrer"
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children ?? <RefFace value={href}>{externalLabel(href)}</RefFace>}
    </a>
  );
}

export function EvidenceRefs({ refs }: { refs: string[] }) {
  const rules = useContext(Workspace).state?.referenceRules?.rules;
  if (!refs.length) return null;
  return (
    <div className="refs">
      <span className="label">References</span>
      {refs.map((value, i) =>
        isRef(value) || /^(?:https?:\/\/|task:[1-9]\d*$)/i.test(value) || workObject(value, rules) ? (
          <RefChip key={i} value={value} />
        ) : (
          <span key={i}>{value}</span>
        ),
      )}
    </div>
  );
}

export function RefChip({ value }: { value: string }) {
  const object = workObject(value, useContext(Workspace).state?.referenceRules?.rules);
  if (object) return <WorkChip key={object.url ?? object.id} value={value} object={object} />;
  if (shorthandToken.test(value)) return <span>{value}</span>;
  if (portable(value) && !completionRef.test(value) && !referencePath(value))
    return <Citation key={value} value={value} />;
  return /^https?:\/\//i.test(value) ? <WebLink href={value} /> : <WorkspaceChip value={value} />;
}

// Keep the card adjacent to the trigger even inside a modal, a scrolled pane, or a narrow viewport.
function usePreviewPosition(visible: boolean) {
  const chip = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const trigger = chip.current,
      card = layer.current;
    if (!visible || !trigger || !card) return;
    if (!card.matches(":popover-open")) card.showPopover();
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const below = innerHeight - rect.bottom - 16;
      const above = rect.top - 16;
      card.style.maxHeight = `${Math.max(0, Math.max(above, below))}px`;
      const top = card.offsetHeight > below && above > below ? rect.top - card.offsetHeight - 8 : rect.bottom + 8;
      card.style.top = `${top}px`;
      card.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - card.offsetWidth - 8))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(card);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [visible]);
  return { chip, layer };
}

function previewHeading(parsed: Parsed, task: api.TaskInfo | undefined, face: ReactNode) {
  if (task)
    return (
      <>
        {task.title}
        <span className="ref-detail"> · {task.status}</span>
      </>
    );
  if (parsed.kind === "file") return fileName(parsed.path);
  return face;
}

function PreviewContent({ parsed, task }: { parsed: Parsed; task: api.TaskInfo | undefined }) {
  if (parsed.kind === "other") return null;
  if (parsed.kind === "file" && isImage(parsed.path))
    return (
      <>
        {parsed.revision && <span className="ref-changed">Current image · cited revision not verified</span>}
        <ImagePreview path={parsed.path} />
      </>
    );
  return <PreviewBody parsed={parsed} task={task} />;
}

// Both current files and task briefs use the whole-file endpoint.
export function previewReadsFile(value: string) {
  const { kind } = parse(value);
  return kind === "file" || kind === "task";
}

// Inline, non-navigating excerpt for an explicitly selected reference.
export function RefPreview({ value }: { value: string }) {
  const { state } = useContext(Workspace);
  const parsed = parse(value);
  if (parsed.kind === "other") return <span className="ref-detail">No inline preview.</span>;
  const task = parsed.kind === "task" ? state?.tasks.find((t) => t.id === parsed.id) : undefined;
  return <PreviewContent key={value} parsed={parsed} task={task} />;
}

function taskFace(task: api.TaskInfo, titleOnly: boolean) {
  if (titleOnly) return task.title;
  return (
    <>
      {task.title.length > 42 ? `${task.title.slice(0, 41)}…` : task.title}{" "}
      <span className="ref-detail">#{task.id}</span>
    </>
  );
}

// A keyboard focus change can leave the pointer resting on the previous chip.
// Only the most recent interaction should own a preview.
let dismissPreview: (() => void) | undefined;

function usePreview() {
  const [previewing, setPreviewing] = useState(false);
  const hide = useCallback(() => setPreviewing(false), []);
  const show = () => {
    dismissPreview?.();
    dismissPreview = hide;
    setPreviewing(true);
  };
  useLayoutEffect(() => {
    if (!previewing) return;
    dismissPreview = hide;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
    window.addEventListener("keydown", escape, true);
    return () => {
      if (dismissPreview === hide) dismissPreview = undefined;
      window.removeEventListener("keydown", escape, true);
    };
  }, [previewing]);
  return { show, hide, previewing };
}

export function WorkspaceChip({
  value,
  activate,
  children,
  ariaLabel,
  titleOnly = false,
}: {
  value: string;
  activate?: () => void;
  children?: ReactNode;
  ariaLabel?: string;
  titleOnly?: boolean;
}) {
  const { open, state } = useContext(Workspace);
  const said = useContext(Saying);
  const parsed = parse(value);
  const owner = useOwner(parsed);
  const task = parsed.kind === "task" ? state?.tasks.find((t) => t.id === parsed.id) : undefined;
  const { show, hide, previewing } = usePreview();
  const id = useId();
  const { chip, layer } = usePreviewPosition(previewing);
  const view = viewOf(parsed);
  const face = task ? taskFace(task, titleOnly) : (children ?? label(parsed, owner, value));
  const target = view ? `view:${view}` : value;
  return (
    <>
      <button
        type="button"
        ref={chip}
        className="ref ref-chip"
        data-ref={value}
        title={value}
        aria-label={ariaLabel}
        aria-describedby={previewing ? id : undefined}
        onClick={(event) => {
          hide();
          if (activate) {
            event.stopPropagation();
            activate();
          } else open(target, said?.ref);
        }}
        onPointerEnter={show}
        onPointerLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(event) => {
          if (activate) event.stopPropagation();
        }}
      >
        <RefFace value={target}>{face}</RefFace>
      </button>
      {previewing && (
        <div ref={layer} id={id} popover="manual" className="ref-preview" role="tooltip">
          <div className="ref-heading">
            <RefFace value={target}>{previewHeading(parsed, task, face)}</RefFace>
          </div>
          <PreviewContent key={value} parsed={parsed} task={task} />
          <div className="ref-target">{value}</div>
        </div>
      )}
    </>
  );
}
