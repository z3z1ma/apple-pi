import { createHash } from "node:crypto";
import { bareName, isHumanName } from "./core/trajectory-name.ts";
import type { Result } from "./operations.ts";
import type { Store } from "./store.ts";

export interface Recipient {
  peer: string;
  target: string;
  request: boolean;
  binding?: string;
  match?: string;
}
interface Batch {
  store: Store;
  scope: string;
  self: string;
  actor: string;
  id: string;
  recipients: Recipient[];
  payload: unknown;
  resolve: (recipient: Recipient) => Promise<{ target: string; binding: string; match?: string }>;
  deliver: (recipient: Recipient, key: string) => Promise<Result>;
  signal: AbortSignal | undefined;
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// One effect per canonical recipient, with the responder taking precedence over a copy.
// Save each lookup independently so a retry need not resolve an already pinned name again.
function localTarget(store: Store, name: string) {
  const address = bareName(name);
  if (isHumanName(address)) return "human";
  if (address.startsWith("person:")) return address;
  return store.requireTrajectory(name).id;
}
async function pin(batch: Batch, key: string, slot: number, recipient: Recipient) {
  const { store, self, resolve } = batch;
  const pins = store.network.delivery;
  const prior = pins.pin(key, slot);
  const pinned =
    prior ??
    pins.pin(
      key,
      slot,
      JSON.stringify(
        recipient.peer === self ? { target: localTarget(store, recipient.target) } : await resolve(recipient),
      ),
    )!;
  return JSON.parse(pinned) as Pick<Recipient, "target" | "binding" | "match">;
}
function failure(error: unknown): Result {
  return { status: "failed", text: error instanceof Error ? error.message : String(error) };
}
async function deliver(batch: Batch, recipient: Recipient, key: string) {
  const { store, self, actor } = batch;
  try {
    if (recipient.peer === self) {
      const id = store.network.delivery.localReceipt(key, actor);
      if (id) return { id, status: "accepted", ref: `message:${id}`, text: `Message ${id} already accepted.` };
    }
    return await batch.deliver(recipient, key);
  } catch (error) {
    const row = store.network.reservation(batch.scope, actor, key);
    if (row) {
      const status = store.network.delivery.receipt(batch.scope, row.id)?.status;
      if (status === "refused") return { ...failure(error), status, id: row.id };
    }
    return failure(error);
  }
}
function disposition(results: Result[]) {
  const ok = results.filter((r) => r.status === "accepted" || r.status === "queued");
  if (!ok.length) return "failed";
  if (ok.length !== results.length) return "partial";
  return ok.some((r) => r.status === "queued") ? "queued" : "accepted";
}
function summary(id: string, receipts: Result[]) {
  const status = disposition(receipts);
  const lines = receipts.map((r) => `${r.to}${r.request ? " (request)" : ""}: ${r.status} ${r.id ?? ""} — ${r.text}`);
  return { id, status, receipts, text: `Batch ${id}: ${status}.\n${lines.join("\n")}` };
}
export async function fanout(batch: Batch) {
  const { scope, actor, id, store, recipients, payload, signal } = batch;
  const key = digest([scope, actor, id]);
  const hash = digest([recipients, payload]);
  if (store.network.delivery.pin(key, -1, hash) !== hash)
    throw new Error("Retry key already used. Retry unchanged or choose another id.");
  const seen = new Set<string>();
  const receipts: Result[] = [];
  // Resolve in bounded waves. Deduplicate in input order, not RPC completion
  // order, so the request always wins and snapshots have bounded concurrency.
  async function lookup(recipient: Recipient, slot: number) {
    try {
      return { ...recipient, ...(await pin(batch, key, slot, recipient)) };
    } catch (error) {
      return { ...recipient, error: failure(error) };
    }
  }
  for (let offset = 0; offset < recipients.length; offset += 4) {
    signal?.throwIfAborted();
    const group = recipients.slice(offset, offset + 4);
    const resolved = await Promise.all(group.map((recipient, i) => lookup(recipient, offset + i)));
    signal?.throwIfAborted();
    const pending = resolved.map(async (recipient) => {
      const { peer, target, request } = recipient;
      const to = `${peer}/${target}`;
      if ("error" in recipient) return { ...recipient.error, to, request };
      if (seen.has(to)) return;
      seen.add(to);
      const result = await deliver(batch, recipient, `multi:${digest([key, to])}`);
      return { ...result, to, request };
    });
    for (const receipt of await Promise.all(pending)) if (receipt) receipts.push(receipt);
  }
  return summary(id, receipts);
}
