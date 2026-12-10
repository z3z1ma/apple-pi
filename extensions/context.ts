import { registerNamedTool } from "./tool-names.ts";
import { randomUUID } from "node:crypto";
import { Type } from "typebox";
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  convertToLlm,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
  getCurrentSystemMessage,
  isContextOverflow,
  isRetryableAssistantError,
  type Message,
  type SystemMessage,
} from "@earendil-works/pi-ai";
import {
  estimateStackTokens,
  hasImageFields,
  hasLeadingSystem,
  hasText,
  hasThinking,
  hasToolCallFields,
  isObject as object,
} from "../src/stack-validation.ts";
import { profileProblem } from "./profile.ts";

const REVISION = "apple-pi.context.v1";
const NOTICE = "apple-pi.context.notice.v1";
const CHECKPOINT = "apple-pi.context.checkpoint.v1";
const MAX_BYTES = 32 * 1024 * 1024;
interface Snapshot {
  version: 1;
  sessionId: string;
  baseLeafId: string | null;
  baseRevisionId: string | null;
  messages: Message[];
}
interface Revision extends Snapshot {
  throughLeafId: string | null;
}
type Published = { snapshot: Snapshot; text: string };

/** Native session UUID, never display name or a path supplied by the model. */
export function contextPath(ctx: ExtensionContext): string {
  const id = ctx.sessionManager.getSessionId();
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(id)) throw Error("Invalid native session ID");
  const sessionFile = ctx.sessionManager.getSessionFile();
  if (!sessionFile) throw Error("Editable context requires a persistent native session");
  return resolve(dirname(sessionFile), ".apple-pi-context", id, "context.json");
}

function directory(path: string) {
  // The native session directory itself is user configuration. Never traverse a
  // symlink within the extension-owned portion of that directory.
  for (const dir of [dirname(dirname(path)), dirname(path)]) {
    mkdirSync(dir, { mode: 0o700, recursive: true });
    if (!lstatSync(dir).isDirectory() || lstatSync(dir).isSymbolicLink()) throw Error("Unsafe context directory");
  }
}
function readCandidate(path: string): string {
  directory(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw Error("Context must be a regular file of at most 32 MiB");
    const bytes = Buffer.alloc(stat.size + 1);
    let n = 0;
    while (n < bytes.length) {
      const got = readSync(fd, bytes, n, bytes.length - n, null);
      if (!got) break;
      n += got;
    }
    if (n !== stat.size) throw Error("Context changed during read");
    return bytes.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}
function publish(path: string, snapshot: Snapshot): Published {
  directory(path);
  const text = JSON.stringify(snapshot, null, 2) + "\n";
  if (Buffer.byteLength(text) > MAX_BYTES) throw Error("Materialized context exceeds 32 MiB");
  const temp = join(dirname(path), `.context-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
    // Rename replaces a symlink, never writes through it or through a hard link.
    renameSync(temp, path);
  } finally {
    try {
      unlinkSync(temp);
    } catch {
      /* already renamed */
    }
  }
  return { snapshot, text };
}
const jsonCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
function requireThat(condition: unknown, reason: string): asserts condition {
  if (!condition) throw Error(reason);
}
function jsonValue(v: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  return (
    v === null ||
    typeof v === "string" ||
    typeof v === "boolean" ||
    (typeof v === "number" && Number.isFinite(v)) ||
    (Array.isArray(v)
      ? v.every((x) => jsonValue(x, depth + 1))
      : object(v) && Object.values(v).every((x) => jsonValue(x, depth + 1)))
  );
}
function usage(v: unknown): boolean {
  return (
    object(v) &&
    [v["input"], v["output"], v["cacheRead"], v["cacheWrite"], v["totalTokens"]].every(finite) &&
    object(v["cost"]) &&
    [
      v["cost"]["input"],
      v["cost"]["output"],
      v["cost"]["cacheRead"],
      v["cost"]["cacheWrite"],
      v["cost"]["total"],
    ].every(finite)
  );
}
function signed(message: Record<string, unknown>): boolean {
  return (
    message["role"] === "assistant" &&
    (message["responseId"] !== undefined ||
      (Array.isArray(message["content"]) &&
        message["content"].some(
          (block) =>
            object(block) && (block["type"] === "thinking" || Object.keys(block).some((key) => /signature/i.test(key))),
        )))
  );
}
type MessageRecord = Record<string, unknown>;
interface ValidationState {
  pending: Map<string, string>;
  ids: Set<string>;
  original: Message[] | undefined;
  ctx: ExtensionContext | undefined;
}
function validateSystem(m: MessageRecord, i: number, original: Message[] | undefined): void {
  requireThat(
    i === 0 && (typeof m["content"] === "string" || Array.isArray(m["content"])),
    "Only the native leading system message is allowed",
  );
  if (original) requireThat(same(m, original[0]), "The native system message and tool declarations are read-only");
}
function validateAssistant(m: MessageRecord, original: Message[] | undefined): void {
  requireThat(
    [m["api"], m["provider"], m["model"]].every((x) => typeof x === "string" && x.length > 0) &&
      usage(m["usage"]) &&
      ["stop", "toolUse", "length", "error", "aborted"].includes(String(m["stopReason"])),
    "Invalid finalized assistant metadata",
  );
  if (signed(m) && original)
    requireThat(
      original.some((old) => same(old, m)),
      "Signed assistant content must be kept unchanged or removed entirely",
    );
}
function validateToolResult(m: MessageRecord, pending: Map<string, string>): void {
  requireThat(
    typeof m["toolCallId"] === "string" &&
      typeof m["toolName"] === "string" &&
      pending.get(m["toolCallId"]) === m["toolName"] &&
      typeof m["isError"] === "boolean",
    "Orphan, duplicate or mismatched tool result",
  );
  pending.delete(m["toolCallId"]);
}
function validateText(block: MessageRecord, m: MessageRecord, original: Message[] | undefined): void {
  requireThat(
    hasText(block) && (block["textSignature"] === undefined || typeof block["textSignature"] === "string"),
    "Invalid text content",
  );
  if (block["textSignature"] !== undefined && original)
    requireThat(
      original.some((old) => same(old, m)),
      "Signed text cannot be changed or fabricated",
    );
}
function validateImage(block: MessageRecord, m: MessageRecord, ctx: ExtensionContext | undefined): void {
  requireThat(
    m["role"] !== "assistant" &&
      hasImageFields(block) &&
      ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(block["mimeType"]),
    "Invalid image content",
  );
  requireThat(
    block["data"].length > 0 &&
      block["data"].length % 4 === 0 &&
      Buffer.from(block["data"], "base64").toString("base64") === block["data"],
    "Invalid base64 image data",
  );
  if (ctx?.model) requireThat(ctx.model.input.includes("image"), "Current model does not accept images");
}
function validateThinking(block: MessageRecord, m: MessageRecord): void {
  requireThat(
    m["role"] === "assistant" &&
      hasThinking(block) &&
      (block["thinkingSignature"] === undefined || typeof block["thinkingSignature"] === "string"),
    "Invalid thinking content",
  );
}
function validateToolCall(block: MessageRecord, m: MessageRecord, { pending, ids, original }: ValidationState): void {
  requireThat(
    m["role"] === "assistant" &&
      hasToolCallFields(block) &&
      block["id"] &&
      block["name"] &&
      jsonValue(block["arguments"]),
    "Invalid tool call",
  );
  requireThat(!ids.has(block["id"]), "Duplicate tool call ID");
  ids.add(block["id"]);
  pending.set(block["id"], block["name"]);
  // Historical calls are evidence, not a way to manufacture execution.
  if (original)
    requireThat(
      original.some((old) => old.role === "assistant" && old.content.some((b) => same(b, block))),
      "Historical tool calls cannot be fabricated or rewritten",
    );
}
function validateBlock(block: unknown, m: MessageRecord, state: ValidationState): void {
  requireThat(object(block), "Invalid content block");
  switch (block["type"]) {
    case "text":
      return validateText(block, m, state.original);
    case "image":
      return validateImage(block, m, state.ctx);
    case "thinking":
      return validateThinking(block, m);
    case "toolCall":
      return validateToolCall(block, m, state);
    default:
      throw Error("Unsupported message content block");
  }
}
function validateMessage(m: unknown, i: number, state: ValidationState): void {
  requireThat(object(m) && finite(m["timestamp"]), `Invalid message at index ${i}`);
  if (m["role"] === "system") return validateSystem(m, i, state.original);
  requireThat(["user", "assistant", "toolResult"].includes(String(m["role"])), `Invalid role at index ${i}`);
  requireThat(m["role"] === "toolResult" || state.pending.size === 0, "Tool batch is missing one or more results");
  if (m["role"] === "user" && typeof m["content"] === "string") return;
  requireThat(Array.isArray(m["content"]), `Invalid content at index ${i}`);
  if (m["role"] === "assistant") validateAssistant(m, state.original);
  if (m["role"] === "toolResult") validateToolResult(m, state.pending);
  for (const block of m["content"]) validateBlock(block, m, state);
}
export function validateNativeContext(
  messages: unknown,
  ctx?: ExtensionContext,
  original?: Message[],
): asserts messages is Message[] {
  requireThat(Array.isArray(messages) && hasLeadingSystem(messages), "Context requires a leading system message");
  const state: ValidationState = { pending: new Map(), ids: new Set(), ctx, original };
  for (const [i, m] of messages.entries()) validateMessage(m, i, state);
  requireThat(state.pending.size === 0, "Tool batch is missing one or more results");
  if (ctx?.model) {
    const tokens = estimateStackTokens(messages);
    requireThat(
      tokens + 512 <= ctx.model.contextWindow,
      `Projected context estimate ${tokens} plus readings allowance exceeds model window ${ctx.model.contextWindow}`,
    );
  }
}
function normalized(messages: Message[], system?: SystemMessage): Message[] {
  const head = system ?? getCurrentSystemMessage(messages);
  requireThat(head, "Native request has no system message");
  return jsonCopy([head, ...messages.filter((m) => m.role !== "system")]);
}
function branchIndex(branch: SessionEntry[], id: string | null): number {
  const index = branch.findIndex((e) => e.id === id);
  requireThat(id === null || index >= 0, "Context base is not on the active branch");
  return index;
}
function latestRevision(branch: SessionEntry[], sessionId: string) {
  const entry = branch.findLast((e) => e.type === "custom" && e.customType === REVISION);
  if (!entry || entry.type !== "custom") return undefined;
  const data = entry.data as Revision;
  requireThat(
    object(data) && data.version === 1 && data.sessionId === sessionId && data.throughLeafId === entry.parentId,
    "Invalid or copied context revision; disable the extension for native repair",
  );
  validateNativeContext(data.messages);
  return { id: entry.id, data };
}
function tail(ctx: ExtensionContext, branch: SessionEntry[], after: string | null): Message[] {
  const index = branchIndex(branch, after);
  const entries = branch.slice(index + 1);
  for (const entry of entries) {
    requireThat(
      entry.type !== "compaction" && entry.type !== "branch_summary",
      "Unexpected native compaction or branch summary; disable extension for native repair",
    );
    if (entry.type === "context_edit")
      requireThat(
        branchIndex(branch, entry.targetId) > index,
        "Unexpected native recovery edit to owned prefix; disable extension for native repair",
      );
  }
  // Native edits wholly within the tail are safe to apply using source provenance.
  const projected = ctx.sessionManager.buildSessionProjection().entries;
  const selected = new Set(entries.map((e) => e.id));
  return convertToLlm(projected.filter((e) => selected.has(e.sourceEntry.id)).flatMap((e) => e.messages)).filter(
    (m) => m.role !== "system",
  );
}
function snapshot(ctx: ExtensionContext, messages: Message[], revision: string | null): Snapshot {
  return {
    version: 1,
    sessionId: ctx.sessionManager.getSessionId(),
    baseLeafId: ctx.sessionManager.getLeafId(),
    baseRevisionId: revision,
    messages,
  };
}

interface Projection {
  id: string | null;
  messages: Message[];
  adopted: boolean;
}
function editedCandidate(
  ctx: ExtensionContext,
  path: string,
  published: Published,
  projection: Projection,
  branch: SessionEntry[],
  system: SystemMessage | undefined,
): Message[] | undefined {
  const candidateText = readCandidate(path);
  if (candidateText === published.text) return;
  const candidate = JSON.parse(candidateText) as Snapshot;
  const base = published.snapshot;
  requireThat(
    object(candidate) &&
      candidate.version === 1 &&
      candidate.sessionId === base.sessionId &&
      candidate.baseLeafId === base.baseLeafId &&
      candidate.baseRevisionId === base.baseRevisionId &&
      base.baseRevisionId === projection.id,
    "Stale or invalid context revision envelope",
  );
  validateNativeContext(candidate.messages, undefined, base.messages);
  if (same(candidate.messages, base.messages)) return;
  const edited = normalized([...candidate.messages, ...tail(ctx, branch, base.baseLeafId)], system);
  validateNativeContext(edited, ctx, projection.messages);
  return edited;
}
function providerRejected(ctx: ExtensionContext, id: string | null): boolean {
  return !!ctx.sessionManager
    .getBranch()
    .findLast(
      (e) =>
        e.type === "custom" &&
        e.customType === NOTICE &&
        object(e.data) &&
        e.data["kind"] === "provider-error" &&
        e.data["revision"] === id,
    );
}
function deterministicProviderFailure(
  message: Extract<Message, { role: "assistant" }>,
  ctx: ExtensionContext,
): boolean {
  return (
    isContextOverflow(message, ctx.model?.contextWindow) ||
    (message.stopReason === "error" &&
      /invalid[_ ]request|invalid[_ ]context|unsupported message|invalid image|invalid tool|malformed message/i.test(
        message.errorMessage ?? "",
      ))
  );
}
/** A branch-anchored editable projection; Pi remains the sole conversation owner. */
export function installContext(pi: ExtensionAPI): void {
  let published: Published | undefined;
  let activeSession: string | undefined;
  let attemptedRevision: string | undefined;
  let lastProblem: string | undefined;
  type Checkpoint = { id: string; base: Published; memory: string; commitments: string[] };
  let pendingCheckpoint: Checkpoint | undefined;
  let checkpointTrial: { revision: string; previous: Message[]; checkpoint: string } | undefined;
  function checkpointStatus(id: string, status: string, reason?: string) {
    pi.appendEntry(CHECKPOINT, { id, status, ...(reason ? { reason } : {}) });
  }
  function checkpointBase(ctx: ExtensionContext): Published {
    requireThat(
      !pendingCheckpoint && published && activeSession === ctx.sessionManager.getSessionId(),
      "A reset requires an active published context and no pending checkpoint",
    );
    requireThat(
      !providerRejected(ctx, published.snapshot.baseRevisionId),
      "Repair the provider-rejected context first",
    );
    requireThat(
      readCandidate(contextPath(ctx)) === published.text,
      "Resolve the pending context.json draft before checkpointing",
    );
    return published;
  }
  function checkpointProposal(ctx: ExtensionContext, reset: boolean): { base?: Published; resetProblem?: string } {
    if (!reset) return {};
    try {
      return { base: checkpointBase(ctx) };
    } catch (error) {
      return { resetProblem: error instanceof Error ? error.message : String(error) };
    }
  }
  registerNamedTool(pi, {
    name: "checkpoint",
    label: "Context checkpoint",
    description:
      "Persist your own memory and commitments in native history. By default propose replacing the already-published context prefix with this note at the next request, keeping the completed current tool batch and all newer messages. Set reset:false to record only. Never rewrites native history or executes historical tools.",
    parameters: Type.Object(
      {
        memory: Type.String({ minLength: 1, maxLength: 100000 }),
        commitments: Type.Optional(Type.Array(Type.String({ maxLength: 10000 }), { maxItems: 100 })),
        reset: Type.Optional(Type.Boolean()),
      },
      { additionalProperties: false },
    ),
    async execute(_id, { memory, commitments = [], reset = true }, _signal, _update, ctx) {
      const problem = profileProblem(pi, ctx);
      requireThat(!problem, problem ?? "");
      requireThat(memory.trim(), "Checkpoint memory must not be empty");
      const id = randomUUID();
      const { base, resetProblem } = checkpointProposal(ctx, reset);
      pi.appendEntry(CHECKPOINT, {
        id,
        sessionId: ctx.sessionManager.getSessionId(),
        memory,
        commitments,
        reset,
        status: resetProblem ? "rejected" : base ? "pending" : "recorded",
        reason: resetProblem,
      });
      if (base) pendingCheckpoint = { id, base, memory, commitments };
      const detail = resetProblem
        ? `reset rejected: ${resetProblem}`
        : base
          ? "reset proposed for next request boundary, subject to validation"
          : "context unchanged";
      return { content: [{ type: "text", text: `Checkpoint ${id} recorded; ${detail}.` }], details: undefined };
    },
  });
  const notify = (ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info") => {
    if (ctx.hasUI) ctx.ui.notify(`Apple Pi context: ${text}`, level);
  };
  function record(
    ctx: ExtensionContext,
    text: string,
    kind: "accepted" | "rejected" | "provider-error",
    revision?: string,
  ) {
    pi.appendEntry(NOTICE, { kind, text, revision });
    notify(ctx, text, kind === "accepted" ? "info" : "warning");
  }
  function commit(ctx: ExtensionContext, base: Snapshot, messages: Message[]) {
    const throughLeafId = ctx.sessionManager.getLeafId();
    const data: Revision = { ...base, throughLeafId, messages };
    pi.appendEntry(REVISION, data);
    const revision = latestRevision(ctx.sessionManager.getBranch(), base.sessionId);
    requireThat(
      revision && revision.id === ctx.sessionManager.getLeafId(),
      "Native revision append did not advance branch",
    );
    return revision.id;
  }
  function reset(ctx: ExtensionContext) {
    activeSession = ctx.sessionManager.getSessionId();
    published = undefined;
    attemptedRevision = undefined;
    lastProblem = undefined;
    pendingCheckpoint = undefined;
    checkpointTrial = undefined;
    const path = contextPath(ctx);
    directory(path);
    try {
      readCandidate(path);
      notify(
        ctx,
        "Existing draft will be replaced from the native accepted history on resume/reload; unaccepted edits are not adopted.",
        "warning",
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        notify(ctx, "Existing context file is invalid; it will be replaced from native accepted history.", "warning");
    }
    const branch = ctx.sessionManager.getBranch();
    const revision = latestRevision(branch, ctx.sessionManager.getSessionId());
    const native = convertToLlm(ctx.sessionManager.buildSessionProjection().messages);
    const system = getCurrentSystemMessage(native);
    if (revision && system) {
      const messages = normalized([...revision.data.messages, ...tail(ctx, branch, revision.id)], system);
      validateNativeContext(messages);
      published = publish(path, snapshot(ctx, messages, revision.id));
    }
    notify(ctx, path);
  }
  pi.on("session_start", (_event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    try {
      reset(ctx);
    } catch (error) {
      notify(ctx, String(error), "error");
    }
  });
  function adopt(
    ctx: ExtensionContext,
    path: string,
    published: Published,
    projection: Projection,
    branch: SessionEntry[],
    system: SystemMessage | undefined,
  ) {
    try {
      const edited = editedCandidate(ctx, path, published, projection, branch, system);
      if (!edited) return;
      projection.id = commit(ctx, published.snapshot, edited);
      projection.messages = edited;
      projection.adopted = true;
      attemptedRevision = projection.id;
      record(ctx, `Adopted context edit (${projection.id}).`, "accepted", projection.id);
    } catch (error) {
      // A persistence failure after append is not a validation rejection;
      // never serve a different revision than the branch says was accepted.
      requireThat(
        latestRevision(ctx.sessionManager.getBranch(), ctx.sessionManager.getSessionId())?.id ===
          (projection.id ?? undefined),
        "Context commit failed after native append; reload required",
      );
      record(
        ctx,
        `Rejected context edit: ${error instanceof Error ? error.message : String(error)}`,
        "rejected",
        projection.id ?? undefined,
      );
    }
  }
  function applyCheckpoint(
    ctx: ExtensionContext,
    path: string,
    branch: SessionEntry[],
    projection: Projection,
    system: SystemMessage | undefined,
  ) {
    const checkpoint = pendingCheckpoint;
    if (!checkpoint) return;
    pendingCheckpoint = undefined;
    let edited: Message[];
    try {
      requireThat(
        published === checkpoint.base &&
          projection.id === checkpoint.base.snapshot.baseRevisionId &&
          readCandidate(path) === checkpoint.base.text,
        "Context changed while checkpoint was pending",
      );
      const note: Message = {
        role: "user",
        content: `Agent-authored context checkpoint (${checkpoint.id}):\n${checkpoint.memory}\nCommitments:\n${checkpoint.commitments.map((item) => `- ${item}`).join("\n")}`,
        timestamp: Date.now(),
      };
      edited = normalized(
        [checkpoint.base.snapshot.messages[0]!, note, ...tail(ctx, branch, checkpoint.base.snapshot.baseLeafId)],
        system,
      );
      validateNativeContext(edited, ctx, projection.messages);
    } catch (error) {
      checkpointStatus(checkpoint.id, "rejected", String(error));
      notify(ctx, `Checkpoint reset rejected: ${String(error)}`, "warning");
      return;
    }
    const previous = projection.messages;
    projection.id = commit(ctx, checkpoint.base.snapshot, edited);
    projection.messages = edited;
    projection.adopted = true;
    checkpointTrial = { revision: projection.id, previous, checkpoint: checkpoint.id };
    attemptedRevision = projection.id;
    checkpointStatus(checkpoint.id, "applied");
  }
  function finishProjection(ctx: ExtensionContext, path: string, { id, messages, adopted }: Projection): Message[] {
    requireThat(
      !providerRejected(ctx, id) || adopted,
      "Provider rejected this revision; repair context.json before another request",
    );
    // Keep a well-formed oversized projection repairable out of band. The
    // candidate still must fit before it can be adopted or sent.
    validateNativeContext(messages);
    if (!id) id = commit(ctx, snapshot(ctx, messages, null), messages);
    published = publish(path, snapshot(ctx, messages, id));
    validateNativeContext(messages, ctx);
    return messages;
  }
  function projectRequest(
    ctx: ExtensionContext,
    path: string,
    nativeMessages: Parameters<typeof convertToLlm>[0],
  ): Message[] {
    const branch = ctx.sessionManager.getBranch();
    const native = convertToLlm(nativeMessages);
    const system = getCurrentSystemMessage(native);
    const revision = latestRevision(branch, ctx.sessionManager.getSessionId());
    const projection: Projection = {
      id: revision?.id ?? null,
      messages: revision
        ? normalized([...revision.data.messages, ...tail(ctx, branch, revision.id)], system)
        : normalized(native),
      adopted: false,
    };
    applyCheckpoint(ctx, path, branch, projection, system);
    if (published && !projection.adopted) adopt(ctx, path, published, projection, branch, system);
    if (checkpointTrial && checkpointTrial.revision !== projection.id) {
      checkpointStatus(checkpointTrial.checkpoint, "superseded");
      checkpointTrial = undefined;
    }
    if (checkpointTrial) attemptedRevision = checkpointTrial.revision;
    return finishProjection(ctx, path, projection);
  }
  pi.on("context_with_system", (event, ctx) => {
    const problem = profileProblem(pi, ctx);
    if (problem && !activeSession) return;
    const aborted = () => ({
      messages: [{ role: "system" as const, content: "Apple Pi context unavailable; request aborted.", timestamp: 0 }],
    });
    if (ctx.signal?.aborted) return aborted();
    try {
      requireThat(!problem, problem ?? "");
      if (activeSession !== ctx.sessionManager.getSessionId()) reset(ctx);
      const path = contextPath(ctx);
      const messages = projectRequest(ctx, path, event.messages);
      lastProblem = undefined;
      return { messages };
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error);
      if (problem !== lastProblem) notify(ctx, `${problem}; request aborted.`, "error");
      lastProblem = problem;
      ctx.abort();
      // Upstream catches hook exceptions and may call a provider with an already
      // aborted signal. Never return the obsolete native history on failure.
      return aborted();
    }
  });
  function handleCheckpointOutcome(ctx: ExtensionContext, message: Extract<Message, { role: "assistant" }>): boolean {
    const trial = checkpointTrial;
    if (!trial || trial.revision !== attemptedRevision) return false;
    if (deterministicProviderFailure(message, ctx)) {
      try {
        const branch = ctx.sessionManager.getBranch();
        const messages = normalized([...trial.previous, ...tail(ctx, branch, trial.revision)]);
        validateNativeContext(messages);
        const id = commit(ctx, snapshot(ctx, messages, trial.revision), messages);
        checkpointStatus(trial.checkpoint, "rolled-back");
        published = publish(contextPath(ctx), snapshot(ctx, messages, id));
        checkpointTrial = undefined;
        attemptedRevision = undefined;
        notify(
          ctx,
          "Provider refused the checkpoint reset; previous projection restored without replaying tools.",
          "warning",
        );
        return true;
      } catch (error) {
        notify(ctx, `Checkpoint rollback failed: ${String(error)}`, "error");
      }
    } else if (message.stopReason !== "error") {
      checkpointStatus(trial.checkpoint, "confirmed");
      checkpointTrial = undefined;
    }
    return false;
  }
  pi.on("turn_end", (event, ctx) => {
    if (profileProblem(pi, ctx) || !attemptedRevision || event.message.role !== "assistant") return;
    const message = event.message;
    if (message.stopReason === "aborted") return;
    if (handleCheckpointOutcome(ctx, message)) return;
    // Only deterministic context/protocol failures require repair. Quota, auth,
    // network and generic service errors are not evidence against the edit.
    if (deterministicProviderFailure(message, ctx)) {
      record(
        ctx,
        "Provider refused the edited context; repair context.json before the next request. No tool work will be replayed.",
        "provider-error",
        attemptedRevision,
      );
    }
    if (message.stopReason !== "error" || !isRetryableAssistantError(message)) attemptedRevision = undefined;
  });
  pi.on("agent_settled", (_event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    if (pendingCheckpoint) {
      checkpointStatus(pendingCheckpoint.id, "not-applied");
      pendingCheckpoint = undefined;
    }
    if (!published || lastProblem) return;
    try {
      const path = contextPath(ctx);
      // Preserve a draft written after the preceding request, including drafts
      // written during tool execution. Adopt only at the next request boundary.
      if (readCandidate(path) !== published.text) return;
      const branch = ctx.sessionManager.getBranch();
      const revision = latestRevision(branch, ctx.sessionManager.getSessionId());
      if (!revision) return;
      const native = convertToLlm(ctx.sessionManager.buildSessionProjection().messages);
      const messages = normalized(
        [...revision.data.messages, ...tail(ctx, branch, revision.id)],
        getCurrentSystemMessage(native),
      );
      validateNativeContext(messages);
      published = publish(path, snapshot(ctx, messages, revision.id));
    } catch (error) {
      notify(ctx, `Could not refresh settled context: ${String(error)}`, "warning");
    }
  });
  pi.on("session_before_compact", (_event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    notify(ctx, "Native compaction is disabled; edit context.json instead.", "warning");
    return { cancel: true };
  });
  pi.on("session_before_tree", (_event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    notify(ctx, "Disable Apple Pi before native tree navigation.", "warning");
    return { cancel: true };
  });
  pi.on("session_before_fork", (_event, ctx) => {
    if (profileProblem(pi, ctx)) return;
    notify(ctx, "Disable Apple Pi before native fork/clone.", "warning");
    return { cancel: true };
  });
  pi.on("cache_warming_decision", (_event, ctx) => {
    if (!profileProblem(pi, ctx)) return { action: "stop" };
    return undefined;
  });
  pi.on("session_shutdown", () => {
    published = undefined;
    activeSession = undefined;
    attemptedRevision = undefined;
    pendingCheckpoint = undefined;
    checkpointTrial = undefined;
  });
}
