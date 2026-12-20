import { z } from "zod";
import type { Peer } from "./network.ts";
import { codeSnapshot, codeUpdate } from "./shared-edit.ts";

// An entry is local UI metadata, never an assertion of authority by an RPC caller.
export type RoomEntry = { host: Peer; id: string; title: string; invited: Peer[]; root?: string; access?: string };
export type RoomAction =
  | { type: "create"; path: string; peer: Peer }
  | { type: "invite" | "revoke"; peer: Peer }
  | { type: "add"; path: string }
  | { type: "grant" | "remove"; agent: string }
  | { type: "dismiss" | "end"; room: RoomEntry };

const path = z.string().min(1).max(4096);
const seq = z.int().nonnegative();
const viewport = z.object({ first: seq, last: seq }).optional();
export const roomSync = z.strictObject({
  type: z.literal("sync"),
  id: z.uuid(),
  tab: z.uuid(),
  access: z.uuid().optional(),
  agent: z.string().min(1).max(256).optional(),
  path: path.optional(),
  update: codeUpdate.optional(),
  viewport,
});
export type RoomSync = z.infer<typeof roomSync>;
const member = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().max(520),
  peer: z.string().max(64),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  path,
  agent: z.boolean(),
  line: seq,
  viewport,
});
export const roomView = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  files: z
    .array(z.strictObject({ path, revision: seq, saved: z.boolean() }))
    .min(1)
    .max(16),
  members: z.array(member).max(48),
  path,
  draft: codeSnapshot,
});
export type RoomView = z.infer<typeof roomView>;
