import type { StoredEntry } from "./api.ts";

function publicDelivery({ entry, source }: StoredEntry) {
  if (entry.type !== "custom_message") return false;
  if (source !== "human" && source !== "peer") return false;
  if (entry.customType !== "human" && entry.customType !== "peer") return false;
  const { content } = entry;
  if (typeof content === "string") return Boolean(content);
  return content[0]?.type === "text" && Boolean(content[0].text);
}

// Match the public transcript projection. Sequence numbers are stable across
// hosts, but setup, host notes and reasoning-only messages have no public row.
export function publicSight(stored: StoredEntry) {
  const { entry, seq } = stored;
  if (entry.type !== "message") return publicDelivery(stored) ? seq : undefined;
  const { message } = entry;
  if (message.role === "assistant" && message.content.some((b) => b.type === "text" || b.type === "toolCall"))
    return seq;
  if (message.role === "toolResult" && message.content.some((b) => b.type === "text")) return seq;
  return;
}
