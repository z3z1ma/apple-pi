import { sharedAttachment } from "../core/network-attachments.ts";
import { MAX_ATTACHMENTS } from "../core/attachments.ts";
import { parseDecisions, parseContribution } from "../core/network-decisions.ts";
import type { ElicitationAnswer } from "../core/elicitation.ts";
import { parseOrbit } from "../core/network-orbit.ts";
import { z } from "zod";
import type { Audience, NetworkDecision, Visibility } from "../core/network.ts";
import { request } from "./api.ts";

export type Destination = { peer: string; id: string };

async function network<T>(path: string, init: RequestInit): Promise<T> {
  const timeout = AbortSignal.timeout(20000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const response = await request(`/api/network/${path}`, { ...init, signal, cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const reason = typeof body?.error === "string" ? body.error.slice(0, 512) : "";
    throw new Error(reason || `Network request failed (${response.status}).`);
  }
  return response.json();
}

function change<T>(path: string, body: object) {
  return network<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export const share = (id: string, visibility: Visibility | "default", audience?: Audience) =>
  change("share", { id, visibility, audience });
type Publication = { attachments?: string[]; consultation?: string };
export async function send(to: Destination, message: string, key: string, publication: Publication) {
  const result = await change("send", { ...to, message, key, ...publication });
  const receipt = z
    .object({
      id: z.uuid(),
      text: z.string().max(512),
      status: z.enum(["accepted", "queued", "cancelled", "expired", "refused"]),
    })
    .safeParse(result);
  if (!receipt.success) throw new Error("Delivery was not confirmed.");
  return receipt.data;
}

// Another owner's host controls every byte in the projection. Keep only inert
// text and the fields rendered here, never a local entry, view or attachment.
// Indenting a deeply nested structure can amplify a small payload quadratically.
function argumentsText(value: object) {
  const compact = JSON.stringify(value);
  if (compact.length > 8192 || (compact.match(/[[{]/g)?.length ?? 0) > 12) return compact;
  return JSON.stringify(value, null, 2);
}
const text = z.object({ type: z.literal("text"), text: z.string() });
const toolCall = z.object({
  type: z.literal("toolCall"),
  id: z.string(),
  name: z.string(),
  arguments: z.looseObject({}).transform(argumentsText),
});
const stamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const row = z.object({
  seq: z.int().nonnegative(),
  source: z.enum(["human", "peer", "note", "self", "tool"]),
  entry: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("custom_message"),
      timestamp: stamp,
      content: z.string(),
      details: z
        .object({
          sender: z.string().optional(),
          networkOwner: z.string().optional(),
          advisor: z.string().optional(),
          sharedAttachments: z.array(sharedAttachment).max(MAX_ATTACHMENTS).optional(),
        })
        .optional(),
    }),
    z.object({
      type: z.literal("message"),
      timestamp: stamp,
      message: z.discriminatedUnion("role", [
        z.object({
          role: z.literal("assistant"),
          content: z.array(z.discriminatedUnion("type", [text, toolCall])).max(1024),
        }),
        z.object({
          role: z.literal("toolResult"),
          toolName: z.string(),
          isError: z.boolean(),
          content: z.array(text).max(8192),
        }),
      ]),
    }),
  ]),
});
export type RemoteEntry = z.infer<typeof row>;
const entries = z.array(row).max(50);

export async function orbit(to: Destination, signal: AbortSignal) {
  return parseOrbit(await network(`orbit?${new URLSearchParams(to)}`, { signal }), to.id);
}

export async function transcript(to: Destination, signal: AbortSignal, page: { before?: number; after?: number }) {
  const query = new URLSearchParams(to);
  if (page.before !== undefined) query.set("before", String(page.before));
  if (page.after !== undefined) query.set("after", String(page.after));
  const parsed = entries.safeParse(await network(`transcript?${query}`, { signal }));
  if (!parsed.success) throw new Error("Unexpected shared transcript format.");
  let last = page.after ?? -1;
  for (const { seq } of parsed.data) {
    if (seq <= last || seq >= (page.before ?? Infinity)) throw new Error("Invalid transcript sequence.");
    last = seq;
  }
  return parsed.data;
}

export async function decisions(to: Destination, signal: AbortSignal): Promise<NetworkDecision[]> {
  return parseDecisions(await network(`decisions?${new URLSearchParams(to)}`, { signal }));
}

export async function contribute(
  to: { peer: string | null; id: string },
  advice: Publication & {
    replyTo?: number;
    decision: number;
    revision: number;
    key: string;
    body: string;
    answer?: ElicitationAnswer;
  },
) {
  const result = await change<{ contribution: unknown }>("decisions", { ...to, ...advice });
  const entry = parseContribution(result.contribution);
  if (
    entry.revision !== advice.revision ||
    entry.body !== advice.body ||
    entry.replyTo !== advice.replyTo ||
    (entry.attachments?.length ?? 0) !== (advice.attachments?.length ?? 0) ||
    JSON.stringify(entry.answer) !== JSON.stringify(advice.answer)
  )
    throw new Error("Unexpected contribution receipt.");
  return entry;
}
