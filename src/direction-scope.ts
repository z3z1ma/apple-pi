import { realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export function installDirectionScope(db: DatabaseSync) {
  // No backfill: a creator's present cwd need not be where it created the task.
  db.exec(`CREATE TABLE IF NOT EXISTS direction_task_roots (
    task_id INTEGER PRIMARY KEY REFERENCES tasks(id), root TEXT NOT NULL
  )`);
}

function directory(path: string) {
  if (!isAbsolute(path)) return null;
  try {
    const root = realpathSync.native(path);
    return statSync(root).isDirectory() ? root : null;
  } catch {
    // A configured workspace may not exist yet, or may no longer be mounted.
    return null;
  }
}

export function directionScope(path: string): string {
  if (path === "workspace") return path;
  const root = directory(path);
  if (!root) throw new Error("Direction scope must be workspace or the absolute path of an existing directory.");
  return root;
}

export function directionRoots(db: DatabaseSync, cwd: string, trajectoryId?: string): string[] {
  const roots = new Set<string>();
  const current = directory(cwd);
  if (current) roots.add(current);
  if (trajectoryId) {
    // Only explicit nesting carries project context, not other memberships or
    // whatever the creator happened to be focused on when making a new task.
    const tasks = db.prepare(`WITH RECURSIVE lineage(id) AS (
      SELECT task_id FROM focus WHERE trajectory_id = ? AND ended_at IS NULL
      UNION SELECT t.parent_id FROM tasks t JOIN lineage l ON l.id = t.id WHERE t.parent_id IS NOT NULL
    ) SELECT r.root, w.path FROM lineage l
      LEFT JOIN direction_task_roots r ON r.task_id = l.id
      LEFT JOIN task_workspaces w ON w.task_id = l.id`);
    for (const { root, path } of tasks.all(trajectoryId)) {
      if (typeof root === "string") roots.add(root);
      const workspace = typeof path === "string" && directory(path);
      if (workspace) roots.add(workspace);
    }
  }
  return [...roots];
}

export function appliesTo(scope: string, roots: string[]): boolean {
  if (scope === "workspace") return true;
  if (!isAbsolute(scope)) return false;
  const prefix = scope.endsWith(sep) ? scope : scope + sep;
  return roots.some((root) => root === scope || root.startsWith(prefix));
}
