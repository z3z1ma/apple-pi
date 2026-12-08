// A cited reference opened beside the work: a file with its cited lines marked, an image in a fixed frame, or an
// entry or message drawn as the record draws it. Each can be attached to the human's next message.
import { useContext, useEffect, useState } from "react";
import * as api from "./api.ts";
import { type HostState, type MessageRecord, type StoredEntry, type TaskFile } from "./api.ts";
import { isImage, Linked, RefChip, Path, TaskImage, Workspace } from "./instruments.tsx";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { blocksText, Output } from "./trajectory.tsx";
import "./evidence.css";

export function PanelHead({ what, whose, onClose }: { what: string; whose?: string; onClose: () => void }) {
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

function FileEvidence({ value, onClose }: { value: string; onClose: () => void }) {
  const { pick } = useContext(Workspace);
  const [, path, pinned, selection] = /^file:([^@#]+)(?:@([^#]+))?(?:#(.*))?$/.exec(value) ?? [];
  const [file, setFile] = useState<TaskFile>();
  const marked = /^L(\d+)-L(\d+)$/.exec(selection ?? "");
  const [range, setRange] = useState(marked ? { from: Number(marked[1]), to: Number(marked[2]) } : { from: 0, to: 0 });
  const shown = { from: range.from || 1, to: range.to || 1 };
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path]);
  const changed = Boolean(pinned && file?.ok && pinned !== file.revision);
  const choose = (n: number, extend: boolean) =>
    setRange(extend && range.from ? { from: Math.min(range.from, n), to: Math.max(range.to, n) } : { from: n, to: n });
  return (
    <section className="evidence file-place">
      <PanelHead what="File" onClose={onClose} />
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
        {changed && <p className="fact-line">changed since revision {pinned.slice(7, 15)}</p>}
        {file && !file.ok && <p className="fail-fact fact-line">{file.text}</p>}
      </div>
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
      {file?.ok && (
        <form
          className="lines"
          onSubmit={(event) => {
            event.preventDefault();
            pick(`file:${path}@${file.revision}${isImage(path) ? "" : `#L${shown.from}-L${shown.to}`}`);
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
      )}
    </section>
  );
}

function EntryEvidence({ value, onClose }: { value: string; onClose: () => void }) {
  const { pick } = useContext(Workspace);
  const [target, fragment] = value.split("#");
  const id = target.slice(target.lastIndexOf("/") + 1);
  const [, stream = "", from, to] = /^(?:(stdout|stderr):)?L(\d+)-L(\d+)$/.exec(fragment ?? "") ?? [];
  const [found, setFound] = useState<{ trajectory: string; entry: StoredEntry } | string>();
  useEffect(() => {
    api
      .entryOwner(target.slice("entry:".length))
      .then(async (owner) => ({
        trajectory: owner.trajectory,
        entry: (await api.entries(owner.trajectory)).find((e) => e.entry.id === id)!,
      }))
      .then(setFound, () => setFound("No such entry"));
  }, [value]);
  const message = typeof found === "object" ? (found.entry.entry as any).message : undefined;
  return (
    <section className="evidence">
      <PanelHead
        what="Entry"
        whose={typeof found === "object" ? `${found.trajectory} · #${found.entry.seq}` : undefined}
        onClose={onClose}
      />
      {typeof found === "string" && <p className="fact-line evidence-head">{found}</p>}
      {typeof found === "object" && (
        <div className="evidence-body">
          <p className="tool-line">
            <span className="dot" />
            <b>{found.trajectory}</b> · entry {found.entry.seq} · <When at={(found.entry.entry as any).timestamp} />
            {message &&
              ` · ${message.role === "toolResult" ? `${message.toolName} result${message.isError ? " · error" : ""}` : message.role}`}
          </p>
          {from && (
            <p className="fact-line">
              {stream || "lines"} {from}–{to}
            </p>
          )}
          {message?.role === "toolResult" ? (
            stream && message.details?.[stream] !== undefined ? (
              <Output
                value={message.details[stream]}
                kind={stream as "stdout" | "stderr"}
                entry={id}
                selecting={{ selection: { entry: id, stream, from: Number(from), to: Number(to) }, select() {} }}
              />
            ) : (
              <Output value={blocksText(message.content)} />
            )
          ) : message ? (
            <div className="said">
              <Linked
                text={blocksText(
                  typeof message.content === "string"
                    ? message.content
                    : message.content.filter((b: any) => b.type === "text"),
                )}
              />
            </div>
          ) : (
            <pre className="raw-entry">{JSON.stringify(found.entry.entry, null, 2)}</pre>
          )}
          <p className="evidence-actions">
            <button className="btn" onClick={() => pick(value)}>
              Attach
            </button>
            <button
              className="btn"
              onClick={() =>
                go(
                  paths.trajectory(
                    found.trajectory,
                    id,
                    from ? `${stream ? `${stream}:` : ""}${from}-${to}` : undefined,
                  ),
                )
              }
            >
              Open in record
            </button>
          </p>
        </div>
      )}
    </section>
  );
}

function MessageEvidence({ value, state, onClose }: { value: string; state?: HostState; onClose: () => void }) {
  const { pick } = useContext(Workspace);
  const [found, setFound] = useState<MessageRecord | string>();
  useEffect(() => {
    api.message(Number(value.slice("message:".length))).then(setFound, () => setFound("No such message"));
  }, [value]);
  const name = (id: string | null) => state?.trajectories.find((t) => t.id === id)?.name;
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
          <p className="tool-line">
            <span className="dot hollow" />
            <b>m{found.id}</b> · {found.sender_id ? name(found.sender_id) : found.kind === "message" ? "you" : "host"} ·{" "}
            {found.kind}
            {found.task_id !== null && ` · task ${found.task_id}`} · <When at={found.created_at} />
            {found.is_request ? ` · request to ${name(found.responder_id) ?? "you"}` : ""}
            {found.answers !== null && ` · answers m${found.answers}`}
          </p>
          <div className={found.kind === "message" ? "said" : "host-note"}>
            {found.kind === "message" ? <Linked text={found.body} /> : found.body}
          </div>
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

export function Evidence({ value, state, onClose }: { value: string; state?: HostState; onClose: () => void }) {
  if (value.startsWith("entry:")) return <EntryEvidence value={value} onClose={onClose} />;
  if (value.startsWith("message:")) return <MessageEvidence value={value} state={state} onClose={onClose} />;
  return <FileEvidence value={value} onClose={onClose} />;
}
