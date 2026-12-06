import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import type { Api, Message, Model, ToolCall } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  defineTool,
  estimateTokens,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionEvent,
  type ExtensionFactory,
  type ModelRuntime,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { createAdmission } from "./admission.ts";
import { bashParameters, createCommands } from "./bash.ts";
import { captureTasks, resolvedHere, revisionOf } from "./checkpoint.ts";
import { createContexts } from "./context.ts";
import { createTerminals, ptyParameters } from "./pty.ts";
import { killGroup } from "./shell.ts";
import { openStore, queryReadOnly, type StoredEntry, type TaskStatus, type Trajectory } from "./store.ts";
import { createTasks, deliveryContent, deliverySource, type SendOptions } from "./tasks.ts";
import { verifyTool } from "./verify.ts";

export interface HostOptions {
  stateDir: string;
  cwd: string;
  model: Model<Api>;
  modelRuntime: ModelRuntime;
}

export type HostEvent =
  | { type: "state"; state: HostState }
  | { type: "entry"; trajectory: string; entry: StoredEntry }
  | { type: "partial"; trajectory: string; event: AgentSessionEvent | null };

export type HostState = ReturnType<Host["state"]>;
export type Host = Awaited<ReturnType<typeof createHost>>;

interface Live {
  trajectory: Trajectory;
  session: AgentSession;
  manager: SessionManager;
  synced: number;
  groups: Set<number>;
  handedOff: Set<number>;
  inference?: { id: number; stackVersionId: number };
  rollbackFact?: string;
}

const DEFAULT_TRAJECTORY = "Mira";
// The spec's suggested starting value for the host-wide Bash budget, not a measured safe capacity.
const BASH_BUDGET = 500;
const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];

export interface ModelChoice {
  model?: string;
  effort?: Effort;
}

const modelParameters = {
  model: Type.Optional(Type.String({ description: "Model for the new trajectory's inferences, as provider/id. Default: the host's model." })),
  effort: Type.Optional(
    Type.Union(
      EFFORTS.map((effort) => Type.Literal(effort)),
      { description: "Thinking effort for the new trajectory's inferences; a model without that level uses the nearest one it supports." },
    ),
  ),
};

// The calls of the last assistant message after the fork cut that have no result.
function unansweredCalls(entries: SessionEntry[], cut: number) {
  const own = entries.slice(cut + 1);
  const index = own.findLastIndex((entry) => entry.type === "message" && entry.message.role === "assistant");
  if (index < 0) return [];
  const answered = new Set(own.slice(index).flatMap((entry) => (entry.type === "message" && entry.message.role === "toolResult" ? [entry.message.toolCallId] : [])));
  const assistant = own[index] as SessionEntry & { message: { content: { type: string }[] } };
  return assistant.message.content.filter((block): block is ToolCall => block.type === "toolCall" && !answered.has((block as ToolCall).id));
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function createHost({ stateDir, cwd, model, modelRuntime }: HostOptions) {
  const agentDir = join(stateDir, "agent");
  mkdirSync(agentDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;

  const store = openStore(join(stateDir, "workspace.db"));
  const owner = store.liveHosts().find((host) => host.pid !== process.pid && processAlive(host.pid));
  if (owner) {
    store.close();
    throw new Error(`State directory ${stateDir} is owned by running host pid ${owner.pid}.`);
  }
  // A host that never recorded its stop ended without a deliberate shutdown. Trajectories with a call or
  // inference left open by it learn of the interruption when they are next activated; nothing is rerun.
  const crashed = store.liveHosts();
  for (const host of crashed) store.markHostStopped(host.id, "crash");
  const lastCrashed = crashed.at(-1);
  if (lastCrashed)
    for (const trajectory of store.trajectories()) {
      const entries = store.entries(trajectory.id).map((row) => row.entry);
      if (unansweredCalls(entries, trajectory.parent_seq ?? -1).length || store.openInferences(trajectory.id, lastCrashed.id).length)
        store.setInterruptedBy(trajectory.id, lastCrashed.id);
    }
  const identity = store.addHost({ id: randomUUID(), hostname: hostname(), pid: process.pid, state_dir: stateDir });
  store.interruptForeignCommands(identity.id);

  const listeners = new Set<(event: HostEvent) => void>();
  const emit = (event: HostEvent) => listeners.forEach((listener) => listener(event));
  const emitState = () => emit({ type: "state", state: state() });

  const lives = new Map<string, Promise<Live>>();
  const running = new Set<string>();
  const contexts = createContexts({ store, root: join(stateDir, "trajectories"), contextWindow: model.contextWindow });
  let closed = false;
  const admission = createAdmission(BASH_BUDGET, (reading) => {
    if (closed) return;
    store.setBashReading(identity.id, reading);
    emitState();
  });
  store.setBashReading(identity.id, admission.reading());
  const commands = createCommands({ store, hostId: identity.id, admission, dir: join(stateDir, "commands"), deliver, closed: () => closed });
  const tasks = createTasks({ store, tasksRoot: join(stateDir, "tasks"), deliver, changed: () => emitState() });
  const terminals = createTerminals({ store, host: identity, cwd, reserve: admission.reserve, changed: () => emitState(), share: (to, text) => tasks.send(null, { to: [to], message: text }) });

  function state() {
    return {
      host: identity,
      model: `${model.provider}/${model.id}`,
      trajectories: store.trajectories().map((trajectory) => ({
        name: trajectory.name,
        started_by: trajectory.started_by,
        created_at: trajectory.created_at,
        state: running.has(trajectory.name) ? ("running" as const) : ("idle" as const),
        pending: store.pendingDeliveries(trajectory.id).filter((message) => message.wake).length,
        model: trajectory.model,
        effort: trajectory.effort,
        cost: store.usage(trajectory.id).cost,
      })),
      bash: admission.reading(),
      commands: store.activeCommands(identity.id),
      tasks: store.tasks().map((task) => ({ ...task, participants: store.participants(task.id) })),
      terminals: terminals.list(),
    };
  }

  function sync(live: Live) {
    const entries = live.manager.getEntries();
    if (live.synced === entries.length) return;
    for (; live.synced < entries.length; live.synced++) {
      const entry = store.addEntry(live.trajectory.id, live.synced, entries[live.synced]);
      emit({ type: "entry", trajectory: live.trajectory.name, entry });
      if (entry.entry.type === "custom_message") emitState();
    }
    contexts.writeTranscript(live.trajectory);
  }

  function onSessionEvent(live: Live, event: AgentSessionEvent) {
    sync(live);
    const name = live.trajectory.name;
    if (event.type === "message_end" && event.message.role === "assistant" && live.inference) {
      const { stopReason, errorMessage } = event.message;
      store.setInferenceOutcome(live.inference.id, stopReason, errorMessage ?? null);
      if (stopReason === "error") live.rollbackFact = contexts.rollback(live.trajectory, live.inference.stackVersionId, errorMessage ?? "error");
      live.inference = undefined;
    }
    if (event.type === "agent_start") {
      running.add(name);
      emitState();
    } else if (event.type === "agent_settled") {
      running.delete(name);
      emit({ type: "partial", trajectory: name, event: null });
      emitState();
      const fact = live.rollbackFact;
      live.rollbackFact = undefined;
      if (fact) live.session.sendCustomMessage({ customType: "note", content: fact, display: true }, { triggerTurn: true });
    } else if (event.type === "message_update" || event.type === "tool_execution_update") {
      emit({ type: "partial", trajectory: name, event });
    }
  }

  const recorder =
    (live: Live): ExtensionFactory =>
    (pi) => {
      // The request is the accepted stack version followed by every entry after it, not Pi's own projection.
      pi.on("context_with_system", (_event, ctx) => {
        sync(live);
        live.inference = undefined;
        if (ctx.signal?.aborted) return;
        contexts.reconcile(live.trajectory, "found before an inference");
        const facts = contexts.takeFacts(live.trajectory);
        if (facts) live.manager.appendCustomMessageEntry("note", facts, true);
        sync(live);
        const { version, stack } = contexts.materialize(live.trajectory);
        const reading = readings(live.trajectory, stack, ctx.model!);
        const id = store.addInference({
          trajectory_id: live.trajectory.id,
          host_id: identity.id,
          leaf_entry_id: ctx.sessionManager.getLeafId(),
          provider: ctx.model!.provider,
          model: ctx.model!.id,
          effort: pi.getThinkingLevel(),
          stack_version_id: version.id,
          stack,
          readings: reading,
        });
        live.inference = { id, stackVersionId: version.id };
        return { messages: [...stack, reading] };
      });
      pi.on("before_provider_request", (event) => {
        if (live.inference) store.setInferencePayload(live.inference.id, event.payload);
      });
    };

  // Facts about the present, sent after the stack of every request. They are not part of the stack, so
  // editing context.json cannot remove them, and earlier requests' readings are not resent.
  function readings(trajectory: Trajectory, stack: Message[], current: Model<Api>): Message {
    const tokens = stack.reduce((sum, message) => sum + estimateTokens(message), 0);
    const usage = store.usage(trajectory.id);
    const bash = admission.reading();
    const elapsed = Math.round((Date.now() - Date.parse(trajectory.created_at)) / 1000);
    const text = [
      `Readings at this inference: context about ${tokens} of ${current.contextWindow} tokens;`,
      `usage so far ${usage.input_tokens} input, ${usage.output_tokens} output, ${usage.cache_read_tokens} cache-read and ${usage.cache_write_tokens} cache-write tokens, cost $${usage.cost.toFixed(4)};`,
      `${elapsed} s since this trajectory started at ${trajectory.created_at};`,
      `host Bash budget ${bash.reserved} of ${bash.total} reserved, ${bash.queued} queued.`,
    ].join(" ");
    return { role: "user", content: [{ type: "text", text }], timestamp: Date.now() };
  }

  // Adds a note to the trajectory's history without waking it; during a run it lands when the run ends.
  async function report(live: Live, text: string, exitOfCommand: number) {
    await live.session.sendCustomMessage({ customType: "note", content: text, display: true, details: { exitOfCommand } }, { triggerTurn: false });
    sync(live);
  }

  function tools(live: Live) {
    const caller = live.trajectory.name;
    const bash = commands.tool({ trajectory: live.trajectory, groups: live.groups, report: (text, id) => report(live, text, id) });
    const checkContext = (cause: string) => {
      sync(live);
      contexts.reconcile(live.trajectory, cause);
      return contexts.takeFacts(live.trajectory);
    };
    return [
      defineTool({
        ...bash,
        parameters: Type.Object({ ...bashParameters.properties, ...ptyParameters }),
        execute: async (id, params, ...rest) => {
          const before = checkContext(`found before bash call ${id}`);
          const facts = () => [before, checkContext(`made during bash call ${id}`)].filter(Boolean).join("\n");
          let result;
          try {
            result = params.terminal
              ? { content: [{ type: "text" as const, text: await terminals.agentCall(caller, params, live.trajectory.cwd, rest[0]) }], details: {} }
              : await bash.execute(id, params, ...rest);
          } catch (error) {
            const text = facts();
            throw text ? new Error(`${(error as Error).message}\n\n${text}`) : error;
          }
          const text = facts();
          return text ? { ...result, content: [...result.content, { type: "text" as const, text }] } : result;
        },
      }),
      defineTool({
        name: "start",
        label: "start",
        description:
          "Start a new named trajectory: a fresh agent with its own history that receives `message` from you as its first message. Returns at once; the new trajectory runs concurrently.",
        parameters: Type.Object({ name: Type.String(), message: Type.String(), ...modelParameters }),
        execute: async (_id, { name, message, model, effort }) => {
          await startTrajectory(name, message, caller, { model, effort });
          return { content: [{ type: "text", text: `Started ${name}.` }], details: {} };
        },
      }),
      defineTool({
        name: "fork",
        label: "fork",
        description:
          "Create a new named trajectory from an exact entry of any trajectory: it shares that trajectory's history through the entry and starts from the working stack it had there, then receives `message` from you. Returns at once; the fork runs concurrently.",
        parameters: Type.Object({ name: Type.String(), from: Type.String(), entry: Type.String(), message: Type.String(), ...modelParameters }),
        execute: async (_id, { name, from, entry, message, model, effort }) => {
          sync(live);
          await forkTrajectory(name, from, entry, message, caller, { model, effort });
          return { content: [{ type: "text", text: `Forked ${name} from ${from} at entry ${entry}.` }], details: {} };
        },
      }),
      ...tasks.tools(live.trajectory, () => {
        sync(live);
        const entries = live.manager.getEntries();
        return { seq: entries.length - 1, entryId: entries.at(-1)?.id ?? null };
      }),
      defineTool({
        name: "workspace_sql",
        label: "workspace_sql",
        description:
          "Run one read-only SQL query against the workspace's SQLite database of harness records. Returns column names and rows, or an error. sqlite_schema and PRAGMA table_info show the schema.",
        parameters: Type.Object({ query: Type.String() }),
        execute: async (_id, { query }) => ({
          content: [{ type: "text", text: JSON.stringify(queryReadOnly(store.path, query)) }],
          details: {},
        }),
      }),
      verifyTool(live.trajectory.cwd),
    ];
  }

  function systemPrompt(trajectory: Trajectory) {
    const { context, transcript } = contexts.paths(trajectory);
    return [
      `You are ${trajectory.name}, a named trajectory in an Apple Pi workspace on host ${identity.hostname}.`,
      `Your working stack, the messages your next request sends, is at ${context}. Rewriting that file changes what later requests contain; the host validates each edit and reports whether it was adopted.`,
      `Your transcript is at ${transcript}. It is generated from the database; editing the stack never changes it.`,
      `Human messages arrive as plain text. Messages from other trajectories begin with "From: <name>".`,
      `The workspace database holds trajectories, entries, stack_versions, inferences, hosts, checkpoints, tasks, task_status, participation, focus, messages, deliveries, links, commands, terminals and terminal_events, with the views transcript, tool_calls, stack_messages, inference_messages and usage.`,
      `A JSON file in a task directory's instruments/ folder is shown to humans as an interactive view; its catalog and an example are in ${join(import.meta.dirname, "instruments")}.`,
    ].join("\n");
  }

  async function createLive(trajectory: Trajectory): Promise<Live> {
    const header = { type: "session" as const, version: 3, id: trajectory.id, timestamp: trajectory.created_at, cwd: trajectory.cwd };
    const stored = store.entries(trajectory.id).map((row) => row.entry);
    const live = {
      trajectory,
      manager: SessionManager.inMemory(trajectory.cwd, { id: trajectory.id }, [header, ...stored]),
      synced: stored.length,
      groups: new Set<number>(),
      handedOff: new Set<number>(),
    } as Live;
    if (trajectory.restored_from || trajectory.interrupted_by) reportInterruption(live);
    const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off", steeringMode: "all" });
    const resourceLoader = new DefaultResourceLoader({
      cwd: trajectory.cwd,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noContextFiles: true,
      noThemes: true,
      systemPrompt: systemPrompt(trajectory),
      extensionFactories: [recorder(live)],
    });
    await resourceLoader.reload();
    const customTools = tools(live);
    const { session } = await createAgentSession({
      cwd: trajectory.cwd,
      agentDir,
      model: trajectory.model ? resolveModel(trajectory.model) : model,
      thinkingLevel: (trajectory.effort as Effort | null) ?? undefined,
      modelRuntime,
      resourceLoader,
      settingsManager,
      sessionManager: live.manager,
      tools: customTools.map((tool) => tool.name),
      customTools,
    });
    live.session = session;
    session.subscribe((event) => onSessionEvent(live, event));
    sync(live);
    contexts.reconcile(trajectory, "found when the trajectory was activated");
    contexts.materialize(trajectory);
    return live;
  }

  // Before its first inference on this host, a trajectory restored from a checkpoint or left open by a host
  // that stopped without a deliberate shutdown learns what happened. Each call that was running is answered
  // as interrupted without running it again.
  function reportInterruption(live: Live) {
    const { trajectory, manager } = live;
    const source = trajectory.restored_from ? store.checkpointSource(trajectory.restored_from) : undefined;
    const crashed = store.host(source?.host_id ?? trajectory.interrupted_by!);
    const cause = source
      ? `checkpoint ${source.id} was taken on host ${source.hostname}`
      : `host ${crashed.hostname} (pid ${crashed.pid}) stopped without a deliberate shutdown`;
    const interrupted = unansweredCalls(manager.getEntries(), trajectory.parent_seq ?? -1);
    for (const call of interrupted)
      manager.appendMessage({
        role: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: [{ type: "text", text: `Interrupted: this call was running when ${cause}. Its outcome is unknown; it was not run again.` }],
        isError: true,
        timestamp: Date.now(),
      });
    const work = [
      ...interrupted.map((call) => `${call.name} call ${call.id} ${JSON.stringify(call.arguments)} (interrupted, outcome unknown, not rerun)`),
      ...store.openInferences(trajectory.id, crashed.id).map((inference) => `inference ${inference.id} dispatched ${inference.created_at} (no response recorded)`),
    ];
    const facts = source
      ? hostChange(trajectory, source)
      : [`Interruption: host ${crashed.hostname} (host id ${crashed.id}, pid ${crashed.pid}, state directory ${crashed.state_dir}) stopped without a deliberate shutdown.`];
    manager.appendCustomMessageEntry("note", [...facts, `Interrupted or unknown prior work: ${work.join("; ") || "none"}.`].join("\n"), true);
    store.clearInterruption(trajectory.id);
  }

  function hostChange(trajectory: Trajectory, source: ReturnType<typeof store.checkpointSource>) {
    const revision = revisionOf(trajectory.cwd);
    const taskDirs = store.tasks().map((task) => `task ${task.id} at ${task.dir} (${existsSync(task.dir) ? `${readdirSync(task.dir).length} entries` : "missing"})`);
    const dependencies = resolvedHere(source.dependencies, store.tasks()).map(
      (d) => `task ${d.task} ${d.path} -> ${d.target} (${d.reason} at the checkpoint; ${d.resolves_here ? "resolves" : "does not resolve"} here)`,
    );
    return [
      `Host change: restored from checkpoint ${source.id}, taken ${source.created_at} on host ${source.hostname} (host id ${source.host_id}, state directory ${source.state_dir}).`,
      `Now on host ${identity.hostname} (host id ${identity.id}, state directory ${stateDir}).`,
      `Working directory: ${trajectory.cwd} (${existsSync(trajectory.cwd) ? "verified to exist" : "missing"}); at the checkpoint it was ${source.cwd}.`,
      `Repository revision: ${source.revision ?? "not a Git checkout"} at the checkpoint, ${revision ?? "not a Git checkout"} here (${source.revision === revision ? "same" : "different"}).`,
      `Task directories: ${taskDirs.join("; ") || "none"}.`,
      `Unresolved dependencies: ${dependencies.join("; ") || "none"}.`,
    ];
  }

  function activate(trajectory: Trajectory) {
    let live = lives.get(trajectory.name);
    if (!live) {
      live = createLive(trajectory);
      lives.set(trajectory.name, live);
    }
    return live;
  }

  async function deliver(trajectory: Trajectory) {
    const live = await activate(trajectory);
    const pending = store.pendingDeliveries(trajectory.id).filter((message) => !live.handedOff.has(message.id));
    // Messages that do not wake wait for the trajectory's next turn.
    if (!live.session.isStreaming && !pending.some((message) => message.wake)) return emitState();
    for (const [index, message] of pending.entries()) {
      live.handedOff.add(message.id);
      const custom = { customType: deliverySource(message), content: deliveryContent(message), display: true, details: { messageId: message.id } };
      if (live.session.isStreaming) {
        await live.session.sendCustomMessage(custom, { deliverAs: "steer" });
      } else if (index < pending.length - 1) {
        await live.session.sendCustomMessage(custom);
      } else {
        running.add(trajectory.name);
        live.session.sendCustomMessage(custom, { triggerTurn: true }).catch((error: Error) => {
          running.delete(trajectory.name);
          live.manager.appendCustomEntry("host_error", { message: error.message });
          sync(live);
          emitState();
        });
      }
    }
    emitState();
  }

  function requireTrajectory(name: string) {
    const trajectory = store.trajectory(name);
    if (!trajectory) throw new Error(`No trajectory named ${name}.`);
    return trajectory;
  }

  function resolveModel(name: string) {
    const [provider, ...id] = name.split("/");
    const found = modelRuntime.getModel(provider, id.join("/"));
    if (!found) throw new Error(`Unknown model ${name}; name it as provider/id.`);
    return found;
  }

  // Validates a model choice and returns it as stored: null fields mean the host's defaults.
  function modelChoice({ model, effort }: ModelChoice) {
    if (model) resolveModel(model);
    if (effort && !EFFORTS.includes(effort)) throw new Error(`Unknown effort ${effort}; one of ${EFFORTS.join(", ")}.`);
    return { model: model || null, effort: effort || null };
  }

  // Changes the model and effort of the trajectory's next inferences.
  async function setModel(name: string, choice: ModelChoice) {
    const trajectory = requireTrajectory(name);
    const chosen = modelChoice(choice);
    store.setTrajectoryModel(trajectory.id, chosen.model, chosen.effort);
    const live = lives.get(name);
    if (live) {
      const { session } = await live;
      await session.setModel(chosen.model ? resolveModel(chosen.model) : model);
      if (chosen.effort) session.setThinkingLevel(chosen.effort);
    }
    emitState();
  }

  async function startTrajectory(name: string, message: string | undefined, startedBy: string | null, choice: ModelChoice = {}) {
    name = name.trim();
    if (!name) throw new Error("A trajectory needs a name.");
    if (store.trajectory(name)) throw new Error(`A trajectory named ${name} already exists.`);
    store.addTrajectory({ id: randomUUID(), name, started_by: startedBy, cwd, ...modelChoice(choice) }, { base_seq: -1, messages: [], origin: "start", note: null });
    emitState();
    if (message) await tasks.send(startedBy ? requireTrajectory(startedBy) : null, { to: [name], message });
  }

  async function forkTrajectory(name: string, from: string, entryId: string, message: string | undefined, forkedBy: string | null, choice: ModelChoice = {}) {
    name = name.trim();
    if (!name) throw new Error("A trajectory needs a name.");
    if (store.trajectory(name)) throw new Error(`A trajectory named ${name} already exists.`);
    const source = requireTrajectory(from);
    const sourceLive = lives.get(from);
    if (sourceLive) sync(await sourceLive);
    const cut = store.entries(source.id).find(({ entry }) => entry.id === entryId);
    if (!cut) throw new Error(`${from} has no entry ${entryId}.`);
    store.addTrajectory(
      { id: randomUUID(), name, started_by: forkedBy, cwd, parent_id: source.id, parent_seq: cut.seq, ...modelChoice(choice) },
      { base_seq: cut.seq, messages: contexts.stackAt(source.id, cut.seq), origin: "fork", note: `forked from ${from} at entry ${entryId}` },
    );
    emitState();
    if (message) await tasks.send(forkedBy ? requireTrajectory(forkedBy) : null, { to: [name], message });
  }

  // Captures every task directory and then the database into an empty directory, after reconciling every
  // context.json. Returns the task directories' links whose targets were not captured.
  async function checkpoint(dir: string) {
    mkdirSync(dir, { recursive: true });
    if (readdirSync(dir).length > 0) throw new Error(`A checkpoint needs an empty directory; ${dir} is not empty.`);
    for (const live of await Promise.all(lives.values())) sync(live);
    for (const trajectory of store.trajectories()) contexts.reconcile(trajectory, "found before a checkpoint");
    const id = randomUUID();
    const dependencies = captureTasks(store.tasks(), dir);
    store.checkpoint({ id, host_id: identity.id, dir, cwd, revision: revisionOf(cwd), dependencies });
    return { id, dir, dependencies };
  }

  async function stopLive(live: Live) {
    commands.cancelOwned(live.trajectory.id);
    await live.session.abort();
    live.groups.forEach(killGroup);
    live.groups.clear();
    sync(live);
  }

  async function stopTrajectory(name: string) {
    requireTrajectory(name);
    const live = lives.get(name);
    if (live) await stopLive(await live);
  }

  let stopping: Promise<void> | undefined;
  function stop() {
    stopping ??= (async () => {
      closed = true;
      store.cancelHostCommands(identity.id);
      commands.cancelAll();
      const all = await Promise.all(lives.values());
      await Promise.all(all.map(stopLive));
      all.forEach((live) => live.session.dispose());
      await terminals.stop();
      store.markHostStopped(identity.id, "deliberate");
      store.close();
      listeners.clear();
    })();
    return stopping;
  }

  if (store.trajectories().length === 0) await startTrajectory(DEFAULT_TRAJECTORY, undefined, null);
  for (const trajectory of store.trajectories()) {
    contexts.materialize(trajectory);
    contexts.writeTranscript(trajectory);
  }

  return {
    state,
    entries: (name: string) => store.entries(requireTrajectory(name).id),
    send: (name: string, body: string) => tasks.send(null, { to: [name], message: body }),
    sendMessage: (options: SendOptions) => tasks.send(null, options),
    createTask: (goal: string, path?: string, parent?: number) => tasks.createTask(null, goal, cwd, path, parent),
    setTaskStatus: (task: number, status: TaskStatus, outcome?: string) => tasks.setTaskStatus(null, task, status, outcome),
    taskMessages: (task: number) => store.taskMessages(task),
    mentions: (text: string) => store.mentions(text),
    entryOwner: (entryId: string) => store.entryOwner(entryId),
    startTrajectory: (name: string, message?: string, choice?: ModelChoice) => startTrajectory(name, message, null, choice),
    fork: (name: string, from: string, entry: string, message?: string, choice?: ModelChoice) => forkTrajectory(name, from, entry, message, null, choice),
    setModel,
    // Host-wide Bash admission: reserve(load, signal) resolves with a release function once admitted.
    reserve: admission.reserve,
    setBashBudget: admission.setTotal,
    cancelCommand: commands.cancel,
    checkpoint,
    terminals,
    paths: (name: string) => contexts.paths(requireTrajectory(name)),
    stopTrajectory,
    stop,
    subscribe(listener: (event: HostEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
