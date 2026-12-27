import { paths } from "./route.ts";
import { projectPath } from "./view-root.ts";

export function gitCommitPath(hash: string, root: string) {
  return `${projectPath(paths.changes, root)}&commit=${encodeURIComponent(hash)}`;
}
