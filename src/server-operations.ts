import type { IncomingMessage, ServerResponse } from "node:http";
import { callerScope, reservedOperationNames } from "./core/operation-names.ts";
import type { Host } from "./host.ts";
import { proposal as validateProposal } from "./instruments/validate.ts";
import { madeName, canPropose } from "./instruments/catalog.ts";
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

type Namespace = "tools" | "controls" | "operations";

function discoverCustom(host: Host, { response, caller, request }: Call, target: string | undefined, word: string) {
  const peer = target === undefined ? undefined : remote(host, target);
  if (peer) return connected(response, (signal) => host.discoverPublished(caller, peer, word, signal));
  const operations = host.madeDescriptions(word);
  if (target === undefined) {
    const descriptions = operations
      .map(
        ({ name, owner, task, state, description }) =>
          `${name} (by ${owner}${task === null ? "" : `, task ${task}`}${state === "stopped" ? ", stopped" : ""})\n  ${description}`,
      )
      .join("\n");
    const text = discoveryText("operations", word, descriptions);
    return acceptsJson(request) ? { text, operations } : { text };
  }
  const id = host.network?.network().self.id ?? "local";
  const text = operations.map((o) => `${id}/${o.name}?revision=${o.revision}\n  ${o.description}`).join("\n");
  return { host: id, text, operations };
}

function discoveryText(namespace: Namespace, word: string, descriptions: string) {
  if (word) return descriptions;
  const usage = `POST /api/${namespace}/<${namespace.slice(0, -1)}> with the JSON parameters and the header "Authorization: Bearer $APPLE_PI_TOKEN" returns the result, or the refusal with an error status. Add "Accept: application/json" for structured results or discovery.`;
  return [usage, descriptions].filter(Boolean).join("\n");
}

export function discoverOperations(host: Host, call: Call, namespace: Namespace) {
  const { url, request } = call;
  const word = parameter(url, "q")?.trim() ?? "";
  const target = parameter(url, "host");
  if (namespace === "operations") return discoverCustom(host, call, target, word);
  if (target !== undefined) refuse(400, `GET /api/${namespace} is local; only /api/operations accepts a host query.`);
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
  if (caller !== null || !/^(file:\/\S+@sha256:[0-9a-f]{64}|(entry|message):\S+)$/.test(view))
    refuse(
      400,
      "proposed_by names a view revision as file:<path>@sha256:<hex>, or the entry or message a view is written in, and only the human commits a proposal; nothing was done.",
    );
  if (namespace === "controls" || (namespace === "tools" && !canPropose(name)))
    refuse(400, `A view does not propose ${name}; nothing was done.`);
  const checked = validateProposal(name, body);
  if ("error" in checked) refuse(400, checked.error);
}

function checkNamespace(host: Host, name: string, namespace: Namespace, url: URL) {
  if (namespace === "operations") {
    if (!madeName.test(name) || reservedOperationNames.includes(name)) refuse(404, `No operation ${name}.`);
    if (url.searchParams.has("host")) refuse(400, "Use POST /api/operations/<host>/<name> for a published operation.");
    return;
  }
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
  const name = params.at(-1)!;
  const target = params.length === 2 ? params[0] : undefined;
  checkNamespace(host, name, namespace, url);
  const revision = parameter(url, "revision");
  const view = parameter(url, "proposed_by");
  if (view !== undefined) {
    if (target !== undefined || revision !== undefined)
      refuse(400, "A qualified or pinned call cannot include proposed_by.");
    proposal(namespace, view, caller, name, body);
  }
  const json = acceptsJson(request);
  return connected(response, async (signal) => {
    const result =
      namespace === "operations"
        ? await host.callCustom(
            caller,
            name,
            body,
            target === undefined ? undefined : remote(host, target),
            revision,
            signal,
            json,
          )
        : await host.call(caller, name, body, signal, json);
    if (!view || !result.ref) return result;
    // A committed act still needs its provenance even if the client disconnected.
    const link = await host.call(null, "record", { from: result.ref, relation: "proposed-by", to: view });
    return { ...result, provenance: link.ref };
  });
}
