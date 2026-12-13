import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { explicitWake } from "./message-routing.ts";
import { defineOperation, validate, type Operation } from "./operations.ts";
import { parameters } from "./parameters.ts";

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
}
function textOnly({ attachments, refs, task, broadcast }: Input) {
  if (attachments || refs || task !== undefined || broadcast !== undefined)
    throw new Error("Attachments, refs, task and broadcast are local. Send remote text only.");
}
function remoteTo({ to = [], request, answers }: Input) {
  if (answers !== undefined) {
    if (typeof answers !== "string" || request !== undefined || to.length)
      throw new Error("Reply with host and the network request UUID in answers, without to or request.");
    return;
  }
  if (to.length + Number(request !== undefined) !== 1) throw new Error("Use one remote recipient in to or request.");
  return request ?? to[0];
}

export function peerSend(
  local: Operation,
  send: (input: RemoteSend, signal?: AbortSignal) => Promise<{ text: string; id: string }>,
) {
  return defineOperation({
    name: "send",
    parameters: schema,
    description:
      local.description +
      " With host from peers, send text to one remote agent (to or request by name or UUID). Supply a unique id; retry unchanged. Private agents can request and receive one reply: send with host and answers set to the network request UUID, no to. Wait via select.message.answers with that UUID. No remote task, broadcast, attachments or refs.",
    prepareArguments(input) {
      if (input && typeof input === "object" && "host" in input && typeof input.host !== "string")
        throw new Error("Use a network host ID or omit host for local mail.");
      return input;
    },
    run(caller, input, signal) {
      const { host, answers, request, message, id } = input;
      if (host === undefined) {
        if (typeof answers === "string") throw new Error("Supply host to answer a network request.");
        return local.run(caller, validate(local, input), signal);
      }
      const t = caller.trajectory;
      if (!t || t.id === "workspace")
        throw new Error("Network send requires an agent. People use the shared conversation.");
      textOnly(input);
      const target = remoteTo(input);
      const wake =
        explicitWake({ wake: input.wake, quiet: input.quiet }) ?? (request !== undefined || answers !== undefined);
      return send(
        {
          peer: host,
          key: id ?? randomUUID(),
          actor: { id: t.id, name: t.name },
          message,
          target,
          request: request !== undefined,
          answers: typeof answers === "string" ? answers : undefined,
          wake,
        },
        signal,
      );
    },
  });
}
