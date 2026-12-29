import { perspectiveReply } from "./network-perspectives.ts";
import { Type, type Static } from "typebox";
import { checkMailAudience, directWake } from "./message-routing.ts";
import type { ToolResults } from "./core/tool-results.d.ts";
import { defineOperation, validate, type Operation, type Caller } from "./operations.ts";
import { decisionMailHelp, decisionTarget, sendParameters } from "./decision-mail.ts";
import { retryKey, splitAddress, hostPattern, type PeerRoutes } from "./peer-address.ts";
import { fanout, type Recipient } from "./mail-fanout.ts";
import type { Store } from "./store.ts";

const schema = Type.Object(
  {
    ...sendParameters.properties,
    host: Type.Optional(Type.String({ pattern: hostPattern })),
    answers: Type.Optional(
      Type.Union([
        Type.Integer(),
        Type.String({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" }),
      ]),
    ),
  },
  { additionalProperties: false },
);
type Input = Static<typeof schema>;
export interface RemoteSend {
  peer: string;
  key: string;
  actor: { id: string; name: string } | null;
  message: string;
  target: string | undefined;
  request: boolean;
  answers: string | undefined;
  wake: boolean;
  refs?: string[];
  attachments?: string[];
  binding?: string;
  match?: string;
  consultation?: string;
}
interface NetworkMail {
  send: (input: RemoteSend, signal?: AbortSignal) => Promise<Extract<ToolResults["send"], { to: string }>>;
  resolve: (
    peer: string,
    target: string,
    signal?: AbortSignal,
  ) => Promise<{ binding: string; target: string; match?: string }>;
}
function recipientsOf({ request, to = [] }: Input, routes: PeerRoutes, self: string, host?: string) {
  function address(value: string, request: boolean) {
    const { host: peer = self, agent: target } = splitAddress(routes.agent(value), host);
    if (!target.trim()) throw new Error("A recipient must name an agent.");
    return { peer, target, request };
  }
  const recipients = to.map((value) => address(value, false));
  if (request !== undefined) recipients.unshift(address(request, true));
  return recipients;
}
// Keep the payload stable for retries of existing fanout batches.
function localWake(input: Input, wake: boolean) {
  return input.request !== undefined || input.wake !== undefined || input.quiet !== undefined ? { wake } : {};
}
function agent(caller: Caller) {
  const t = caller.trajectory;
  if (!t || t.id === "workspace")
    throw new Error("Network send requires an agent. People use the shared conversation.");
  return { id: t.id, name: t.name };
}
function payload({ message, refs, attachments }: Input, routes: PeerRoutes) {
  return {
    message,
    ...(refs?.length && { refs: refs.map(routes.evidence) }),
    ...(attachments?.length && { attachments: attachments.map(routes.evidence) }),
  };
}
function localOptions(input: Input, recipients: Recipient[], caller: Caller) {
  const { host: _, ...options } = input;
  // Explicit local IDs retain their legacy spelling in SQL. Scope generated
  // invocation IDs by actor because messages.send_id is workspace-wide.
  if (options.id === undefined && caller.toolCallId && caller.trajectory)
    options.id = `${caller.trajectory.id}:${retryKey(caller)}`;
  if (input.to) options.to = recipients.filter((r) => !r.request).map((r) => r.target);
  if (input.request !== undefined) options.request = recipients[0]!.target;
  return options;
}
function destinations(input: Input, routes: PeerRoutes, self: string) {
  const host = input.host === undefined ? undefined : routes.host(input.host);
  const recipients = recipientsOf(input, routes, self, host);
  const remote =
    typeof input.answers === "string" ||
    (host !== undefined && host !== self) ||
    recipients.some((r) => r.peer !== self);
  const grouped = input.task !== undefined || input.broadcast !== undefined;
  if (remote) checkRemote(input, grouped);
  return { host, recipients, remote, grouped: grouped || typeof input.answers === "number" };
}
function checkAudience(input: Input, route: ReturnType<typeof destinations>, caller: Caller) {
  if (input.publishAttachments && (caller.trajectory || route.remote || route.grouped || input.to?.length !== 1))
    throw new Error("Only a human sending to one shared local chat can publish files.");

  checkMailAudience(
    caller.trajectory,
    route.recipients.map((r) => r.target),
    input.request !== undefined || input.answers !== undefined,
  );
}
function localOnly({ grouped, remote, recipients }: ReturnType<typeof destinations>, caller: Caller) {
  return grouped || (!remote && (recipients.length < 2 || !caller.trajectory));
}
function checkRemote(input: Input, grouped: boolean) {
  if (grouped) throw new Error("Task and broadcast are local. Address a remote agent directly.");
  if (typeof input.answers === "number") throw new Error("Reply with answers only, without to or request.");
}
function offline(): never {
  throw new Error("Remote send requires a network connection and a host. No local fallback.");
}
export function standaloneSend(store: Store, local: Operation<"send">, routes: PeerRoutes) {
  return peerSend(local, { send: offline, resolve: offline }, "local", routes, store, "standalone");
}
export function peerSend(
  local: Operation<"send">,
  network: NetworkMail,
  self: string,
  routes: PeerRoutes,
  store: Store,
  scope: string,
) {
  return defineOperation({
    name: "send",
    parameters: schema,
    description:
      "Send to agents by name, UUID or host/agent. Reply to humans in chat. Mail is passive; wake:true for handoffs. Direct Supervisor mail, requests and answers wake by default. request names one responder; reply with answers=<message ID> alone. refs cite; attachments copy. Task and broadcast are local. Check receipts; retry unchanged with same id." +
      decisionMailHelp,
    prepareArguments(input) {
      if (input && typeof input === "object" && "host" in input && typeof input.host !== "string")
        throw new Error("Use a network host ID or omit host for local mail.");
      return input;
    },
    run(caller, input, signal) {
      const runLocal = (options: Input) => Promise.resolve(local.run(caller, validate(local, options), signal));
      const perspective = perspectiveReply(store, scope, caller.trajectory, input);
      if (perspective) return perspective;
      if (decisionTarget(input) !== undefined) return runLocal(input);
      const route = destinations(input, routes, self);
      checkAudience(input, route, caller);
      const { host, recipients } = route;
      if (localOnly(route, caller)) return runLocal(localOptions(input, recipients, caller));
      const actor = agent(caller);
      const wake = directWake(store, actor, input);
      const data = payload(input, routes);
      const id = retryKey(caller, input.id);
      const send = (recipient: Pick<RemoteSend, "peer" | "target" | "request" | "binding" | "match">, key: string) =>
        network.send(
          {
            peer: recipient.peer,
            key,
            actor,
            message: data.message,
            target: recipient.target,
            request: recipient.request,
            answers: typeof input.answers === "string" ? input.answers : undefined,
            wake,
            ...(data.refs && { refs: data.refs }),
            ...(data.attachments && { attachments: data.attachments }),
            ...(recipient.match && { match: recipient.match }),
            ...(recipient.binding && { binding: recipient.binding }),
          },
          signal,
        );
      if (typeof input.answers === "string") {
        if (recipients.length) throw new Error("Reply with answers only, without to or request.");
        return send({ peer: host ?? "", target: undefined, request: false }, id);
      }
      if (!recipients.length) throw new Error("A message needs recipients or a task.");
      if (recipients.length === 1) return send(recipients[0]!, id);
      const localData = { ...data, ...localWake(input, wake) };
      return fanout({
        store,
        scope,
        self,
        actor: actor.id,
        id,
        recipients,
        payload: localData,
        signal,
        resolve: ({ peer, target }) => network.resolve(peer, target, signal),
        deliver: (recipient, key) =>
          recipient.peer === self
            ? runLocal({
                ...localData,
                id: key,
                ...(recipient.request ? { request: recipient.target } : { to: [recipient.target] }),
              })
            : send(recipient, key),
      });
    },
  });
}
