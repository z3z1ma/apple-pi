import { createHash, randomUUID } from "node:crypto";
import { Type } from "typebox";
import { z } from "zod";
import type { NetworkAgent, NetworkDirectory, Peer, Visibility } from "./core/network.ts";
import { bareName } from "./core/trajectory-name.ts";
import type { Network, PeerConfig } from "./network-transport.ts";
import { networkScope } from "./network-mail-store.ts";
import { readTranscript } from "./network-mail-transcript.ts";
import type { Store, StoredEntry, Trajectory } from "./store.ts";
import { defineOperation, type Operation } from "./operations.ts";
import { peerDiscovery } from "./network-discovery.ts";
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
class Refused extends Error {}
const unavailable = "Agent unavailable or not shared for this action.";

function visibleOrigin(id: string | null, visible: Set<string>) {
  return id && visible.has(id) ? id : undefined;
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
  const reply = mail.request
    ? `\nOne reply via send with host=${JSON.stringify(from.id)} and answers=${JSON.stringify(mail.id)}, no to.`
    : "";
  const answer = mail.answers ? `\nAnswers network message ${mail.answers}` : "";
  return `${header}${reply}${answer}\n\n${mail.message}`;
}

function checkDisposition({ actor, request, answers }: Mail) {
  if ((request && answers) || (!actor && (request || answers))) throw new Refused("Invalid network request or answer.");
}

function ingress(host: Host, scope: string, canWrite: ReturnType<typeof policy>["canWrite"]) {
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
    if (!t || (!answers && !canWrite(from, target))) throw new Refused(unavailable);
    const source = actor?.id ?? "human";
    const sender = `${from.id}/${source}`;
    store.transaction(() => {
      const fact = store.addFact(target, attributed(from, mail, sender), { wake });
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

function destination(network: Network, id: string) {
  const peer = network.peers().find((p) => p.id === id);
  if (!peer) throw new Error(`Peer ${id} is not connected. Check peers or omit host for local operations.`);
  return peer;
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

function outgoing({ store, network }: Host, scope: string) {
  async function reserve(input: RemoteSend, peer: string, signal?: AbortSignal) {
    const { answers, key, request } = input;
    const actor = input.actor?.id ?? "human";
    const hash = digest(input);
    function prior() {
      const old = store.network.reservation(scope, actor, key);
      if (old && (old.digest !== hash || old.peer !== peer))
        throw new Error("Retry key already used. Retry unchanged or choose another id.");
      return old;
    }
    const existing = prior();
    if (existing) return existing;
    const target = answers
      ? store.network.replyTo(scope, peer, answers, actor)
      : await resolve(network(), input.peer, input.target!, signal);
    if (!target) throw new Error("Only the named responder can answer a network request on that host.");
    // Pin once, including concurrent retries that resolved the same name.
    const raced = prior();
    if (raced) return raced;
    const route = { scope, peer, target, actor, request, id: randomUUID(), digest: hash };
    store.network.reserve(route, key);
    return route;
  }
  async function send(input: RemoteSend, signal?: AbortSignal) {
    key.parse(input.key);
    text.parse(input.message);
    const peer = binding(destination(network(), input.peer));
    const { id, target } = await reserve(input, peer, signal);
    if (binding(destination(network(), input.peer)) !== peer) throw new Error("Peer identity changed.");
    const mail = request.parse({
      kind: "send",
      id,
      target,
      actor: input.actor,
      message: input.message,
      request: input.request,
      answers: input.answers,
      wake: input.wake,
    });
    const ack = await rpc(network(), input.peer, mail, signal);
    if (!z.object({ id: z.literal(id) }).safeParse(ack).success)
      throw new Error("Unconfirmed delivery. Retry with the same id.");
    return { id, text: `Accepted network message ${id} for ${input.peer}/${target}.` };
  }
  function post(input: z.infer<typeof postSchema>) {
    const { peer, id, message, key } = postSchema.parse(input);
    return send({ peer, key, target: id, actor: null, message, request: false, answers: undefined, wake: true });
  }
  return { send, post };
}

export function createNetworkMail(host: Host) {
  const { store, network, config, installation } = host;
  const scope = networkScope(config, installation);
  store.network.activate(scope);
  const access = policy(host, scope);
  const accept = ingress(host, scope, access.canWrite);
  const { send, post } = outgoing(host, scope);
  function handle(from: Peer, body: unknown) {
    const query = incoming.parse(body);
    switch (query.kind) {
      case "directory":
        return listing(store, scope, access.owns(from));
      case "send":
        return accept(from, query);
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
      throw new Error("Network mail request failed.");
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
  const extra = tools(host, directory, transcript);
  return {
    send: peerSend(host.localSend, send),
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
  { network, config, store }: Host,
  directory: (localOnly?: boolean, hostId?: string) => Promise<NetworkDirectory>,
  transcript: Transcript,
) {
  const host = Type.String({ pattern: "^[a-zA-Z0-9_-]{1,64}$" });
  const agent = Type.String({ minLength: 1 });
  return [
    peerDiscovery(directory),
    defineOperation({
      name: "transcript",
      description:
        "Read a visible agent’s canonical transcript by name or UUID, locally or with a host ID from peers. Latest 50 entries by default; page by exclusive sequence number. Other owners expose a public projection.",
      parameters: Type.Object(
        {
          host: Type.Optional(host),
          agent,
          after: Type.Optional(Type.Integer({ minimum: -1 })),
          before: Type.Optional(Type.Integer({ minimum: 0 })),
        },
        { additionalProperties: false },
      ),
      async run(caller, { host = config.id, agent, after, before }, signal) {
        const id = host === config.id ? store.record(agent)?.id : await resolve(network(), host, agent, signal);
        if (!id) throw new Refused(unavailable);
        const entries = await transcript(host, id, after, before, signal);
        return { ...(caller.fullResult && { entries }), text: transcriptPreview(entries) };
      },
    }),
  ];
}
