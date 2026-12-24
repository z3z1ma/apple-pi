import { useViewRoot } from "./view-root.ts";
import { session } from "./identity.ts";
import { humanAuthor, recipientLabel, personAddress } from "./identity.ts";
// A cited reference opened beside the work: a file with its cited lines marked, an image in a fixed frame, or an
// entry or message drawn as the record draws it. Each can be attached to the human's next message.
import { memo, useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { parseReference } from "../references.ts";
import * as api from "./api.ts";
import { type HostState, type MessageRecord, type StoredEntry, type TaskFile } from "./api.ts";
import { isImage, Linked, RefChip, Path, Workspace } from "./instruments.tsx";
import { go, openCodebaseFile, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { blocksText, Output } from "./trajectory.tsx";
import type { DeliveryDetails } from "./api.ts";
import { deliveredWords, networkSender } from "./record-facts.ts";
import { NetworkEvidence } from "./network-evidence.tsx";
import { Pictures, SentAttachments } from "./record-attachments.tsx";
import { AnnotationButton, AnnotatedImage, useAnnotation } from "./annotations.tsx";
import {
  copyEvidence,
  elementOf,
  isMenuKey,
  menuPoint,
  selectedLines,
  selectionContainsPoint,
  useEvidenceMenu,
} from "./evidence-menu.tsx";
import type { MenuPoint } from "./context-menu.ts";
import "./evidence.css";

export function PanelHead({ what, whose, onClose }: { what: string; whose?: string | undefined; onClose: () => void }) {
  return (
    <header className="panel-h">
      <span className="panel-what">
        <span className="label">{what}</span>
        {whose && <b>{whose}</b>}
      </span>
      <button className="close" aria-label="Close the side panel" title="Close · Esc" onClick={onClose}>
        ✕
      </button>
    </header>
  );
}

type Range = { from: number; to: number };

function useFileSelection(selection: string | undefined) {
  const marked = /^L(\d+)-L(\d+)$/.exec(selection ?? "");
  const [range, setRange] = useState<Range>(
    marked ? { from: Number(marked[1]), to: Number(marked[2]) } : { from: 0, to: 0 },
  );
  const shown = { from: range.from || 1, to: range.to || 1 };
  const choose = (n: number, extend: boolean) =>
    setRange(extend && range.from ? { from: Math.min(range.from, n), to: Math.max(range.to, n) } : { from: n, to: n });
  return { marked, range, shown, setRange, choose };
}

function changedRevision(file?: TaskFile, pinned?: string) {
  return pinned && file?.ok && pinned !== file.revision ? pinned.slice(7, 15) : undefined;
}

function FileHeading({
  path,
  pinned,
  file,
  marked,
  livePath,
}: {
  path: string;
  pinned: string | undefined;
  file: TaskFile | undefined;
  marked: RegExpExecArray | null;
  livePath?: { root: string; path: string } | undefined;
}) {
  const changed = changedRevision(file, pinned);
  return (
    <div className="evidence-head">
      <h2 className="panel-title">{path.split("/").pop()}</h2>
      <p className="fact-line">
        <Path value={path} />
        <span title={file?.revision}>revision {file?.revision.slice(7, 15)}</span>
        {marked && (
          <span>
            cited lines {marked[1]}–{marked[2]}
          </span>
        )}
      </p>
      {changed !== undefined && <p className="fact-line">changed since revision {changed}</p>}
      {file && !file.ok && <p className="fail-fact fact-line">{file.text}</p>}
      {livePath && (
        <p className="evidence-actions">
          <button
            type="button"
            className="btn small"
            onClick={() => openCodebaseFile(livePath.root, livePath.path)}
            title="Open the current workspace file for editing; keep this cited reference beside it"
          >
            Open live in Codebase
          </button>
        </p>
      )}
    </div>
  );
}

function filePick(range: Range, line: number) {
  return line >= range.from && line <= range.to ? range : { from: line, to: line };
}

// Keep all wrapped lines selectable and available to browser find. Reconcile
// only the chunks whose local highlight changed; actions on the container
// always see the latest selection, workspace and menu state.
const chunkSize = 128;
const LineChunk = memo(function LineChunk({ lines, start, from, to }: Range & { lines: string[]; start: number }) {
  return lines.slice(start, start + chunkSize).map((text, index) => {
    const n = start + index + 1;
    return (
      <div key={n} data-line={n} className={n >= from && n <= to ? "line marked" : "line"}>
        <button className="n" tabIndex={-1} aria-label={`Line ${n}`}>
          {n}
        </button>
        <pre>{text}</pre>
      </div>
    );
  });
});
const FileLines = memo(function FileLines({ lines, from, to }: Range & { lines: string[] }) {
  return Array.from({ length: Math.ceil(lines.length / chunkSize) }, (_, i) => {
    const start = i * chunkSize;
    const first = Math.max(start + 1, from);
    const last = Math.min(start + chunkSize, to);
    return (
      <LineChunk
        key={start}
        lines={lines}
        start={start}
        from={first <= last ? first : 0}
        to={first <= last ? last : 0}
      />
    );
  });
});

function FileContents({
  path,
  file,
  lines,
  range,
  choose,
  setRange,
}: {
  path: string;
  file: TaskFile | undefined;
  lines: string[];
  range: Range;
  choose: (n: number, extend: boolean) => void;
  setRange: (range: Range) => void;
}) {
  const { pick } = useContext(Workspace);
  const annotate = useAnnotation();
  const view = useRef<HTMLDivElement>(null);
  const menu = useEvidenceMenu();
  useEffect(() => menu.close(), [path, file?.revision]);
  const open = (source: HTMLElement, point: MenuPoint, chosen: Range, words?: string) => {
    if (!file?.ok) return;
    const reference = `file:${path}@${file.revision}#L${chosen.from}-L${chosen.to}`;
    const label = `${path.split("/").pop()} · lines ${chosen.from}–${chosen.to}`;
    const quote = words ?? lines.slice(chosen.from - 1, chosen.to).join("\n");
    const actions = [
      { label: "Attach", run: () => pick(reference) },
      { label: "Copy text", run: () => copyEvidence(quote) },
      {
        label: "Copy reference",
        run: () => copyEvidence(reference),
      },
    ];
    if (annotate)
      actions.unshift({
        label: "Comment",
        run: () => {
          getSelection()?.removeAllRanges();
          annotate({ reference, label, quote });
        },
      });
    setRange(chosen);
    menu.open(source, point, label, actions, words !== undefined);
  };
  const contextLine = (event: MouseEvent<HTMLDivElement>) => {
    const row = elementOf(event.target as Node)?.closest<HTMLElement>(".line[data-line]");
    if (!row || !event.currentTarget.contains(row)) return;
    const line = Number(row.dataset.line);
    const point = { x: event.clientX, y: event.clientY };
    let target = filePick(range, line);
    let words: string | undefined;
    if (selectionContainsPoint(point)) {
      const picked = selectedLines((node) => {
        const row = elementOf(node)?.closest<HTMLElement>(".line[data-line]");
        return row && view.current?.contains(row) ? Number(row.dataset.line) : undefined;
      });
      if (!picked) return;
      target = { from: Math.min(picked.anchor, picked.head), to: Math.max(picked.anchor, picked.head) };
      words = getSelection()!.toString();
    }
    event.preventDefault();
    event.stopPropagation();
    open(row, point, target, words);
  };
  return (
    <div
      className="file-view"
      ref={view}
      onPointerDown={(event) => {
        if (event.button === 2 && event.target instanceof Element && event.target.closest(".line[data-line]"))
          event.preventDefault();
      }}
      onContextMenu={contextLine}
      onClick={(event) => {
        if (event.target instanceof HTMLButtonElement && event.target.matches(".line > .n"))
          choose(Number(event.target.parentElement!.dataset.line), event.shiftKey);
      }}
      onKeyDown={(event) => {
        const source = event.target;
        if (!isMenuKey(event) || !(source instanceof HTMLButtonElement) || !source.matches(".line > .n")) return;
        event.preventDefault();
        open(source, menuPoint(source), filePick(range, Number(source.parentElement!.dataset.line)));
      }}
    >
      <FileLines lines={lines} from={range.from} to={range.to} />
      {menu.menu}
    </div>
  );
}

function FileAttachment({
  path,
  revision,
  lines,
  shown,
  setRange,
}: {
  path: string;
  revision: string;
  lines: string[];
  shown: Range;
  setRange: (range: Range) => void;
}) {
  const { pick } = useContext(Workspace);
  const reference = `file:${path}@${revision}#L${shown.from}-L${shown.to}`;
  const valid =
    Number.isInteger(shown.from) &&
    Number.isInteger(shown.to) &&
    shown.from >= 1 &&
    shown.to >= shown.from &&
    shown.to <= lines.length;
  return (
    <form
      className="lines"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) pick(reference);
      }}
    >
      {!isImage(path) && (
        <>
          Lines{" "}
          <input
            name="from"
            type="number"
            min={1}
            value={shown.from}
            onChange={(e) => setRange({ ...shown, from: Number(e.target.value) })}
          />
          to{" "}
          <input
            name="to"
            type="number"
            min={1}
            value={shown.to}
            onChange={(e) => setRange({ ...shown, to: Number(e.target.value) })}
          />
        </>
      )}
      <button className="btn" disabled={!valid}>
        Attach
      </button>
      {valid && (
        <AnnotationButton
          reference={reference}
          label={`${path.split("/").pop()} · lines ${shown.from}–${shown.to}`}
          quote={lines.slice(shown.from - 1, shown.to).join("\n")}
        />
      )}
    </form>
  );
}

function FileImage({ path, pinned, selection }: { path: string; pinned?: string; selection?: string }) {
  const [image, setImage] = useState<Awaited<ReturnType<typeof api.taskFileImage>>>();
  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    api.taskFileImage(path).then(
      (loaded) => {
        if (!loaded) {
          if (!cancelled) setImage(null);
          return;
        }
        if (cancelled) URL.revokeObjectURL(loaded.url);
        else {
          url = loaded.url;
          setImage(loaded);
        }
      },
      () => !cancelled && setImage(null),
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  if (!image)
    return <p className="fact-line evidence-head">{image === null ? `Cannot load ${path}` : "Reading image…"}</p>;
  const rect = /^rect=(\d+),(\d+),(\d+),(\d+)$/.exec(selection ?? "");
  return (
    <>
      <FileHeading path={path} pinned={pinned} file={{ revision: image.revision, ok: true, text: "" }} marked={null} />
      <div className="file-view">
        <AnnotatedImage
          src={image.url}
          alt={path}
          reference={`file:${path}@${image.revision}`}
          {...(rect && pinned === image.revision
            ? { initialRegion: [Number(rect[1]), Number(rect[2]), Number(rect[3]), Number(rect[4])] }
            : {})}
        />
      </div>
    </>
  );
}

const excludedCodebaseParts = new Set([".apple-pi", ".git", "node_modules"]);

function candidateCodebasePath(root: string | undefined, path: string) {
  if (!root?.startsWith("/")) return undefined;
  const prefix = `${root.replace(/\/+$/, "")}/`;
  if (!path.startsWith(prefix)) return undefined;
  const relative = path.slice(prefix.length);
  const safe = relative.split("/").every((part) => {
    const lower = part.toLowerCase();
    return (
      part && part !== "." && part !== ".." && !excludedCodebaseParts.has(lower) && !lower.startsWith(".apple-pi-save-")
    );
  });
  return safe &&
    relative.length <= 4096 &&
    relative.isWellFormed() &&
    !relative.includes("\\") &&
    !relative.includes("\0")
    ? relative
    : undefined;
}

async function readFileEvidence(root: string, path: string, candidate: string | undefined, signal: AbortSignal) {
  // On success this one read also establishes that Codebase serves the live workspace path as text.
  if (candidate) {
    try {
      const { text, revision } = await api.codebaseFile(root, candidate, signal);
      return { file: { text, revision, ok: true }, livePath: { root, path: candidate } };
    } catch {
      if (signal.aborted) return;
    }
  }
  const file = await api.taskFile(path).catch(() => ({ revision: "", text: `cannot load ${path}`, ok: false }));
  return { file };
}

function useFileEvidence(path: string) {
  const { state } = useContext(Workspace);
  const view = useViewRoot();
  const root =
    [view, session()?.cwd].find((base) => candidateCodebasePath(base, path)) ??
    state?.trajectories.find((agent) => candidateCodebasePath(agent.cwd, path))?.cwd ??
    view;
  const candidate = candidateCodebasePath(root, path);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof readFileEvidence>>>();
  useEffect(() => {
    if (isImage(path)) return;
    const controller = new AbortController();
    void readFileEvidence(root, path, candidate, controller.signal).then((result) => {
      if (!controller.signal.aborted) setLoaded(result);
    });
    return () => controller.abort();
  }, [root, path, candidate]);
  const { file, livePath } = loaded ?? {};
  return { file, livePath: livePath?.root === root && livePath.path === candidate ? livePath : undefined };
}

function FileEvidence({ value, onClose }: { value: string; onClose: () => void }) {
  const { key: path, revision, fragment } = parseReference(value === "file:" ? "file:/" : value);
  const pinned = revision ?? undefined;
  const selection = fragment ?? undefined;
  const { file, livePath } = useFileEvidence(path);
  const lines = useMemo(() => (file?.ok ? file.text.split("\n") : []), [file]);
  const { marked, range, shown, setRange, choose } = useFileSelection(selection);
  return (
    <section className="evidence file-place">
      <PanelHead what="File" onClose={onClose} />
      {isImage(path) ? (
        <FileImage
          key={value}
          path={path}
          {...(pinned === undefined ? {} : { pinned })}
          {...(selection === undefined ? {} : { selection })}
        />
      ) : (
        <>
          <FileHeading path={path} pinned={pinned} file={file} marked={marked} livePath={livePath} />
          <FileContents path={path} file={file} lines={lines} range={range} choose={choose} setRange={setRange} />
          {file?.ok && (
            <FileAttachment path={path} revision={file.revision} lines={lines} shown={shown} setRange={setRange} />
          )}
        </>
      )}
    </section>
  );
}

type EntryReference = {
  target: string;
  value: string;
  id: string;
  stream: "stdout" | "stderr" | "";
  from: string | undefined;
  to: string | undefined;
};
type FoundEntry = { trajectory: string; entry: StoredEntry };

function parseEntryReference(value: string): EntryReference {
  const [target = "", fragment] = value.split("#");
  const id = target.slice(target.lastIndexOf("/") + 1);
  const [, stream = "", from, to] = /^(?:(stdout|stderr):)?L(\d+)-L(\d+)$/.exec(fragment ?? "") ?? [];
  return { target, value, id, stream: stream as EntryReference["stream"], from, to };
}

async function loadEntry({ target, id }: EntryReference): Promise<FoundEntry> {
  const owner = await api.entryOwner(target.slice("entry:".length));
  const entry = (await api.entriesWindow(owner.trajectory, { around: id })).find((e) => e.entry.id === id);
  if (!entry) throw new Error("No such entry");
  return { trajectory: owner.trajectory, entry };
}

type EntryMessage = Extract<StoredEntry["entry"], { type: "message" }>["message"];

function entryMessageLabel(message: EntryMessage | undefined) {
  if (!message) return "";
  if (message.role !== "toolResult") return ` · ${message.role}`;
  return ` · ${message.toolName} result${message.isError ? " · error" : ""}`;
}

function EntryContents({ entry, reference }: { entry: StoredEntry["entry"]; reference: EntryReference }) {
  if (entry.type === "custom_message" && networkSender(entry)) {
    const details = entry.details as DeliveryDetails;
    return (
      <>
        <p className="network-delivery">{deliveredWords(entry.content, details)}</p>
        <NetworkEvidence details={details} />
      </>
    );
  }
  if (entry.type === "custom_message")
    return (
      <div className="said">
        <Linked text={deliveredWords(entry.content, entry.details as DeliveryDetails | undefined)} />
        <Pictures content={entry.content} reference={reference.target} selected={reference.value} />
        <SentAttachments ids={(entry.details as DeliveryDetails | undefined)?.attachments} previews={false} />
      </div>
    );
  if (entry.type !== "message") return <pre className="raw-entry">{JSON.stringify(entry, null, 2)}</pre>;
  const message = entry.message;
  if (message.role === "toolResult")
    return (
      <>
        <ToolResultContents message={message} reference={reference} />
        <Pictures content={message.content} reference={reference.target} selected={reference.value} />
      </>
    );
  if (!("content" in message)) return <pre className="raw-entry">{JSON.stringify(entry, null, 2)}</pre>;
  return (
    <div className="said">
      <Linked
        text={blocksText(
          typeof message.content === "string" ? message.content : message.content.filter((b) => b.type === "text"),
        )}
      />
      <Pictures content={message.content} reference={reference.target} selected={reference.value} />
    </div>
  );
}

function ToolResultContents({
  message,
  reference: { id, stream, from, to },
}: {
  message: Extract<EntryMessage, { role: "toolResult" }>;
  reference: EntryReference;
}) {
  const details = message.details;
  const output =
    stream && details && typeof details === "object" && stream in details
      ? (details as Record<string, unknown>)[stream]
      : undefined;
  if (typeof output !== "string") return <Output value={blocksText(message.content)} />;
  return (
    <Output
      value={output}
      kind={stream}
      entry={id}
      selecting={{ selection: { entry: id, stream, from: Number(from), to: Number(to) }, select() {} }}
    />
  );
}

function EntryRecord({ found, reference, value }: { found: FoundEntry; reference: EntryReference; value: string }) {
  const { pick } = useContext(Workspace);
  const entry = found.entry.entry;
  const message = entry.type === "message" ? entry.message : undefined;
  const { id, stream, from, to } = reference;
  return (
    <div className="evidence-body">
      <p className="tool-line">
        <span className="dot" />
        <b>{found.trajectory}</b> · entry {found.entry.seq} · <When at={entry.timestamp} />
        {entryMessageLabel(message)}
      </p>
      {from && (
        <p className="fact-line">
          {stream || "lines"} {from}–{to}
        </p>
      )}
      <EntryContents entry={entry} reference={reference} />
      <p className="evidence-actions">
        <button className="btn" onClick={() => pick(value)}>
          Attach
        </button>
        <AnnotationButton reference={value} label={`${found.trajectory} · entry ${found.entry.seq}`} />
        <button
          className="btn"
          onClick={() =>
            go(paths.trajectory(found.trajectory, id, from ? `${stream ? `${stream}:` : ""}${from}-${to}` : undefined))
          }
        >
          Open in record
        </button>
      </p>
    </div>
  );
}

function EntryEvidence({ value, onClose }: { value: string; onClose: () => void }) {
  const reference = parseEntryReference(value);
  const [found, setFound] = useState<FoundEntry | string>();
  useEffect(() => {
    loadEntry(parseEntryReference(value)).then(setFound, () => setFound("No such entry"));
  }, [value]);
  return (
    <section className="evidence">
      <PanelHead
        what="Entry"
        whose={typeof found === "object" ? `${found.trajectory} · #${found.entry.seq}` : undefined}
        onClose={onClose}
      />
      {typeof found === "string" && <p className="fact-line evidence-head">{found}</p>}
      {typeof found === "object" && <EntryRecord found={found} reference={reference} value={value} />}
    </section>
  );
}

function MessageFacts({ found, state }: { found: MessageRecord; state?: HostState | undefined }) {
  const name = (id: string | null) => state?.trajectories.find((t) => t.id === id)?.name;
  return (
    <p className="tool-line">
      <span className="dot hollow" />
      <b>m{found.id}</b> ·{" "}
      {found.sender_id ? name(found.sender_id) : found.kind === "message" ? humanAuthor(found) : "host"} · {found.kind}
      {found.task_id !== null && ` · task ${found.task_id}`} · <When at={found.created_at} />
      {found.decision_id ? (
        <RefChip value={`decision:${found.decision_id}`} />
      ) : found.is_request ? (
        ` · request to ${name(found.responder_id) ?? recipientLabel(found.responder_person_id ? personAddress(found.responder_person_id) : "human")}`
      ) : (
        ""
      )}
      {found.answers !== null && ` · answers m${found.answers}`}
    </p>
  );
}

function MessageEvidence({
  value,
  state,
  onClose,
}: {
  value: string;
  state?: HostState | undefined;
  onClose: () => void;
}) {
  const { pick } = useContext(Workspace);
  const [found, setFound] = useState<MessageRecord | string>();
  useEffect(() => {
    api.message(Number(value.slice("message:".length).split("#")[0])).then(setFound, () => setFound("No such message"));
  }, [value]);
  return (
    <section className="evidence">
      <PanelHead
        what="Message"
        whose={typeof found === "object" ? `message ${found.id}` : undefined}
        onClose={onClose}
      />
      {typeof found === "string" && <p className="fact-line evidence-head">{found}</p>}
      {typeof found === "object" && (
        <div className="evidence-body">
          <MessageFacts found={found} state={state} />
          <div className={found.kind === "message" ? "said" : "host-note"}>
            {found.kind === "message" ? <Linked text={found.body} /> : found.body}
          </div>
          <SentAttachments ids={found.attachments} reference={value.split("#")[0]} selected={value} />
          {found.refs && (
            <p className="refs">
              {(JSON.parse(found.refs) as string[]).map((ref, i) => (
                <RefChip key={i} value={ref} />
              ))}
            </p>
          )}
          <p className="evidence-actions">
            <button className="btn" onClick={() => pick(value)}>
              Attach
            </button>
            <AnnotationButton reference={value} label={`message ${found.id}`} />
          </p>
        </div>
      )}
    </section>
  );
}

export function Evidence({
  value,
  state,
  onClose,
}: {
  value: string;
  state?: HostState | undefined;
  onClose: () => void;
}) {
  if (value.startsWith("entry:")) return <EntryEvidence value={value} onClose={onClose} />;
  if (value.startsWith("message:")) return <MessageEvidence value={value} state={state} onClose={onClose} />;
  return <FileEvidence key={value} value={value} onClose={onClose} />;
}
