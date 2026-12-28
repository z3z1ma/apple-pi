import { Type, type Static, type TProperties } from "typebox";
import type { ApiResults, ApiResultKey } from "./api-results.d.ts";
import { changeSources } from "./workspace-changes.ts";
import { usageGroups, usagePeriods } from "./usage-history.ts";

// One description supplies the router, the browser client, discovery and page declarations.
// Paths are relative to this workspace; :parameters occupy one complete path segment.
const text = Type.String();
const number = Type.Integer();
const id = Type.Integer({ minimum: 1 });
const optional = Type.Optional;
const count = optional(id);
const q = optional(text);
const root = optional(
  Type.String({ description: "Absolute project directory; defaults to the app owner's working directory." }),
);
const decision = Type.Enum(["elicitation", "consultation"]);
const ids = Type.Array(id, { minItems: 1, encoding: "csv" });
const name = Type.String({ description: "Agent name or ID." });
const path = Type.String({ description: "Absolute path." });
function get<P extends TProperties>(
  path: string,
  fields: P,
  description: string,
  result: "json" | "stream" | "bytes" = "json",
) {
  return {
    method: "GET" as const,
    path: `/api/${path}`,
    parameters: Type.Object(fields, { additionalProperties: false }),
    description,
    result,
  };
}
export const endpoints = {
  state: get("state", {}, "Current workspace snapshot, including agents, tasks, open decisions and commands."),
  models: get("models", {}, "Configured models and available reasoning settings."),
  decisionHistory: get(
    "decisions",
    {
      type: optional(decision),
      status: optional(Type.Enum(["pending", "settled", "answered", "complete", "cancelled"])),
      task: optional(Type.Union([id, Type.Literal("none")])),
      requesterId: optional(text),
      query: optional(text),
      limit: count,
      offset: optional(number),
    },
    "Search open and settled decisions with counts by task.",
  ),
  decisionDetail: get(
    "decisions/:type/:id",
    { type: decision, id },
    "A decision, its answer or contributions and follow-up updates.",
  ),
  workspaceHistory: get(
    "workspace/history",
    { root, ref: optional(text) },
    "Git commits, refs, branch and working tree of the project repository.",
  ),
  workspaceChanges: get(
    "workspace/changes",
    { root, source: Type.Enum([...changeSources]), base: optional(text), target: optional(text) },
    "List changed files. For revisions supply base and target commits.",
  ),
  workspaceAttribution: get(
    "workspace/changes/attribution",
    { root, revision: text, side: optional(Type.Enum(["old", "new"])), from: optional(id), to: optional(id) },
    "Evidence for who to ask about a retained patch revision, optionally for a range of lines.",
  ),
  usageHistory: get(
    "usage",
    { period: optional(Type.Enum([...usagePeriods])), group: optional(Type.Enum([...usageGroups])) },
    "Token use, costs and coordination over time. Defaults to seven days by agent.",
  ),
  attachmentMetadata: get("attachments/:id/meta", { id: text }, "Name, size and media type of an attachment."),
  attachment: get("attachments/:id", { id: text }, "Download an attachment as a Response.", "bytes"),
  skills: get("skills", { q, root }, "Search available skills. Apps use the owner's project."),
  canvases: get("canvases", { archived: optional(Type.Boolean()) }, "List shared canvases."),
  canvas: get(
    "canvases/:id",
    { id: Type.String({ pattern: "^[a-zA-Z0-9_-]{1,80}$" }), revision: optional(id) },
    "Read a shared canvas at a specified revision or its latest.",
  ),
  agentRecord: get("trajectories/:name", { name }, "Agent record, including retired agents."),
  mentionEntries: get("trajectories/:name/entry-mentions", { name, q: text }, "Find mentions in an agent's entries."),
  entries: get(
    "trajectories/:name/entries",
    { name, count, after: optional(number), before: optional(number), at: optional(number), around: optional(text) },
    "Agent transcript. Set count for a window by sequence or around an entry ID; otherwise returns the full record.",
  ),
  decisionAnchors: get(
    "trajectories/:name/decision-anchors",
    { name, from: number, through: number },
    "Decisions in an inclusive transcript sequence range.",
  ),
  stackEdits: get("trajectories/:name/edits", { name }, "Agent context edits."),
  score: get(
    "score",
    { from: optional(number), to: optional(number), buckets: optional(Type.Number()), pitch: optional(Type.Number()) },
    "Workspace activity grouped into time buckets.",
  ),
  inferences: get(
    "trajectories/:name/inferences",
    { name, after: optional(number), from: optional(number), through: optional(number), include: optional(ids) },
    "Model requests and usage. Use from and through for a sequence window.",
  ),
  commands: get(
    "trajectories/:name/commands",
    { name, after: optional(number), pending: optional(ids) },
    "Agent commands. Set after for an incremental tail, optionally refreshing pending IDs.",
  ),
  scriptCalls: get(
    "trajectories/:name/script-calls",
    { name, after: optional(number) },
    "Calls made by scripts and apps as this agent.",
  ),
  workReturn: get("returns/:id", { id }, "Result of one run."),
  timeline: get("timeline", {}, "Workspace activity timeline."),
  exchange: get("timeline/exchange", { thread: text }, "Messages in one timeline thread."),
  compare: get("timeline/compare/:before/:after", { before: id, after: id }, "Compare two inference stacks."),
  stack: get(
    "inferences/:inference/stack",
    { inference: id },
    "Messages dispatched for one inference, checked against its recorded digest.",
  ),
  entryOwner: get("entries/:id", { id: text }, "Locate an entry in its agent transcript."),
  codebaseEntries: get(
    "codebase/entries",
    { root, path: optional(text), count, offset: optional(number) },
    "List a project directory. Paths are relative to the project root.",
  ),
  codebaseSearch: get("codebase/search", { root, q: text }, "Find project files by path."),
  codebaseGrep: get(
    "codebase/grep",
    { root, q: text, regex: optional(Type.Boolean({ encoding: "flag" })) },
    "Search project text and return matching lines and ranges.",
  ),
  codebaseFile: get(
    "codebase/file",
    { root, path: text },
    "Read a project-relative file with revision and preview metadata.",
  ),
  pathAt: get("path", { path, root }, "List a directory or inspect a file revision."),
  mentions: get("mentions", { text }, "Find workspace mentions of a reference."),
  taskSummary: get("tasks/:task", { task: id }, "Task status, execution, budget, usage, claims and state."),
  observations: get(
    "observations",
    { before: optional(id) },
    "Recent observations, optionally before an observation ID.",
  ),
  observation: get("observations/:id", { id }, "One recorded observation."),
  messageWork: get("messages/:id/work", { id }, "Work associated with a local human message."),
  message: get("messages/:id", { id }, "Read one message by ID."),
  taskMessages: get(
    "tasks/:task/messages",
    { task: id, limit: optional(Type.Integer({ minimum: 1, maximum: 100 })), before: optional(id), q },
    "All task messages in ascending order, or a page with rows and more when limit is set. Search and before require a limit.",
  ),
  taskFiles: get(
    "tasks/:task/files",
    { task: id, path, count },
    "List one directory inside a task home with file metadata.",
  ),
  taskLinks: get("tasks/:task/links", { task: id, count }, "Links associated with a task."),
  taskViews: get("tasks/apps", { ids }, "List apps grouped by task ID."),
  apps: get("tasks/:task/apps", { task: id }, "Apps belonging to one task."),
  viewNamed: get("view", { ref: text, from: optional(text) }, "Resolve an app reference from an app path or record."),
  viewChoices: get("choices", { view: text }, "Recorded choices on an app path or inline view."),
  file: get("file", { path }, "Read file bytes as a Response with an X-Revision header.", "bytes"),
  terminalRecord: get("terminals/:id", { id: text }, "Terminal metadata and control events, without screen contents."),
  terminalStream: get(
    "terminals/:id/stream",
    { id: text, view: optional(text) },
    "Live terminal events as NDJSON; apps see only public output.",
    "stream",
  ),
  events: get(
    "events",
    { roster: optional(Type.Boolean({ encoding: "flag" })) },
    "Live NDJSON. First state is complete; later states can contain changes. Set roster for state only.",
    "stream",
  ),
  watch: get(
    "watch",
    { root, flat: optional(Type.Array(text)), deep: optional(Type.Array(text)) },
    "Stream NDJSON changes for absolute paths. Use deep for recursive watching.",
    "stream",
  ),
};
export type Endpoint = keyof typeof endpoints;
export const endpointList = (Object.keys(endpoints) as Endpoint[]).map((name) => ({ name, ...endpoints[name] }));
type WireField = { type?: string; enum?: readonly string[]; pattern?: string; encoding?: string };
// The same route recognition is used for installed reads and isolated authoring fixtures.
export function readPattern({ path, parameters }: (typeof endpointList)[number]) {
  const pattern = path.split("/").map((segment) => {
    if (!segment.startsWith(":")) return RegExp.escape(segment);
    const field = (parameters.properties as Record<string, WireField>)[segment.slice(1)]!;
    if (field.type === "integer") return "(\\d+)";
    if (field.pattern) return `(${field.pattern.slice(1, -1)})`;
    if (field.enum) return `(${field.enum.map((value) => RegExp.escape(value)).join("|")})`;
    return "([^/]+)";
  });
  return new RegExp(`^${pattern.join("/")}$`);
}
type Fields<K extends Endpoint> = Static<(typeof endpoints)[K]["parameters"]>;
type Input<K extends Endpoint> = {
  [F in keyof Fields<K>]: Fields<K>[F] | ({} extends Pick<Fields<K>, F> ? undefined : never);
};
type Options = { signal?: AbortSignal | null | undefined };
type Args<K extends Endpoint> =
  {} extends Input<K> ? [input?: Input<K>, options?: Options] : [input: Input<K>, options?: Options];
type Reads<R extends ApiResults> = {
  [K in Endpoint]: <A extends Args<K>>(...args: A) => Promise<R[ApiResultKey<K, A[0]>]>;
};
type Catalog = typeof endpoints;
type Fetch = (path: string, init?: RequestInit) => Promise<Response>;

// Also serialized into the app head. No captures: the native shell and an app
// use the same URL encoder, response decoder and methods, with different fetches.
export function workspaceClient(request: Fetch, catalog: Catalog) {
  function append(query: URLSearchParams, key: string, value: unknown, encoding?: string) {
    if (encoding === "flag") {
      if (value) query.set(key, "1");
    } else if (Array.isArray(value)) {
      if (encoding === "csv") {
        if (value.length) query.set(key, value.join(","));
      } else for (const item of value) query.append(key, String(item));
    } else query.set(key, String(value));
  }
  function requireFields(name: Endpoint, input: Record<string, unknown>) {
    for (const key of catalog[name].parameters.required ?? []) {
      if (input[key] == null) throw new TypeError(`Expected ${key} for ${name}.`);
    }
  }
  function path(name: Endpoint, input: Record<string, unknown> = {}) {
    const { path, parameters } = catalog[name];
    requireFields(name, input);
    const fields = parameters.properties as Record<string, WireField>;
    const segments = path.split("/");
    const route = path.replace(/:(\w+)/g, (_, key: string) => {
      const value = input[key];
      if (
        fields[key]?.type === "integer"
          ? !Number.isSafeInteger(value)
          : typeof value !== "string" || !value || value === "." || value === ".."
      )
        throw new TypeError(`Invalid ${key} for ${name}.`);
      return encodeURIComponent(String(value));
    });
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(input)) {
      if (!Object.hasOwn(fields, key)) throw new TypeError(`Unknown ${name} parameter: ${key}`);
      if (value !== undefined && !segments.includes(`:${key}`)) append(query, key, value, fields[key]?.encoding);
    }
    return query.size ? `${route}?${query}` : route;
  }
  async function json(response: Response, signal?: AbortSignal | null) {
    try {
      if (response.ok) return await response.json();
      const text = await response.text();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      throw Object.assign(new Error(body?.error || `The host answered ${response.status}.`), {
        status: response.status,
        body,
      });
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  }
  const api = Object.fromEntries(
    Object.entries(catalog).map(([name, endpoint]) => [
      name,
      async (input: Record<string, unknown> = {}, { signal }: Options = {}) => {
        const response = await request(path(name as Endpoint, input), { signal: signal ?? null });
        return endpoint.result === "json" ? json(response, signal) : response;
      },
    ]),
  );
  const list = async ({ signal }: Options = {}) =>
    json(await request("/api/endpoints", { signal: signal ?? null }), signal);
  return { api: { ...api, list }, path, json };
}

export function createApi<R extends ApiResults>(request: Fetch) {
  const { api, path } = workspaceClient(request, endpoints);
  return { api: api as unknown as Reads<R>, path: <K extends Endpoint>(name: K, input: Input<K>) => path(name, input) };
}
