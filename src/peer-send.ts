import { Type, type Static } from "typebox";
import { explicitWake } from "./message-routing.ts";
import { defineOperation, validate, type Operation, type Result } from "./operations.ts";
import { parameters } from "./parameters.ts";
import { retryKey, splitAddress, hostPattern, type PeerRoutes } from "./peer-address.ts";

const schema = Type.Object(
  {
    ...parameters.send.properties,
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
}
function recipientsOf({ request, to = [], host }: Input) {
  const recipients = request === undefined ? to : [...to, request];
  return recipients.map((value) => splitAddress(value, host));
}
function answerRoute({ answers, host }: Input, count: number) {
  if (typeof answers !== "string" || count) throw new Error("Reply with answers only, without to or request.");
  return { peer: host ?? "", target: undefined };
}
function destination(input: Input, self: string) {
  const { host, answers } = input;
  const routes = recipientsOf(input);
  if (host === undefined && typeof answers !== "string" && routes.every((r) => !r.host || r.host === self)) return;
  if (input.task !== undefined || input.broadcast !== undefined)
    throw new Error("Task and broadcast are local. Address a remote agent directly.");
  if (host === self) throw new Error("For local mail omit host and use a name or address.");
  if (answers !== undefined) return answerRoute(input, routes.length);
  const [route] = routes;
  if (routes.length !== 1 || !route!.host) throw new Error("Use one remote recipient per send.");
  return { peer: route!.host, target: route!.agent };
}

function remoteWake(input: Input) {
  return (
    explicitWake({ quiet: input.quiet, wake: input.wake }) ??
    (input.request !== undefined || input.answers !== undefined)
  );
}

function canonical(input: Input, routes: PeerRoutes): Input {
  return {
    ...input,
    ...(input.host !== undefined && { host: routes.host(input.host) }),
    ...(input.to && { to: input.to.map(routes.agent) }),
    ...(input.request !== undefined && { request: routes.agent(input.request) }),
  };
}
export function peerSend(
  local: Operation,
  send: (input: RemoteSend, signal?: AbortSignal) => Promise<Result>,
  self: string,
  routes: PeerRoutes,
) {
  return defineOperation({
    name: "send",
    parameters: schema,
    description:
      'Send to names, "human", "person:<id>" or one host/agent address. Ordinary mail is passive; wake:true for handoffs. request names one responder; reply with answers=<message ID> alone. Both wake by default. refs cite evidence; attachments copy it. Task and broadcast are local. Retry with the same id.',
    prepareArguments(input) {
      if (input && typeof input === "object" && "host" in input && typeof input.host !== "string")
        throw new Error("Use a network host ID or omit host for local mail.");
      return input;
    },
    run(caller, input, signal) {
      input = canonical(input, routes);
      const route = destination(input, self);
      if (!route) return local.run(caller, validate(local, input), signal);
      const { answers, request, message, id, refs, attachments } = input;
      const t = caller.trajectory;
      if (!t || t.id === "workspace")
        throw new Error("Network send requires an agent. People use the shared conversation.");

      return send(
        {
          peer: route.peer,
          key: retryKey(caller, id),
          actor: { id: t.id, name: t.name },
          message,
          target: route.target,
          request: request !== undefined,
          answers: typeof answers === "string" ? answers : undefined,
          wake: remoteWake(input),
          ...(refs?.length && { refs: refs.map(routes.evidence) }),
          ...(attachments?.length && { attachments: attachments.map(routes.evidence) }),
        },
        signal,
      );
    },
  });
}
