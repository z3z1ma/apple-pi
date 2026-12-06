import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { Audience, Delivery, Store, TaskStatus, Trajectory } from "./store.ts";

export interface SendOptions {
  message: string;
  to?: string[];
  task?: number;
  broadcast?: boolean;
  request?: string;
  answers?: number;
  id?: string;
}

// Where the caller stands in its own history when it acts: the latest entry's seq and ID.
export type Position = () => { seq: number; entryId: string | null };

// A null actor is the human operator.
type Actor = Trajectory | null;

export function deliveryContent(message: Delivery) {
  if (message.kind === "watcher") return `Command ${message.command_id} stdout: ${message.body}`;
  const facts = [
    message.task_id !== null && `task ${message.task_id}`,
    message.responder && `response needed from ${message.responder}`,
    message.answers !== null && `answers request ${message.answers}`,
  ].filter(Boolean);
  const sender = message.sender ?? "human";
  if (message.kind === "notice") return `Notice from ${sender} · message ${message.id} · ${facts.join(" · ")}: ${message.body}`;
  if (facts.length) return `From: ${[sender, `message ${message.id}`, ...facts].join(" · ")}\n\n${message.body}`;
  return message.sender ? `From: ${message.sender}\n\n${message.body}` : message.body;
}

export function deliverySource(message: Delivery) {
  if (message.kind === "watcher") return "watcher";
  if (message.kind === "notice") return "note";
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
    if (!trajectory) throw new Error(`No trajectory named ${name}.`);
    return trajectory;
  }

  async function accept(message: Parameters<Store["acceptMessage"]>[0], audience: Audience[]) {
    const result = store.acceptMessage(message, audience);
    for (const { trajectory_id } of audience) {
      const trajectory = store.trajectories().find((t) => t.id === trajectory_id)!;
      await deliver(trajectory);
    }
    changed();
    return result;
  }

  function notice(taskId: number, actor: Actor, body: string) {
    const audience = store
      .participants(taskId)
      .filter((p) => p.id !== actor?.id)
      .map((p): Audience => ({ trajectory_id: p.id, reason: "participant", wake: false }));
    const message = { send_id: null, sender_id: actor?.id ?? null, task_id: taskId, kind: "notice" as const, body, responder_id: null, answers: null };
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

  async function send(actor: Actor, { message, to = [], task, broadcast = false, request, answers, id }: SendOptions) {
    if (!to.length && task === undefined && request === undefined) throw new Error("A message needs recipients or a task.");
    if (broadcast && task === undefined) throw new Error("A broadcast needs a task.");
    const record = task === undefined ? undefined : requireTask(task);
    const responder = request === undefined ? undefined : requireTrajectory(request);
    if (answers !== undefined) {
      const answered = store.message(answers);
      if (!answered?.responder_id) throw new Error(`Message ${answers} is not a request.`);
      if (answered.responder_id !== actor?.id) throw new Error(`Only the named responder can answer request ${answers}.`);
    }
    const audience: Audience[] = [];
    if (responder) audience.push({ trajectory_id: responder.id, reason: "responder", wake: true });
    for (const name of to) audience.push({ trajectory_id: requireTrajectory(name).id, reason: "to", wake: true });
    if (record && broadcast)
      for (const p of store.participants(record.id)) if (p.id !== actor?.id) audience.push({ trajectory_id: p.id, reason: "participant", wake: true });
    const closer = record?.status === "closed" && responder ? store.lastCloser(record.id) : null;
    if (closer && closer !== actor?.id) audience.push({ trajectory_id: closer, reason: "closer", wake: false });
    return accept(
      {
        send_id: id ?? null,
        sender_id: actor?.id ?? null,
        task_id: record?.id ?? null,
        kind: "message",
        body: message,
        responder_id: responder?.id ?? null,
        answers: answers ?? null,
      },
      audience,
    );
  }

  const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: {} });

  function tools(caller: Trajectory, position: Position) {
    return [
      defineTool({
        name: "send",
        label: "send",
        description:
          "Record one message. Trajectories named in `to` receive it now: a busy recipient at its next safe boundary, an idle one starts working on it. " +
          "`task` associates the message with a task; with no `to`, `broadcast` or `request` it stays on the task as a record and reaches no one. " +
          "`broadcast` also delivers it to the task's current participants. " +
          "`request` names the one trajectory whose response the message needs; that trajectory receives it now. On a closed task, a request also reaches the task's last closer at its next turn without waking it. " +
          "`answers` sends this message as the disposition of the request with that message ID, which marks the request answered; only its named responder can answer. " +
          "Reusing an `id` returns the message first accepted with that ID and records nothing new.",
        parameters: Type.Object({
          message: Type.String(),
          to: Type.Optional(Type.Array(Type.String())),
          task: Type.Optional(Type.Integer()),
          broadcast: Type.Optional(Type.Boolean()),
          request: Type.Optional(Type.String({ description: "Name of the one responder." })),
          answers: Type.Optional(Type.Integer({ description: "Message ID of a request." })),
          id: Type.Optional(Type.String({ description: "Send ID." })),
        }),
        execute: async (_id, options) => {
          const { id, accepted } = await send(caller, options);
          return text(accepted ? `Accepted message ${id}.` : `Message ${id} was already accepted with this send ID; nothing new was recorded.`);
        },
      }),
      defineTool({
        name: "link",
        label: "link",
        description:
          "Record a directed assertion from one reference to another with an open `relation` spelling and an optional note. " +
          "The host records you as author, the time and your current entry. It fetches nothing, delivers nothing and changes no task. " +
          "References: task:<id>, trajectory:<name>, entry:<id>, message:<id>, link:<id>, file:<path>, concept:<name>, or an external URL or provider ID such as jira:PI-7. " +
          "A reference names a durable identity; append @<revision> (and #<selection>) to name an observed revision, for example file:<path>@<sha256> or a PR URL versus git:<commit>.",
        parameters: Type.Object({ from: Type.String(), relation: Type.String(), to: Type.String(), note: Type.Optional(Type.String()) }),
        execute: async (_id, { from, relation, to, note }) => {
          const id = store.addLink({ from_ref: from, relation, to_ref: to, note: note ?? null, author_id: caller.id, source_entry_id: position().entryId });
          changed();
          return text(`Recorded link:${id}.`);
        },
      }),
      defineTool({
        name: "create_task",
        label: "create_task",
        description:
          "Create a task: a persistent goal with one directory. The host creates the directory at `path` (absolute, or relative to your working directory), or under the workspace state directory when no path is given. " +
          "The status starts as draft. Creating a task adds no participants and starts no work. `parent` records that the task is part of another task.",
        parameters: Type.Object({ goal: Type.String(), path: Type.Optional(Type.String()), parent: Type.Optional(Type.Integer()) }),
        execute: async (_id, { goal, path, parent }) => {
          const task = createTask(caller, goal, caller.cwd, path, parent);
          return text(`Created task ${task.id} with directory ${task.dir}.`);
        },
      }),
      defineTool({
        name: "work_on",
        label: "work_on",
        description:
          "Join a task as a participant and make it your current focus. Other participants and your other participations are unaffected. " +
          "With `pickup`, join only if the task is ready and has no participants, checked atomically; otherwise nothing changes. " +
          "Other participants receive a notice at their next turn.",
        parameters: Type.Object({ task: Type.Integer(), pickup: Type.Optional(Type.Boolean()) }),
        execute: async (_id, { task, pickup = false }) => {
          const joined = await workOn(caller, task, position().seq, pickup);
          return text(joined ? `Joined task ${task}; it is your focus.` : `Task ${task} is your focus.`);
        },
      }),
      defineTool({
        name: "leave_task",
        label: "leave_task",
        description:
          "End your participation in a task and clear your focus if it is on this task. The task's status does not change. Other participants receive a notice at their next turn.",
        parameters: Type.Object({ task: Type.Integer() }),
        execute: async (_id, { task }) => {
          await leaveTask(caller, task, position().seq);
          return text(`Left task ${task}.`);
        },
      }),
      defineTool({
        name: "set_task_status",
        label: "set_task_status",
        description:
          "Set a task's status to draft, ready or closed. Closing needs `outcome`, a short outcome or reference, and returns the task's requests that have no disposition. " +
          "Setting draft or ready on a closed task reopens it; earlier closes stay recorded. Other participants receive a notice at their next turn.",
        parameters: Type.Object({
          task: Type.Integer(),
          status: Type.Union([Type.Literal("draft"), Type.Literal("ready"), Type.Literal("closed")]),
          outcome: Type.Optional(Type.String()),
        }),
        execute: async (_id, { task, status, outcome }) => {
          const outstanding = await setTaskStatus(caller, task, status, outcome);
          const open = outstanding.map((r) => `message:${r.id} (response needed from ${r.responder})`).join(", ");
          return text(`Task ${task} is ${status}.${status === "closed" ? ` Requests without disposition: ${open || "none"}.` : ""}`);
        },
      }),
    ];
  }

  return { createTask, setTaskStatus, send, tools };
}

export type Tasks = ReturnType<typeof createTasks>;
