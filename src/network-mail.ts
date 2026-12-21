import { parseOrbit } from "./core/network-orbit.ts";
import { networkOrbit } from "./network-orbit.ts";
import { liveRequest, liveSnapshot, type LiveRequest } from "./core/collaboration.ts";
import { collaboration } from "./network-collaboration.ts";
import { readable, writable, visibilityModes, type Audience } from "./core/network.ts";
import { createHash, randomUUID } from "node:crypto";
import { Type } from "typebox";
import { z } from "zod";
import type { NetworkAgent, NetworkDirectory, Peer, Visibility } from "./core/network.ts";
import { bareName, isNameWord } from "./core/trajectory-name.ts";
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
import { directoryPublisher, directorySubscriber } from "./network-directory-stream.ts";
import { applicationHealth, observeDirectory } from "./network-health.ts";
import { peerDiscovery, directoryQuery, filterDirectory, fold, type Directory } from "./network-discovery.ts";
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
const visibility = z.enum(visibilityModes);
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
  match: name.refine(isNameWord).optional(),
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
  z.strictObject({ kind: z.literal("directory"), filters: directoryQuery.optional() }),
  z.strictObject({ kind: z.literal("resolve"), name: name.refine(isNameWord) }),
  z.strictObject({ kind: z.literal("orbit"), id: z.uuid() }),
  liveRequest,
  windowSchema,
  evidenceQuery,
  request,
]);
const agentsSchema = z.array(
  z
    .object({
      id: z.uuid(),
      name,
      state: z.enum(["running", "idle"]),
      visibility,
      cwd: z.string().optional(),
      activeAt: z.iso.datetime().optional(),
      startedBy: z.uuid().optional(),
      detached: z.boolean().optional(),
      lifted: z.boolean().optional(), // Older directory responses.
      held: z.boolean().optional(),
      focus: z.string().max(320).optional(),
      claim: z.object({ text: z.string().max(560), at: z.iso.datetime() }).optional(),
      written: z.int().optional(),
      needs: z.boolean().optional(),
      pinned: z.boolean().optional(),
      parent: z.uuid().optional(),
    })
    .transform(({ lifted, ...agent }) =>
      lifted && agent.detached === undefined ? { ...agent, detached: true } : agent,
    ),
);
const entriesSchema = z
  .array(z.object({ seq: z.int(), entry: z.object({ type: z.string() }).passthrough() }).passthrough())
  .max(50);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identity = ({ id, owner, host, user }: Peer): Peer => ({ id, owner, host, user });
const binding = (p: Peer) => JSON.stringify(identity(p));
class Refused extends RemoteRefusal {}
const unavailable = "Agent unavailable or not shared for this action.";

function visibleOrigin(id: string | null, visible: Set<string>, detached?: boolean) {
  return !detached && id && visible.has(id) ? id : undefined;
}

function description({ claim: text, claimedAt: at }: { claim: string | null; claimedAt: string | null }) {
  return text && at ? { claim: { text, at } } : {};
}

function activity(store: Store, id: string, visibility: Visibility, owned: boolean, at: string | null) {
  const activeAt = owned ? at : readable(visibility) && store.network.publicActivity(id);
  return activeAt ? { activeAt } : {};
}
// Exact discovery only needs one row and its potential visible origin. Keep
// both under the ordinary visibility query so hidden parents stay hidden.
function shortlist(store: Store, filters?: z.infer<typeof directoryQuery>) {
  if (!filters || (!filters.exact && !z.regexes.uuid().test(filters.term))) return;
  if (!isNameWord(filters.term)) return [];
  const t = store.trajectory(filters.term);
  if (!t) return [];
  const origin = t.parent_id ?? t.started_by;
  return origin ? [t.id, origin] : [t.id];
}
function listing(
  store: Store,
  scope: string,
  owned: boolean,
  peer?: Peer,
  filters?: z.infer<typeof directoryQuery>,
): NetworkAgent[] {
  const compact = filters?.compact;
  const records = store.network.agents(scope, owned, peer, compact, shortlist(store, filters));
  const detailed = owned && !compact;
  const visible = new Set(records.map((t) => t.id));
  const endpoints = owned ? visible : new Set(records.filter((t) => readable(t.visibility)).map((t) => t.id));
  const pins = detailed ? store.agentPins([...visible]) : new Map<string, boolean>();
  const detachments = store.agentDetachments([...visible]);
  const needs = new Set(
    detailed
      ? [...store.humanRequests().map((r) => r.sender), ...store.elicitations.pending().map((e) => e.requester)]
      : [],
  );
  return records.map(({ id, name, state, visibility, parent_id, ...record }) => {
    const origin = visibleOrigin(parent_id ?? record.started_by, endpoints, detachments.get(id));
    const lineage = origin && endpoints.has(id) ? (parent_id ? { parent: origin } : { startedBy: origin }) : {};
    const agent = {
      id,
      name,
      state,
      visibility,
      ...activity(store, id, visibility, owned, record.activeAt),
      ...description(record),
      ...lineage,
    };
    if (!owned) return agent;
    const { cwd, written, focus, held } = record;
    return {
      ...agent,
      cwd,
      ...(detailed && { written, needs: needs.has(name), pinned: Boolean(pins.get(id)) }),
      ...(focus && { focus }),
      ...(held && { held: true }),
      ...(detachments.get(id) && { detached: true }),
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
    return !!active(store, id) && (owns(p) || readable(store.network.access(scope, id, p)));
  }
  function canWrite(p: Peer, id: string) {
    return !!active(store, id) && !store.isSupervisor(id) && (owns(p) || writable(store.network.access(scope, id, p)));
  }
  function share(id: string, mode: Visibility | "default", audience?: Audience) {
    if (!active(store, z.uuid().parse(id))) throw new Refused(unavailable);
    if (mode === "default" && !audience) throw new Refused("Specify a peer or owner to remove an override.");
    store.network.share(scope, id, mode === "default" ? mode : visibility.parse(mode), audience);
    changed();
  }
  return { owns, canRead, canWrite, share };
}

function attributed(from: Peer, mail: Mail, sender: string, shared: boolean) {
  const role = mail.actor ? `network agent ${JSON.stringify(mail.actor.name)}` : "network collaborator";
  const header = `From: ${sender} (${role}${shared ? " · jointly edited draft, submitted by this collaborator" : ""}, owner ${JSON.stringify(from.owner)}) · not local human authority · network message ${mail.id}`;
  const reply = mail.request ? `\nOne reply via send with answers=${JSON.stringify(mail.id)}, no to.` : "";
  const answer = mail.answers ? `\nAnswers network message ${mail.answers}` : "";
  return `${header}${reply}${answer}\n\n${mail.message}`;
}

function checkDisposition({ actor, request, answers }: Mail) {
  if ((request && answers) || (!actor && (request || answers))) throw new Refused("Invalid network request or answer.");
}

function recipient(store: Store, { target, match }: Mail) {
  const t = active(store, target);
  if (!t || store.isSupervisor(target) || (match && fold(t.name) !== fold(match))) throw new Refused(unavailable);
  return t;
}

function ingress(host: Host, scope: string, access: ReturnType<typeof policy>) {
  const { store } = host;
  return (from: Peer, mail: Mail, shared = false) => {
    const { id, target, actor, request, wake, answers } = mail;
    checkDisposition(mail);
    const peer = binding(from),
      hash = digest(mail);
    const prior = store.network.receipt(scope, peer, id);
    if (prior !== undefined) {
      if (prior !== hash) throw new Refused("Network message ID already used.");
      return { id };
    }
    const t = recipient(store, mail);
    if (!answers && !access.canWrite(from, target)) {
      if (access.canRead(from, target))
        throw new Refused(`Delivery unavailable: ${host.config.id}/${t.name} is readable but not writable.`);
      throw new Refused(unavailable);
    }
    const source = actor?.id ?? "human";
    const sender = `${from.id}/${source}`;
    store.transaction(() => {
      const fact = recordNetworkMessage(store, attributed(from, mail, sender, shared), mail);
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

// Older hosts understand only the unfiltered directory and explicitly reject
// new queries. Never turn a timeout, malformed reply or a miss into a retry.
async function lookup(net: Network, peer: string, body: unknown, signal?: AbortSignal) {
  try {
    return await rpc(net, peer, body, signal);
  } catch (error) {
    if (!(error instanceof RemoteRefusal) || error.message !== "Network mail request failed.") throw error;
    return rpc(net, peer, { kind: "directory" }, signal);
  }
}
const pageSchema = z.object({ count: z.int().nonnegative(), agents: agentsSchema });
async function remoteAgents(
  net: Network,
  peer: Peer,
  filters: z.infer<typeof directoryQuery> | undefined,
  signal: AbortSignal,
) {
  const mine = peer.owner === net.self.owner;
  // Never send private paths or task titles outside the owner's machines.
  if (!mine && (filters?.cwd || filters?.focus)) return { agents: [], count: 0 };
  const body = { kind: "directory", filters };
  const data = await observeDirectory(peer, async () => {
    const result = filters ? await lookup(net, peer.id, body, signal) : await rpc(net, peer.id, body, signal);
    if (Array.isArray(result)) return { agents: agentsSchema.parse(result) };
    const page = pageSchema.parse(result);
    if (
      !filters ||
      page.agents.length !== Math.min(filters.limit ?? Infinity, Math.max(0, page.count - filters.offset))
    )
      throw new Error("Invalid directory page.");
    return page;
  });
  return data as { agents: NetworkAgent[]; count?: number };
}
export async function resolve(network: Network, peer: string, target: string, signal?: AbortSignal) {
  const name = bareName(target);
  if (z.uuid().safeParse(name).success) return name.toLowerCase();
  const result = await lookup(network, peer, { kind: "resolve", name }, signal);
  if (Array.isArray(result)) {
    const matches = agentsSchema.parse(result).filter((a) => a.name.toLowerCase() === name.toLowerCase());
    if (matches.length === 1) return matches[0]!.id;
  } else if (result !== null) return z.uuid().parse(result);
  throw new Error(`Expected one visible agent named ${name} on ${peer}. Use peers and its exact UUID.`);
}

function connected(net: Network, peer: Peer) {
  if (net.peer) return net.peer(peer.id) === peer;
  const current = net.peers().find((p) => p.id === peer.id);
  return !!current && binding(current) === binding(peer);
}
type Subscriber = ReturnType<typeof directorySubscriber>;
function projected(
  snapshot: NonNullable<ReturnType<Subscriber["get"]>>,
  mine: boolean,
  filters?: z.infer<typeof directoryQuery>,
) {
  if (!filters) return snapshot;
  const page = filterDirectory(snapshot.agents, mine, filters);
  const agents = filters.compact
    ? page.agents.map(({ written: _written, needs: _needs, pinned: _pinned, ...rest }) => rest)
    : page.agents;
  return { ...page, agents, projection: snapshot.projection };
}
async function scanPeers(
  net: Network,
  peers: Peer[],
  subscriber: Subscriber,
  filters?: z.infer<typeof directoryQuery>,
  signal?: AbortSignal,
) {
  const deadline = AbortSignal.timeout(3000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  async function scan(p: Peer) {
    const peer = identity(p);
    try {
      stop.throwIfAborted();
      if (!connected(net, p)) throw new Error("Peer changed during discovery.");
      const snapshot = subscriber.get(p);
      const rows = snapshot
        ? await observeDirectory(p, async () => projected(snapshot, p.owner === net.self.owner, filters), "projection")
        : await remoteAgents(net, p, filters, stop);
      if (!connected(net, p)) throw new Error("Peer changed during discovery.");
      return { ...peer, online: true, ...(!filters && { application: applicationHealth(p) }), ...rows };
    } catch {
      signal?.throwIfAborted();
      const online = connected(net, p);
      return {
        ...peer,
        online,
        available: false,
        ...(!filters && online && { application: applicationHealth(p) }),
        agents: [],
      };
    }
  }
  const rows: Awaited<ReturnType<typeof scan>>[] = [];
  let index = 0;
  async function worker() {
    while (index < peers.length) {
      const i = index++;
      rows[i] = await scan(peers[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, peers.length) }, worker));
  // Slow peers must not hold an old session's result open across a reconnect
  // or revocation. Never label a replacement connection offline.
  return rows.flatMap((row, i) => {
    const peer = peers[i]!;
    if (!connected(net, peer)) {
      const current = net.peer?.(peer.id);
      return current ? [{ ...identity(current), online: true, available: false as const, agents: [] }] : [];
    }
    const latest = subscriber.get(peer);
    if (latest && (!("projection" in row) || row.projection !== latest.projection))
      return [
        {
          ...identity(peer),
          online: true,
          ...(!filters && { application: applicationHealth(peer) }),
          ...projected(latest, peer.owner === net.self.owner, filters),
        },
      ];
    if (!latest && "projection" in row)
      return [{ ...identity(peer), online: true, available: false as const, agents: [] }];
    return [row];
  });
}

// A projected name is only a routing hint. The receiver must still find this
// active UUID under this name and authorize the action at acceptance time.
function hint(subscriber: Subscriber, peer: Peer, target: string) {
  const match = bareName(target);
  if (!isNameWord(match) || z.regexes.uuid().test(match)) return;
  const snapshot = subscriber.get(peer);
  if (!snapshot) return;
  const key = fold(match);
  const found = snapshot.agents.filter((a) => fold(a.name) === key);
  if (found.length === 1) return { target: found[0]!.id, match };
  return;
}

function outgoing({ store, network, config, changed }: Host, scope: string, subscriber: Subscriber) {
  const { dispatch, ...lifecycle } = outbox({ store, network, binding, rpc, changed }, scope);
  const queue = store.network.delivery;
  async function resolveTarget(host: string, name: string, signal?: AbortSignal) {
    const live = network()
      .peers()
      .find((p) => p.id === host);
    const peer = live ? binding(live) : queue.known(scope, host);
    if (!peer) throw new Error(`Peer ${host} is not connected or known. Check peers.`);
    if (!live && !z.uuid().safeParse(bareName(name)).success)
      throw new Error(`Peer ${host} is offline. Use an exact agent UUID to queue mail.`);
    const cached = live && hint(subscriber, live, name);
    if (cached) return { binding: peer, ...cached };
    const target = await resolve(network(), host, name, signal);
    return { binding: peer, target };
  }
  async function route(
    input: RemoteSend,
    actor: string,
    signal?: AbortSignal,
  ): Promise<{ target: string; peer: string; match?: string | undefined }> {
    if (input.answers) return queue.reply(scope, actor, input.answers, input.peer);
    if (input.binding) return { peer: input.binding, target: input.target!, match: input.match };
    const { binding: peer, ...resolved } = await resolveTarget(input.peer, input.target!, signal);
    return { peer, ...resolved };
  }
  function enqueue(input: RemoteSend, id: string, target: string, peer: string, match?: string) {
    const status = queue.receipt(scope, id)?.status;
    if (status && status !== "refused") return;
    const mail = request.parse({
      kind: "send",
      id,
      target,
      // A refused payload may be rebuilt on explicit retry. Keep the name
      // precondition with the immutable reservation, not only in queued bytes.
      match: match || status ? queue.pin(`match:${id}`, 0, match) : undefined,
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
    if (input.request && store.isSupervisor(actor)) throw new Error("Supervisor cannot receive network replies.");
    const hash = digest(input);
    const prior = () => store.network.reservation(scope, actor, input.key);
    const resolved = prior() ?? (await route(input, actor, signal));
    const { peer, target } = resolved;
    signal?.throwIfAborted();
    const id = store.transaction(() => {
      // Pin once, including concurrent retries that resolved the same name.
      const old = prior();
      if (old && old.digest !== hash) throw new Error("Retry key already used. Retry unchanged or choose another id.");
      const row = old ?? { peer, target, id: randomUUID(), digest: hash };
      if (!old) store.network.reserve({ ...row, scope, actor, request: input.request }, input.key);
      enqueue(input, row.id, row.target, row.peer, !old && "match" in resolved ? resolved.match : undefined);
      return row.id;
    });
    queue.sweep(scope);
    changed();
    return dispatch(id, signal);
  }
  function post(input: z.infer<typeof postSchema>) {
    const { peer, id, message, key } = postSchema.parse(input);
    return send({ peer, key, target: id, actor: null, message, request: false, answers: undefined, wake: true });
  }
  return { send, post, lifecycle, resolveTarget };
}

// Never publish local receipts to peers. Match the entire authenticated peer
// binding, then recheck both ends against this exact browser directory.
function browserContacts(data: NetworkDirectory, store: Store, scope: string) {
  const local = new Set(data.agents.map((a) => a.id));
  const remote = new Map<string, Map<string, string>>();
  for (const p of data.peers) {
    if (!p.online || p.available === false) continue;
    const allowed = p.agents.filter((a) => p.owner === data.self.owner || readable(a.visibility));
    remote.set(binding(p), new Map(allowed.map((a) => [a.id, `${p.id}/${a.id}`])));
  }
  if (!data.online || !remote.size || !local.size) return [];
  const since = Date.now() - 600_000;
  return store.network.delivery.recent(scope).flatMap(({ peer, actor, target, at, inbound }) => {
    const address = remote.get(peer)?.get(inbound ? actor : target);
    if (!address || at < since || !local.has(inbound ? target : actor)) return [];
    return [{ sender: inbound ? address : actor, recipient: inbound ? target : address, at }];
  });
}

export function createNetworkMail(host: Host) {
  const { store, network, config, installation } = host;
  const scope = networkScope(config, installation);
  store.network.activate(scope);
  const access = policy(host, scope);
  const accept = ingress(host, scope, access);
  const views = networkOrbit(store, scope, access);
  const live = collaboration({
    orbitVisible: views.visible,
    ...access,
    visible: store.network.publicSequence,
    send(from, target, message) {
      accept(
        from,
        request.parse({ kind: "send", id: randomUUID(), target, actor: null, message, request: false, wake: true }),
        true,
      );
    },
  });
  const subscriber = directorySubscriber(network, (rows) => agentsSchema.parse(rows) as NetworkAgent[]);
  const publisher = directoryPublisher((from) => listing(store, scope, access.owns(from), from));
  const { send, post, lifecycle, resolveTarget } = outgoing(host, scope, subscriber);
  function visibleId(from: Peer, name: string) {
    const agent = store.trajectory(name);
    if (
      !agent ||
      store.isSupervisor(agent.id) ||
      (!access.owns(from) && store.network.access(scope, agent.id, from) === "private")
    )
      return null;
    return agent.id;
  }
  function readOrbit(from: Peer, id: string) {
    const result = views.read(from, id);
    if (!result) throw new Refused(unavailable);
    return result;
  }
  function readWindow(from: Peer, query: z.infer<typeof windowSchema>) {
    if (!access.canRead(from, query.id)) throw new Refused(unavailable);
    return readTranscript(store, query.id, scope, access.owns(from), query.after, query.before, from);
  }
  function handle(from: Peer, body: unknown) {
    const query = incoming.parse(body);
    switch (query.kind) {
      case "orbit":
        return readOrbit(from, query.id);
      case "live":
        return live.exchange(from, query);
      case "directory": {
        const owned = access.owns(from);
        const agents = listing(store, scope, owned, from, query.filters);
        return query.filters ? filterDirectory(agents, owned, query.filters) : agents;
      }
      case "resolve":
        return visibleId(from, query.name);
      case "send":
        return accept(from, query);
      case "evidence":
        try {
          return serveEvidence(store, config, scope, binding(from), query.ref);
        } catch {
          throw new Refused("Evidence unavailable. Check its revision and sharing, or ask for a snapshot.");
        }
      case "transcript":
        return readWindow(from, query);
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
  function includeOffline(peers: Awaited<ReturnType<typeof scanPeers>>, hostId?: string) {
    const seen = new Set(peers.map((p) => p.id));
    for (const record of store.network.delivery.remembered(scope, hostId)) {
      const peer = identity(JSON.parse(record) as Peer);
      if (!seen.has(peer.id)) peers.push({ ...peer, online: false, available: false, agents: [] });
    }
  }
  const directory: Directory = async (localOnly = false, hostId, filters, signal) => {
    signal?.throwIfAborted();
    const net = network();
    const targets = localOnly ? [] : net.peers().filter((p) => !hostId || p.id === hostId);
    const peers = await scanPeers(net, targets, subscriber, filters, signal);
    signal?.throwIfAborted();
    if (filters && !localOnly && net.online()) includeOffline(peers, hostId);
    const agents = hostId && hostId !== config.id ? [] : listing(store, scope, true, undefined, filters);
    return { self: identity(config), online: net.online(), agents, peers };
  };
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
  async function orbit(peer: string, id: string) {
    const body = { kind: "orbit", id };
    if (peer === config.id) return parseOrbit(await receive(config, body), id);
    const net = network();
    const session = net.peers().find((p) => p.id === peer);
    if (!session) throw new Refused(unavailable);
    const result = await rpc(net, peer, body, AbortSignal.timeout(5000));
    if (!connected(net, session)) throw new Refused(unavailable);
    return parseOrbit(result, id);
  }
  async function collaborate(peer: Peer | null, body: LiveRequest) {
    if (!peer) return receive(config, body);
    const net = network();
    const session = net.peer?.(peer.id);
    if (!session || binding(session) !== binding(peer)) throw new Refused(unavailable);
    const result = await rpc(net, peer.id, body, AbortSignal.timeout(5000));
    if (!connected(net, session)) throw new Refused(unavailable);
    return liveSnapshot.nullable().parse(result);
  }
  const routes = peerRoutes(network, (user, machine) => store.network.delivery.aliases(scope, user, machine));
  store.setLocalPeer(config.id, routes.agent);
  const extra = tools(host, directory, transcript, scope, routes, (peer, name, signal) => {
    const net = network();
    const session = net.peer?.(peer);
    const cached = session && hint(subscriber, session, name);
    return cached ? Promise.resolve(cached.target) : resolve(net, peer, name, signal);
  });
  return {
    ...lifecycle,
    orbit,
    collaborate,
    closeCollaboration: live.close,
    routes,
    send: peerSend(host.localSend, { send, resolve: resolveTarget }, config.id, routes, store, scope),
    extra,
    receive,
    directory,
    async browserDirectory(localOnly = false) {
      const data = await directory(localOnly);
      const contacts = browserContacts(data, store, scope);
      return contacts.length ? { ...data, contacts } : data;
    },
    subscriber,
    publisher,
    share(...args: Parameters<typeof access.share>) {
      access.share(...args);
      views.reset(args[0]);
      live.reset(args[0]);
      publisher.flush();
    },
    sharing: () => ({
      peers: network()
        .peers()
        .filter((p) => !access.owns(p))
        .map(identity),
      rules: store.network.exceptions(scope),
    }),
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
function previewEntry({ entry }: StoredEntry) {
  if (entry.type === "custom_message") return entry.content;
  if (entry.type !== "message") return entry.type;
  const m = entry.message;
  if (m.role === "assistant")
    return { role: m.role, content: m.content.filter((b) => b.type === "text" || b.type === "toolCall") };
  if (m.role === "toolResult") return { tool: m.toolName, content: m.content.filter((b) => b.type === "text") };
  return m.role === "user" ? m.content : m.role;
}
function transcriptPreview(entries: StoredEntry[]) {
  const lines = entries.map((row) => `${row.seq} ${row.source}: ${JSON.stringify(previewEntry(row))}`);
  const limit = Math.floor(32000 / Math.max(lines.length, 1));
  const text = lines.map((line) => (line.length > limit ? line.slice(0, limit) + "…" : line)).join("\n");
  return `${text || "No entries."}\nConversation preview. For full entries POST to /api/tools/transcript with Accept: application/json.`;
}
function transcriptPage(address: string, entries: StoredEntry[]) {
  return { address, entries, before: entries[0]?.seq, after: entries.at(-1)?.seq };
}
function tools(
  { network, config, store, changed }: Pick<Host, "network" | "store" | "changed"> & { config: Peer },
  directory: Directory,
  transcript: Transcript,
  scope: string,
  routes: PeerRoutes,
  remoteId: (host: string, name: string, signal?: AbortSignal) => Promise<string>,
) {
  const host = Type.String({ pattern: hostPattern });
  const agent = Type.String({ minLength: 1 });
  function readEvidence(ref: string, fullResult?: boolean, signal?: AbortSignal) {
    return fetchEvidence(
      store,
      config.id,
      ref,
      (peer, name) => remoteId(peer, name, signal),
      async (peer, body) => {
        if (peer === config.id) return serveEvidence(store, config, scope, null, body.ref);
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
        const id = host === config.id ? store.record(value)?.id : await remoteId(host, agent, signal);
        if (!id) throw new Refused(unavailable);
        const entries = await transcript(host, id, after, before, signal);
        return {
          ...(caller.fullResult && transcriptPage(`${host}/${id}`, entries)),
          text: transcriptPreview(entries),
        };
      },
    }),
  ];
}

// A network of one has the same directory, transcript limits and evidence rules.
// Do not start transport, activate grants or drain a previous network's outbox.
export function standaloneTools(store: Store, config: Peer, changed: () => void, routes: PeerRoutes) {
  const scope = "standalone";
  store.setLocalPeer(config.id, routes.agent);
  function network(): never {
    throw new Error("Remote addresses require a network peer.");
  }
  const directory: Directory = async (_, hostId, filters, signal) => {
    signal?.throwIfAborted();
    const agents = hostId && hostId !== config.id ? [] : listing(store, scope, true, undefined, filters);
    return { self: config, online: true, peers: [], agents };
  };
  const transcript: Transcript = async (peer, id, after, before) => {
    if (peer !== config.id || !active(store, id)) throw new Refused(unavailable);
    if (after !== undefined && before !== undefined) throw new Error("Choose after or before, not both.");
    return readTranscript(store, id, scope, true, after, before);
  };
  return tools({ network, config, store, changed }, directory, transcript, scope, routes, network);
}
