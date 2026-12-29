// Apple Pi requests are handled and authorized by the peers.
// The hub cannot create agents, store messages, manage tasks or serve a workspace.
import { networkPerspectives } from "./network-perspectives.ts";
import { canvasRooms } from "./canvas-rooms.ts";
import { codeRooms } from "./code-rooms.ts";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import { networkDecisions } from "./network-decisions.ts";
import { standaloneSend } from "./peer-send.ts";
import { networkHealth } from "./network-health.ts";
import { networkScope } from "./network-mail-store.ts";
import { installationId } from "./installation.ts";
import { standalonePeer, standaloneRoutes } from "./peer-address.ts";
import { createNetworkMail, standaloneTools } from "./network-mail.ts";
import { networkSelect } from "./network-select.ts";
import { networkSpawn, standaloneSpawn } from "./network-spawn.ts";
import { connectNetwork, type Network, type PeerConfig } from "./network-transport.ts";
import type { Store, Trajectory } from "./store.ts";
import type { Operation } from "./operations.ts";

interface Hooks {
  store: Store;
  stateDir: string;
  localSend: Operation<"send">;
  spawn: Operation<"spawn">;
  deliver: (target: Trajectory) => Promise<void>;
  added: (name: string) => void;
  changed: () => void;
  insert: Parameters<typeof networkSpawn>[4]["insert"];
}

type OwnerRequest = (
  input: unknown,
  signal: AbortSignal,
  binary: boolean | undefined,
  from: Peer,
) => AsyncIterable<string | Buffer>;
const envelope = z.strictObject({
  kind: z.enum(["canvas-room", "code-room", "mail", "directory-stream", "spawn", "decisions", "owner", "runs"]),
  body: z.unknown(),
});
function parseEnvelope(request: unknown) {
  const input = envelope.safeParse(request);
  if (!input.success) throw new Error("Expected an Apple Pi network request.");
  return input.data;
}
export function hostNetwork(config: PeerConfig | undefined, hooks: Hooks) {
  const { store, localSend, spawn, deliver, added, changed, insert } = hooks;
  if (!config) {
    const routes = standaloneRoutes();
    return {
      send: standaloneSend(store, localSend, routes),
      spawn: standaloneSpawn(spawn, routes),
      extra: standaloneTools(store, standalonePeer(), changed, routes),
      controls: [networkHealth()],
      watches: undefined,
      connection: undefined,
    };
  }
  if (store.people.length !== 1 || store.people[0]?.id !== "solo")
    throw new Error("Each network peer represents one human owner.");
  const installation = installationId(hooks.stateDir);
  let link: Network | undefined;
  let ownerApi: OwnerRequest | undefined;
  function network() {
    if (!link) throw new Error("Network is unavailable.");
    return link;
  }
  const mail = createNetworkMail({ config, installation, store, localSend, network, changed, deliver });
  const canvases = canvasRooms(network, store.canvases);
  const rooms = codeRooms(network, store, hooks.stateDir);
  const watches = networkSelect(store, config, installation, network, changed, mail.routes);
  const remote = networkSpawn(config, network, store, spawn, {
    installation,
    insert,
    added,
    deliver,
    routes: mail.routes,
    spawned: mail.subscriber.spawned,
  });
  const scope = networkScope(config, installation);
  const decisions = networkDecisions(store, scope, mail, network, changed);
  async function* receive(from: Peer, request: unknown, signal: AbortSignal, binary?: boolean) {
    const { kind, body } = parseEnvelope(request);
    if (kind === "directory-stream") {
      yield* mail.publisher.receive(from, body, signal);
      return;
    }
    if (kind === "runs") {
      yield* watches.receive(from, body, signal);
      return;
    }
    if (kind === "owner") {
      if (!ownerApi || from.owner !== network().self.owner)
        throw new Error("This workspace belongs to a different human.");
      yield* ownerApi(body, signal, binary, from);
      return;
    }
    const handlers = {
      "canvas-room": () => canvases.receive(from, body),
      "code-room": () => rooms.receive(from, body),
      mail: () => mail.receive(from, body),
      spawn: () => remote.receive(from, body),
      decisions: () => decisions.receive(from, body),
    };
    const result = await handlers[kind]();
    const text = JSON.stringify(result);
    const chunk = 128 * 1024;
    for (let offset = 0; offset < text.length; offset += chunk) yield text.slice(offset, offset + chunk);
  }
  const connection = {
    rooms,
    canvases,
    mail,
    watches,
    network,
    decisions,
    perspectives: networkPerspectives(store, scope, changed),
    start(api: OwnerRequest) {
      if (link) throw new Error("Network already started.");
      ownerApi = api;
      link = connectNetwork(config, receive, () => {
        mail.subscriber.reconcile();
        rooms.reconcile();
        canvases.reconcile();
        mail.startOutbox();
        changed();
      });
      mail.startOutbox();
      watches.start();
    },
    async close() {
      ownerApi = undefined;
      rooms.close();
      canvases.close();
      mail.closeCollaboration();
      mail.subscriber.close();
      watches.close();
      await mail.stopOutbox();
      await link?.close();
      link = undefined;
    },
  };
  return {
    send: mail.send,
    spawn: remote.spawn,
    extra: mail.extra,
    controls: [rooms.operation, ...mail.controls, networkHealth(network, store, scope)],
    watches,
    connection,
  };
}
export type HostNetwork = NonNullable<ReturnType<typeof hostNetwork>["connection"]>;
