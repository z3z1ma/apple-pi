import { createHash, randomUUID } from "node:crypto";
import { Type } from "typebox";
import { z } from "zod";
import type { NetworkAgent, NetworkDirectory, Peer, Visibility } from "./core/network.ts";
import { bareName } from "./core/trajectory-name.ts";
import type { Network, PeerConfig } from "./network-transport.ts";
import { RemoteRefusal } from "./network-rpc.ts";
import { outbox } from "./network-outbox.ts";
import {
  evidenceFields,
  evidenceQuery,
  fetchEvidence,
  prepareEvidence,
  recordNetworkMessage,
  serveEvidence,
} from "./network-evidence.ts";
import { networkScope } from "./network-mail-store.ts";
import { readTranscript } from "./network-mail-transcript.ts";
import type { Store, StoredEntry, Trajectory } from "./store.ts";
import { defineOperation, type Operation } from "./operations.ts";
import { peerDiscovery } from "./network-discovery.ts";
import { splitAddress, hostPattern, peerRoutes, type PeerRoutes } from "./peer-address.ts";
import { peerSend, type RemoteSend } from "./peer-send.ts";

interface Host {
  store: Store;
  network: () => Network;
  config: PeerConfig;
  installation: string;
  localSend: Operation;
  changed: () => void;
  deliver: (t: Trajectory) => Promise<void>;
}
const visibility = z.enum(["private", "read", "write"]);
const peerId = z.string().regex(/^[\w-]{1,64}$/);
const text = z
  .string()
  .max(16384)
  .refine((s) => s.trim().length > 0);
const key = z.string().regex(/^\S{1,128}$/);
const name = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\p{Cc}]+$/u);
const actor = z.strictObject({ id: z.uuid(), name });
const request = z.strictObject({
  kind: z.literal("send"),
  id: z.uuidv4(),
  target: z.uuid(),
  actor: actor.nullable(),
  message: text,
  request: z.boolean(),
  answers: z.uuidv4().optional(),
  wake: z.boolean(),
  ...evidenceFields,
});
type Mail = z.infer<typeof request>;
const postSchema = z.strictObject({ peer: peerId, id: z.uuid(), message: text, key });
const windowSchema = z.strictObject({
  kind: z.literal("transcript"),
  id: z.uuid(),
  after: z.int().min(-1).optional(),
  before: z.int().nonnegative().optional(),
});
const incoming = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("directory") }),
  windowSchema,
  evidenceQuery,
  request,
]);
const agentsSchema = z.array(
  z.object({
    id: z.uuid(),
    name,
    state: z.enum(["running", "idle"]),
    visibility,
    cwd: z.string().optional(),
    activeAt: z.iso.datetime().optional(),
    startedBy: z.uuid().optional(),
    lifted: z.boolean().optional(),
    held: z.boolean().optional(),
    focus: z.string().max(320).optional(),
    claim: z.object({ text: z.string().max(560), at: z.iso.datetime() }).optional(),
    written: z.int().optional(),
    needs: z.boolean().optional(),
    pinned: z.boolean().optional(),
    parent: z.uuid().optional(),
  }),
);
const entriesSchema = z
  .array(z.object({ seq: z.int(), entry: z.object({ type: z.string() }).passthrough() }).passthrough())
  .max(50);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identity = ({ id, owner, host, user }: Peer): Peer => ({ id, owner, host, user });
const binding = (p: Peer) => JSON.stringify(identity(p));
class Refused extends RemoteRefusal {}
const unavailable = "Agent unavailable or not shared for this action.";

function visibleOrigin(id: string | null, visible: Set<string>) {
  return id && visible.has(id) ? id : undefined;
}

function description({ claim: text, claimedAt: at }: { claim: string | null; claimedAt: string | null }) {
  return text && at ? { claim: { text, at } } : {};
}

function listing(store: Store, scope: string, owned: boolean): NetworkAgent[] {
  const records = store.network.agents(scope, owned);
  const visible = new Set(records.map((t) => t.id));
  const pins = owned ? store.agentPins([...visible]) : new Map<string, boolean>();
  const lifts = owned ? store.agentLifts([...visible]) : new Map<string, boolean>();
  const needs = new Set(
    owned
      ? [...store.humanRequests().map((r) => r.sender), ...store.elicitations.pending().map((e) => e.requester)]
      : [],
  );
  return records.map(({ id, name, state, visibility, parent_id, ...record }) => {
    const activeAt = owned ? record.activeAt : store.network.publicActivity(id);
    const parent = visibleOrigin(parent_id, visible);
    const agent = {
      id,
      name,
      state,
      visibility,
      ...(activeAt && { activeAt }),
      ...description(record),
      ...(parent && { parent }),
    };
    if (!owned) return agent;
    const { cwd, written, started_by, focus, held } = record;
    const startedBy = parent_id ? undefined : visibleOrigin(started_by, visible);
    return {
      ...agent,
      cwd,
      written,
      needs: needs.has(name),
      pinned: Boolean(pins.get(id)),
      ...(focus && { focus }),
      ...(held && { held: true }),
      ...(lifts.get(id) && { lifted: true }),
      ...(startedBy && { startedBy }),
    };
  });
}
function active(store: Store, id: string) {
  const t = store.trajectoryById(id);
  if (t && t.id !== "workspace" && !t.retired_at) return t;
  return;
}
function policy({ store, changed, config }: Host, scope: string) {
  const owns = (p: Peer) => p.owner === config.owner;
  function canRead(p: Peer, id: string) {
    return !!active(store, id) && (owns(p) || store.network.access(scope, id) !== "private");
  }
  function canWrite(p: Peer, id: string) {
    return !!active(store, id) && (owns(p) || store.network.access(scope, id) === "write");
  }
  function share(id: string, mode: Visibility) {
    if (!active(store, z.uuid().parse(id))) throw new Refused(unavailable);
    store.network.share(scope, id, visibility.parse(mode));
    changed();
  }
  return { owns, canRead, canWrite, share };
}

function attributed(from: Peer, mail: Mail, sender: string) {
  const role = mail.actor ? `network agent ${JSON.stringify(mail.actor.name)}` : "network collaborator";
  const header = `From: ${sender} (${role}, owner ${JSON.stringify(from.owner)}) · not local human authority · network message ${mail.id}`;
  const reply = mail.request ? `\nOne reply via send with answers=${JSON.stringify(mail.id)}, no to.` : "";
  const answer = mail.answers ? `\nAnswers network message ${mail.answers}` : "";
  return `${header}${reply}${answer}\n\n${mail.message}`;
}

function checkDisposition({ actor, request, answers }: Mail) {
  if ((request && answers) || (!actor && (request || answers))) throw new Refused("Invalid network request or answer.");
}

function ingress(host: Host, scope: string, access: ReturnType<typeof policy>) {
  const { store } = host;
  return (from: Peer, mail: Mail) => {
    const { id, target, actor, request, wake, answers } = mail;
    checkDisposition(mail);
    const peer = binding(from),
      hash = digest(mail);
    const prior = store.network.receipt(scope, peer, id);
    if (prior !== undefined) {
      if (prior !== hash) throw new Refused("Network message ID already used.");
      return { id };
    }
    const t = active(store, target);
    if (!t) throw new Refused(unavailable);
    if (!answers && !access.canWrite(from, target)) {
      if (access.canRead(from, target))
        throw new Refused(`Delivery unavailable: ${host.config.id}/${t.name} is readable but not writable.`);
      throw new Refused(unavailable);
    }
    const source = actor?.id ?? "human";
    const sender = `${from.id}/${source}`;
    store.transaction(() => {
      const fact = recordNetworkMessage(store, attributed(from, mail, sender), mail);
      if (answers && !store.network.answer(scope, peer, answers, source, target, fact.id))
        throw new Refused(unavailable);
      store.networkAttribute(fact.id, sender, answers);
      store.network.accept({ scope, peer, id, target, actor: source, request, digest: hash }, fact.id);
      if (wake) store.taskExecution.defer(target);
    });
    host.changed();
    // Durable acceptance precedes dispatch; even quiet mail can match a select.
    void host.deliver(t).catch(() => {});
    return { id };
  };
}

async function rpc(network: Network, to: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(15000);
  const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let json = "",
    size = 0;
  for await (const chunk of network.request(to, { kind: "mail", body }, stop)) {
    size += Buffer.byteLength(chunk);
    if (size > 17 * 1024 * 1024) throw new Error("Network response too large.");
    json += chunk;
  }
  return JSON.parse(json);
}

async function remoteAgents(network: Network, id: string, signal?: AbortSignal): Promise<NetworkAgent[]> {
  const result = agentsSchema.parse(await rpc(network, id, { kind: "directory" }, signal));
  // The response came from JSON; absent optional properties cannot contain undefined.
  return result as NetworkAgent[];
}
async function resolve(network: Network, peer: string, target: string, signal?: AbortSignal) {
  const name = bareName(target);
  if (z.uuid().safeParse(name).success) return name;
  const agents = await remoteAgents(network, peer, signal);
  const matches = agents.filter((a) => a.name.toLowerCase() === name.toLowerCase());
  if (matches.length !== 1)
    throw new Error(`Expected one visible agent named ${name} on ${peer}. Use peers and its exact UUID.`);
  return matches[0]!.id;
}

function outgoing({ store, network, config }: Host, scope: string) {
  const { dispatch, ...lifecycle } = outbox({ store, network, binding, rpc }, scope);
  const queue = store.network.delivery;
  async function route(input: RemoteSend, actor: string, signal?: AbortSignal) {
    if (input.answers) return queue.reply(scope, actor, input.answers, input.peer);
    const live = network()
      .peers()
      .find((p) => p.id === input.peer);
    const peer = live ? binding(live) : queue.known(scope, input.peer);
    if (!peer) throw new Error(`Peer ${input.peer} is not connected or known. Check peers.`);
    if (!live && !z.uuid().safeParse(bareName(input.target!)).success)
      throw new Error(`Peer ${input.peer} is offline. Use an exact agent UUID to queue mail.`);
    const target = await resolve(network(), input.peer, input.target!, signal);
    return { peer, target };
  }
  function enqueue(input: RemoteSend, id: string, target: string, peer: string) {
    const status = queue.receipt(scope, id)?.status;
    if (status && status !== "refused") return;
    const mail = request.parse({
      kind: "send",
      id,
      target,
      actor: input.actor,
      message: input.message,
      request: input.request,
      answers: input.answers,
      wake: input.wake,
      ...prepareEvidence(store, config, { ...input, id, target, binding: peer, scope }),
    });
    queue.enqueue(id, mail);
  }
  async function send(input: RemoteSend, signal?: AbortSignal) {
    key.parse(input.key);
    text.parse(input.message);
    const actor = input.actor?.id ?? "human";
    const hash = digest(input);
    const prior = () => store.network.reservation(scope, actor, input.key);
    const { peer, target } = prior() ?? (await route(input, actor, signal));
    signal?.throwIfAborted();
    const id = store.transaction(() => {
      // Pin once, including concurrent retries that resolved the same name.
      const old = prior();
      if (old && old.digest !== hash) throw new Error("Retry key already used. Retry unchanged or choose another id.");
      const row = old ?? { peer, target, id: randomUUID(), digest: hash };
      if (!old) store.network.reserve({ ...row, scope, actor, request: input.request }, input.key);
      enqueue(input, row.id, row.target, row.peer);
      return row.id;
    });
    queue.sweep(scope);
    return dispatch(id, signal);
  }
  function post(input: z.infer<typeof postSchema>) {
    const { peer, id, message, key } = postSchema.parse(input);
    return send({ peer, key, target: id, actor: null, message, request: false, answers: undefined, wake: true });
  }
  return { send, post, lifecycle };
}

export function createNetworkMail(host: Host) {
  const { store, network, config, installation } = host;
  const scope = networkScope(config, installation);
  store.setLocalPeer(config.id);
  store.network.activate(scope);
  const access = policy(host, scope);
  const accept = ingress(host, scope, access);
  const { send, post, lifecycle } = outgoing(host, scope);
  function handle(from: Peer, body: unknown) {
    const query = incoming.parse(body);
    switch (query.kind) {
      case "directory":
        return listing(store, scope, access.owns(from));
      case "send":
        return accept(from, query);
      case "evidence":
        try {
          return serveEvidence(store, config, scope, binding(from), query.ref);
        } catch {
          throw new Refused("Evidence unavailable. Check its revision and sharing, or ask for a snapshot.");
        }
      case "transcript": {
        if (!access.canRead(from, query.id)) throw new Refused(unavailable);
        return readTranscript(store, query.id, scope, access.owns(from), query.after, query.before);
      }
    }
  }
  async function receive(from: Peer, body: unknown) {
    try {
      return handle(from, body);
    } catch (error) {
      // The transport relays Error.message. Never return local paths, raw SQL
      // diagnostics, malformed request details or transcript text in failures.
      if (error instanceof Refused) throw error;
      throw new Refused("Network mail request failed.");
    }
  }
  async function directory(localOnly = false, hostId?: string): Promise<NetworkDirectory> {
    const net = network();
    const peers = await Promise.all(
      (localOnly ? [] : net.peers().filter((p) => !hostId || p.id === hostId)).map(async (p) => {
        const peer = identity(p);
        try {
          return { ...peer, online: true, agents: await remoteAgents(net, p.id, AbortSignal.timeout(3000)) };
        } catch {
          return { ...peer, online: false, agents: [] };
        }
      }),
    );
    return { self: identity(config), online: net.online(), agents: listing(store, scope, true), peers };
  }
  async function transcript(
    peer: string,
    id: string,
    after?: number,
    before?: number,
    signal?: AbortSignal,
  ): Promise<StoredEntry[]> {
    if (after !== undefined && before !== undefined) throw new Error("Choose after or before, not both.");
    const body = windowSchema.parse({ kind: "transcript", id, after, before });
    const result = peer === config.id ? await receive(config, body) : await rpc(network(), peer, body, signal);
    return entriesSchema.parse(result) as unknown as StoredEntry[];
  }
  const routes = peerRoutes(network, (user, machine) => store.network.delivery.aliases(scope, user, machine));
  const extra = tools(host, directory, transcript, scope, routes);
  return {
    ...lifecycle,
    routes,
    send: peerSend(host.localSend, send, config.id, routes),
    extra,
    receive,
    directory,
    share: access.share,
    canRead: access.canRead,
    canWrite: access.canWrite,
    transcript,
    post,
  };
}

type Transcript = (
  peer: string,
  id: string,
  after?: number,
  before?: number,
  signal?: AbortSignal,
) => Promise<StoredEntry[]>;
// A single system entry (tool definitions) can be larger than a model page.
// Preserve the conversation and cursor for every entry, not a prefix of the
// oldest blob. Only explicit JSON callers need canonical, unabridged entries.
function readable({ entry }: StoredEntry) {
  if (entry.type === "custom_message") return entry.content;
  if (entry.type !== "message") return entry.type;
  const m = entry.message;
  if (m.role === "assistant")
    return { role: m.role, content: m.content.filter((b) => b.type === "text" || b.type === "toolCall") };
  if (m.role === "toolResult") return { tool: m.toolName, content: m.content.filter((b) => b.type === "text") };
  return m.role === "user" ? m.content : m.role;
}
function transcriptPreview(entries: StoredEntry[]) {
  const lines = entries.map((row) => `${row.seq} ${row.source}: ${JSON.stringify(readable(row))}`);
  const limit = Math.floor(32000 / Math.max(lines.length, 1));
  const text = lines.map((line) => (line.length > limit ? line.slice(0, limit) + "…" : line)).join("\n");
  return `${text || "No entries."}\nConversation preview. For full entries POST to /api/ops/transcript with Accept: application/json.`;
}
function tools(
  { network, config, store, changed }: Host,
  directory: (localOnly?: boolean, hostId?: string) => Promise<NetworkDirectory>,
  transcript: Transcript,
  scope: string,
  routes: PeerRoutes,
) {
  const host = Type.String({ pattern: hostPattern });
  const agent = Type.String({ minLength: 1 });
  function readEvidence(ref: string, fullResult?: boolean, signal?: AbortSignal) {
    return fetchEvidence(
      store,
      ref,
      async (peer, body) => {
        if (peer === config.id) return serveEvidence(store, config, scope, binding(config), body.ref);
        return rpc(network(), peer, body, signal);
      },
      (rows) => {
        const entries = entriesSchema.parse(rows) as unknown as StoredEntry[];
        return { ...(fullResult && { entries }), text: transcriptPreview(entries) };
      },
    );
  }
  return [
    peerDiscovery(directory, routes, (id, text) => {
      const agent = active(store, id);
      if (!agent || agent.held) throw new Error("Only an active, unheld agent can edit its self-description.");
      const claim = store.network.describe(scope, id, text);
      changed();
      return claim;
    }),
    defineOperation({
      name: "transcript",
      description:
        "Read permitted history by agent name or address (50 entries; exclusive cursors), or fetch one exact evidence ref.",
      parameters: Type.Object(
        {
          host: Type.Optional(host),
          agent: Type.Optional(agent),
          ref: Type.Optional(Type.String({ minLength: 1 })),
          after: Type.Optional(Type.Integer({ minimum: -1 })),
          before: Type.Optional(Type.Integer({ minimum: 0 })),
        },
        { additionalProperties: false },
      ),
      async run(caller, { host: via, agent: value, ref, after, before }, signal) {
        if (ref !== undefined) {
          if ([via, value, before, after].some((field) => field !== undefined)) throw new Error("Use ref alone.");
          return readEvidence(routes.evidence(ref), caller.fullResult, signal);
        }
        if (!value) throw new Error("Supply an agent address or an evidence ref.");
        value = routes.agent(value);
        const { host: peer, agent } = splitAddress(value, via === undefined ? undefined : routes.host(via));
        const host = peer ?? config.id;
        const id = host === config.id ? store.record(value)?.id : await resolve(network(), host, agent, signal);
        if (!id) throw new Refused(unavailable);
        const entries = await transcript(host, id, after, before, signal);
        return { ...(caller.fullResult && { entries }), text: transcriptPreview(entries) };
      },
    }),
  ];
}
