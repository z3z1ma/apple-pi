import { randomUUID } from "node:crypto";
import type { LiveRequest, LiveSnapshot, Collaborator, Sight } from "./core/collaboration.ts";
import type { Peer } from "./core/network.ts";
import { SharedEdit } from "./shared-edit.ts";
import { RemoteRefusal } from "./network-rpc.ts";

type Member = Collaborator & { expires: number; joined: number };
type Room = { clock: number; generation: string; editor: SharedEdit; members: Map<string, Member> };
type Policy = {
  canRead: (peer: Peer, id: string) => boolean;
  canWrite: (peer: Peer, id: string) => boolean;
  visible: (id: string, seq: number) => boolean;
  send: (peer: Peer, id: string, message: string) => void;
};
const colors = ["#087fa5", "#bc5291", "#248555", "#b26510", "#8356d6", "#c74c4c", "#12877f", "#5476db"];
function color(room: Room) {
  const used = new Set(Array.from(room.members.values(), (m) => m.color));
  return colors.find((c) => !used.has(c)) ?? colors[room.members.size % colors.length]!;
}
function drop(room: Room, token: string) {
  const member = room.members.get(token);
  if (member) room.editor.remove(member.key);
  room.members.delete(token);
  if (member?.writable && !Array.from(room.members.values()).some((m) => m.writable)) rotate(room);
}
function filtered(policy: Policy, id: string, sight: Sight | null) {
  if (!sight) return null;
  const { first, last, focus } = sight;
  const rows = [...new Set([first, last])].filter((seq) => policy.visible(id, seq));
  if (!rows.length) return null;
  return { first: rows[0]!, last: rows.at(-1)!, focus: focus !== null && policy.visible(id, focus) ? focus : null };
}
function rotate(room: Room) {
  room.generation = randomUUID();
  room.editor = new SharedEdit();
  for (const member of room.members.values()) member.joined = 0;
}
function publish(
  policy: Policy,
  room: Room,
  from: Peer,
  id: string,
  action: Extract<LiveRequest["action"], { type: "send" }>,
) {
  // Synchronous acceptance followed by a new generation: even a lost response
  // cannot cause a second delivery or clear text composed after this click.
  if (room.editor.revision !== action.revision || room.editor.text !== action.text || !action.text.trim())
    throw new RemoteRefusal("Review the changed shared message.");
  policy.send(from, id, action.text);
  rotate(room);
}
function apply(policy: Policy, room: Room, from: Peer, member: Member, { id, action }: LiveRequest) {
  member.expires = performance.now() + 12000;
  if (action.type === "watch") member.sight = filtered(policy, id, action.sight);
  if (action.type !== "edit" && action.type !== "send") return;
  if (!member.writable || room.generation !== action.generation) throw new RemoteRefusal("Draft unavailable.");
  if (action.type === "edit") {
    if (action.update.revision < member.joined) throw new RemoteRefusal("Invalid revision.");
    room.editor.apply(member.key, action.update);
  } else publish(policy, room, from, id, action);
}
function snapshot(room: Room, member: Member, action: LiveRequest["action"]): LiveSnapshot {
  const peers = Array.from(room.members.values())
    .filter((p) => p !== member)
    .map(({ expires: _expires, joined: _joined, ...peer }) => peer);
  let since = room.editor.revision;
  if (action.type === "watch" && action.generation === room.generation)
    since = Math.max(member.joined, action.revision);
  if (action.type === "edit") since = action.update.revision;
  return {
    key: member.key,
    clock: ++room.clock,
    generation: room.generation,
    peers,
    draft: member.writable ? room.editor.snapshot(since) : null,
  };
}

// One authority per trajectory, independent of browser sessions and the mail
// outbox. No presence, edit history or drafts are written to disk.
export function collaboration(policy: Policy) {
  const rooms = new Map<string, Room>();
  function sweep() {
    const now = performance.now();
    for (const [id, room] of rooms) {
      for (const [token, member] of room.members) if (member.expires <= now) drop(room, token);
      if (!room.members.size) rooms.delete(id);
    }
  }
  function join(id: string, token: string, peer: Peer) {
    let room = rooms.get(id);
    if (!room) {
      if (rooms.size >= 128) throw new RemoteRefusal("Too many active conversations.");
      room = { clock: 0, generation: randomUUID(), editor: new SharedEdit(), members: new Map() };
      rooms.set(id, room);
    }
    if (room.members.has(token)) return;
    if (room.members.size >= 32) throw new RemoteRefusal("Conversation full.");
    room.members.set(token, {
      key: randomUUID(),
      name: peer.owner,
      color: color(room),
      sight: null,
      writable: policy.canWrite(peer, id),
      expires: 0,
      joined: room.editor.revision,
    });
  }
  function exchange(from: Peer, request: LiveRequest) {
    const { id, tab, action } = request;
    sweep();
    if (!policy.canRead(from, id)) throw new RemoteRefusal("Conversation unavailable.");
    const token = JSON.stringify([from.id, from.owner, from.user, from.host, tab]);
    if (action.type === "join") join(id, token, from);
    const room = rooms.get(id);
    const member = room?.members.get(token);
    if (!room || !member) throw new RemoteRefusal("Join the conversation again.");
    if (action.type === "leave") {
      drop(room, token);
      if (!room.members.size) rooms.delete(id);
      return null;
    }
    member.writable = policy.canWrite(from, id);
    apply(policy, room, from, member, request);
    return snapshot(room, member, action);
  }
  const timer = setInterval(sweep, 4000).unref();
  return {
    exchange,
    reset: (id: string) => rooms.delete(id),
    close: () => {
      clearInterval(timer);
      rooms.clear();
    },
  };
}
