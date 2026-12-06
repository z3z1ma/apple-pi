import type { Message } from "@earendil-works/pi-ai";
import { convertToLlm, estimateTokens, sessionEntryToContextMessages, type SessionEntry } from "@earendil-works/pi-coding-agent";

export const entryMessages = (entry: SessionEntry): Message[] => convertToLlm(sessionEntryToContextMessages(entry));

const blockTypes: Record<string, string[]> = {
  system: ["text"],
  user: ["text", "image"],
  assistant: ["text", "thinking", "toolCall"],
  toolResult: ["text", "image"],
};

const isObject = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);

function blockError(block: unknown, allowed: string[]) {
  if (!isObject(block) || !allowed.includes(block.type)) return `content blocks must have a type among ${allowed.join(", ")}`;
  if (block.type === "text" && typeof block.text !== "string") return "a text block needs a string text";
  if (block.type === "thinking" && typeof block.thinking !== "string") return "a thinking block needs a string thinking";
  if (block.type === "image" && (typeof block.data !== "string" || typeof block.mimeType !== "string"))
    return "an image block needs string data and mimeType";
  if (block.type === "toolCall" && (typeof block.id !== "string" || typeof block.name !== "string" || !isObject(block.arguments)))
    return "a toolCall block needs a string id and name and an arguments object";
}

function messageError(message: unknown, callIds: Set<string>) {
  if (!isObject(message) || !(message.role in blockTypes)) return `role must be one of ${Object.keys(blockTypes).join(", ")}`;
  const { role, content } = message;
  if (typeof content === "string") {
    if (role === "assistant" || role === "toolResult") return `${role} content must be an array of blocks`;
  } else if (Array.isArray(content)) {
    for (const block of content) {
      const error = blockError(block, blockTypes[role]);
      if (error) return error;
      if (block.type === "toolCall") callIds.add(block.id);
    }
  } else return "content must be a string or an array of blocks";
  if (role === "toolResult" && !callIds.has(message.toolCallId)) return "a toolResult must answer a toolCall earlier in the stack";
}

// Returns why the stack cannot be sent, or undefined when it can.
export function stackError(stack: unknown, contextWindow: number) {
  if (!Array.isArray(stack)) return "context.json must hold a JSON array of messages";
  if (stack[0]?.role !== "system") return "the first message must be the system message that declares the prompt and tools";
  const callIds = new Set<string>();
  for (const [index, message] of stack.entries()) {
    const error = messageError(message, callIds);
    if (error) return `message ${index}: ${error}`;
  }
  const tokens = stack.reduce((sum: number, message: Message) => sum + estimateTokens(message), 0);
  if (tokens > contextWindow) return `the stack is about ${tokens} tokens, over the model's context window of ${contextWindow}`;
}
