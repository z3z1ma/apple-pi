import { registerNamedTool } from "./tool-names.ts";
import {
  type ContextWithSystemEvent,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Usage } from "@earendil-works/pi-ai";
import { estimateStackTokens } from "../src/stack-validation.ts";
import { contextPath } from "./context.ts";
import { profileProblem } from "./profile.ts";
import { listTasks, type TaskCurrent } from "./tasks.ts";
import type { Group } from "./peers.ts";

interface RunTotals {
  settledRuns: number;
  peerWakeRuns: number;
  peerWakeNoToolRuns: number;
  peerWakeNoToolCost: number;
}
interface DiagnosticReading extends RunTotals {
  sessionId: string;
  sampledAt: string;
  contextPath: string;
  acceptedContextRevision: string | null;
  lastProjectionEstimate: number | null;
  lastProjectionWindow: number | null;
  requests: number;
  observedSinceLoad: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    cost: number;
    inferences: number;
  };
}
const liveDiagnostics = new WeakMap<Group, Map<string, DiagnosticReading>>();
const DIAGNOSTIC = "apple-pi.diagnostic.run.v1";

const STATUS = "apple-pi.readings";

function entryUsage(entry: SessionEntry): Usage | undefined {
  if (entry.type === "message") {
    // Tools may report their own model spend; native session totals include it too.
    const message = entry.message;
    return message.role === "assistant" || message.role === "toolResult" ? message.usage : undefined;
  }
  if (entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary") return entry.usage;
  return undefined;
}

function prefixReading(source: ContextWithSystemEvent["messages"], reading: string) {
  // Do not invent a new human turn or modify assistant reasoning/signatures.
  // A request without a suitable final carrier gets status only.
  const i = source.findLastIndex((message) => message.role !== "system");
  const carrier = source[i];
  if (carrier?.role !== "user" && carrier?.role !== "toolResult" && carrier?.role !== "custom") return;
  const messages = [...source];
  const content = carrier.content;
  messages[i] = {
    ...carrier,
    content: [
      { type: "text", text: reading },
      ...(typeof content === "string" ? [{ type: "text" as const, text: content }] : content),
    ],
  };
  return { messages };
}

/** Install after the editable-context hook. The returned prefix is never a stack revision. */
export function installReadings(pi: ExtensionAPI, current: TaskCurrent): void {
  let inherited = new Set<string>();
  let requests = 0;
  let started = performance.now();
  let projection: number | undefined;
  let projectionWindow: number | undefined;
  let totals: RunTotals = { settledRuns: 0, peerWakeRuns: 0, peerWakeNoToolRuns: 0, peerWakeNoToolCost: 0 };
  let run:
    | { peerWake: boolean; cost: number; calls: number; inferences: number; started: number; successfulReply: boolean }
    | undefined;

  function observed(ctx: ExtensionContext) {
    let input = 0,
      output = 0,
      cacheRead = 0,
      cacheWrite = 0,
      cost = 0,
      inferences = 0;
    for (const entry of ctx.sessionManager.getEntries()) {
      if (inherited.has(entry.id)) continue;
      const usage = entryUsage(entry);
      if (entry.type === "message" && entry.message.role === "assistant") inferences++;
      if (!usage) continue;
      input += usage.input;
      output += usage.output;
      cacheRead += usage.cacheRead;
      cacheWrite += usage.cacheWrite;
      cost += usage.cost.total;
    }
    return { input, output, cacheRead, cacheWrite, cost, inferences };
  }

  function updateDiagnostics(ctx: ExtensionContext, usage = observed(ctx)): DiagnosticReading {
    const reading: DiagnosticReading = {
      sessionId: ctx.sessionManager.getSessionId(),
      sampledAt: new Date().toISOString(),
      contextPath: contextPath(ctx),
      acceptedContextRevision:
        ctx.sessionManager
          .getBranch()
          .findLast((entry) => entry.type === "custom" && entry.customType === "apple-pi.context.v1")?.id ?? null,
      lastProjectionEstimate: projection ?? null,
      lastProjectionWindow: projectionWindow ?? null,
      requests,
      observedSinceLoad: usage,
      ...totals,
    };
    const me = current();
    if (me) {
      const groupReadings = liveDiagnostics.get(me.group) ?? new Map();
      groupReadings.set(me.name.toLowerCase(), reading);
      liveDiagnostics.set(me.group, groupReadings);
    }
    return reading;
  }
  function diagnosticTarget(ctx: ExtensionContext, trajectory?: string) {
    const me = current();
    const own = updateDiagnostics(ctx);
    if (!trajectory) return { reading: own, name: me?.name ?? null };
    const key = trajectory.replace(/^@/, "").toLowerCase();
    const member = me?.group.members.get(key);
    if (!me || !member) throw Error(`No diagnostics available for ${trajectory}.`);
    const reading = key === me.name.toLowerCase() ? own : liveDiagnostics.get(me.group)?.get(key);
    if (!reading) throw Error(`No diagnostics available for ${trajectory}.`);
    return { reading, name: member.name };
  }
  function milestones(sessionId: string) {
    const me = current();
    if (!me) return [];
    return listTasks(me.group)
      .flatMap((task) => [
        ...(task.created_session_id === sessionId
          ? [{ task: task.id, title: task.title, kind: "created", at: task.created_at }]
          : []),
        ...task.status_history
          .filter((change) => change.changed_session_id === sessionId)
          .map((change) => ({ task: task.id, title: task.title, kind: "status", at: change.changed_at, ...change })),
      ])
      .sort((a, b) => a.at.localeCompare(b.at));
  }
  registerNamedTool(pi, {
    name: "stats",
    label: "Performance diagnostics",
    description:
      "Inspect current or named peer's observed native run/usage diagnostics and task milestones. Peer wake runs count settled native mailbox-triggered runs, not quiet message records; successful no-tool runs are candidates for unnecessary wakes, not proof. Usage is reported/estimated since current extension load. Does not wake anyone.",
    parameters: Type.Object({ trajectory: Type.Optional(Type.String()) }, { additionalProperties: false }),
    async execute(_id, { trajectory }, _signal, _update, ctx) {
      const problem = profileProblem(pi, ctx);
      if (problem) throw Error(problem);
      const { reading, name } = diagnosticTarget(ctx, trajectory);
      const taskMilestones = milestones(reading.sessionId);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                trajectory: name,
                ...reading,
                taskMilestones,
                scope: "since native extension load; peer message-triggered runs only; no watcher counts available",
              },
              null,
              2,
            ),
          },
        ],
        details: undefined,
      };
    },
  });

  function status(ctx: ExtensionContext, observedCost?: number) {
    if (!ctx.hasUI) return;
    if (profileProblem(pi, ctx)) {
      ctx.ui.setStatus(STATUS, undefined);
      return;
    }
    const tokens = projection === undefined ? "pending" : `${projection}/${projectionWindow ?? "?"}`;
    ctx.ui.setStatus(
      STATUS,
      `Apple Pi · last projection estimate ${tokens} · ${requests} request hooks · $${(observedCost ?? observed(ctx).cost).toFixed(4)} since load`,
    );
  }

  pi.on("session_start", (_event, ctx) => {
    // Never charge inherited history (including a copied session) as fresh work.
    inherited = new Set(ctx.sessionManager.getEntries().map((entry) => entry.id));
    started = performance.now();
    requests = 0;
    projection = undefined;
    projectionWindow = undefined;
    totals = { settledRuns: 0, peerWakeRuns: 0, peerWakeNoToolRuns: 0, peerWakeNoToolCost: 0 };
    run = undefined;
    if (!profileProblem(pi, ctx)) updateDiagnostics(ctx);
    status(ctx);
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    started = performance.now();
    const usage = observed(ctx);
    run = {
      peerWake: event.messageType === "custom" && event.message.customType === "apple-pi.message",
      cost: usage.cost,
      calls: 0,
      inferences: usage.inferences,
      started,
      successfulReply: false,
    };
    // Structured prompt options, not a forced system prompt. Pi retains native
    // tool declarations, project instructions, skills, and append-system-prompt.
    event.systemPromptOptions.customPrompt = [
      "You are an agent in a local Apple Pi session. You decide how to do what was asked. Tasks give substantial, persistent, or collaborative work a durable home. Join an existing task when working on it, or create one when the work would benefit from a shared place for its goals, artifacts, and evidence.",
      `Your working context is ${contextPath(ctx)}. Edit its messages to change subsequent requests without rewriting the native history at ${ctx.sessionManager.getSessionFile()}. Keep its system message and revision envelope intact.`,
      "Host readings describe an estimate of your working context and observed usage; they are not a request. A final reply settles until new input arrives.",
    ].join("\n");
    event.systemPromptOptions.promptGuidelines = [];
    event.systemPromptOptions.toolGuidelines = {};
    event.systemPromptOptions.toolSnippets = {};
  });

  pi.on("context_with_system", (event, ctx) => {
    if (profileProblem(pi, ctx) || ctx.signal?.aborted) return;
    requests++;
    projection = estimateStackTokens(event.messages);
    projectionWindow = ctx.model?.contextWindow;
    const { input, output, cacheRead, cacheWrite, cost, inferences } = observed(ctx);
    const reading = `Host readings at this inference (not a request): inference ${requests} (request-hook attempt), completed inferences ${inferences}; ${ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "unknown model"}; effort ${ctx.thinkingLevel ?? pi.getThinkingLevel()}; projected tokens estimate ${projection}/${ctx.model?.contextWindow ?? "unknown"} (before readings); observed since load input ${input}, output ${output}, cache read ${cacheRead}, cache write ${cacheWrite}, cost $${cost.toFixed(4)} (reported or estimated); ${((performance.now() - started) / 1000).toFixed(1)}s elapsed this run.\n\n`;
    updateDiagnostics(ctx, { input, output, cacheRead, cacheWrite, cost, inferences });
    status(ctx, cost);

    return prefixReading(event.messages, reading);
  });

  pi.on("turn_end", (event, ctx) => {
    if (profileProblem(pi, ctx) || !run || event.message.role !== "assistant") return;
    run.calls += event.message.content.filter((block) => block.type === "toolCall").length;
    run.successfulReply = event.message.stopReason === "stop";
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!profileProblem(pi, ctx)) {
      const usage = observed(ctx);
      if (run) {
        const cost = usage.cost - run.cost;
        const candidate =
          run.peerWake && !event.aborted && run.successfulReply && run.calls === 0 && usage.inferences > run.inferences;
        totals.settledRuns++;
        if (run.peerWake) totals.peerWakeRuns++;
        if (candidate) {
          totals.peerWakeNoToolRuns++;
          totals.peerWakeNoToolCost += cost;
        }
        pi.appendEntry(DIAGNOSTIC, {
          sessionId: ctx.sessionManager.getSessionId(),
          peerWake: run.peerWake,
          candidateNoToolWake: candidate,
          aborted: event.aborted,
          toolCalls: run.calls,
          completedInferences: usage.inferences - run.inferences,
          cost,
          elapsedMs: Math.round(performance.now() - run.started),
        });
        run = undefined;
      }
      updateDiagnostics(ctx, usage);
      status(ctx, usage.cost);
    }
  });
  pi.on("session_shutdown", (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setStatus(STATUS, undefined);
  });
}
