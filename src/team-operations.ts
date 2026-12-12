import { Type, type Static } from "typebox";
import type { TeamClient, TeamReceipt, TeamMessage, TeamRequest, TeamSnapshot } from "./core/team.ts";
import { defineOperation, type Caller, type Operation } from "./operations.ts";
import { WORKSPACE } from "./store.ts";

const strict = { additionalProperties: false };
const id = Type.String({
  minLength: 1,
  maxLength: 128,
  pattern: "^\\S+$",
  description: "Unique retry key. Reuse only for the same action after an uncertain result.",
});
const key = Type.String({ minLength: 1 });
const message = Type.String({ minLength: 1, maxLength: 16384 });
const directory = Type.Object(
  {
    task: Type.Optional(key),
    message: Type.Optional(key),
    delivery: Type.Optional(key),
  },
  strict,
);
const send = Type.Object(
  {
    id,
    message,
    to: Type.Optional(Type.Array(key, { maxItems: 500 })),
    request: Type.Optional(key),
    answers: Type.Optional(key),
    task: Type.Optional(key),
    broadcast: Type.Optional(Type.Boolean()),
    wake: Type.Optional(Type.Boolean()),
    refs: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 2048 }), { maxItems: 12 })),
    artifact: Type.Optional(
      Type.Object(
        { name: Type.String({ minLength: 1, maxLength: 255 }), text: Type.String({ maxLength: 65536 }) },
        strict,
      ),
    ),
  },
  strict,
);
const taskParameters = Type.Object(
  {
    id,
    action: Type.Enum(["create", "join", "leave", "close", "reopen"]),
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    body: Type.Optional(Type.String({ maxLength: 16384 })),
    task: Type.Optional(key),
    revision: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  strict,
);
const spawn = Type.Object(
  {
    id,
    host: Type.String({ pattern: "^[a-zA-Z0-9_-]{1,64}$" }),
    cwd: Type.String({ minLength: 1, maxLength: 4096 }),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    message,
  },
  strict,
);

function agent(caller: Caller) {
  if (!caller.trajectory || caller.trajectory.id === WORKSPACE)
    throw new Error("Team operations require a trajectory. People use the Team panel.");
  return caller.trajectory.id;
}

function taskRequest({ id, action, title, body, task, revision }: Static<typeof taskParameters>): TeamRequest {
  if (action === "create") {
    if (!title || task !== undefined || revision !== undefined)
      throw new Error("Create with title and optional body, without task or revision.");
    return { kind: "task", id, title, ...(body === undefined ? {} : { body }) };
  }
  if (!task || revision === undefined || title !== undefined || body !== undefined)
    throw new Error("Supply task and its current revision, without title or body.");
  return { kind: action, id, task, revision };
}

function receipt({ id, target, status, created, error, message }: TeamReceipt) {
  return { id, target, status, created, error, message: message?.id };
}

function summary({ id, at, from, message, task, request, answers, answeredBy, artifact }: TeamMessage) {
  return {
    id,
    at,
    from: from.address,
    task,
    request,
    answers,
    answeredBy,
    artifact: artifact?.name,
    preview: message.slice(0, 100),
  };
}

function find<T extends { id: string }>(items: T[], id: string) {
  const item = items.find((item) => item.id === id);
  if (!item) throw new Error(`Team record ${id} is unavailable.`);
  return item;
}

function read(snapshot: TeamSnapshot, query: Static<typeof directory>) {
  const { hosts, viewer, people, tasks, messages, deliveries } = snapshot;
  if (query.delivery) return { delivery: receipt(find(deliveries, query.delivery)) };
  if (query.message)
    return {
      message: find(messages, query.message),
      deliveries: deliveries.filter((d) => d.message?.id === query.message).map(receipt),
    };
  if (query.task)
    return { task: find(tasks, query.task), messages: messages.filter((m) => m.task === query.task).map(summary) };
  return {
    viewer,
    hosts: hosts.map(({ id, name, owner, online, lastSeen, allowStart, agents }) => ({
      id,
      name,
      owner,
      online,
      lastSeen,
      allowStart,
      agents: agents.map((a) => ({ ...a, address: `${id}/${a.id}` })),
    })),
    people: people.map((p) => ({ ...p, address: `person:${p.id}` })),
    tasks: tasks.map(({ id, title, closed, revision }) => ({ id, title, closed, revision })),
    deliveries: deliveries.map(receipt),
    messages: messages.map(summary),
  };
}

// Keep recent messages and receipts in view even on busy hubs. Scripts requesting
// JSON get the structured fields intact, including any exact artifact lookup.
function preview(result: ReturnType<typeof read>) {
  const json = JSON.stringify(result, (key, value: unknown) => {
    if ((key === "deliveries" || key === "messages") && Array.isArray(value) && value.length > 12)
      return { earlierOmitted: value.length - 12, recent: value.slice(-12) };
    return value;
  });
  return json.length <= 16384
    ? json
    : `${json.slice(0, 16384)}…\nTruncated. POST /api/ops/team_directory with Accept: application/json for full structured fields.`;
}

export function teamOperations(client: TeamClient): Operation[] {
  async function act(caller: Caller, request: TeamRequest) {
    const { id, text } = await client.act(request, agent(caller));
    return { id, text };
  }
  return [
    defineOperation({
      name: "team_directory",
      description:
        "List hub addresses, hosts, shared tasks and recent deliveries/mail. Offline states are last known. Supply one ID for task membership and thread, message and published content, or delivery status and created address.",
      parameters: directory,
      async run(caller, query) {
        if (Object.keys(query).length > 1) throw new Error("Look up only one task, message or delivery.");
        const result = read(await client.snapshot(agent(caller), query), query);
        return { ...result, text: preview(result) };
      },
    }),
    defineOperation({
      name: "team_send",
      description:
        "Post to the hub (visible to the whole team). Use team_directory addresses; request names one responder, answers cites a message ID without to. Passive unless wake, request or answer. Task alone does not broadcast. refs are hostId:ref pointers; artifact publishes supplied text (64 KiB UTF-8), never reads files. Retry unchanged with same id.",
      parameters: send,
      run: (caller, input) => act(caller, { ...input, kind: "send" }),
    }),
    defineOperation({
      name: "team_task",
      description:
        "Create shared work with title and optional body, or join, leave, close or reopen with task ID and current revision from team_directory. No local folder or cwd change. Retry unchanged with same id.",
      parameters: taskParameters,
      run: (caller, input) => act(caller, taskRequest(input)),
    }),
    defineOperation({
      name: "team_spawn",
      description:
        "Ask an owned, permitted host to start a fresh agent in an absolute directory (cwd) on that host. Not a fork. Retry unchanged with same id; queued is not created. Check team_directory by delivery ID.",
      parameters: spawn,
      run: (caller, input) => act(caller, { ...input, kind: "start" }),
    }),
  ];
}
