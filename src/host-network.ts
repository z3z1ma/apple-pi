// Everything about Apple Pi operations and authorization lives on the peers.
// The hub cannot create agents, store messages, manage tasks or serve a workspace.
import { z } from "zod";
import type { HostState } from "./browser-contract.ts";
import type { NetworkDecision, Peer } from "./core/network.ts";
import type { ElicitationSpec } from "./core/elicitation.ts";
import { installationId } from "./installation.ts";
import { createNetworkMail } from "./network-mail.ts";
import { selectParameters, networkSelectParameters } from "./select.ts";
import { networkSelect } from "./network-select.ts";
import { networkSpawn } from "./network-spawn.ts";
import { connectNetwork, type Network, type PeerConfig } from "./network-transport.ts";
import type { Store, Trajectory } from "./store.ts";
import type { Operation } from "./operations.ts";

interface Hooks {
  store: Store;
  stateDir: string;
  localSend: Operation;
  spawn: Operation;
  deliver: (target: Trajectory) => Promise<void>;
  added: (name: string) => void;
  changed: () => void;
  state: () => HostState;
  insert: Parameters<typeof networkSpawn>[4]["insert"];
}

type OwnerRequest = (input: unknown, signal: AbortSignal) => AsyncIterable<string>;
const envelope = z.strictObject({ kind: z.enum(["mail", "spawn", "decisions", "owner", "runs"]), body: z.unknown() });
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
function pending(state: HostState, agent: string): NetworkDecision[] {
  const forms = (state.elicitations ?? []).filter(
    (e) => e.requesterId === agent && !e.dismissed && e.status === "pending",
  );
  const consultations = (state.consultations ?? []).filter(
    (c) => c.requesterId === agent && !c.dismissed && !c.resolvedAt && !forms.some((e) => e.consultationId === c.id),
  );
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
  if (!config)
    return {
      send: localSend,
      spawn,
      extra: [],
      controls: [],
      selectParameters,
      watches: undefined,
      connection: undefined,
    };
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
  const watches = networkSelect(store, config, installation, network, changed, mail.directory, mail.routes);
  const remote = networkSpawn(config, network, store, spawn, {
    installation,
    insert,
    added,
    deliver,
    routes: mail.routes,
  });
  function decisions(from: Peer, id: unknown) {
    if (typeof id !== "string" || !mail.canRead(from, id)) throw new Error("This conversation is not available.");
    return pending(hooks.state(), id);
  }
  async function* receive(from: Peer, request: unknown, signal: AbortSignal) {
    const input = envelope.safeParse(request);
    if (!input.success) throw new Error("Expected an Apple Pi network request.");
    const { kind, body } = input.data;
    if (kind === "runs") {
      yield* watches.receive(from, body, signal);
      return;
    }
    if (kind === "owner") {
      if (!ownerApi || from.owner !== network().self.owner)
        throw new Error("This workspace belongs to a different human.");
      yield* ownerApi(body, signal);
      return;
    }
    const result =
      kind === "mail"
        ? await mail.receive(from, body)
        : kind === "spawn"
          ? await remote.receive(from, body)
          : decisions(from, body);
    const text = JSON.stringify(result);
    for (let offset = 0; offset < text.length; offset += 1048576) yield text.slice(offset, offset + 1048576);
  }
  const connection = {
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
        mail.startOutbox();
        changed();
      });
      mail.startOutbox();
      watches.start();
    },
    async close() {
      ownerApi = undefined;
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
    controls: mail.controls,
    selectParameters: networkSelectParameters,
    watches,
    connection,
  };
}
export type HostNetwork = NonNullable<ReturnType<typeof hostNetwork>["connection"]>;
