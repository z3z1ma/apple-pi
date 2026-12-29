import type { ReactNode } from "react";
import type { WorkspaceChange } from "../core/workspace-changes.ts";
import type { TreeItem } from "./tree-list.tsx";

export const statusLabels: Record<string, string> = {
  A: "Added",
  M: "Modified",
  D: "Deleted",
  R: "Renamed",
  U: "Unmerged",
  T: "Type changed",
  "?": "Untracked",
};

type Folder = TreeItem & { children: TreeItem[] };

function folder(id: string, label: string): Folder {
  return { id, label, accessibleLabel: id, toggleOnSelect: true, children: [] };
}

/** Both historical comparisons and working-tree groups share the same path tree and status markers. */
export function buildPathTree(files: readonly WorkspaceChange[], action?: (item: WorkspaceChange) => ReactNode) {
  const root = folder("", "");
  const folders = new Map<string, Folder>();
  for (const item of files) {
    const parts = item.path.split("/");
    const label = parts.pop()!;
    let parent = root;
    for (const part of parts) {
      const path = `${parent.id}${part}/`;
      let child = folders.get(path);
      if (!child) {
        child = folder(path, part);
        folders.set(path, child);
        parent.children.push(child);
      }
      parent = child;
    }
    parent.children.push({
      id: item.path,
      label,
      marker: item.status,
      accessibleLabel: `${statusLabels[item.status] ?? item.status}: ${item.path}`,
      action: action?.(item),
    });
  }
  return { items: root.children, folders: [...folders.keys()] };
}
