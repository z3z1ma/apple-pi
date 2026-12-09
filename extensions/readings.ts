import {
  type ContextWithSystemEvent,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";
import { estimateStackTokens } from "../src/stack-validation.ts";
import { contextPath } from "./context.ts";
import { profileProblem } from "./profile.ts";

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
export function installReadings(pi: ExtensionAPI): void {
  let inherited = new Set<string>();
  let requests = 0;
  let started = performance.now();
  let projection: number | undefined;
  let projectionWindow: number | undefined;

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
    status(ctx);
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    started = performance.now();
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
    status(ctx, cost);

    return prefixReading(event.messages, reading);
  });

  pi.on("agent_settled", (_event, ctx) => status(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setStatus(STATUS, undefined);
  });
}
