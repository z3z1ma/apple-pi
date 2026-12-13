import { Type, type Static } from "typebox";
import { z } from "zod";
import type { NetworkAgent, NetworkDirectory, NetworkPeer } from "./core/network.ts";
import { bareName } from "./core/trajectory-name.ts";
import { defineOperation } from "./operations.ts";
import { splitAddress, peerAlias, hostPattern, type PeerRoutes } from "./peer-address.ts";

const query = Type.Object(
  {
    host: Type.Optional(Type.String({ pattern: hostPattern })),
    search: Type.Optional(Type.String({ minLength: 1 })),
    cwd: Type.Optional(Type.String({ minLength: 1 })),
    focus: Type.Optional(Type.String({ minLength: 1 })),
    claim: Type.Optional(Type.String({ minLength: 1 })),
    describe: Type.Optional(Type.String({ maxLength: 280 })),
    state: Type.Optional(Type.Union([Type.Literal("running"), Type.Literal("idle")])),
    writable: Type.Optional(Type.Boolean()),
    topLevel: Type.Optional(Type.Boolean()),
    offset: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  },
  { additionalProperties: false },
);
type Query = Static<typeof query>;

function scope({ host, search }: Query, routes: PeerRoutes) {
  const route = splitAddress(routes.agent(search ?? ""), host === undefined ? undefined : routes.host(host));
  const term = bareName(route.agent).toLowerCase();
  if (search && !term) throw new Error("Use a name, UUID or address.");
  return { host: route.host, term };
}

function topLevel(a: NetworkAgent) {
  return !!a.lifted || !(a.parent || a.startedBy);
}
function rank(a: NetworkAgent, b: NetworkAgent) {
  return Number(topLevel(b)) - Number(topLevel(a)) || (b.activeAt ?? "").localeCompare(a.activeAt ?? "");
}
function contains(value: string | undefined, filter: string | undefined) {
  return !filter || value?.toLowerCase().includes(filter.toLowerCase());
}
function matches(a: NetworkAgent, { cwd, focus, claim, state, topLevel: root }: Query) {
  if (state && state !== a.state) return false;
  if (!contains(a.cwd, cwd) || !contains(a.focus, focus)) return false;
  if (!contains(a.claim?.text, claim)) return false;
  return root === undefined || root === topLevel(a);
}
function roster(peer: NetworkPeer, self: NetworkDirectory["self"], term: string, filters: Query, caller?: string) {
  const exact = z.regexes.uuid().test(term);
  const mine = peer.owner === self.owner;
  const local = peer.id === self.id;
  // Legacy directories arrive oldest first without timestamps. Reverse before
  // the stable sort for a newest-created fallback, including equal times.
  const agents = peer.agents
    .filter((a) => (exact ? a.id === term : a.name.toLowerCase().includes(term)))
    .filter((a) => matches(a, filters))
    .reverse()
    .sort(rank)
    .map((a) => ({
      ...a,
      address: `${peer.id}/${a.id}`,
      writable: mine || a.visibility === "write",
      ...(local && caller === a.id && { self: true }),
    }))
    .filter((a) => filters.writable === undefined || filters.writable === a.writable);
  return { ...peer, alias: peerAlias(peer), mine, local, agents };
}
type Host = ReturnType<typeof roster>;
type Agent = Host["agents"][number];

// Keep complete rows, including addresses, status and origin. Reserve room for
// at least one maximum-sized name and focus even with a huge host roster.
function headers(hosts: Host[], offset: number) {
  let space = 32000;
  const rows = [];
  for (const { agents, ...host } of hosts) {
    const row = { ...host, count: agents.length, agents: [] as Agent[], nextOffset: offset };
    const cost = JSON.stringify(row).length + 10;
    if (space - cost < 10000) break;
    space -= cost;
    rows.push(row);
  }
  return { rows, space };
}
function page(hosts: Host[], offset: number) {
  let { rows, space } = headers(hosts, offset);
  // Round-robin the available slots, returning unused shares to busy hosts.
  let shown = 0;
  while (shown < 64) {
    const before = shown;
    for (const [i, row] of rows.entries()) {
      const agent = hosts[i]!.agents[row.nextOffset];
      if (!agent) continue;
      const { cwd, ...rest } = agent;
      const example = cwd && cwd.length > 512 ? rest : agent;
      const cost = JSON.stringify(example).length + 1;
      if (cost > space) continue;
      row.agents.push(example);
      row.nextOffset++;
      space -= cost;
      if (++shown === 64) break;
    }
    if (before === shown) break;
  }
  return rows.map(({ nextOffset, ...row }) => ({ ...row, ...(nextOffset < row.count && { nextOffset }) }));
}

function preview(hosts: Host[], offset: number, online: boolean) {
  if (!hosts.length)
    return online
      ? "Host not connected. Use peers({}) to check host IDs, not machine names."
      : "Network offline. Only local agents are available.";
  const rows = page(hosts, offset);
  const notes = [];
  if (!online) notes.push("Network offline; local agents only.");
  if (hosts.some((h) => !h.local && !h.online))
    notes.push("Remote directories marked online:false did not respond successfully; retry by host.");
  if (hosts.some((h) => h.local || h.online) && !hosts.some((h) => h.agents.length > offset))
    notes.push("No visible agents on this page. Try peers({}) without filters.");
  if (rows.some((h) => h.nextOffset !== undefined) || rows.length < hosts.length)
    notes.push(
      `Directory abbreviated (${rows.length}/${hosts.length} hosts). Narrow by host or search; continue a host with offset=nextOffset and the same filters. Full matches: POST /api/ops/peers with Accept: application/json.`,
    );
  return [JSON.stringify(rows), ...notes].join("\n");
}

// Do not let SDK coercion turn null into a deletion or drop a conflicting target.
function checkEdit(input: unknown) {
  if (!input || typeof input !== "object" || !("describe" in input)) return input;
  const { describe } = input;
  if (Object.keys(input).length !== 1 || typeof describe !== "string")
    throw new Error("Use describe alone with your own self-description, or an empty string to clear it.");
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(describe) || (describe && !describe.trim()))
    throw new Error("Use one line of text, or an empty string to clear your self-description.");
  return input;
}

export function peerDiscovery(
  directory: (localOnly?: boolean, hostId?: string) => Promise<NetworkDirectory>,
  routes: PeerRoutes,
  describe: (id: string, text: string) => NetworkAgent["claim"] | null,
) {
  return defineOperation({
    name: "peers",
    description:
      "Discover visible agents and hosts. Host accepts peer ID or user@machine alias. Use address directly. Search name, UUID or address; claim filters self-reported text. Use describe alone to set your own visible claim (empty clears).",
    parameters: query,
    prepareArguments: checkEdit,
    async run(caller, filters) {
      if (filters.describe !== undefined) {
        const id = caller.trajectory?.id;
        if (!id) throw new Error("Only an agent can set its own self-description.");
        const claim = describe(id, filters.describe.trim());
        return { claim, text: claim ? "Self-description set for readers of this agent." : "Self-description cleared." };
      }
      const { host, term } = scope(filters, routes);
      if (filters.offset && !host) throw new Error("Supply a host ID to continue from nextOffset.");
      const { self, online, agents, peers } = await directory(false, host);
      const hosts = [{ ...self, online, agents }, ...peers]
        .filter((p) => !host || host === p.id)
        .map((p) => roster(p, self, term, filters, caller.trajectory?.id))
        .sort((a, b) => Number(!a.agents.length) - Number(!b.agents.length));
      return { ...(caller.fullResult && { hosts }), text: preview(hosts, filters.offset ?? 0, online) };
    },
  });
}
