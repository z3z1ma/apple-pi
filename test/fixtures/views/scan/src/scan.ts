// Scans a source buffer into string and word tokens for the fixture runner.
import { type Token, token } from "./tokens.ts";

export type Scan = { tokens: Token[]; end: number };

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const NEWLINE = 0x0a;

export function scan(buf: Uint8Array): Scan {
  const tokens: Token[] = [];
  let at = 0;
  while (at < buf.length) {
    const byte = buf[at];
    if (byte === QUOTE) {
      const end = scanString(buf, at + 1);
      tokens.push(token("string", at, Math.min(end + 1, buf.length)));
      at = end + 1;
      continue;
    }
    if (byte === NEWLINE) {
      at++;
      continue;
    }
    const end = scanWord(buf, at);
    tokens.push(token("word", at, end));
    at = end;
  }
  return { tokens, end: at };
}

function scanWord(buf: Uint8Array, from: number): number {
  let at = from;
  while (at < buf.length && buf[at] !== QUOTE && buf[at] !== NEWLINE) at++;
  return at;
}

// Returns the index of the closing quote, or buf.length when the input ends first.
function scanString(buf: Uint8Array, from: number): number {
  let at = from;
  while (at < buf.length) {
    if (buf[at] === BACKSLASH) {
      at = Math.min(at + 2, buf.length);
      continue;
    }
    if (buf[at] === QUOTE) return at;
    at++;
  }
  return buf.length;
}

export function describe(scan: Scan): string {
  return scan.tokens.map((t) => `${t.kind}@${t.start}-${t.end}`).join(" ");
}
