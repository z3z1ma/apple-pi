import { z } from "zod";
import { canvasId, parseDiagram } from "./canvas.ts";
import type { RoomEntry, RoomAction } from "./code-room.ts";
import type { Peer } from "./network.ts";

export type CanvasRoomEntry = RoomEntry & { canvas?: string };
export type CanvasRoomAction =
  | Extract<RoomAction, { type: "invite" | "revoke" | "visibility" | "dismiss" | "end" }>
  | { type: "create"; canvas: string; peers: Peer[]; open: boolean };
const coordinate = z.number().min(-1e10).max(1e10);
const size = z.number().positive().max(1e10);
const canvasRegion = z.strictObject({ x: coordinate, y: coordinate, w: size, h: size });
const presence = z.strictObject({
  cursor: canvasRegion.pick({ x: true, y: true }).nullable(),
  view: canvasRegion,
  selection: z.array(canvasId).max(64),
});
export type CanvasPresence = z.infer<typeof presence>;
const key = z.string().regex(/^[a-f0-9]{64}$/);
const member = z.strictObject({
  key,
  name: z.string().max(256),
  peer: z.string().max(64),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  presence: presence.optional(),
});
export type CanvasMember = z.infer<typeof member>;
const revision = z.int().positive();
export const canvasSync = z.strictObject({
  type: z.literal("sync"),
  id: z.uuid(),
  tab: z.uuid(),
  access: z.uuid().optional(),
  revision: revision.optional(),
  presence: presence.optional(),
  document: z.unknown().optional(),
});
const snapshot = z.strictObject({
  id: canvasId,
  revision,
  title: z.string().max(120),
  updatedAt: z.iso.datetime(),
  archived: z.literal(false),
  author: z.string().max(1024),
  document: z.unknown().transform(parseDiagram),
});
export const canvasView = z.strictObject({
  key,
  members: z.array(member).max(48),
  snapshot: snapshot.optional(),
  applied: z.boolean().optional(),
  error: z.string().max(1024).optional(),
});
export type CanvasView = z.infer<typeof canvasView>;
