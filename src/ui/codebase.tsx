import { useRoomChanges } from "./workspace-rooms.ts";
import { RoomTree } from "./code-room-tree.tsx";
import { useCodeRoom } from "./code-room.tsx";
import { ProjectFolder } from "./project-folder.tsx";
import { projectRoot, projectPath, useViewRoot } from "./view-root.ts";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { HostState } from "./api.ts";
import { type BufferStore, dirty, type Buffer, type Buffers } from "./codebase-buffers.ts";
import {
  STACK_CODEBASE_BELOW,
  isReadingBeside,
  swapsCodebaseReading,
  useCodebaseLayout,
  useExplorerPresentation,
} from "./codebase-layout.ts";
import { BufferPane, BufferTabs, filename, parent, useBufferWatches } from "./codebase-panels.tsx";
import type { EditorLocation } from "./codebase-editor.tsx";
import { CodebaseFinder } from "./codebase-finder.tsx";
import { Questions, useCodeQuestions } from "./codebase-questions.tsx";
import { AgentPicker } from "./agent-picker.tsx";
import { startAgentIn } from "./composer.tsx";
import { CodeIcon, SearchTools } from "./codebase-tools.tsx";
import { CodebaseTree } from "./codebase-tree.tsx";
import { primaryAgents } from "./facts.ts";
import { Kbd, KEYS, sideTabKey } from "./keys.tsx";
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

import { pane } from "./pane.ts";
import { buffers } from "./workspace-buffers.ts";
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

function Team({ state, inSession }: { state: HostState; inSession: boolean }) {
  const root = useViewRoot();
  const selected = codebaseAgent();
  const agents = primaryAgents(state);
  const fresh = selected === "new";
  return (
    <AgentPicker
      label="Choose chat beside editor"
      icon={selected ? undefined : <CodeIcon name="chat" />}
      placeholder={fresh ? "New agent" : inSession ? "Agent chat" : "Chat"}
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

type Finder = "file" | "grep";

function finderForKey(event: KeyboardEvent): Finder | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key === "p" && !event.shiftKey) return "file";
  return key === "f" && event.shiftKey ? "grep" : undefined;
}

function useFinder(inSession: boolean, sessionSearch: () => void) {
  const [finder, setFinder] = useState<Finder | null>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const next = finderForKey(event);
      if (
        !next ||
        event.defaultPrevented ||
        sideTabKey(event) ||
        document.querySelector("dialog[open]:not(.codebase-finder)")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (isReadingBeside()) setParam("code", "1");
      if (inSession) return sessionSearch();
      setFinder((current) => (current === next ? null : next));
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [sessionSearch, inSession]);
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
        <h1 className="codebase-heading">{inSession ? "Shared files" : "Codebase"}</h1>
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
      {!inSession && !filesFolded && <SearchTools find={setFinder} />}
      {!inSession && (
        <div className="codebase-project">
          <ProjectFolder state={state} />
        </div>
      )}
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
  heading,
  children,
}: CodebaseTools & { controls: ReactNode; heading: ReactNode; hasTabs: boolean; children: ReactNode }) {
  const root = useViewRoot();
  const panel = new URLSearchParams(location.search).get("panel");
  return (
    <header className="codebase-bar">
      {(filesFolded || narrow) && toggle}
      {!inSession && filesFolded && <SearchTools find={setFinder} />}
      {heading ?? (hasTabs && children)}
      <div className="codebase-toolbar-side" role="group" aria-label="Side panel">
        {controls}
        {!inSession && (
          <button
            className="btn small codebase-changes"
            aria-label="Changes"
            title="Changes"
            onClick={() => showBeside(`route:${projectPath(paths.changes, root)}`)}
          >
            <CodeIcon name="changes" />
            <span>Changes</span>
          </button>
        )}
        <Team state={state} inSession={inSession} />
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

function ExplorerTree({
  client,
  layout,
  presentation,
  refresh,
  root,
  snapshot,
  openBuffer,
}: {
  client: ReturnType<typeof useCodeRoom>["client"];
  layout: ReturnType<typeof useCodebaseLayout>;
  presentation: ReturnType<typeof useExplorerPresentation>;
  refresh: number;
  root: string;
  snapshot: Buffers;
  openBuffer: (path: string, pin: boolean) => void;
}) {
  useRoomChanges();
  const { page, editor, narrow } = layout;
  const { setFilesFolded, revealRequest } = presentation;
  return client ? (
    <RoomTree
      client={client}
      refresh={refresh}
      {...(revealRequest ? { revealRequest } : {})}
      onOpen={(path) => {
        const drawer = page.current?.querySelector<HTMLElement>(".room-chat");
        if (drawer && getComputedStyle(drawer).position === "absolute") client.chat.toggle();
        client.select(path);
        if (narrow) {
          setFilesFolded(true);
          requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
        }
      }}
    />
  ) : (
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
  );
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
  const layout = useCodebaseLayout();
  const { page, editor, narrow } = layout;
  const presentation = useExplorerPresentation(narrow, Boolean(snapshot.active), Boolean(room.client));
  const { filesFolded, setFilesFolded, setNarrowFolded, reveal } = presentation;
  const questions = useCodeQuestions(state, root, store, showBeside);
  const explorer = useId();
  const searchShared = () => {
    setFilesFolded(false);
    requestAnimationFrame(() => {
      const search = page.current?.querySelector<HTMLInputElement>(".room-tree-search");
      search?.focus();
      search?.select();
    });
  };
  const { finder, setFinder } = useFinder(Boolean(room.client), searchShared);
  const [focusTarget, setFocusTarget] = useState<{ path: string; request: number; location?: EditorLocation }>();
  const focusSequence = useRef(0);
  // BufferStore replaces a tab on every edit, save or change of base. Never carry
  // consent to discard across those changes, even if the path is reused.
  const [closing, setClosing] = useState<PendingDiscard | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  if (closing && (room.client || !discardStillValid(closing, snapshot))) setClosing(null);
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
    if (room.client) return room.client.wake();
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
  const tools = { state, filesFolded, narrow, toggle, setFinder, inSession: Boolean(room.client) };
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
          <section id={explorer} className="codebase-explorer" aria-label="File explorer">
            <ExplorerTools {...tools} refreshFiles={refreshFiles} />
            <ExplorerTree
              client={room.client}
              layout={layout}
              presentation={presentation}
              refresh={refresh}
              root={root}
              snapshot={snapshot}
              openBuffer={openBuffer}
            />
          </section>
          <section ref={editor} className="codebase-buffers" aria-label="File buffers" tabIndex={-1}>
            <EditorBar {...tools} controls={room.controls} heading={room.heading} hasTabs={snapshot.tabs.length > 0}>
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
            {room.pane((path) => (path ? reveal(path) : searchShared())) ?? (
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
      {!room.client && (
        <CodebaseFinder
          mode={finder}
          select={setFinder}
          recent={store.recent()}
          openFile={openMatch}
          openMatch={(match) => openMatch(match.path, match)}
        />
      )}
    </section>
  );
}
