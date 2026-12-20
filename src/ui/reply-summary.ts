// The list is text only. Keep link labels, not destinations, fenced source or
// Markdown controls. Never mount authored components until the reader asks.
export function summary(text: string) {
  const excerpt = text.slice(0, 480).split(/```|~~~/, 1)[0]!;
  const plain = excerpt
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*(?:\)|$)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/\*\*|`|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (excerpt.length < 480 || text.length <= 480 || !plain) return plain;
  return `${plain.replace(/\s+\S*$/, "")}…`;
}
