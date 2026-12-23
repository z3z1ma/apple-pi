import { nonProposable } from "../instruments/catalog.ts";
import { commitAct } from "./api.ts";
import type { Act } from "./drafts.ts";
import { viewRef, type Proposal } from "./views/host.tsx";

export const grants = (act: Proposal) =>
  act.operation === "link" && /^(allows|revokes)-acts$/.test(String(act.params.relation));
const unknown = "Outcome unknown. Check the host record before removing this step. It won’t run again.";
export const checking = (act: Act) => ({ ...act, refused: unknown, uncertain: true });
export async function commitViewAct(act: Act) {
  if (act.uncertain) return { error: unknown, uncertain: true };
  if (grants(act) || nonProposable.has(act.operation))
    return { error: "Use the host control instead. A view cannot request this action." };
  try {
    return await commitAct(act.operation, act.params, viewRef(act.path, act.revision));
  } catch {
    return { error: unknown, uncertain: true };
  }
}
