import type { WorkspaceChange } from "../core/workspace-changes.ts";

type PathFile = { kind: "file"; path: string; name: string; item: WorkspaceChange };
export type PathFolder = {
  kind: "folder";
  path: string;
  name: string;
  count: number;
  children: PathNode[];
};
export type PathNode = PathFolder | PathFile;

function folder(path: string, name: string): PathFolder {
  return { kind: "folder", path, name, count: 0, children: [] };
}

/** Preserve the order of the input paths, sharing ancestors within each listing. */
export function buildPathTree(files: readonly WorkspaceChange[]): PathNode[] {
  const root = folder("", "");
  const folders = new Map<string, PathFolder>();
  for (const item of files) {
    const parts = item.path.split("/");
    const name = parts.pop()!;
    let parent = root;
    for (const part of parts) {
      const path = `${parent.path}${part}/`;
      let child = folders.get(path);
      if (!child) {
        child = folder(path, part);
        folders.set(path, child);
        parent.children.push(child);
      }
      child.count++;
      parent = child;
    }
    parent.children.push({ kind: "file", path: item.path, name, item });
  }
  return root.children;
}
