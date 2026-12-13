import { Type } from "typebox";
import { z } from "zod";
import type { NetworkDirectory } from "./core/network.ts";
import { bareName } from "./core/trajectory-name.ts";
import type { RunCompletion } from "./diagnostics.ts";
import { networkScope } from "./network-mail-store.ts";
import { remoteRuns, runServer, watchRuns } from "./network-runs.ts";
import type { Network, PeerConfig } from "./network-transport.ts";
import { defineOperation } from "./operations.ts";
import { splitAddress, peerAlias, type PeerRoutes } from "./peer-address.ts";
import { activeRunFilters, visitSelect, type RunFilter } from "./select.ts";
import type { Store } from "./store.ts";

type Directory = (localOnly?: boolean, hostId?: string) => Promise<NetworkDirectory>;

function prepareAddresses(
  store: Store,
  config: PeerConfig,
  network: () => Network,
  directory: Directory,
  routes: PeerRoutes,
  input: Parameters<typeof visitSelect>[1],
) {
  const pending: (() => Promise<void>)[] = [];
  const lookups = new Map<string, Promise<NetworkDirectory>>();
  async function address(value: string, own: boolean) {
    value = routes.agent(value);
    const { host, agent } = splitAddress(value);
    if (!host || host === config.id) return value.trim();
    const net = network();
    const peer = net.peers().find((p) => p.id === host);
    if (own && peer && peer.owner !== net.self.owner) throw new Error("Only your own machines can read runs.");
    const name = bareName(agent);
    if (z.uuid().safeParse(name).success) return `${host}/${name}`;
    if (!peer) throw new Error(`Peer ${host} offline; use host/UUID or wait for the peer.`);
    return resolveName(host, name);
  }
  async function resolveName(host: string, name: string) {
    if (!lookups.has(host)) lookups.set(host, directory(false, host));
    const rows = (await lookups.get(host)!).peers.find((p) => p.id === host)?.agents ?? [];
    const matches = rows.filter((a) => a.name.toLowerCase() === name.toLowerCase());
    if (matches.length !== 1)
      throw new Error(`Expected one visible agent named ${name} on ${host}. Use peers and its exact UUID.`);
    return `${host}/${matches[0]!.id}`;
  }
  function checkIdle(host: string | undefined) {
    if (host && host !== config.id) throw new Error("Use run_completion with a runs cursor for remote agents.");
  }
  const prepared = visitSelect(store, input, (event) => {
    if ("message" in event && event.message.from?.includes("/")) {
      const from = event.message.from;
      pending.push(async () => {
        event.message.from = await address(from, false);
      });
    }
    if ("run_completion" in event && event.run_completion.agent.includes("/")) {
      const filter = event.run_completion;
      pending.push(async () => {
        filter.agent = await address(filter.agent, true);
      });
    }
    if ("peer" in event) event.peer.host = routes.lookup(event.peer.host) ?? event.peer.host;
    if ("agent_idle" in event) {
      event.agent_idle = routes.agent(event.agent_idle);
      const { host } = splitAddress(event.agent_idle);
      checkIdle(host);
    }
  });
  return Promise.all(pending.map((run) => run())).then(() => prepared);
}

// One outstanding query per peer/batch, shared among waiters. Only immutable
// matches are cached, and only for as long as a local predicate needs them.
function subscriptions(network: () => Network, changed: () => void) {
  const matches = new Map<string, RunCompletion>();
  const pending = new Map<string, AbortController>();
  function cancel(key: string) {
    pending.get(key)?.abort();
    pending.delete(key);
  }
  async function subscribe(host: string, batch: RunFilter[], key: string) {
    const controller = new AbortController();
    const { signal } = controller;
    pending.set(key, controller);
    try {
      const records = await watchRuns(network(), host, batch, signal);
      if (signal.aborted) return;
      for (const { key, record } of records) matches.set(key, record);
      pending.delete(key);
      changed();
    } catch {
      if (signal.aborted) return;
      // Busy or incompatible peer: no fabricated outcome, no tight loop.
      const retry = setTimeout(() => {
        pending.delete(key);
        changed();
      }, 5000);
      signal.addEventListener("abort", () => clearTimeout(retry), { once: true });
    }
  }
  function reconcile(filters: RunFilter[]) {
    const wanted = new Map(filters.map((f) => [JSON.stringify(f), f]));
    for (const key of matches.keys()) if (!wanted.has(key)) matches.delete(key);
    const net = network();
    const byHost = new Map(
      net
        .peers()
        .filter((p) => p.owner === net.self.owner)
        .map((p) => [p.id, [] as RunFilter[]]),
    );
    for (const [key, filter] of wanted) {
      if (!matches.has(key)) byHost.get(splitAddress(filter.agent).host!)?.push(filter);
    }
    sync(byHost);
  }
  function sync(byHost: Map<string, RunFilter[]>) {
    const keep = new Set<string>();
    for (const [host, group] of byHost) {
      for (let i = 0; i < group.length; i += 1024) {
        const batch = group.slice(i, i + 1024);
        const key = JSON.stringify(batch);
        keep.add(key);
        if (!pending.has(key)) void subscribe(host, batch, key);
      }
    }
    for (const key of pending.keys()) if (!keep.has(key)) cancel(key);
  }
  return {
    matches,
    reconcile,
    close() {
      for (const key of pending.keys()) cancel(key);
      matches.clear();
    },
  };
}

export function networkSelect(
  store: Store,
  config: PeerConfig,
  installation: string,
  network: () => Network,
  changed: () => void,
  directory: Directory,
  routes: PeerRoutes,
) {
  const scope = networkScope(config, installation);
  const server = runServer(store, config);
  const client = subscriptions(network, changed);
  let started = false;
  store.selectNetwork.current = {
    scope,
    self: config.id,
    online: (host) => {
      if (!started) return undefined;
      const net = network();

      if (host === config.id) return net.online();
      // No roster yet (including during reconnect) is not evidence a remote peer is offline.
      return net.online() ? net.peers().some((p) => p.id === host || peerAlias(p) === host) : undefined;
    },
    completion: (filter) => client.matches.get(JSON.stringify(filter)),
  };
  return {
    receive: server.receive,
    prepare: (input: Parameters<typeof visitSelect>[1]) =>
      prepareAddresses(store, config, network, directory, routes, input),
    runs: (host: string, agent: string, signal?: AbortSignal) => remoteRuns(network(), host, agent, signal),
    routes,
    self: config.id,
    start() {
      started = true;
    },
    changed() {
      if (!started) return;
      server.changed();
      client.reconcile(activeRunFilters(store, scope));
    },
    close() {
      started = false;
      client.close();
      delete store.selectNetwork.current;
    },
  };
}

export function runsOperation(store: Store, watches?: ReturnType<typeof networkSelect>) {
  const canonical = (value: string | undefined) =>
    value === undefined || !watches ? value : watches.routes.agent(value);
  return defineOperation({
    name: "runs",
    description: watches
      ? "Read run completions newest first and the latest cursor (including an active run) on your machines. Defaults to yourself."
      : "Read a trajectory's structured run completions, newest first, and its latest run cursor (including an active run). Defaults to your own trajectory. This does not wake anyone.",
    parameters: Type.Object({ agent: Type.Optional(Type.String()) }),
    async run(caller, { agent }, signal) {
      agent = canonical(agent);
      const target = agent === undefined ? undefined : splitAddress(agent);
      if (target?.host && target.host !== watches?.self) {
        if (!watches) throw new Error("Remote runs require a network peer.");
        const result = await watches.runs(target.host, target.agent, signal);
        return { text: JSON.stringify(result), ...result };
      }
      const t = agent === undefined ? caller.trajectory : store.requireTrajectory(agent);
      if (!t) throw new Error("Name an agent.");
      const completions = store.runCompletions(t.id);
      const cursor = store.coordination.runCursor(t.id);
      return { text: JSON.stringify({ cursor, completions }), cursor, completions };
    },
  });
}
