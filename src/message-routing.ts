import type { Audience, Store, Trajectory } from "./store.ts";
import { bareName, isHumanName } from "./core/trajectory-name.ts";

export interface SendOptions {
  message: string;
  attachments?: string[];
  refs?: string[];
  to?: string[];
  task?: number;
  broadcast?: boolean;
  quiet?: boolean;
  wake?: boolean;
  request?: string;
  answers?: number;
  id?: string;
}

type Address = {
  to: string[];
  task: number | undefined;
  broadcast: boolean;
  quiet: boolean | undefined;
  wake: boolean | undefined;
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

function explicitWake(address: Address) {
  if (address.wake !== undefined && address.quiet !== undefined && address.wake === address.quiet)
    throw new Error("wake and quiet conflict; specify only one.");
  return address.wake ?? (address.quiet === undefined ? undefined : !address.quiet);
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
    .map((p) => ({ trajectory_id: p.id, reason: "participant", wake: explicitWake(address) ?? !actor }));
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

function directWake(actor: Trajectory | null, address: Address) {
  return explicitWake(address) ?? (!actor || address.request !== undefined || address.answers !== undefined);
}

function addressesHuman(to: string[], asksHuman: boolean, reply: ReturnType<typeof replyTo>) {
  return asksHuman || to.some((name) => isHumanName(bareName(name))) || (reply !== undefined && !reply.sender_id);
}

function directAudience(store: Store, actor: Trajectory | null, address: Address, reply: ReturnType<typeof replyTo>) {
  const { request, to } = address;
  const wake = directWake(actor, address);
  const { responderId, asksHuman } = resolveResponder(store, request);
  const audience: Audience[] = [];
  if (responderId) audience.push({ trajectory_id: responderId, reason: "responder", wake });
  if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake });
  for (const name of to) {
    if (!isHumanName(bareName(name)))
      audience.push({ trajectory_id: store.requireTrajectory(name).id, reason: "to", wake });
  }
  return {
    audience,
    responderId,
    human: addressesHuman(to, asksHuman, reply),
  };
}

// Recipient order encodes precedence: explicit responder, reply sender, explicit addressees,
// broadcast participants and finally the closer. Keep the first reason and wake preference.
export function routeMessage(store: Store, actor: Trajectory | null, address: Address) {
  explicitWake(address);
  const { reply, record } = resolveAddress(store, actor, address);
  const { audience, responderId, human } = directAudience(store, actor, address, reply);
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
    notifyHuman: human && (explicitWake(address) ?? true),
  };
}
