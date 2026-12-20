import { roomInviteLimit } from "../core/code-room.ts";
import type { NetworkDirectory, Peer } from "../core/network.ts";

export const identity = ({ id, owner, host, user }: Peer): Peer => ({ id, owner, host, user });
export const peerKey = (peer: Peer) => JSON.stringify(identity(peer));

// A directory refresh must never redirect an invitation to a renamed machine,
// or silently send only part of the selection. Keep stale rows removable.
export function invitationList(directory: NetworkDirectory, invited: Peer[], selection: Peer[], search: string) {
  const excluded = new Set([directory.self.id, ...invited.map((peer) => peer.id)]);
  const peers = directory.peers
    .filter((peer) => directory.online && peer.online && peer.available !== false && !excluded.has(peer.id))
    .map(identity);
  const available = new Set(peers.map(peerKey));
  const stale = selection.filter((peer) => !available.has(peerKey(peer)));
  const query = search.trim().toLowerCase();
  const matches = peers.filter((p) => `${p.owner} ${p.user}@${p.host} ${p.id}`.toLowerCase().includes(query));
  return { stale, matches, total: peers.length, limit: Math.max(0, roomInviteLimit - invited.length) };
}
