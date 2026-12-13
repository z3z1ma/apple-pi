import { Type } from "typebox";
import { z } from "zod";
import { resolve } from "./network-mail.ts";
import { eventStreams } from "./select-stream.ts";
import { originFilter } from "./select-records.ts";
import { bareName } from "./core/trajectory-name.ts";
import type { RunCompletion } from "./diagnostics.ts";
import { networkScope } from "./network-mail-store.ts";
import { remoteRuns, runServer, watchRuns } from "./network-runs.ts";
import type { Network, PeerConfig } from "./network-transport.ts";
import { defineOperation } from "./operations.ts";
import { splitAddress, peerAlias, type PeerRoutes } from "./peer-address.ts";
import { activeRemoteFilters, visitSelect, type RunFilter } from "./select.ts";
import type { Store } from "./store.ts";

function prepareAddresses(
  store: Store,
  config: PeerConfig,
  network: () => Network,
  routes: PeerRoutes,
  input: Parameters<typeof visitSelect>[1],
  signal?: AbortSignal,
) {
  const pending: (() => Promise<void>)[] = [];
  const lookups = new Map<string, Promise<string>>();
  async function address(value: string, own: boolean) {
    value = routes.agent(value);
    const { host, agent } = splitAddress(value);
    if (!host || host === config.id) return value.trim();
    const net = network();
    const peer = net.peers().find((p) => p.id === host);
    if (own && peer && peer.owner !== net.self.owner) throw new Error("Only your own machines can read runs.");
    const name = bareName(agent);
    if (z.uuid().safeParse(name).success) return `${host}/${name.toLowerCase()}`;
    if (!peer) throw new Error(`Peer ${host} offline; use host/UUID or wait for the peer.`);
    if (!lookups.has(value)) lookups.set(value, resolve(net, host, name, signal));
    return `${host}/${await lookups.get(value)!}`;
  }
  function prepareOrigin(filter: { host?: string }) {
    const host = routes.host(filter.host!);
    if (host === config.id) {
      delete filter.host;
      return;
    }
    const peer = network()
      .peers()
      .find((p) => p.id === host);
    if (peer && peer.owner !== config.owner) throw new Error("Only your own machines can read records.");
    filter.host = host;
  }
  const prepared = visitSelect(store, input, (event) => {
    if ("message" in event && event.message.from?.includes("/")) {
      const from = event.message.from;
      pending.push(async () => {
        event.message.from = await address(from, false);
      });
    }
    if ("run_completion" in event) {
      const filter = event.run_completion;
      pending.push(async () => {
        filter.agent = await address(filter.agent, true);
      });
    }
    if ("peer" in event) event.peer.host = routes.lookup(event.peer.host) ?? event.peer.host;
    if ("agent_idle" in event)
      pending.push(async () => {
        event.agent_idle = await address(event.agent_idle, false);
      });
    const filter = originFilter(event);
    if (filter?.host) prepareOrigin(filter);
  });
  async function worker() {
    for (let job; (job = pending.shift());) {
      signal?.throwIfAborted();
      await job();
    }
  }
  return Promise.all(Array.from({ length: Math.min(8, pending.length) }, worker)).then(() => prepared);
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
  routes: PeerRoutes,
) {
  const scope = networkScope(config, installation);
  const server = runServer(store, config, scope);
  const streams = eventStreams(network, changed);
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
    event: streams.event,
    completion: (filter) => client.matches.get(JSON.stringify(filter)),
  };
  return {
    receive: server.receive,
    prepare: (input: Parameters<typeof visitSelect>[1], signal?: AbortSignal) =>
      prepareAddresses(store, config, network, routes, input, signal),
    runs: (host: string, agent: string, signal?: AbortSignal) => remoteRuns(network(), host, agent, signal),
    routes,
    self: config.id,
    start() {
      started = true;
    },
    changed() {
      if (!started) return;
      server.changed();
      const { filters, events } = activeRemoteFilters(store, scope);
      client.reconcile(filters);
      streams.reconcile(events);
    },
    close() {
      started = false;
      client.close();
      streams.close();
      delete store.selectNetwork.current;
    },
  };
}

export function runsOperation(store: Store, watches?: ReturnType<typeof networkSelect>) {
  const self = watches?.self ?? "local";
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
      const target = agent === undefined || !watches ? undefined : splitAddress(agent);
      if (target?.host && watches && target.host !== watches.self) {
        const result = await watches.runs(target.host, target.agent, signal);
        return { text: JSON.stringify(result), ...result };
      }
      const t = agent === undefined ? caller.trajectory : store.requireTrajectory(agent, "history");
      if (!t) throw new Error("Name an agent.");
      const completions = store.runCompletions(t.id);
      const cursor = store.coordination.runCursor(t.id);
      const address = `${self}/${t.id}`;
      return { text: JSON.stringify({ cursor, completions }), address, cursor, completions };
    },
  });
}
