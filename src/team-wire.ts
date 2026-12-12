import { readFileSync } from "node:fs";
import { z } from "zod";
import type { TeamRequest, TeamLookup, TeamDelivery } from "./core/team.ts";

const host = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const label = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}]+$/u);
const peer = { id: host, name: label, owner: label, allowStart: z.boolean() };
const token = z.string().regex(/^[a-zA-Z0-9_+/=.-]{43,256}$/);
const origin = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    [url.origin, url.origin + "/"].includes(value) &&
    (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))
  );
});
const config = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hub"), peers: z.array(z.strictObject({ ...peer, token })).min(1) }),
  z.strictObject({
    kind: z.literal("peer"),
    owner: label,
    exclude: z.array(z.uuid()).optional(),
    url: origin,
    id: host,
    token,
    allowStart: z.boolean(),
    agents: z.array(label),
  }),
]);
export type TeamConfig = z.infer<typeof config>;
export function validateTeamConfig(input: unknown) {
  const parsed = config.safeParse(input);
  if (!parsed.success)
    throw new Error("Invalid team configuration. Check role, pairing fields, secret length and HTTPS origin.");
  const team = parsed.data;
  if (team.kind === "hub")
    for (const field of ["id", "token"] as const) {
      if (new Set(team.peers.map((p) => p[field])).size !== team.peers.length)
        throw new Error(`Repeated team peer ${field}.`);
    }
  return team;
}
export function readTeamConfig(path = process.env.APPLE_PI_TEAM_FILE) {
  if (path === undefined) return;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Cannot read JSON from APPLE_PI_TEAM_FILE.");
  }
  return validateTeamConfig(raw);
}

const id = z.string().max(128).regex(/^\S+$/);
const uuid = z.uuid();
const message = z.string().min(1).max(16384);
const start = { message, name: label.max(64).optional(), cwd: z.string().min(1).max(4096) };
const refs = z
  .array(
    z
      .string()
      .max(2048)
      .regex(/^[a-zA-Z0-9_-]{1,64}:.+$/),
  )
  .max(12);
const fields = {
  message,
  task: uuid.optional(),
  request: id.optional(),
  answers: uuid.optional(),
  wake: z.boolean().optional(),
  refs: refs.optional(),
  artifact: z
    .strictObject({ name: label.max(255), text: z.string().refine((t) => Buffer.byteLength(t) <= 65536) })
    .optional(),
};
const action = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("send"),
    id,
    ...fields,
    to: z.array(id).max(500).optional(),
    broadcast: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal("task"), id, title: label.max(200), body: z.string().max(16384).optional() }),
  z.strictObject({ kind: z.literal("start"), id, host, ...start }),
  z.strictObject({ kind: z.enum(["join", "leave", "close", "reopen"]), id, task: uuid, revision: z.int().positive() }),
]);
const lookup = z.strictObject({ task: uuid.optional(), message: uuid.optional(), delivery: uuid.optional() });
export const teamLookup = (value: unknown) => lookup.parse(value) as TeamLookup;
export const teamRequest = (value: unknown) => action.parse(value) as TeamRequest;
const agent = z.strictObject({ id: uuid, name: label, state: z.enum(["running", "idle", "held"]) });
const publication = z.strictObject({ installation: uuid, agents: z.array(agent), allowStart: z.boolean() });
const ack = z.strictObject({ id: uuid, error: z.string().min(1).max(4096).optional(), created: id.optional() });
const as = { host, owner: label, installation: uuid, agentId: uuid.optional() };
export const peerCall = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("sync"), host, owner: label, publication, acks: z.array(ack).max(20) }),
  z.strictObject({ kind: z.literal("snapshot"), ...as, lookup: lookup.optional() }),
  z.strictObject({ kind: z.literal("act"), ...as, request: action }),
]);
const actor = z.strictObject({ address: id, name: label, owner: label });
const delivery = z
  .strictObject({
    id: uuid,
    from: actor,
    target: id,
    status: z.literal("queued"),
    start: z.strictObject(start).optional(),
    message: z
      .strictObject({ ...fields, id: uuid, at: z.int(), from: actor, to: z.array(id), answeredBy: uuid.optional() })
      .optional(),
  })
  .refine((d) => Boolean(d.message) !== Boolean(d.start));
export function syncResult(value: unknown) {
  const { card, queue } = z.strictObject({ card: z.strictObject(peer), queue: z.array(delivery).max(20) }).parse(value);
  return { card, queue: queue as TeamDelivery[] };
}
