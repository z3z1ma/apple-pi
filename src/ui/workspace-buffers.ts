// Owned by the shell so closing a split tab cannot discard unsaved edits.
import { BufferStore, dirty } from "./codebase-buffers.ts";
import { networkSplit, type PaneFrame } from "./pane.ts";
import * as api from "./api.ts";
const workspaces = new Map<string, { store: BufferStore; local: boolean; root: string; split: boolean }>();
// Offer only already-open text, never peer buffers or a new disk read. Snapshot
// the editor's current draft rather than its base or a pending disk change.
export function localTabs() {
  return Array.from(workspaces.values()).flatMap(({ store, local, root, split }) => {
    if (!local) return [];
    return store
      .snapshot()
      .tabs.flatMap((tab) =>
        tab.file && !tab.file.preview?.image && !tab.error
          ? [{ root, split, path: tab.path, text: tab.text, dirty: dirty(tab) }]
          : [],
      );
  });
}
export function buffers(root: string, split = false, peer?: string): BufferStore {
  if (networkSplit) return (window.frameElement as PaneFrame).remoteBuffers!(root, split);
  const key = JSON.stringify([peer, split, root]);
  let store = workspaces.get(key)?.store;
  if (!store) {
    store = new BufferStore({
      read: (path) => api.codebaseFile(root, path, undefined, peer),
      save: (path, text, revision, identity) => api.saveCodebaseFile(root, path, text, revision, identity, peer),
    });
    workspaces.set(key, { store, local: peer === undefined, root, split });
  }
  return store;
}
// Keep drafts when switching to any other top-level view; warn on a browser reload/close.
addEventListener("beforeunload", (event) => {
  if ([...workspaces.values()].some(({ store }) => store.snapshot().tabs.some((tab) => tab.saving || dirty(tab))))
    event.preventDefault();
});
