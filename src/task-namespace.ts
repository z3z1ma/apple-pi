import { mkdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Store } from "./store.ts";

export const taskWorkspaceSchema = `
CREATE TABLE IF NOT EXISTS task_workspaces (
  task_id INTEGER PRIMARY KEY REFERENCES tasks(id),
  path TEXT NOT NULL
);
`;

export function configuredWorkspace(cwd: string, path: string | undefined): string | null {
  if (path === undefined) return null;
  if (!path.trim() || path.includes("\0"))
    throw new Error("Task workspace path must be nonempty and contain no NUL characters.");
  return resolve(cwd, path);
}

// Working directory selection only. These are ordinary shared paths, not a sandbox.
export function taskWorkspace(
  store: Store,
  taskId: number | undefined,
  cwd: string | undefined,
  namespace: boolean | undefined,
): string | undefined {
  if (!namespace) return cwd;
  if (taskId === undefined) throw new Error("namespace requires an explicit task.");
  if (cwd !== undefined) throw new Error("namespace and cwd cannot be combined.");
  const task = store.task(taskId);
  const configured = store.configuredTaskWorkspace(taskId);
  const path = configured ?? join(task.dir, "workspace");
  if (configured === null) mkdirSync(path, { recursive: true });
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`Task workspace is not a directory: ${path}`);
  return path;
}
