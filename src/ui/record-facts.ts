import type { StoredEntry } from "./api.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
export const blocksText = (content: unknown) =>
  typeof content === "string"
    ? content
    : (content as any[])
        .map((block) =>
          block.type === "text" ? block.text : block.type === "image" ? `[image, ${block.mimeType}]` : text(block),
        )
        .join("\n\n");

export const streamingText = (event: AgentSessionEvent | null | undefined) =>
  event?.type === "message_update"
    ? ((event.message as any).content as any[])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n\n")
    : "";

export const FEW = 3;

// A sent message ends with the exact references the human attached, one per line under "References:".
export function splitRefs(text: string) {
  const block = /(?:^|\n\n)References:\n((?:- \S+(?:\n|$))+)$/.exec(text);
  if (!block) return { words: text, refs: [] as string[] };
  return {
    words: text.slice(0, block.index).trimEnd(),
    refs: block[1]
      .trim()
      .split("\n")
      .map((line) => line.slice(2)),
  };
}

type Item = { entries: StoredEntry[] };
export const assistantOf = (item: Item) => {
  const { entry } = item.entries[0];
  return entry.type === "message" && (entry.message as any).role === "assistant" ? (entry.message as any) : null;
};
export const callsOf = (message: any): any[] =>
  Array.isArray(message?.content) ? message.content.filter((block: any) => block.type === "toolCall") : [];
export const wordsOf = (message: any): string =>
  typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content)
      ? message.content
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("\n\n")
          .trim()
      : "";
export const headText = (item: Item) => {
  const { entry } = item.entries[0];
  const value =
    entry.type === "custom_message"
      ? blocksText(entry.content)
      : entry.type === "message"
        ? blocksText((entry.message as any).content)
        : "";
  return value.replace(/^From: [^\n]*\n\n/, "");
};

// An entry as the record prints it on one line: its words, then what it ran or called.
export function entryLine(stored: StoredEntry) {
  const item = { entries: [stored] };
  const message = assistantOf(item);
  const calls = callsOf(message).map((call) =>
    call.name === "bash" ? `Ran ${call.arguments?.command ?? ""}` : `Called ${call.name}`,
  );
  return [splitRefs(message ? wordsOf(message) : headText(item)).words, ...calls]
    .filter(Boolean)
    .join(" · ")
    .replace(/\s+/g, " ")
    .trim();
}
