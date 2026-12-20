import { requirePerson } from "./person-mail.ts";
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

function explicitWake(address: Pick<Address, "quiet" | "wake">) {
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
    .filter((p) => p.id !== actor?.id && store.canMessage(actor?.id ?? null, p.id))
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
  return closer && closer !== actor?.id && store.canMessage(actor?.id ?? null, closer)
    ? [{ trajectory_id: closer, reason: "closer", wake: false }]
    : [];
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

function humanAddress(store: Store, name: string) {
  const address = bareName(name);
  if (isHumanName(address)) return "human";
  if (!address.startsWith("person:")) return undefined;
  requirePerson(store.people, address);
  return address;
}

function responderAddress(store: Store, request?: string) {
  const responder = request === undefined ? undefined : humanAddress(store, request);
  const responderId = request === undefined || responder ? null : store.requireTrajectory(request).id;
  const responderPersonId = responder?.startsWith("person:") ? responder.slice(7) : null;
  return { responder, responderId, responderPersonId };
}

// Steering is actionable even after a worker settles. Check the registered root,
// never the sender's display name or membership in its family of helpers.
export function directWake(
  store: Store,
  actor: { id: string } | null,
  address: {
    quiet?: boolean | undefined;
    wake?: boolean | undefined;
    request?: string | undefined;
    answers?: number | string | undefined;
  },
) {
  return (
    explicitWake({ quiet: address.quiet, wake: address.wake }) ??
    (!actor || address.request !== undefined || address.answers !== undefined || actor.id === store.supervisorId())
  );
}

function directAudience(store: Store, actor: Trajectory | null, address: Address, reply: ReturnType<typeof replyTo>) {
  const { request, to } = address;
  const wake = directWake(store, actor, address);
  const humans = new Set<string>();
  const audience: Audience[] = [];
  const { responder, responderId, responderPersonId } = responderAddress(store, request);
  if (responder) humans.add(responder);
  if (responderId) audience.push({ trajectory_id: responderId, reason: "responder", wake });
  if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake });
  else if (reply) humans.add(reply.person_id ? `person:${reply.person_id}` : "human");
  for (const name of to) {
    const human = humanAddress(store, name);
    if (human) humans.add(human);
    else audience.push({ trajectory_id: store.requireTrajectory(name).id, reason: "to", wake });
  }
  return {
    audience,
    responderId,
    responderPersonId,
    humanRecipients: [...humans],
  };
}

// Recipient order encodes precedence: explicit responder, reply sender, explicit addressees,
// broadcast participants and finally the closer. Keep the first reason and wake preference.
export function routeMessage(store: Store, actor: Trajectory | null, address: Address) {
  explicitWake(address);
  const { reply, record } = resolveAddress(store, actor, address);
  const { audience, responderId, ...humans } = directAudience(store, actor, address, reply);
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
    ...humans,
    notifyHuman: humans.humanRecipients.length > 0 && (explicitWake(address) ?? true),
  };
}
