import { z } from "zod";
import { editSnapshot, editUpdate } from "./shared-edit.ts";

const seq = z.int().nonnegative();
const unit = z.number().min(0).max(1);
const sight = z.strictObject({
  first: seq,
  last: seq,
  focus: seq.nullable(),
  pointer: z.strictObject({ seq, x: unit, y: unit }).nullable(),
});
export type Sight = z.infer<typeof sight>;
const orbit = z.strictObject({
  id: z.uuid(),
  pointer: z.union([z.strictObject({ agent: z.uuid() }), z.strictObject({ x: unit, y: unit })]).nullable(),
});
const collaborator = z.strictObject({
  key: z.uuid(),
  name: z.string().min(1).max(256),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  sight: sight.nullable(),
  orbit: orbit.optional(),
  writable: z.boolean(),
});
export type Collaborator = z.infer<typeof collaborator>;

// A tab token is private to the authenticated peer. Peers see only the opaque key.
export const liveRequest = z.strictObject({
  kind: z.literal("live"),
  id: z.uuid(),
  tab: z.uuid(),
  action: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("join") }),
    z.strictObject({ type: z.literal("leave") }),
    z.strictObject({
      type: z.literal("watch"),
      orbit: orbit.optional(),
      sight: sight.nullable(),
      generation: z.uuid(),
      revision: seq,
    }),
    z.strictObject({ type: z.literal("invite"), generation: z.uuid(), key: z.uuid() }),
    z.strictObject({ type: z.literal("respond"), generation: z.uuid(), accept: z.boolean() }),
    z.strictObject({ type: z.literal("stop"), generation: z.uuid() }),
    z.strictObject({ type: z.literal("edit"), generation: z.uuid(), update: editUpdate }),
    z.strictObject({
      type: z.literal("send"),
      generation: z.uuid(),
      revision: seq,
      text: z.string().min(1).max(16384),
    }),
  ]),
});
export type LiveRequest = z.infer<typeof liveRequest>;
export const liveSnapshot = z.strictObject({
  clock: seq,
  key: z.uuid(),
  peers: z.array(collaborator).max(32),
  generation: z.uuid(),
  draft: editSnapshot.nullable(),
  invitations: z.array(z.strictObject({ generation: z.uuid(), by: z.uuid() })).max(32),
  invited: z.array(z.uuid()).max(32),
  editing: z.array(z.uuid()).max(32),
  canInvite: z.boolean(),
});
export type LiveSnapshot = z.infer<typeof liveSnapshot>;
