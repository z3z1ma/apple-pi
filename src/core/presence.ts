import { z } from "zod";

// Coordinates belong to one serving host, including through a same-owner workspace tunnel.
const id = z.uuid();
const fraction = z.number().min(0).max(1);
const nucleus = z.strictObject({
  kind: z.literal("nucleus"),
  id,
  center: id,
  lens: z.enum(["orbit", "gravity", "constellation"]),
  pointer: z.union([z.strictObject({ agent: id }), z.strictObject({ x: fraction, y: fraction })]).nullable(),
});
export type NucleusAnchor = z.infer<typeof nucleus>;
export const heartbeat = z.strictObject({
  tab: z.uuid(),
  sequence: z.int().positive(),
  sharing: z.boolean(),
  anchor: z
    .discriminatedUnion("kind", [
      nucleus,
      z.strictObject({ kind: z.literal("agent"), id }),
      z.strictObject({ kind: z.literal("task"), id: z.int().positive() }),
      z.strictObject({
        kind: z.literal("code"),
        content: z.string().regex(/^[a-f0-9]{64}$/),
        line: z.int().positive(),
      }),
    ])
    .nullable(),
});
export type Heartbeat = z.infer<typeof heartbeat>;
export type Anchor = Heartbeat["anchor"];
export type Viewer = { key: string; person: string; name: string; anchor: Anchor };
