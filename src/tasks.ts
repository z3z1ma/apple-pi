import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { Type } from "typebox";
import { defineOperation, type Caller } from "./operations.ts";
import type { Audience, Delivery, Store, TaskStatus, Trajectory } from "./store.ts";

interface SendOptions {
  message: string;
  to?: string[];
  task?: number;
  broadcast?: boolean;
  quiet?: boolean;
  request?: string;
  answers?: number;
  id?: string;
}

// A null actor is the human operator.
type Actor = Trajectory | null;

// The text a delivery becomes for the model: host facts begin with "Host:", messages from trajectories and the
// human's task messages and requests with "From:", and the human's other messages are their own text.
export function deliveryContent(message: Delivery) {
  if (message.kind === "note" || message.kind === "interruption") return `Host: ${message.body}`;
  if (message.kind === "watcher") return `Host: Command ${message.command_id} stdout: ${message.body}`;
  const sender = message.sender ?? "human";
  const facts = [
    `message ${message.id}`,
    message.task_id !== null && `task ${message.task_id}`,
    message.is_request && `response needed from ${message.responder ?? "human"}`,
    message.answers !== null && `answers request ${message.answers}`,
  ].filter(Boolean);
  if (message.kind === "notice") return `Host: Notice from ${sender} · ${facts.join(" · ")}: ${message.body}`;
  if (!message.sender && facts.length === 1) return message.body;
  return `From: ${[sender, ...facts].join(" · ")}\n\n${message.body}`;
}

// What the human's view needs to show a delivered message without reading its text.
export const deliveryDetails = (message: Delivery) => ({ messageId: message.id, sender: message.sender, kind: message.kind, task: message.task_id });
export type DeliveryDetails = ReturnType<typeof deliveryDetails>;

export function deliverySource(message: Delivery) {
  if (message.kind === "watcher") return "watcher";
  if (message.kind !== "message") return "note";
  return message.sender ? "peer" : "human";
}

export function createTasks({
  store,
  tasksRoot,
  deliver,
  changed,
}: {
  store: Store;
  tasksRoot: string;
  deliver: (trajectory: Trajectory) => Promise<void>;
  changed: () => void;
}) {
  function requireTask(id: number) {
    const task = store.task(id);
    if (!task) throw new Error(`No task ${id}.`);
    return task;
  }

  function requireTrajectory(name: string) {
    const trajectory = store.trajectory(name);
    if (!trajectory) throw new Error(`No trajectory named ${name}; the trajectories are ${store.trajectories().map((t) => t.name).join(", ")}.`);
    return trajectory;
  }

  async function accept(message: Parameters<Store["acceptMessage"]>[0], audience: Audience[]) {
    const result = store.acceptMessage(message, audience);
    for (const { trajectory_id, wake } of audience) if (wake) await deliver(store.trajectories().find((t) => t.id === trajectory_id)!);
    changed();
    return result;
  }

  function notice(taskId: number, actor: Actor, body: string) {
    const audience = store
      .participants(taskId)
      .filter((p) => p.id !== actor?.id)
      .map((p): Audience => ({ trajectory_id: p.id, reason: "participant", wake: false }));
    const message = { send_id: null, sender_id: actor?.id ?? null, task_id: taskId, kind: "notice" as const, body, is_request: false, responder_id: null, answers: null };
    return accept(message, audience);
  }

  function createTask(actor: Actor, goal: string, cwd: string, path?: string, parent?: number) {
    if (!goal.trim()) throw new Error("A task needs a goal.");
    if (parent !== undefined) requireTask(parent);
    const dir = path === undefined ? null : resolve(cwd, path);
    const task = store.addTask({ goal, dir, parent_id: parent ?? null, created_by: actor?.id ?? null }, tasksRoot);
    mkdirSync(task.dir, { recursive: true });
    changed();
    return task;
  }

  async function workOn(actor: Trajectory, taskId: number, seq: number, pickup: boolean) {
    requireTask(taskId);
    const result = store.joinTask(taskId, actor.id, seq, pickup);
    if (!result) throw new Error(`Task ${taskId} is not ready and unoccupied; nothing changed.`);
    if (result.joined) await notice(taskId, actor, `${actor.name} joined.`);
    changed();
    return result.joined;
  }

  async function leaveTask(actor: Trajectory, taskId: number, seq: number) {
    requireTask(taskId);
    if (!store.leaveTask(taskId, actor.id, seq)) throw new Error(`You are not a participant in task ${taskId}.`);
    await notice(taskId, actor, `${actor.name} left.`);
  }

  async function setTaskStatus(actor: Actor, taskId: number, status: TaskStatus, outcome?: string) {
    const task = requireTask(taskId);
    if (task.status === status) throw new Error(`Task ${taskId} is already ${status}.`);
    if (status === "closed" && !outcome?.trim()) throw new Error("Closing a task needs an outcome or reference.");
    const outstanding = store.setTaskStatus(taskId, status, outcome ?? null, actor?.id ?? null);
    await notice(taskId, actor, outcome ? `Status ${status}: ${outcome}` : `Status ${status}.`);
    return status === "closed" ? outstanding : [];
  }

  // Returns the accepted message with its audience; human is true when the human is asked or answered.
  async function send(actor: Actor, { message, to = [], task, broadcast = false, quiet = false, request, answers, id }: SendOptions) {
    const answered = answers === undefined ? undefined : store.message(answers);
    if (answers !== undefined) {
      if (!answered?.is_request) throw new Error(`Message ${answers} is not a request.`);
      if (answered.responder_id !== (actor?.id ?? null)) throw new Error(`Only the named responder can answer request ${answers}.`);
    }
    // A disposition with no other address goes to the request's sender, on the request's task.
    const reply = answered && !to.length && task === undefined ? answered : undefined;
    if (reply?.task_id != null) task = reply.task_id;
    if (!to.length && task === undefined && request === undefined && !reply) throw new Error("A message needs recipients or a task.");
    if (broadcast && task === undefined) throw new Error("A broadcast needs a task.");
    const record = task === undefined ? undefined : requireTask(task);
    const responder = request === undefined || request === "human" ? undefined : requireTrajectory(request);
    const audience: Audience[] = [];
    if (responder) audience.push({ trajectory_id: responder.id, reason: "responder", wake: !quiet });
    if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake: !quiet });
    for (const name of to) audience.push({ trajectory_id: requireTrajectory(name).id, reason: "to", wake: !quiet });
    if (record && broadcast)
      for (const p of store.participants(record.id)) if (p.id !== actor?.id) audience.push({ trajectory_id: p.id, reason: "participant", wake: !quiet });
    const closer = record?.status === "closed" && request !== undefined ? store.lastCloser(record.id) : null;
    if (closer && closer !== actor?.id) audience.push({ trajectory_id: closer, reason: "closer", wake: false });
    const recipients = audience.filter((a, i) => audience.findIndex((b) => b.trajectory_id === a.trajectory_id) === i);
    const result = await accept(
      {
        send_id: id ?? null,
        sender_id: actor?.id ?? null,
        task_id: record?.id ?? null,
        kind: "message",
        body: message,
        is_request: request !== undefined,
        responder_id: responder?.id ?? null,
        answers: answers ?? null,
      },
      recipients,
    );
    return { ...result, recipients, human: request === "human" || (reply !== undefined && !reply.sender_id) };
  }

  function participant(caller: Caller) {
    if (!caller.trajectory) throw new Error("Only a trajectory can participate in a task.");
    return caller.trajectory;
  }

  const operations = [
    defineOperation({
      name: "send",
      description:
        "Record one message. Each trajectory in `to` gets the message at its next inference boundary; an idle one is woken for it. " +
        "`task` associates the message with a task; with no `to`, `broadcast` or `request` it stays on the task as a record and reaches no one. " +
        "`broadcast` also delivers it to the task's current participants. " +
        '`request` names the one responder whose response the message needs, a trajectory or "human"; that trajectory gets it as with `to`. On a closed task, a request also reaches the task\'s last closer at its next inference boundary without waking it. ' +
        "`quiet`: Recipients get the message at their next inference boundary; an idle recipient is not woken for it. " +
        "`answers` sends this message as the disposition of the request with that message ID, which marks the request answered; only its named responder can answer. With no `to` or `task`, the disposition goes to the request's sender on the request's task. " +
        "Reusing an `id` returns the message first accepted with that ID and records nothing new. The result names each recipient and whether it wakes.",
      parameters: Type.Object({
        message: Type.String(),
        to: Type.Optional(Type.Array(Type.String({ description: "Trajectory name." }))),
        task: Type.Optional(Type.Integer()),
        broadcast: Type.Optional(Type.Boolean()),
        quiet: Type.Optional(Type.Boolean()),
        request: Type.Optional(Type.String({ description: 'Trajectory name of the one responder, or "human".' })),
        answers: Type.Optional(Type.Integer({ description: "Message ID of a request." })),
        id: Type.Optional(Type.String({ description: "Send ID." })),
      }),
      run: async (caller, options) => {
        const { id, accepted, recipients, human } = await send(caller.trajectory, options);
        if (!accepted) return { text: `Message ${id} was already accepted with this send ID; nothing new was recorded.` };
        const names = new Map(store.trajectories().map((t) => [t.id, t.name]));
        const audience = [...recipients.map((r) => `${names.get(r.trajectory_id)} (${r.wake ? "wakes" : "at next turn"})`), ...(human ? ["the human"] : [])];
        return { text: audience.length ? `Accepted message ${id} for ${audience.join(", ")}.` : `Accepted message ${id} as a task record; no recipients.` };
      },
    }),
    defineOperation({
      name: "link",
      description:
        "Record a directed assertion from one reference to another with an open `relation` spelling and an optional note. " +
        "The host records you as author, the time and your current entry, or the script call when a script records it. It fetches nothing, delivers nothing and changes no task. " +
        "References: task:<id>, trajectory:<name>, entry:<trajectory>/<id> (an entry id is unique within its trajectory only), message:<id>, link:<id>, file:<absolute path>, concept:<name>, or an external URL or provider ID such as jira:PI-7. " +
        "A reference names a durable identity; append @<revision> (and #<selection>) to name an observed revision, for example file:<path>@sha256:<hex> or a PR URL versus git:<commit>.",
      parameters: Type.Object({ from: Type.String(), relation: Type.String(), to: Type.String(), note: Type.Optional(Type.String()) }),
      run: (caller, { from, relation, to, note }) => {
        const { entryId, callId } = caller.position();
        const id = store.addLink({ from_ref: from, relation, to_ref: to, note: note ?? null, author_id: caller.trajectory?.id ?? null, source_entry_id: entryId, script_call_id: callId });
        changed();
        return { text: `Recorded link:${id}.` };
      },
    }),
    defineOperation({
      name: "create_task",
      description:
        "Create a task: a persistent goal with one directory. The host creates the directory at `path` (absolute, or relative to your working directory), or under the workspace state directory when no path is given. " +
        "The status starts as draft. Creating a task adds no participants and starts no work. `parent` records that the task is part of another task.",
      parameters: Type.Object({ goal: Type.String(), path: Type.Optional(Type.String()), parent: Type.Optional(Type.Integer()) }),
      run: (caller, { goal, path, parent }) => {
        const task = createTask(caller.trajectory, goal, caller.cwd, path, parent);
        return { text: `Created task ${task.id} with directory ${task.dir}.`, ...task };
      },
    }),
    defineOperation({
      name: "work_on",
      description:
        "Join a task as a participant and make it your current focus. Other participants and your other participations are unaffected. " +
        "With `pickup`, join only if the task is ready and has no participants, checked atomically; otherwise nothing changes. " +
        "Other participants receive a notice at their next inference boundary.",
      parameters: Type.Object({ task: Type.Integer(), pickup: Type.Optional(Type.Boolean()) }),
      run: async (caller, { task, pickup = false }) => {
        const joined = await workOn(participant(caller), task, caller.position().seq, pickup);
        return { text: joined ? `Joined task ${task}; it is your focus.` : `Task ${task} is your focus.` };
      },
    }),
    defineOperation({
      name: "leave_task",
      description:
        "End your participation in a task and clear your focus if it is on this task. The task's status does not change. Other participants receive a notice at their next inference boundary.",
      parameters: Type.Object({ task: Type.Integer() }),
      run: async (caller, { task }) => {
        await leaveTask(participant(caller), task, caller.position().seq);
        return { text: `Left task ${task}.` };
      },
    }),
    defineOperation({
      name: "set_task_status",
      description:
        "Set a task's status to draft, ready or closed. Closing needs `outcome`, a short outcome or reference, and returns the task's requests that have no disposition. " +
        "Setting draft or ready on a closed task reopens it; earlier closes stay recorded. Other participants receive a notice at their next inference boundary.",
      parameters: Type.Object({
        task: Type.Integer(),
        status: Type.Union([Type.Literal("draft"), Type.Literal("ready"), Type.Literal("closed")]),
        outcome: Type.Optional(Type.String()),
      }),
      run: async (caller, { task, status, outcome }) => {
        const outstanding = await setTaskStatus(caller.trajectory, task, status, outcome || undefined);
        const open = outstanding.map((r) => `message:${r.id} (response needed from ${r.responder})`).join(", ");
        return { text: `Task ${task} is ${status}.${status === "closed" ? ` Requests without disposition: ${open || "none"}.` : ""}` };
      },
    }),
  ];

  return { send, operations, requireTrajectory };
}

export type Tasks = ReturnType<typeof createTasks>;
