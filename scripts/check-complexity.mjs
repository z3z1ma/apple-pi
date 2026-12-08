import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseSync } from "oxc-parser";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const baselinePath = "scripts/complexity-baseline.json";
const args = ["--config", ".oxlint-complexity.json", "--disable-nested-config"];
const paths = ["src", "extensions", "test", "scripts", "bin", "examples"];
const lint = (flags) =>
  execFileSync("node_modules/.bin/oxlint", [...args, ...flags, ...paths], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

function diagnostics() {
  try {
    return JSON.parse(lint(["--format", "json"])).diagnostics;
  } catch (error) {
    if (error.status !== 1 || !error.stdout) throw error;
    const result = JSON.parse(error.stdout).diagnostics;
    if (!result.length) throw error;
    return result;
  }
}

function nodeName(node) {
  return node?.name ?? node?.value ?? node?.property?.name;
}

function callName(parent, node) {
  const callee = nodeName(parent.callee) ?? "call";
  const description = typeof parent.arguments[0]?.value === "string" ? `:${parent.arguments[0].value}` : "";
  return `${callee}${description}[${parent.arguments.indexOf(node)}]`;
}

function functionName(node, parent) {
  if (node.id?.name) return node.id.name;
  if (parent?.type === "VariableDeclarator") return nodeName(parent.id);
  if (["Property", "MethodDefinition"].includes(parent?.type)) return nodeName(parent.key);
  if (parent?.type === "CallExpression") return callName(parent, node);
  return "anonymous";
}

const functionTypes = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "StaticBlock"]);
const classTypes = new Set(["ClassDeclaration", "ClassExpression"]);

function children(node) {
  return Object.values(node)
    .flat()
    .filter((child) => child && typeof child === "object");
}

function functionStart(node, parent) {
  return parent?.type === "MethodDefinition" ? parent.start : node.start;
}

function scopedName(scope, name, occurrences) {
  const path = `${scope}/${name ?? "anonymous"}`;
  const occurrence = (occurrences.get(path) ?? 0) + 1;
  occurrences.set(path, occurrence);
  return `${path}#${occurrence}`;
}

function functions(program) {
  const ranges = [{ start: 0, end: program.end, name: "<module>" }];
  const occurrences = new Map();
  function walk(node, parent, scope) {
    if (!node?.type) return;
    if (classTypes.has(node.type)) scope += `/${node.id?.name ?? "<class>"}`;
    if (functionTypes.has(node.type)) {
      scope = scopedName(scope, functionName(node, parent), occurrences);
      ranges.push({ start: functionStart(node, parent), end: node.end, name: scope });
    }
    for (const child of children(node)) walk(child, node, scope);
  }
  walk(program, null, "");
  return ranges;
}

function readSource(filename) {
  const source = readFileSync(filename, "utf8");
  const parsed = parseSync(filename, source);
  if (parsed.errors.length) throw new Error(`Cannot parse ${filename}: ${JSON.stringify(parsed.errors)}`);
  for (const comment of parsed.comments) {
    if (!/(?:oxlint|eslint)-disable/.test(comment.value)) continue;
    if (
      !/disable(?:-next-line|-line)?\s+[\w/-]/.test(comment.value) ||
      /\b(?:complexity|max-depth|all)\b/.test(comment.value)
    ) {
      throw new Error(`Complexity rules must not be suppressed inline in ${filename}`);
    }
  }
  return { source, ranges: functions(parsed.program) };
}

function ownerName(file, diagnostic) {
  const span = diagnostic.labels[0].span;
  const bytes = Buffer.from(file.source);
  // Oxlint reports UTF-8 byte offsets; the parser uses UTF-16 string offsets.
  const start = bytes.subarray(0, span.offset).toString("utf8").length;
  const end = bytes.subarray(0, span.offset + span.length).toString("utf8").length;
  const owner = file.ranges.findLast((range) => range.start <= start && range.end >= end);
  if (!owner) throw new Error(`Cannot identify function for ${diagnostic.filename}:${span.line}`);
  return owner.name;
}

function addDiagnostic(row, diagnostic) {
  const { code, message, filename } = diagnostic;
  if (code === "eslint(complexity)") {
    const match = message.match(/complexity of (\d+)\./);
    if (!match || row.complexity) throw new Error(`Unexpected complexity diagnostic: ${filename}: ${message}`);
    row.complexity = Number(match[1]);
  } else if (code === "eslint(max-depth)") {
    const match = message.match(/deeply \((\d+)\)/);
    if (!match) throw new Error(message);
    (row.depths ??= []).push(Number(match[1]));
  } else throw new Error(`Unexpected diagnostic: ${filename}: ${message}`);
}

function measure() {
  const sources = new Map(
    lint(["--debug", "files"])
      .trim()
      .split("\n")
      .map((file) => [file, readSource(file)]),
  );
  const debt = {};
  for (const diagnostic of diagnostics()) {
    const file = sources.get(diagnostic.filename);
    if (!file) throw new Error(`Unexpected diagnostic filename: ${diagnostic.filename}`);
    const key = `${diagnostic.filename}:${ownerName(file, diagnostic)}`;
    addDiagnostic((debt[key] ??= {}), diagnostic);
  }
  for (const row of Object.values(debt)) row.depths?.sort((a, b) => b - a);
  return Object.fromEntries(Object.entries(debt).sort(([a], [b]) => a.localeCompare(b)));
}

const actual = measure();
if (process.argv.includes("--report")) {
  console.log(JSON.stringify(actual, null, 2));
} else {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  let failures = 0;
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(actual)])) {
    const current = actual[key];
    const old = baseline[key];
    if (JSON.stringify(current) === JSON.stringify(old)) continue;
    const grew =
      (current?.complexity ?? 10) > (old?.complexity ?? 10) ||
      (current?.depths ?? []).some((depth, index) => depth > (old?.depths?.[index] ?? 3));
    console.error(
      `${grew ? "New/increased debt" : "Stale debt allowance"}: ${key}: ${JSON.stringify(old)} -> ${JSON.stringify(current)}`,
    );
    failures++;
  }
  if (failures) {
    console.error(
      "Refactor increases; remove/reduce obsolete allowances in scripts/complexity-baseline.json. Use --report to inspect current measurements.",
    );
    process.exitCode = 1;
  } else console.log(`Complexity check passed (${Object.keys(actual).length} existing debt entries).`);
}
