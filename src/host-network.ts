// Everything about Apple Pi operations and authorization lives on the peers.
// The hub cannot create agents, store messages, manage tasks or serve a workspace.
import { canvasRooms } from "./canvas-rooms.ts";
import { codeRooms } from "./code-rooms.ts";
import { z } from "zod";
import type { NetworkDecision, Peer } from "./core/network.ts";
import type { ElicitationSpec } from "./core/elicitation.ts";
import type { createExtensions } from "./extensions.ts";
import { standaloneSend } from "./peer-send.ts";
import { networkHealth } from "./network-health.ts";
import { networkOperations } from "./network-operations.ts";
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
  extensions: () => ReturnType<typeof createExtensions>;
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
  kind: z.enum([
    "canvas-room",
    "code-room",
    "mail",
    "directory-stream",
    "spawn",
    "decisions",
    "owner",
    "runs",
    "operations",
  ]),
  body: z.unknown(),
});
function parseEnvelope(request: unknown) {
  const input = envelope.safeParse(request);
  if (!input.success) throw new Error("Expected an Apple Pi network request.");
  return input.data;
}
const summaries = z.array(
  z.object({
    type: z.enum(["consultation", "elicitation"]),
    id: z.int().positive(),
    title: z.string(),
    description: z.string().optional(),
    questions: z.array(z.string()),
  }),
);
function questions(spec?: ElicitationSpec) {
  return (spec?.fields ?? []).map((field) =>
    "options" in field ? `${field.label}: ${field.options.map((option) => option.label).join(" / ")}` : field.label,
  );
}
function pending(store: Store, agent: string): NetworkDecision[] {
  const forms = store.elicitations
    .pending()
    .filter((e) => e.requesterId === agent && !e.dismissed && e.status === "pending");
  const paired = new Set(forms.map((e) => e.consultationId));
  const consultations = store.consultations
    .active()
    .filter((c) => c.requesterId === agent && !c.dismissed && !c.resolvedAt && !paired.has(c.id));
  return [
    ...forms.map(({ id, spec }) => ({
      type: "elicitation" as const,
      id,
      title: spec.title,
      description: spec.description,
      questions: questions(spec),
    })),
    ...consultations.map(({ id, title, description, elicitation }) => ({
      type: "consultation" as const,
      id,
      title,
      description,
      questions: questions(elicitation),
    })),
  ];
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
  const published = networkOperations(store, network, hooks.extensions, mail.routes);
  const remote = networkSpawn(config, network, store, spawn, {
    installation,
    insert,
    added,
    deliver,
    routes: mail.routes,
    spawned: mail.subscriber.spawned,
  });
  function decisions(from: Peer, id: unknown) {
    if (typeof id !== "string" || !mail.canRead(from, id)) throw new Error("This conversation is not available.");
    return pending(store, id);
  }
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
      operations: () => published.receive(from, body, signal),
      decisions: () => decisions(from, body),
    };
    const result = await handlers[kind]();
    const text = JSON.stringify(result);
    const chunk = 128 * 1024;
    for (let offset = 0; offset < text.length; offset += chunk) yield text.slice(offset, offset + chunk);
  }
  const connection = {
    rooms,
    canvases,
    published,
    mail,
    watches,
    network,
    async decisions(peer: string, id: string) {
      let result = "";
      for await (const chunk of network().request(peer, { kind: "decisions", body: id }, AbortSignal.timeout(10000))) {
        result += chunk;
        if (result.length > 4 * 1024 * 1024) throw new Error("Decision summary too large.");
      }
      return summaries.parse(JSON.parse(result));
    },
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
    controls: [
      rooms.operation,
      ...mail.controls,
      ...published.controls,
      networkHealth(network, store, networkScope(config, installation)),
    ],
    watches,
    connection,
  };
}
export type HostNetwork = NonNullable<ReturnType<typeof hostNetwork>["connection"]>;
