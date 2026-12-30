import { isDeepStrictEqual } from "node:util";
import { directionSlug } from "./core/direction-path.ts";
import type { DirectionBody, DirectionReason } from "./core/tool-results.d.ts";

export type Portable = { slug: string; body: DirectionBody; retired?: boolean };
type Kind = DirectionBody["kind"];
type Block = { start: number; end: number; item: Portable };

// Only the contents of paired comments belong to Direction. Keep offsets in the
// original string, even for BOMs, mixed line endings and unterminated last lines.
const marker = /^\s*<!--\s*(?:\/\s*)?direction\b/i;
const conflict = /^(?:<{7}|>{7}|\|{7})(?:\s|$)/;
const reserved = /^\s*(?:#{1,6}(?:\s|$)|<!--|\*\*[^*]+(?::\*\*|\*\*:))/;
const sections = {
  example: "What this rules out",
  test: "Test",
  threshold: "Threshold",
  metric: "Metric",
  baseline: "Baseline",
  target: "Target",
  milestone: "Milestone",
  guardrail: "Guardrail",
  method: "Method",
  result: "Result",
  guardrailResult: "Guardrail result",
};
const suffixes = {
  next: "Next step",
  why: "Why",
  revisit: "Reconsider when",
};
const labels = new Map(Object.entries({ ...sections, ...suffixes }).map(([key, label]) => [label, key]));
const heading = (kind: Kind) => (kind === "inquiry" ? "#" : "##");

function fence(line: string, open: string) {
  const match = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
  if (!match) return open;
  const run = match[1]!;
  if (open) return run.startsWith(open) && !match[2]!.trim() ? "" : open;
  return run.startsWith("`") && match[2]!.includes("`") ? "" : run;
}
function* markers(text: string) {
  let inside = false;
  let code = "";
  let offset = text.startsWith("\uFEFF") ? 1 : 0;
  for (const raw of text.slice(offset).split("\n")) {
    const start = offset;
    offset += raw.length + 1;
    const line = raw.replace(/\r$/, "");
    if (!inside) code = fence(line, code);
    if (code) continue;
    if (conflict.test(line)) throw Error("Resolve Git conflicts before editing Direction.");
    if (!marker.test(line)) continue;
    yield { line, start, offset };
    inside = !inside;
  }
}
function readSlug(line: string) {
  const slug = /^<!-- direction:(\S+) -->\s*$/.exec(line)?.[1];
  if (!slug || !directionSlug.test(slug)) throw Error("Expected <!-- direction:slug --> on its own line.");
  return slug;
}
function blocks(text: string, kind: Kind) {
  const result: Block[] = [];
  const slugs = new Set<string>();
  let open: { slug: string; start: number; content: number } | undefined;
  for (const { line, start, offset } of markers(text)) {
    if (open) {
      if (line.trimEnd() !== "<!-- /direction -->") throw Error(`Expected <!-- /direction --> after ${open.slug}.`);
      const item = readBlock(open.slug, text.slice(open.content, start), kind);
      result.push({ start: open.start, end: start + line.length, item });
      open = undefined;
    } else {
      const slug = readSlug(line);
      if (slugs.has(slug)) throw Error(`Duplicate Direction slug: ${slug}.`);
      slugs.add(slug);
      open = { slug, start, content: offset };
    }
  }
  if (open) throw Error(`Missing <!-- /direction --> after ${open.slug}.`);
  if (kind === "inquiry" && result.length > 1) throw Error("Keep one inquiry per research file.");
  return result;
}

// Literal Markdown needs no quoting except at structural boundaries. Retain
// even leading/trailing blank lines of native values without confusing them
// with the author's spacing between sections.
function escaped(line: string) {
  return !line.trim() || line.startsWith("\\") || reserved.test(line) || conflict.test(line);
}
function encode(value: string) {
  return value
    .replaceAll("&#", "&#38;#")
    .replaceAll("\r", "&#13;")
    .split("\n")
    .map((line, i, lines) => {
      if (i > 0 && i < lines.length - 1 && !line.trim()) return line;
      return escaped(line) ? `\\${line}` : line;
    })
    .join("\n");
}
function content(lines: string[], key: string) {
  const start = lines.findIndex((line) => line.trim());
  const end = lines.findLastIndex((line) => line.trim());
  if (start < 0) throw Error(`Missing ${key}.`);
  return lines
    .slice(start, end + 1)
    .map((line) => (line.startsWith("\\") && escaped(line.slice(1)) ? line.slice(1) : line))
    .join("\n")
    .replace(/&#(13|38);/g, (_, code) => (code === "13" ? "\r" : "&"));
}
function* fields(lines: string[], level: string) {
  let key = "statement";
  let value: string[] = [];
  for (const line of lines) {
    if (!reserved.test(line)) {
      if (key) value.push(line);
      else if (line.trim()) throw Error("Unexpected text after a single-line label.");
      continue;
    }
    if (key) yield [key, content(value, key)] as const;
    const label = /^\*\*(Priority|Parent|Status|Source|Verdict):\*\*\s+(.+)$/.exec(line.trimEnd());
    if (label) {
      yield [label[1]!.toLowerCase(), label[2]!] as const;
      key = "";
    } else {
      const name = line.startsWith(level) && labels.get(line.slice(level.length).trimEnd());
      if (!name) throw Error(`Unknown heading or label: ${line.slice(0, 100)}.`);
      key = name;
      value = [];
    }
  }
  if (key) yield [key, content(value, key)] as const;
}
function reason(reasons: DirectionReason[], key: string, value: string, previous: string) {
  if (key === "source" && !["revisit", "source"].includes(previous))
    throw Error("Place Source lines immediately after Reconsider when.");
  const last = reasons.at(-1);
  if (key === "why") reasons.push({ why: value, revisit: "" });
  else if (key === "revisit" && last && !last.revisit) last.revisit = value;
  else if (key === "source" && last) (last.refs ??= []).push(value);
  else throw Error("Pair each Why with Reconsider when, then optional Source lines.");
}
function readBlock(slug: string, text: string, kind: Kind): Portable {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => line.trim());
  const prefix = `${heading(kind)} `;
  const first = lines[index];
  if (!first?.startsWith(prefix) || !first.slice(prefix.length).trim())
    throw Error(`Expected ${prefix}Title for ${slug}.`);
  const reasons: DirectionReason[] = [];
  const body = { kind, title: first.slice(prefix.length), reasons } as DirectionBody;
  const item = { slug, body };
  let previous = "";
  for (const [key, value] of fields(lines.slice(index + 1), `#${prefix}`)) {
    if (["why", "revisit", "source"].includes(key)) reason(reasons, key, value, previous);
    else assign(item, key, value);
    previous = key;
  }
  if (!reasons.length || reasons.some((r) => !r.revisit)) throw Error(`Include Why and Reconsider when for ${slug}.`);
  return item;
}
function assign(item: Portable, key: string, value: string) {
  const { body } = item;
  if (Object.hasOwn(body, key)) throw Error(`Duplicate ${key} for ${item.slug}.`);
  if (key === "status") {
    if (item.retired || body.kind === "inquiry" || value !== "retired") throw Error(`Invalid Status for ${item.slug}.`);
    item.retired = true;
  } else if (key === "priority") {
    if (!/^[1-9]\d{0,2}$/.test(value)) throw Error("Priority must be 1–999.");
    body.priority = Number(value);
  } else Object.assign(body, { [key]: value });
}

export function parseMarkdown(text: string, kind: Kind): Portable[] {
  return blocks(text, kind).map((block) => block.item);
}

function render({ slug, body, retired }: Portable) {
  const level = heading(body.kind);
  const parts = [`${level} ${body.title}`, encode(body.statement)];
  const section = (title: string, value: string) => parts.push(`${level}# ${title}\n\n${encode(value)}`);
  if (body.priority) parts.push(`**Priority:** ${body.priority}`);
  if (retired) parts.push("**Status:** retired");
  if (body.parent) parts.push(`**Parent:** ${body.parent}`);
  for (const key of Object.keys(sections) as (keyof typeof sections)[]) {
    if (body[key]) section(sections[key], body[key]);
  }
  if (body.verdict) parts.push(`**Verdict:** ${body.verdict}`);
  if (body.next) section(suffixes.next, body.next);
  for (const { why, revisit, refs = [] } of body.reasons) {
    section(suffixes.why, why);
    section(suffixes.revisit, revisit);
    parts.push(...refs.map((ref) => `**Source:** ${ref}`));
  }
  return `<!-- direction:${slug} -->\n${parts.join("\n\n")}\n<!-- /direction -->`;
}

function normalize({ slug, body, retired }: Portable): Portable {
  const reasons = body.reasons.map((r) => (r.refs?.length === 0 ? { why: r.why, revisit: r.revisit } : r));
  return { slug, body: { ...body, reasons }, ...(retired && { retired }) };
}
function append(output: string, kind: Kind, eol: string, blocks: string[]) {
  if (!blocks.length) return output;
  if (!output && kind !== "inquiry") output = kind === "goal" ? "# Goals" : "# Principles";
  if (output && !output.endsWith(eol + eol)) output += output.endsWith("\n") ? eol : eol + eol;
  return output + blocks.join(eol + eol) + eol;
}

// Upsert, never delete. Parse back the complete result before handing it to
// the filesystem layer: even an unclosed example fence can swallow an append.
export function writeMarkdown(text: string, kind: Kind, items: Portable[]): string {
  const edits = new Map(items.map((item) => [item.slug, normalize(item)]));
  if (edits.size !== items.length) throw Error("Duplicate Direction edit.");
  const eol = /\r?\n/.exec(text)?.[0] ?? "\n";
  const format = (item: Portable) => render(item).replaceAll("\n", eol);
  const expected: Portable[] = [];
  let output = "";
  let offset = 0;
  for (const { start, end, item } of blocks(text, kind)) {
    const next = edits.get(item.slug) ?? item;
    edits.delete(item.slug);
    expected.push(next);
    if (isDeepStrictEqual(next, item)) continue;
    output += text.slice(offset, start) + format(next);
    offset = end;
  }
  output += text.slice(offset);
  if (!offset && !edits.size) return text;
  expected.push(...edits.values());
  output = append(output, kind, eol, [...edits.values()].map(format));
  if (!isDeepStrictEqual(parseMarkdown(output, kind), expected))
    throw Error("Cannot represent these Direction edits losslessly in Markdown.");
  return output;
}
