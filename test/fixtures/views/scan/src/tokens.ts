export type Kind = "string" | "word";

// end is exclusive: the byte after the token.
export type Token = { kind: Kind; start: number; end: number };

export function token(kind: Kind, start: number, end: number): Token {
  return { kind, start, end };
}
