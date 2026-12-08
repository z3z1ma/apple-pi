import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { SQLInputValue } from "node:sqlite";
import { Type } from "typebox";
import { revisionOf } from "./instruments/files.ts";
import { parse as parseText } from "./instruments/parse.ts";
import { deadlineText, normalizeDeadline } from "./time.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { parameters } from "./parameters.ts";
import { reference, referencesIn, type Reference } from "./references.ts";
import {
  bareName,
  fewOf,
  type Audience,
  type Delivery,
  type Store,
  type TaskStatus,
  type Trajectory,
} from "./store.ts";

interface SendOptions {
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

// A null actor is the human operator.
type Actor = Trajectory | null;

// The text a delivery becomes for the model: host facts begin with "Host:", messages from trajectories and the
// human's task messages and requests with "From:", and the human's other messages are their own text.
export function deliveryContent(message: Delivery) {
  if (message.kind === "note" || message.kind === "interruption") return `Host: ${message.body}`;
  if (message.kind === "watcher") return `Host: Process ${message.pid} stdout: ${message.body}`;
  const sender = message.sender ?? "human";
  const facts = [
    `message ${message.id}`,
    message.task_id !== null && `task ${message.task_id}`,
    message.is_request && `response needed from ${message.responder ?? "human"}`,
    message.answers !== null && `answers request ${message.answers}`,
  ].filter(Boolean);
  if (message.kind === "notice") return `Host: Notice from ${sender} · ${facts.join(" · ")}: ${message.body}`;
  const refs = message.refs ? (JSON.parse(message.refs) as string[]) : [];
  const body = refs.length
    ? `${message.body}\n\nReferences:\n${refs.map((ref) => `- ${ref}`).join("\n")}`
    : message.body;
  if (!message.sender && facts.length === 1) return body;
  return `From: ${[sender, ...facts].join(" · ")}\n\n${body}`;
}

// What the human's view needs to show a delivered message without reading its text.
export const deliveryDetails = (message: Delivery) => ({
  messageId: message.id,
  sender: message.sender,
  kind: message.kind,
  task: message.task_id,
});
export type DeliveryDetails = ReturnType<typeof deliveryDetails>;

export function deliverySource(message: Delivery) {
  if (message.kind === "watcher") return "watcher";
  if (message.kind !== "message") return "note";
  return message.sender ? "peer" : "human";
}

const lineCount = (text: string) => (text ? text.replace(/\n$/, "").split("\n").length : 0);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function createTasks({
  store,
  tasksRoot,
  deliver,
  changed,
  read,
}: {
  store: Store;
  tasksRoot: string;
  deliver: (trajectory: Trajectory) => Promise<void>;
  changed: () => void;
  // A read-only query in a reader process, ended when signal aborts.
  read: (sql: string, params: SQLInputValue[], signal?: AbortSignal) => Promise<{ rows: unknown[] }>;
}) {
  async function accept(message: Parameters<Store["acceptMessage"]>[0], audience: Audience[], cites: Reference[] = []) {
    const result = store.acceptMessage(message, audience, cites);
    // A recipient that cannot be activated keeps the message pending; the others still get it.
    const unreached: string[] = [];
    for (const { trajectory_id, wake } of audience) {
      if (!wake) continue;
      const trajectory = store.trajectoryById(trajectory_id)!;
      await deliver(trajectory).catch((error: Error) =>
        unreached.push(`${trajectory.name} could not be activated: ${error.message}`),
      );
    }
    changed();
    return { ...result, unreached };
  }

  // A notice wakes no one, so it is recorded at once.
  function notice(taskId: number, actor: Actor, body: string) {
    const audience = store
      .participants(taskId)
      .filter((p) => p.id !== actor?.id)
      .map((p): Audience => ({ trajectory_id: p.id, reason: "participant", wake: false }));
    const message = {
      send_id: null,
      sender_id: actor?.id ?? null,
      task_id: taskId,
      kind: "notice" as const,
      body,
      is_request: false,
      responder_id: null,
      answers: null,
    };
    const result = store.acceptMessage(message, audience);
    changed();
    return result;
  }

  // Brings the task's row up to date with its task.md; returns the error of front matter that does not parse. Quick
  // reads the file only if its modification time differs from the row's.
  function refresh(taskId: number, quick = false) {
    const task = store.task(taskId);
    const file = join(task.dir, "task.md");
    let bytes: Buffer | null = null;
    let changedAt: string | null = null;
    try {
      changedAt = statSync(file).mtime.toISOString();
      if (quick && changedAt === task.description_changed_at) return;
      bytes = readFileSync(file);
    } catch {
      changedAt = null;
    }
    const text = bytes?.toString("utf8") ?? "";
    let meta: string | null = null;
    let error: string | undefined;
    try {
      const front = (parseText(text, "markdown") as { meta: Record<string, unknown> }).meta;
      if (Object.keys(front).length) meta = JSON.stringify(front);
    } catch (problem) {
      error = (problem as Error).message;
    }
    const description = {
      description_revision: bytes && revisionOf(bytes),
      description_changed_at: changedAt,
      description_lines: bytes && lineCount(text),
      meta,
    };
    if (store.setDescription(taskId, description)) changed();
    return error;
  }

  // The task's facts as a few lines of text, from its row brought up to date.
  function brief(taskId: number, actor: Trajectory) {
    const error = refresh(taskId);
    const task = store.task(taskId);
    const file = join(task.dir, "task.md");
    const description = task.description_revision
      ? [
          `${file}: ${plural(task.description_lines!, "line")}`,
          task.description_revision.slice(0, 15),
          `changed ${task.description_changed_at}`,
          task.meta && `meta ${task.meta}`,
        ]
      : [`${file}: no file`];
    const members = store
      .members(taskId)
      .map(
        (p) =>
          `${p.name === actor.name ? "you" : p.name} (${[p.held ? "stopped" : p.state, p.focused && "focused here"].filter(Boolean).join(", ")})`,
      );
    const requests = store.openRequests(taskId).map((r) => `message:${r.id} (response needed from ${r.responder})`);
    const links = store.linkCounts(taskId);
    const parent = task.parent_id === null ? null : store.task(task.parent_id);
    const children = store.children(taskId).map((c) => `${c.id} “${c.title}” (${c.status})`);
    return [
      `Task ${task.id} “${task.title}” · ${task.status} · ${task.dir}`,
      [...description, error && `front matter does not parse: ${error}`].filter(Boolean).join(" · "),
      `On it: ${members.join(", ")}`,
      store.taskDeadline(taskId) && `Advisory deadline: ${deadlineText(store.taskDeadline(taskId)!, Date.now())}`,
      requests.length && `Requests without answer: ${fewOf(requests)}`,
      links.out + links.inbound && `Links: ${links.out} from it, ${links.inbound} to it`,
      parent && `Part of task ${parent.id} “${parent.title}” (${parent.status})`,
      children.length && `Tasks in it: ${fewOf(children)}`,
    ].filter(Boolean);
  }

  // Each participation a retirement ended, as a notice from the retired agent to the task's other participants.
  function retired(left: { task_id: number; trajectory_id: string }[]) {
    for (const { task_id, trajectory_id } of left) {
      const agent = store.trajectoryById(trajectory_id)!;
      notice(task_id, agent, `${agent.name} left: retired.`);
    }
  }

  // A task's title is one line; its description is task.md in its directory.
  function checkedTitle(title: string) {
    if (!title.trim()) throw new Error("A task needs a title.");
    if (title.trim().includes("\n")) throw new Error("A task's title is one line; its detail goes in body or task.md.");
    return title.trim();
  }

  // A task.md already at path is adopted; with a body, it is refused.
  function createTask(
    actor: Actor,
    title: string,
    cwd: string,
    { body, path, parent, entryId = null }: { body?: string; path?: string; parent?: number; entryId?: string | null },
  ) {
    title = checkedTitle(title);
    if (parent !== undefined) store.task(parent);
    const dir = path === undefined ? null : resolve(cwd, path);
    if (dir && body !== undefined && existsSync(join(dir, "task.md")))
      throw new Error(`${join(dir, "task.md")} already exists; nothing was done.`);
    const task = store.addTask(
      { title, dir, parent_id: parent ?? null, created_by: actor?.id ?? null, source_entry_id: entryId },
      tasksRoot,
    );
    const file = join(task.dir, "task.md");
    mkdirSync(task.dir, { recursive: true });
    if (body !== undefined || !existsSync(file)) writeFileSync(file, body ?? "");
    refresh(task.id);
    changed();
    return { ...task, file, text: readFileSync(file, "utf8") };
  }

  // A condition is read first in a reader process, which a Stop ends however long it runs; only if it returned a row is
  // it read again on the host's connection, in the transaction that joins.
  async function workOn(
    actor: Trajectory,
    taskId: number,
    seq: number,
    pickup: boolean,
    when?: { sql: string; params: SQLInputValue[] },
    signal?: AbortSignal,
  ) {
    store.task(taskId);
    const started = performance.now();
    if (when && !(await read(when.sql, when.params, signal)).rows.length)
      throw new Error(`Task ${taskId}: the condition returned no row; nothing changed.`);
    const { joined } = store.joinTask(taskId, actor.id, seq, pickup, when);
    const seconds = when ? Math.round((performance.now() - started) / 1000) : 0;
    if (joined) notice(taskId, actor, `${actor.name} joined.`);
    changed();
    return { joined, seconds };
  }

  function leaveTask(actor: Trajectory, taskId: number, seq: number) {
    store.task(taskId);
    if (!store.leaveTask(taskId, actor.id, seq)) throw new Error(`You are not a participant in task ${taskId}.`);
    notice(taskId, actor, `${actor.name} left.`);
  }

  function setTaskStatus(actor: Actor, taskId: number, status: TaskStatus, outcome?: string) {
    const task = store.task(taskId);
    if (task.status === status) throw new Error(`Task ${taskId} is already ${status}.`);
    if (status === "closed" && !outcome?.trim()) throw new Error("Closing a task needs an outcome or reference.");
    store.setTaskStatus(taskId, status, outcome ?? null, actor?.id ?? null);
    refresh(taskId);
    const { id } = notice(taskId, actor, outcome ? `Status ${status}: ${outcome}` : `Status ${status}.`);
    return { notice: id };
  }

  function setTaskTitle(actor: Actor, taskId: number, title: string) {
    const task = store.task(taskId);
    title = checkedTitle(title);
    if (title === task.title) throw new Error(`Task ${taskId} already has this title; nothing changed.`);
    store.setTaskTitle(taskId, title);
    return notice(taskId, actor, `Title changed from “${task.title}” to “${title}”.`).id;
  }

  // Returns the accepted message with its audience; human is true when the human is asked or answered.
  async function send(
    actor: Actor,
    { message, refs = [], to = [], task, broadcast = false, quiet = false, request, answers, id }: SendOptions,
  ) {
    const answered = answers === undefined ? undefined : store.message(answers);
    if (answers !== undefined) {
      if (!answered?.is_request) throw new Error(`Message ${answers} is not a request.`);
      if (answered.responder_id !== (actor?.id ?? null))
        throw new Error(`Only the named responder can answer request ${answers}.`);
    }
    // A disposition with no other address goes to the request's sender, on the request's task.
    const reply = answered && !to.length && task === undefined ? answered : undefined;
    if (reply?.task_id != null) task = reply.task_id;
    if (broadcast && task === undefined) throw new Error("A broadcast needs a task.");
    if (!to.length && task === undefined && request === undefined && !reply)
      throw new Error("A message needs recipients or a task.");
    const record = task === undefined ? undefined : store.task(task);
    const asksHuman = request !== undefined && bareName(request).toLowerCase() === "human";
    const responder = request === undefined || asksHuman ? undefined : store.requireTrajectory(request);
    const audience: Audience[] = [];
    if (responder) audience.push({ trajectory_id: responder.id, reason: "responder", wake: !quiet });
    if (reply?.sender_id) audience.push({ trajectory_id: reply.sender_id, reason: "to", wake: !quiet });
    for (const name of to)
      audience.push({ trajectory_id: store.requireTrajectory(name).id, reason: "to", wake: !quiet });
    if (record && broadcast)
      for (const p of store.participants(record.id))
        if (p.id !== actor?.id) audience.push({ trajectory_id: p.id, reason: "participant", wake: !quiet });
    const closer = record?.status === "closed" && request !== undefined ? store.lastCloser(record.id) : null;
    if (closer && closer !== actor?.id) audience.push({ trajectory_id: closer, reason: "closer", wake: false });
    const recipients = audience.filter((a, i) => audience.findIndex((b) => b.trajectory_id === a.trajectory_id) === i);
    // Explicit references are validated as written, never guessed or silently discarded. Automatic citations are
    // still best-effort and deduplicated against the explicit ones by their parsed identity.
    const citations = [...refs.map(parse), ...referencesIn(message).flatMap((ref) => known(ref) ?? [])];
    const unique = [...new Map(citations.map((ref) => [ref.ref, ref])).values()];
    const result = await accept(
      {
        refs: refs.length ? JSON.stringify(refs) : null,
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
      unique,
    );
    return { ...result, recipients, human: asksHuman || (reply !== undefined && !reply.sender_id) };
  }

  const parse = (ref: string) =>
    reference(ref, (name, entry) => {
      const owner = entry && store.entryOwner(`${name}/${entry}`);
      return (owner ? store.trajectoryById(owner.id) : store.record(name)) ?? store.requireTrajectory(name);
    });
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
        "`refs` attaches exact references alongside the text; they are recorded as citations and delivered to recipients. A repeated `id` records nothing new. The result names who gets it and who wakes.",
      parameters: parameters.send,
      run: async (caller, options) => {
        const { id, accepted, recipients, human, unreached } = await send(caller.trajectory, options);
        if (!accepted)
          return {
            text: `Message ${id} was already accepted with this send ID; nothing new was recorded.`,
            ref: `message:${id}`,
          };
        const audience = [
          ...(human ? ["the human"] : []),
          ...recipients.map(
            (r) => `${store.trajectoryById(r.trajectory_id)!.name} (${r.wake ? "wakes" : "at next turn"})`,
          ),
        ];
        const text = audience.length
          ? `Accepted message ${id} for ${fewOf(audience)}.`
          : `Accepted message ${id} as a task record; no recipients.`;
        return { text: [text, ...unreached].join(" "), ref: `message:${id}` };
      },
    }),
    defineOperation({
      name: "observe",
      description:
        "Record an attributed observation with its body, optional subject reference and supporting refs. It is durable, changes no task or message state, and wakes no one. Query observations and their about/cites links with introspect. Use send instead when someone needs to hear or act on it.",
      parameters: parameters.observe,
      run: (caller, { body, subject, refs = [] }) => {
        if (!body.trim()) throw new Error("An observation needs a nonempty body.");
        const { entryId, callId } = caller.position();
        const id = store.addObservation(
          {
            body,
            subject,
            refs,
            author_id: caller.trajectory?.id ?? null,
            source_entry_id: entryId,
            script_call_id: callId,
          },
          subject === undefined ? undefined : parse(subject),
          refs.map(parse),
        );
        changed();
        return { text: `Recorded observation:${id}.`, ref: `observation:${id}` };
      },
    }),
    defineOperation({
      name: "link",
      description:
        "Record an attributed, directed assertion `from` one reference `relation` `to` another, such as task:3 rhymes-with file:/abs/path@sha256:<hex>; `relation` is any word you choose. The host records you, the time and your current entry; it delivers nothing and changes nothing else. " +
        "References: task:<id>, trajectory:<name>, entry:<trajectory>/<id>, message:<id>, observation:<id>, link:<id>, file:<absolute path>, concept:<name>, human, or a URL or provider ID such as jira:PI-7; @<revision> names an observed revision.",
      parameters: parameters.link,
      run: (caller, { from, relation, to, note }) => {
        const { entryId, callId } = caller.position();
        const id = store.addLink({
          from: parse(from),
          relation,
          to: parse(to),
          note: note ?? null,
          author_id: caller.trajectory?.id ?? null,
          source_entry_id: entryId,
          script_call_id: callId,
        });
        changed();
        return { text: `Recorded link:${id}.`, ref: `link:${id}` };
      },
    }),
    defineOperation({
      name: "create_task",
      description:
        "Create a task with a one-line `title`. The task is its directory, at `path` or under the workspace state directory. task.md there is its full description, Markdown as long and detailed as the work needs: `body` writes it; a task.md already at `path` is kept. The task's other files live beside it. It starts as draft, with no participants. `parent` makes it part of another task.",
      parameters: parameters.create_task,
      run: (caller, { title, body, path, parent, deadline }) => {
        const target = deadline === undefined ? null : normalizeDeadline(deadline);
        const { id, dir, file, text } = createTask(caller.trajectory, title, caller.cwd, {
          body,
          path,
          parent,
          entryId: caller.position().entryId,
        });
        if (target) {
          const { entryId, callId } = caller.position();
          store.setDeadline({ task: id }, target, caller.trajectory?.id ?? null, entryId, callId);
          changed();
        }
        return {
          text: `Created task ${id}. Its directory is ${dir}; its description is ${file} (${text ? plural(lineCount(text), "line") : "empty"}).`,
          id,
          dir,
          ref: `task:${id}`,
        };
      },
    }),
    defineOperation({
      name: "set_task_title",
      description:
        "Set a task's one-line title. Its description is task.md in its directory. Participants get a notice at their next inference.",
      parameters: parameters.set_task_title,
      run: (caller, { task, title }) => {
        const notice = setTaskTitle(caller.trajectory, task, title);
        return { text: `Task ${task} is titled ${title.trim()}.`, ref: `message:${notice}` };
      },
    }),
    defineOperation({
      name: "work_on",
      description:
        "Join a task and make it your focus; other participants are unaffected. With `pickup`, join only if the task is ready and has no participants. With `when`, join only if that read-only introspect query, `params` bound to its ?, returns a row. " +
        "The check and the join are one atomic step with no other change between them: agents that want the same work under one rule cannot both take it. The result states the task's facts. Participants get a notice at their next inference.",
      parameters: Type.Object({
        task: Type.Integer(),
        pickup: Type.Optional(Type.Boolean()),
        when: Type.Optional(Type.String()),
        params: Type.Optional(Type.Array(Type.Union([Type.String(), Type.Number(), Type.Null()]))),
      }),
      run: async (caller, { task, pickup = false, when, params = [] }, signal) => {
        const actor = participant(caller);
        const { joined, seconds } = await workOn(
          actor,
          task,
          caller.position().seq,
          pickup,
          when === undefined ? undefined : { sql: when, params },
          signal,
        );
        const head = joined ? `Joined task ${task}; it is your focus.` : `Task ${task} is your focus.`;
        return {
          text: [head, ...brief(task, actor), seconds && `The condition took ${seconds} s.`].filter(Boolean).join("\n"),
        };
      },
    }),
    defineOperation({
      name: "leave_task",
      description:
        "End your participation in a task. Its status does not change. Participants get a notice at their next inference.",
      parameters: Type.Object({ task: Type.Integer() }),
      run: (caller, { task }) => {
        leaveTask(participant(caller), task, caller.position().seq);
        return { text: `Left task ${task}.` };
      },
    }),
    defineOperation({
      name: "set_task_status",
      description:
        "Set a task to draft, ready or closed. Closing needs an `outcome` and returns the task's unanswered requests and its tasks that are not closed; draft or ready reopens a closed task. Participants get a notice at their next inference.",
      parameters: parameters.set_task_status,
      run: (caller, { task, status, outcome }) => {
        const { notice } = setTaskStatus(caller.trajectory, task, status, outcome || undefined);
        const ref = `message:${notice}`;
        if (status !== "closed") return { text: `Task ${task} is ${status}.`, ref };
        const open = store
          .openRequests(task)
          .map((r) => `message:${r.id} (response needed from ${r.responder})`)
          .join(", ");
        const children = store
          .children(task)
          .filter((c) => c.status !== "closed")
          .map((c) => `${c.id} (${c.status})`);
        return {
          text: `Task ${task} is closed. Requests without disposition: ${open || "none"}.${children.length ? ` Tasks in it not closed: ${children.join(", ")}.` : ""}`,
          ref,
        };
      },
    }),
  ];

  return { send, operations, refresh, retired };
}
