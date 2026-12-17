// The list is text only. Keep link labels, not destinations, fenced source or
// Markdown controls. Never mount authored components until the reader asks.
export function summary(text: string) {
  return text
    .slice(0, 480)
    .split(/```|~~~/, 1)[0]!
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*(?:\)|$)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/\*\*|`|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
