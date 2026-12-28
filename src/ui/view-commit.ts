import { canPropose } from "../apps/catalog.ts";
import { operationPath } from "../core/operation-names.ts";
import { proposal } from "../apps/validate.ts";
import { commitAct } from "./api.ts";
import type { Act } from "./drafts.ts";
import { viewRef, type Proposal } from "./views/host.tsx";

export const grants = (act: Proposal) =>
  act.operation === "record" && /^(allows|revokes)-acts$/.test(String(act.params.relation));
const unknown = "Outcome unknown. Check the host record before removing this step. It won’t run again.";
// The replay guard is not a refusal while a sender still owns the draft.
export function checking(act: Act) {
  const pending = { ...act, uncertain: true };
  delete pending.refused;
  return pending;
}
export const actRefusal = (act: Act, sending: boolean) =>
  act.refused ?? (act.uncertain && !sending ? unknown : undefined);
export async function commitViewAct(act: Act) {
  if (act.uncertain) return { error: unknown, uncertain: true };
  if (!canPropose(act.operation)) return { error: "This action is no longer available. Remove it from the draft." };
  // Before the namespaces were unified, task and record could name custom operations.
  if (act.endpoint ? act.endpoint !== operationPath(act.operation) : ["task", "record"].includes(act.operation))
    return { error: "This action’s destination changed. Remove it and ask the view for a new proposal." };
  if (grants(act)) return { error: "Use the host control instead. A view cannot request this action." };
  try {
    // Persisted drafts may predate the current proposal rules. Never reinterpret their parameters.
    const checked = proposal(act.operation, act.params);
    if ("error" in checked) return checked;
    return await commitAct(act.operation, act.params, viewRef(act.path, act.revision));
  } catch {
    return { error: unknown, uncertain: true };
  }
}
