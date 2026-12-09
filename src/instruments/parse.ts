// How a view's data source reads text: the formats an author names with "as". Pure, so the host and the page share it.

export const formats = ["text", "lines", "json", "jsonl", "csv", "markdown"] as const;
export type Format = (typeof formats)[number];

const lineError = (line: number, message: string) => new Error(`line ${line}: ${message}`);

export function parse(text: string, as: Format): unknown {
  if (as === "text") return text;
  if (as === "json") return JSON.parse(text);
  const lines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  if (as === "lines") return text ? lines : [];
  if (as === "jsonl")
    return lines.flatMap((line, i) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line)];
      } catch (error) {
        throw lineError(i + 1, (error as Error).message);
      }
    });
  if (as === "csv") return csv(text);
  return markdown(lines);
}

// A path's format when the author names none: JSON for .json, otherwise text.
export const formatOf = (path: string, as?: Format): Format => as ?? (path.endsWith(".json") ? "json" : "text");

// RFC 4180: fields separated by commas, a quoted field may hold commas, newlines and "" for a quote. The first record
// names the fields; each later record is an object of them. A blank line is skipped.
function csv(text: string) {
  const records: { line: number; fields: string[] }[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const endField = () => (fields.push(field), (field = ""));
  const endRecord = () => {
    endField();
    if (fields.length > 1 || fields[0] !== "") records.push({ line: start, fields });
    fields = [];
    start = line;
  };
  const quotedCharacter = (c: string, next: string) => {
    if (c === '"' && next === '"') {
      field += '"';
      return 2;
    }
    if (c === '"') quoted = false;
    else {
      field += c;
      if (c === "\n") line++;
    }
    return 1;
  };
  const plainCharacter = (c: string, next: string) => {
    if (c === '"' && field === "") quoted = true;
    else if (c === ",") endField();
    else if (c === "\n" || (c === "\r" && next === "\n")) {
      line++;
      endRecord();
      return c === "\r" ? 2 : 1;
    } else field += c;
    return 1;
  };
  for (let i = 0; i < text.length;) {
    const c = text.charAt(i);
    const next = text.charAt(i + 1);
    i += quoted ? quotedCharacter(c, next) : plainCharacter(c, next);
  }
  if (quoted) throw lineError(start, "a quoted field is not closed");
  if (field !== "" || fields.length) endRecord();
  const [header, ...rows] = records;
  if (!header) return [];
  return rows.map(({ line, fields }) => {
    if (fields.length !== header.fields.length)
      throw lineError(line, `${fields.length} fields; the header has ${header.fields.length}`);
    return Object.fromEntries(header.fields.map((name, i) => [name, fields[i]]));
  });
}

// A front matter value: a number, true or false, a quoted string, or else the text as written.
function scalar(text: string): string | number | boolean {
  const quoted = /^"(.*)"$|^'(.*)'$/.exec(text);
  if (quoted) return quoted[1] ?? quoted[2] ?? "";
  if (text === "true" || text === "false") return text === "true";
  return text !== "" && Number.isFinite(Number(text)) ? Number(text) : text;
}

function frontValue(value: string) {
  const flow = /^\[(.*)\]$/.exec(value)?.[1];
  if (flow !== undefined) return flow.trim() ? flow.split(",").map((v) => scalar(v.trim())) : [];
  return value ? scalar(value) : [];
}

// Front matter: between a first line "---" and the next "---", lines "key: value", "key: [a, b]", or "key:" followed
// by "  - item" lines; blank lines and "# comment" lines are skipped. Anything else is an error that names its line.
function frontMatter(lines: string[]) {
  if (lines[0] !== "---") return { meta: {}, end: 0 };
  const close = lines.indexOf("---", 1);
  if (close < 0) throw lineError(1, 'front matter opened with "---" is not closed by a line "---"');
  return { meta: frontFields(lines.slice(1, close)), end: close + 1 };
}

function frontPair(line: string, number: number): [string, string] {
  const pair = /^([\w.-]+):(?:\s+(.*?))?\s*$/.exec(line);
  if (!pair)
    throw lineError(number, `${JSON.stringify(line)} is not "key: value", "key: [a, b]" or "- item" under "key:"`);
  return [pair[1] ?? "", pair[2] ?? ""];
}

function frontFields(lines: string[]) {
  const meta: Record<string, unknown> = {};
  let list: unknown[] | null = null;
  for (const [i, line] of lines.entries()) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s+-\s+(.*?)\s*$/.exec(line);
    if (item && list) {
      list.push(scalar(item[1] ?? ""));
      continue;
    }
    const [key, value] = frontPair(line, i + 2);
    list = value ? null : [];
    meta[key] = list ?? frontValue(value);
  }
  return meta;
}

type Heading = { level: number; heading: string; line: number };

function nextFence(fence: string, line: string): string {
  const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  if (!marker) return fence;
  if (!fence) return marker;
  return marker[0] === fence[0] && marker.length >= fence.length ? "" : fence;
}

function markdownHeadings(lines: string[], bodyStart: number): Heading[] {
  const headings: Heading[] = [];
  let fence = "";
  for (const [i, line] of lines.entries()) {
    if (i < bodyStart) continue;
    fence = nextFence(fence, line);
    if (fence) continue;
    const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading) headings.push({ level: (heading[1] ?? "").length, heading: heading[2] ?? "", line: i + 1 });
  }
  return headings;
}

// Markdown as front matter fields, the body after them, and each ATX heading (outside fenced code) as a section: its
// level, heading, 1-based source line, the last line before the next heading of the same or a higher level (blank lines
// at its end left out), and its text below the heading.
function markdown(lines: string[]) {
  const { meta, end: bodyStart } = frontMatter(lines);
  const headings = markdownHeadings(lines, bodyStart);
  // Each heading level has at most one nearest later heading. Looking backwards finds section ends in linear time.
  const next = Array<number>(6).fill(lines.length + 1);
  const sections = headings
    .toReversed()
    .map((h) => {
      let end = Math.min(...next.slice(0, h.level)) - 1;
      next[h.level - 1] = h.line;
      while (end > h.line && !lines[end - 1]?.trim()) end--;
      return { ...h, end, text: lines.slice(h.line, end).join("\n").trim() };
    })
    .reverse();
  return { meta, body: lines.slice(bodyStart).join("\n"), sections };
}

// The directory a glob is read under: its leading path segments that hold no *, ?, [ or {; deep when the rest is more
// than one segment or holds **.
export function globBase(pattern: string) {
  const segments = pattern.split("/");
  const first = segments.findIndex((segment) => /[*?[{]/.test(segment));
  const at = first < 0 ? segments.length - 1 : first;
  const rest = segments.slice(at);
  return {
    base: segments.slice(0, at).join("/") || (pattern.startsWith("/") ? "/" : "."),
    deep: rest.length > 1 || rest.some((s) => s.includes("**")),
  };
}
