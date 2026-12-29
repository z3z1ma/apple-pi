import { requirePerson } from "./person-mail.ts";
import type { Audience, Store, Trajectory } from "./store.ts";
import { bareName, isHumanName } from "./core/trajectory-name.ts";

// In queries with deliveries aliased as d: passive channel copies are
// context for the next inference, not requests, interrupts or subscriptions.
export const addressedDelivery = "(d.reason != 'participant' OR d.wake)";

export interface SendOptions {
  message: string;
  attachments?: string[];
  publishAttachments?: boolean;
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
  if (!actor || answered.responder_id !== actor.id)
    throw new Error(`Only the named responder can answer request ${answers}.`);
  // With no other address, a disposition goes to the request's sender and task.
  if (to.length || task !== undefined) return undefined;
  if (!answered.sender_id)
    throw new Error(
      "To close a historical human-authored request, post to a task or another agent. Use elicit to contact people.",
    );
  return answered;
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
    .map((p) => ({ trajectory_id: p.id, reason: "participant", wake: explicitWake(address) ?? false }));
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

// Validate the whole audience before any local delivery, remote lookup or retry pin.
// Peer routes pass the target portion after removing any host or alias.
export function checkMailAudience(actor: Trajectory | null, targets: string[], disposition: boolean) {
  if (!actor) {
    if (disposition) throw new Error("Mail requests and answers are between agents only.");
    return;
  }
  for (const target of targets) {
    const address = bareName(target);
    if (isHumanName(address) || address.startsWith("person:"))
      throw new Error(
        "Nothing sent. Reply to people in this chat with ordinary assistant text. Only readers see it. Use elicit for a local human decision or notice, not a chat reply.",
      );
  }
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
  const responderId = request === undefined ? null : store.requireTrajectory(request).id;
  if (responderId) audience.push({ trajectory_id: responderId, reason: "responder", wake });
  if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake });
  for (const name of to) {
    const human = humanAddress(store, name);
    if (human) humans.add(human);
    else audience.push({ trajectory_id: store.requireTrajectory(name).id, reason: "to", wake });
  }
  return {
    audience,
    responderId,
    humanRecipients: [...humans],
  };
}

// Recipient order encodes precedence: explicit responder, reply sender, explicit addressees,
// broadcast participants and finally the closer. Keep the first reason and wake preference.
export function routeMessage(store: Store, actor: Trajectory | null, address: Address) {
  checkMailAudience(
    actor,
    address.request === undefined ? address.to : [address.request, ...address.to],
    address.request !== undefined || address.answers !== undefined,
  );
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
