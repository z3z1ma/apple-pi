import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { validate } from "../src/operations.ts";
import { operationAliases } from "../src/core/operation-names.ts";
import { registries, renderReference } from "./docs-registry.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const generated = "docs/reference-schemas.md";
const parser = unified().use(remarkParse).use(remarkGfm);
const errors = [];
const report = (path, node, error) => errors.push(`${path}:${node.position?.start.line ?? 1}: ${error}`);
const read = (file) => readFileSync(file, "utf8");

function* walk(node) {
  yield node;
  for (const child of node.children ?? []) yield* walk(child);
}

function headingText(node) {
  return node.value ?? node.alt ?? (node.children ?? []).map(headingText).join("");
}

function anchorNames(nodes) {
  const names = new Set();
  for (const node of nodes) {
    if (node.type === "heading") {
      // GitHub-style lowercase heading anchors; punctuation removed, spaces replaced individually.
      const base = headingText(node)
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
        .replaceAll(" ", "-");
      let name = base;
      for (let suffix = 1; names.has(name); suffix++) name = `${base}-${suffix}`;
      names.add(name);
    }
    if (node.type === "html") {
      for (const match of node.value.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/gi)) names.add(match[1]);
    }
  }
  return names;
}

// Include newly authored files as well as the index, so the checker works before staging.
function repositoryFiles() {
  return new Set(
    execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" })
      .split("\0")
      .filter((file) => file && existsSync(file)),
  );
}

function linkTarget(source, url, paths, documents) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return;
  const [beforeHash, fragment] = url.split("#", 2);
  const relative = decodeURIComponent(beforeHash.split("?", 1)[0]);
  const target = relative
    ? posix
        .normalize(relative.startsWith("/") ? relative.slice(1) : posix.join(posix.dirname(source), relative))
        .replace(/\/$/, "")
    : source;
  if (!paths.has(target) && ![...paths].some((file) => file.startsWith(`${target}/`)))
    throw new Error(`untracked or incorrectly cased local target: ${url}`);
  if (fragment && documents.has(target) && !documents.get(target).anchors.has(decodeURIComponent(fragment)))
    throw new Error(`unknown heading or explicit anchor: ${url}`);
}

function urls(node, definitions) {
  if (node.type === "link" || node.type === "image") return [node.url];
  if (node.type === "linkReference" || node.type === "imageReference") return [definitions.get(node.identifier)];
  if (node.type === "html")
    return [...node.value.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]);
  return [];
}

function checkLink(path, node, url, paths, documents) {
  try {
    if (url === undefined) throw new Error(`undefined link reference: ${node.identifier}`);
    linkTarget(path, url, paths, documents);
  } catch (error) {
    report(path, node, error.message);
  }
}

function scanLinks(path, document, paths, documents) {
  const definitions = new Map(
    document.nodes.filter((node) => node.type === "definition").map((node) => [node.identifier, node.url]),
  );
  for (const node of document.nodes) {
    for (const url of urls(node, definitions)) {
      checkLink(path, node, url, paths, documents);
    }
  }
}

function checkJson(node, inventory) {
  if (node.meta === "fragment") return;
  const value = JSON.parse(node.value);
  if (!node.meta?.startsWith("op=")) return;
  const [edition, name] = node.meta.slice(3).split(":");
  const operation = inventory[edition]?.find((tool) => tool.name === name);
  if (!operation || Object.hasOwn(operationAliases, name)) throw new Error(`unknown canonical operation ${node.meta}`);
  validate(operation, value);
}

function checkFence(node, inventory) {
  if (node.lang === "json") checkJson(node, inventory);
  if (["sh", "bash"].includes(node.lang) && node.meta === "runnable") {
    const result = spawnSync("bash", ["-n"], { input: node.value, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`shell syntax: ${result.error ?? result.stderr}`);
  }
}

const inventory = await registries();
const expected = renderReference(inventory);
if (process.argv.includes("--generate")) writeFileSync(generated, expected);
else if (read(generated) !== expected) errors.push(`${generated} is stale; run npm run docs:generate`);

const paths = repositoryFiles();
const documents = new Map();
for (const path of paths) {
  if (!path.endsWith(".md")) continue;
  const nodes = [...walk(parser.parse(read(path)))];
  documents.set(path, { nodes, anchors: anchorNames(nodes) });
}
for (const [path, document] of documents) {
  scanLinks(path, document, paths, documents);
  for (const node of document.nodes.filter((node) => node.type === "code")) {
    try {
      checkFence(node, inventory);
    } catch (error) {
      report(path, node, error.message);
    }
  }
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    `Checked ${documents.size} Markdown files, local links, example syntax and generated operation reference.`,
  );
