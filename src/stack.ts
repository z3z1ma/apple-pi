import type { Message, ToolCall } from "@earendil-works/pi-ai";
import {
  convertToLlm,
  estimateTokens,
  sessionEntryToContextMessages,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";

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

const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function blockError(block: unknown, allowed: string[]) {
  if (!isObject(block) || !allowed.includes(block.type))
    return `content blocks must have a type among ${allowed.join(", ")}`;
  switch (block.type) {
    case "text":
      return typeof block.text !== "string" ? "a text block needs a string text" : undefined;
    case "thinking":
      return typeof block.thinking !== "string" ? "a thinking block needs a string thinking" : undefined;
    case "image":
      return imageError(block);
    case "toolCall":
      return toolCallError(block);
    default:
      return undefined;
  }
}

function imageError(block: Record<string, any>) {
  if (typeof block.data !== "string" || typeof block.mimeType !== "string")
    return "an image block needs string data and mimeType";
  return undefined;
}

function toolCallError(block: Record<string, any>) {
  if (typeof block.id !== "string" || typeof block.name !== "string" || !isObject(block.arguments))
    return "a toolCall block needs a string id and name and an arguments object";
  return undefined;
}

function contentError(role: string, content: unknown, allowed: string[], callIds: Set<string>) {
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
  const allowed = isObject(message) && Object.hasOwn(blockTypes, message.role) ? blockTypes[message.role] : undefined;
  if (!allowed || !isObject(message)) return `role must be one of ${Object.keys(blockTypes).join(", ")}`;
  const { role, content } = message;
  const error = contentError(role, content, allowed, callIds);
  if (error) return error;
  if (role === "toolResult" && !callIds.has(message.toolCallId))
    return "a toolResult must answer a toolCall earlier in the stack";
  return undefined;
}

// Returns why the stack cannot be sent, or undefined when it can.
export function stackError(stack: unknown, contextWindow: number) {
  if (!Array.isArray(stack)) return "context.json must hold a JSON array of messages";
  if (stack[0]?.role !== "system")
    return "the first message must be the system message that declares the prompt and tools";
  const callIds = new Set<string>();
  for (const [index, message] of stack.entries()) {
    const error = messageError(message, callIds);
    if (error) return `message ${index}: ${error}`;
  }
  const tokens = stack.reduce((sum: number, message: Message) => sum + estimateTokens(message), 0);
  if (tokens > contextWindow)
    return `the stack is about ${tokens} tokens, over the model's context window of ${contextWindow}`;
  return undefined;
}
