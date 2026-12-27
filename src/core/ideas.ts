import { parseStateRef, stateRef } from "./state-ref.ts";
export type { IdeaSummary, IdeaEdition, IdeaNote } from "./tool-results.d.ts";
export const ideaSlug = /^[a-z0-9][a-z0-9-]{0,79}$/;
export function parseIdeaRef(ref: string) {
  const address = parseStateRef(ref);
  if (address?.scope !== "workspace" || !address.key.startsWith("ideas/")) return null;
  const slug = address.key.slice(6);
  if (!ideaSlug.test(slug)) return null;
  return address.revision ? { slug, revision: address.revision } : { slug };
}
export function ideaRef(slug: string, revision?: number) {
  if (!ideaSlug.test(slug)) throw Error("Invalid idea name.");
  return stateRef("workspace", `ideas/${slug}`, revision);
}
export interface IdeaPublication {
  slug: string;
  title: string;
  markdown: string;
  expected: number | null;
  summary?: string;
  change?: string;
  questions?: string[];
  refs?: string[];
  parent?: string;
}
