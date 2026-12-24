import type { IncomingMessage, ServerResponse } from "node:http";
import { callerScope, httpTool } from "./core/operation-names.ts";
import type { Host } from "./host.ts";
import { madeName, nonProposable, proposable } from "./instruments/catalog.ts";
import { describe } from "./operations.ts";
import { peerAlias, standalonePeer } from "./peer-address.ts";
import { acceptsJson, refuse } from "./server-http.ts";
import { nearestOf } from "./store.ts";

interface Call {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  params: string[];
  body: unknown;
  caller: string | null;
}

// Do not fire cancellation on the ordinary close event after a successful call.
async function connected<T>(response: ServerResponse, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (response.destroyed) abort();
  response.once("close", abort);
  try {
    controller.signal.throwIfAborted();
    return await run(controller.signal);
  } finally {
    response.off("close", abort);
  }
}

// Resolve the address before choosing a local or published operation. Neither an
// unknown alias nor an offline destination may fall back to a same-named program.
function remote(host: Host, target: string) {
  if (host.network) {
    const id = host.network.mail.routes.host(target);
    return id === host.network.network().self.id ? undefined : id;
  }
  const self = standalonePeer();
  if (target !== self.id && target !== peerAlias(self)) refuse(400, "Remote operations require a network peer.");
  return undefined;
}

function parameter(url: URL, name: string) {
  const values = url.searchParams.getAll(name);
  if (values.length > 1) refuse(400, `Specify ${name} only once.`);
  return values[0];
}

type Namespace = "tools" | "ops";

function discoverCustom(host: Host, response: ServerResponse, caller: string | null, target: string, word: string) {
  const peer = remote(host, target);
  if (peer) return connected(response, (signal) => host.discoverPublished(caller, peer, word, signal));
  const operations = host.madeDescriptions(word);
  const id = host.network?.network().self.id ?? "local";
  const text = operations.map((o) => `${id}/${o.name}?revision=${o.revision}\n  ${o.description}`).join("\n");
  return { host: id, text, operations };
}

function discoveryText(host: Host, namespace: Namespace, word: string, descriptions: string) {
  const tools = namespace === "tools";
  const usage = `POST /api/${namespace}/<${tools ? "tool" : "operation"}> with the JSON parameters and the header "Authorization: Bearer $APPLE_PI_TOKEN" returns the result, or the refusal with an error status. Add "Accept: application/json" for structured results or discovery.`;
  return [word ? "" : usage, descriptions, tools ? "" : host.madeHelp(word).trimStart()].filter(Boolean).join("\n");
}

export function discoverOperations(host: Host, { url, request, response, caller }: Call, namespace: Namespace = "ops") {
  const word = url.searchParams.get("q")?.trim() ?? "";
  const target = parameter(url, "host");
  if (target !== undefined) {
    if (namespace === "tools") refuse(400, "Tools run locally. Supply a host in the tool parameters where supported.");
    return discoverCustom(host, response, caller, target, word);
  }
  const tools = namespace === "tools";
  const builtin = tools ? host.operations.filter((o) => httpTool(o.name)) : host.controls;
  const matched = builtin.filter((o) => `${o.name}\n${o.description}`.toLowerCase().includes(word.toLowerCase()));
  const text = discoveryText(host, namespace, word, describe(matched));
  if (!acceptsJson(request)) return { text };
  const builtins = matched.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
    callerScope: callerScope(name),
  }));
  return tools ? { text, tools: builtins } : { text, operations: [...builtins, ...host.madeDescriptions(word)] };
}

function proposal(host: Host, view: string, caller: string | null, name: string) {
  if (caller !== null || !/^(file:\/\S+@sha256:[0-9a-f]{64}|(entry|message):\S+)$/.test(view))
    refuse(
      400,
      "proposed_by names a view revision as file:<path>@sha256:<hex>, or the entry or message a view is written in, and only the human commits a proposal; nothing was done.",
    );
  if (
    nonProposable.has(name) ||
    ([...host.operations, ...host.controls].some((o) => o.name === name) && !(proposable as string[]).includes(name))
  )
    refuse(400, `A view does not propose ${name}; nothing was done.`);
}

function checkNamespace(host: Host, name: string, namespace: Namespace, url: URL) {
  const builtin = host.operations.some((op) => op.name === name);
  if (namespace === "ops") {
    if (builtin) refuse(404, `No operation ${name}.`);
    return;
  }
  if (!builtin || !httpTool(name)) {
    const tools = host.operations.map((op) => op.name).filter(httpTool);
    refuse(404, `No HTTP tool ${name}; ${nearestOf(name, tools)}.`);
  }
  if (url.searchParams.has("revision") || url.searchParams.has("host"))
    refuse(400, "Tool calls take their parameters in the JSON body, not host or revision query parameters.");
}

export function invokeOperation(host: Host, call: Call, namespace: Namespace = "ops") {
  const { caller, body, request, response, url, params } = call;
  const name = params.at(-1)!;
  const target = params.length === 2 ? params[0] : undefined;
  checkNamespace(host, name, namespace, url);
  if (url.searchParams.has("host")) refuse(400, "Use POST /api/ops/<host>/<name> for a published operation.");
  const revision = parameter(url, "revision");
  const view = parameter(url, "proposed_by");
  const json = acceptsJson(request);
  return connected(response, async (signal) => {
    if (target !== undefined || revision !== undefined) {
      if (view !== undefined || !madeName.test(name))
        refuse(400, "A qualified or pinned call must name a custom operation, without proposed_by.");
      const peer = target === undefined ? undefined : remote(host, target);
      return host.callCustom(caller, name, body, peer, revision, signal, json);
    }
    if (view !== undefined) proposal(host, view, caller, name);
    const result = await host.call(caller, name, body, signal, json);
    if (!view || !result.ref) return result;
    // A committed act still needs its provenance even if the client disconnected.
    const link = await host.call(null, "link", { from: result.ref, relation: "proposed-by", to: view });
    return { ...result, provenance: link.ref };
  });
}
