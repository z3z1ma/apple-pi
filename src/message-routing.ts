import type { Audience, Store, Trajectory } from "./store.ts";
import { bareName, isHumanName } from "./core/trajectory-name.ts";

export interface SendOptions {
  message: string;
  refs?: string[];
  to?: string[];
  task?: number;
  broadcast?: boolean;
  quiet?: boolean;
  request?: string;
  answers?: number;
  id?: string;
}

type Address = {
  to: string[];
  task: number | undefined;
  broadcast: boolean;
  quiet: boolean;
  request: string | undefined;
  answers: number | undefined;
};

function replyTo(store: Store, actor: Trajectory | null, address: Address) {
  const { answers, to, task } = address;
  if (answers === undefined) return undefined;
  const answered = store.message(answers);
  if (!answered?.is_request) throw new Error(`Message ${answers} is not a request.`);
  if (answered.responder_id !== (actor?.id ?? null))
    throw new Error(`Only the named responder can answer request ${answers}.`);
  // With no other address, a disposition goes to the request's sender and task.
  return !to.length && task === undefined ? answered : undefined;
}

function broadcastAudience(
  store: Store,
  task: number | undefined,
  actor: Trajectory | null,
  address: Address,
): Audience[] {
  if (task === undefined || !address.broadcast) return [];
  return store
    .participants(task)
    .filter((p) => p.id !== actor?.id)
    .map((p) => ({ trajectory_id: p.id, reason: "participant", wake: !address.quiet }));
}

function closerAudience(
  store: Store,
  actor: Trajectory | null,
  record: ReturnType<Store["task"]> | undefined,
  request: string | undefined,
): Audience[] {
  if (record?.status !== "closed" || request === undefined) return [];
  const closer = store.lastCloser(record.id);
  return closer && closer !== actor?.id ? [{ trajectory_id: closer, reason: "closer", wake: false }] : [];
}

function resolveAddress(store: Store, actor: Trajectory | null, address: Address) {
  const reply = replyTo(store, actor, address);
  const task = reply?.task_id ?? address.task;
  const { broadcast, request, to } = address;
  if (broadcast && task === undefined) throw new Error("A broadcast needs a task.");
  if (!to.length && task === undefined && request === undefined && !reply)
    throw new Error("A message needs recipients or a task.");
  const record = task === undefined ? undefined : store.task(task);
  return { reply, record };
}

function resolveResponder(store: Store, request: string | undefined) {
  if (request === undefined) return { responderId: null, asksHuman: false };
  if (isHumanName(bareName(request))) return { responderId: null, asksHuman: true };
  return { responderId: store.requireTrajectory(request).id, asksHuman: false };
}

function directAudience(store: Store, address: Address, reply: ReturnType<typeof replyTo>) {
  const { request, to, quiet } = address;
  const { responderId, asksHuman } = resolveResponder(store, request);
  const audience: Audience[] = [];
  if (responderId) audience.push({ trajectory_id: responderId, reason: "responder", wake: !quiet });
  if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake: !quiet });
  for (const name of to) {
    if (!isHumanName(bareName(name)))
      audience.push({ trajectory_id: store.requireTrajectory(name).id, reason: "to", wake: !quiet });
  }
  return {
    audience,
    responderId,
    human: asksHuman || to.some((name) => isHumanName(bareName(name))) || (reply !== undefined && !reply.sender_id),
  };
}

// Recipient order encodes precedence: explicit responder, reply sender, explicit addressees,
// broadcast participants and finally the closer. Keep the first reason and wake preference.
export function routeMessage(store: Store, actor: Trajectory | null, address: Address) {
  const { reply, record } = resolveAddress(store, actor, address);
  const { audience, responderId, human } = directAudience(store, address, reply);
  const all = audience.concat(
    broadcastAudience(store, record?.id, actor, address),
    closerAudience(store, actor, record, address.request),
  );
  const recipients = new Map<string, Audience>();
  for (const recipient of all) {
    if (!recipients.has(recipient.trajectory_id)) recipients.set(recipient.trajectory_id, recipient);
  }
  return {
    recipients: [...recipients.values()],
    taskId: record?.id ?? null,
    responderId,
    human,
    notifyHuman: human && !address.quiet,
  };
}
