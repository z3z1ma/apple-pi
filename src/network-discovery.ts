import { Type, type Static } from "typebox";
import { z } from "zod";
import { readable, writable, type NetworkAgent, type NetworkDirectory, type NetworkPeer } from "./core/network.ts";
import { bareName } from "./core/trajectory-name.ts";
import { defineOperation } from "./operations.ts";
import { splitAddress, peerAlias, hostPattern, type PeerRoutes } from "./peer-address.ts";

const query = Type.Object(
  {
    host: Type.Optional(Type.String({ pattern: hostPattern })),
    search: Type.Optional(Type.String({ minLength: 1 })),
    exact: Type.Optional(Type.Boolean()),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 64 })),
    readable: Type.Optional(Type.Boolean()),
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
  const term = bareName(route.agent);
  if (search && !term) throw new Error("Use a name, UUID or address.");
  return { host: route.host, term };
}

function topLevel(a: NetworkAgent) {
  return !!a.detached || !(a.parent || a.startedBy);
}
function rank(a: NetworkAgent, b: NetworkAgent) {
  return Number(topLevel(b)) - Number(topLevel(a)) || (b.activeAt ?? "").localeCompare(a.activeAt ?? "");
}
function contains(value: string | undefined, filter: string | undefined) {
  return !filter || value?.toLowerCase().includes(filter.toLowerCase());
}
// Only normalized filters go on the wire. Neither caller identity nor authority
// can be selected by a directory query; derive both from the connection.
export const directoryQuery = z.strictObject({
  term: z.string(),
  exact: z.boolean().optional(),
  cwd: z.string().optional(),
  focus: z.string().optional(),
  claim: z.string().optional(),
  state: z.enum(["idle", "running"]).optional(),
  topLevel: z.boolean().optional(),
  readable: z.boolean().optional(),
  writable: z.boolean().optional(),
  offset: z.int().nonnegative(),
  limit: z.int().min(1).max(64).optional(),
  compact: z.boolean(),
});
type Filters = z.infer<typeof directoryQuery>;
type Page = { count?: number; available?: boolean };
export type Directory = (
  localOnly?: boolean,
  hostId?: string,
  filters?: Filters,
  signal?: AbortSignal,
) => Promise<Omit<NetworkDirectory, "peers"> & { peers: (NetworkPeer & Page)[] }>;

function matches(a: NetworkAgent, { cwd, focus, claim, state, topLevel: root }: Filters) {
  if (state && state !== a.state) return false;
  if (!contains(a.cwd, cwd) || !contains(a.focus, focus)) return false;
  if (!contains(a.claim?.text, claim)) return false;
  return root === undefined || root === topLevel(a);
}
// Exact names follow the same ASCII case folding as the store's unique index.
export function fold(name: string) {
  return name.replace(/[A-Z]/g, (c) => c.toLowerCase());
}
export function filterDirectory(rows: NetworkAgent[], mine: boolean, filters: Filters) {
  const { term, offset, limit } = filters;
  const uuid = z.regexes.uuid().test(term);
  const search = filters.exact ? fold(term) : term.toLowerCase();
  const agents = rows
    .filter((a) =>
      uuid
        ? a.id === term.toLowerCase()
        : filters.exact
          ? fold(a.name) === search
          : a.name.toLowerCase().includes(search),
    )
    .filter((a) => filters.writable === undefined || filters.writable === (mine || writable(a.visibility)))
    .filter((a) => filters.readable === undefined || filters.readable === (mine || readable(a.visibility)))
    .filter((a) => matches(a, filters))
    .reverse()
    .sort(rank);
  return { count: agents.length, agents: agents.slice(offset, limit === undefined ? undefined : offset + limit) };
}
function roster(peer: NetworkPeer & Page, self: NetworkDirectory["self"], filters: Filters, caller?: string) {
  const mine = peer.owner === self.owner;
  const local = peer.id === self.id;
  const page =
    peer.count === undefined ? filterDirectory(peer.agents, mine, filters) : { count: peer.count, agents: peer.agents };
  const agents = page.agents.map((a) => ({
    ...a,
    address: `${peer.id}/${a.id}`,
    readable: mine || readable(a.visibility),
    writable: mine || writable(a.visibility),
    ...(local && caller === a.id && { self: true }),
  }));
  const next = filters.offset + agents.length;
  return {
    ...peer,
    alias: peerAlias(peer),
    mine,
    local,
    available: peer.available ?? true,
    count: page.count,
    agents,
    ...(next < page.count && { nextOffset: next }),
  };
}
type Host = ReturnType<typeof roster>;
type Agent = Host["agents"][number];

// Keep complete rows, including addresses, status and origin. Reserve room for
// at least one maximum-sized name and focus even with a huge host roster.
function headers(hosts: Host[], offset: number) {
  let space = 32000;
  const rows = [];
  for (const host of hosts) {
    const row = { ...host, agents: [] as Agent[], nextOffset: offset };
    const cost = JSON.stringify(row).length + 10;
    if (space - cost < 10000) break;
    space -= cost;
    rows.push(row);
  }
  return { rows, space };
}
function page(hosts: Host[], offset: number, { offset: start, compact }: Filters) {
  const limit = compact ? 16 : 64;
  let { rows, space } = headers(hosts, offset);
  // Round-robin the available slots, returning unused shares to busy hosts.
  let shown = 0;
  while (shown < limit) {
    const before = shown;
    for (const [i, row] of rows.entries()) {
      const agent = hosts[i]!.agents[row.nextOffset - start];
      if (!agent) continue;
      const { cwd, ...rest } = agent;
      const example = cwd && cwd.length > 512 ? rest : agent;
      const cost = JSON.stringify(example).length + 1;
      if (cost > space) continue;
      row.agents.push(example);
      row.nextOffset++;
      space -= cost;
      if (++shown === limit) break;
    }
    if (before === shown) break;
  }
  return rows.map(({ nextOffset, ...row }) => ({ ...row, ...(nextOffset < row.count && { nextOffset }) }));
}

function preview(hosts: Host[], offset: number, online: boolean, filters: Filters) {
  if (!hosts.length)
    return online
      ? "Host not connected. Use peers({}) to check host IDs, not machine names."
      : "Network offline. Only local agents are available.";
  const rows = page(hosts, offset, filters);
  const notes = [];
  if (!online) notes.push("Network offline; local agents only.");
  if (hosts.some((h) => !h.local && !h.online)) notes.push("Previously seen hosts marked online:false are offline.");
  if (hosts.some((h) => h.online && !h.available))
    notes.push("Directory unavailable (available:false); retry by host.");
  if (hosts.some((h) => h.available) && !hosts.some((h) => h.count > offset))
    notes.push("No visible agents on this page. Try peers({}) without filters.");
  if (rows.some((h) => h.nextOffset !== undefined) || rows.length < hosts.length)
    notes.push(
      `Directory abbreviated (${rows.length}/${hosts.length} hosts). Narrow by host or search; continue a host with offset=nextOffset and the same filters. Full matches: POST /api/tools/peers without limit with Accept: application/json.`,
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

function prepare(filters: Query, routes: PeerRoutes, compact: boolean) {
  const { host, term } = scope(filters, routes);
  if (filters.offset && !host) throw new Error("Supply a host ID to continue from nextOffset.");
  if (filters.exact && !term) throw new Error("Use exact with search.");
  const { host: _host, search: _search, describe: _describe, offset = 0, limit, ...rest } = filters;

  const request = {
    ...rest,
    term,
    compact,
    offset: compact || limit ? offset : 0,
    limit: limit ?? (compact ? 16 : undefined),
  };
  return { host, offset, request };
}

export function peerDiscovery(
  directory: Directory,
  routes: PeerRoutes,
  describe: (id: string, text: string) => NonNullable<NetworkAgent["claim"]> | null,
) {
  return defineOperation({
    name: "peers",
    description:
      "Discover visible agents and hosts. Host accepts peer ID or user@machine alias. Use address directly. Search name (exact optional), UUID or address; limit per host; claim filters self-reported text. Use describe alone to set your own visible claim (empty clears).",
    parameters: query,
    prepareArguments: checkEdit,
    async run(caller, filters, signal) {
      if (filters.describe !== undefined) {
        const id = caller.trajectory?.id;
        if (!id) throw new Error("Only an agent can set its own self-description.");
        const claim = describe(id, filters.describe.trim());
        return {
          claim,
          text: claim ? "Self-description set for those who can discover this agent." : "Self-description cleared.",
        };
      }
      const { host, offset, request } = prepare(filters, routes, !caller.fullResult);
      const { self, online, agents, peers } = await directory(false, host, request, signal);
      const hosts = [{ ...self, online, agents }, ...peers]
        .filter((p) => !host || host === p.id)
        .map((p) => roster(p, self, request, caller.trajectory?.id))
        .sort((a, b) => Number(!a.agents.length) - Number(!b.agents.length));
      const text = preview(hosts, offset, online, request);
      return caller.fullResult ? { hosts, online, text } : { text };
    },
  });
}
