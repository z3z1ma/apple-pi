import { crystal } from "./crystal.ts";
import type { Agent } from "./model-data.ts";

// Directory and shared Orbit nodes have no local transcript, billing, or
// command stream. This adapter is for drawing only, never a workspace record.
export function projectedAgent(
  { id, name, state }: { id: string; name: string; state: string },
  seed: string,
  creation?: number,
): Agent {
  const status = state === "running" ? "running" : "idle";
  return {
    id,
    crystal: crystal(seed, creation),
    name,
    status,
    activity: status === "running" ? "Running" : "Idle",
    heat: status === "running" ? 0.68 : 0,
    parent: null,
    depth: 0,
    fork: false,
    commands: [],
    needs: 0,
    task: null,
    pulseAt: 0,
    t: {
      id,
      name,
      state: status,
      purpose: null,
      started_by: null,
      parent: null,
      parent_seq: null,
      inference: null,
      last_text: null,
      last_entry_at: null,
      last_seq: null,
      created_at: new Date(0).toISOString(),
      idle_wake_ms: null,
      idle_since: null,
      idle_last_wake_at: null,
      pending: 0,
      written: 0,
      addressed: false,
      model: null,
      effort: null,
      cwd: "",
      cost: 0,
      budgets: [],
      deadline: null,
      interrupted: false,
      held: false,
    },
  };
}
