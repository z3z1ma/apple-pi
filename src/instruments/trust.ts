import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Host } from "../host.ts";
import { refuse } from "../server-http.ts";
import { commandHome } from "./files.ts";

// Admission to run one reviewed file, never a grant to make proposals as the viewer.
// The host database survives desktop launches (each has a new browser origin).
const decision = z.strictObject({
  path: z.string(),
  expected: z.uuid().nullable(),
  trust: z
    .strictObject({
      task: z.number().int().positive().optional(),
      owner: z.string(),
      revision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
      direct: z.boolean(),
    })
    .nullable(),
});
export type TrustDecision = z.infer<typeof decision>;
export async function changeTrust(host: Host, person: string, input: unknown) {
  const { path, expected, trust } = decision.parse(input);
  const before = host.trustRevision();
  if (trust) {
    const home = await commandHome(host, path, trust.task, trust.revision);
    const owner = home.task ? JSON.stringify([home.task.id, home.task.created_by]) : home.agent!.id;
    if (owner !== trust.owner || before !== host.trustRevision())
      return refuse(409, "Instrument or permissions changed. Check the current revision.");
  }
  const record = trust && {
    id: randomUUID(),
    path,
    revision: trust.revision,
    owner: trust.owner,
    direct: Number(trust.direct),
  };
  const changed = host.store.instrumentTrust.replace(person, path, expected, record);
  if (!changed) return refuse(409, "Trust changed elsewhere. Check the current permission.");
  host.trustChanged();
  return { record };
}
