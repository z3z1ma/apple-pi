import { estimateTokens } from "@earendil-works/pi-coding-agent";

// Common field shapes only. Host edits and native projections intentionally
// have different policies for metadata, tool batches, and message provenance.
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const hasLeadingSystem = (messages: unknown[]): boolean =>
  isObject(messages[0]) && messages[0]["role"] === "system";

export const hasText = (block: Record<string, unknown>): block is Record<string, unknown> & { text: string } =>
  typeof block["text"] === "string";
export const hasThinking = (block: Record<string, unknown>): block is Record<string, unknown> & { thinking: string } =>
  typeof block["thinking"] === "string";
export const hasImageFields = (
  block: Record<string, unknown>,
): block is Record<string, unknown> & { data: string; mimeType: string } =>
  typeof block["data"] === "string" && typeof block["mimeType"] === "string";
export const hasToolCallFields = (
  block: Record<string, unknown>,
): block is Record<string, unknown> & { id: string; name: string; arguments: Record<string, unknown> } =>
  typeof block["id"] === "string" && typeof block["name"] === "string" && isObject(block["arguments"]);

export const estimateStackTokens = (messages: readonly Parameters<typeof estimateTokens>[0][]): number =>
  messages.reduce((sum, message) => sum + estimateTokens(message), 0);
