import { randomUUID } from "node:crypto";
import type { TeamActor, TeamMessage, TeamRequest, TeamTask } from "./core/team.ts";

type Send = Extract<TeamRequest, { kind: "send" }>;

export function editTeamTask(
  task: TeamTask,
  actor: TeamActor,
  request: Extract<TeamRequest, { revision: number }>,
): TeamTask {
  if (task.revision !== request.revision) throw new Error("Shared task revision conflict; refresh and try again.");
  const members = new Set(task.members);
  let closed = task.closed;
  switch (request.kind) {
    case "join":
      if (closed) throw new Error("Reopen this shared task before joining.");
      members.add(actor.address);
      break;
    case "leave":
      members.delete(actor.address);
      break;
    case "close":
      closed = true;
      break;
    case "reopen":
      closed = false;
      break;
  }
  return { ...task, closed, members: [...members], revision: task.revision + 1 };
}

function expandRecipients(actor: TeamActor, send: Send, task: TeamTask | undefined, reply: TeamMessage | undefined) {
  const direct = new Set(send.to);
  if (reply) direct.add(reply.from.address);
  if (send.request) direct.add(send.request);
  if (!task && !direct.size) throw new Error("Specify a recipient or shared task.");
  const all = new Set(direct);
  if (send.broadcast) {
    if (!task) throw new Error("Broadcast needs a shared task.");
    for (const member of task.members) if (member !== actor.address) all.add(member);
  }
  return { direct, all };
}

// Keep direct wake precedence over participant notifications, even when addresses overlap.
export function routeTeamMessage(
  actor: TeamActor,
  send: Send,
  task: TeamTask | undefined,
  reply: TeamMessage | undefined,
  addresses: ReadonlyMap<string, string | null>,
) {
  const { direct, all } = expandRecipients(actor, send, task, reply);
  for (const target of direct) {
    if (!addresses.has(target))
      throw new Error(`Unknown or unpublished recipient: ${target}. Use a qualified team address.`);
  }
  const to = [...all].filter((target) => addresses.has(target));
  const { kind: _kind, broadcast: _broadcast, ...fields } = send;
  const message: TeamMessage = {
    ...fields,
    id: randomUUID(),
    at: Date.now(),
    from: actor,
    to,
    ...(task && { task: task.id }),
  };
  const human = actor.address.startsWith("person:");
  const disposition = Boolean(send.request || send.answers);
  function wake(address: string) {
    return send.wake ?? (human || (direct.has(address) && disposition));
  }
  return { message, wake, skipped: all.size - to.length };
}
