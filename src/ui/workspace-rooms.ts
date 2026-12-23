import { useMemo, useLayoutEffect, useSyncExternalStore } from "react";
import type { RoomEntry } from "../core/code-room.ts";
import { RoomClient } from "./code-room-client.ts";

// A browser tab is a participant, not each ephemeral editor iframe. Only the
// shell constructs the client: its timers, network requests and unload guard
// must outlive even a split whose document is destroyed. Never persist tickets.
type Seat = { mounted: boolean; owner: symbol; listeners: Set<() => void> };
function seat(): Seat {
  return { mounted: false, owner: Symbol(), listeners: new Set() };
}
class WorkspaceRoom {
  readonly recovery = new Map<string, { path: string; text: string }>();
  readonly #peer: string | undefined;
  readonly #seats = new Set<Seat>();
  #stop: (() => void) | undefined;
  #version = 0;
  #owner: symbol | undefined;
  client: RoomClient | undefined;
  constructor(peer?: string) {
    this.#peer = peer;
  }
  version = () => this.#version;
  #change = () => {
    this.#version++;
    for (const s of this.#seats) for (const fn of s.listeners) fn();
  };
  listen(s: Seat, fn: () => void) {
    this.#seats.add(s);
    s.listeners.add(fn);
    return () => {
      s.listeners.delete(fn);
      if (!s.listeners.size) this.#seats.delete(s);
    };
  }
  release(s: Seat) {
    if (this.#owner !== s.owner) return;
    this.#owner = undefined;
    if (this.client) {
      this.client.composing = false;
      this.client.away = true;
      this.client.wake();
    }
    this.#change();
  }
  detach(s: Seat) {
    s.mounted = false;
    s.listeners.clear();
    this.#seats.delete(s);
    this.release(s);
  }
  here(s: Seat) {
    return this.#owner === s.owner;
  }
  show(s: Seat, move = false) {
    if (!this.client || this.here(s) || (this.#owner && (!move || this.client.composing))) return;
    this.#owner = s.owner;
    this.client.away = false;
    this.client.wake();
    this.#change();
  }
  join(s: Seat, entry: RoomEntry) {
    if (this.client) throw new Error("Another session is already active. Leave it before joining a new one.");
    this.client = new RoomClient(entry, this.#peer);
    this.#stop = this.client.start(this.#change);
    if (s.mounted) this.show(s);
    else this.#change();
  }
  leave(client: RoomClient) {
    if (this.client !== client) return;
    if (client.doc?.buffer.dirty)
      this.recovery.set(client.scope.tab, { path: client.doc.view.path, text: client.doc.buffer.text });
    this.#stop?.();
    this.#stop = undefined;
    this.client = undefined;
    this.#owner = undefined;
    this.#change();
  }
}
const machines = new Map<string | undefined, WorkspaceRoom>();
function forMachine(peer?: string) {
  let room = machines.get(peer);
  if (!room) {
    room = new WorkspaceRoom(peer);
    machines.set(peer, room);
  }
  return room;
}
function connect(room: WorkspaceRoom) {
  const s = seat();
  return { room, s, subscribe: (fn: () => void) => room.listen(s, fn) };
}
type Frame = HTMLIFrameElement & { codeRoom?: ReturnType<typeof connect> };
const current = (window.frameElement as Frame | null)?.codeRoom ?? connect(forMachine());
export function bindRoomFrame(element: Frame, peer?: string) {
  const link = connect(peer ? forMachine(peer) : current.room);
  element.codeRoom = link;
  // React cleanup in a discarded iframe is not guaranteed to run.
  return () => {
    link.room.detach(link.s);
    delete element.codeRoom;
  };
}
export function useRoomChanges() {
  useSyncExternalStore(current.subscribe, current.room.version);
}
// Keep cursor traffic inside the live editor and explorer. Recompute the
// workspace toolbar only on a seat, file, grant or connection transition.
function toolbar() {
  const { room, s } = current;
  const c = room.client;
  if (!c) return "";
  if (!room.here(s)) return `other:${c.scope.tab}`;
  return JSON.stringify([
    c.scope.tab,
    c.ended,
    c.agents,
    c.doc?.view.path,
    c.doc?.view.files.map((f) => f.path),
    c.doc?.view.members.map((m) => m.peer),
  ]);
}
export function useRoomSeat() {
  const { room, s, subscribe } = current;
  useSyncExternalStore(subscribe, toolbar);
  const active = room.client;
  useLayoutEffect(() => {
    s.mounted = true;
    room.show(s);
    return () => {
      s.mounted = false;
      room.release(s);
    };
  }, [room, s, active]);
  return {
    room,
    active,
    client: room.here(s) ? active : undefined,
    join: (entry: RoomEntry) => room.join(s, entry),
    move: () => room.show(s, true),
  };
}
function status(client?: RoomClient) {
  if (!client) return "";
  if (client.ended) return "Ended";
  if (client.error) return "Retrying";
  if (!client.doc) return "Joining";
  return client.chat.unread ? `${client.chat.unread} new` : "Live";
}
export function useRoomStatus(peer?: string) {
  const { room, subscribe } = useMemo(() => (peer ? connect(forMachine(peer)) : current), [peer]);
  return useSyncExternalStore(subscribe, () => status(room.client));
}
