import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { isRetryableAssistantError, type Api, type Message, type Model, type TextContent, type ToolCall } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  DefaultResourceLoader,
  defineTool,
  estimateTokens,
  SessionManager,
  SettingsManager,
  truncateHead,
  type AgentSession,
  type AgentSessionEvent,
  type ExtensionFactory,
  type ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { createAdmission } from "./admission.ts";
import { bashParameters, createCommands, DEFAULT_LOAD } from "./bash.ts";
import { captureTasks, priorWork, revisionOf } from "./checkpoint.ts";
import { createContexts, readRegular, replaceFile } from "./context.ts";
import { defineOperation, toTool, validate, type Caller } from "./operations.ts";
import { createTerminals, ptyParameters } from "./pty.ts";
import { endMarked, HOST_MARKER, TRAJECTORY_MARKER } from "./shell.ts";
import { openStore, queryInChild, type StoredEntry, type Trajectory } from "./store.ts";
import { createTasks, deliveryContent, deliveryDetails, deliverySource } from "./tasks.ts";
import { unansweredCalls } from "./stack.ts";
import { verify } from "./verify.ts";

interface HostOptions {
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
  inference?: { id: number; stackVersionId: number };
}

const DEFAULT_TRAJECTORY = "Mira";
const BIN = join(import.meta.dirname, "bin");
// The spec's suggested starting value for the host-wide Bash budget, not a measured safe capacity.
const BASH_BUDGET = 500;
const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];
// The effort of a trajectory that chose none; a model without it uses the nearest level it supports.
const DEFAULT_EFFORT: Effort = "medium";

interface ModelChoice {
  model?: string;
  effort?: Effort;
}

const modelParameters = {
  model: Type.Optional(Type.String({ description: "provider/id; default: the host's model." })),
  effort: Type.Optional(Type.Enum([...EFFORTS], { description: "Thinking effort; the nearest level the model supports is used." })),
};

// Answers calls that have no result, so the model neither reads Pi's generic "No result provided" nor reruns them.
function answerCalls(manager: SessionManager, calls: ToolCall[], text: string) {
  for (const call of calls)
    manager.appendMessage({ role: "toolResult", toolCallId: call.id, toolName: call.name, content: [{ type: "text", text }], isError: true, timestamp: Date.now() });
}

// The catalog's model named provider/id; an id may itself contain slashes.
export function findModel(modelRuntime: ModelRuntime, name: string) {
  const [provider, ...id] = name.split("/");
  return modelRuntime.getModel(provider, id.join("/"));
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
  let claimed;
  try {
    claimed = store.claimHost({ id: randomUUID(), hostname: hostname(), pid: process.pid, state_dir: stateDir }, (pid) => pid !== process.pid && processAlive(pid));
  } catch (error) {
    store.close();
    throw error;
  }
  const { identity } = claimed;
  // A host that never recorded its stop ended without a deliberate shutdown. Its processes are ended first; then
  // each trajectory it left work open for gets the interruption as a fact, recorded with its stop; nothing is rerun.
  for (const id of claimed.crashed) {
    await endMarked(HOST_MARKER, id);
    const crashed = store.host(id);
    store.transaction(() => {
      for (const trajectory of store.trajectories()) {
        const work = priorWork(store, trajectory, id);
        const fact = `Interruption: host ${crashed.hostname} (host id ${id}, pid ${crashed.pid}, state directory ${crashed.state_dir}) stopped without a deliberate shutdown.`;
        if (work.length) store.addFact(trajectory.id, `${fact}\nInterrupted or unknown prior work: ${work.join("; ")}.`, { kind: "interruption" });
      }
      store.markHostStopped(id, "crash");
    });
  }
  store.idleTrajectories();
  // The models this host can use: those in Pi's catalog whose provider has a credential, with prices in USD per million tokens.
  const modelsFile = join(stateDir, "models.tsv");
  const usable = (await Promise.all(modelRuntime.getProviders().map((provider) => modelRuntime.getAvailable(provider.id)))).flat();
  const modelRows = usable.map((m) => [`${m.provider}/${m.id}`, m.contextWindow, m.cost?.input ?? "", m.cost?.output ?? ""].join("\t"));
  writeFileSync(modelsFile, ["model\tcontext_window\tinput_price\toutput_price", ...modelRows, ""].join("\n"));
  store.interruptForeignCommands(identity.id);

  const listeners = new Set<(event: HostEvent) => void>();
  const emit = (event: HostEvent) => listeners.forEach((listener) => listener(event));
  // Each trajectory's latest work in progress, for a view that connects while it streams.
  const partials = new Map<string, AgentSessionEvent>();
  const emitState = () => emit({ type: "state", state: state() });

  const lives = new Map<string, Promise<Live>>();
  const contexts = createContexts({ store, root: join(stateDir, "trajectories") });
  let closed = false;
  const admission = createAdmission(BASH_BUDGET, (reading) => {
    store.setBashReading(identity.id, reading);
    emitState();
  });
  store.setBashReading(identity.id, admission.reading());
  // Each trajectory's token lives only in this host's memory; its scripts present it to act as that trajectory.
  const tokens = new Map<string, string>();
  // Every process this host starts carries its id, so stopping the host can find each one, however it detached.
  const hostEnv = { ...process.env, [HOST_MARKER]: identity.id };
  let url = "";
  function scriptEnv(trajectory: string) {
    let token = [...tokens].find(([, name]) => name === trajectory)?.[0];
    if (!token) tokens.set((token = randomBytes(32).toString("base64url")), trajectory);
    return { ...hostEnv, PATH: `${BIN}:${process.env.PATH}`, APPLE_PI_URL: url, APPLE_PI_TOKEN: token };
  }
  const commands = createCommands({ store, hostId: identity.id, admission, dir: join(stateDir, "commands"), deliver, env: scriptEnv, changed: () => emitState() });
  const tasks = createTasks({ store, tasksRoot: join(stateDir, "tasks"), deliver, changed: () => (watchInstruments(), emitState()) });

  // A change in a task's instruments/ folder is a state change, so a view a script rewrites reaches the interface
  // without other host activity. The task directory's watch notices the folder appear or be replaced.
  const instrumentWatches = new Map<number, FSWatcher[]>();
  const observe = (path: string, listener: (event: string, name: string | null) => void) => {
    const watcher = watch(path, listener);
    return watcher.on("error", () => watcher.close());
  };
  function watchInstruments() {
    for (const { id, dir } of store.tasks()) {
      if (instrumentWatches.has(id)) continue;
      const watches: FSWatcher[] = [];
      const watchFolder = () => {
        watches.splice(1).forEach((watcher) => watcher.close());
        try {
          watches.push(observe(join(dir, "instruments"), emitState));
        } catch {
          // No folder yet.
        }
      };
      try {
        watches.push(observe(dir, (_, name) => name === "instruments" && (watchFolder(), emitState())));
      } catch {
        continue;
      }
      watchFolder();
      instrumentWatches.set(id, watches);
    }
  }
  const { requireTrajectory } = tasks;
  const terminals = createTerminals({
    store,
    host: identity,
    cwd,
    reserve: admission.reserve,
    changed: () => emitState(),
    share: (to, text) => tasks.send(null, { to: [to], message: text }),
    env: scriptEnv,
    hostEnv,
    stopping: () => closed,
  });

  function state() {
    return {
      host: identity,
      model: `${model.provider}/${model.id}`,
      trajectories: store.trajectories().map((trajectory, _, all) => ({
        id: trajectory.id,
        name: trajectory.name,
        started_by: all.find((t) => t.id === trajectory.started_by)?.name ?? null,
        parent: all.find((t) => t.id === trajectory.parent_id)?.name ?? null,
        parent_seq: trajectory.parent_seq,
        inference: store.latestInference(trajectory.id) ?? null,
        last_text: store.latestText(trajectory.id),
        last_entry_at: store.lastEntryAt(trajectory.id),
        last_seq: store.lastSeq(trajectory.id),
        created_at: trajectory.created_at,
        state: trajectory.state,
        pending: store.pendingDeliveries(trajectory.id).filter((message) => message.wake).length,
        model: trajectory.model,
        effort: trajectory.effort,
        cost: store.usage(trajectory.id).cost,
        // Its interruption or host change fact has not reached it yet.
        interrupted: store.pendingDeliveries(trajectory.id).some((message) => message.kind === "interruption"),
      })),
      requests: store.humanRequests(),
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
      partials.delete(live.trajectory.name);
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
      // Pi retries a rate limit, overload or server error itself; only a refusal of the request rolls back an edit.
      if (stopReason === "error" && !isRetryableAssistantError(event.message)) contexts.rollback(live.trajectory, live.inference.stackVersionId, errorMessage ?? "error");
      live.inference = undefined;
    }
    if (event.type === "agent_settled") {
      store.setTrajectoryState(live.trajectory.id, "idle");
      partials.delete(name);
      emit({ type: "partial", trajectory: name, event: null });
      // A waking message that arrived after the run's last inference boundary starts the next run.
      if (!event.aborted) void startTurn(live);
      emitState();
    } else if (event.type === "message_update" || event.type === "tool_execution_update") {
      partials.set(name, event);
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
        reconcile(live.trajectory, "found before an inference");
        for (const message of store.pendingDeliveries(live.trajectory.id))
          live.manager.appendCustomMessageEntry(deliverySource(message), deliveryContent(message), true, deliveryDetails(message));
        sync(live);
        const { version, stack } = contexts.materialize(live.trajectory);
        const tokens = stack.reduce((sum, message) => sum + estimateTokens(message), 0);
        const reading = readings(live.trajectory, tokens, ctx.model!);
        const id = store.addInference({
          trajectory_id: live.trajectory.id,
          host_id: identity.id,
          leaf_entry_id: ctx.sessionManager.getLeafId(),
          model: `${ctx.model!.provider}/${ctx.model!.id}`,
          effort: pi.getThinkingLevel(),
          stack_version_id: version.id,
          stack,
          readings: reading,
          context_tokens: tokens,
        });
        live.inference = { id, stackVersionId: version.id };
        const last = stack.at(-1)!;
        const content = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
        return { messages: [...stack.slice(0, -1), { ...last, content: [reading, ...content] } as Message] };
      });
      // Pi chooses the model of a request before the context hooks run, so model.json is read at the end of each turn.
      pi.on("turn_end", () => reconcileModel(live));
      pi.on("before_provider_request", (event) => {
        if (live.inference) store.setInferencePayload(live.inference.id, event.payload);
      });
    };

  // Facts about the present, put first in the last message of every request: real models answered a separate
  // trailing message as if the human had written it, and echoed readings placed after the message's text. They
  // are not part of the stack, so editing context.json cannot remove them, and earlier requests' readings are
  // not resent.
  function readings(trajectory: Trajectory, tokens: number, current: Model<Api>): TextContent {
    const usage = store.usage(trajectory.id);
    const bash = admission.reading();
    const elapsed = Math.round((Date.now() - Date.parse(trajectory.created_at)) / 1000);
    const text = [
      `[Host readings at this inference, not part of the message: context about ${tokens} of ${current.contextWindow} tokens;`,
      `usage so far ${usage.input_tokens} input, ${usage.output_tokens} output, ${usage.cache_read_tokens} cache-read and ${usage.cache_write_tokens} cache-write tokens, cost $${usage.cost.toFixed(4)};`,
      `${elapsed} s since this trajectory started at ${trajectory.created_at};`,
      `host Bash budget ${bash.reserved} of ${bash.total} reserved, ${bash.queued} queued.]`,
    ].join(" ");
    return { type: "text", text };
  }

  // Adopts or rejects an edit of the trajectory's context.json, judged against its model's context window.
  function reconcile(trajectory: Trajectory, cause: string) {
    const chosen = store.trajectory(trajectory.name)!.model;
    contexts.reconcile(trajectory, cause, (chosen ? resolveModel(chosen) : model).contextWindow);
  }

  // model.json beside context.json holds the model and effort of the trajectory's next inferences. The host
  // writes it from the database and adopts or rejects an edit of it, with a fact either way.
  const modelFiles = new Map<string, string>();
  function writeModelFile(trajectory: Trajectory) {
    const stored = store.trajectory(trajectory.name)!;
    const text = JSON.stringify({ model: stored.model ?? `${model.provider}/${model.id}`, effort: stored.effort });
    replaceFile(contexts.paths(trajectory).model, text);
    modelFiles.set(trajectory.id, text);
  }

  async function reconcileModel(live: Live) {
    const { trajectory } = live;
    try {
      const text = readRegular(contexts.paths(trajectory).model);
      if (text === modelFiles.get(trajectory.id)) return;
      const edit = JSON.parse(text);
      if (typeof edit?.model !== "string" || !(edit.effort === null || typeof edit.effort === "string"))
        throw new Error('model.json must hold {"model": "<provider/id>", "effort": <effort or null>}');
      await setModel(trajectory.name, { model: edit.model, effort: edit.effort ?? undefined });
      store.addFact(trajectory.id, `Adopted the model.json edit: model ${edit.model}, effort ${edit.effort ?? "the model's default"} from the next inference.`);
    } catch (error) {
      writeModelFile(trajectory);
      store.addFact(trajectory.id, `Rejected the model.json edit: ${(error as Error).message.replace(/\.$/, "")}. Nothing changed; model.json shows the current model and effort again.`);
    }
  }

  function tools(live: Live) {
    const caller: Caller = {
      trajectory: live.trajectory,
      cwd: live.trajectory.cwd,
      position: () => {
        sync(live);
        const entries = live.manager.getEntries();
        return { seq: entries.length - 1, entryId: entries.at(-1)?.id ?? null, callId: null };
      },
    };
    const bash = commands.tool(live.trajectory);
    return [
      defineTool({
        ...bash,
        parameters: Type.Object({ ...bashParameters.properties, ...ptyParameters }),
        execute: async (id, params, ...rest) => {
          sync(live);
          reconcile(live.trajectory, `found before bash call ${id}`);
          try {
            return params.terminal
              ? { content: [{ type: "text" as const, text: await terminals.agentCall(live.trajectory.name, params, live.trajectory.cwd, rest[0]) }], details: {} }
              : await bash.execute(id, params, ...rest);
          } finally {
            sync(live);
            reconcile(live.trajectory, `made during bash call ${id}`);
          }
        },
      }),
      ...operations.map((operation) => toTool(operation, caller)),
    ];
  }

  const operations = [
    defineOperation({
      name: "start",
      description: "Start a named trajectory: a fresh agent whose first message is `message` from you. It runs concurrently.",
      parameters: Type.Object({ name: Type.String(), message: Type.String(), ...modelParameters }),
      run: async (caller, { name, message, model, effort }) => {
        await startTrajectory(name, message || undefined, caller.trajectory, { model, effort });
        return { text: message ? `Started ${name}.` : `Created ${name}; it is idle until a message reaches it.` };
      },
    }),
    defineOperation({
      name: "fork",
      description:
        "Create a named trajectory that shares the history and working stack of trajectory `from` through its `entry` (an entries.id), then receives `message` from you. It runs concurrently.",
      parameters: Type.Object({
        name: Type.String(),
        from: Type.String(),
        entry: Type.String(),
        message: Type.String(),
        ...modelParameters,
      }),
      run: async (caller, { name, from, entry, message, model, effort }) => {
        await forkTrajectory(name, from, entry, message || undefined, caller.trajectory, { model, effort });
        return { text: `Forked ${name} from ${from} at entry ${entry}.` };
      },
    }),
    ...tasks.operations,
    defineOperation({
      name: "workspace_sql",
      description:
        `Run one read-only SQLite query over the workspace's records. Returns column names and rows as JSON; a result over ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB is cut and saved whole to a file named in the result. sqlite_schema and PRAGMA table_info show the schema.`,
      parameters: Type.Object({ query: Type.String() }),
      run: async (_caller, { query }, signal) => {
        const { columns, rows } = await queryInChild(store.path, query, signal, hostEnv);
        const text = `{"columns":${JSON.stringify(columns)},"rows":[\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]}`;
        const shown = truncateHead(text);
        if (!shown.truncated) return { text };
        const file = join(stateDir, "queries", `${randomUUID()}.json`);
        mkdirSync(join(file, ".."), { recursive: true });
        writeFileSync(file, text);
        return { text: `${shown.content}\n[showing the first ${shown.outputLines} of ${shown.totalLines} lines; the whole result is in ${file}]` };
      },
    }),
    // verify reserves from the host-wide Bash budget like a Bash launch, and waits without inference until it fits.
    defineOperation({
      ...verify,
      run: async (caller, params, signal) => {
        const release = await admission.reserve(DEFAULT_LOAD, signal);
        try {
          return await verify.run(caller.cwd, params, caller.trajectory ? { ...hostEnv, [TRAJECTORY_MARKER]: caller.trajectory.id } : hostEnv, signal);
        } finally {
          release();
        }
      },
    }),
  ];

  const human: Caller = { trajectory: null, cwd, position: () => ({ seq: -1, entryId: null, callId: null }) };

  // Runs an operation for the human (null) or for a script of the named trajectory. A script's calls are recorded
  // in script_calls, except read-only workspace_sql, which changes nothing.
  async function call(by: string | null, name: string, params: unknown, signal?: AbortSignal) {
    if (closed) throw new Error("The host is stopping; nothing was done.");
    const operation = operations.find((candidate) => candidate.name === name);
    if (!operation) throw new Error(`No operation ${name}; the operations are ${operations.map((o) => o.name).join(", ")}.`);
    if (by === null) return operation.run(human, validate(operation, params), signal);
    const trajectory = requireTrajectory(by);
    if (name === "workspace_sql") return operation.run({ trajectory, cwd: trajectory.cwd, position: () => ({ seq: -1, entryId: null, callId: null }) }, validate(operation, params), signal);
    const live = await liveOf(by);
    if (live) sync(live);
    const seq = store.entries(trajectory.id).at(-1)?.seq ?? -1;
    const callId = store.addScriptCall(trajectory.id, name, params, seq);
    try {
      const result = await operation.run({ trajectory, cwd: trajectory.cwd, position: () => ({ seq, entryId: null, callId }) }, validate(operation, params), signal);
      store.endScriptCall(callId, result.text, false);
      return result;
    } catch (error) {
      store.endScriptCall(callId, (error as Error).message, true);
      throw error;
    }
  }

  function systemPrompt(trajectory: Trajectory) {
    const { context } = contexts.paths(trajectory);
    return [
      `You are ${trajectory.name}, a named trajectory in an Apple Pi workspace on host ${identity.hostname}, shared with other trajectories and a human.`,
      `Your working stack, the messages your next request sends, is at ${context}. The host checks each edit of it before your next inference and reports with a host fact whether it adopted it. An image block {"type": "image", "data": "<base64>", "mimeType": "image/png"} in a user message reaches a model that takes images.`,
      `Your transcript, generated from the database, is transcript.json in the same directory; editing the stack never changes it.`,
      `Your model and effort for later inferences are in model.json there, as {"model": "<provider/id>", "effort": <${EFFORTS.join(", ")} or null for the model's default>}; edits are checked and reported the same way. ${modelsFile} lists the models this host can use.`,
      `A reply without a tool call ends your run; you are idle until a message or a waking host fact arrives.`,
      `Humans read your replies in your transcript; another trajectory receives only what you send it.`,
      `Human messages arrive as plain text, or begin with "From: human" when they belong to a task or a request. Messages from other trajectories begin with "From: <name>". Host facts begin with "Host:".`,
      `Programs you run can call any operation except bash as you: \`ap <operation> '<JSON>'\` prints the result, or the error on stderr with a non-zero exit.`,
      `Processes you start end when host ${identity.hostname} stops.`,
      `A JSON file in a task directory's instruments/ folder is shown to humans as an interactive view (catalog and example: ${join(import.meta.dirname, "instruments")}); an HTML file there as a live page in an isolated frame.`,
    ].join("\n");
  }

  async function createLive(trajectory: Trajectory): Promise<Live> {
    const header = { type: "session" as const, version: 3, id: trajectory.id, timestamp: trajectory.created_at, cwd: trajectory.cwd };
    const stored = store.entries(trajectory.id).map((row) => row.entry);
    const live = {
      trajectory,
      manager: SessionManager.inMemory(trajectory.cwd, { id: trajectory.id }, [header, ...stored]),
      synced: stored.length,
    } as Live;
    // Every call without a result belongs to an earlier host or, at a fork cut, to the parent; none is rerun.
    const parent = store.trajectories().find((t) => t.id === trajectory.parent_id);
    if (parent && stored.length === trajectory.parent_seq! + 1)
      answerCalls(
        live.manager,
        unansweredCalls(stored, -1),
        `No result in this fork: ${trajectory.name} was forked from ${parent.name} at this call, before its result. It was not run here; whatever it did happened in ${parent.name}.`,
      );
    else answerCalls(live.manager, unansweredCalls(stored, trajectory.parent_seq ?? -1), "Interrupted: this call did not finish on the host that ran it. Its outcome is unknown; it was not run again.");
    const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off", steeringMode: "all", defaultThinkingLevel: DEFAULT_EFFORT });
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
    reconcile(trajectory, "found when the trajectory was activated");
    contexts.materialize(trajectory);
    return live;
  }

  // A failed activation is not kept, so a later delivery tries again.
  function activate(trajectory: Trajectory) {
    let live = lives.get(trajectory.name);
    if (!live) {
      live = createLive(trajectory);
      lives.set(trajectory.name, live);
      live.catch(() => lives.delete(trajectory.name));
    }
    return live;
  }

  const liveOf = async (name: string) => lives.get(name)?.catch(() => undefined);
  const allLive = async () => (await Promise.all([...lives.keys()].map(liveOf))).filter((live) => live !== undefined);

  // A trajectory is running from the moment the host starts a turn until Pi reports the run settled. A running
  // trajectory takes every pending message at its next inference boundary and, once settled, starts again if
  // one of them wakes it. An idle trajectory starts a turn when a message wakes it; quiet ones wait for it.
  async function startTurn(live: Live) {
    const { name, id } = live.trajectory;
    if (closed || store.trajectory(name)!.state === "running" || !store.pendingDeliveries(id).some((message) => message.wake)) return;
    store.setTrajectoryState(id, "running");
    const failed = (error: Error) => {
      store.setTrajectoryState(id, "idle");
      live.manager.appendCustomEntry("host_error", { message: error.message });
      sync(live);
      emitState();
    };
    try {
      await reconcileModel(live);
      const messages = store
        .pendingDeliveries(id)
        .map((message) => ({ customType: deliverySource(message), content: deliveryContent(message), display: true, details: deliveryDetails(message) }));
      const last = messages.pop()!;
      for (const message of messages) await live.session.sendCustomMessage(message);
      live.session.sendCustomMessage(last, { triggerTurn: true }).catch(failed);
    } catch (error) {
      failed(error as Error);
    }
  }

  async function deliver(trajectory: Trajectory) {
    if (closed) return;
    await startTurn(await activate(trajectory));
    emitState();
  }

  function resolveModel(name: string) {
    const found = findModel(modelRuntime, name);
    if (!found) throw new Error(`Unknown model ${name}; ${modelsFile} lists the models this host can use.`);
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
    const live = await liveOf(name);
    if (live) {
      const { session } = live;
      await session.setModel(chosen.model ? resolveModel(chosen.model) : model);
      session.setThinkingLevel(chosen.effort ?? DEFAULT_EFFORT);
    }
    store.setTrajectoryModel(trajectory.id, chosen.model, chosen.effort);
    writeModelFile(trajectory);
    emitState();
  }

  function newName(name: string) {
    name = name.trim();
    if (!name) throw new Error("A trajectory needs a name.");
    if (name.toLowerCase() === "human") throw new Error("The name human is reserved for the human.");
    if (store.trajectory(name)) throw new Error(`A trajectory named ${name} already exists.`);
    return name;
  }

  function added(name: string) {
    const trajectory = store.trajectory(name)!;
    contexts.materialize(trajectory);
    writeModelFile(trajectory);
    emitState();
    return trajectory;
  }

  async function startTrajectory(name: string, message: string | undefined, startedBy: Trajectory | null, choice: ModelChoice = {}) {
    name = newName(name);
    store.addTrajectory({ id: randomUUID(), name, started_by: startedBy?.id ?? null, cwd, ...modelChoice(choice) }, { base_seq: -1, messages: [], origin: "start", note: null });
    added(name);
    if (message) await tasks.send(startedBy, { to: [name], message });
  }

  async function forkTrajectory(name: string, from: string, entryId: string, message: string | undefined, forkedBy: Trajectory | null, choice: ModelChoice = {}) {
    name = newName(name);
    const source = requireTrajectory(from);
    const sourceLive = await liveOf(from);
    if (sourceLive) sync(sourceLive);
    const cut = store.entries(source.id).find(({ entry }) => entry.id === entryId);
    if (!cut) throw new Error(`${from} has no entry ${entryId}.`);
    store.addTrajectory(
      { id: randomUUID(), name, started_by: forkedBy?.id ?? null, cwd, parent_id: source.id, parent_seq: cut.seq, ...modelChoice(choice) },
      { base_seq: cut.seq, messages: contexts.stackAt(source.id, cut.seq), origin: "fork", note: `forked from ${from} at entry ${entryId}` },
    );
    const fork = added(name);
    store.addFact(
      fork.id,
      `You are ${name}, forked from ${from} at entry ${entryId}. The history before this note is ${from}'s through that entry; ${from} continues independently.`,
    );
    if (message) await tasks.send(forkedBy, { to: [name], message });
  }

  // Captures every task directory and then the database into an empty directory, after reconciling every
  // context.json. Returns the task directories' links whose targets were not captured.
  async function checkpoint(dir: string) {
    mkdirSync(dir, { recursive: true });
    if (readdirSync(dir).length > 0) throw new Error(`A checkpoint needs an empty directory; ${dir} is not empty.`);
    for (const live of await allLive()) sync(live);
    for (const trajectory of store.trajectories()) reconcile(trajectory, "found before a checkpoint");
    const id = randomUUID();
    const dependencies = captureTasks(store.tasks(), dir);
    store.checkpoint({ id, host_id: identity.id, dir, cwd, revision: revisionOf(cwd), dependencies });
    emitState();
    return { id, dir, dependencies };
  }

  // The reason ends the text "Command <id> was cancelled" of each command the run left.
  async function stopLive(live: Live, reason: string) {
    await live.session.abort();
    await commands.cancelOwned(live.trajectory.id, reason);
    sync(live);
  }

  async function stopTrajectory(name: string) {
    const trajectory = requireTrajectory(name);
    const live = await liveOf(name);
    if (live) await stopLive(live, "because its trajectory was stopped");
    await endMarked(TRAJECTORY_MARKER, trajectory.id);
  }

  let stopping: Promise<void> | undefined;
  function stop() {
    stopping ??= (async () => {
      closed = true;
      instrumentWatches.forEach((watches) => watches.forEach((watcher) => watcher.close()));
      const all = await allLive();
      await Promise.all(all.map((live) => stopLive(live, "because the host stopped")));
      all.forEach((live) => live.session.dispose());
      await terminals.stop();
      await endMarked(HOST_MARKER, identity.id);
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
    writeModelFile(trajectory);
  }
  watchInstruments();

  return {
    state,
    entries: (name: string) => store.entries(requireTrajectory(name).id),
    call,
    trajectoryOf: (token: string) => tokens.get(token),
    serving: (at: string) => void (url = at),
    store,
    setModel,
    setBashBudget: admission.setTotal,
    cancelCommand: commands.cancel,
    checkpoint,
    terminals,
    stopTrajectory,
    stop,
    partials: () => [...partials].map(([trajectory, event]): HostEvent => ({ type: "partial", trajectory, event })),
    subscribe(listener: (event: HostEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
