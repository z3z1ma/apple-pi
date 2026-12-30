import { operationPath } from "../core/operation-names.ts";
import type {
  DirectionEdition,
  DirectionList,
  DirectionPublish,
  DirectionRead,
  DirectionShare,
  DirectionReview,
  DirectionWrite,
} from "../core/tool-results.d.ts";
import { post, postReceipt } from "./api.ts";

type Filter = {
  query?: string;
  task?: number;
  input?: string;
  scope?: string;
  kind?: DirectionEdition["kind"];
  status?: Exclude<DirectionEdition["status"], "adopted" | "superseded">;
  offset?: number;
  limit?: number;
};
async function direction<T>(body: object, name = "direction") {
  const result = await post<T>(operationPath(name), body);
  if (!result) throw Error("Direction request refused.");
  return result;
}
export const listDirections = (options: Filter) => direction<DirectionList>({ ...options, action: "list" });
export const readDirection = (ref: string) => direction<DirectionRead>({ action: "read", ref });
export const publishDirection = (input: DirectionPublish) => direction<DirectionWrite>(input);
export const reviewDirection = (input: DirectionReview) => direction<DirectionWrite>(input, "direction_review");
export async function shareDirection(ref: string, choice?: "local" | "project", expected?: string) {
  const result = await postReceipt(operationPath("direction_share"), { ref, choice, expected });
  if (result.error !== undefined) throw Error(result.error);
  return result as DirectionShare;
}
