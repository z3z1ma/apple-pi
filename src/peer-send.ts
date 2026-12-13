import { Type, type Static } from "typebox";
import { explicitWake } from "./message-routing.ts";
import { defineOperation, validate, type Operation, type Result } from "./operations.ts";
import { parameters } from "./parameters.ts";
import { retryKey, splitAddress } from "./peer-address.ts";

const schema = Type.Object(
  {
    ...parameters.send.properties,
    host: Type.Optional(Type.String({ pattern: "^[a-zA-Z0-9_-]{1,64}$" })),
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
function destination({ host, request, to = [], answers }: Input, self: string) {
  const recipients = request === undefined ? to : [...to, request];
  const routes = recipients.map((value) => splitAddress(value, host));
  if (host === undefined && typeof answers !== "string" && routes.every((r) => !r.host || r.host === self)) return;
  if (host === self) throw new Error("For local mail omit host and use a name or address.");
  if (answers !== undefined) {
    if (typeof answers !== "string" || routes.length)
      throw new Error("Reply with answers only, without to or request.");
    return { peer: host ?? "", target: undefined };
  }
  if (routes.length !== 1 || !routes[0]?.host) throw new Error("Use one remote recipient per send.");
  return { peer: routes[0].host, target: routes[0].agent };
}

export function peerSend(
  local: Operation,
  send: (input: RemoteSend, signal?: AbortSignal) => Promise<Result>,
  self: string,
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
      const route = destination(input, self);
      if (!route) return local.run(caller, validate(local, input), signal);
      const { answers, request, message, id, refs, attachments } = input;
      const t = caller.trajectory;
      if (!t || t.id === "workspace")
        throw new Error("Network send requires an agent. People use the shared conversation.");
      if (input.task !== undefined || input.broadcast !== undefined)
        throw new Error("Task and broadcast are local. Address a remote agent directly.");
      const wake =
        explicitWake({ quiet: input.quiet, wake: input.wake }) ?? (request !== undefined || answers !== undefined);
      return send(
        {
          peer: route.peer,
          key: retryKey(caller, id),
          actor: { id: t.id, name: t.name },
          message,
          target: route.target,
          request: request !== undefined,
          answers: typeof answers === "string" ? answers : undefined,
          wake,
          ...(refs?.length && { refs }),
          ...(attachments?.length && { attachments }),
        },
        signal,
      );
    },
  });
}
