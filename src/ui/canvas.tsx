import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Box, CanvasRef, Diagram } from "../core/canvas.ts";
import { canvasBounds, expand, itemMap } from "../core/canvas-geometry.ts";
import type { HostState } from "./api.ts";
import { CanvasEditor } from "./canvas-editor.tsx";
import { CanvasLibrary } from "./canvas-library.tsx";
import { CanvasChat } from "./canvas-chat.tsx";
import { canvasPng } from "./canvas-art.tsx";
import { CanvasSession, archiveCanvas, createCanvas, readCanvas } from "./canvas-sync.ts";
import { canvasLink, go, paths } from "./route.ts";
import { ask } from "./controls.tsx";
import { showMenu } from "./context-menu.ts";
import { fullTime } from "./time.tsx";
import "./canvas.css";

type Target = { id?: string; revision?: number; box?: Box; ids: string[]; state: HostState };
type Open = Target & { session: CanvasSession };
type Attachment = { reference: CanvasRef; title: string; png: Blob };
const home = () => go(paths.canvas());
function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function saveFile(diagram: Diagram) {
  download(new Blob([JSON.stringify(diagram, null, 2)], { type: "application/json" }), `${diagram.title}.json`);
}
function saved(session: CanvasSession) {
  return new Promise<void>((resolve, reject) => {
    function ready() {
      if (session.saving) return;
      if (session.error || session.conflict) {
        stop();
        reject(new Error("Resolve unsaved changes before sharing."));
      } else if (!session.dirty) {
        stop();
        resolve();
      }
    }
    const stop = session.subscribe(ready);
    void session.save();
    ready();
  });
}
function useShare(session: CanvasSession) {
  const [attachment, attach] = useState<Attachment>();
  const [notice, report] = useState("");
  const [manual, setManual] = useState("");
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => report(""), 3600);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copy(reference: CanvasRef) {
    const link = canvasLink(reference);
    try {
      await navigator.clipboard.writeText(link);
      report("Link copied");
    } catch {
      setManual(link);
    }
  }
  async function share(action: "attach" | "link" | "png", box: Box, ids?: string[]) {
    const token = ++sequence.current;
    const diagram = session.document;
    setManual("");
    try {
      if (action !== "png" && session.dirty) await saved(session);
      if (token !== sequence.current) return;
      if (diagram !== session.document) throw new Error("The canvas changed. Select the area again.");
      const { id, revision } = session.base;
      const reference = { id, revision, box, ...(ids && { ids }) };
      if (action === "link") return await copy(reference);
      const png = await canvasPng(diagram.items, box);
      if (token !== sequence.current) return;
      if (action === "png") download(png, `${diagram.title}.png`);
      else attach({ reference, title: diagram.title, png });
    } catch (e) {
      report((e as Error).message);
    }
  }
  return { share, notice, manual, setManual, attachment, attach, report };
}

type HeaderProps = Open & { report: (text: string) => void; fork: () => void; blocked: boolean };
function Revision({ session, revision, box, ids }: Open) {
  const { id } = session.base;
  if (!revision) return null;
  return (
    <button className="btn small" onClick={() => go(paths.canvas(id, undefined, box, ids))}>
      Open live
    </button>
  );
}
function status({ session, revision }: Open) {
  const { base, dirty } = session;
  if (session.error || session.conflict) return "Unsaved";
  const label = revision
    ? `Snapshot · v${revision}`
    : base.archived
      ? "Archived"
      : dirty
        ? "Saving…"
        : `Saved · v${base.revision}`;
  return label;
}
function CanvasStatus(props: Open) {
  const {
    revision,
    session: { base },
  } = props;
  return (
    <span className="cv-saved" data-pinned={!!revision} title={`${base.author} · ${fullTime(base.updatedAt)}`}>
      <span>{status(props)}</span>
      {revision && <b>v{revision}</b>}
    </span>
  );
}
function BoardHeader(props: HeaderProps) {
  const { session, revision, report, fork, blocked } = props;
  const { base, document: doc, dirty } = session;
  const menu = useRef<HTMLDivElement>(null);
  const [title, rename] = useState(doc.title);
  const [latest, setLatest] = useState(base.revision);
  const [working, setWorking] = useState(false);
  const readOnly = !!revision || base.archived;
  function open(button: HTMLButtonElement) {
    const el = menu.current!;
    if (el.matches(":popover-open")) return el.hidePopover();
    const r = button.getBoundingClientRect();
    rename(doc.title);
    showMenu(el, button, { x: r.left, y: r.bottom + 5 });
    session.options(true);
    el.querySelector("input")?.select();
    if (revision)
      void readCanvas(base.id)
        .then((s) => setLatest(s.revision))
        .catch((e) => report(e.message));
  }
  async function archive() {
    setWorking(true);
    try {
      await archiveCanvas(base);
      menu.current?.hidePopover();
      await session.refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="cv-header">
      <button className="cv-back" title="All canvases" aria-label="All canvases" onClick={home}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M7 3 2 8l5 5M2 8h12" />
        </svg>
      </button>
      <button
        className="cv-title"
        onClick={(e) => open(e.currentTarget)}
        title={`${doc.title} · Canvas options`}
        aria-label={`Canvas options: ${doc.title}`}
      >
        <strong>{doc.title}</strong>
        <svg width="12" height="12" viewBox="0 0 12 12">
          <path stroke="currentColor" fill="none" d="m2 4 4 4 4-4" />
        </svg>
      </button>
      <CanvasStatus {...props} />
      <Revision {...props} />
      <div ref={menu} className="cv-menu" popover="auto" onToggle={(e) => session.options(e.newState === "open")}>
        {!readOnly && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              session.change({ ...doc, title: title.trim() });
              menu.current?.hidePopover();
            }}
          >
            <input aria-label="Canvas title" maxLength={120} value={title} onChange={(e) => rename(e.target.value)} />
            <button disabled={!title.trim() || title.trim() === doc.title} className="btn">
              Rename
            </button>
          </form>
        )}
        <p>
          {base.author} · {fullTime(base.updatedAt)}
        </p>
        <div className="cv-history">
          <button
            className="btn"
            disabled={dirty || base.revision === 1}
            onClick={() => go(paths.canvas(base.id, base.revision - 1))}
          >
            Previous
          </button>
          <span>v{base.revision}</span>
          <button
            className="btn"
            disabled={!revision || base.revision >= latest}
            onClick={() => go(paths.canvas(base.id, base.revision + 1))}
          >
            Next
          </button>
        </div>
        <button className="btn" disabled={blocked} onClick={fork}>
          {revision ? "Edit a copy" : "Duplicate canvas"}
        </button>
        <button className="btn" onClick={() => saveFile(doc)}>
          Download JSON
        </button>
        {!revision && (
          <button className="btn" disabled={dirty || working} onClick={() => void archive()}>
            {base.archived ? "Restore canvas" : "Archive canvas"}
          </button>
        )}
      </div>
    </div>
  );
}
function Problems({ session, blocked, fork }: HeaderProps) {
  if (session.conflict || session.error)
    return (
      <div className="cv-message" role="alert">
        <span>
          {session.conflict
            ? `Changed by ${session.conflict.author} · v${session.conflict.revision}. Your edits are not saved.`
            : session.error}
        </span>
        {!session.conflict && (
          <button className="btn" onClick={() => void session.save()}>
            Retry
          </button>
        )}
        <button className="btn" disabled={blocked} onClick={fork}>
          Save as copy
        </button>
        <button
          className="link"
          onClick={async () => {
            const doc = session.document;
            if (
              (await ask("Discard local changes?", "Only your unsaved edits will be removed.", "Discard")) &&
              session.document === doc
            )
              session.discard();
          }}
        >
          Discard
        </button>
      </div>
    );
  if (session.offline)
    return (
      <div className="cv-message" role="status">
        Unable to check for updates. Reconnecting…
      </div>
    );
  return null;
}
function initialFocus({ session, box, ids }: Open): CanvasRef | undefined {
  const {
    id,
    revision,
    document: { items },
  } = session.base;
  const selected = new Set(ids);
  const matches = items.filter((it) => selected.has(it.id));
  if (!box && !matches.length) return;
  return { id, revision, box: box ?? expand(canvasBounds(matches, itemMap(items)), 24), ids };
}
function Incoming({ session, show }: { session: CanvasSession; show: (ids: string[]) => void }) {
  const incoming = session.incoming;
  if (!incoming || session.dirty || session.base.archived) return null;
  const { ids, author, revision } = incoming;
  return (
    <div className="cv-incoming" role="status">
      <span>
        {author} · v{revision}
      </span>
      {ids.length > 0 && (
        <button
          className="link"
          onClick={() => {
            show(ids);
            session.dismiss();
          }}
        >
          Show changes
        </button>
      )}
      <button className="btn small" aria-label="Dismiss update" onClick={session.dismiss}>
        ×
      </button>
    </div>
  );
}
function Board(props: Open) {
  const { state, session, revision } = props;
  useSyncExternalStore(session.subscribe, session.version);
  useEffect(() => (revision ? undefined : session.connect()), [session, revision]);
  const [focus, setFocus] = useState(() => initialFocus(props));
  const { share, notice, manual, setManual, attachment, attach, report } = useShare(session);
  const [blocked, block] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function fork() {
    block(true);
    const current = session.document;
    try {
      const result = await createCanvas({ ...current, title: `${current.title.slice(0, 112).toWellFormed()} · copy` });
      if (!mounted.current || current !== session.document) return;
      if (session.conflict || session.error) session.discard();
      go(paths.canvas(result.id));
    } catch (e) {
      report((e as Error).message);
    } finally {
      block(false);
    }
  }
  const controls = { ...props, report, blocked, fork };
  return (
    <div className="cv-board">
      <Problems {...controls} />
      <Incoming session={session} show={(ids) => setFocus(initialFocus({ session, ids, state }))} />
      <div className="cv-work">
        <CanvasEditor
          document={session.document}
          change={session.change}
          busy={session.busy}
          readOnly={!!revision || session.base.archived}
          focus={focus}
          share={share}
          header={<BoardHeader {...controls} />}
        />
      </div>
      {notice && (
        <div className="cv-notice" role="status">
          {notice}
        </div>
      )}
      {manual && (
        <div className="cv-message">
          <input aria-label="Canvas link" value={manual} readOnly onFocus={(e) => e.target.select()} />
          <button className="btn" onClick={() => setManual("")}>
            Done
          </button>
        </div>
      )}
      {attachment && <CanvasChat {...attachment} state={state} close={() => attach(undefined)} />}
    </div>
  );
}
function Load(props: Target & { id: string }) {
  const [session, set] = useState<CanvasSession>();
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  const { id, revision } = props;
  useEffect(() => {
    let alive = true;
    readCanvas(id, revision)
      .then((snapshot) => {
        if (alive) set(new CanvasSession(snapshot, !revision));
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [id, revision, attempt]);
  if (session) return <Board {...props} session={session} />;
  return (
    <div className="cv-loading">
      <button className="link" onClick={home}>
        All canvases
      </button>
      {error ? (
        <>
          <span role="alert">{error}</span>
          <button
            className="btn"
            onClick={() => {
              fail("");
              retry(attempt + 1);
            }}
          >
            Retry
          </button>
        </>
      ) : (
        "Loading canvas…"
      )}
    </div>
  );
}
export function CanvasPane(props: Target) {
  const { id, revision, box, ids } = props;
  return id ? <Load key={JSON.stringify([id, revision, box, ids])} {...props} id={id} /> : <CanvasLibrary />;
}
