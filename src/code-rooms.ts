import { randomUUID } from "node:crypto";
import { z } from "zod";
import { directoryIdentity } from "./base-directory.ts";
import { codeRoomAgents } from "./code-room-agents.ts";
import { CodeSession, samePeer } from "./code-room-session.ts";
import { trackedCodebaseFiles } from "./codebase-files.ts";
import {
  roomInviteLimit,
  roomBrowse,
  roomMessage,
  roomPost,
  type RoomPost,
  roomCatalog,
  roomSync,
  roomView,
  type RoomSync,
  type RoomEntry,
} from "./core/code-room.ts";
import type { Peer } from "./core/network.ts";
import { peerIdentity, publicPeer } from "./network-link.ts";
import { RemoteRefusal, type Network } from "./network-rpc.ts";
import { refuse } from "./server-http.ts";
import type { Store } from "./store.ts";

const peer = z.strictObject(peerIdentity);
const path = z.string().min(1).max(4096);
const id = z.uuid();
const file = z.strictObject({ root: path, path, revision: z.string().max(100), identity: z.string().max(256) });
const leave = z.strictObject({ type: z.literal("leave"), id, tab: id, access: id.optional() });
const browse = leave.extend({ type: z.literal("browse"), ...roomBrowse.shape });
const repository = z.boolean().optional();
const incoming = z.discriminatedUnion("type", [
  roomSync,
  roomPost,
  leave,
  browse,
  z.strictObject({
    type: z.literal("offer"),
    id,
    access: id,
    title: path,
    repository,
    chat: z.literal(true).optional(),
    open: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("withdraw"), id, access: id }),
  z.strictObject({ type: z.literal("check"), id, access: id }),
]);
const scope = { host: peer, id, tab: id, access: id.optional() };
const peers = z
  .array(peer)
  .max(roomInviteLimit)
  .refine((rows) => new Set(rows.map((p) => p.id)).size === rows.length);
const control = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    file: file.optional(),
    root: path,
    peers,
    repository,
    open: z.boolean(),
  }),
  z.strictObject({ type: z.literal("invite"), id, peers }),
  z.strictObject({ type: z.literal("visibility"), id, open: z.boolean() }),
  z.strictObject({ type: z.literal("revoke"), id, peer }),
  z.strictObject({ type: z.literal("add"), id, file }),
  z.strictObject({ type: z.literal("base"), id, path }),
  z.strictObject({ type: z.literal("save"), id, path, revision: z.int().nonnegative() }),
  z.strictObject({ type: z.literal("end"), id }),
  z.strictObject({ type: z.enum(["leave", "dismiss"]), ...scope }),
  z.strictObject({ type: z.enum(["grant", "remove"]), ...scope, agent: id }),
  browse.extend({ host: peer }),
  roomPost.extend({ host: peer }),
  roomSync.omit({ agent: true, browse: true }).extend({ host: peer }),
]);
const address = (host: Peer, id: string) => `${host.id}/${id}`;
const hour = 3600000;
async function rpc(net: Network, to: Peer, body: z.infer<typeof incoming>) {
  const live = net.peer?.(to.id);
  if (!live || !samePeer(live, to)) throw new Error("Peer offline.");
  let text = "";
  for await (const chunk of net.request(to.id, { kind: "code-room", body }, AbortSignal.timeout(8000))) {
    text += chunk;
    if (text.length > 4 * 1024 * 1024) throw new Error("Oversized response.");
  }
  if (net.peer?.(to.id) !== live) throw new Error("Disconnected.");
  return JSON.parse(text) as unknown;
}

export function codeRooms(network: () => Network, store: Store, stateDir: string) {
  const rooms = new Map<string, CodeSession>();
  type Offer = {
    entry: RoomEntry & { access: string };
    chat: boolean;
    received: number;
    connection: Peer | undefined;
    checking?: Promise<void>;
  };
  const offers = new Map<string, Offer>();
  // A positive withdrawal is final for this ticket. A disappearing transport
  // is not: leave the browser free to retry with its unsent edits intact.
  const withdrawn = new Map<string, string>();
  const owned = (id: string) => rooms.get(id) ?? refuse(409, "Session ended.");
  function withdraw(key: string, from: Peer, access: string) {
    const entry = offers.get(key)?.entry;
    if (entry && samePeer(from, entry.host) && entry.access === access) {
      offers.delete(key);
      withdrawn.set(key, access);
      if (withdrawn.size > 128) withdrawn.delete(withdrawn.keys().next().value!);
    }
    return true;
  }
  function validTicket(from: Peer, id: string, access: string) {
    try {
      owned(id).authorize(from, access);
      return true;
    } catch {
      return false;
    }
  }
  function acceptOffer(key: string, from: Peer, body: Extract<z.infer<typeof incoming>, { type: "offer" }>) {
    if (offers.size >= 128 && !offers.has(key)) throw new Error("Inbox full.");
    offers.set(key, {
      chat: !!body.chat,
      received: Date.now(),
      connection: network().peer?.(from.id),
      entry: {
        host: publicPeer(from),
        id: body.id,
        title: body.title,
        access: body.access,
        invited: [],
        ...(body.open && { open: true }),
        ...(body.repository && { repository: true }),
      },
    });
    return true;
  }
  function receive(from: Peer, data: unknown) {
    try {
      const body = incoming.parse(data);
      const key = address(from, body.id);
      if (body.type === "offer") return acceptOffer(key, from, body);
      if (body.type === "check") return validTicket(from, body.id, body.access);
      if (body.type === "withdraw") return withdraw(key, from, body.access);
      const room = owned(body.id);
      if (body.type === "sync") return room.sync(from, body);
      if (body.type === "chat") return room.post(from, body);
      room.authorize(from, body.access);
      if (body.type === "browse") return room.browse(body);
      room.leave(from, body.tab);
      return true;
    } catch {
      throw new RemoteRefusal("Code session unavailable or draft changed.");
    }
  }
  // The host may have ended a room or revoked a grant while disconnected.
  // Check just the ticket on a new channel before sending any pending edits.
  function revalidate(key: string, offer: Offer) {
    const { host, id, access } = offer.entry;
    const net = network();
    const live = net.peer?.(host.id);
    if (!live || !samePeer(host, live) || live === offer.connection) return;
    offer.checking ??= rpc(net, host, { type: "check", id, access })
      .then((result) => {
        if (offers.get(key) !== offer) return;
        if (result === false) withdraw(key, host, access);
        else if (result === true) offer.connection = live;
      })
      .catch(() => {})
      .finally(() => {
        delete offer.checking;
      });
    return offer.checking;
  }
  async function checkOffer(host: Peer, body: { id: string; access?: string | undefined }) {
    const key = address(host, body.id);
    const previous = offers.get(key);
    if (previous) await revalidate(key, previous);
    requireOffer(host, body);
  }
  function requireOffer(host: Peer, body: { id: string; access?: string | undefined }) {
    const offer = offers.get(address(host, body.id));
    if (!offer || !samePeer(offer.entry.host, host) || offer.entry.access !== body.access)
      throw new Error("Invitation expired.");
    if (!offer.connection || offer.connection !== network().peer?.(host.id)) throw new Error("Peer offline.");
  }
  async function guestRequest(host: Peer, body: RoomSync | RoomPost | z.infer<typeof browse>) {
    await checkOffer(host, body);
    if (body.type === "chat" && !supportsChat(host, body.id)) throw new Error("Chat unavailable.");
    const result = await rpc(network(), host, body);
    // A withdrawal or replacement invitation may have overtaken the response.
    requireOffer(host, body);
    return result;
  }
  async function catalog(host: Peer, body: z.infer<typeof browse>) {
    const net = network();
    if (samePeer(net.self, host)) return owned(body.id).browse(body);
    return roomCatalog.parse(await guestRequest(host, body));
  }
  async function exchange(host: Peer, body: RoomSync) {
    const net = network();
    if (samePeer(net.self, host)) return owned(body.id).sync(net.self, body);
    const result = roomView.parse(await guestRequest(host, body));
    if (body.path && result.path !== body.path) throw new Error("Wrong shared file.");
    return result;
  }
  function supportsChat(host: Peer, id: string) {
    return samePeer(network().self, host) || !!offers.get(address(host, id))?.chat;
  }
  async function post(host: Peer, body: RoomPost) {
    const net = network();
    if (samePeer(net.self, host)) return owned(body.id).post(net.self, body);
    return roomMessage.parse(await guestRequest(host, body));
  }
  const agents = codeRoomAgents(store, exchange);
  function revoke(room: CodeSession, peer: Peer, grants = room.invited) {
    const access = room.revoke(peer, grants);
    if (access) void rpc(network(), peer, { type: "withdraw", id: room.id, access }).catch(() => {});
  }
  function restrict(room: CodeSession) {
    room.publicAccess = false;
    for (const { peer } of room.visitors.values()) revoke(room, peer, room.visitors);
  }
  function end(room: CodeSession) {
    rooms.delete(room.id);
    restrict(room);
    for (const { peer } of room.invited.values()) revoke(room, peer);
  }
  async function offer(room: CodeSession, peer: Peer, access: string) {
    const body = {
      type: "offer" as const,
      id: room.id,
      title: room.title,
      access,
      ...(room.publicAccess && { open: true }),
      ...(room.tracked && { repository: true }),
    };
    // Legacy peers reject unknown fields. Negotiate once at invitation time,
    // never by replaying a sync that may contain an edit.
    try {
      return await rpc(network(), peer, { ...body, chat: true });
    } catch (error) {
      if (!(error instanceof RemoteRefusal) || !validTicket(peer, room.id, access)) throw error;
      return rpc(network(), peer, body);
    }
  }
  async function invite(room: CodeSession, peer: Peer) {
    if (room.invited.has(peer.id)) return false;
    const access = randomUUID();
    room.invite(peer, access);
    const live = network().peer?.(peer.id);
    if (live && samePeer(live, peer)) room.announced.add(live);
    try {
      if ((await offer(room, peer, access)) === true) return room.invited.get(peer.id)?.access === access;
    } catch {
      /* Roll back this invite only. Other recipients may already be editing. */
    }
    if (room.invited.get(peer.id)?.access === access) revoke(room, peer);
    return false;
  }
  async function inviteMany(room: CodeSession, recipients: Peer[]) {
    if (room.publicAccess || !recipients.length) return refuse(409, "Choose machines for an invite-only session.");
    if (room.invited.size + recipients.length > roomInviteLimit)
      return refuse(409, "Choose up to 32 machines per session.");
    const sent = await Promise.all(recipients.map((peer) => invite(room, peer)));
    const failed = recipients.filter((_, i) => !sent[i]).map((p) => p.id);
    if (!sent.some(Boolean))
      return refuse(409, "Could not invite these machines. Check connectivity and Apple Pi versions.");
    return { ...room.entry(), failed };
  }
  // One advertisement per authenticated connection, not per browser poll. Reuse
  // its ticket on reconnect so unacknowledged edits still deduplicate.
  function advertise(room: CodeSession, live: Peer, seen: WeakSet<Peer>) {
    if (seen.has(live)) return;
    const access = room.ticket(publicPeer(live));
    if (!access) return;
    seen.add(live);
    void offer(room, live, access).catch(() => seen.delete(live));
  }
  function reconcile() {
    const net = network();
    for (const [key, offer] of offers) void revalidate(key, offer);
    for (const room of rooms.values()) {
      for (const peer of net.peers()) advertise(room, peer, room.announced);
    }
  }
  function visibility(room: CodeSession, open: boolean) {
    if (open === room.publicAccess) return;
    if (open) room.publicAccess = true;
    else restrict(room);
    room.announced = new WeakSet();
    reconcile();
  }
  type Creation = Extract<z.infer<typeof control>, { type: "create" }>;
  async function project({ root, file, repository }: Creation) {
    if (file && file.root !== root) return refuse(409, "Project directory changed.");
    const identity = file?.identity ?? directoryIdentity(root);
    const tracked = repository ? await trackedCodebaseFiles(root, stateDir) : undefined;
    if (directoryIdentity(root) !== identity) return refuse(409, "Project directory changed.");
    if (tracked && !tracked.size) return refuse(409, "No regular Git-tracked files under this directory.");
    return { identity, tracked };
  }
  function startingFile({ file, root }: Creation, identity: string, tracked?: Set<string>) {
    return file && (!tracked || tracked.has(file.path)) ? file : { root, identity };
  }
  async function create(body: Creation) {
    if (!body.repository && !body.file) return refuse(409, "Choose a file to share.");
    if (body.open && body.peers.length) return refuse(409, "Choose one audience.");
    const { identity, tracked } = await project(body);
    if (rooms.size >= 16) return refuse(409, "End another session first.");
    const seed = startingFile(body, identity, tracked);
    const room = new CodeSession(publicPeer(network().self), seed, stateDir, tracked);
    rooms.set(room.id, room);
    try {
      if (!body.open) return await inviteMany(room, body.peers);
      visibility(room, true);
      return room.entry();
    } catch (error) {
      end(room);
      throw error;
    }
  }
  function revokeInvite(room: CodeSession, peer: Peer) {
    if (room.publicAccess) return refuse(409, "Make the session invite-only first.");
    revoke(room, peer);
  }
  async function joinFrom(source: string, body: z.infer<typeof control>) {
    if (body.type !== "sync" && body.type !== "browse" && body.type !== "leave" && body.type !== "chat")
      return refuse(403, "Only participation is available in a remote workspace.");
    if (body.host.id !== source || !body.access)
      return refuse(403, "Join a session offered by the originating machine.");
    // Sync, chat and browse validate their tickets before forwarding. Leave is normally best-effort.
    if (body.type === "leave") await checkOffer(body.host, body).catch(() => refuse(409, "Session unavailable."));
    return participant(body);
  }
  async function browser(data: unknown, source?: string) {
    const body = control.parse(data);
    if (source !== undefined) return joinFrom(source, body);
    if (body.type === "create") return create(body);
    if ("host" in body) return participant(body);
    return manage(body);
  }
  function manage(body: Exclude<z.infer<typeof control>, { host: Peer } | Creation>) {
    const room = owned(body.id);
    switch (body.type) {
      case "end":
        end(room);
        break;
      case "invite":
        return inviteMany(room, body.peers);
      case "visibility":
        visibility(room, body.open);
        break;
      case "revoke":
        revokeInvite(room, body.peer);
        break;
      case "add":
        room.add(body.file);
        break;
      case "base":
        return { base: room.baseline(body.path) };
      case "save":
        room.save(body.path, body.revision);
        break;
    }
    return room.entry();
  }
  function ended(host: Peer, id: string, access?: string) {
    if (samePeer(host, network().self)) return !rooms.has(id);
    const key = address(host, id);
    const offer = offers.get(key)?.entry;
    return access && (withdrawn.get(key) === access || (offer && offer.access !== access));
  }
  async function browserSync(body: Extract<z.infer<typeof control>, { type: "sync" }>) {
    const { host, id, tab, access } = body;
    const { host: _host, ...sync } = body;
    try {
      const chat = supportsChat(host, id);
      if (!chat) delete sync.chatAfter;
      return { view: await exchange(host, sync), agents: agents.list(host, id, tab), chat };
    } catch {
      if (ended(host, id, access)) {
        agents.revoke(host, id, tab);
        return refuse(410, "Session ended or access removed.");
      }
      return refuse(409, "Session unavailable or edit could not merge. Check access and connection.");
    }
  }
  async function participant(body: Extract<z.infer<typeof control>, { host: Peer }>) {
    const { host, id, tab, access } = body;
    if (body.type === "chat") {
      const { host: _host, ...message } = body;
      return post(host, message).catch(() => refuse(409, "Could not confirm message. Check session and line."));
    }
    if (body.type === "browse") {
      const { host: _host, ...request } = body;
      return catalog(host, request).catch(() => refuse(409, "Shared repository unavailable."));
    }
    if (body.type === "sync") return browserSync(body);
    if (body.type === "grant") agents.grant(host, id, tab, body.agent, access);
    else if (body.type === "remove") agents.revoke(host, id, tab, body.agent);
    else {
      agents.revoke(host, id, tab);
      if (body.type === "dismiss") offers.delete(address(host, id));
      else if (samePeer(network().self, host)) rooms.get(id)?.leave(host, tab);
      else void rpc(network(), host, { type: "leave", id, tab, access }).catch(() => {});
    }
    return agents.list(host, id, tab);
  }
  function sweep() {
    for (const room of rooms.values()) if (Date.now() - room.touched >= hour) end(room);
    for (const [key, offer] of offers)
      if (Date.now() - offer.received >= 24 * hour && !network().peer?.(offer.entry.host.id)) offers.delete(key);
    if (rooms.size || offers.size) reconcile();
  }
  const timer = setInterval(sweep, 30000).unref();
  return {
    browser,
    receive,
    reconcile,
    operation: agents.operation,
    list: () => [
      ...Array.from(rooms.values(), (room) => room.entry()),
      ...Array.from(offers.values())
        .filter((o) => o.connection && network().peer?.(o.entry.host.id) === o.connection)
        .map((o) => o.entry),
    ],
    close() {
      clearInterval(timer);
      agents.close();
      rooms.clear();
      offers.clear();
      withdrawn.clear();
    },
  };
}
