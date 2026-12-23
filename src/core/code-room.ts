import { z } from "zod";
import type { Peer } from "./network.ts";
import { codeSnapshot, codeUpdate } from "./shared-edit.ts";

// An entry is local UI metadata, never an assertion of authority by an RPC caller.
export type RoomEntry = {
  host: Peer;
  id: string;
  title: string;
  repository?: boolean;
  open?: boolean;
  invited: Peer[];
  root?: string;
  access?: string;
};
export type FilePin = { path: string; identity: string; revision: string; root: string };
export type RoomAction =
  | { type: "create"; repository: boolean; path?: string; open: boolean; peers: Peer[] }
  | { type: "invite"; peers: Peer[] }
  | { type: "visibility"; open: boolean }
  | { type: "revoke"; peer: Peer }
  | { type: "add"; path: string; file?: FilePin }
  | { type: "grant" | "remove"; agent: string }
  | { type: "dismiss" | "end"; room: RoomEntry };

const path = z.string().min(1).max(4096);
const seq = z.int().nonnegative();
export const roomBrowse = z.strictObject({ query: z.string().max(4096), offset: seq });
export const roomPageSize = 100;
export const roomCatalog = z.strictObject({ paths: z.array(path).max(roomPageSize), total: seq });
export const roomInviteLimit = 32;
export const roomCapacity = 128;
const viewport = z.object({ first: seq, last: seq }).optional();
export const roomSync = z.strictObject({
  type: z.literal("sync"),
  id: z.uuid(),
  tab: z.uuid(),
  access: z.uuid().optional(),
  agent: z.string().min(1).max(256).optional(),
  path: path.optional(),
  browse: roomBrowse.optional(),
  update: codeUpdate.optional(),
  chatAfter: seq.optional(),
  viewport,
});
export type RoomSync = z.infer<typeof roomSync>;
// A repository can start in the path picker, without any file or draft.
const location = z.union([path, z.literal("")]);
const member = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().max(520),
  peer: z.string().max(64),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  path: location,
  agent: z.boolean(),
  line: seq,
  viewport,
});
export const roomChatLimit = 2000;
export const roomChatCapacity = 100;
const content = {
  text: z
    .string()
    .max(roomChatLimit)
    .trim()
    .min(1)
    .refine((text) => text.isWellFormed()),
  path: path.optional(),
  line: z.int().positive().optional(),
};
export const roomPost = z.strictObject({
  type: z.literal("chat"),
  id: z.uuid(),
  tab: z.uuid(),
  access: z.uuid().optional(),
  nonce: z.uuid(),
  ...content,
});
export type RoomPost = z.infer<typeof roomPost>;
export const roomMessage = member.pick({ key: true, name: true, peer: true, color: true }).extend({
  id: z.int().positive(),
  time: seq,
  ...content,
});
export type RoomMessage = z.infer<typeof roomMessage>;
export const roomView = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  files: z.array(z.strictObject({ path, revision: seq, saved: z.boolean() })).max(roomCapacity),
  catalog: roomCatalog.optional(),
  chat: z.array(roomMessage).max(roomChatCapacity).optional(),
  members: z.array(member).max(48),
  path: location,
  draft: codeSnapshot,
});
export type RoomView = z.infer<typeof roomView>;
