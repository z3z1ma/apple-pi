import { z } from "zod";
import { isNameWord } from "./trajectory-name.ts";

export const satelliteLimit = 128;
const node = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(1024).refine(isNameWord),
  state: z.enum(["running", "idle"]),
  visibility: z.enum(["read", "write"]),
});
export type OrbitNode = z.infer<typeof node>;
// The network has no concept of a local task, transcript or roster row.
// Keep even tie descriptions to a fixed vocabulary, never owner-authored text.
export const reasons = [
  "Wait dependency",
  "Direct delegation",
  "Working together",
  "Delegation chain",
  "Recent message",
  "Recent handoff",
] as const;
const satellite = node.extend({
  // A body on the map isn't a read grant. Only the center must be readable.
  visibility: z.enum(["private", "read", "write"]),
  rank: z
    .int()
    .min(0)
    .max(reasons.length - 1),
  reason: z.enum(reasons),
});
const snapshot = z.strictObject({ center: node, satellites: z.array(satellite).max(satelliteLimit) });
export type NetworkOrbit = z.infer<typeof snapshot>;
export function parseOrbit(value: unknown, id: string): NetworkOrbit {
  const parsed = snapshot.safeParse(value);
  if (!parsed.success || parsed.data.center.id !== id) throw new Error("Unexpected shared Orbit format.");
  const { center, satellites } = parsed.data;
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const agent of [center, ...satellites]) {
    const key = agent.name.toLowerCase();
    if (ids.has(agent.id.toLowerCase()) || names.has(key)) throw new Error("Duplicate shared Orbit agent.");
    ids.add(agent.id.toLowerCase());
    names.add(key);
  }
  return parsed.data;
}
