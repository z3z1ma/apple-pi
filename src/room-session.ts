import { createHash, randomUUID } from "node:crypto";
import type { Peer } from "./core/network.ts";
import type { RoomEntry } from "./core/code-room.ts";
export const samePeer = (a: Peer, b: Peer) =>
  a.id === b.id && a.owner === b.owner && a.user === b.user && a.host === b.host;
export type Invitation = { peer: Peer; access: string; chatSince: number; since: Map<string, number> };
const colors = ["#087fa5", "#bc5291", "#248555", "#b26510", "#8356d6", "#c74c4c", "#12877f", "#5476db"];
export const token = (peer: Peer, tab: string) => `${peer.id}:${tab}`;

export type Participant = { key: string; from: Peer; name: string; color: string; expires: number };
export abstract class RoomSession<M extends Participant = Participant> {
  readonly id = randomUUID();
  readonly host: Peer;
  publicAccess = false;
  announced = new WeakSet<Peer>();
  readonly visitors = new Map<string, Invitation>();
  readonly invited = new Map<string, Invitation>();
  readonly members = new Map<string, M>();
  touched = Date.now();
  abstract readonly title: string;
  abstract entry(): RoomEntry;
  constructor(host: Peer) {
    this.host = host;
  }
  protected history() {
    return { since: new Map<string, number>(), chatSince: 0 };
  }
  active() {
    return true;
  }
  remove(key: string) {
    this.members.delete(key);
  }
  protected member(
    from: Peer,
    body: { tab: string; access?: string | undefined; agent?: string | undefined },
    extra: Omit<M, keyof Participant>,
  ): M {
    const key = token(from, body.tab);
    const existing = this.members.get(key);
    if (existing) return existing;
    if (this.members.size >= 48) throw new Error("Session full.");
    const used = new Set(Array.from(this.members.values(), (m) => m.color));
    const member = {
      ...extra,
      // Stable across presence expiry, so retries of acknowledged edits still deduplicate.
      key: createHash("sha256")
        .update(JSON.stringify([this.id, key, body.access]))
        .digest("hex"),
      from,
      name: body.agent ? `${body.agent} · ${from.owner}` : from.owner,
      color: colors.find((c) => !used.has(c)) ?? colors[this.members.size % colors.length]!,
      expires: 0,
    } as M;
    this.members.set(key, member);
    return member;
  }
  // A retained explicit grant outlives public access. A network visitor gets
  // a separate ticket pinned to the identity on the authenticated channel.
  ticket(live: Peer) {
    const visitor = this.visitors.get(live.id);
    if (visitor && !samePeer(visitor.peer, live)) this.revoke(visitor.peer, this.visitors);
    const direct = this.invited.get(live.id);
    if (direct && samePeer(direct.peer, live)) return direct.access;
    if (!this.publicAccess) return;
    if (!this.visitors.has(live.id)) this.invite(live, randomUUID(), this.visitors);
    return this.visitors.get(live.id)!.access;
  }
  invite(peer: Peer, access: string, grants = this.invited) {
    grants.set(peer.id, { peer, access, ...this.history() });
  }
  revoke(peer: Peer, grants = this.invited) {
    const invitation = grants.get(peer.id);
    if (!invitation || !samePeer(invitation.peer, peer)) return;
    grants.delete(peer.id);
    for (const [key, m] of this.members) if (samePeer(m.from, peer)) this.remove(key);
    return invitation.access;
  }
  leave(from: Peer, tab: string) {
    this.remove(token(from, tab));
  }
  authorize(from: Peer, access?: string) {
    if (samePeer(from, this.host)) return;
    const grant = this.visitors.get(from.id) ?? this.invited.get(from.id);
    if (!grant || grant.access !== access || !samePeer(from, grant.peer)) throw new Error("Session unavailable.");
    return grant;
  }
}
