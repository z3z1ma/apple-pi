import { ideaSlug, parseIdeaRef } from "./ideas.ts";

// Reload and in-app navigation must agree, especially for historical links.
export function parseIdeaPath(path: string) {
  if (path === "/ideas") return { view: "ideas" as const };
  const [, address, section] = /^\/ideas\/([^/]+)(?:\/([^/]+))?$/.exec(path) ?? [];
  if (!address || (section && !ideaSlug.test(section))) return null;
  const idea = parseIdeaRef(`state:workspace/ideas/${address}`);
  return idea ? { view: "ideas" as const, ...idea, ...(section && { section }) } : null;
}
