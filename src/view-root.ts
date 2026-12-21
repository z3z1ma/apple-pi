import { realpathSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { workingDirectory } from "./base-directory.ts";
import type { Host } from "./host.ts";
import { currentSession } from "./people.ts";
import { refuse } from "./server-http.ts";

// A target belongs to one request. Never store it on the host or session. Older
// read-only clients without a root see the directory that launched their view.
export function viewRoot(host: Host, url: URL, required = false): string {
  const roots = url.searchParams.getAll("root");
  const seed = currentSession()?.cwd ?? host.cwd;
  const path = roots[0] ?? (required ? "" : seed);
  if (roots.length > 1 || !isAbsolute(path)) return refuse(400, "Specify one absolute project directory.");
  const root = workingDirectory(seed, path);
  checkProject(host, root, url.pathname.startsWith("/api/codebase/"));
  return root;
}

export function checkProject(host: Host, root: string, codebase: boolean) {
  const actual = realpathSync(root);
  const state = realpathSync(host.stateDir);
  if (actual === state || actual.startsWith(state + sep)) {
    if (actual === state || codebase || !taskWorkspace(host, root))
      return refuse(400, "Host state is not a project directory.");
  }
}

// Opt-in task workspaces may live below state. They remain unavailable
// to the file editor, which uniformly excludes the entire state tree.
function taskWorkspace(host: Host, root: string) {
  return host.store
    .tasks()
    .some((task) => root === (host.store.configuredTaskWorkspace(task.id) ?? join(task.dir, "workspace")));
}
