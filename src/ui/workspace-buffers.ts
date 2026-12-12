// Owned by the shell so closing a split tab cannot discard unsaved edits.
import { BufferStore, dirty } from "./codebase-buffers.ts";
import * as api from "./api.ts";
const workspaces = new Map<string, BufferStore>();
export function buffers(root: string, split = false) {
  const key = `${split ? "right" : "left"}:${root}`;
  let store = workspaces.get(key);
  if (!store) {
    store = new BufferStore({
      read: (path) => api.codebaseFile(root, path),
      save: (path, text, revision, identity) => api.saveCodebaseFile(root, path, text, revision, identity),
    });
    workspaces.set(key, store);
  }
  return store;
}
// Keep drafts when switching to any other top-level view; warn on a browser reload/close.
addEventListener("beforeunload", (event) => {
  if ([...workspaces.values()].some((store) => store.snapshot().tabs.some(dirty))) event.preventDefault();
});
