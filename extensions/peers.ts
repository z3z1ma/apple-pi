import { registerNamedTool } from "./tool-names.ts";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Type } from "typebox";
import type { Model } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionFactory,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { profileProblem } from "./profile.ts";
import { releaseClaims, readTask, taskWorkspace, readTaskCompletions, reconcileClosedAssignments } from "./tasks.ts";
import { admissionAllowed, prospectiveTask, observedRunUsage } from "./task-execution.ts";
import {
  activeRun,
  beginRun,
  recordRunUsage,
  completionHistory,
  FINISH_OUTCOME,
  interruptRuns,
  recoverRuns,
  settleRun,
  type CompletionDetails,
} from "./completions.ts";
import { notifyWaiters, selectEvents, SELECT_PARAMETERS, prepareSelectArguments } from "./select.ts";

/**
 * Peer agents: independent native SDK sessions in this process, one live group per foreground
 * session generation. No database, no scheduler: a per-member FIFO mailbox that is drained only
 * when its owner is idle (level-triggered; see docs/research/plugin-lifecycle.md).
 */
export interface PeerOptions {
  /** Model/auth runtime for peers. Default: Pi's configured credentials and models. */
  modelRuntime?: ModelRuntime;
  agentDir?: string;
}
type State = "idle" | "running" | "stopping" | "stopped";
type Delivery = "queued" | "sending" | "failed";
interface Envelope {
  id: string;
  from: string;
  text: string;
  delivery: Delivery;
  quiet: boolean;
  /** Lifecycle notices are visible context, not application mail or select events. */
  notice?: true;
  refs?: string[];
}
interface Member {
  name: string;
  origin: string | null;
  session?: AgentSession;
  defaultTask?: number | null;
  cancelRun?(runId: string): void;
  sessionFile: string;
  cwd?: string;
  recent?: string;
  /** Accepted, but not yet acknowledged by a native custom_message record. */
  mailbox: Envelope[];
  stopped: boolean;
  stopping: boolean;
  stop?: Promise<void>;
  pump(): void;
  idle(): boolean;
}
export interface Group {
  closed: boolean;
  sessionId: string;
  dir: string;
  cwd: string;
  members: Map<string, Member>;
  reservations: Set<string>;
  spawning: Set<Promise<Member>>;
  runtime?: Promise<ModelRuntime>;
  options: PeerOptions;
  notifyHuman(text: string): void;
  notice?(sessionId: string, text: string): void;
  changed(): void;
}

const MESSAGE = "apple-pi.message";
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const NAMES =
  "Ada Bo Cy Di Ed Flo Gus Hal Ivy Jo Kai Lu Mo Nia Oz Pip Quin Rae Sol Tam Uma Vic Wren Xan Yuri Zed".split(" ");
const REVISION = "apple-pi.context.v1";
const OBJECT = { additionalProperties: false } as const;

const key = (name: string) => name.replace(/^@/, "").toLowerCase();
function find(group: Group, name: string) {
  return group.members.get(key(name));
}
function state(member: Member): State {
  if (member.stopped) return "stopped";
  if (member.stopping) return "stopping";
  return member.idle() ? "idle" : "running";
}
function freshName(group: Group, wanted: string | undefined): string {
  if (wanted !== undefined) {
    const name = wanted.replace(/^@/, "");
    if (!NAME.test(name))
      throw Error(
        `Name ${JSON.stringify(wanted)} must be one word: a letter, then letters, digits, - or _ (at most 32).`,
      );
    if (find(group, name) || group.reservations.has(key(name))) throw Error(`The name ${name} is taken in this group.`);
    return name;
  }
  for (let round = 1; ; round++)
    for (const base of NAMES) {
      const name = round === 1 ? base : `${base}${round}`;
      if (!find(group, name) && !group.reservations.has(key(name))) return name;
    }
}
function text(t: string) {
  return { content: [{ type: "text" as const, text: t }], details: undefined };
}
function deliverText(e: Envelope) {
  return `From: ${e.from}\n${e.text}${e.refs?.length ? `\nReferences: ${e.refs.join(", ")}` : ""}`;
}
function customMessage(e: Envelope) {
  return {
    customType: MESSAGE,
    content: deliverText(e),
    display: true,
    details: { id: e.id, from: e.from, quiet: e.quiet, refs: e.refs ?? [], ...(e.notice ? { notice: true } : {}) },
  };
}
function messageId(message: { role: string; customType?: string; details?: unknown }): string | undefined {
  if (
    message.role !== "custom" ||
    message.customType !== MESSAGE ||
    !message.details ||
    typeof message.details !== "object"
  )
    return undefined;
  const id = (message.details as { id?: unknown }).id;
  return typeof id === "string" ? id : undefined;
}

/** Native records, not sendCustomMessage's run promise, acknowledge delivery. */
function reconcile(group: Group, member: Member, branch: SessionEntry[]) {
  if (!member.mailbox.length) return;
  const recorded = new Set(
    branch.flatMap((e) => {
      if (e.type !== "custom_message" || e.customType !== MESSAGE || !e.details || typeof e.details !== "object")
        return [];
      const id = (e.details as { id?: unknown }).id;
      return typeof id === "string" ? [id] : [];
    }),
  );
  const before = member.mailbox.length;
  member.mailbox = member.mailbox.filter((e) => !recorded.has(e.id));
  if (member.mailbox.length !== before) group.changed();
}

/** Accepts a message into a recipient's mailbox. Acceptance is not delivery, and delivery is not a reply. */
function accept(group: Group, to: Member, from: string, body: string, quiet = false, refs?: string[], notice?: true) {
  if (group.closed) throw Error("The peer group is closed.");
  if (to.stopped || to.stopping) throw Error(`${to.name} is stopped and accepts no messages.`);
  const envelope: Envelope = {
    id: randomUUID(),
    from,
    text: body,
    delivery: "queued",
    quiet,
    ...(notice ? { notice } : {}),
    ...(refs ? { refs } : {}),
  };
  to.recent = `${from}: ${body}`;
  to.mailbox.push(envelope);
  // A lifecycle notice must not start a run, even if unrelated waking mail was
  // previously queued behind an execution gate that the closure just released.
  if (!notice || !to.mailbox.some((e) => e.delivery === "queued" && !e.quiet)) to.pump();
  group.changed();
  return envelope.id;
}

/** Claim the queued FIFO batch before calling either native delivery API. */
function claimBatch(group: Group, member: Member): Envelope[] {
  if (group.closed || member.stopped || member.stopping || !member.idle()) return [];
  const batch = member.mailbox.filter((e) => e.delivery === "queued");
  // Leave waking records queued without starting a run while their prospective task is blocked.
  const id = member.session?.sessionManager.getSessionId() ?? group.sessionId;
  if (batch.some((e) => !e.quiet) && !admissionAllowed(group, prospectiveTask(group, id, member.defaultTask)))
    return [];
  for (const e of batch) e.delivery = "sending";
  return batch;
}

function batchWakes(batch: Envelope[], index: number): boolean {
  return index === batch.length - 1 && batch.some((e) => !e.quiet);
}

function peerMember(
  group: Group,
  name: string,
  origin: string,
  session: AgentSession,
  defaultTask: number | null,
): Member {
  const member: Member = {
    name,
    origin,
    session,
    defaultTask,
    cwd: session.sessionManager.getCwd(),
    cancelRun(runId) {
      if (activeRun(group, session.sessionManager.getSessionId())?.runId === runId)
        void session.abort().catch((error) => group.notifyHuman(`Host: ${name} cancel failed: ${String(error)}`));
    },
    sessionFile: session.sessionManager.getSessionFile() ?? "(in memory)",
    mailbox: [],
    stopped: false,
    stopping: false,
    idle: () => session.isIdle && !session.isStreaming,
    pump() {
      const batch = claimBatch(group, member);
      if (!batch.length) return;
      // All but the last append without a turn; the last starts exactly one run.
      // The mailbox entries remain until their IDs appear in native history.
      batch.forEach((e, i) => {
        session.sendCustomMessage(customMessage(e), { triggerTurn: batchWakes(batch, i) }).catch((error) => {
          // A rejection is ambiguous until the native record has been checked. Never retry it
          // blindly: an already-recorded message may have run or may still be running.
          setImmediate(() => {
            if (member.stopped || group.closed) return;
            reconcile(group, member, session.sessionManager.getBranch());
            if (e.delivery === "sending" && member.mailbox.includes(e)) {
              e.delivery = "failed";
              report(
                group,
                member,
                `could not deliver ${e.id}: ${error instanceof Error ? error.message : String(error)}`,
              );
              group.changed();
            }
          });
        });
      });
      group.changed();
    },
  };
  session.subscribe((event) => {
    if (event.type === "message_end" && messageId(event.message)) {
      // Public message_end can precede persistence for a run's starting message.
      queueMicrotask(() => {
        if (!member.stopped) reconcile(group, member, session.sessionManager.getBranch());
      });
    }
    if (event.type !== "agent_settled") return;
    const last = session.messages.at(-1);
    if (last?.role === "assistant" && last.stopReason === "error")
      report(group, member, `last inference failed: ${last.errorMessage ?? "unknown provider error"}`);
    // Outside Pi's settlement emission, so a run started here is an ordinary new run.
    setImmediate(() => {
      if (member.stopped || group.closed) return;
      reconcile(group, member, session.sessionManager.getBranch());
      member.pump();
      group.changed();
    });
  });
  return member;
}

/** A failure is told to whoever started the agent, and to the human. Never silent. */
function report(group: Group, member: Member, problem: string) {
  const line = `Host: ${member.name} ${problem}`;
  group.notifyHuman(line);
  const origin = member.origin ? find(group, member.origin) : undefined;
  if (origin && !origin.stopped && !origin.stopping && !group.closed) {
    origin.recent = `host: ${line}`;
    origin.mailbox.push({ id: randomUUID(), from: "host", text: line, delivery: "queued", quiet: false });
    origin.pump();
  }
}

async function runtimeFor(group: Group) {
  group.runtime ??= group.options.modelRuntime ? Promise.resolve(group.options.modelRuntime) : ModelRuntime.create();
  return group.runtime;
}

function requireOpen(group: Group) {
  if (group.closed) throw Error("The peer group is closed.");
}

async function peerModel(group: Group, ctx: ExtensionContext) {
  requireOpen(group);
  if (!ctx.model) throw Error("No current model to give the new agent.");
  const runtime = await runtimeFor(group);
  requireOpen(group);
  const model = runtime.getModel(ctx.model.provider, ctx.model.id) as Model<any> | undefined;
  if (!model)
    throw Error(
      `Model ${ctx.model.provider}/${ctx.model.id} is not available to peers; only Pi's configured providers are supported.`,
    );
  if (!runtime.getRegisteredNativeProvider(model.provider) && !(await runtime.checkAuth(model.provider)))
    throw Error(`No credentials for ${model.provider} are configured for peers.`);
  requireOpen(group);
  return { runtime, model };
}

function taskClosureCursor(group: Group, task: number): string {
  return readTaskCompletions(group, task).cursor;
}

async function spawn(
  group: Group,
  ctx: ExtensionContext,
  name: string,
  origin: string,
  sessionManager: SessionManager,
  defaultTask: number | null,
  cwd: string,
  assignmentCursor: string | undefined,
): Promise<Member> {
  const { runtime, model } = await peerModel(group, ctx);
  requireOpen(group);
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const agentDir = group.options.agentDir ?? getAgentDir();
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [applePiFor(group, name)],
  });
  await resourceLoader.reload();
  requireOpen(group);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model,
    ...(ctx.thinkingLevel === undefined ? {} : { thinkingLevel: ctx.thinkingLevel }),
    modelRuntime: runtime,
    resourceLoader,
    settingsManager,
    sessionManager,
  });
  try {
    requireOpen(group);
    await session.bindExtensions({
      mode: "rpc",
      onError: (error) => {
        if (!group.closed) group.notifyHuman(`Host: ${name} extension error: ${error.error}`);
      },
    });
    requireOpen(group);
    // A close may have happened during asynchronous peer initialization, possibly followed by a reopen.
    const assignmentReleased = defaultTask !== null && taskClosureCursor(group, defaultTask) !== assignmentCursor;
    const member = peerMember(group, name, origin, session, assignmentReleased ? null : defaultTask);
    group.members.set(key(name), member);
    if (assignmentReleased)
      accept(
        group,
        member,
        "host",
        `Task ${defaultTask} closed during peer launch. Your assignment ended; reopen and join again to work on it.`,
        true,
        undefined,
        true,
      );
    group.changed();
    return member;
  } catch (error) {
    session.dispose();
    throw error;
  }
}

/** Reserve a name synchronously, and make shutdown wait for every in-flight admission. */
async function admit(group: Group, name: string, operation: () => Promise<Member>): Promise<Member> {
  group.reservations.add(key(name));
  const pending = Promise.resolve().then(operation);
  group.spawning.add(pending);
  try {
    return await pending;
  } finally {
    group.spawning.delete(pending);
    group.reservations.delete(key(name));
  }
}

/**
 * The branch of `ctx` through its last complete tool batch: the entry before the assistant
 * message that holds `toolCallId`. That message's own calls are never copied, so nothing is rerun.
 */
function forkBranch(ctx: ExtensionContext, toolCallId: string): SessionEntry[] {
  const branch = ctx.sessionManager.getBranch();
  const index = branch.findLastIndex(
    (e) =>
      e.type === "message" &&
      e.message.role === "assistant" &&
      Array.isArray(e.message.content) &&
      e.message.content.some((b) => b.type === "toolCall" && b.id === toolCallId),
  );
  if (index < 0) throw Error("Cannot locate this fork call in the recorded history; nothing was forked.");
  return branch.slice(0, index);
}

function writeFork(group: Group, ctx: ExtensionContext, entries: SessionEntry[], cwd: string) {
  const id = randomUUID();
  const file = join(group.dir, `${new Date().toISOString().replace(/[:.]/g, "-")}_${id}.jsonl`);
  const header = {
    type: "session",
    version: 3,
    id,
    timestamp: new Date().toISOString(),
    cwd,
    parentSession: ctx.sessionManager.getSessionFile(),
  };
  // Keep native IDs and ancestry intact. Accepted context revisions belong to the new session;
  // the parent's materialized context.json and all of its mutable runtime state are not copied.
  const copied = entries.map((e) =>
    e.type === "custom" && e.customType === REVISION && e.data && typeof e.data === "object"
      ? { ...e, data: { ...e.data, sessionId: id } }
      : e,
  );
  mkdirSync(group.dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, [header, ...copied].map((e) => JSON.stringify(e)).join("\n") + "\n", { flag: "wx", mode: 0o600 });
  return SessionManager.open(file, group.dir, cwd);
}

function newGroup(ctx: ExtensionContext, options: PeerOptions): Group {
  const file = ctx.sessionManager.getSessionFile()!;
  return {
    closed: false,
    sessionId: ctx.sessionManager.getSessionId(),
    options,
    cwd: ctx.cwd,
    members: new Map(),
    reservations: new Set(),
    spawning: new Set(),
    dir: resolve(dirname(file), ".apple-pi-peers", ctx.sessionManager.getSessionId()),
    notifyHuman: (t) => {
      if (ctx.hasUI) ctx.ui.notify(t, "warning");
    },
    notice(sessionId, text) {
      for (const member of this.members.values()) {
        if (member.stopped || member.stopping) continue;
        const id = member.session?.sessionManager.getSessionId() ?? (member.origin === null ? this.sessionId : null);
        if (id === sessionId) accept(this, member, "host", text, true, undefined, true);
      }
    },
    changed: () => {},
  };
}

function cancellationTimeout() {
  return new Promise<"timeout">((done) => setTimeout(() => done("timeout"), 5000).unref());
}

/** Admission closes synchronously. Cancellation, acknowledgement and disposal share one path. */
function stopMember(group: Group, member: Member): Promise<void> {
  if (member.stopped) return Promise.resolve();
  if (member.stop) return member.stop;
  member.stopping = true;
  group.changed();
  member.stop = (async () => {
    let problem: string | undefined;
    if (member.session) {
      const aborted = await Promise.race([
        member.session
          .abort()
          .then(() => "aborted" as const)
          .catch((error) => {
            problem = error instanceof Error ? error.message : String(error);
            return "aborted" as const;
          }),
        cancellationTimeout(),
      ]);
      if (aborted === "timeout")
        problem =
          "cancellation did not settle within 5s; the session handle was disposed (detached processes are not supervised)";
      reconcile(group, member, member.session.sessionManager.getBranch());
    }
    const pending = member.mailbox.splice(0).length;
    if (pending)
      group.notifyHuman(
        `Host: ${member.name} had ${pending} accepted but unacknowledged message(s) at stop; they were not knowingly run.`,
      );
    if (problem) group.notifyHuman(`Host: ${member.name} ${problem}.`);
    member.stopped = true;
    try {
      const sessionId = member.session?.sessionManager.getSessionId() ?? group.sessionId;
      interruptRuns(group, sessionId);
      releaseClaims(group, sessionId);
    } catch (error) {
      group.notifyHuman(`Host: could not release ${member.name} claims: ${String(error)}`);
    }
    member.session?.dispose();
    member.stopping = false;
    group.changed();
  })();
  return member.stop;
}

async function closeGroup(group: Group) {
  if (group.closed) return;
  group.closed = true; // admission closes before any teardown is awaited
  // Existing work is cancelled immediately; a slow new admission must not delay that cleanup.
  // A spawn that was already admitted either registered before this snapshot or disposes itself.
  const stopping = [...group.members.values()].map((m) => stopMember(group, m));
  if (group.spawning.size) {
    const admitted = await Promise.race([
      Promise.allSettled(group.spawning).then(() => "settled" as const),
      cancellationTimeout(),
    ]);
    if (admitted === "timeout")
      group.notifyHuman(
        "Host: peer admission did not settle within 5s; it remains closed and any late SDK session will be disposed.",
      );
  }
  await Promise.allSettled(stopping);
  if (group.runtime) {
    const loaded = await Promise.race([
      group.runtime.then((runtime) => ({ runtime })).catch(() => ({})),
      cancellationTimeout().then(() => "timeout" as const),
    ]);
    if (loaded === "timeout")
      group.notifyHuman("Host: peer model runtime did not settle within 5s; no late peer admission is possible.");
    else if ("runtime" in loaded) {
      const settled = await Promise.race([
        loaded.runtime
          .settleCredentialWrites()
          .then(() => true)
          .catch(() => false),
        cancellationTimeout().then(() => false),
      ]);
      if (!settled) group.notifyHuman("Host: peer credential writes did not settle cleanly before shutdown.");
    }
  }
}

function assertSingleTerminal(ctx: ExtensionContext, toolId: string) {
  // Pi terminates only if the complete tool batch agrees. Refuse ambiguous finish/yield.
  const call = ctx.sessionManager
    .getBranch()
    .findLast(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "assistant" &&
        entry.message.content.some((block) => block.type === "toolCall" && block.id === toolId),
    );
  if (
    call?.type === "message" &&
    call.message.role === "assistant" &&
    call.message.content.filter((block) => block.type === "toolCall").length !== 1
  )
    throw Error("Call exit or yield alone.");
}
function terminalOutcome(
  operation: string,
  outcome: CompletionDetails["outcome"] | undefined,
  status: string | undefined,
): CompletionDetails["outcome"] {
  return operation === "yield"
    ? "suspended"
    : (outcome ?? (status === "failure" || status === "cancelled" ? status : "success"));
}
function terminalResult(
  operation: string,
  intent: CompletionDetails,
  ids: string[],
  to: string[] | undefined,
  runId: string | undefined,
) {
  const { status, message } = intent;
  return {
    content: [
      {
        type: "text" as const,
        text: `${operation !== "yield" ? "Finished" : "Yielded"}${status ? ` (${status})` : ""}.${message ? ` ${message}` : ""}${ids.length ? ` Handoff IDs: ${ids.join(", ")}.` : ""}`,
      },
    ],
    details: { ...intent, ids, to, runId },
    terminate: true,
  };
}

/** Tools and identity for one member of `group` (`name`), or for the foreground when group is undefined. */
function installPeerTools(pi: ExtensionAPI, current: () => { group: Group; name: string } | undefined) {
  const need = (ctx: ExtensionContext) => {
    const problem = profileProblem(pi, ctx);
    if (problem) throw Error(problem);
    const me = current();
    if (!me || me.group.closed) throw Error("No live Apple Pi peer group in this session.");
    const member = find(me.group, me.name);
    if (member?.stopped || member?.stopping) throw Error(`${me.name} is stopped and cannot initiate peer operations.`);
    return me;
  };
  let active: ReturnType<typeof beginRun> | undefined;
  let activeGroup: Group | undefined;
  let inheritedRunEntries = new Set<string>();
  let intent: CompletionDetails | undefined;
  let finalOutcome: "completed" | "error" | "aborted" | undefined;
  pi.on("agent_start", (_event, ctx) => {
    const me = current();
    if (!me || me.group.closed || profileProblem(pi, ctx) || active) return;
    activeGroup = me.group;
    inheritedRunEntries = new Set(ctx.sessionManager.getEntries().map((entry) => entry.id));
    const member = find(me.group, me.name);
    const sessionId = ctx.sessionManager.getSessionId();
    const taskId = prospectiveTask(me.group, sessionId, member?.defaultTask);
    active = beginRun(me.group, me.name, sessionId, taskId);
    // Recheck once the native SDK starts the admitted run; a pause/cancel may have raced admission.
    // Direct foreground human prompts are intentionally not gated, so the operator can recover.
    if (member?.session && !admissionAllowed(me.group, taskId)) ctx.abort();
    intent = undefined;
    finalOutcome = undefined;
  });
  // A queued native continuation may supersede a terminal tool result; only the final turn
  // can declare this settled run successful.
  pi.on("turn_start", () => {
    intent = undefined;
  });
  pi.on("agent_before_settle", (event) => {
    finalOutcome = event.outcome;
  });
  pi.on("tool_call", (_event, ctx) => {
    if (activeGroup && active)
      recordRunUsage(activeGroup, active, observedRunUsage(ctx.sessionManager.getEntries(), inheritedRunEntries));
  });
  pi.on("turn_end", (_event, ctx) => {
    if (activeGroup && active)
      recordRunUsage(activeGroup, active, observedRunUsage(ctx.sessionManager.getEntries(), inheritedRunEntries));
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!activeGroup || !active) return;
    const details: CompletionDetails =
      event.aborted || finalOutcome === "aborted"
        ? { outcome: "cancelled" }
        : finalOutcome === "error"
          ? { outcome: "failure" }
          : (intent ?? { outcome: "suspended" });
    const group = activeGroup;
    const run = active;
    active = undefined;
    activeGroup = undefined;
    recordRunUsage(group, run, observedRunUsage(ctx.sessionManager.getEntries(), inheritedRunEntries));
    settleRun(group, run, details);
  });
  pi.on("before_agent_start", (event, ctx) => {
    const me = current();
    if (!me || profileProblem(pi, ctx)) return;
    event.systemPromptOptions.customPrompt = `Your name is ${me.name}.\n${event.systemPromptOptions.customPrompt ?? ""}\nOne agent does one thing at a time; you are not limited to one. Look for opportunities to work concurrently, explore independently, or benefit from a second perspective. Spawn or fork other agents when doing so would improve the work or shorten the time to completion. Coordinate with them using send (quiet by default; set wake:true when a new run is needed), select (wait without polling), and exit (send a final handoff and settle). A message from another agent begins "From: <name>". They share your filesystem; their working directory may differ. A task namespace changes cwd, not isolation or access controls.`;
  });
  function validateLaunchTask(group: Group, task: number | undefined, namespace: boolean) {
    if (namespace && task === undefined) throw Error("namespace:true requires an explicit task.");
    if (task !== undefined && readTask(group, task).status === "closed")
      throw Error(`Task ${task} is closed; reopen it before assigning work.`);
  }
  function assignedLaunch(group: Group, ctx: ExtensionContext, task?: number, namespace = false) {
    validateLaunchTask(group, task, namespace);
    const owner =
      task ?? prospectiveTask(group, ctx.sessionManager.getSessionId(), find(group, current()!.name)?.defaultTask);
    if (!admissionAllowed(group, owner)) throw Error(`Task ${owner} is not admitting new peer runs.`);
    const assignmentCursor = owner === null ? undefined : taskClosureCursor(group, owner);
    return { owner, cwd: namespace ? taskWorkspace(group, task!) : ctx.cwd, assignmentCursor };
  }
  registerNamedTool(pi, {
    name: "spawn",
    label: "Start agent",
    description:
      "Start a fresh agent: an independent Pi session with no conversation, whose first message is `message` from you. It runs concurrently and can message you or anyone in the group. Optional task assigns its initial run owner; namespace:true with task starts in its workspace cwd (not a sandbox).",
    parameters: Type.Object(
      {
        name: Type.Optional(Type.String()),
        message: Type.Optional(Type.String()),
        task: Type.Optional(Type.Integer({ minimum: 1 })),
        namespace: Type.Optional(Type.Boolean()),
      },
      OBJECT,
    ),
    async execute(_id, { name, message, task, namespace }, _signal, _update, ctx) {
      const { group, name: me } = need(ctx);
      const peer = freshName(group, name);
      const { owner, cwd, assignmentCursor } = assignedLaunch(group, ctx, task, namespace);
      mkdirSync(group.dir, { recursive: true, mode: 0o700 });
      const member = await admit(group, peer, () =>
        spawn(group, ctx, peer, me, SessionManager.create(cwd, group.dir), owner, cwd, assignmentCursor),
      );
      if (message) accept(group, member, me, message);
      return text(message ? `Started ${peer}.` : `Created ${peer}; it is idle until a message reaches it.`);
    },
  });
  pi.registerTool({
    name: "fork",
    label: "Fork agent",
    description:
      "Fork yourself: a new agent with your history and working context through your last complete tool batch (this call and its siblings are not copied), then `message` from you. It runs concurrently. Optional task assigns its initial run owner; namespace:true with task starts in its workspace cwd (not a sandbox).",
    parameters: Type.Object(
      {
        name: Type.Optional(Type.String()),
        message: Type.Optional(Type.String()),
        task: Type.Optional(Type.Integer({ minimum: 1 })),
        namespace: Type.Optional(Type.Boolean()),
      },
      OBJECT,
    ),
    async execute(toolCallId, { name, message, task, namespace }, _signal, _update, ctx) {
      const { group, name: me } = need(ctx);
      const peer = freshName(group, name);
      const { owner, cwd, assignmentCursor } = assignedLaunch(group, ctx, task, namespace);
      const entries = forkBranch(ctx, toolCallId);
      const member = await admit(group, peer, () =>
        spawn(group, ctx, peer, me, writeFork(group, ctx, entries, cwd), owner, cwd, assignmentCursor),
      );
      if (message) accept(group, member, me, message);
      return text(`Forked ${peer} from ${me} through entry ${entries.at(-1)?.id ?? "(start)"}.`);
    },
  });
  function recipients(group: Group, me: string, to: string[]) {
    const targets = [
      ...new Set(
        to.map(
          (n) =>
            find(group, n) ??
            (() => {
              throw Error(`No agent ${n} in this group; nothing was sent.`);
            })(),
        ),
      ),
    ];
    if (targets.some((t) => key(t.name) === key(me))) throw Error("You cannot send to yourself; nothing was sent.");
    for (const t of targets) if (t.stopped || t.stopping) throw Error(`${t.name} is stopped; nothing was sent.`);
    return targets;
  }
  pi.registerTool({
    name: "send",
    label: "Send message",
    description:
      "Send message to native peers. Quiet by default: the message is recorded for their next run without starting one. Set wake:true or quiet:false to trigger a run when idle. A busy peer gets mail at settlement or through select. Acceptance is not a reply.",
    parameters: Type.Object(
      {
        to: Type.Array(Type.String(), { minItems: 1 }),
        message: Type.String(),
        quiet: Type.Optional(Type.Boolean()),
        wake: Type.Optional(Type.Boolean()),
        refs: Type.Optional(Type.Array(Type.String())),
      },
      OBJECT,
    ),
    async execute(_id, { to, message, quiet, wake, refs }, _signal, _update, ctx) {
      const { group, name: me } = need(ctx);
      if (quiet !== undefined && wake !== undefined && quiet === wake)
        throw Error("quiet and wake disagree; nothing was sent.");
      const isQuiet = quiet ?? !(wake ?? false);
      const lines = recipients(group, me, to).map((t) => {
        const idle = t.idle();
        const id = accept(group, t, me, message, isQuiet, refs);
        return `${t.name} (${isQuiet ? "quiet" : idle ? "wakes" : "after its current run"}, ${id})`;
      });
      return text(`Accepted for ${lines.join(", ")}.`);
    },
  });
  for (const operation of ["exit", "yield"])
    registerNamedTool(pi, {
      name: operation,
      label: operation !== "yield" ? "Finish and hand off" : "Yield run",
      description:
        operation !== "yield"
          ? "Record explicit outcome success (default), failure, or cancelled and optional JSON result; send an optional quiet final handoff and end the current native run. Call alone; a mixed tool batch is refused. You remain available for a future waking message."
          : "End the current native run. Call alone; a mixed tool batch is refused. You remain available for a future waking message.",
      parameters: Type.Object(
        {
          message: Type.Optional(Type.String()),
          ...(operation !== "yield"
            ? {
                to: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
                refs: Type.Optional(Type.Array(Type.String())),
                status: Type.Optional(Type.String()),
                outcome: Type.Optional(FINISH_OUTCOME),
                result: Type.Optional(Type.Unknown()),
              }
            : {}),
        },
        OBJECT,
      ),
      async execute(toolId, params, _signal, _update, ctx) {
        const { group, name: me } = need(ctx);
        const { to, message, refs, status, outcome, result } = params as {
          to?: string[];
          message?: string;
          refs?: string[];
          status?: string;
          outcome?: "success" | "failure" | "cancelled";
          result?: unknown;
        };
        assertSingleTerminal(ctx, toolId);
        if (to && !message) throw Error("A handoff to peers needs a message.");
        const ids = to ? recipients(group, me, to).map((t) => accept(group, t, me, message!, true, refs)) : [];
        const selected = terminalOutcome(operation, outcome, status);
        intent = { outcome: selected, status, message, refs, result };
        return terminalResult(operation, intent, ids, to, active?.runId);
      },
    });
  registerNamedTool(pi, {
    name: "runs",
    label: "Read run completions",
    description:
      "Passively read an agent's settled run history (own by default), newest first, and the current group-wide run ID cursor. Use cursor as after in run_completion to exclude older runs.",
    parameters: Type.Object({ agent: Type.Optional(Type.String()) }, OBJECT),
    async execute(_id, { agent }, _signal, _update, ctx) {
      const { group, name } = need(ctx);
      const result = completionHistory(group, agent ?? name);
      return { ...text(JSON.stringify(result)), details: result };
    },
  });
  pi.registerTool({
    name: "select",
    label: "Wait for events",
    description:
      "Wait within this live native session for any/all matching queued peer messages, peer idle states, task_status, state (key or prefix with after cursor), task_control, task_budget, task_result, lock_release, lock_available, run_completion ({agent,outcome?,runId? or after?}), or timeout_ms leaves. Nest nonempty {any:[...]} and {all:[...]} arbitrarily up to 32 levels; root timeout_ms is a separate deadline. No polling or inference until completion. Message matches consume direct mail into this tool result; lifecycle notices do not satisfy message waits. Escape/stop aborts; waits are not restart-durable.",
    parameters: SELECT_PARAMETERS,
    prepareArguments: prepareSelectArguments,
    async execute(_id, params, signal, _update, ctx) {
      const { group, name } = need(ctx);
      const member = find(group, name)!;
      const result = await selectEvents(group, member, params, signal);
      return { ...text(JSON.stringify(result)), details: result };
    },
  });
  pi.registerTool({
    name: "peers",
    label: "List agents",
    description:
      "List the agents in this group: name, state, who started them, pending messages and native session record.",
    parameters: Type.Object({}, OBJECT),
    async execute(_id, _params, _signal, _update, ctx) {
      const { group } = need(ctx);
      return text(describe(group));
    },
  });
}

function describe(group: Group) {
  return [...group.members.values()]
    .map(
      (m) =>
        `${m.name}\t${state(m)}\t${m.origin ? `started by ${m.origin}` : "foreground"}\t${m.mailbox.length} unacknowledged\t${m.sessionFile}\trecent ${JSON.stringify(m.recent ?? "")}`,
    )
    .join("\n");
}

function applePiFor(group: Group, name: string): ExtensionFactory {
  return (pi) => installAll(pi, () => ({ group, name }));
}

// Set by apple-pi.ts so peers get the same extension stack as the foreground.
let installAll: (pi: ExtensionAPI, current: () => { group: Group; name: string } | undefined) => void;
export function setInstaller(install: typeof installAll) {
  installAll = install;
}
export { installPeerTools };

/** Foreground wiring: the group's lifetime, the foreground's mailbox and the human's commands. */
export function installForeground(
  pi: ExtensionAPI,
  options: PeerOptions,
): () => { group: Group; name: string } | undefined {
  let group: Group | undefined;
  let fgCtx: ExtensionContext | undefined;
  const NAME_FG = "main";
  const status = () => {
    if (!group || !fgCtx) return;
    try {
      if (!fgCtx.hasUI) return;
    } catch {
      return;
    }
    const peers = [...group.members.values()].filter((m) => m.session && !m.stopped);
    fgCtx.ui.setStatus(
      "apple-pi.peers",
      peers.length
        ? `peers ${peers.length} · ${peers.filter((m) => state(m) === "running").length} running`
        : undefined,
    );
  };
  const reconcileForeground = (g: Group, ctx: ExtensionContext) => {
    const fg = find(g, NAME_FG);
    if (!fg) return;
    try {
      reconcile(g, fg, ctx.sessionManager.getBranch());
    } catch {
      /* stale session */
    }
  };
  const checkForegroundDelivery = (
    g: Group,
    fg: Member,
    ctx: ExtensionContext,
    ids: ReadonlySet<string>,
    deadline: boolean,
  ) => {
    if (group !== g) return; // stale timers and settlement callbacks cannot touch a replacement
    reconcileForeground(g, ctx);
    const pending = fg.mailbox.filter((e) => ids.has(e.id) && e.delivery === "sending");
    if (!pending.length) return;
    if (!fg.idle()) {
      if (deadline)
        g.notifyHuman(
          `Host: foreground message(s) ${pending.map((e) => e.id).join(", ")} have no native acknowledgement after 5s; delivery remains pending or ambiguous and will not be retried automatically.`,
        );
      return;
    }
    // Idle with no native record is a rejected/failed admission, not a slow active run.
    for (const e of pending) {
      e.delivery = "failed";
      g.notifyHuman(`Host: foreground message ${e.id} was not recorded; it will not be retried automatically.`);
    }
    status();
  };
  const deliverForeground = (g: Group, fg: Member, batch: Envelope[]) => {
    try {
      batch.forEach((e, i) => pi.sendMessage(customMessage(e), { triggerTurn: batchWakes(batch, i) }));
    } catch (error) {
      if (fgCtx) reconcileForeground(g, fgCtx);
      for (const e of batch) if (e.delivery === "sending" && fg.mailbox.includes(e)) e.delivery = "failed";
      g.notifyHuman(
        `Host: foreground message delivery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  pi.on("session_start", (_event, ctx) => {
    fgCtx = ctx;
    if (profileProblem(pi, ctx)) return;
    const g = (group = newGroup(ctx, options));
    recoverRuns(g);
    g.changed = () => {
      status();
      notifyWaiters(g);
    };
    const fg: Member = {
      name: NAME_FG,
      origin: null,
      cwd: ctx.cwd,
      cancelRun(runId) {
        if (fgCtx && activeRun(g, g.sessionId)?.runId === runId) fgCtx.abort();
      },
      sessionFile: ctx.sessionManager.getSessionFile()!,
      mailbox: [],
      stopped: false,
      stopping: false,
      idle: () => {
        try {
          return fgCtx?.isIdle() ?? false;
        } catch {
          return false;
        }
      }, // a stale ctx is not live
      pump() {
        const batch = claimBatch(g, fg);
        if (!batch.length) return;
        deliverForeground(g, fg, batch);
        const ctx = fgCtx;
        const ids = new Set(batch.map((e) => e.id));
        if (ctx) {
          // pi.sendMessage returns void and routes async rejection only to onError. A failed
          // _startRun need not emit agent_settled. Check this exact batch at idle; a busy run is
          // never called failed. The one-shot deadline reports ambiguity without retrying.
          setImmediate(() => checkForegroundDelivery(g, fg, ctx, ids, false));
          setTimeout(() => checkForegroundDelivery(g, fg, ctx, ids, true), 5000).unref();
        }
        status();
      },
    };
    g.members.set(key(NAME_FG), fg);
    reconcileClosedAssignments(g);
  });
  pi.on("agent_start", (_event, ctx) => {
    if (group?.sessionId === ctx.sessionManager.getSessionId()) fgCtx = ctx;
  });
  pi.on("message_end", (event, ctx) => {
    const g = group;
    if (!g || g.sessionId !== ctx.sessionManager.getSessionId() || !messageId(event.message)) return;
    fgCtx = ctx;
    // Extension message_end, like the SDK's public event, can precede persistence.
    // Capture the generation: an old callback must never reconcile a replacement group.
    setImmediate(() => {
      if (group === g) reconcileForeground(g, ctx);
    });
  });
  pi.on("agent_settled", (_event, ctx) => {
    const g = group;
    if (!g || g.sessionId !== ctx.sessionManager.getSessionId()) return;
    fgCtx = ctx;
    const fg = find(g, NAME_FG);
    if (fg)
      setImmediate(() => {
        if (group !== g) return;
        try {
          reconcileForeground(g, ctx);
          fg.pump();
          g.changed();
        } catch {
          /* session replaced or disposed */
        }
      });
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    const g = group;
    if (!g || g.sessionId !== ctx.sessionManager.getSessionId()) return;
    reconcileForeground(g, ctx);
    await closeGroup(g);
    if (ctx.hasUI) ctx.ui.setStatus("apple-pi.peers", undefined);
    if (group === g) {
      group = undefined;
      fgCtx = undefined;
    }
  });
  pi.registerCommand("ap-peers", {
    description: "List Apple Pi agents in this session",
    handler: async (_args, ctx) => ctx.ui.notify(group ? describe(group) : "No live Apple Pi group.", "info"),
  });
  pi.registerCommand("ap-send", {
    description: "Send a message to an Apple Pi agent: /ap-send <name> <message>",
    handler: async (args, ctx) => {
      const [name, ...rest] = args.trim().split(/\s+/);
      const to = group && name ? find(group, name) : undefined;
      if (!group || !to || !rest.length)
        return ctx.ui.notify("Usage: /ap-send <name> <message> (see /ap-peers).", "warning");
      if (!to.session) return ctx.ui.notify("Write to the foreground agent directly.", "warning");
      try {
        const id = accept(group, to, "human", rest.join(" "));
        ctx.ui.notify(`Accepted for ${to.name} (${id}); delivery is not a reply.`, "info");
      } catch (error) {
        ctx.ui.notify(String(error instanceof Error ? error.message : error), "warning");
      }
    },
  });
  pi.registerCommand("ap-stop", {
    description: "Stop an Apple Pi agent, or all of them: /ap-stop <name|all>",
    handler: async (args, ctx) => {
      if (!group) return ctx.ui.notify("No live Apple Pi group.", "warning");
      const g = group;
      const word = args.trim();
      const targets =
        word === "all"
          ? [...g.members.values()].filter((m) => m.session)
          : [find(g, word)].filter((m): m is Member => !!m?.session);
      if (!targets.length) return ctx.ui.notify("Usage: /ap-stop <name|all>. Escape stops the foreground.", "warning");
      await Promise.all(
        targets.map(async (m) => {
          if (m.stopped) return;
          await stopMember(g, m);
          ctx.ui.notify(`Stopped ${m.name}.`, "info");
        }),
      );
      status();
    },
  });
  return () => (group && !group.closed ? { group, name: NAME_FG } : undefined);
}
