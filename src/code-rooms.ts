import { randomUUID } from "node:crypto";
import { z } from "zod";
import { codeRoomAgents } from "./code-room-agents.ts";
import { CodeSession, samePeer } from "./code-room-session.ts";
import { trackedCodebaseFiles } from "./codebase-files.ts";
import { roomBrowse, roomCatalog, roomSync, roomView, type RoomSync, type RoomEntry } from "./core/code-room.ts";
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
  leave,
  browse,
  z.strictObject({ type: z.literal("offer"), id, access: id, title: path, repository }),
  z.strictObject({ type: z.literal("withdraw"), id, access: id }),
]);
const scope = { host: peer, id, tab: id, access: id.optional() };
const control = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("create"), file, peer, repository }),
  z.strictObject({ type: z.enum(["invite", "revoke"]), id, peer }),
  z.strictObject({ type: z.literal("add"), id, file }),
  z.strictObject({ type: z.literal("base"), id, path }),
  z.strictObject({ type: z.literal("save"), id, path, revision: z.int().nonnegative() }),
  z.strictObject({ type: z.literal("end"), id }),
  z.strictObject({ type: z.enum(["leave", "dismiss"]), ...scope }),
  z.strictObject({ type: z.enum(["grant", "remove"]), ...scope, agent: id }),
  browse.extend({ host: peer }),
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
  const offers = new Map<string, { entry: RoomEntry; received: number }>();
  const owned = (id: string) => rooms.get(id) ?? refuse(409, "Session ended.");
  function withdraw(key: string, from: Peer, access: string) {
    const entry = offers.get(key)?.entry;
    if (entry && samePeer(from, entry.host) && entry.access === access) offers.delete(key);
    return true;
  }
  function receive(from: Peer, data: unknown) {
    try {
      const body = incoming.parse(data);
      const key = address(from, body.id);
      if (body.type === "offer") {
        if (offers.size >= 128 && !offers.has(key)) throw new Error("Inbox full.");
        offers.set(key, {
          received: Date.now(),
          entry: {
            host: publicPeer(from),
            id: body.id,
            title: body.title,
            access: body.access,
            invited: [],
            ...(body.repository && { repository: true }),
          },
        });
        return true;
      }
      if (body.type === "withdraw") return withdraw(key, from, body.access);
      const room = owned(body.id);
      if (body.type === "sync") return room.sync(from, body);
      room.authorize(from, body.access);
      if (body.type === "browse") return room.browse(body);
      room.leave(from, body.tab);
      return true;
    } catch {
      throw new RemoteRefusal("Code session unavailable or draft changed.");
    }
  }
  function checkOffer(host: Peer, body: { id: string; access?: string | undefined }) {
    const offer = offers.get(address(host, body.id))?.entry;
    if (!offer || !samePeer(offer.host, host) || offer.access !== body.access) throw new Error("Invitation expired.");
  }
  async function catalog(host: Peer, body: z.infer<typeof browse>) {
    const net = network();
    if (samePeer(net.self, host)) return owned(body.id).browse(body);
    checkOffer(host, body);
    return roomCatalog.parse(await rpc(net, host, body));
  }
  async function exchange(host: Peer, body: RoomSync) {
    const net = network();
    if (samePeer(net.self, host)) return owned(body.id).sync(net.self, body);
    checkOffer(host, body);
    const result = roomView.parse(await rpc(net, host, body));
    if (body.path && result.path !== body.path) throw new Error("Wrong shared file.");
    return result;
  }
  const agents = codeRoomAgents(store, exchange);
  function revoke(room: CodeSession, peer: Peer) {
    const access = room.revoke(peer);
    if (access) void rpc(network(), peer, { type: "withdraw", id: room.id, access }).catch(() => {});
  }
  function end(room: CodeSession) {
    rooms.delete(room.id);
    for (const { peer } of room.invited.values()) revoke(room, peer);
  }
  async function invite(room: CodeSession, peer: Peer) {
    if (room.invited.size >= 32 || room.invited.has(peer.id))
      return refuse(409, "Peer already invited or session full.");
    const access = randomUUID();
    room.invite(peer, access);
    try {
      const reply = await rpc(network(), peer, {
        type: "offer",
        id: room.id,
        title: room.seed.path,
        access,
        ...(room.tracked && { repository: true }),
      });
      if (reply !== true || room.invited.get(peer.id)?.access !== access) throw new Error("Invitation failed.");
    } catch {
      if (room.invited.get(peer.id)?.access === access) revoke(room, peer);
      return refuse(409, "Could not invite this machine. Check connectivity and Apple Pi versions.");
    }
  }
  async function create(body: Extract<z.infer<typeof control>, { type: "create" }>) {
    const tracked = body.repository ? await trackedCodebaseFiles(body.file.root, stateDir) : undefined;
    if (rooms.size >= 16) return refuse(409, "End another session first.");
    const room = new CodeSession(publicPeer(network().self), body.file, stateDir, tracked);
    rooms.set(room.id, room);
    try {
      await invite(room, body.peer);
      return room.entry();
    } catch (error) {
      end(room);
      throw error;
    }
  }
  async function browser(data: unknown) {
    const body = control.parse(data);
    if (body.type === "create") return create(body);
    if ("host" in body) return participant(body);
    const room = owned(body.id);
    switch (body.type) {
      case "end":
        end(room);
        break;
      case "invite":
        await invite(room, body.peer);
        break;
      case "revoke":
        revoke(room, body.peer);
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
  async function participant(body: Extract<z.infer<typeof control>, { host: Peer }>) {
    const { host, id, tab, access } = body;
    if (body.type === "browse") {
      const { host: _host, ...request } = body;
      return catalog(host, request).catch(() => refuse(409, "Shared repository unavailable."));
    }
    if (body.type === "sync") {
      const { host: _host, ...sync } = body;
      try {
        return { view: await exchange(host, sync), agents: agents.list(host, id, tab) };
      } catch {
        return refuse(409, "Session unavailable or edit could not merge. Check access and connection.");
      }
    }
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
    for (const [key, offer] of offers) if (Date.now() - offer.received >= 24 * hour) offers.delete(key);
  }
  const timer = setInterval(sweep, 30000).unref();
  return {
    browser,
    receive,
    operation: agents.operation,
    list: () => [...Array.from(rooms.values(), (room) => room.entry()), ...Array.from(offers.values(), (o) => o.entry)],
    close() {
      clearInterval(timer);
      agents.close();
      rooms.clear();
      offers.clear();
    },
  };
}
