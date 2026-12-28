import type { AppCaller } from "./apps/fetch.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { callerScope } from "./core/operation-names.ts";
import type { Host } from "./host.ts";
import { proposal as validateProposal } from "./apps/validate.ts";
import { canPropose } from "./apps/catalog.ts";
import { describe } from "./operations.ts";
import { acceptsJson, refuse } from "./server-http.ts";
import { nearestOf } from "./store.ts";

interface Call {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  params: string[];
  body: unknown;
  caller: string | null;
  app?: AppCaller | undefined;
}

// Do not fire cancellation on the ordinary close event after a successful call.
export async function connected<T>(response: ServerResponse, run: (signal: AbortSignal) => Promise<T>) {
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

function parameter(url: URL, name: string) {
  const values = url.searchParams.getAll(name);
  if (values.length > 1) refuse(400, `Specify ${name} only once.`);
  return values[0];
}

type Namespace = "tools" | "controls";

function discoveryText(namespace: Namespace, word: string, descriptions: string) {
  if (word) return descriptions;
  const usage = `POST /api/${namespace}/<${namespace.slice(0, -1)}> with the JSON parameters and the header "Authorization: Bearer $APPLE_PI_TOKEN" returns the result, or the refusal with an error status. Add "Accept: application/json" for structured results or discovery.`;
  return [usage, descriptions].filter(Boolean).join("\n");
}

export function discoverOperations(host: Host, call: Call, namespace: Namespace) {
  const { url, request } = call;
  const word = parameter(url, "q")?.trim() ?? "";
  if (url.searchParams.has("host")) refuse(400, `GET /api/${namespace} is local.`);
  const matched = host[namespace].filter((o) =>
    `${o.name}\n${o.description}`.toLowerCase().includes(word.toLowerCase()),
  );
  const text = discoveryText(namespace, word, describe(matched));
  if (!acceptsJson(request)) return { text };
  const builtins = matched.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
    callerScope: callerScope(name),
  }));
  return { text, [namespace]: builtins };
}

function proposal(namespace: Namespace, view: string, caller: string | null, name: string, body: unknown) {
  if (caller !== null || !/^(file:\/[\S ]+@sha256:[0-9a-f]{64}|(entry|message):\S+)$/.test(view))
    refuse(
      400,
      "proposed_by names a view revision as file:<path>@sha256:<hex>, or the entry or message a view is written in, and only the human commits a proposal; nothing was done.",
    );
  if (namespace === "controls" || !canPropose(name)) refuse(400, `A view does not propose ${name}; nothing was done.`);
  const checked = validateProposal(name, body);
  if ("error" in checked) refuse(400, checked.error);
}

function checkNamespace(host: Host, name: string, namespace: Namespace, url: URL) {
  const builtin = host[namespace];
  if (!builtin.some((op) => op.name === name)) {
    const names = builtin.map((op) => op.name);
    refuse(404, `No HTTP ${namespace.slice(0, -1)} ${name}; ${nearestOf(name, names)}.`);
  }
  if (url.searchParams.has("revision") || url.searchParams.has("host"))
    refuse(400, `Calls to /api/${namespace} take JSON parameters, not host or revision query parameters.`);
}

export function invokeOperation(host: Host, call: Call, namespace: Namespace) {
  const { caller, body, request, response, url, params } = call;
  const name = params[0]!;
  checkNamespace(host, name, namespace, url);
  const view = parameter(url, "proposed_by");
  if (view !== undefined) proposal(namespace, view, caller, name, body);
  return connected(response, async (signal) => {
    // Live page SQL is deliberately observational. Recording a query on
    // every event would make the dashboard itself part of the activity.
    const audit = name === "introspect" && !call.app?.runId ? undefined : call.app;
    const result = await host.call(caller, name, body, signal, acceptsJson(request), audit);
    if (!view || !result.ref) return result;
    // A committed act still needs its provenance even if the client disconnected.
    const link = await host.call(null, "record", { from: result.ref, relation: "proposed-by", to: view });
    return { ...result, provenance: link.ref };
  });
}
