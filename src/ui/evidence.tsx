// A cited reference opened beside the work: a file with its cited lines marked, an image in a fixed frame, or an
// entry or message drawn as the record draws it. Each can be attached to the human's next message.
import { useContext, useEffect, useState } from "react";
import * as api from "./api.ts";
import { type HostState, type MessageRecord, type StoredEntry, type TaskFile } from "./api.ts";
import { isImage, Linked, RefChip, Path, TaskImage, Workspace } from "./instruments.tsx";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { blocksText, Output } from "./trajectory.tsx";
import type { DeliveryDetails } from "./api.ts";
import { deliveredWords } from "./record-facts.ts";
import { Pictures, SentAttachments } from "./record-attachments.tsx";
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
}: {
  path: string;
  pinned: string | undefined;
  file: TaskFile | undefined;
  marked: RegExpExecArray | null;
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
    </div>
  );
}

function FileContents({
  path,
  file,
  range,
  choose,
}: {
  path: string;
  file: TaskFile | undefined;
  range: Range;
  choose: (n: number, extend: boolean) => void;
}) {
  return (
    <div className="file-view">
      {file?.ok && isImage(path) && (
        <div className="image-frame">
          <TaskImage path={path} />
        </div>
      )}
      {file?.ok &&
        !isImage(path) &&
        file.text.split("\n").map((line, i) => (
          <div key={i} className={i + 1 >= range.from && i + 1 <= range.to ? "line marked" : "line"}>
            <button className="n" tabIndex={-1} onClick={(event) => choose(i + 1, event.shiftKey)}>
              {i + 1}
            </button>
            <pre>{line}</pre>
          </div>
        ))}
    </div>
  );
}

function FileAttachment({
  path,
  revision,
  shown,
  setRange,
}: {
  path: string;
  revision: string;
  shown: Range;
  setRange: (range: Range) => void;
}) {
  const { pick } = useContext(Workspace);
  return (
    <form
      className="lines"
      onSubmit={(event) => {
        event.preventDefault();
        pick(`file:${path}@${revision}${isImage(path) ? "" : `#L${shown.from}-L${shown.to}`}`);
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
      <button className="btn">Attach</button>
    </form>
  );
}

function FileEvidence({ value, onClose }: { value: string; onClose: () => void }) {
  const [, path = "", pinned, selection] = /^file:([^@#]+)(?:@([^#]+))?(?:#(.*))?$/.exec(value) ?? [];
  const [file, setFile] = useState<TaskFile>();
  const { marked, range, shown, setRange, choose } = useFileSelection(selection);
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path]);
  return (
    <section className="evidence file-place">
      <PanelHead what="File" onClose={onClose} />
      <FileHeading path={path} pinned={pinned} file={file} marked={marked} />
      <FileContents path={path} file={file} range={range} choose={choose} />
      {file?.ok && <FileAttachment path={path} revision={file.revision} shown={shown} setRange={setRange} />}
    </section>
  );
}

type EntryReference = {
  target: string;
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
  return { target, id, stream: stream as EntryReference["stream"], from, to };
}

async function loadEntry({ target, id }: EntryReference): Promise<FoundEntry> {
  const owner = await api.entryOwner(target.slice("entry:".length));
  const entry = (await api.entries(owner.trajectory)).find((e) => e.entry.id === id);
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
  if (entry.type === "custom_message")
    return (
      <div className="said">
        <Linked text={deliveredWords(entry.content, entry.details as DeliveryDetails | undefined)} />
        <Pictures content={entry.content} reference={reference.target} />
        <SentAttachments ids={(entry.details as DeliveryDetails | undefined)?.attachments} previews={false} />
      </div>
    );
  if (entry.type !== "message") return <pre className="raw-entry">{JSON.stringify(entry, null, 2)}</pre>;
  const message = entry.message;
  if (message.role === "toolResult") return <ToolResultContents message={message} reference={reference} />;
  if (!("content" in message)) return <pre className="raw-entry">{JSON.stringify(entry, null, 2)}</pre>;
  return (
    <div className="said">
      <Linked
        text={blocksText(
          typeof message.content === "string" ? message.content : message.content.filter((b) => b.type === "text"),
        )}
      />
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
      <b>m{found.id}</b> · {found.sender_id ? name(found.sender_id) : found.kind === "message" ? "you" : "host"} ·{" "}
      {found.kind}
      {found.task_id !== null && ` · task ${found.task_id}`} · <When at={found.created_at} />
      {found.is_request ? ` · request to ${name(found.responder_id) ?? "you"}` : ""}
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
    api.message(Number(value.slice("message:".length))).then(setFound, () => setFound("No such message"));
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
          <SentAttachments ids={found.attachments} reference={value} />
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
  return <FileEvidence value={value} onClose={onClose} />;
}
