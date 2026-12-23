import type { FileTree as TreeModel } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { RoomView } from "../core/code-room.ts";
import { postRoom, type RoomClient } from "./code-room-client.ts";
import { RoomCatalog } from "./code-room-catalog.ts";
import { directoryTreeCSS, directoryTreeOptions, parentPaths, selectTreePath } from "./codebase-tree.tsx";
import { treeRowFromEvent } from "./codebase-tree-menu.tsx";
import { CodeIcon } from "./codebase-tools.tsx";
import "./code-room-tree.css";

type Props = {
  client: RoomClient;
  onOpen: (path: string) => void;
  refresh?: number;
  revealRequest?: { path: string; request: number };
};
type Memory = {
  catalog: RoomCatalog;
  position?: { expanded: readonly string[]; scroll: number; active: string };
};
// Never persist remote paths in storage, or reuse them across access tickets.
const sessions = new WeakMap<RoomClient, Memory>();

function scroller(model: TreeModel) {
  return model.getFileTreeContainer()?.shadowRoot?.querySelector<HTMLElement>("[data-file-tree-virtualized-scroll]");
}

function addFiles(model: TreeModel, paths: string[]) {
  const additions = paths.filter((path) => !model.getItem(path));
  if (additions.length) model.batch(additions.map((path) => ({ type: "add", path })));
}

function reveal(model: TreeModel, path: string) {
  if (!path || !model.getItem(path)) return;
  for (const parent of parentPaths(path)) {
    const item = model.getItem(parent);
    if (item && "expand" in item && !item.isExpanded()) item.expand();
  }
  model.scrollToPath(path, { focus: false, offset: "nearest" });
}

function decorations(changes: string[], peers: [string, string][]) {
  const changed = new Set(changes.flatMap((path) => [...parentPaths(path), path]));
  const names = new Map<string, string[]>();
  for (const [path, name] of peers) {
    for (const p of [...parentPaths(path), path]) {
      const group = names.get(p) ?? [];
      group.push(name);
      names.set(p, group);
    }
  }
  return (path: string) => {
    const people = names.get(path);
    const dirty = changed.has(path);
    if (!people && !dirty) return null;
    const text = [dirty && "●", people && `+${people.length}`].filter(Boolean).join(" ");
    const title = [dirty && "Unsaved", people?.join(", ")].filter(Boolean).join(" · ");
    return { text, title };
  };
}

function useRoomModel(view: RoomView, changes: string[], expanded: boolean) {
  // Sync ticks include cursor, line and revision changes. Redraw badges only
  // when someone actually changes files, joins/leaves, edits or saves.
  const peers = view.members.flatMap((m): [string, string][] =>
    m.key !== view.key && m.path ? [[m.path, m.name]] : [],
  );
  const signature = JSON.stringify([changes, peers]);
  const badge = useRef<ReturnType<typeof decorations>>(() => null);
  const { model } = useFileTree({
    ...directoryTreeOptions(),
    initialExpansion: expanded ? "open" : "closed",
    unsafeCSS: `${directoryTreeCSS}
      [data-item-section="decoration"] > span[title] {pointer-events:auto;color:var(--ink);font:500 var(--mono-s)/1.2 var(--f-mono);}
    `,
    renderRowDecoration: ({ item }) => badge.current(item.path),
  });
  useLayoutEffect(() => {
    badge.current = decorations(changes, peers);
    model.setComposition(model.getComposition());
  }, [model, signature]);
  return model;
}

type ListProps = Props & {
  view: RoomView;
  query: string;
  changes: string[];
  unsaved: boolean;
  memory: Memory;
  ref: Ref<TreeModel>;
};

function useCatalog(props: ListProps, model: TreeModel) {
  const { client, memory, query, unsaved, refresh } = props;
  const [catalog] = useState(() => {
    if (!client.entry.repository || unsaved) return null;
    if (!query) return memory.catalog;
    if (!memory.catalog.complete) return new RoomCatalog();
    const results = new RoomCatalog();
    results.paths = memory.catalog.paths.filter((path) => path.toLowerCase().includes(query));
    results.total = results.paths.length;
    return results;
  });
  const [attempt, retry] = useState(0);
  const [error, fail] = useState("");
  const [, update] = useState(0);
  useLayoutEffect(() => {
    if (catalog) addFiles(model, catalog.paths);
  }, [model, catalog]);
  useEffect(() => {
    if (!catalog || catalog.complete) return;
    let current = true;
    fail("");
    const timer = setTimeout(
      () => {
        void catalog
          .read(
            (offset) => postRoom({ type: "browse", ...client.scope, query, offset }),
            () => current && !client.ended,
            (paths) => {
              addFiles(model, paths);
              update((n) => n + 1);
            },
          )
          .catch((e) => {
            if (current) fail(String(e));
          });
      },
      query ? 150 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [catalog, model, query, client, attempt, refresh]);
  if (!catalog) return null;
  if (catalog.complete) return catalog.total === 0 ? <Empty /> : null;
  return <CatalogProgress catalog={catalog} error={error} retry={() => retry(attempt + 1)} />;
}

function CatalogProgress({ catalog, error, retry }: { catalog: RoomCatalog; error: string; retry: () => void }) {
  const more = catalog.paths.length >= catalog.limit;
  const count = catalog.total ? `${catalog.paths.length} / ${catalog.total}` : "Loading files…";
  return (
    <div className="codebase-tree-notice room-tree-progress" role={error ? "alert" : "status"}>
      <span>{error || count}</span>
      {(error || more) && (
        <button
          type="button"
          className="btn small"
          onClick={() => {
            if (more) catalog.more();
            retry();
          }}
        >
          {error ? "Retry" : "Load more"}
        </button>
      )}
    </div>
  );
}

function usePosition(props: ListProps, model: TreeModel) {
  const { view, memory, query, unsaved, revealRequest } = props;
  const active = view.path;
  const filtered = !!query || unsaved;
  const previous = useRef(filtered ? undefined : memory.position);
  const current = useRef(active);
  useLayoutEffect(() => {
    if (filtered) return;
    const position = previous.current;
    if (position) model.setExpandedPaths(position.expanded);
    const frame = requestAnimationFrame(() => {
      const scroll = scroller(model);
      if (scroll && position?.active === current.current) scroll.scrollTop = position.scroll;
    });
    return () => {
      cancelAnimationFrame(frame);
      memory.position = {
        expanded: model.getExpandedPaths(),
        active: current.current,
        scroll: scroller(model)?.scrollTop ?? 0,
      };
    };
  }, [model, memory, filtered]);
  useLayoutEffect(() => {
    current.current = active;
    selectTreePath(model, active);
    if (!filtered && previous.current?.active !== active) reveal(model, active);
    previous.current = undefined;
  }, [model, active, filtered]);
  useEffect(() => {
    if (!filtered && revealRequest) reveal(model, revealRequest.path);
  }, [model, filtered, revealRequest?.request]);
}

function Empty() {
  return (
    <div className="codebase-tree-notice" role="status">
      No matching files.
    </div>
  );
}

function Rows(props: ListProps) {
  const { view, client, query, changes, unsaved, onOpen } = props;
  const model = useRoomModel(view, changes, !!query || unsaved || !client.entry.repository);
  useImperativeHandle(props.ref, () => model, [model]);
  const progress = useCatalog(props, model);
  const live = (unsaved ? changes : view.files.map((f) => f.path)).filter((path) => path.toLowerCase().includes(query));
  const signature = JSON.stringify(live);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    try {
      // Pins and draft filters are an exact snapshot. Repository drafts, by
      // contrast, can be evicted while the corresponding names remain shared.
      if (unsaved || !client.entry.repository) model.resetPaths(live);
      else addFiles(model, live);
      selectTreePath(model, view.path);
      setInvalid(false);
    } catch {
      // A remote peer could supply conflicting file/directory names. Keep the
      // editor and leave control available even if the tree cannot display them.
      setInvalid(true);
    }
  }, [model, signature]);
  usePosition(props, model);
  if (invalid)
    return (
      <div className="codebase-tree-notice" role="alert">
        Invalid shared file list.
      </div>
    );
  return (
    <>
      <FileTree
        model={model}
        aria-label="Shared files"
        onClick={(e) => {
          const row = treeRowFromEvent(e);
          if (row && !row.directory && e.detail < 2) onOpen(row.path);
          selectTreePath(model, view.path);
        }}
      />
      {progress}
      {(unsaved || !client.entry.repository) && !live.length && <Empty />}
    </>
  );
}

function Explorer(props: Props & { view: RoomView }) {
  const { view, client, revealRequest } = props;
  const [memory] = useState<Memory>(() => sessions.get(client) ?? { catalog: new RoomCatalog() });
  useLayoutEffect(() => {
    sessions.set(client, memory);
  }, [client, memory]);
  const tree = useRef<TreeModel>(null);
  const search = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [drafts, showDrafts] = useState(false);
  const [blocked, warn] = useState(false);
  const changes = view.files
    .filter((file) => !file.saved || (file.path === view.path && client.doc?.buffer.dirty))
    .map((file) => file.path);
  const query = value.toLowerCase();
  function clear() {
    setValue("");
    showDrafts(false);
  }
  useEffect(clear, [revealRequest?.request, view.path]);
  useEffect(() => {
    if (!client.blocked) warn(false);
    if (!changes.length) showDrafts(false);
  }, [client.blocked, changes.length]);
  function open(path: string) {
    if (client.ended) return;
    if (client.blocked) return warn(true);
    if (path === view.path) clear();
    props.onOpen(path);
  }
  return (
    <div
      className="codebase-tree room-tree"
      onKeyDown={(event) => {
        if (event.key === "Escape" && (value || drafts)) {
          event.stopPropagation();
          event.preventDefault();
          clear();
          search.current?.focus();
        }
      }}
    >
      <label className="room-tree-find">
        <CodeIcon name="search" />
        <input
          ref={search}
          type="search"
          className="room-tree-search"
          aria-label="Find shared file"
          placeholder="Find shared file"
          title="Search shared paths · Enter opens the first match"
          maxLength={4096}
          value={value}
          onChange={(event) => setValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !tree.current) return;
            const model = tree.current;
            if (event.key === "Enter") {
              const file = model.getVisibleRows(0, 256).find((row) => row.kind === "file");
              if (file) open(file.path);
            } else if (event.key === "ArrowDown") {
              model
                .getFileTreeContainer()
                ?.shadowRoot?.querySelector<HTMLButtonElement>('button[data-type="item"]')
                ?.focus();
            } else return;
            event.preventDefault();
          }}
        />
      </label>
      {!!changes.length && (
        <button
          type="button"
          className="codebase-find room-tree-drafts"
          aria-pressed={drafts}
          onClick={() => showDrafts(!drafts)}
        >
          ● {changes.length} unsaved
        </button>
      )}
      <Rows
        key={JSON.stringify([query, drafts])}
        {...props}
        ref={tree}
        query={query}
        changes={changes}
        unsaved={drafts}
        onOpen={open}
        memory={memory}
      />
      {blocked && (
        <div className="codebase-tree-notice" role="status">
          Wait for edits to sync before switching files.
        </div>
      )}
    </div>
  );
}

export function RoomTree(props: Props) {
  const { client } = props;
  if (client.ended) return null;
  if (!client.doc)
    return (
      <div className="codebase-tree-notice" role="status">
        Connecting…
      </div>
    );
  return <Explorer key={client.scope.tab} {...props} view={client.doc.view} />;
}
