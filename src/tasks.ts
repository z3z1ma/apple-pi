import { guarded } from "./revision-guards.ts";
import { contributeMail, decisionMailHelp, decisionTarget, sendParameters } from "./decision-mail.ts";
import { decisionTarget as noticeTarget } from "./decision-people.ts";
import { recordDecisionUpdate } from "./decision-updates.ts";
import { currentPerson } from "./people.ts";
import { validateTaskBudget } from "./task-accounting.ts";
import { directionScope } from "./direction-scope.ts";
import { configuredWorkspace } from "./task-namespace.ts";
import type { ExplicitTaskOutcome } from "./core/task-outcome.ts";
import { validateAttachmentSelection } from "./core/attachments.ts";
import { routeMessage, type SendOptions } from "./message-routing.ts";
import { lineCount, prepareTaskDirectory, readDescription } from "./task-description.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SQLInputValue } from "node:sqlite";
import type { Static } from "typebox";
import { deadlineText, normalizeDeadline } from "./time.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { parameters, taskInputError, recordInputError } from "./parameters.ts";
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

// SDK coercion can erase an optional null before validation. Never silently
// turn a mistaken absence assertion into an unconditional write.
function preparePins(input: unknown) {
  if (input && typeof input === "object" && "expected" in input && !Array.isArray(input.expected))
    throw new Error("expected must be an array of revision pins. For absence use state:scope/key@absent.");
  return input;
}

// A null actor is the human operator.
type Actor = Trajectory | null;

function deliveryFacts(message: Delivery) {
  return [
    `message ${message.id}`,
    message.task_id !== null && `task ${message.task_id}`,
    message.kind === "message" &&
      message.reason === "participant" &&
      !message.wake &&
      "channel · for context, not directed to you",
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
  ...(message.chat_owner && { networkOwner: message.chat_owner }),
  ...(message.advisor && { advisor: message.advisor }),
  ...(message.person_id ? { person_id: message.person_id, person_name: message.person_name } : {}),
  ...(message.responder_person_id ? { responder_person_id: message.responder_person_id } : {}),
  kind: message.kind,
  task: message.task_id,
  ...(message.attachments
    ? {
        attachments: JSON.parse(message.attachments) as string[],
        ...(message.published && { publishedAttachments: true as const }),
      }
    : {}),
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
    publishAttachments = false,
  ) {
    const result = store.transaction(() => {
      const receipt = store.acceptMessage(message, audience, cites);
      // A retry must never promote a previously private attachment.
      if (publishAttachments && receipt.accepted) store.network.publishLocal(receipt.id);
      return receipt;
    });
    if (result.accepted && notifyHuman) notifyPeople(message.sender_id, message.humanRecipients ?? []);
    // A recipient that cannot be activated keeps the message pending; the others still get it.
    const unreached: string[] = [];
    for (const { trajectory_id, reason, wake } of audience) {
      if (reason === "participant" && !wake) continue;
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
    const states = store.readState(`task:${taskId}`);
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
        origin: directionScope(cwd),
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

  function checkedStatus(status: TaskStatus, reason?: string, refs?: string[]) {
    if (status !== "blocked") {
      if (reason !== undefined || refs !== undefined) throw new Error("Reason and refs require blocked status.");
      return { status, blocker: undefined } as const;
    }
    if (!reason?.trim()) throw new Error("A blocked task needs a nonblank reason.");
    return { status, blocker: { reason: reason.trim(), refs: refs?.map(store.canonicalReference) ?? [] } } as const;
  }

  function setTaskStatus(
    actor: Actor,
    taskId: number,
    status: TaskStatus,
    completion?: ExplicitTaskOutcome,
    result?: unknown,
    blocker?: Blocker,
    evidence?: { expected?: string[] | undefined; refs?: string[] | undefined },
  ) {
    const task = store.task(taskId);
    if (sameStatus(task, status, blocker)) throw new Error(`Task ${taskId} is already ${status}.`);
    const cites = blocker?.refs.map(parse) ?? [];
    const transition = store.setTaskStatus(taskId, status, actor?.id ?? null, completion, result, blocker, evidence);
    refresh(taskId);
    directoryChanged(taskId);
    if (transition.notice !== undefined) {
      changed();
      return { notice: transition.notice };
    }
    return statusNotice(taskId, actor, status, completion, blocker, cites);
  }

  function statusNotice(
    taskId: number,
    actor: Actor,
    status: TaskStatus,
    completion: ExplicitTaskOutcome | undefined,
    blocker: Blocker | undefined,
    cites: Reference[],
  ) {
    const summary = blocker?.reason ?? completion;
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
    { message, attachments = [], refs = [], request, answers, id, publishAttachments }: SendOptions,
    { recipients, taskId, responderId, humanRecipients, notifyHuman }: ReturnType<typeof routeMessage>,
  ) {
    const attachmentIds = selectedAttachmentIds(attachments);
    // Explicit references are validated as written, never guessed or silently discarded. Automatic citations are
    // still best-effort and deduplicated against the explicit ones by their parsed identity.
    refs = refs.map(store.canonicalReference);
    const citations = [
      ...refs.map(parse),
      ...referencesIn(message, store.referenceRules().rules).flatMap((ref) => known(ref) ?? []),
    ];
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
      publishAttachments,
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

  const statusByAction = { draft: "draft", ready: "ready", block: "blocked", close: "closed" } as const;
  async function joinTask(
    caller: Caller,
    { id: task, pickup = false, when, params = [] }: Static<typeof parameters.task>,
    signal?: AbortSignal,
  ) {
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
  }
  function changeStatus(
    caller: Caller,
    { id: task, completion, result, reason, refs, expected }: Static<typeof parameters.task>,
    next: TaskStatus,
  ) {
    const { status, blocker } = checkedStatus(next, reason, next === "closed" ? undefined : refs);
    const evidence = {
      expected,
      refs: next === "closed" ? refs?.map((r) => parse(r).ref) : undefined,
    };
    const cancelledDecisions = status === "closed" ? store.openDecisions(task) : [];
    const { notice } = setTaskStatus(caller.trajectory, task, status, completion, result, blocker, evidence);
    const change = { task, ref: `message:${notice}` };
    if (status === "blocked") {
      return {
        text: withReferences(`Task ${task} is blocked: ${blocker.reason}`, blocker.refs),
        ...change,
        status,
        ...blocker,
      };
    }
    if (status !== "closed") return { text: `Task ${task} is ${status}.`, ...change, status };
    const { openRequests, pending } = pendingResponses(task);
    const open = pending.join(", ");
    const cancelled = cancelledDecisions.map((d) => `decision:${d.id}`);
    const openChildren = store.children(task).filter((c) => c.status !== "closed");
    const children = openChildren.map((c) => `${c.id} (${c.status})`);
    const outcome = store.localTaskCompletions(task)[0]!;
    const ref = `task:${task}@${outcome.id}`;
    return {
      text: `Task ${task} is closed (${ref}). All participants and task assignments released. Requests without disposition: ${open || "none"}.${cancelled.length ? ` Cancelled: ${cancelled.join(", ")}.` : ""}${children.length ? ` Tasks in it not closed: ${children.join(", ")}.` : ""}`,
      ...change,
      status,
      openRequests,
      cancelledDecisions,
      openChildren,
      completion: outcome,
      ref,
    };
  }
  function observe(caller: Caller, input: Static<typeof parameters.record>) {
    const body = input.body!;
    let { subject, refs = [] } = input;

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
      input.expected,
    );
    changed();
    const ref = `observation:${id}`;
    return { text: `Recorded ${ref}.`, id, ref };
  }
  const sendOperation = defineOperation({
    name: "send",
    description:
      "Record a message in recipients’ mailboxes. Ordinary peer information is passive by default; use `wake:true` for an actionable handoff or urgent correction. `quiet:true` explicitly queues; `quiet:false` explicitly wakes. Requests, answers and direct human messages wake by default. Agents may address only other agents; reply to humans directly in chat. `task` files it on a task; `broadcast` also delivers it passively to participants at their next inference unless explicitly waking them. " +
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
          status: "accepted" as const,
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
      return { id, status: "accepted" as const, text: [text, ...unreached].join(" "), ref: `message:${id}` };
    },
  });
  const operations = [
    defineOperation({
      name: "record",
      description:
        "Durable, attributed, wakes nobody. Observe with body, optional subject, refs and expected; link references with from, relation, to and optional note; or update an answered decision:N with decision, kind, body and evidence refs (successor iff revisited). Refs include state:scope/key@revision, task:N, entry:agent/id, message:N, file:/absolute/path@sha256:hex and URLs.",
      parameters: parameters.record,
      prepareArguments: preparePins,
      run(caller, input) {
        const error = recordInputError(input);
        if (error) throw new Error(error);
        if (input.decision !== undefined) return recordDecisionUpdate(store, changed, parse, caller, input);
        if (input.from !== undefined) {
          const { from, relation, to, note } = input;
          const { entryId, callId } = caller.position();
          const id = store.addLink({
            from: parse(from),
            relation: relation!,
            to: parse(to!),
            note: note ?? null,
            author_id: caller.trajectory?.id ?? null,
            source_entry_id: entryId,
            script_call_id: callId,
          });
          changed();
          return { text: `Recorded link:${id}.`, id, ref: `link:${id}` };
        }
        return guarded(input.expected, () => observe(caller, input));
      },
    }),
    defineOperation({
      name: "task_create",
      description:
        "Create an unjoined draft in its own directory (optional path). One-line title; body writes task.md unless already present. Parent nests tasks.",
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
      name: "task",
      description:
        "Join and focus atomically (pickup requires ready and empty; when is SQL that must return a row, with ? params), leave, rename with title, or set status. Block needs reason. Close with completion and optional result, refs and expected; releases participants and assignments and cancels pending decisions, not execution. Any other status reopens. Results reads closure history and cursor.",
      parameters: parameters.task,
      prepareArguments: preparePins,
      run(caller, input, signal) {
        const error = taskInputError(input);
        if (error) throw new Error(error);
        const { id: task, action } = input;
        switch (action) {
          case "rename": {
            const title = input.title!;
            const notice = setTaskTitle(caller.trajectory, task, title);
            return {
              text: `Task ${task} is titled ${title.trim()}.`,
              task,
              title: title.trim(),
              ref: `message:${notice}`,
            };
          }
          case "join":
            return joinTask(caller, input, signal);
          case "leave": {
            leaveTask(participant(caller), task, caller.position().seq);
            return { text: `Left task ${task}.`, task };
          }
          case "results": {
            store.task(task);
            const history = { task, cursor: store.taskCursor(task), completions: store.localTaskCompletions(task) };
            return { text: JSON.stringify(history), ...history };
          }
          default:
            return { task, ...guarded(input.expected, () => changeStatus(caller, input, statusByAction[action])) };
        }
      },
    }),
  ];

  return {
    send,
    sendNotice,
    sendOperation,
    operations,
    refresh,
    retired,
    validateRefs: (refs: string[]) => refs.forEach(parse),
  };
}
