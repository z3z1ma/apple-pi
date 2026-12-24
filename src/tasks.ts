import { contributeMail, decisionMailHelp, decisionTarget, sendParameters } from "./decision-mail.ts";
import { decisionTarget as noticeTarget } from "./decision-people.ts";
import { decisionUpdateOperation } from "./decision-updates.ts";
import { currentPerson } from "./people.ts";
import { validateTaskBudget } from "./task-accounting.ts";
import { configuredWorkspace } from "./task-namespace.ts";
import type { ExplicitTaskOutcome } from "./core/task-outcome.ts";
import { coordinationOperations } from "./task-coordination-operations.ts";
import { validateAttachmentSelection } from "./core/attachments.ts";
import { routeMessage, type SendOptions } from "./message-routing.ts";
import { lineCount, prepareTaskDirectory, readDescription } from "./task-description.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SQLInputValue } from "node:sqlite";
import { Type } from "typebox";
import { deadlineText, normalizeDeadline } from "./time.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { parameters } from "./parameters.ts";
import { reference, referencesIn, withReferences, type Reference } from "./references.ts";
import {
  fewOf,
  type Audience,
  type Delivery,
  type Store,
  type Task,
  type TaskStatus,
  type Trajectory,
} from "./store.ts";

// A null actor is the human operator.
type Actor = Trajectory | null;

function deliveryFacts(message: Delivery) {
  return [
    `message ${message.id}`,
    message.task_id !== null && `task ${message.task_id}`,
    message.is_request && `response needed from ${message.responder ?? "human"}`,
    message.answers !== null && `answers request ${message.answers}`,
  ].filter(Boolean);
}

function deliverySender(message: Delivery) {
  return message.sender ?? (message.person_id ? `person:${message.person_id} (${message.person_name})` : "human");
}

// The text a delivery becomes for the model: host facts begin with "Host:", messages from trajectories and the
// authenticated people with "From:". Historical anonymous plain messages retain their original format.
export function deliveryContent(message: Delivery) {
  const refs = message.refs ? (JSON.parse(message.refs) as string[]) : [];
  const body = withReferences(message.body, refs);
  if (message.network_sender) return body;
  if (message.kind === "note" || message.kind === "interruption") return `Host: ${message.body}`;
  if (message.kind === "watcher") return `Host: Process ${message.pid} stdout: ${message.body}`;
  const sender = deliverySender(message);
  const facts = deliveryFacts(message);
  if (message.kind === "notice") return `Host: Notice from ${sender} · ${facts.join(" · ")}: ${body}`;
  if (!message.sender && !message.person_id && facts.length === 1) return body;
  return `From: ${[sender, ...facts].join(" · ")}\n\n${body}`;
}

// What the human's view needs to show a delivered message without reading its text.
export const deliveryDetails = (message: Delivery) => ({
  messageId: message.id,
  ...(message.network_sender && message.refs ? { networkRefs: JSON.parse(message.refs) as string[] } : {}),
  sender: message.network_sender ?? message.sender,
  ...(message.person_id ? { person_id: message.person_id, person_name: message.person_name } : {}),
  ...(message.responder_person_id ? { responder_person_id: message.responder_person_id } : {}),
  kind: message.kind,
  task: message.task_id,
  ...(message.attachments ? { attachments: JSON.parse(message.attachments) as string[] } : {}),
});
export type DeliveryDetails = ReturnType<typeof deliveryDetails>;

export function deliverySource(message: Delivery) {
  if (message.network_sender) return "peer";
  if (message.kind === "watcher") return "watcher";
  if (message.kind !== "message") return "note";
  return message.sender ? "peer" : "human";
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

type Blocker = { reason: string; refs: string[] };

function blockerText(task: Task) {
  if (!task.blocked_reason) return null;
  return withReferences(`Blocked: ${task.blocked_reason}`, JSON.parse(task.blocked_refs ?? "[]") as string[]);
}

function sameStatus(task: Task, status: TaskStatus, blocker?: Blocker) {
  if (task.status !== status) return false;
  if (!blocker) return true;
  return (
    task.blocked_reason === blocker.reason &&
    JSON.stringify(JSON.parse(task.blocked_refs ?? "[]")) === JSON.stringify(blocker.refs)
  );
}

export function createTasks({
  store,
  tasksRoot,
  deliver,
  changed,
  directoryChanged,
  attention,
  read,
}: {
  store: Store;
  tasksRoot: string;
  deliver: (trajectory: Trajectory) => Promise<void>;
  changed: () => void;
  directoryChanged: (id: number) => void;
  attention: (agent: string, personId?: string) => void;
  // A read-only query in a reader process, ended when signal aborts.
  read: (sql: string, params: SQLInputValue[], signal?: AbortSignal) => Promise<{ rows: unknown[] }>;
}) {
  function notifyPeople(sender: string | null, recipients: string[]) {
    if (sender) {
      const name = store.trajectoryById(sender)!.name;
      if (recipients.includes("human")) attention(name);
      else for (const address of recipients) attention(name, address.slice(7));
      return;
    }
    const author = currentPerson();
    if (!author) return;
    for (const { id } of store.people) {
      if (author.id !== id && (recipients.includes("human") || recipients.includes(`person:${id}`)))
        attention(`person:${author.id}`, id);
    }
  }

  async function accept(
    message: Parameters<Store["acceptMessage"]>[0],
    audience: Audience[],
    cites: Reference[] = [],
    notifyHuman = false,
  ) {
    const result = store.acceptMessage(message, audience, cites);
    if (result.accepted && notifyHuman) notifyPeople(message.sender_id, message.humanRecipients ?? []);
    // A recipient that cannot be activated keeps the message pending; the others still get it.
    const unreached: string[] = [];
    for (const { trajectory_id } of audience) {
      const trajectory = store.trajectoryById(trajectory_id)!;
      await deliver(trajectory).catch((error: Error) =>
        unreached.push(`${trajectory.name} could not be activated: ${error.message}`),
      );
    }
    changed();
    return { ...result, unreached };
  }

  // A notice wakes no one, so it is recorded at once.
  function notice(taskId: number, actor: Actor, body: string, refs: string[] = [], cites: Reference[] = []) {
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
      refs: refs.length ? JSON.stringify(refs) : null,
      is_request: false,
      responder_id: null,
      answers: null,
    };
    const result = store.acceptMessage(message, audience, cites);
    changed();
    return result;
  }

  function refresh(taskId: number, quick = false) {
    const task = store.task(taskId);
    const snapshot = readDescription(task, quick);
    if (!snapshot) return;
    if (snapshot.description && store.setDescription(taskId, snapshot.description)) changed();
    return snapshot.error;
  }

  function coordinationFacts(taskId: number) {
    const states = store.readTaskState(taskId);
    const claims = store.taskClaims(taskId);
    return [
      states.length > 0 && `State keys: ${fewOf(states.map((r) => r.key))}`,
      claims.length > 0 && `Claims: ${fewOf(claims.map((r) => `${r.resource} (${r.owner})`))}`,
    ];
  }

  // The task's facts as a few lines of text, from its row brought up to date.
  function pendingResponses(task: number) {
    const openRequests = store.openRequests(task);
    const openDecisions = store.openDecisions(task);
    const pending = [
      ...openRequests.map((r) => `message:${r.id} (response needed from ${r.responder})`),
      ...openDecisions.map((r) => `decision:${r.id} (response needed from ${r.responder})`),
    ];
    return { openRequests, pending };
  }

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
    const { pending: requests } = pendingResponses(taskId);
    const links = store.linkCounts(taskId);
    const parent = task.parent_id === null ? null : store.task(task.parent_id);
    const children = store.children(taskId).map((c) => `${c.id} “${c.title}” (${c.status})`);
    return [
      `Task ${task.id} “${task.title}” · ${task.status} · ${task.dir}`,
      blockerText(task),
      [...description, error].filter(Boolean).join(" · "),
      `Execution workspace (opt-in): ${store.configuredTaskWorkspace(taskId) ?? join(task.dir, "workspace")}`,
      `On it: ${members.join(", ")}`,
      ...coordinationFacts(taskId),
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
    {
      body,
      path,
      workspace,
      parent,
      entryId = null,
    }: {
      body?: string | undefined;
      path?: string | undefined;
      workspace?: string | undefined;
      parent?: number | undefined;
      entryId?: string | null;
    },
  ) {
    title = checkedTitle(title);
    if (parent !== undefined) store.task(parent);
    const workspacePath = configuredWorkspace(cwd, workspace);
    const dir = prepareTaskDirectory(cwd, path, body);
    const task = store.addTask(
      {
        title,
        dir,
        parent_id: parent ?? null,
        created_by: actor?.id ?? null,
        source_entry_id: entryId,
        workspace: workspacePath,
      },
      tasksRoot,
    );
    const file = join(task.dir, "task.md");
    mkdirSync(task.dir, { recursive: true });
    if (body !== undefined || !existsSync(file)) writeFileSync(file, body ?? "");
    refresh(task.id);
    directoryChanged(task.id);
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

  function validateCompletion(
    status: TaskStatus,
    outcome?: string,
    completion?: ExplicitTaskOutcome,
    result?: unknown,
  ) {
    if (status === "closed" && !completion && !outcome?.trim())
      throw new Error("Closing a task needs an outcome or reference.");
    if (status !== "closed" && (completion !== undefined || result !== undefined))
      throw new Error("Completion and result require closed status.");
  }

  function blockerFor(status: TaskStatus, reason?: string, refs?: string[]) {
    if (status !== "blocked") {
      if (reason !== undefined || refs !== undefined) throw new Error("Reason and refs require blocked status.");
      return undefined;
    }
    if (!reason?.trim()) throw new Error("A blocked task needs a nonblank reason.");
    return { reason: reason.trim(), refs: refs ?? [] };
  }

  function setTaskStatus(
    actor: Actor,
    taskId: number,
    status: TaskStatus,
    outcome?: string,
    completion?: ExplicitTaskOutcome,
    result?: unknown,
    blocker?: Blocker,
  ) {
    const task = store.task(taskId);
    if (sameStatus(task, status, blocker)) throw new Error(`Task ${taskId} is already ${status}.`);
    validateCompletion(status, outcome, completion, result);
    if (blocker && outcome !== undefined) throw new Error("Use reason, not outcome, when setting blocked status.");
    const cites = blocker?.refs.map(parse) ?? [];
    const transition = store.setTaskStatus(
      taskId,
      status,
      outcome ?? null,
      actor?.id ?? null,
      completion,
      result,
      blocker,
    );
    refresh(taskId);
    directoryChanged(taskId);
    if (transition.notice !== undefined) {
      changed();
      return { notice: transition.notice };
    }
    return statusNotice(taskId, actor, status, outcome, completion, blocker, cites);
  }

  function statusNotice(
    taskId: number,
    actor: Actor,
    status: TaskStatus,
    outcome: string | undefined,
    completion: ExplicitTaskOutcome | undefined,
    blocker: Blocker | undefined,
    cites: Reference[],
  ) {
    const summary = blocker?.reason ?? [completion, outcome].filter(Boolean).join(": ");
    const { id } = notice(
      taskId,
      actor,
      summary ? `Status ${status}: ${summary}` : `Status ${status}.`,
      blocker?.refs,
      cites,
    );
    return { notice: id };
  }

  function setTaskTitle(actor: Actor, taskId: number, title: string) {
    const task = store.task(taskId);
    title = checkedTitle(title);
    if (title === task.title) throw new Error(`Task ${taskId} already has this title; nothing changed.`);
    store.setTaskTitle(taskId, title);
    return notice(taskId, actor, `Title changed from “${task.title}” to “${title}”.`).id;
  }

  function selectedAttachmentIds(attachments: string[]) {
    validateAttachmentSelection(attachments, store.attachmentMetadata);
    return attachments.length ? JSON.stringify(attachments) : null;
  }

  // Returns the accepted message with its agent and human audiences.
  async function send(actor: Actor, options: SendOptions) {
    const { to = [], task, broadcast = false, quiet, wake, request, answers } = options;
    const address = routeMessage(store, actor, { to, task, broadcast, quiet, wake, request, answers });
    return recordMail(actor, options, address);
  }

  // Internal one-way delivery for elicit. Never accept send options from its caller.
  async function sendNotice(
    actor: Trajectory,
    { notice, to, refs = [], task }: { notice: string; to?: string; refs?: string[]; task?: number },
  ) {
    if (!notice.trim()) throw new Error("A notice needs nonempty text.");
    const person = noticeTarget(store.people, to);
    const target = person ? `person:${person.id}` : "human";
    const { id } = await recordMail(
      actor,
      { message: notice, refs },
      {
        recipients: [],
        taskId: task === undefined ? (store.focusedTask(actor.id)?.id ?? null) : store.task(task).id,
        responderId: null,
        humanRecipients: [target],
        notifyHuman: true,
      },
    );
    return { id, ref: `message:${id}`, text: `Notice sent to ${target} (message:${id}). No answer pending.` };
  }

  async function recordMail(
    actor: Actor,
    { message, attachments = [], refs = [], request, answers, id }: SendOptions,
    { recipients, taskId, responderId, humanRecipients, notifyHuman }: ReturnType<typeof routeMessage>,
  ) {
    const attachmentIds = selectedAttachmentIds(attachments);
    // Explicit references are validated as written, never guessed or silently discarded. Automatic citations are
    // still best-effort and deduplicated against the explicit ones by their parsed identity.
    refs = refs.map(store.canonicalReference);
    const citations = [...refs.map(parse), ...referencesIn(message).flatMap((ref) => known(ref) ?? [])];
    const unique = [...new Map(citations.map((ref) => [ref.ref, ref])).values()];
    const result = await accept(
      {
        refs: refs.length ? JSON.stringify(refs) : null,
        attachments: attachmentIds,
        send_id: id ?? null,
        sender_id: actor?.id ?? null,
        task_id: taskId,
        kind: "message",
        body: message,
        is_request: request !== undefined,
        responder_id: responderId,
        humanRecipients,
        answers: answers ?? null,
      },
      recipients,
      unique,
      notifyHuman,
    );
    return { ...result, recipients, humanRecipients };
  }

  const parse = (ref: string) =>
    reference(store.canonicalReference(ref), (name, entry) => {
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
    ...coordinationOperations(store, changed),
    defineOperation({
      name: "send",
      description:
        "Record a message in recipients’ mailboxes. Ordinary peer information is passive by default; use `wake:true` for an actionable handoff or urgent correction. `quiet:true` explicitly queues; `quiet:false` explicitly wakes. Requests, answers, and human-originated messages wake by default. Agents may address only peers; use `elicit` for human questions or notices. `task` files it on a task; `broadcast` also delivers it to the task's participants. " +
        "`request` names the one agent whose response it needs. `answers` marks the request with that message ID answered; only its responder can answer, and with no `to` or `task` the answer goes to the request's sender. " +
        "`attachments` includes uploaded files or images by ID. `refs` attaches exact references alongside the text; they are recorded as citations and delivered to recipients. A repeated `id` records nothing new. The result names who gets it and who wakes." +
        decisionMailHelp,
      parameters: sendParameters,
      run: async (caller, options) => {
        if ("host" in options || "team" in options || "artifact" in options)
          throw new Error("Remote send requires a network connection and a host. Nothing was sent locally.");
        const decision = decisionTarget(options);
        if (decision !== undefined) {
          const result = contributeMail(store, caller, decision, options, parse);
          changed();
          return result;
        }
        const { id, accepted, recipients, humanRecipients, unreached } = await send(caller.trajectory, options);
        if (!accepted)
          return {
            id,
            status: "accepted",
            text: `Message ${id} was already accepted with this send ID; nothing new was recorded.`,
            ref: `message:${id}`,
          };
        const audience = [
          ...humanRecipients.map((address) => (address === "human" ? "the human" : address)),
          ...recipients.map(
            (r) => `${store.trajectoryById(r.trajectory_id)!.name} (${r.wake ? "wakes" : "at next turn"})`,
          ),
        ];
        const text = audience.length
          ? `Accepted message ${id} for ${fewOf(audience)}.`
          : `Accepted message ${id} as a task record; no recipients.`;
        return { id, status: "accepted", text: [text, ...unreached].join(" "), ref: `message:${id}` };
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
        refs = refs.map(store.canonicalReference);
        if (subject !== undefined) subject = store.canonicalReference(subject);
        const id = store.addObservation(
          {
            body,
            ...(subject === undefined ? {} : { subject }),
            refs,
            author_id: caller.trajectory?.id ?? null,
            source_entry_id: entryId,
            script_call_id: callId,
          },
          subject === undefined ? undefined : parse(subject),
          refs.map(parse),
        );
        changed();
        return { text: `Recorded observation:${id}.`, id, ref: `observation:${id}` };
      },
    }),
    decisionUpdateOperation(store, changed, parse),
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
        return { text: `Recorded link:${id}.`, id, ref: `link:${id}` };
      },
    }),
    defineOperation({
      name: "task_create",
      description:
        "Create a task with a one-line `title`. The task is its directory, at `path` or under the workspace state directory. task.md there is its full description, Markdown as long and detailed as the work needs: `body` writes it; a task.md already at `path` is kept. The task's other files live beside it. It starts as draft, with no participants. `parent` makes it part of another task. `workspace` optionally configures the directory for opt-in namespaced execution (default: task directory/workspace).",
      parameters: parameters.task_create,
      run: (caller, { title, body, path, workspace, parent, deadline, budget }) => {
        const target = deadline === undefined ? null : normalizeDeadline(deadline);
        if (budget !== undefined) validateTaskBudget(budget);
        const { id, dir, file, text } = createTask(caller.trajectory, title, caller.cwd, {
          body,
          path,
          workspace,
          parent,
          entryId: caller.position().entryId,
        });
        if (budget !== undefined) {
          store.accounting.setTaskBudget(id, budget);
          changed();
        }
        if (target) {
          const { entryId, callId } = caller.position();
          store.setDeadline({ task: id }, target, caller.trajectory?.id ?? null, entryId, callId);
          changed();
        }
        return {
          text: `Created task ${id}. Its directory is ${dir}; its description is ${file} (${text ? plural(lineCount(text), "line") : "empty"}).`,
          id,
          dir,
          file,
          workspace: store.configuredTaskWorkspace(id) ?? join(dir, "workspace"),
          ref: `task:${id}`,
        };
      },
    }),
    defineOperation({
      name: "task_rename",
      description:
        "Set a task's one-line title. Its description is task.md in its directory. Participants get a notice at their next inference.",
      parameters: parameters.task_rename,
      run: (caller, { task, title }) => {
        const notice = setTaskTitle(caller.trajectory, task, title);
        return { text: `Task ${task} is titled ${title.trim()}.`, task, title: title.trim(), ref: `message:${notice}` };
      },
    }),
    defineOperation({
      name: "task_join",
      description:
        "Join a non-closed task and make it your focus; other participants are unaffected. With `pickup`, join only if the task is ready and has no participants. With `when`, join only if that read-only introspect query, `params` bound to its ?, returns a row. " +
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
          task,
          joined,
          text: [head, ...brief(task, actor), seconds && `The condition took ${seconds} s.`].filter(Boolean).join("\n"),
        };
      },
    }),
    defineOperation({
      name: "task_leave",
      description:
        "End your participation in a task. Its status does not change. Participants get a notice at their next inference.",
      parameters: Type.Object({ task: Type.Integer() }),
      run: (caller, { task }) => {
        leaveTask(participant(caller), task, caller.position().seq);
        return { text: `Left task ${task}.`, task };
      },
    }),
    defineOperation({
      name: "task_results",
      description:
        "Read immutable task closure records, newest first, and a completion cursor (0 if never closed). Legacy closures have unspecified outcome. Reopening preserves prior records. Does not wake anyone.",
      parameters: Type.Object({ task: Type.Integer() }),
      run: (_caller, { task }) => {
        store.task(task);
        const history = { task, cursor: store.taskCursor(task), completions: store.taskCompletions(task) };
        return { text: JSON.stringify(history), ...history };
      },
    }),
    defineOperation({
      name: "task_status",
      description:
        "Set a task to draft, ready, blocked or closed. Blocked requires a nonblank reason and optional refs; update a blocker by setting blocked again with changed metadata. Blocked describes work, not execution admission, and suppresses quiescence reminders. Closing needs legacy `outcome` text or explicit `completion` (success/failure/cancelled), may include a structured `result`, and returns unanswered peer requests, cancelled human decisions and non-closed children. Closure ends all participation, focus on that task, and its spawn assignments, with quiet notices; active execution is unchanged. Any non-closed status reopens a closed task without restoring assignments. Participants get a notice at their next inference.",
      parameters: parameters.task_status,
      run: (caller, { task, status, outcome, completion, result, reason, refs }) => {
        const blocker = blockerFor(status, reason, refs);
        const cancelledDecisions = status === "closed" ? store.openDecisions(task) : [];
        const { notice } = setTaskStatus(
          caller.trajectory,
          task,
          status,
          outcome || undefined,
          completion,
          result,
          blocker,
        );
        const change = { task, status, ref: `message:${notice}` };
        if (blocker)
          return {
            text: withReferences(`Task ${task} is blocked: ${blocker.reason}`, blocker.refs),
            ...change,
            ...blocker,
          };
        if (status !== "closed") return { text: `Task ${task} is ${status}.`, ...change };
        const { openRequests, pending } = pendingResponses(task);
        const open = pending.join(", ");
        const cancelled = cancelledDecisions.map((d) => `decision:${d.id}`);
        const openChildren = store.children(task).filter((c) => c.status !== "closed");
        const children = openChildren.map((c) => `${c.id} (${c.status})`);
        return {
          text: `Task ${task} is closed. All participants and task assignments released. Requests without disposition: ${open || "none"}.${cancelled.length ? ` Cancelled: ${cancelled.join(", ")}.` : ""}${children.length ? ` Tasks in it not closed: ${children.join(", ")}.` : ""}`,
          ...change,
          openRequests,
          cancelledDecisions,
          openChildren,
          completion: store.taskCompletions(task)[0],
        };
      },
    }),
  ];

  return { send, sendNotice, operations, refresh, retired, validateRefs: (refs: string[]) => refs.forEach(parse) };
}
