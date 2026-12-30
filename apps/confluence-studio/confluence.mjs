// Confluence Studio adapter for the Atlassian MCP server, reached through the
// host's `apple-pi mcp` CLI. Input: one JSON object on stdin. Output: one JSON
// object on stdout ({ ok: true, ... } or { ok: false, error }). No shell, no
// credentials: the host holds the MCP session and records each call.
import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

const SERVER = "atlassian";
const CLI = process.env.APPLE_PI_CLI || "apple-pi";
const TIMEOUT_MS = 90_000;
const READ_FORMATS = ["adf", "markdown"];
const OPTIONAL = new Set(["limit", "cursor"]);
const ARG_ALIASES = {
  cloudId: ["cloudId"],
  pageId: ["pageId", "id"],
  spaceId: ["spaceId"],
  spaceKeys: ["keys", "spaceKeys"],
  parentId: ["parentId"],
  title: ["title"],
  body: ["body", "content"],
  format: ["contentFormat", "bodyFormat", "format"],
  cql: ["cql"],
  limit: ["limit"],
  cursor: ["cursor"],
};
const ID = /^[1-9]\d*$/;

class AdapterError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    Object.assign(this, { code, extra });
  }
}
const fail = (code, message, extra) => {
  throw new AdapterError(code, message, extra);
};
const first = (...values) => values.find((value) => value !== undefined && value !== null) ?? null;
function canonicalId(value, label, optional = false) {
  if (optional && (value === undefined || value === null || value === "")) return undefined;
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === "string" && ID.test(id) ? id : fail("BAD_INPUT", `${label} must be a numeric Confluence id`);
}
const unhighlight = (value) => String(value ?? "").replace(/@@@(end)?hl@@@/g, "");

// ---------- transport ----------

function runCli(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(CLI, args, { stdio: ["pipe", "pipe", "pipe"], timeout: TIMEOUT_MS });
    const out = text(child.stdout);
    const err = text(child.stderr);
    child.on("error", reject);
    child.stdin.on("error", () => {});
    child.on("close", async (code, signal) => resolve({ code, signal, stdout: await out, stderr: await err }));
    child.stdin.end(input ?? "");
  });
}

function cliError(result, write) {
  const message = (result.stderr || "").replace(/^apple-pi:\s*/, "").trim() || `apple-pi exited ${result.code}`;
  // A write that reached the CLI may have been dispatched; never guess.
  if (write) return new AdapterError("OUTCOME_UNKNOWN", message, { outcomeUnknown: true });
  const code = /403|unauthori[sz]ed|sign in/i.test(message) ? "AUTH" : "MCP_UNAVAILABLE";
  return new AdapterError(code, message, { retryable: code !== "AUTH" });
}

async function cli(args, input, write = false) {
  const result = await runCli(args, input).catch((error) =>
    fail("MCP_UNAVAILABLE", `Cannot run apple-pi: ${error.code ?? error.message}`, { retryable: false }),
  );
  if (result.code !== 0) throw cliError(result, write);
  try {
    return JSON.parse(result.stdout);
  } catch {
    if (write) return fail("OUTCOME_UNKNOWN", "Write returned non-JSON output", { outcomeUnknown: true });
    return fail("BAD_RESPONSE", "apple-pi printed non-JSON output");
  }
}

let toolCache;
function tools() {
  toolCache ??= cli(["mcp", "tools", SERVER]).then((list) => new Map(list.map((tool) => [tool.name, tool])));
  return toolCache;
}

async function findTool(name) {
  const tool = (await tools()).get(name);
  return tool ?? fail("UNSUPPORTED", `The ${SERVER} MCP server has no ${name} tool`);
}

const schemaProps = (tool) => tool?.inputSchema?.properties ?? {};

function argName(tool, key) {
  const props = schemaProps(tool);
  const name = (ARG_ALIASES[key] ?? [key]).find((alias) => alias in props);
  if (!name && !OPTIONAL.has(key)) fail("SCHEMA_MISMATCH", `${tool.name} has no parameter for ${key}`);
  return name;
}

// Map semantic arguments onto whatever names this server's schema uses.
function buildArgs(tool, semantic) {
  const args = {};
  for (const [key, value] of Object.entries(semantic)) {
    const name = value === undefined ? undefined : argName(tool, key);
    if (name) args[name] = value;
  }
  const missing = (tool.inputSchema?.required ?? []).filter((name) => !(name in args));
  if (missing.length) fail("SCHEMA_MISMATCH", `${tool.name} requires ${missing.join(", ")}`);
  return args;
}

function parseText(item) {
  try {
    return JSON.parse(item.text);
  } catch {
    return item.text;
  }
}

function payload(result) {
  if (result?.structuredContent) return result.structuredContent;
  const parts = (result?.content ?? []).filter((item) => item.type === "text").map(parseText);
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : parts;
}

function toolError(result, write) {
  const detail = payload(result);
  const message = (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 2000);
  if (!write) return fail("TOOL_ERROR", message, { retryable: false });

  return fail("OUTCOME_UNKNOWN", message, { outcomeUnknown: true });
}

async function call(tool, semantic, { write = false } = {}) {
  const args = buildArgs(tool, semantic);
  const result = await cli(["mcp", "call", SERVER, tool.name], JSON.stringify(args), write);
  return unwrap(result, write);
}

function unwrap(result, write) {
  if (result?.isError) return toolError(result, write);
  const value = payload(result);
  if (value?.error || value?.success === false) return toolError(result, write);
  if (value == null) return toolError(result, write);
  return value.data ?? value;
}

// ---------- normalization ----------

function list(value) {
  if (Array.isArray(value)) return value.flatMap(list);
  const rows = [value?.results, value?.values, value?.items, value?.resources, value?.pages].find(Array.isArray);
  if (rows) return rows;
  if (value && typeof value === "object") return [value];
  return fail("BAD_RESPONSE", "Expected a Confluence list or record. Check the MCP connection.");
}

function nextCursor(value) {
  const next = first(value?._links?.next, value?.nextCursor, value?.pagination?.nextCursor, value?.cursor);
  if (typeof next !== "string") return null;
  const match = /[?&]cursor=([^&]+)/.exec(next);
  return match ? decodeURIComponent(match[1]) : next;
}

function versionOf(page) {
  const version = page.version ?? page.versionNumber ?? {};
  const number = Number(typeof version === "object" ? version.number : version);
  return {
    number: Number.isFinite(number) ? number : null,
    createdAt: first(version.createdAt, version.when, page.lastModified, page.updatedAt),
    authorId: first(version.authorId, version.by?.accountId),
    message: first(version.message),
  };
}

function linkOf(item, base) {
  const webui = first(item?._links?.webui, item?.url);
  if (!webui || /^https?:/.test(webui) || !base) return webui;
  return `${base.replace(/\/$/, "")}/wiki${webui.replace(/^\/wiki/, "")}`;
}

const looseId = (value) => (value === undefined || value === null ? null : String(value));

function pageSummary(page, base) {
  return {
    id: looseId(first(page.id, page.contentId, page.pageId)),
    title: first(page.title, ""),
    spaceId: looseId(first(page.spaceId, page.space?.id)),
    spaceKey: first(page.spaceKey, page.space?.key),
    parentId: looseId(first(page.parentId, page.parent?.id)),
    status: first(page.status),
    url: linkOf(page, base),
    version: versionOf(page),
  };
}

function searchRow(row, base) {
  const content = row.content ?? row;
  const page = pageSummary(content, base);
  return {
    ...page,
    title: unhighlight(first(row.title, content.title)),
    spaceName: first(content.space?.name, row.resultGlobalContainer?.title, row.spaceName),
    excerpt: unhighlight(first(row.excerpt, row.snippet)),
    lastModified: first(row.lastModified, page.version.createdAt),
  };
}

function pageRows(value, site) {
  const rows = list(value);
  const results = rows.map((row) => searchRow(row, site.url)).filter((r) => ID.test(r.id) && r.title);
  if (!results.length && rows.length)
    fail("BAD_RESPONSE", "Confluence returned an unfamiliar page list. Try opening a page URL instead.");
  return results;
}

// ---------- ADF ----------

function parseAdf(value) {
  if (value && typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fail("BAD_RESPONSE", "Page body is not valid ADF JSON");
  }
}

const SLOTS = { adf: ["adf", "atlas_doc_format"], markdown: ["markdown", "value"] };

function bodySlot(body, format) {
  const declared = first(body?.format, body?.representation);
  if (declared && declared !== format && !SLOTS[format].includes(declared))
    fail("BAD_RESPONSE", `Requested ${format}, got ${declared}. No draft was imported.`);
  if (typeof body === "string") return body;
  const slot = SLOTS[format].map((name) => body?.[name]).find((value) => value !== undefined);
  return slot && typeof slot === "object" && "value" in slot ? slot.value : slot;
}

// Fail closed: a missing, empty or differently formatted body is never guessed.
function bodyValue(page, format) {
  const value = bodySlot(page?.body, format);
  if (format === "markdown" && typeof value === "string") return value;
  if (format === "adf" && value !== undefined && isAdfDoc(parseAdf(value))) return parseAdf(value);
  return fail("BAD_RESPONSE", `Page body is missing or not ${format}`);
}

function isAdfDoc(value) {
  return Boolean(value) && typeof value === "object" && value.type === "doc" && Array.isArray(value.content);
}

// ---------- schema capabilities ----------

function formatsOf(tool) {
  const prop = ARG_ALIASES.format.map((name) => schemaProps(tool)[name]).find(Boolean);
  if (!prop) return [];
  return READ_FORMATS.filter((format) => (prop.enum ?? READ_FORMATS).includes(format));
}

// ---------- sites ----------

function hasConfluence(site) {
  if (Array.isArray(site.products))
    return site.products.some((product) => product?.id === "confluence" && product.access !== false);
  const scopes = Array.isArray(site.scopes) ? site.scopes : [];
  return !scopes.length || scopes.some((scope) => /confluence/i.test(scope));
}

async function sites() {
  const value = await call(await findTool("getAccessibleAtlassianResources"), {});
  const rows = list(value);
  if (rows.some((s) => !(s?.cloudId || s?.id)))
    fail("BAD_RESPONSE", "Could not recognize the Atlassian site list. Check the MCP connection.");
  return rows.filter(hasConfluence).map((s) => ({
    cloudId: String(s.cloudId ?? s.id),
    url: first(s.url),
    name: first(s.name, s.url, s.id, s.cloudId),
  }));
}

async function resolveSite(cloudId) {
  if (typeof cloudId !== "string" || !cloudId) return fail("SITE_REQUIRED", "Pass site: the cloudId from op sites");
  const all = await sites();
  const site = all.find((candidate) => candidate.cloudId === cloudId);
  return site ?? fail("SITE_NOT_FOUND", "No accessible Confluence site has that cloudId", { candidates: all });
}

// ---------- operations ----------

async function capabilities(includeTools = false) {
  const all = await tools();
  const legacy = all.get("getConfluencePage");
  const create = legacy && all.get("createConfluencePage");
  return {
    tools: includeTools ? [...all.keys()] : undefined,
    readFormats: all.has("getConfluenceContent") ? ["markdown"] : formatsOf(legacy),
    spaces: all.has("getConfluenceSpaces") && all.has("getPagesInConfluenceSpace"),
    search: all.has("searchConfluence") || all.has("searchConfluenceUsingCql"),
    create: Boolean(create),
    createFormats: create ? formatsOf(create) : [],
  };
}

async function spaces(input, site) {
  const tool = await findTool("getConfluenceSpaces");
  const keys = input.keys ?? (input.spaceKey ? [input.spaceKey] : undefined);
  const value = await call(tool, { cloudId: site.cloudId, spaceKeys: keys, limit: input.limit, cursor: input.cursor });
  const query = String(input.query ?? "").toLowerCase();
  const rows = list(value)
    .map((space) => ({
      id: String(space.id),
      key: space.key,
      name: space.name,
      type: first(space.type),
      url: linkOf(space, site.url),
    }))
    .filter((space) => !query || `${space.key} ${space.name}`.toLowerCase().includes(query));
  return { spaces: rows, next: nextCursor(value) };
}

async function spaceIdFor(input, site) {
  if (input.spaceId) return canonicalId(input.spaceId, "spaceId");
  if (!input.spaceKey) return fail("BAD_INPUT", "Pass spaceId or spaceKey");
  const found = (await spaces({ keys: [input.spaceKey] }, site)).spaces.find((space) => space.key === input.spaceKey);
  return found?.id ?? fail("NOT_FOUND", `No space ${input.spaceKey}`);
}

async function pages(input, site) {
  const tool = await findTool("getPagesInConfluenceSpace");
  const spaceId = await spaceIdFor(input, site);
  const value = await call(tool, { cloudId: site.cloudId, spaceId, limit: input.limit, cursor: input.cursor });
  return { pages: list(value).map((page) => pageSummary(page, site.url)), next: nextCursor(value) };
}

const cqlString = (value) => `"${String(value).replace(/["\\]/g, "\\$&")}"`;

function cqlFor(input) {
  const terms = ["type = page"];
  if (input.mine) terms.push("creator = currentUser()");
  if (input.query) terms.push(`text ~ ${cqlString(input.query)}`);
  if (input.spaceKey) terms.push(`space = ${cqlString(input.spaceKey)}`);
  return terms.join(" AND ") + " ORDER BY lastmodified DESC";
}

async function search(input, site) {
  const tool = (await tools()).get("searchConfluence") ?? (await findTool("searchConfluenceUsingCql"));
  const value = await call(tool, {
    cloudId: site.cloudId,
    cql: cqlFor(input),
    expand: schemaProps(tool).expand ? "space,version" : undefined,
    limit: input.limit,
    cursor: input.cursor,
  });
  const next = nextCursor(value);
  return { results: pageRows(value, site), next: next === input.cursor ? null : next };
}

function chooseFormat(tool, wanted) {
  const available = formatsOf(tool);
  if (!wanted) return available.includes("markdown") ? "markdown" : (available[0] ?? "markdown");
  if (available.includes(wanted)) return wanted;
  return fail("UNSUPPORTED", `Format ${wanted} unavailable; server offers ${available.join(", ") || "its default"}`);
}

function checkPage(page, pageId, strict = true) {
  const version = page.version.number;
  if (page.id !== pageId) fail("BAD_RESPONSE", `Asked for page ${pageId}, got ${page.id}`);
  if (!Number.isInteger(version) || version < 1) {
    if (strict) fail("BAD_RESPONSE", "Page has no valid version number");
    page.version.number = null;
  }
  if (typeof page.title !== "string" || !page.title) fail("BAD_RESPONSE", "Page has no title");
  return page;
}

async function readPage(input, site, wanted) {
  const pageId = canonicalId(input, "pageId");
  const tool = await findTool("getConfluencePage");
  const format = chooseFormat(tool, wanted);
  const semantic = {
    cloudId: site.cloudId,
    pageId,
    format: formatsOf(tool).length ? format : undefined,
  };
  const value = await call(tool, semantic);
  const [raw] = list(value);
  if (!raw) fail("BAD_RESPONSE", "getConfluencePage returned no page");
  const page = checkPage(pageSummary(raw, site.url), pageId);
  const body = bodyValue(raw, format);
  return { page, body: { format, value: body } };
}

// Page links are identifiers, never destinations to fetch. Only send the matched
// site's canonical page path; never forward query strings or access links.
function pageLink(url) {
  if (!URL.canParse(url)) fail("BAD_INPUT", "Paste a complete HTTPS Confluence page link.");
  const link = new URL(url);
  if (link.protocol !== "https:" || link.username || link.password)
    fail("BAD_INPUT", "Use an HTTPS Confluence page link without credentials.");
  const id = link.pathname.match(/\/pages\/([1-9]\d*)(?:\/|$)/)?.[1];
  const tiny = link.pathname.match(/^\/wiki\/x\/[\w-]+\/?$/);
  if (id || tiny) return { origin: link.origin, pageId: id, contentUrl: link.origin + link.pathname };
  if (link.pathname.endsWith("/pages/viewpage.action"))
    return { origin: link.origin, pageId: canonicalId(link.searchParams.get("pageId"), "pageId") };
  return fail("BAD_INPUT", "Use a Confluence page link containing /pages/123 or /wiki/x/…");
}

async function read(input, site) {
  const tool = (await tools()).get("getConfluenceContent");
  if (!tool || input.format === "adf") {
    if (!input.pageId) fail("UNSUPPORTED", "This server needs the full page link, not a short link.");
    return readPage(input.pageId, site, input.format);
  }
  const value = await call(tool, {
    cloudId: site.cloudId,
    contentId: input.contentUrl ? undefined : canonicalId(input.pageId, "pageId"),
    contentUrl: input.contentUrl,
    detail: "full",
    content_format: "markdown",
  });
  return contentPage(value, input, site);
}

function contentPage(value, input, site) {
  const record = value?.content ?? value?.page;
  const raw = record && typeof record === "object" ? { ...value, ...record } : value;
  if (!raw) fail("BAD_RESPONSE", "Confluence returned no page");
  const meta = pageSummary(raw, site.url);
  const id = canonicalId(meta.id, "returned page ID");
  const page = checkPage(meta, input.pageId ?? id, false);
  return { page, body: { format: "markdown", value: bodyValue(raw, "markdown") } };
}

function selectSite(all, input, link) {
  if (link) {
    const matches = all.filter((s) => URL.canParse(s.url) && new URL(s.url).origin === link.origin);
    if (matches.length !== 1)
      fail("SITE_NOT_FOUND", "This page link doesn't match a unique accessible Confluence site.");
    return matches[0];
  }
  if (!all.length) return null;
  if (input.site) return all.find((s) => s.cloudId === input.site) ?? fail("SITE_NOT_FOUND", "Choose a site again.");
  return all.length === 1 ? all[0] : null;
}

// One round trip from an explicit search or page-link submission. A second
// gesture is required only when no site can be chosen unambiguously.
async function find(input) {
  const link = input.url ? pageLink(input.url) : null;
  const all = await sites();
  const caps = await capabilities();
  const site = selectSite(all, input, link);
  if (!site) return { sites: all, caps };
  const info = { caps, site };
  if (link) return { ...info, ...(await read(link, site)) };
  if (!caps.search) {
    if (caps.spaces) return info;
    fail("UNSUPPORTED", "This connection cannot search pages. Paste a Confluence page link instead.");
  }
  return { ...info, ...(await search(input, site)) };
}

// Anything that fails after a write was dispatched is reported as unknown,
// with what we know, so the page re-reads instead of retrying.
async function afterWrite(context, work) {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof AdapterError) || error.code === "OUTCOME_UNKNOWN") throw error;
    return fail("OUTCOME_UNKNOWN", `Write sent; confirmation failed: ${error.message}`, {
      outcomeUnknown: true,
      ...context,
    });
  }
}

function expectFields(page, expected) {
  const wrong = Object.entries(expected).filter(([key, value]) => value !== undefined && page[key] !== value);
  if (wrong.length) fail("BAD_RESPONSE", `Read-back differs in ${wrong.map(([key]) => key).join(", ")}`, { page });
  return page;
}

function expectVersion(page, number) {
  if (page.version.number !== number)
    fail("BAD_RESPONSE", `Expected version ${number}, found ${page.version.number}`, { page });
  return page;
}

function createdId(value) {
  const raw = value?.page ?? list(value)[0];
  const id = typeof raw?.id === "number" ? String(raw.id) : raw?.id;
  return typeof id === "string" && ID.test(id) ? id : fail("BAD_RESPONSE", "Created page id missing or malformed");
}

// New page only. A read immediately before an update cannot prevent a concurrent edit.
async function create(input, site) {
  const tool = await findTool("createConfluencePage");
  const spaceId = canonicalId(input.spaceId, "spaceId");
  const parentId = canonicalId(input.parentId, "parentId", true);
  if (typeof input.title !== "string" || !input.title.trim()) fail("BAD_INPUT", "Pass title");
  const body = input.body?.value;
  if (input.body?.format !== "markdown" || typeof body !== "string" || !body.trim())
    fail("BAD_INPUT", "Expected Markdown content");
  if (!formatsOf(tool).includes("markdown")) fail("UNSUPPORTED", "No Markdown creation format");
  const semantic = { cloudId: site.cloudId, spaceId, parentId, title: input.title, body };
  semantic.format = "markdown";
  const value = await call(tool, semantic, { write: true });
  return afterWrite({ spaceId, title: input.title }, async () => {
    const id = createdId(value);
    const page = (await readPage(id, site)).page;
    return { page: expectVersion(expectFields(page, { title: input.title, spaceId, parentId }), 1) };
  });
}

const OPS = { spaces, pages, search, read: ({ pageId, format }, site) => read({ pageId, format }, site), create };

async function dispatch(input) {
  if (input.op === "capabilities") return capabilities(true);
  if (input.op === "sites") return { sites: await sites(), caps: await capabilities() };
  if (input.op === "find") return find(input);
  const op = Object.hasOwn(OPS, input.op) ? OPS[input.op] : null;
  if (!op)
    return fail("BAD_INPUT", `Unknown op ${input.op}. Use capabilities, sites, find, ${Object.keys(OPS).join(", ")}`);
  const site = await resolveSite(input.site);
  return { site: { cloudId: site.cloudId, url: site.url }, ...(await op(input, site)) };
}

async function main() {
  let input;
  try {
    input = JSON.parse((await text(process.stdin)) || "{}");
  } catch {
    return { ok: false, error: { code: "BAD_INPUT", message: "stdin must be one JSON object" } };
  }
  try {
    return { ok: true, ...(await dispatch(input ?? {})) };
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    return { ok: false, error: { code: error.code, message: error.message, retryable: false, ...error.extra } };
  }
}

process.stdout.write(`${JSON.stringify(await main())}\n`);
