import type { CanvasSave, CanvasSnapshot, Diagram } from "../core/canvas.ts";
import type {
  CanvasRoomAction,
  CanvasRoomEntry,
  CanvasView,
  CanvasPresence,
  CanvasMember,
} from "../core/canvas-room.ts";
import { request } from "./api.ts";
import { scope } from "./code-room-client.ts";

class Ended extends Error {}
async function post<T>(body: unknown, keepalive = false): Promise<T> {
  const response = await request("/api/network/canvas-room", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
    keepalive,
  });
  if (response.status === 410) throw new Ended("Session ended or access removed.");
  if (!response.ok)
    throw new Error((await response.json().catch(() => null))?.error ?? `Session request failed (${response.status}).`);
  return response.json();
}
function command(action: CanvasRoomAction, current?: CanvasRoomEntry, revision?: number) {
  if (action.type === "create") return { ...action, revision };
  if (action.type === "dismiss") return { type: action.type, ...scope(action.room) };
  if (action.type === "end") return { type: action.type, id: action.room.id };
  if (!current) throw new Error("Session ended.");
  return { ...action, id: current.id };
}
export async function manageCanvas(
  action: CanvasRoomAction,
  refresh: () => void,
  current?: CanvasRoomEntry,
  revision?: number,
) {
  const result = await post<{ failed?: string[] }>(command(action, current, revision));
  refresh();
  if (result.failed?.length)
    throw new Error(`Session active. Could not invite: ${result.failed.join(", ")}. Check connectivity and try again.`);
}

// Tickets and peer snapshots live only in the mounted client. Never route a
// guest save through the local canvas API, even when the room disappears.
export class CanvasConnection {
  readonly entry: CanvasRoomEntry;
  readonly scope: ReturnType<typeof scope>;
  peers: CanvasMember[] = [];
  ended = false;
  offline = false;
  #presence: CanvasPresence | undefined;
  #wake: (() => void) | undefined;
  constructor(entry: CanvasRoomEntry) {
    this.entry = entry;
    this.scope = scope(entry);
  }
  #present = false;
  get members() {
    return this.offline || !this.#present ? undefined : this.peers;
  }
  get presence() {
    return this.ended ? undefined : { peers: this.peers, publish: this.publish };
  }
  #delay() {
    return this.offline ? 1500 : document.hidden ? 2500 : 180;
  }
  publish = (value: CanvasPresence | undefined) => {
    this.#presence = value;
    this.#wake?.();
  };
  #sync(revision?: number, document?: Diagram) {
    return post<CanvasView>({ type: "sync", ...this.scope, revision, document, presence: this.#presence });
  }
  async join() {
    const { snapshot } = await this.#sync();
    if (!snapshot) throw new Error("Canvas unavailable.");
    return snapshot;
  }
  async save(base: CanvasSnapshot, document: Diagram): Promise<CanvasSave> {
    const { applied, snapshot, error } = await this.#sync(base.revision, document);
    if (!snapshot || snapshot.id !== base.id || applied === undefined)
      throw new Error("Could not confirm session changes.");
    if (!applied) return { applied: false, current: snapshot, error: error ?? "Canvas changed." };
    if (snapshot.revision !== base.revision + 1) throw new Error("Unexpected canvas revision.");
    return { applied: true, snapshot };
  }
  leave = () => {
    void post({ type: "leave", ...this.scope }, true).catch(() => {});
  };
  #receive({ key, members }: CanvasView) {
    const peers = members.filter((m) => m.key !== key);
    const changed = !this.#present || this.offline || JSON.stringify(peers) !== JSON.stringify(this.peers);
    this.offline = false;
    this.#present = true;
    this.peers = peers;
    return changed;
  }
  start(base: () => CanvasSnapshot, notify: (change?: CanvasSnapshot) => void) {
    let alive = true,
      busy = false,
      timer = 0,
      scheduled = false;
    const poll = async () => {
      scheduled = false;
      busy = true;
      try {
        const view = await this.#sync(base().revision);
        const { snapshot } = view;
        if (!alive) return;
        if (snapshot && snapshot.id !== base().id) throw new Error("Unexpected canvas.");
        if (this.#receive(view) || snapshot) notify(snapshot);
      } catch (e) {
        if (!alive) return;
        this.offline = true;
        this.peers = [];
        this.ended = e instanceof Ended;
        notify();
      } finally {
        busy = false;
        if (alive && !this.ended) timer = window.setTimeout(poll, this.#delay());
      }
    };
    this.#wake = () => {
      if (scheduled || busy || this.ended || this.offline) return;
      clearTimeout(timer);
      scheduled = true;
      timer = window.setTimeout(poll, 55);
    };
    window.addEventListener("pagehide", this.leave);
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
      this.#wake = undefined;
      window.removeEventListener("pagehide", this.leave);
      this.leave();
    };
  }
}
