// Owned by the shell so closing a split tab cannot discard unsaved edits.
import { BufferStore, dirty } from "./codebase-buffers.ts";
import { networkSplit, type PaneFrame } from "./pane.ts";
import * as api from "./api.ts";
const workspaces = new Map<string, BufferStore>();
export function buffers(root: string, split = false, peer?: string): BufferStore {
  if (networkSplit) return (window.frameElement as PaneFrame).remoteBuffers!(root, split);
  const key = JSON.stringify([peer, split, root]);
  let store = workspaces.get(key);
  if (!store) {
    store = new BufferStore({
      read: (path) => api.codebaseFile(root, path, undefined, peer),
      save: (path, text, revision, identity) => api.saveCodebaseFile(root, path, text, revision, identity, peer),
    });
    workspaces.set(key, store);
  }
  return store;
}
// Keep drafts when switching to any other top-level view; warn on a browser reload/close.
addEventListener("beforeunload", (event) => {
  if ([...workspaces.values()].some((store) => store.snapshot().tabs.some((tab) => tab.saving || dirty(tab))))
    event.preventDefault();
});
