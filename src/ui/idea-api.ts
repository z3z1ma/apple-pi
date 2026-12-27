import type { IdeaPublication, IdeaSummary } from "../core/ideas.ts";
import type { ToolResult } from "../core/tool-results.d.ts";
import { operationPath } from "../core/operation-names.ts";
import { post } from "./api.ts";
async function idea<A extends "publish" | "list" | "read" | "archive" | "restore">(action: A, input: object) {
  const result = await post<ToolResult<"idea", { action: A }>>(operationPath("idea"), { ...input, action });
  if (!result) throw Error("No response from Ideas.");
  return result;
}
export const publishIdea = (input: IdeaPublication) => idea("publish", input);
export const readIdea = (ref: string) => idea("read", { ref });
export const listIdeas = (options: {
  task?: number;
  archived?: boolean;
  query?: string;
  sort?: "newest" | "title";
  offset?: number;
  limit?: number;
}) => idea("list", options);
export const moveIdea = ({ slug, revision, archived, archiveRevision }: IdeaSummary) =>
  idea(archived ? "restore" : "archive", { slug, expected: revision, archiveRevision });
