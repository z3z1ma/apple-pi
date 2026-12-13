import { Type } from "typebox";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import { descriptionOf, type scriptOperation } from "./extension-script.ts";
import type { createExtensions } from "./extensions.ts";
import { madeName } from "./instruments/catalog.ts";
import type { Network } from "./network-transport.ts";
import { defineOperation, type Operation } from "./operations.ts";
import { hostPattern, type PeerRoutes } from "./peer-address.ts";
import type { ExtensionFile, Store } from "./store.ts";

const digest = /^sha256:[a-f0-9]{64}$/;
const pin = { name: z.string().regex(madeName), revision: z.string().regex(digest) };
const listing = z.array(z.strictObject({ ...pin, description: z.string().max(4096) }));
const discover = z.strictObject({ word: z.string().max(1024) });
const call = z.strictObject({
  ...pin,
  actor: z.union([z.uuid(), z.literal("workspace"), z.null()]),
  // The transport has already decoded JSON. Preserve it verbatim, including arrays and null.
  params: z.unknown().refine((value) => value !== undefined),
});
const unavailable = "Published operation unavailable. Check discovery, revision and grants.";
const duration = 60_000;

function grant(store: Store, network: Network, file: ExtensionFile, audience: string, id?: string) {
  const target = network.peers().find((p) => p.id === id);
  if (id && !target) throw new Error("Publish to an online peer.");
  if (!live(store, file) || descriptionOf(file.path, file.revision) === undefined) throw new Error(unavailable);
  store.network.grants.publish(file, audience, target);
}

function control(store: Store, network: () => Network, routes: PeerRoutes) {
  return defineOperation({
    name: "publish_operation",
    description:
      "Human owner only. Grant discovery and invocation of one custom operation revision to a peer or owner. Set revoke to withdraw that grant.",
    parameters: Type.Object(
      {
        name: Type.String({ pattern: madeName.source }),
        revision: Type.String({ pattern: digest.source }),
        peer: Type.Optional(Type.String({ pattern: hostPattern })),
        owner: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
        revoke: Type.Optional(Type.Boolean()),
      },
      { additionalProperties: false },
    ),
    run({ trajectory }, { name, revision, peer, owner, revoke }) {
      if (trajectory) throw new Error("Only the human owner may publish an operation.");
      if ((peer === undefined) === (owner === undefined)) throw new Error("Specify one peer or owner.");
      const file = store
        .extensionFiles()
        .find((f) => f.kind === "operation" && f.name === name && f.state === "live" && f.revision === revision);
      if (!file) throw new Error(unavailable);
      const id = peer === undefined ? undefined : routes.host(peer);
      const audience = id ? `peer:${id}` : `owner:${owner}`;
      if (revoke) store.network.grants.revoke(file, audience);
      else grant(store, network(), file, audience, id);
      return {
        name,
        revision,
        audience,
        text: `${revoke ? "Revoked" : "Published"} ${name}@${revision} for ${audience}.`,
      };
    },
  });
}

function live(store: Store, file: ExtensionFile) {
  const owner = file.owner_id && store.trajectoryById(file.owner_id);
  return owner && !owner.held && !owner.retired_at && file.state === "live" && file.kind === "operation";
}

function available(store: Store, from: Peer) {
  const grants = store.network.grants.allowed(from);
  return store.extensionFiles().filter((f) => grants.get(f.id) === f.revision && live(store, f));
}

function descriptions(files: ExtensionFile[], word: string) {
  return files.flatMap(({ name, path, revision }) => {
    const description = descriptionOf(path, revision)?.slice(0, 4096);
    if (description === undefined || !`${name}\n${description}`.toLowerCase().includes(word.toLowerCase())) return [];
    return [{ name, revision, description }];
  });
}

// Inbound data can only select an explicitly granted executable. It never goes
// through host.call (which would confer local human authority). Keep remote
// attribution in the local audit record, and return stdout alone, never stderr,
// local record handles, owner names, or filesystem diagnostics.
async function execute(
  store: Store,
  operation: ReturnType<typeof scriptOperation>,
  from: Peer,
  input: z.infer<typeof call>,
  signal: AbortSignal,
) {
  const { name, params } = input;
  const callId = store.addScriptCall(null, `${from.id}/${name}`, { from, ...input }, -1);
  const position = () => ({ seq: -1, entryId: null, callId });
  try {
    const result = await operation.run({ trajectory: null, cwd: "", position }, params, signal);
    store.endScriptCall(callId, result.text, false, result);
    return { text: result.text };
  } catch (error) {
    store.endScriptCall(callId, (error as Error).message, true);
    throw new Error("Published operation failed.");
  }
}

async function rpc(net: Network, id: string, body: unknown, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(duration + 5000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let reply = "";
  for await (const chunk of net.request(id, { kind: "operations", body }, stop)) {
    reply += chunk;
    if (reply.length > 8 * 1024 * 1024) throw new Error("Published operation response too large.");
  }
  return JSON.parse(reply) as unknown;
}

export function networkOperations(
  store: Store,
  network: () => Network,
  extensions: () => ReturnType<typeof createExtensions>,
  routes: PeerRoutes,
) {
  const active = new Map<string, number>();
  async function receive(from: Peer, body: unknown, signal: AbortSignal) {
    signal.throwIfAborted();
    const files = available(store, from);
    const search = discover.safeParse(body);
    if (search.success) return descriptions(files, search.data.word);
    const request = call.safeParse(body);
    if (!request.success) throw new Error(unavailable);
    const { name, revision, actor } = request.data;
    if (!files.some((f) => f.name === name && f.revision === revision)) throw new Error(unavailable);
    const operation = extensions().operation(name, revision, `${from.id}/${actor ?? "human"}`);
    if (!operation) throw new Error(unavailable);
    const count = active.get(from.id) ?? 0;
    if (count >= 4) throw new Error("Published operation busy.");
    active.set(from.id, count + 1);
    try {
      const stop = AbortSignal.any([signal, AbortSignal.timeout(duration)]);
      return await execute(store, operation, from, request.data, stop);
    } finally {
      active.set(from.id, active.get(from.id)! - 1);
    }
  }
  return {
    controls: [control(store, network, routes)],
    receive,
    async discover(target: string, word: string, signal?: AbortSignal) {
      const host = routes.host(target);
      const files = listing.parse(await rpc(network(), host, { word }, signal));
      const operations = files.map((file) => ({ ...file, parameters: {} }));
      const text = files.map((f) => `${host}/${f.name}?revision=${f.revision}\n  ${f.description}`).join("\n");
      return { host, text, operations };
    },
    operation(target: string, name: string, revision: string): Operation {
      const host = routes.host(target);
      if (!madeName.test(name) || !digest.test(revision))
        throw new Error("Expected a custom operation name and ?revision=sha256:<hex>.");
      return defineOperation({
        name: `${host}/${name}`,
        description: "Published operation",
        parameters: Type.Object({}),
        async run({ trajectory }, params, signal) {
          const body = { name, revision, params, actor: trajectory?.id ?? null };
          const { text } = z.strictObject({ text: z.string() }).parse(await rpc(network(), host, body, signal));
          return { host, name, revision, text };
        },
      });
    },
  };
}
