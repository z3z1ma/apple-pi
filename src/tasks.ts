import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { Type } from "typebox";
import { defineOperation, type Caller } from "./operations.ts";
import { reference, referencesIn } from "./references.ts";
import { bareName, fewOf, type Audience, type Delivery, type Store, type TaskStatus, type Trajectory } from "./store.ts";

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
  async function accept(message: Parameters<Store["acceptMessage"]>[0], audience: Audience[], cites: string[] = []) {
    const result = store.acceptMessage(message, audience, cites.flatMap((ref) => known(ref) ?? []));
    // A recipient that cannot be activated keeps the message pending; the others still get it.
    const unreached: string[] = [];
    for (const { trajectory_id, wake } of audience) {
      if (!wake) continue;
      const trajectory = store.trajectoryById(trajectory_id)!;
      await deliver(trajectory).catch((error: Error) => unreached.push(`${trajectory.name} could not be activated: ${error.message}`));
    }
    changed();
    return { ...result, unreached };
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
    if (parent !== undefined) store.task(parent);
    const dir = path === undefined ? null : resolve(cwd, path);
    const task = store.addTask({ goal, dir, parent_id: parent ?? null, created_by: actor?.id ?? null }, tasksRoot);
    mkdirSync(task.dir, { recursive: true });
    changed();
    return task;
  }

  async function workOn(actor: Trajectory, taskId: number, seq: number, pickup: boolean) {
    store.task(taskId);
    const result = store.joinTask(taskId, actor.id, seq, pickup);
    if (!result) throw new Error(`Task ${taskId} is not ready and unoccupied; nothing changed.`);
    if (result.joined) await notice(taskId, actor, `${actor.name} joined.`);
    changed();
    return result.joined;
  }

  async function leaveTask(actor: Trajectory, taskId: number, seq: number) {
    store.task(taskId);
    if (!store.leaveTask(taskId, actor.id, seq)) throw new Error(`You are not a participant in task ${taskId}.`);
    await notice(taskId, actor, `${actor.name} left.`);
  }

  async function setTaskStatus(actor: Actor, taskId: number, status: TaskStatus, outcome?: string) {
    const task = store.task(taskId);
    if (task.status === status) throw new Error(`Task ${taskId} is already ${status}.`);
    if (status === "closed" && !outcome?.trim()) throw new Error("Closing a task needs an outcome or reference.");
    const outstanding = store.setTaskStatus(taskId, status, outcome ?? null, actor?.id ?? null);
    const { id } = await notice(taskId, actor, outcome ? `Status ${status}: ${outcome}` : `Status ${status}.`);
    return { outstanding: status === "closed" ? outstanding : [], notice: id };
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
    if (broadcast && task === undefined) throw new Error("A broadcast needs a task.");
    if (!to.length && task === undefined && request === undefined && !reply) throw new Error("A message needs recipients or a task.");
    const record = task === undefined ? undefined : store.task(task);
    const asksHuman = request !== undefined && bareName(request).toLowerCase() === "human";
    const responder = request === undefined || asksHuman ? undefined : store.requireTrajectory(request);
    const audience: Audience[] = [];
    if (responder) audience.push({ trajectory_id: responder.id, reason: "responder", wake: !quiet });
    if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake: !quiet });
    for (const name of to) audience.push({ trajectory_id: store.requireTrajectory(name).id, reason: "to", wake: !quiet });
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
      referencesIn(message),
    );
    return { ...result, recipients, human: asksHuman || (reply !== undefined && !reply.sender_id) };
  }

  const parse = (ref: string) => reference(ref, store.requireTrajectory);
  // A reference in a message's text that names no trajectory the host knows is not one.
  const known = (ref: string) => {
    try {
      return parse(ref);
    } catch {
      return undefined;
    }
  };

  function participant(caller: Caller) {
    if (!caller.trajectory) throw new Error("Only a trajectory can participate in a task.");
    return caller.trajectory;
  }

  const operations = [
    defineOperation({
      name: "send",
      description:
        "Record a message. Each trajectory in `to` gets it at its next inference and is woken if idle, unless `quiet`. `task` files it on a task; `broadcast` also delivers it to the task's participants. " +
        '`request` names the one responder, a trajectory or "human", whose response it needs. `answers` marks the request with that message ID answered; only its responder can answer, and with no `to` or `task` the answer goes to the request\'s sender. ' +
        "A repeated `id` records nothing new. The result names who gets it and who wakes.",
      parameters: Type.Object({
        message: Type.String(),
        to: Type.Optional(Type.Array(Type.String())),
        task: Type.Optional(Type.Integer()),
        broadcast: Type.Optional(Type.Boolean()),
        quiet: Type.Optional(Type.Boolean()),
        request: Type.Optional(Type.String()),
        answers: Type.Optional(Type.Integer()),
        id: Type.Optional(Type.String()),
      }),
      run: async (caller, options) => {
        const { id, accepted, recipients, human, unreached } = await send(caller.trajectory, options);
        if (!accepted) return { text: `Message ${id} was already accepted with this send ID; nothing new was recorded.` };
        const audience = [...(human ? ["the human"] : []), ...recipients.map((r) => `${store.trajectoryById(r.trajectory_id)!.name} (${r.wake ? "wakes" : "at next turn"})`)];
        const text = audience.length ? `Accepted message ${id} for ${fewOf(audience)}.` : `Accepted message ${id} as a task record; no recipients.`;
        return { text: [text, ...unreached].join(" "), ref: `message:${id}` };
      },
    }),
    defineOperation({
      name: "link",
      description:
        "Record an attributed, directed assertion `from` one reference `relation` `to` another, such as task:3 depends-on file:/abs/path@sha256:<hex>. The host records you, the time and your current entry; it delivers nothing and changes nothing else. " +
        "References: task:<id>, trajectory:<name>, entry:<trajectory>/<id>, message:<id>, link:<id>, file:<absolute path>, concept:<name>, human, or a URL or provider ID such as jira:PI-7; @<revision> names an observed revision.",
      parameters: Type.Object({ from: Type.String(), relation: Type.String(), to: Type.String(), note: Type.Optional(Type.String()) }),
      run: (caller, { from, relation, to, note }) => {
        const { entryId, callId } = caller.position();
        const id = store.addLink({ from: parse(from), relation, to: parse(to), note: note ?? null, author_id: caller.trajectory?.id ?? null, source_entry_id: entryId, script_call_id: callId });
        changed();
        return { text: `Recorded link:${id}.`, ref: `link:${id}` };
      },
    }),
    defineOperation({
      name: "create_task",
      description:
        "Create a task: a goal with one directory, at `path` or under the workspace state directory. It starts as draft, with no participants. `parent` makes it part of another task.",
      parameters: Type.Object({ goal: Type.String(), path: Type.Optional(Type.String()), parent: Type.Optional(Type.Integer()) }),
      run: (caller, { goal, path, parent }) => {
        const task = createTask(caller.trajectory, goal, caller.cwd, path, parent);
        return { text: `Created task ${task.id} with directory ${task.dir}.`, ...task, ref: `task:${task.id}` };
      },
    }),
    defineOperation({
      name: "work_on",
      description:
        "Join a task and make it your focus; other participants are unaffected. With `pickup`, join only if the task is ready and has no participants, checked atomically. Participants get a notice at their next inference.",
      parameters: Type.Object({ task: Type.Integer(), pickup: Type.Optional(Type.Boolean()) }),
      run: async (caller, { task, pickup = false }) => {
        const joined = await workOn(participant(caller), task, caller.position().seq, pickup);
        return { text: joined ? `Joined task ${task}; it is your focus.` : `Task ${task} is your focus.` };
      },
    }),
    defineOperation({
      name: "leave_task",
      description:
        "End your participation in a task. Its status does not change. Participants get a notice at their next inference.",
      parameters: Type.Object({ task: Type.Integer() }),
      run: async (caller, { task }) => {
        await leaveTask(participant(caller), task, caller.position().seq);
        return { text: `Left task ${task}.` };
      },
    }),
    defineOperation({
      name: "set_task_status",
      description:
        "Set a task to draft, ready or closed. Closing needs an `outcome` and returns the task's unanswered requests; draft or ready reopens a closed task. Participants get a notice at their next inference.",
      parameters: Type.Object({
        task: Type.Integer(),
        status: Type.Enum(["draft", "ready", "closed"]),
        outcome: Type.Optional(Type.String()),
      }),
      run: async (caller, { task, status, outcome }) => {
        const { outstanding, notice } = await setTaskStatus(caller.trajectory, task, status, outcome || undefined);
        const open = outstanding.map((r) => `message:${r.id} (response needed from ${r.responder})`).join(", ");
        return { text: `Task ${task} is ${status}.${status === "closed" ? ` Requests without disposition: ${open || "none"}.` : ""}`, ref: `message:${notice}` };
      },
    }),
  ];

  return { send, operations };
}
