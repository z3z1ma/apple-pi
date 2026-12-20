import { randomUUID } from "node:crypto";
import type { LiveRequest, LiveSnapshot, Collaborator, Sight } from "./core/collaboration.ts";
import type { Peer } from "./core/network.ts";
import { SharedEdit } from "./shared-edit.ts";
import { RemoteRefusal } from "./network-rpc.ts";

type Prompt = { generation: string; editor: SharedEdit; author: string; invited: Set<string> };
type Member = Collaborator & { from: Peer; expires: number; joined: number; prompt: Prompt | null; position: string };
type Room = { visible: Set<number>; clock: number; generation: string; members: Map<string, Member> };
type Policy = {
  canRead: (peer: Peer, id: string) => boolean;
  canWrite: (peer: Peer, id: string) => boolean;
  orbitVisible: (peer: Peer, center: string, agent: string) => boolean;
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
  if (member) stop(room, member);
  room.members.delete(token);
}
function filtered(policy: Policy, id: string, room: Room, sight: Sight | null) {
  // Only cache positive hits on immutable committed entries, never a future sequence.
  function visible(seq: number) {
    if (room.visible.has(seq)) return true;
    if (!policy.visible(id, seq)) return false;
    if (room.visible.size >= 256) room.visible.clear();
    room.visible.add(seq);
    return true;
  }
  if (!sight) return null;
  const { first, last, focus, pointer } = sight;
  const rows = [...new Set([first, last])].filter(visible);
  if (!rows.length) return null;
  return {
    first: rows[0]!,
    last: rows.at(-1)!,
    pointer: pointer && visible(pointer.seq) ? pointer : null,
    focus: focus !== null && visible(focus) ? focus : null,
  };
}
function stop(room: Room, member: Member) {
  const prompt = member.prompt;
  member.prompt = null;
  member.joined = 0;
  prompt?.editor.remove(member.key);
  for (const peer of room.members.values()) peer.prompt?.invited.delete(member.key);
  if (prompt?.author !== member.key) return;
  prompt.invited.clear();
  const next = Array.from(room.members.values()).find((peer) => peer.prompt === prompt);
  if (next) prompt.author = next.key;
}
function invite(room: Room, member: Member, key: string, generation: string) {
  const peer = Array.from(room.members.values()).find((m) => m.key === key);
  if (!peer?.writable || peer === member || peer.prompt) throw new RemoteRefusal("Writer unavailable.");
  if (generation !== (member.prompt?.generation ?? room.generation)) throw new RemoteRefusal("Invitation expired.");
  member.prompt ??= { generation: randomUUID(), author: member.key, editor: new SharedEdit(), invited: new Set() };
  if (member.prompt.author !== member.key) throw new RemoteRefusal("Only the initiator can invite.");
  member.prompt.invited.add(key);
}
function respond(room: Room, member: Member, generation: string, accept: boolean) {
  const prompt = Array.from(room.members.values()).find((m) => m.prompt?.generation === generation)?.prompt;
  if (member.prompt || !prompt?.invited.delete(member.key)) throw new RemoteRefusal("Invitation expired.");
  if (!accept) return;
  member.prompt = prompt;
  member.joined = prompt.editor.revision;
}
function rotate(room: Room, prompt: Prompt) {
  prompt.generation = randomUUID();
  prompt.editor = new SharedEdit();
  prompt.invited.clear();
  for (const peer of room.members.values()) if (peer.prompt === prompt) peer.joined = 0;
}
function publish(
  policy: Policy,
  room: Room,
  prompt: Prompt,
  from: Peer,
  id: string,
  action: Extract<LiveRequest["action"], { type: "send" }>,
) {
  // Synchronous acceptance followed by a new generation: even a lost response
  // cannot cause a second delivery or clear text composed after this click.
  if (prompt.editor.revision !== action.revision || prompt.editor.text !== action.text || !action.text.trim())
    throw new RemoteRefusal("Review the changed shared message.");
  policy.send(from, id, action.text);
  rotate(room, prompt);
}
function apply(policy: Policy, room: Room, from: Peer, member: Member, { id, action }: LiveRequest) {
  member.expires = performance.now() + 12000;
  if (action.type === "watch") {
    member.orbit = action.orbit;
    const position = JSON.stringify(action.sight);
    if (position !== member.position) member.sight = filtered(policy, id, room, action.sight);
    member.position = position;
    return;
  }
  if (action.type === "join" || action.type === "leave") return;
  if (!member.writable) throw new RemoteRefusal("Read only.");
  if (action.type === "invite") return invite(room, member, action.key, action.generation);
  if (action.type === "respond") return respond(room, member, action.generation, action.accept);
  return updatePrompt(policy, room, from, member, id, action);
}
function updatePrompt(
  policy: Policy,
  room: Room,
  from: Peer,
  member: Member,
  id: string,
  action: Extract<LiveRequest["action"], { type: "stop" | "edit" | "send" }>,
) {
  const prompt = member.prompt;
  if (!prompt || prompt.generation !== action.generation) throw new RemoteRefusal("Draft unavailable.");
  if (action.type === "stop") return stop(room, member);
  if (action.type === "edit") {
    if (action.update.revision < member.joined) throw new RemoteRefusal("Invalid revision.");
    prompt.editor.apply(member.key, action.update);
  } else publish(policy, room, prompt, from, id, action);
}
function draftFor(member: Member, action: LiveRequest["action"]) {
  const prompt = member.prompt;
  if (!prompt || !member.writable) return null;
  let since = prompt.editor.revision;
  if (action.type === "watch" && action.generation === prompt.generation)
    since = Math.max(member.joined, action.revision);
  if (action.type === "edit") since = action.update.revision;
  return prompt.editor.snapshot(since);
}
// Never cache satellite permissions on a room. Both sides must still see
// the satellite, even when a stationary peer hasn't moved since a revocation.
function project(policy: Policy, center: string, to: Peer, peer: Member): Collaborator {
  const { key, name, color, writable, orbit, from } = peer;
  const base = { key, name, color, writable };
  if (!orbit) return { ...base, sight: peer.sight };
  const allowed = (id: string) =>
    id === center || (policy.orbitVisible(from, center, id) && policy.orbitVisible(to, center, id));
  const { id, pointer } = orbit;
  return {
    ...base,
    sight: null,
    orbit: {
      id: allowed(id) ? id : center,
      pointer: pointer && "agent" in pointer && !allowed(pointer.agent) ? null : pointer,
    },
  };
}
function snapshot(policy: Policy, room: Room, member: Member, { id, action }: LiveRequest): LiveSnapshot {
  const { prompt, key } = member;
  const others = Array.from(room.members.values()).filter((m) => m !== member);
  const invitations = others.flatMap(({ prompt: p, key: by }) =>
    p?.author === by && p.invited.has(key) ? [{ generation: p.generation, by }] : [],
  );
  return {
    key,
    clock: ++room.clock,
    generation: prompt?.generation ?? room.generation,
    peers: others.map((peer) => project(policy, id, member.from, peer)),
    draft: draftFor(member, action),
    invitations,
    canInvite: member.writable && (!prompt || prompt.author === key),
    editing: prompt ? others.filter((p) => p.prompt === prompt).map((p) => p.key) : [],
    invited: prompt ? [...prompt.invited] : [],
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
      room = { visible: new Set(), clock: 0, generation: randomUUID(), members: new Map() };
      rooms.set(id, room);
    }
    if (room.members.has(token)) return;
    if (room.members.size >= 32) throw new RemoteRefusal("Conversation full.");
    room.members.set(token, {
      key: randomUUID(),
      name: peer.owner,
      from: peer,
      color: color(room),
      sight: null,
      writable: policy.canWrite(peer, id),
      expires: 0,
      joined: 0,
      prompt: null,
      position: "",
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
    return snapshot(policy, room, member, request);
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
