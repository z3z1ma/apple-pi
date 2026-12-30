// This adapter has just three reads. Never let a page supply a tool name, command or URL.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const fields = [
  "summary",
  "description",
  "status",
  "issuetype",
  "priority",
  "assignee",
  "reporter",
  "labels",
  "components",
  "fixVersions",
  "created",
  "updated",
  "duedate",
  "issuelinks",
  "parent",
  "subtasks",
  "resolution",
  "project",
];
const issuePattern = /^[A-Z][A-Z0-9_]*-\d+$/i;
function requireText(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) throw Error(`Invalid ${label}.`);
  return value;
}
function cli(server, tool, params) {
  const result = spawnSync("apple-pi", ["mcp", "call", server, tool], {
    encoding: "utf8",
    input: JSON.stringify(params),
    timeout: 60000,
    maxBuffer: 12 * 1024 * 1024,
  });
  if (result.error?.code === "ETIMEDOUT") throw Error("Atlassian read timed out. Try a narrower query.");
  if (result.error?.code === "ENOBUFS") throw Error("Response too large. Reduce the page size.");
  if (result.status !== 0)
    throw Error(
      "MCP request failed. Check the server name, sign-in, approval and project scope. " +
        (result.stderr || result.error?.code || "").slice(0, 360),
    );
  return JSON.parse(result.stdout);
}
function decode(reply, accept) {
  const texts = (reply.content ?? []).filter((c) => c.type === "text").map((c) => c.text);
  if (reply.isError)
    throw Error("Atlassian refused the read. " + String(texts[0] || "Check access and query.").slice(0, 400));
  const objects = [reply.structuredContent, ...payloads(texts)];
  for (const object of objects) {
    for (const candidate of [object, object?.result, object?.data]) if (accept(candidate)) return candidate;
  }
  throw Error("Expected a JSON payload from Atlassian. Check site, scopes and tool version.");
}
function payloads(texts) {
  const objects = [];
  for (const text of texts) {
    try {
      objects.push(JSON.parse(text));
    } catch {
      /* MCP can include plain-text notices alongside the payload. */
    }
  }
  if (objects.length && objects.every((item) => item?.url)) return [objects];
  return objects;
}
function siteOrigin(value) {
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !/^[a-z0-9-]+\.atlassian\.net$/i.test(url.hostname)
  )
    return null;
  return url.origin;
}
function site(row) {
  // Resource access is not an authorization boolean. The search itself tests read permissions.
  if (Array.isArray(row?.products) && row.products.length && !row.products.some((p) => p?.id === "jira")) return null;
  const origin = siteOrigin(row?.url);
  if (!origin) return null;
  const id = row.cloudId ?? row.id;
  if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) return null;
  return { id, origin };
}
function sites(server) {
  const result = decode(
    cli(server, "getAccessibleAtlassianResources", {}),
    (x) => Array.isArray(x) || Array.isArray(x?.resources) || Array.isArray(x?.results),
  );
  const unique = new Map();
  for (const row of result.resources ?? result.results ?? result) {
    const value = site(row);
    if (value) unique.set(value.id, value);
  }
  if (!unique.size) throw Error("No supported Jira sites on *.atlassian.net. Check your Jira Cloud access.");
  return { sites: [...unique.values()] };
}
function embedded(a) {
  return a?.text || a?.shortName || a?.url || "[embedded item]";
}
function adf(node, depth = 0) {
  if (typeof node === "string") return node;
  if (!node || depth > 30) return "";
  if (node.type === "text") return node.text;
  if (node.type === "hardBreak") return "\n";
  if (!Array.isArray(node.content)) return embedded(node.attrs);
  return block(node.type, node.content.map((child) => adf(child, depth + 1)).join(""));
}
function block(type, text) {
  if (type === "listItem") return "• " + text.trim() + "\n";
  if (type === "tableCell" || type === "tableHeader") return text.trim() + "\t";
  return ["paragraph", "heading", "codeBlock", "blockquote", "tableRow", "orderedList", "bulletList"].includes(type)
    ? text + "\n"
    : text;
}
function excerpt(doc, limit) {
  const text = adf(doc).trim();
  return text.length > limit ? text.slice(0, limit) + "… [truncated]" : text;
}
function text(value) {
  return typeof value === "string" ? value : "";
}
function name(value) {
  return text(value?.name) || text(value);
}
function named(values) {
  return (values ?? []).map(name).filter(Boolean);
}
function links(fields) {
  const rows = [];
  function add(relation, issue) {
    if (issue && issuePattern.test(issue.key))
      rows.push({
        relation: text(relation) || "Linked",
        key: issue.key,
        title: text(issue.fields?.summary),
        status: name(issue.fields?.status),
      });
  }
  add("Parent", fields.parent);
  for (const issue of fields.subtasks ?? []) add("Subtask", issue);
  for (const link of fields.issuelinks ?? []) {
    add(link.type?.outward, link.outwardIssue);
    add(link.type?.inward, link.inwardIssue);
  }
  return rows;
}
function details(fields) {
  const all = fields.comment?.comments;
  const comments = all
    ?.slice(-30)
    .map((c) => ({ author: text(c.author?.displayName), at: text(c.created), body: excerpt(c.body, 5000) }));
  return {
    environment: excerpt(fields.environment, 3000),
    comments: comments ?? null,
    total: fields.comment?.total ?? null,
  };
}
function user(fields) {
  if (fields.assignee === null) return "Unassigned";
  return text(fields.assignee?.displayName) || text(fields.assignee) || "Unknown";
}
function issue(row) {
  const f = row.fields;
  const key = requireText(row.key, issuePattern, "issue key");
  if (!f || !text(f.summary)) throw Error(`${key} has no readable fields or summary. Check Jira permissions.`);
  return {
    key,
    title: f.summary,
    description: "description" in f ? excerpt(f.description, 40000) : null,
    project: name(f.project),
    type: name(f.issuetype),
    status: name(f.status),
    category: text(f.status?.statusCategory?.key),
    priority: name(f.priority),
    owner: user(f),
    reporter: text(f.reporter?.displayName) || text(f.reporter),
    labels: f.labels?.map(text) ?? null,
    components: named(f.components),
    versions: named(f.fixVersions),
    created: text(f.created),
    updated: text(f.updated),
    due: text(f.duedate),
    resolution: name(f.resolution),
    links: links(f),
  };
}
function search(server, cloudId, input) {
  const jql = requireText(input.jql, /^[\s\S]{1,8192}$/, "JQL (1–8192 characters)");
  const maxResults = input.size;
  if (![10, 25, 50].includes(maxResults)) throw Error("Invalid page size.");
  // Explicit fields alone do not override compact mode’s output filter (notably links).
  const params = { cloudId, jql, fields, maxResults, view: "full" };
  if (input.token) params.nextPageToken = requireText(input.token, /^[\s\S]{1,16384}$/, "page token");
  const data = decode(cli(server, "searchJiraIssuesUsingJql", params), (x) => Array.isArray(x?.issues));
  const token = text(data.nextPageToken);
  const warning =
    data.isLast === false && !token ? "Jira reports more results but gave no next page token. Narrow the query." : "";
  return {
    issues: data.issues.map(issue),
    token,
    warning: [warning, ...(data.warningMessages ?? [])].filter(Boolean).join(" ").slice(0, 500),
  };
}
function get(server, cloudId, input) {
  const issueIdOrKey = requireText(input.key, issuePattern, "issue key");
  const reply = cli(server, "getJiraIssue", {
    cloudId,
    issueIdOrKey,
    view: "full",
    fields: [...fields, "environment", "comment"],
  });
  const data = decode(reply, (x) => x?.fields && x.key);
  if (data.key !== issueIdOrKey) throw Error("Jira returned a different issue key. Refresh your search.");
  return { issue: { ...issue(data), ...details(data.fields) } };
}
function main(input) {
  const server = requireText(input.server, /^[a-zA-Z0-9_-]{1,64}$/, "MCP server name");
  if (input.action === "sites") return sites(server);
  const cloudId = requireText(input.cloudId, /^[\w-]{1,128}$/, "site ID");
  if (input.action === "search") return search(server, cloudId, input);
  if (input.action === "detail") return get(server, cloudId, input);
  throw Error("Unknown read.");
}
try {
  const data = main(JSON.parse(readFileSync(0, "utf8")));
  console.log(JSON.stringify({ ...data, readAt: new Date().toISOString() }));
} catch (error) {
  console.log(JSON.stringify({ error: error.message }));
}
