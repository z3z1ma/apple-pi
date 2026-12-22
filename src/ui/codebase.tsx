import { useCodeRoom } from "./code-room.tsx";
import { ProjectFolder } from "./project-folder.tsx";
import { projectRoot, projectPath, useViewRoot } from "./view-root.ts";
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from "react";
import * as api from "./api.ts";
import type { HostState } from "./api.ts";
import { type BufferStore, dirty, type Buffer, type Buffers } from "./codebase-buffers.ts";
import {
  STACK_CODEBASE_BELOW,
  isReadingBeside,
  swapsCodebaseReading,
  useCodebaseLayout,
  useExplorerPresentation,
} from "./codebase-layout.ts";
import { CodebaseEditor, type EditorLocation } from "./codebase-editor.tsx";
import { CodebaseFinder } from "./codebase-finder.tsx";
import { Questions, useCodeQuestions } from "./codebase-questions.tsx";
import { AgentPicker } from "./agent-picker.tsx";
import { startAgentIn } from "./composer.tsx";
import { CodeIcon, SearchTools } from "./codebase-tools.tsx";
import { CodebaseTree } from "./codebase-tree.tsx";
import { copyEvidence, isMenuKey, menuPoint, useEvidenceMenu } from "./evidence-menu.tsx";
import { Live, primaryAgents } from "./facts.ts";
import { Workspace } from "./views/host.tsx";
import { Kbd, KEYS } from "./keys.tsx";
import {
  clearCodebaseAgent,
  codebaseAgent,
  codebaseFilePath,
  codebaseOnly,
  openSide,
  paths,
  setParam,
  showCodebaseFile,
} from "./route.ts";
import { SplitPanes } from "./split-panes.tsx";
import "./codebase.css";

import { pane } from "./pane.ts";
import { buffers } from "./workspace-buffers.ts";
const absolute = (root: string, path: string) => (path ? `${root.replace(/\/$/, "")}/${path}` : root);
const filename = (path: string) => path.split("/").at(-1) ?? path;
const parent = (path: string) => path.split("/").slice(0, -1).join("/");

// Watching parent directories also catches atomic replacement and deletion. Closed buffers own no watch.
function useBufferWatches(root: string, store: BufferStore, tabs: readonly Buffer[]) {
  const paths = JSON.stringify(tabs.map((tab) => tab.path));
  useEffect(() => {
    const files = JSON.parse(paths) as string[];
    const directories = [...new Set(files.map(parent))];
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const read = (dir: string) => {
      for (const path of files) if (parent(path) === dir) void store.refresh(path);
    };
    const stops = directories.map((dir) =>
      api.watchPath(
        absolute(root, dir),
        false,
        () => {
          clearTimeout(timers.get(dir));
          timers.set(
            dir,
            setTimeout(() => read(dir), 100),
          );
        },
        root,
      ),
    );
    files.forEach((path) => void store.refresh(path));
    return () => {
      stops.forEach((stop) => stop());
      timers.forEach(clearTimeout);
    };
  }, [paths, root, store]);
}

// Only explicit links/back-forward select a file from the URL. Tree/tab previews
// update the address by replacement, without pinning or growing browser history.
function useCodebaseAddress(store: BufferStore, onFileRequest: (ready: boolean) => void) {
  useEffect(() => {
    const initialRoot = projectRoot();
    const navigate = () => {
      if (location.pathname !== paths.codebase || initialRoot !== projectRoot()) return;
      const requested = codebaseFilePath();
      if (requested && requested !== store.snapshot().active) {
        store.open(requested, true);
        onFileRequest(true);
      }
      showCodebaseFile(store.snapshot().active);
    };
    navigate();
    let active = store.snapshot().active;
    const unsubscribe = store.subscribe(() => {
      const next = store.snapshot().active;
      if (active !== next) showCodebaseFile(next);
      active = next;
    });
    addEventListener("route", navigate);
    addEventListener("popstate", navigate);
    return () => {
      unsubscribe();
      removeEventListener("route", navigate);
      removeEventListener("popstate", navigate);
    };
  }, [store, onFileRequest]);
}

function showBeside(tab: string, agent?: string) {
  openSide(tab, agent);
  if (swapsCodebaseReading()) {
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".codebase-return-to-code")?.focus());
  }
}

function focusBufferTabs(active: boolean, filesVisible: boolean) {
  requestAnimationFrame(() => {
    const target = active
      ? '.codebase-tabs [aria-selected="true"]'
      : filesVisible
        ? ".codebase-files-toggle"
        : ".codebase-find";
    document.querySelector<HTMLButtonElement>(target)?.focus();
  });
}

function Team({ state }: { state: HostState }) {
  const root = useViewRoot();
  const selected = codebaseAgent();
  const agents = primaryAgents(state);
  const fresh = selected === "new";
  return (
    <AgentPicker
      label="Choose chat beside editor"
      icon={selected ? undefined : <CodeIcon name="chat" />}
      placeholder={fresh ? "New agent" : "Chat"}
      clearLabel="Clear agent beside editor"
      onNew={() => (fresh ? startAgentIn({ suggested: root }) : setParam("agent", "new"))}
      state={state}
      selected={selected}
      onSelect={(id) => {
        if (!id) return clearCodebaseAgent(agents.find((agent) => agent.id === selected)?.name);
        const agent = agents.find((item) => item.id === id);
        if (agent) showBeside(`agent:${agent.name}`, id);
      }}
    />
  );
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

function BufferTabs({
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
              aria-label={duplicate.has(filename(tab.path)) ? tab.path : filename(tab.path)}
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
              {duplicate.has(filename(tab.path)) && (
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
  root: string;
  tab: Buffer;
  store: BufferStore;
  focusRequest?: number;
  focusLocation?: EditorLocation | undefined;
  onFocusRequestHandled?: (request: number) => void;
  reveal: (path: string) => void;
};

function savedComparison(tab: Buffer) {
  if (!tab.previous || !tab.file) return null;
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
function BufferBar({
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
  return (
    <header className="codebase-buffer-bar">
      <span className="codebase-buffer-path fact-line" title={tab.path}>
        <span>
          {parent(tab.path).split("/").filter(Boolean).join(" / ")}
          {parent(tab.path) ? " / " : ""}
        </span>
        <b>{filename(tab.path)}</b>
      </span>
      <div className="codebase-buffer-actions">
        {canReview && (
          <button
            ref={reviewButton}
            className="link"
            aria-pressed={reviewing}
            onClick={review}
            title={reviewing ? "Return to the editor" : "Review changes without editing or saving"}
          >
            {reviewing ? "Edit" : "Compare"}
          </button>
        )}
        <button
          className="link"
          disabled={!actions.attachable && !actions.questions}
          onClick={() => actions.ask()}
          title="Ask in a Side-Thread or revisit past questions"
          aria-haspopup="dialog"
        >
          <CodeIcon name="ask" />
          {actions.questions ? `Ask · ${actions.questions}` : "Ask"}
        </button>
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
          Discuss
        </button>
        <button
          className={`codebase-save btn small${actions.canSave ? " primary" : ""}`}
          title={actions.saveHint}
          aria-description={actions.saveHint}
          disabled={!actions.canSave}
          onClick={actions.save}
        >
          {tab.saving ? "Saving…" : "Save"}
        </button>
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
    </header>
  );
}

function bufferSaveState(tab: Buffer) {
  if (tab.saving) return "Saving";
  if (tab.disk) return "Conflict";
  if (dirty(tab)) return "Unsaved";
  return tab.error ? "Unavailable" : "Saved";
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
  return (
    <footer className="codebase-buffer-foot fact-line">
      <span role="status" title={tab.file.revision} data-state={status}>
        {status === "Unsaved" ? "Unsaved draft" : status === "Saved" ? "Saved on disk" : status}
      </span>
      {!actions.live && <span role="status">{actions.saveHint}</span>}
      {actions.canSave && (
        <span className="codebase-save-key">
          Save <Kbd of={KEYS.codebase.save} />
        </span>
      )}
      <span>
        {lines.toLocaleString()} {lines === 1 ? "line" : "lines"}
      </span>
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
  return (
    <>
      {comparison && <ReviewCaption comparison={comparison} draft={tab.text} canSave={actions.canSave} />}
      <CodebaseEditor
        identity={tab.file.identity}
        path={tab.path}
        text={comparison?.after ?? tab.text}
        baseText={comparison?.before ?? tab.text}
        revision={tab.file.revision}
        mode={comparison ? "diff" : "edit"}
        onChange={(text) => store.change(tab.path, text)}
        onSave={actions.save}
        onAttach={actions.attach}
        onDiscuss={actions.discuss}
        onAsk={actions.ask}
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
      <button className="link" onClick={compare}>
        {reviewing ? "Back to editor" : "Review update"}
      </button>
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

function BufferPane(props: BufferPaneProps) {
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

type Finder = "file" | "grep";

function finderForKey(event: KeyboardEvent): Finder | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key === "p" && !event.shiftKey) return "file";
  return key === "f" && event.shiftKey ? "grep" : undefined;
}

function useFinder() {
  const [finder, setFinder] = useState<Finder | null>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const next = finderForKey(event);
      if (!next || document.querySelector("dialog[open]:not(.codebase-finder)")) return;
      event.preventDefault();
      event.stopPropagation();
      if (isReadingBeside()) setParam("code", "1");
      setFinder((current) => (current === next ? null : next));
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []);
  return { finder, setFinder };
}

function bufferFocus(
  target: { path: string; request: number; location?: EditorLocation } | undefined,
  active: string | null,
) {
  return target?.path === active ? { focusRequest: target.request, focusLocation: target.location } : {};
}

function EmptyBuffer({
  root,
  recent,
  find,
  open,
}: {
  root: string;
  recent: readonly string[];
  find: (mode: Finder) => void;
  open: (path: string) => void;
}) {
  return (
    <div className="codebase-empty">
      <section aria-label="Open a file">
        <span className="label">No file open</span>
        <h2 title={root}>{filename(root) || root}</h2>
        <button type="button" onClick={() => find("file")}>
          Open file
          <Kbd of={KEYS.codebase.quickFile} />
        </button>
        <button type="button" onClick={() => find("grep")}>
          Search in files
          <Kbd of={KEYS.codebase.grep} />
        </button>
        {recent.length > 0 && <h3 className="label">Recent files</h3>}
        {recent.slice(0, 4).map((path) => (
          <button type="button" key={path} title={path} aria-label={`Reopen ${path}`} onClick={() => open(path)}>
            <b>{filename(path)}</b>
            <span>{parent(path)}</span>
          </button>
        ))}
      </section>
    </div>
  );
}

type CodebaseTools = {
  state: HostState;
  filesFolded: boolean;
  narrow: boolean;
  toggle: ReactNode;
  setFinder: (mode: Finder) => void;
  inSession: boolean;
};
function ExplorerTools({
  state,
  filesFolded,
  narrow,
  toggle,
  setFinder,
  inSession,
  refreshFiles,
}: CodebaseTools & { refreshFiles: () => void }) {
  return (
    <>
      <header className="codebase-explorer-head">
        <h1 className="codebase-heading">Codebase</h1>
        <button
          type="button"
          className="codebase-tree-refresh"
          title="Refresh files"
          aria-label="Refresh files"
          onClick={refreshFiles}
        >
          <CodeIcon name="refresh" />
        </button>
        {!filesFolded && !narrow && toggle}
      </header>
      {!filesFolded && <SearchTools find={setFinder} />}
      <div className="codebase-project">
        {inSession && <span className="label">Local files</span>}
        <ProjectFolder state={state} />
      </div>
    </>
  );
}
function EditorBar({
  state,
  filesFolded,
  narrow,
  toggle,
  setFinder,
  inSession,
  controls,
  hasTabs,
  children,
}: CodebaseTools & { controls: ReactNode; hasTabs: boolean; children: ReactNode }) {
  const root = useViewRoot();
  const panel = new URLSearchParams(location.search).get("panel");
  return (
    <header className="codebase-bar">
      {(filesFolded || narrow) && toggle}
      {filesFolded && <SearchTools find={setFinder} />}
      {!inSession && hasTabs && children}
      <div className="codebase-toolbar-side" role="group" aria-label="Side panel">
        {controls}
        <button
          className="btn small codebase-changes"
          aria-label="Changes"
          title="Changes"
          onClick={() => showBeside(`route:${projectPath(paths.changes, root)}`)}
        >
          <CodeIcon name="changes" />
          <span>Changes</span>
        </button>
        <Team state={state} />
        {panel && codebaseOnly() && (
          <button className="btn small codebase-return-to-panel" onClick={() => showBeside(panel)}>
            Return to side panel
          </button>
        )}
      </div>
    </header>
  );
}

type PendingDiscard = { tab: Buffer; active: string | null };

function discardStillValid(closing: PendingDiscard, snapshot: Buffers) {
  return closing.active === snapshot.active && snapshot.tabs.includes(closing.tab);
}

const workspaceBuffers = pane?.buffers ?? buffers;

export default function Codebase({ state }: { state: HostState }) {
  const root = useViewRoot();
  const store = workspaceBuffers(root);
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  const room = useCodeRoom(state, root, snapshot, (id) => {
    const agent = primaryAgents(state).find((a) => a.id === id);
    if (agent) showBeside(`agent:${agent.name}`, id);
  });
  const [refresh, setRefresh] = useState(0);
  const { page, editor, narrow } = useCodebaseLayout();
  const { filesFolded, setFilesFolded, setNarrowFolded, reveal, revealRequest } = useExplorerPresentation(
    narrow,
    Boolean(snapshot.active),
    Boolean(room.pane),
  );
  const questions = useCodeQuestions(state, root, store, showBeside);
  const explorer = useId();
  const { finder, setFinder } = useFinder();
  const [focusTarget, setFocusTarget] = useState<{ path: string; request: number; location?: EditorLocation }>();
  const focusSequence = useRef(0);
  // BufferStore replaces a tab on every edit, save or change of base. Never carry
  // consent to discard across those changes, even if the path is reused.
  const [closing, setClosing] = useState<PendingDiscard | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  if (closing && (room.pane || !discardStillValid(closing, snapshot))) setClosing(null);
  useEffect(() => {
    if (closing) cancelButton.current?.focus();
  }, [closing]);
  const cancelClose = () => {
    setClosing(null);
    focusBufferTabs(Boolean(snapshot.active), narrow);
  };
  const active = snapshot.tabs.find((tab) => tab.path === snapshot.active);
  useEffect(() => {
    if (focusTarget && active?.path !== focusTarget.path) setFocusTarget(undefined);
  }, [focusTarget, active?.path]);
  useCodebaseAddress(store, setNarrowFolded);
  useBufferWatches(root, store, snapshot.tabs);
  const refreshFiles = () => {
    setRefresh((n) => n + 1);
    snapshot.tabs.forEach((tab) => void store.refresh(tab.path));
  };
  const openBuffer = (path: string, pin: boolean) => {
    store.open(path, pin);
    if (narrow) setFilesFolded(true);
  };
  const openMatch = (path: string, location?: EditorLocation) => {
    openBuffer(path, true);
    setFocusTarget({ path, request: ++focusSequence.current, ...(location ? { location } : {}) });
  };
  const focus = bufferFocus(focusTarget, snapshot.active);
  const restoreAfterClose = () => {
    const hasActive = Boolean(store.snapshot().active);
    if (narrow && !hasActive) setNarrowFolded(false);
    focusBufferTabs(hasActive, narrow);
  };
  const toggle = (
    <button
      type="button"
      className="codebase-files-toggle"
      aria-controls={explorer}
      aria-expanded={!filesFolded}
      aria-label="File explorer"
      title={filesFolded ? "Show file explorer" : "Hide file explorer"}
      onClick={() => {
        setFilesFolded(!filesFolded);
        requestAnimationFrame(() => {
          if (document.activeElement === document.body)
            page.current?.querySelector<HTMLButtonElement>(".codebase-files-toggle")?.focus({ preventScroll: true });
        });
      }}
    >
      <CodeIcon name="files" />
    </button>
  );
  const tools = { state, filesFolded, narrow, toggle, setFinder, inSession: Boolean(room.pane) };
  return (
    <section ref={page} className="codebase-page" aria-label="Codebase">
      <Questions.Provider value={questions.value}>
        <SplitPanes
          className="codebase-split"
          fill
          paneScroll={false}
          sizes={[1, 4.4]}
          minSizes={[176, 240]}
          labels={["Files", "Editor"]}
          collapsible="external"
          folded={filesFolded}
          onFoldChange={setFilesFolded}
          stackBelow={STACK_CODEBASE_BELOW}
        >
          <section id={explorer} className="codebase-explorer" aria-label="Project files">
            <ExplorerTools {...tools} refreshFiles={refreshFiles} />
            <CodebaseTree
              root={root}
              active={snapshot.active}
              onOpen={(path, pin) => {
                openBuffer(path, pin);
                if (narrow) requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
              }}
              refresh={refresh}
              {...(revealRequest ? { revealRequest } : {})}
            />
          </section>
          <section ref={editor} className="codebase-buffers" aria-label="File buffers" tabIndex={-1}>
            <EditorBar {...tools} controls={room.controls} hasTabs={snapshot.tabs.length > 0}>
              <BufferTabs
                state={snapshot}
                store={store}
                reveal={reveal}
                askClose={(path) => {
                  if (store.close(path)) restoreAfterClose();
                  else {
                    const tab = store.get(path);
                    if (tab && !tab.saving && dirty(tab)) setClosing({ tab, active: store.snapshot().active });
                  }
                }}
              />
            </EditorBar>
            {room.recovery}
            {room.pane ?? (
              <>
                {closing && (
                  <div
                    className="codebase-conflict codebase-discard"
                    role="alert"
                    onKeyDown={(event) => {
                      if (event.key !== "Escape") return;
                      event.stopPropagation();
                      event.preventDefault();
                      cancelClose();
                    }}
                  >
                    <span>
                      Discard unsaved changes to <bdi>{closing.tab.path}</bdi>?
                    </span>
                    <button
                      className="btn small"
                      onClick={() => {
                        const { tab, active } = closing;
                        setClosing(null);
                        if (
                          store.snapshot().active === active &&
                          store.get(tab.path) === tab &&
                          store.close(tab.path, true)
                        )
                          restoreAfterClose();
                      }}
                    >
                      Discard
                    </button>
                    <button className="btn small" ref={cancelButton} onClick={cancelClose}>
                      Cancel
                    </button>
                  </div>
                )}
                {active ? (
                  <BufferPane
                    key={active.path}
                    root={root}
                    tab={active}
                    store={store}
                    reveal={reveal}
                    {...focus}
                    onFocusRequestHandled={(request) =>
                      setFocusTarget((target) => (target?.request === request ? undefined : target))
                    }
                  />
                ) : (
                  <EmptyBuffer root={root} recent={store.recent()} find={setFinder} open={openMatch} />
                )}
              </>
            )}
          </section>
        </SplitPanes>
      </Questions.Provider>
      {questions.dialog}
      <CodebaseFinder
        mode={finder}
        select={setFinder}
        recent={store.recent()}
        openFile={openMatch}
        openMatch={(match) => openMatch(match.path, match)}
      />
    </section>
  );
}
