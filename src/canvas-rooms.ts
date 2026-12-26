import { z } from "zod";
import { canvasId } from "./core/canvas.ts";
import { canvasSync, canvasView, type CanvasPresence } from "./core/canvas-room.ts";
import type { Peer } from "./core/network.ts";
import { publicPeer } from "./network-link.ts";
import type { Network } from "./network-rpc.ts";
import { roomDirectory, roomControls, scope, peers } from "./room-directory.ts";
import { RoomSession, samePeer, type Participant } from "./room-session.ts";
import { refuse } from "./server-http.ts";
import type { Store } from "./store.ts";

type Boards = Store["canvases"];
const control = z.discriminatedUnion("type", [
  ...roomControls,
  z.strictObject({
    type: z.literal("create"),
    canvas: canvasId,
    revision: z.int().positive(),
    peers,
    open: z.boolean(),
  }),
  canvasSync.extend({ host: scope.host }),
]);

// The ticket, never an id supplied by a guest, selects a single live head.
class CanvasRoom extends RoomSession<Participant & { presence?: CanvasPresence | undefined }> {
  readonly boards: Boards;
  readonly canvas: string;
  readonly since: number;
  title: string;
  revision: number;
  constructor(host: Peer, boards: Boards, canvas: string, revision: number) {
    super(host);
    this.boards = boards;
    this.canvas = canvas;
    this.since = this.revision = revision;
    const head = boards.sharedHead(canvas, revision);
    if (!head || head.revision !== revision) refuse(409, "Canvas changed. Review the latest version before sharing.");
    this.title = head!.title;
  }
  override active() {
    const head = this.boards.sharedHead(this.canvas, this.since);
    if (!head) return false;
    this.title = head.title;
    this.revision = head.revision;
    return true;
  }
  entry() {
    return {
      host: this.host,
      id: this.id,
      canvas: this.canvas,
      title: this.title,
      open: this.publicAccess,
      invited: Array.from(this.invited.values(), (i) => i.peer),
    };
  }
  sync(from: Peer, body: z.infer<typeof canvasSync>) {
    this.authorize(from, body.access);
    const now = Date.now();
    for (const [key, m] of this.members) if (m.expires <= now) this.remove(key);
    const member = this.member(from, body, {});
    member.presence = body.presence;
    member.expires = now + 20000;
    this.touched = now;
    const members = Array.from(this.members.values(), ({ key, name, from, color, presence }) => ({
      key,
      name,
      peer: from.id,
      color,
      presence,
    }));
    const result = { key: member.key, members };
    if (body.document === undefined)
      return body.revision === this.revision ? result : { ...result, snapshot: this.boards.get(this.canvas) };
    if (!body.revision) throw new Error("Missing revision.");
    const saved = this.boards.save(
      { id: this.canvas, expected: body.revision, document: body.document },
      { actor: `peer:${from.id}`, author: `${from.owner} · ${from.id}` },
    );
    return saved.applied
      ? { ...result, applied: true, snapshot: saved.snapshot }
      : { ...result, applied: false, error: saved.error, snapshot: saved.current };
  }
}
export function canvasRooms(network: () => Network, boards: Boards) {
  const directory = roomDirectory<CanvasRoom>(network, "canvas-room");
  function receive(from: Peer, data: unknown) {
    return directory.receive(from, data, (room) => room.sync(from, canvasSync.parse(data)));
  }
  function create(body: Extract<z.infer<typeof control>, { type: "create" }>) {
    for (const room of directory.rooms.values())
      if (room.canvas === body.canvas && room.active()) return refuse(409, "This canvas already has a session.");
    return directory.start(new CanvasRoom(publicPeer(network().self), boards, body.canvas, body.revision), body);
  }
  async function sync({ host, ...body }: Extract<z.infer<typeof control>, { type: "sync" }>) {
    try {
      const self = network().self;
      if (samePeer(host, self)) return directory.owned(body.id).sync(self, body);
      return canvasView.parse(await directory.guestRequest(host, body));
    } catch {
      if (directory.ended(host, body.id, body.access)) return refuse(410, "Session ended or access removed.");
      return refuse(409, "Canvas session unavailable. Check the connection and invitation.");
    }
  }
  async function validateSource(source: string, body: z.infer<typeof control>) {
    if ((body.type !== "sync" && body.type !== "leave") || body.host.id !== source || !body.access)
      return refuse(403, "Join a session offered by the originating machine.");
    if (body.type === "leave")
      await directory.checkOffer(body.host, body).catch(() => refuse(409, "Session unavailable."));
  }
  async function browser(data: unknown, source?: string) {
    const body = control.parse(data);
    if (source !== undefined) await validateSource(source, body);
    if (body.type === "create") return create(body);
    if (body.type === "sync") return sync(body);
    if (!("host" in body)) return directory.manage(body);
    directory.depart(body);
    return {};
  }
  const { list, close, reconcile } = directory;
  return { receive, browser, list, close, reconcile };
}
