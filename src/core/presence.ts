import { z } from "zod";

// Coordinates belong to one serving host, never the hub transport or a browser URL.
const id = z.uuid();
export const heartbeat = z.strictObject({
  tab: z.uuid(),
  sequence: z.int().positive(),
  sharing: z.boolean(),
  anchor: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("agent"), id }),
      z.strictObject({ kind: z.literal("task"), id: z.int().positive() }),
      z.strictObject({ kind: z.literal("team"), id }),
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
