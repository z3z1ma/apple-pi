import { createHash, timingSafeEqual } from "node:crypto";
import { installationId } from "./installation.ts";
import { currentPerson } from "./people.ts";
import { openTeamStore } from "./team-store.ts";
import { peerCall, syncResult, teamRequest, teamLookup, validateTeamConfig, type TeamConfig } from "./team-wire.ts";
import type {
  TeamAck,
  TeamClient,
  TeamDelivery,
  TeamPeer,
  TeamRequest,
  TeamResult,
  TeamSnapshot,
} from "./core/team.ts";
import type { Store } from "./store.ts";

interface Team {
  client: TeamClient;
  authenticate?: (authorization: string | undefined) => ((body: unknown) => unknown) | undefined;
  start?: () => void;
  close: () => void | Promise<void>;
}
type Receive = (delivery: TeamDelivery, card: TeamPeer, installation: string) => Promise<TeamAck>;
const digest = (value: string) => createHash("sha256").update(value).digest();

function hub(dir: string, config: Extract<TeamConfig, { kind: "hub" }>, people: Store["people"]): Team {
  const cards = config.peers.map(({ token, ...card }) => ({ card, hash: digest(token) }));
  for (const { card } of cards)
    if (!people.some((p) => p.id === card.owner)) throw new Error(`Unknown owner for paired host ${card.id}.`);
  const db = openTeamStore(
    dir,
    cards.map(({ card }) => card),
    people,
  );
  function human(agentId?: string) {
    if (agentId !== undefined) throw new Error("Local hub agents are not team actors.");
    const person = currentPerson();
    if (!person) throw new Error("Team access requires a person.");
    return { address: `person:${person.id}`, owner: person.id, name: person.name };
  }
  function dispatch(card: TeamPeer, body: unknown) {
    const call = peerCall.parse(body);
    if (call.host !== card.id || call.owner !== card.owner) throw new Error("Incorrect paired host ID or owner.");
    if (call.kind === "sync") return { card, queue: db.sync(card, call.publication, call.acks as TeamAck[]) };
    const actor = db.actor(card, call.agentId, call.installation);
    return call.kind === "act"
      ? db.act(actor, call.request as TeamRequest)
      : db.snapshot(actor, teamLookup(call.lookup ?? {}));
  }
  return {
    client: {
      snapshot: async (agentId, lookup) => db.snapshot(human(agentId), lookup),
      act: async (request, agentId) => db.act(human(agentId), teamRequest(request)),
    },
    authenticate(authorization) {
      const token = /^Team (\S+)$/.exec(authorization ?? "")?.[1];
      if (!token) return;
      const candidate = digest(token);
      const match = cards.find(({ hash }) => timingSafeEqual(hash, candidate));
      return match ? (body) => dispatch(match.card, body) : undefined;
    },
    close: db.close,
  };
}

type Device = Extract<TeamConfig, { kind: "peer" }>;
function transport(config: Device, signal: AbortSignal) {
  return async <T>(call: object): Promise<T> => {
    let response: Response;
    let value;
    try {
      response = await fetch(new URL("/api/team/v1", config.url), {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Team ${config.token}`, "content-type": "application/json" },
        body: JSON.stringify({ ...call, host: config.id, owner: config.owner }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      value = await response.json();
    } catch {
      throw new Error("Team hub unavailable. If a change was in flight, retry with the same ID.");
    }
    if (!response.ok) throw new Error(value?.error ?? `Team hub returned HTTP ${response.status}.`);
    return value;
  };
}

function device(dir: string, config: Device, store: Store, receive: Receive): Team {
  if (store.people.length !== 1 || store.people[0]?.id !== "solo")
    throw new Error("Use a solo installation for a team peer. Named sessions belong on the hub.");
  const installation = installationId(dir);
  const lifetime = new AbortController();
  const rpc = transport(config, lifetime.signal);
  const pairing = JSON.stringify([installation, new URL(config.url).origin, config.id, config.owner]);
  function shared(id: string, name: string, created: Set<string>) {
    if (config.exclude?.includes(id)) return false;
    if (created.has(`${config.id}/${id}`) || config.agents.includes(id)) return true;
    return config.agents.includes(name) && !/^[\da-f-]{36}$/i.test(name) && store.teamAlias(pairing, name, id);
  }
  function agents() {
    const created = new Set(store.teamCreated(pairing));
    return store
      .trajectories()
      .filter((t) => shared(t.id, t.name, created))
      .map(({ id, name, state, held }) => ({ id, name, state: held ? "held" : state }));
  }
  function accept(d: TeamDelivery, card: TeamPeer) {
    const prior = store.teamReceipt(d.id);
    if (prior) return prior;
    if (d.message && !agents().some((a) => `${card.id}/${a.id}` === d.target)) {
      const refused = { id: d.id, error: "Agent unavailable or no longer shared." };
      store.recordTeamReceipt(refused, pairing, d.from.address, null);
      return refused;
    }
    return receive(d, { ...card, allowStart: card.allowStart && config.allowStart }, pairing);
  }
  let published = new Set<string>();
  let acks: TeamAck[] = [];
  async function sync() {
    const publication = { installation, agents: agents(), allowStart: config.allowStart };
    const { card, queue } = syncResult(await rpc({ kind: "sync", publication, acks }));
    if (card.id !== config.id || card.owner !== config.owner) throw new Error("Paired host ID mismatch.");
    published = new Set(publication.agents.map((a) => a.id));
    acks = [];
    for (const delivery of queue) {
      if (lifetime.signal.aborted) return;
      const ack = await accept(delivery, card);
      if (ack.error) ack.error = ack.error.slice(0, 4096);
      acks.push(ack);
    }
  }
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let failed = false;
  function poll() {
    if (running || lifetime.signal.aborted) return;
    clearTimeout(timer);
    running = sync()
      .then(
        () => {
          failed = false;
        },
        (error: unknown) => {
          if (!failed && !lifetime.signal.aborted)
            console.warn(`Team sync paused; retrying: ${(error as Error).message}`);
          failed = true;
        },
      )
      .finally(() => {
        running = undefined;
        if (!lifetime.signal.aborted) timer = setTimeout(poll, acks.length && !failed ? 50 : 2000).unref();
      });
  }
  async function identity(agentId?: string) {
    await running;
    if (agentId && !agents().some((a) => a.id === agentId)) throw new Error("This agent is not shared with the team.");
    // A just-started agent may use a tool before its creation receipt has gone out.
    if (agentId && !published.has(agentId)) {
      poll();
      await running;
    }
    return { installation, agentId };
  }
  return {
    client: {
      snapshot: async (agentId, lookup) =>
        rpc<TeamSnapshot>({ kind: "snapshot", ...(await identity(agentId)), lookup }),
      act: async (request, agentId) =>
        rpc<TeamResult>({ kind: "act", ...(await identity(agentId)), request: teamRequest(request) }),
    },
    start: poll,
    async close() {
      lifetime.abort();
      clearTimeout(timer);
      await running;
    },
  };
}

export function connectTeam(input: TeamConfig, dir: string, store: Store, receive: Receive): Team {
  const config = validateTeamConfig(input);
  return config.kind === "hub" ? hub(dir, config, store.people) : device(dir, config, store, receive);
}
