import { roomDirectory, roomControls, scope, peers, leave } from "./room-directory.ts";
import { samePeer } from "./room-session.ts";
import { z } from "zod";
import { directoryIdentity } from "./base-directory.ts";
import { codeRoomAgents } from "./code-room-agents.ts";
import { CodeSession } from "./code-room-session.ts";
import { trackedCodebaseFiles } from "./codebase-files.ts";
import {
  roomBrowse,
  roomMessage,
  roomPost,
  type RoomPost,
  roomCatalog,
  roomSync,
  roomView,
  type RoomSync,
} from "./core/code-room.ts";
import type { Peer } from "./core/network.ts";
import { publicPeer } from "./network-link.ts";
import { type Network } from "./network-rpc.ts";
import { refuse } from "./server-http.ts";
import type { Store } from "./store.ts";

const path = z.string().min(1).max(4096);
const id = z.uuid();
const file = z.strictObject({ root: path, path, revision: z.string().max(100), identity: z.string().max(256) });
const browse = leave.extend({ type: z.literal("browse"), ...roomBrowse.shape });
const repository = z.boolean().optional();
const control = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    file: file.optional(),
    root: path,
    peers,
    repository,
    open: z.boolean(),
  }),
  ...roomControls,
  z.strictObject({ type: z.literal("add"), id, file }),
  z.strictObject({ type: z.literal("base"), id, path }),
  z.strictObject({ type: z.literal("save"), id, path, revision: z.int().nonnegative() }),
  z.strictObject({ type: z.enum(["grant", "remove"]), ...scope, agent: id }),
  browse.extend({ host: scope.host }),
  roomPost.extend({ host: scope.host }),
  roomSync.omit({ agent: true, browse: true }).extend({ host: scope.host }),
]);
export function codeRooms(network: () => Network, store: Store, stateDir: string) {
  const directory = roomDirectory<CodeSession>(network, "code-room");
  const { owned, guestRequest, supportsChat, checkOffer, ended } = directory;
  const edits = z.discriminatedUnion("type", [roomSync, roomPost, browse]);
  function receive(from: Peer, data: unknown) {
    return directory.receive(from, data, (room) => {
      const body = edits.parse(data);
      if (body.type === "sync") return room.sync(from, body);
      if (body.type === "chat") return room.post(from, body);
      room.authorize(from, body.access);
      return room.browse(body);
    });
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
  async function post(host: Peer, body: RoomPost) {
    const net = network();
    if (samePeer(net.self, host)) return owned(body.id).post(net.self, body);
    return roomMessage.parse(await guestRequest(host, body));
  }
  const agents = codeRoomAgents(store, exchange);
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

    const seed = startingFile(body, identity, tracked);
    const room = new CodeSession(publicPeer(network().self), seed, stateDir, tracked);
    return directory.start(room, body);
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
      case "add":
        room.add(body.file);
        break;
      case "base":
        return { base: room.baseline(body.path) };
      case "save":
        room.save(body.path, body.revision);
        break;
      default:
        return directory.manage(body);
    }
    return room.entry();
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
      directory.depart({ ...body, type: body.type });
    }
    return agents.list(host, id, tab);
  }
  return {
    browser,
    receive,
    reconcile: directory.reconcile,
    operation: agents.operation,
    list: directory.list,
    close() {
      agents.close();
      directory.close();
    },
  };
}
