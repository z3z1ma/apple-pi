import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { RE2JS } from "re2js";

function text(value: SQLOutputValue) {
  if (value instanceof Uint8Array) throw new Error("Cast blobs to TEXT before applying a regex");
  return String(value);
}

// Bound expansion while building the result, even for empty matches and repeated captures.
function replace(pattern: RE2JS, input: string, replacement: string) {
  const match = pattern.matcher(input);
  let output = "";
  let offset = 0;
  const append = (part: string) => {
    if (output.length + part.length > 8 * 1024 * 1024) throw new Error("regexp_replace result exceeds 8 Mi characters");
    output += part;
  };
  const parts = replacement.split(/(\$(?:\$|[0-9]+))/);
  while (match.find()) {
    append(input.slice(offset, match.start()));
    for (const [i, part] of parts.entries()) {
      if (i % 2 === 0) append(part);
      else append(part === "$$" ? "$" : (match.group(Number(part.slice(1))) ?? ""));
    }
    offset = match.end();
  }
  append(input.slice(offset));
  return output;
}

export function registerRegex(db: DatabaseSync) {
  // Constant SQL patterns recur for every row. Never retain an unbounded set of user expressions.
  let last: RE2JS | undefined;
  const compile = (value: SQLOutputValue) => {
    const source = text(value);
    if (source.length > 4096) throw new Error("Regex pattern exceeds 4096 characters");
    if (last?.pattern() !== source) last = RE2JS.compile(source);
    return last;
  };
  const options = { deterministic: true, directOnly: true };
  // SQLite reverses the operands of `input REGEXP pattern` when calling the function.
  db.function("regexp", options, (pattern, input) =>
    pattern === null || input === null ? null : Number(compile(pattern).test(text(input))),
  );
  const extract = (input: SQLOutputValue, pattern: SQLOutputValue, group: SQLOutputValue) => {
    if (input === null || pattern === null || group === null) return null;
    const re = compile(pattern);
    if (typeof group !== "number" || !Number.isInteger(group) || group < 0 || group > re.groupCount())
      throw new Error("Invalid regexp_extract capture group");
    const match = re.matcher(text(input));
    return match.find() ? match.group(group) : null;
  };
  db.function("regexp_extract", options, (input, pattern) => extract(input, pattern, 0));
  db.function("regexp_extract", options, extract);
  db.function("regexp_replace", options, (input, pattern, replacement) =>
    input === null || pattern === null || replacement === null
      ? null
      : replace(compile(pattern), text(input), text(replacement)),
  );
}
