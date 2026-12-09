import type { Message, ToolCall } from "@earendil-works/pi-ai";
import { convertToLlm, sessionEntryToContextMessages, type SessionEntry } from "@earendil-works/pi-coding-agent";
import {
  estimateStackTokens,
  hasImageFields,
  hasLeadingSystem,
  hasText,
  hasThinking,
  hasToolCallFields,
  isObject,
} from "./stack-validation.ts";

export const entryMessages = (entry: SessionEntry): Message[] => convertToLlm(sessionEntryToContextMessages(entry));

// The calls of the last assistant message after the cut that have no result.
export function unansweredCalls(entries: SessionEntry[], cut: number) {
  const own = entries.slice(cut + 1);
  const index = own.findLastIndex((entry) => entry.type === "message" && entry.message.role === "assistant");
  if (index < 0) return [];
  const answered = new Set(
    own
      .slice(index)
      .flatMap((entry) =>
        entry.type === "message" && entry.message.role === "toolResult" ? [entry.message.toolCallId] : [],
      ),
  );
  const assistant = own[index] as SessionEntry & { message: { content: { type: string }[]; stopReason: string } };
  // Pi runs no call of an aborted or failed response, and providers never receive that response.
  if (assistant.message.stopReason === "aborted" || assistant.message.stopReason === "error") return [];
  return assistant.message.content.filter(
    (block): block is ToolCall => block.type === "toolCall" && !answered.has((block as ToolCall).id),
  );
}

const blockTypes: Record<string, string[]> = {
  system: ["text"],
  user: ["text", "image"],
  assistant: ["text", "thinking", "toolCall"],
  toolResult: ["text", "image"],
};

function allowedBlock(block: unknown, allowed: string[]): block is Record<string, unknown> {
  return isObject(block) && typeof block["type"] === "string" && allowed.includes(block["type"]);
}

function blockError(block: unknown, allowed: string[]) {
  if (!allowedBlock(block, allowed)) return `content blocks must have a type among ${allowed.join(", ")}`;
  switch (block["type"]) {
    case "text":
      return !hasText(block) ? "a text block needs a string text" : undefined;
    case "thinking":
      return !hasThinking(block) ? "a thinking block needs a string thinking" : undefined;
    case "image":
      return !hasImageFields(block) ? "an image block needs string data and mimeType" : undefined;
    case "toolCall":
      return !hasToolCallFields(block)
        ? "a toolCall block needs a string id and name and an arguments object"
        : undefined;
    default:
      return undefined;
  }
}

function contentError(role: unknown, content: unknown, allowed: string[], callIds: Set<string>) {
  if (typeof content === "string") {
    if (role === "assistant" || role === "toolResult") return `${role} content must be an array of blocks`;
  } else if (Array.isArray(content)) {
    for (const block of content) {
      const error = blockError(block, allowed);
      if (error) return error;
      if (block.type === "toolCall") callIds.add(block.id);
    }
  } else return "content must be a string or an array of blocks";
  return undefined;
}

function messageError(message: unknown, callIds: Set<string>) {
  if (!isObject(message)) return `role must be one of ${Object.keys(blockTypes).join(", ")}`;
  const { role, content } = message;
  const allowed = Object.hasOwn(blockTypes, role as string) ? blockTypes[role as string] : undefined;
  if (!allowed) return `role must be one of ${Object.keys(blockTypes).join(", ")}`;
  const error = contentError(role, content, allowed, callIds);
  if (error) return error;
  if (role === "toolResult" && !callIds.has(message["toolCallId"] as string))
    return "a toolResult must answer a toolCall earlier in the stack";
  return undefined;
}

// Returns why the stack cannot be sent, or undefined when it can.
export function stackError(stack: unknown, contextWindow: number) {
  if (!Array.isArray(stack)) return "context.json must hold a JSON array of messages";
  if (!hasLeadingSystem(stack))
    return "the first message must be the system message that declares the prompt and tools";
  const callIds = new Set<string>();
  for (const [index, message] of stack.entries()) {
    const error = messageError(message, callIds);
    if (error) return `message ${index}: ${error}`;
  }
  const tokens = estimateStackTokens(stack);
  if (tokens > contextWindow)
    return `the stack is about ${tokens} tokens, over the model's context window of ${contextWindow}`;
  return undefined;
}
