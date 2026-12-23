import { readable, type NetworkDirectory, type NetworkPeer } from "../../core/network.ts";
import { isSideThreadName } from "../../core/trajectory-name.ts";
import { paths } from "../route.ts";
import type { Agent } from "./model-data.ts";
import { projectedAgent } from "./projected-agent.ts";

type Creation = (host: string) => ReadonlyMap<string, number> | undefined;

function projectPeer(peer: NetworkPeer, owned: boolean, label: string, creation?: Creation) {
  const order = owned ? creation?.(peer.id) : undefined;
  const listed = peer.agents.filter((a) => (owned || readable(a.visibility)) && !isSideThreadName(a.name));
  const names = new Map(listed.map((a) => [a.id, `${a.name} · ${label}`]));
  return listed.map((a) => {
    const address = `${peer.id}/${a.id}`;
    // The rail uses the native mark for our machines and an address-seeded
    // mark for shared agents. Keep routing keyed by address in both cases.
    const node = projectedAgent(
      { id: address, name: names.get(a.id)!, state: a.state },
      owned ? a.id : address,
      order?.get(a.id),
    );
    node.network = { address, host: peer.id, name: a.name, label, owned };
    node.t.last_entry_at = a.activeAt ?? null;
    // Only join readable endpoints on this machine. In particular, public
    // agents can have a contact-only parent, and IDs can repeat on clones.
    const origin = a.parent ?? a.startedBy;
    if (origin && origin !== a.id && !a.detached) {
      node.parent = names.get(origin) ?? null;
      node.fork = !!node.parent && !!a.parent;
    }
    return node;
  });
}

export function networkNodes(data: NetworkDirectory | undefined, creation?: Creation): Agent[] {
  if (!data?.online) return [];
  const peers = data.peers.filter((p) => p.id !== data.self.id && p.online && p.available !== false);
  const label = (p: NetworkPeer) => `${p.user}@${p.host}`;
  const machines = Map.groupBy(peers, label);
  return peers.flatMap((p) => {
    const title = label(p);
    return projectPeer(
      p,
      p.owner === data.self.owner,
      machines.get(title)!.length === 1 ? title : `${title} (${p.id})`,
      creation,
    );
  });
}

export function centerPath(agent: Agent) {
  const remote = agent.network;
  if (!remote) return paths.nucleus(agent.id);
  if (!remote.owned) return `${paths.remote(remote.address)}?lens=orbit`;
  const id = remote.address.slice(remote.host.length + 1);
  return paths.remote(remote.host, `${paths.nucleus(id)}?lens=orbit`);
}
