import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { Peer } from "./core/network.ts";
import { isNameWord } from "./core/trajectory-name.ts";
import { retryKey, hostPattern, type PeerRoutes } from "./peer-address.ts";
import { networkScope } from "./network-mail-store.ts";
import type { Network, PeerConfig } from "./network-transport.ts";
import { defineOperation, type Operation } from "./operations.ts";
import { parameters } from "./parameters.ts";
import type { Store, Trajectory } from "./store.ts";

const strict = { additionalProperties: false };
const host = Type.String({ pattern: "^[a-zA-Z0-9_-]{1,64}$" });
const key = Type.String({ minLength: 1, maxLength: 128, pattern: "^\\S+$" });
const uuid = Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$" });
const agent = Type.Object({ id: uuid, name: Type.String({ minLength: 1, maxLength: 1024 }) }, strict);
const fields = parameters.spawn.properties;
const routed = Type.Object(
  { ...fields, host: Type.Optional(Type.String({ pattern: hostPattern })), id: Type.Optional(key) },
  strict,
);
const request = Type.Object(
  {
    sender: agent,
    id: key,
    host,
    cwd: Type.String({ minLength: 1, maxLength: 4096 }),
    message: Type.String({ minLength: 1, maxLength: 16384 }),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    model: fields.model,
    effort: fields.effort,
    budget: Type.Optional(Type.Object(fields.budget.properties, strict)),
    deadline: fields.deadline,
  },
  strict,
);
type Request = Static<typeof request>;
interface Hooks {
  routes: PeerRoutes;
  installation: string;
  insert: (args: Pick<Request, "name" | "cwd" | "model" | "effort" | "budget" | "deadline">) => Trajectory;
  added: (name: string) => void;
  spawned: (peer: Peer, id: string) => void;
  deliver: (t: Trajectory) => Promise<void>;
}

// Reject before SDK argument coercion or stripping. A remote request must never
// turn into a local start, even on a host without a configured network.
function localArguments<T>(input: T) {
  if (input && typeof input === "object" && ("host" in input || "id" in input))
    throw new Error("Remote spawn requires a network peer. Omit host and id to spawn locally.");
  return input;
}

export function standaloneSpawn(local: Operation<"spawn">, routes: PeerRoutes): Operation<"spawn"> {
  return {
    ...local,
    parameters: Type.Object({ ...fields, host: routed.properties.host }, strict),
    prepareArguments(input) {
      if (input && typeof input === "object" && "host" in input) {
        const { host, ...params } = input;
        if (typeof host === "string" && host && routes.lookup(host) === "local") return localArguments(params);
      }
      return localArguments(input);
    },
  };
}

function route(input: unknown) {
  if (input && typeof input === "object" && "host" in input) {
    if (typeof input.host !== "string" || ("id" in input && typeof input.id !== "string"))
      throw new Error("Use a host ID and, optionally, a unique retry id.");
    return input;
  }
  return localArguments(input);
}

function check(body: unknown): asserts body is Request {
  if (!Value.Check(request, body) || !isNameWord(body.sender.name) || !body.message.trim() || !isAbsolute(body.cwd))
    throw new Error(
      "Remote spawn needs an absolute cwd on the destination and a nonempty message. No task, namespace or attachments.",
    );
}

function digest({ id, owner, host, user }: Peer, { cwd, message, name, model, effort, budget, deadline }: Request) {
  const peer = [id, owner, host, user];
  const options = [cwd, message, name, model, effort, budget && [budget.responses, budget.usd], deadline];
  return createHash("sha256")
    .update(JSON.stringify([peer, options]))
    .digest("hex");
}

function destination(network: Network, body: Request) {
  const target = network.peers().find((p) => p.id === body.host);
  if (!target || target.owner !== network.self.owner || target.id === network.self.id)
    throw new Error("Spawn host must be an online peer of the same owner. Check peers.");
  return target;
}

async function start(network: Network, body: Request, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(15000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response = "";
  for await (const chunk of network.request(body.host, { kind: "spawn", body }, stop)) {
    response += chunk;
    if (response.length > 4096) throw new Error("Remote spawn receipt too large.");
  }
  const result: unknown = JSON.parse(response);
  if (!Value.Check(agent, result) || !isNameWord(result.name))
    throw new Error("Invalid remote spawn receipt. Retry unchanged.");
  const address = `${body.host}/${result.id}`;
  return { ...result, address, host: body.host, text: `Started ${result.name} on ${body.host}: ${address}.` };
}

export function networkSpawn(
  config: PeerConfig,
  network: () => Network,
  store: Store,
  local: Operation<"spawn">,
  hooks: Hooks,
) {
  const scope = networkScope(config, hooks.installation);
  const spawn = defineOperation({
    name: "spawn",
    description: local.description + " On another machine you own, give host and absolute cwd there. Returns address.",
    parameters: routed,
    prepareArguments: route,
    async run(caller, input, signal) {
      if (!("host" in input)) return local.run(caller, localArguments(input), signal);
      const { host, ...params } = input;
      const destinationId = hooks.routes.host(host as string);
      if (destinationId === config.id) return local.run(caller, localArguments(params), signal);
      if (!caller.trajectory) throw new Error("Only an agent can spawn via the network.");
      const { id, name } = caller.trajectory;
      // Remote starts are already top-level. Keep the wire format compatible with older peers.
      const body = {
        ...params,
        host: destinationId,
        id: retryKey(caller, input.id as string | undefined),
        sender: { id, name },
      };
      delete body.detach;
      check(body);
      const actor = store.trajectoryById(id);
      if (!actor || actor.retired_at || actor.held) throw new Error("A held or inactive agent cannot spawn remotely.");
      store.bases.checkedPath(actor);
      const link = network();
      const target = destination(link, body);
      store.networkSpawn(scope, id, body.id, digest(target, body)).reserve();
      try {
        const result = await start(link, body, signal);
        hooks.spawned(target, result.id);
        return result;
      } catch (error) {
        throw new Error(
          `${(error as Error).message} If uncertain, retry unchanged with id=${JSON.stringify(body.id)}.`,
        );
      }
    },
  });
  async function receive(from: Peer, body: unknown) {
    if (from.owner !== config.owner || from.id === config.id) throw new Error("Remote spawn requires the same owner.");
    check(body);
    if (body.host !== config.id) throw new Error("Wrong spawn destination.");
    const sender = `${from.id}/${body.sender.id}`;
    const receipt = store.networkSpawn(scope, sender, body.id, digest(from, body));
    if (receipt.prior) return receipt.prior;
    const t = store.transaction(() => {
      const created = hooks.insert(body);
      const text = `From: ${sender} (network agent ${JSON.stringify(body.sender.name)}, owner ${JSON.stringify(from.owner)}) · not local human authority · remote spawn\n\n${body.message}`;
      const mail = store.addFact(created.id, text, { wake: true });
      store.networkAttribute(mail.id, sender);
      store.taskExecution.defer(created.id);
      receipt.record(created);
      return created;
    });
    hooks.added(t.name);
    void hooks.deliver(t).catch(() => {});
    return { id: t.id, name: t.name };
  }
  return { spawn, receive };
}
