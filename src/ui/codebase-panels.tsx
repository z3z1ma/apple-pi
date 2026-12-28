import { createPortal } from "react-dom";
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import * as api from "./api.ts";
import { type BufferStore, dirty, type Buffer, type Buffers } from "./codebase-buffers.ts";
import { CodebaseEditor, type EditorLocation } from "./codebase-editor.tsx";
import { Questions } from "./codebase-questions.tsx";
import { CodeIcon } from "./codebase-tools.tsx";
import { copyEvidence, isMenuKey, menuPoint, useEvidenceMenu } from "./evidence-menu.tsx";
import { Live } from "./facts.ts";
import { Workspace } from "./views/host.tsx";
import { Kbd, KEYS } from "./keys.tsx";
import { codebaseAgent, openCodebaseFile } from "./route.ts";
import "./codebase.css";

const absolute = (root: string, path: string) => (path ? `${root.replace(/\/$/, "")}/${path}` : root);
export const filename = (path: string) => path.split("/").at(-1) ?? path;
export const parent = (path: string) => path.split("/").slice(0, -1).join("/");

// Keep the directory subscription and its debounce alive as sibling tabs open
// and close. Replacing even one watch can reconnect the whole page's stream.
function watchBuffers(store: BufferStore, root: string, dir: string, project: boolean, files: string[]) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = () => {
    for (const path of watch.files) void store.refresh(path);
  };
  const stop = api.watchPath(
    absolute(root, dir),
    false,
    () => {
      clearTimeout(timer);
      timer = setTimeout(read, 100);
    },
    project ? root : undefined,
  );
  const watch = {
    files,
    dispose() {
      stop();
      clearTimeout(timer);
    },
  };
  // Project buffers outlive their pane. Close any gap before this listener
  // joined (even if the explorer is already watching this directory).
  if (project) read();
  return watch;
}

// Watching parent directories also catches atomic replacement and deletion. Closed buffers own no watch.
export function useBufferWatches(
  root: string,
  store: BufferStore,
  tabs: readonly Buffer[],
  scope: "project" | "task" = "project",
) {
  const watches = useRef(new Map<string, ReturnType<typeof watchBuffers>>());
  useEffect(() => {
    const active = watches.current;
    return () => {
      for (const watch of active.values()) watch.dispose();
      active.clear();
    };
  }, [root, store, scope]);
  const paths = JSON.stringify(tabs.map((tab) => tab.path));
  useEffect(() => {
    const directories = Map.groupBy(JSON.parse(paths) as string[], parent);
    const active = watches.current;
    for (const [dir, watch] of active) {
      if (directories.has(dir)) continue;
      watch.dispose();
      active.delete(dir);
    }
    for (const [dir, files] of directories) {
      const watch = active.get(dir);
      // open() already reads new siblings, while the existing watch covers
      // changes during that read. Pending timers must use the new membership.
      if (watch) watch.files = files;
      else active.set(dir, watchBuffers(store, root, dir, scope === "project", files));
    }
  }, [paths, root, store, scope]);
}

function tabKey(event: ReactKeyboardEvent<HTMLButtonElement>, state: Buffers, store: BufferStore) {
  const tabs = [
    ...(event.currentTarget.closest(".codebase-tabs")?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []),
  ];
  const index = tabs.indexOf(event.currentTarget);
  const end = tabs.length - 1;
  const next = { ArrowLeft: index <= 0 ? end : index - 1, ArrowRight: index >= end ? 0 : index + 1, Home: 0, End: end }[
    event.key
  ];
  if (next === undefined || !state.tabs[next]) return;
  event.preventDefault();
  event.stopPropagation();
  store.select(state.tabs[next].path);
  tabs[next]?.focus();
}

function tabActions(tab: Buffer, store: BufferStore, askClose: (path: string) => void, reveal: (path: string) => void) {
  const { path } = tab;
  return [
    ...(!tab.pinned ? [{ label: "Keep preview", run: () => store.pin(path) }] : []),
    { label: "Reveal in Files", run: () => reveal(path) },
    { label: "Copy relative path", run: () => copyEvidence(path) },
    { label: "Close tab", run: () => askClose(path), disabled: tab.saving },
  ];
}

function TabIndicators({ tab }: { tab: Buffer }) {
  return (
    <>
      {dirty(tab) && <span className="codebase-dirty" aria-label="Unsaved" title="Unsaved" />}
      {tab.disk ? (
        <span className="codebase-conflict-dot" aria-label="Conflicting disk change" />
      ) : tab.externalChangedAt != null ? (
        <span className="codebase-updated-dot" aria-label="Updated on disk" />
      ) : null}
    </>
  );
}

export function BufferTabs({
  state,
  store,
  askClose,
  reveal,
}: {
  state: Buffers;
  store: BufferStore;
  askClose: (path: string) => void;
  reveal: (path: string) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const names = new Set<string>();
  const duplicate = new Set<string>();
  for (const { path } of state.tabs) {
    const name = filename(path);
    if (names.has(name)) duplicate.add(name);
    names.add(name);
  }
  // Task previews use the tab itself as the path, even with only one file open.
  const showParent = (path: string) => duplicate.has(filename(path)) || (!store.writable && Boolean(parent(path)));
  const menu = useEvidenceMenu();
  const open = (event: ReactMouseEvent<HTMLButtonElement> | ReactKeyboardEvent<HTMLButtonElement>, tab: Buffer) => {
    event.preventDefault();
    event.stopPropagation();
    const point = "clientX" in event ? { x: event.clientX, y: event.clientY } : menuPoint(event.currentTarget);
    menu.open(event.currentTarget, point, tab.path, tabActions(tab, store, askClose, reveal));
  };
  useEffect(() => {
    const list = bar.current!;
    const revealActive = () =>
      list.querySelector(".codebase-tab[data-active]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const observer = new ResizeObserver(revealActive);
    observer.observe(list);
    return () => observer.disconnect();
  }, [state.active]);
  return (
    <>
      <div ref={bar} className="codebase-tabs" role="tablist" aria-label="Open files">
        {state.tabs.map((tab) => (
          <div
            className="codebase-tab"
            key={tab.path}
            data-active={state.active === tab.path || undefined}
            data-preview={!tab.pinned || undefined}
          >
            <button
              type="button"
              role="tab"
              aria-selected={state.active === tab.path}
              aria-label={showParent(tab.path) ? tab.path : filename(tab.path)}
              data-kind={/\.([a-z0-9]{1,4})$/i.exec(tab.path)?.[1]}
              aria-description={dirty(tab) ? `${tab.path}, unsaved` : tab.path}
              tabIndex={state.active === tab.path ? 0 : -1}
              onContextMenu={(event) => open(event, tab)}
              onKeyDown={(event) => {
                if (event.key === "Delete") {
                  event.preventDefault();
                  askClose(tab.path);
                } else if (isMenuKey(event)) open(event, tab);
                else tabKey(event, state, store);
              }}
              title={tab.path}
              aria-controls={state.active === tab.path ? "codebase-buffer" : undefined}
              aria-haspopup="menu"
              onClick={() => store.select(tab.path)}
              onDoubleClick={() => store.open(tab.path, true)}
            >
              <span>{filename(tab.path)}</span>
              {showParent(tab.path) && (
                <span className="codebase-tab-parent" dir="rtl">
                  <bdi dir="ltr">{parent(tab.path) || "."}</bdi>
                </span>
              )}
              <TabIndicators tab={tab} />
            </button>
            <button
              className="codebase-tab-close"
              type="button"
              aria-label={`Close ${tab.path}`}
              disabled={tab.saving}
              tabIndex={-1}
              onClick={() => askClose(tab.path)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {menu.menu}
    </>
  );
}

function BufferConflict({
  tab,
  store,
  reviewing,
  review,
  done,
}: {
  tab: Buffer;
  store: BufferStore;
  reviewing: boolean;
  review: () => void;
  done: () => void;
}) {
  const explanation = useId();
  if (!tab.disk) return null;
  const resolve = (keep: boolean) => {
    store.resolve(tab.path, keep);
    done();
  };
  return (
    <div className="codebase-conflict codebase-disk-conflict" role="alert">
      <span id={explanation}>
        <strong>Disk changed. Save is paused.</strong>{" "}
        {tab.error
          ? "Retry to check the disk version before choosing."
          : "“Keep draft” sets the new disk version as your base. Saving replaces it without merging. “Use disk” discards your draft now."}
      </span>
      <div className="codebase-disk-actions">
        <button
          className="btn small"
          onClick={review}
          title={reviewing ? "Return to your draft" : "Compare disk and draft without changing either"}
        >
          {reviewing ? "Edit" : "Compare"}
        </button>
        <button
          className="btn small"
          onClick={() => resolve(true)}
          disabled={Boolean(tab.error)}
          aria-describedby={explanation}
        >
          Keep draft
        </button>
        <button
          className="btn small"
          onClick={() => resolve(false)}
          disabled={Boolean(tab.error)}
          aria-describedby={explanation}
        >
          Use disk
        </button>
      </div>
    </div>
  );
}

type Review = "work" | "revision" | null;
type BufferPaneProps = {
  toolbar?: HTMLElement | null;
  root: string;
  tab: Buffer;
  store: BufferStore;
  focusRequest?: number;
  focusLocation?: EditorLocation | undefined;
  onFocusRequestHandled?: (request: number) => void;
  reveal: (path: string) => void;
};

function savedComparison(tab: Buffer) {
  if (!tab.previous || !tab.file || tab.file.preview?.image) return null;
  return {
    before: tab.previous.text,
    after: tab.file.text,
    label:
      tab.previousSource === "save"
        ? "Before your save → Saved revision"
        : "Previous disk revision → Updated disk revision",
  };
}

function changesToReview(tab: Buffer, view: Review) {
  if (view === "revision") return savedComparison(tab);
  if (tab.disk) {
    return {
      before: tab.disk.text,
      after: tab.text,
      label: `${tab.error ? "Last observed disk revision" : "Current disk revision"} → Your draft`,
    };
  }
  if (dirty(tab) && tab.file) return { before: tab.file.text, after: tab.text, label: "Saved revision → Your draft" };
  return savedComparison(tab);
}

function useAttachmentReceipt() {
  const [receipt, setReceipt] = useState<{ scope: string; context: string }>();
  const context = codebaseAgent();
  useEffect(() => {
    if (!receipt) return;
    const clear = setTimeout(() => setReceipt(undefined), 4000);
    return () => clearTimeout(clear);
  }, [receipt]);
  return {
    receipt: receipt?.context === context ? receipt.scope : undefined,
    record: (scope: string) => setReceipt({ scope, context }),
  };
}

function fileAttachment(root: string, path: string, revision: string, from?: number, to?: number) {
  const end = to ?? from;
  const range = from === undefined ? "" : `#L${from}-L${end}`;
  const scope = from === undefined ? filename(path) : from === end ? `Line ${from}` : `Lines ${from}–${end}`;
  return { ref: `file:${absolute(root, path)}@${revision}${range}`, scope };
}

function attachmentRevision(tab: Buffer) {
  return !dirty(tab) && !tab.disk && !tab.error && !tab.saving ? tab.file?.revision : undefined;
}

function saveDescription(tab: Buffer, live: boolean) {
  if (!tab.file) return tab.error ? "Retry opening the file before saving" : "Opening file…";
  if (tab.saving) return "Save in progress";
  if (!live) return "Return to a live connection to save";
  if (tab.disk)
    return tab.error ? "Retry the disk check before choosing a version" : "Choose Keep draft or Use disk first";
  if (!dirty(tab)) return "No unsaved changes";
  return `Save your draft to disk (${KEYS.codebase.save.keys[0]?.[0]} in the editor)`;
}

function useBufferActions({ root, tab, store }: BufferPaneProps) {
  const live = useContext(Live);
  const { pick, focusComposer } = useContext(Workspace);
  const { ask, index } = useContext(Questions);
  const { receipt, record } = useAttachmentReceipt();
  const revision = live ? attachmentRevision(tab) : undefined;
  const attach = (from?: number, to?: number) => {
    if (!revision) return false;
    const { ref, scope } = fileAttachment(root, tab.path, revision, from, to);
    if (pick(ref) === false) return false;
    record(scope);
    return true;
  };
  const discuss = (from?: number, to?: number) => {
    if (attach(from, to)) focusComposer?.();
  };
  const canSave = dirty(tab) && live && !tab.disk && !tab.saving;
  const saveHint = saveDescription(tab, live);
  return {
    attach,
    attachable: Boolean(revision),
    questions: index.get(tab.path)?.length ?? 0,
    ask: (from?: number, to?: number) =>
      ask({
        path: tab.path,
        ...(revision ? { revision } : {}),
        ...(from && to ? { lines: [from, to] as [number, number] } : {}),
      }),
    discuss,
    lineReference: (from: number, to: number) =>
      revision ? fileAttachment(root, tab.path, revision, from, to).ref : undefined,
    fileReference: revision ? fileAttachment(root, tab.path, revision).ref : undefined,
    receipt,
    save: () => {
      if (live) void store.save(tab.path);
    },
    canSave,
    saveHint,
    live,
  };
}

type BufferActions = ReturnType<typeof useBufferActions>;
function Discussion({ actions, writable }: { actions: BufferActions; writable: boolean }) {
  return (
    <>
      {" "}
      <button
        className="link"
        disabled={!actions.attachable}
        onClick={() => actions.discuss()}
        title={
          actions.attachable
            ? "Attach the saved file and focus the draft. Nothing is sent."
            : "Use a saved file to start a discussion"
        }
      >
        <CodeIcon name="attach" />
        {writable ? "Discuss in π" : "Discuss"}
      </button>
      {writable && (
        <button
          className="link"
          disabled={!actions.attachable && !actions.questions}
          onClick={() => actions.ask()}
          title="Ask a new agent, start a Side-Thread or revisit past questions"
          aria-haspopup="dialog"
        >
          <CodeIcon name="ask" />
          {actions.questions ? `Ask separately · ${actions.questions}` : "Ask separately…"}
        </button>
      )}
    </>
  );
}

function EditAction({
  root,
  store,
  tab,
  actions,
}: Pick<BufferPaneProps, "root" | "store" | "tab"> & { actions: BufferActions }) {
  return store.writable ? (
    <button
      className={`codebase-save btn small${actions.canSave ? " primary" : ""}`}
      title={actions.saveHint}
      aria-description={actions.saveHint}
      disabled={!actions.canSave}
      onClick={actions.save}
    >
      {tab.saving ? "Saving…" : "Save"}
    </button>
  ) : tab.file?.preview?.project && !tab.file.preview.image && !tab.error ? (
    <button
      className="link"
      title="Open this task directory and file in Codebase"
      onClick={() => openCodebaseFile(root, tab.path)}
    >
      Edit in Codebase
    </button>
  ) : null;
}

function BufferBar({
  toolbar,
  root,
  tab,
  store,
  reveal,
  reviewing,
  review,
  canReview,
  reviewButton,
  actions,
}: BufferPaneProps & {
  actions: BufferActions;
  reviewing: boolean;
  canReview: boolean;
  reviewButton: React.Ref<HTMLButtonElement>;
  review: () => void;
}) {
  const menu = useEvidenceMenu();
  const controls = (
    <>
      <div className="codebase-buffer-actions">
        {canReview && (
          <button
            ref={reviewButton}
            className="link"
            aria-pressed={reviewing}
            onClick={review}
            title={reviewing ? "Return to the editor" : "Review changes without editing or saving"}
          >
            {reviewing ? (store.writable ? "Edit" : "File") : "Compare"}
          </button>
        )}
        <Discussion actions={actions} writable={store.writable} />
        <EditAction root={root} store={store} tab={tab} actions={actions} />
        <button
          className="codebase-file-more"
          type="button"
          aria-label="File actions"
          aria-haspopup="menu"
          onClick={(event) => {
            const reference = actions.fileReference;
            menu.open(event.currentTarget, menuPoint(event.currentTarget), tab.path, [
              ...(!tab.pinned ? [{ label: "Keep preview", run: () => store.pin(tab.path) }] : []),
              { label: "Reveal in Files", run: () => reveal(tab.path) },
              { label: "Copy relative path", run: () => copyEvidence(tab.path) },
              { label: "Reload from disk", disabled: tab.saving, run: () => void store.refresh(tab.path) },
              ...(reference ? [{ label: "Copy saved file reference", run: () => copyEvidence(reference) }] : []),
            ]);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="4" cy="8" r="1" />
            <circle cx="8" cy="8" r="1" />
            <circle cx="12" cy="8" r="1" />
          </svg>
        </button>
      </div>
      {menu.menu}
    </>
  );
  if (toolbar) return createPortal(controls, toolbar);
  return (
    <header className="codebase-buffer-bar">
      <span className="codebase-buffer-path fact-line" title={tab.path}>
        <span>
          {parent(tab.path).split("/").filter(Boolean).join(" / ")}
          {parent(tab.path) ? " / " : ""}
        </span>
        <b>{filename(tab.path)}</b>
      </span>
      {controls}
    </header>
  );
}

function bufferSaveState(tab: Buffer) {
  if (tab.saving) return "Saving";
  if (tab.disk) return "Conflict";
  if (dirty(tab)) return "Unsaved";
  return tab.error ? "Unavailable" : "Saved";
}

function statusLabel(status: string, preview: boolean) {
  if (status === "Unsaved") return "Unsaved draft";
  if (status === "Saved") return preview ? "Read-only" : "Saved on disk";
  return status;
}

function BufferStatus({ tab, store, actions }: { tab: Buffer; store: BufferStore; actions: BufferActions }) {
  const lines = useMemo(() => {
    // Count physical lines without allocating an array of every terminator on each edit.
    const breaks = /\r\n?|\n/g;
    let count = 0;
    while (breaks.test(tab.text)) count++;
    return count + (tab.text && !/[\r\n]$/.test(tab.text) ? 1 : 0);
  }, [tab.text]);
  if (!tab.file) return null;
  const status = bufferSaveState(tab);
  const preview = tab.file.preview;
  return (
    <footer className="codebase-buffer-foot fact-line">
      <span role="status" title={tab.file.revision} data-state={status}>
        {statusLabel(status, Boolean(preview))}
      </span>
      {!actions.live && <span role="status">{preview ? "Offline" : actions.saveHint}</span>}
      {actions.canSave && (
        <span className="codebase-save-key">
          Save <Kbd of={KEYS.codebase.save} />
        </span>
      )}
      {!preview?.image && (
        <span>
          {lines.toLocaleString()} {lines === 1 ? "line" : "lines"}
        </span>
      )}
      {preview && <span>{api.bytes(preview.size)}</span>}
      {!tab.pinned && (
        <button type="button" className="link" onClick={() => store.pin(tab.path)}>
          Keep preview
        </button>
      )}
    </footer>
  );
}

function fromGrepLocation(text: string, location: EditorLocation | undefined) {
  if (!location || (!text.startsWith("\uFEFF") && !/\r(?!\n)/.test(text))) return location;
  // ripgrep counts LF/CRLF physical lines; the editor also splits lone CR and hides a UTF-8 BOM.
  let start = 0;
  for (let line = 1; line < location.line; line++) {
    const next = text.indexOf("\n", start);
    if (next < 0) return location;
    start = next + 1;
  }
  const parts = text
    .slice(0, start + location.column - 1)
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/);
  return { line: parts.length, column: parts.at(-1)!.length + 1 };
}

function ReviewCaption({
  comparison,
  draft,
  canSave,
}: {
  comparison: NonNullable<ReturnType<typeof changesToReview>>;
  draft: string;
  canSave: boolean;
}) {
  return (
    <div className="codebase-review-caption fact-line" role="status">
      <b>{comparison.label}</b>
      <span>
        {canSave && comparison.after !== draft ? "Read-only · Save writes your draft, not this view" : "Read-only"}
      </span>
    </div>
  );
}

function ImagePreview({ image, path }: { image: string; path: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="task-file-image">
      {failed ? (
        <p className="empty" role="alert">
          This image could not be decoded.
        </p>
      ) : (
        <img alt={path} src={image} onError={() => setFailed(true)} />
      )}
    </div>
  );
}

function BufferContent({
  tab,
  store,
  comparison,
  actions,
  focusRequest,
  focusLocation,
  onFocusRequestHandled,
}: BufferPaneProps & {
  actions: BufferActions;
  comparison: ReturnType<typeof changesToReview>;
}) {
  if (!tab.file)
    return tab.error ? null : (
      <p className="empty" role="status">
        Opening file…
      </p>
    );
  const image = tab.file.preview?.image;
  const source = comparison ?? { after: tab.text, before: tab.text };
  if (image) return <ImagePreview key={tab.file.revision} image={image} path={tab.path} />;
  return (
    <>
      {comparison && <ReviewCaption comparison={comparison} draft={tab.text} canSave={actions.canSave} />}
      <CodebaseEditor
        identity={tab.file.identity}
        path={tab.path}
        text={source.after}
        baseText={source.before}
        revision={tab.file.revision}
        mode={comparison ? "diff" : store.writable ? "edit" : "view"}
        onChange={(text) => store.change(tab.path, text)}
        onSave={actions.save}
        onAttach={actions.attach}
        onDiscuss={actions.discuss}
        onAsk={store.writable ? actions.ask : undefined}
        lineReference={actions.lineReference}
        canAttach={actions.attachable}
        focusRequest={focusRequest}
        focusLocation={fromGrepLocation(tab.file.text, focusLocation)}
        onFocusRequestHandled={onFocusRequestHandled}
      />
    </>
  );
}

function DiskUpdate({
  tab,
  store,
  compare,
  reviewing,
  dismissed,
}: {
  tab: Buffer;
  store: BufferStore;
  compare: () => void;
  reviewing: boolean;
  dismissed: () => void;
}) {
  if (tab.disk || tab.error || tab.externalChangedAt == null) return null;
  return (
    <div className="codebase-update">
      <span role="status">Updated from disk automatically.{dirty(tab) && " Your draft has newer edits."}</span>
      {!tab.file?.preview?.image && (
        <button className="link" onClick={compare}>
          {reviewing ? "Back to file" : "Review update"}
        </button>
      )}
      <button
        className="link"
        title="Hide this notice without undoing the update"
        onClick={() => {
          store.acknowledgeExternal(tab.path);
          dismissed();
        }}
      >
        Dismiss
      </button>
    </div>
  );
}

export function BufferPane(props: BufferPaneProps) {
  const { tab, store } = props;
  const actions = useBufferActions(props);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const focusReview = () => reviewButton.current?.focus();
  const [review, setReview] = useState<Review>(null);
  if (review && props.focusRequest) setReview(null);
  else if (review === "revision" && tab.disk) setReview("work");
  const comparison = review && changesToReview(tab, review);
  return (
    <section id="codebase-buffer" className="codebase-buffer" role="tabpanel" aria-label={tab.path}>
      <BufferBar
        {...props}
        actions={actions}
        reviewButton={reviewButton}
        reviewing={!!comparison}
        canReview={Boolean(changesToReview(tab, "work"))}
        review={() => setReview(comparison ? null : "work")}
      />
      <BufferConflict
        tab={tab}
        store={store}
        reviewing={review === "work"}
        review={() => setReview(review === "work" ? null : "work")}
        done={() => {
          setReview(null);
          focusReview();
        }}
      />
      <DiskUpdate
        tab={tab}
        store={store}
        reviewing={review === "revision"}
        compare={() => setReview(review === "revision" ? null : "revision")}
        dismissed={focusReview}
      />
      {tab.error && (
        <div className="codebase-error" role="alert">
          <span>{tab.error}</span>
          <button className="link" onClick={() => void store.refresh(tab.path)}>
            Retry
          </button>
        </div>
      )}
      <BufferContent {...props} comparison={comparison} actions={actions} />
      <BufferStatus tab={tab} store={store} actions={actions} />
      <div className="codebase-attach-receipt" role="status">
        {actions.receipt ? `${actions.receipt} added to this draft` : ""}
      </div>
    </section>
  );
}
