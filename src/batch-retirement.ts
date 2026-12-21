import { z } from "zod";
import type { Host } from "./host.ts";
import { inactiveBatch, validHours } from "./core/inactive-retirement.ts";
import { openChoices } from "./instruments/files.ts";
import { refuse } from "./server-http.ts";
import type { HostState } from "./browser-contract.ts";

const ids = z.array(z.string().min(1)).min(1);
const request = z.union([
  z.strictObject({ ids, hours: z.number().refine(validHours), includeIdleStates: z.boolean().default(false) }),
  z.strictObject({ ids, lead: z.string().min(1) }),
]);

// A newly detached direct child would still be a valid named retirement root.
// Recompute the roster under the immutable lead, including named human forks.
function team(state: HostState, lead: string) {
  const root = state.trajectories.find((t) => t.id === lead);
  if (!root) return [];
  const children = Map.groupBy(state.trajectories, (t) => (t.detached ? null : (t.parent ?? t.started_by)));
  const reach = [root];
  for (const t of reach) reach.push(...(children.get(t.name) ?? []));
  return reach.slice(1).filter((t) => !t.sideThread);
}

export async function retireBatch(host: Host, input: unknown) {
  const parsed = request.safeParse(input);
  if (!parsed.success)
    return refuse(400, "Specify agent IDs and either a team lead or an inactivity threshold in hours.");
  const data = parsed.data;
  const choices = "hours" in data ? await openChoices(host) : [];
  // No await between this fresh snapshot and the ordinary atomic retirement checks.
  const state = host.state();
  const expected = new Set(data.ids);
  const batch =
    "lead" in data
      ? team(state, data.lead)
      : inactiveBatch(state, expected, data.hours, Date.now(), { choices, legacy: !data.includeIdleStates }).eligible;
  if (batch.length !== data.ids.length || !batch.every((t) => expected.has(t.id))) {
    const why = "lead" in data ? "The team changed or is unavailable." : "The inactive agents changed.";
    return refuse(409, `${why} Nothing was retired. Review and confirm again.`);
  }
  const selected = new Set(batch.map((t) => t.name));
  const names = batch.filter((t) => !t.started_by || !selected.has(t.started_by)).map((t) => t.name);
  return host.call(null, "retire", { names, expected_ids: data.ids });
}
