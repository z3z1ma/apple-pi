import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { stateChanges } from "./changes.ts";
import { type Host, type HostEvent, type HostState } from "./host.ts";
import { describe } from "./operations.ts";
import {
  choose,
  listInstruments,
  openChoices,
  pathFacts,
  readTaskFile,
  readViewSource,
  reportViewError,
  taskFiles,
  taskSummary,
  viewChoices,
  viewNamed,
  watchPaths,
} from "./instruments/files.ts";
import { showViews } from "./instruments/sources.ts";
import { proposable } from "./instruments/catalog.ts";

import { resourceFile, runtimeCommand } from "./layout.ts";
// The page and its bundle hold no workspace data, so any request on the server's own host gets them.
const page: [string, string] = [resourceFile("ui/index.html"), "text/html"];
const files: Record<string, [string, string]> = {
  "/": page,
  "/app.js": [resourceFile("dist/ui/app.js"), "text/javascript"],
  "/app.css": [resourceFile("dist/ui/app.css"), "text/css"],
  "/app.js.map": [resourceFile("dist/ui/app.js.map"), "application/json"],
  "/app.css.map": [resourceFile("dist/ui/app.css.map"), "application/json"],
  // The host's components for an agent's HTML page, which the page's own frame cannot fetch; the page sends them to it.
  "/frame.js": [resourceFile("dist/ui/frame.js"), "text/javascript"],
  "/frame.css": [resourceFile("dist/ui/frame.css"), "text/css"],
};
// Each view of the workspace has its own address, and every one of them is the same page.
const staticFile = (path: string): [string, string] | undefined =>
  files[path] ??
  (/^\/((agent|t|task|terminal)\/[^/]+|view\/[^/]+\/[^/]+|timeline|tasks)$/.test(path)
    ? page
    : /^\/fonts\/[\w.-]+\.woff2?$/.test(path)
      ? [resourceFile(`dist/ui/fonts/${basename(path)}`), `font/${path.split(".").pop()}`]
      : /^\/(chunks|frame-drawing)\/[\w.-]+\.js(\.map)?$/.test(path)
        ? [resourceFile(`dist/ui${path}`), path.endsWith(".map") ? "application/json" : "text/javascript"]
        : undefined);

async function readBody(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
}

async function readJson(request: IncomingMessage) {
  const body = await readBody(request);
  return body ? JSON.parse(body) : {};
}

function send(response: ServerResponse, status: number, type: string, body: string | Buffer) {
  response.writeHead(status, { "content-type": type });
  response.end(body);
}

const requestAcceptsJson = (request: IncomingMessage) => request.headers.accept?.includes("application/json") ?? false;

const sendJson = (response: ServerResponse, status: number, value: unknown) =>
  send(response, status, "application/json", JSON.stringify(value));

// An event stream is one JSON event per line, for as long as the request stays open.
const openEvents = (response: ServerResponse) =>
  response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
const writeEvent = (response: ServerResponse) => (event: unknown) => response.write(`${JSON.stringify(event)}\n`);

const refuse = (status: number, message: string): never => {
  throw Object.assign(new Error(message), { status });
};

const shell = (value: string) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);

const secret = () => randomBytes(32).toString("base64url");

interface Call {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  params: string[];
  body: any;
  // The calling trajectory's name, or null for the human.
  caller: string | null;
}

// The human holds a bearer token that the page got for a single-use launch code; trajectories hold their own
// bearer tokens. Both live only in this process's memory. A trajectory may read and call operations; every
// other write is the human's.
export function serve(host: Host, port: number, onStopRequested: () => void) {
  const codes = new Set<string>();
  const humans = new Set<string>();
  let origin = "";
  // Explicit HTTPS reverse-proxy origin, e.g. Tailscale Serve. Never trust forwarded headers.
  const publicOrigin = process.env.APPLE_PI_PUBLIC_ORIGIN;
  if (publicOrigin && (new URL(publicOrigin).protocol !== "https:" || new URL(publicOrigin).origin !== publicOrigin))
    throw new Error("APPLE_PI_PUBLIC_ORIGIN must be an HTTPS origin without a path.");

  const routes: [string, RegExp, (call: Call) => unknown][] = [
    ["GET", /^\/api\/state$/, () => host.state()],
    ["GET", /^\/api\/models$/, () => host.models],
    [
      "GET",
      /^\/api\/events$/,
      ({ request, response }) => {
        openEvents(response);
        // A page that reads slower than the host changes holds no queue here: while its socket is full, only the latest
        // state and each agent's latest partial wait, and an entry is dropped, since the state's last_seq tells the page
        // to read it.
        let sent = host.state();
        let stalled = false;
        let latest: HostState | null = null;
        const partials = new Map<string, HostEvent>();
        const write = (event: unknown) => {
          if (!response.write(`${JSON.stringify(event)}\n`) && !stalled) {
            stalled = true;
            response.once("drain", drain);
          }
        };
        const send = (state: HostState) => {
          write({ type: "state", changes: stateChanges(sent, state) });
          sent = state;
        };
        function drain() {
          stalled = false;
          const waiting = [...partials.values()];
          partials.clear();
          if (latest) send(latest);
          latest = null;
          waiting.forEach(write);
        }
        write({ type: "state", state: sent });
        host.partials().forEach(write);
        request.on(
          "close",
          host.subscribe((event) => {
            if (!stalled) return event.type === "state" ? send(event.state) : write(event);
            if (event.type === "state") latest = event.state;
            else
              partials.set(
                event.trajectory,
                event.type === "partial" ? event : { type: "partial", trajectory: event.trajectory, event: null },
              );
          }),
        );
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)$/,
      ({ params: [key] }) => host.store.record(key) ?? refuse(404, `No agent ${key}.`),
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/entries$/,
      ({ params: [key], url }) => {
        // A window of the record: the entries after a seq, or `count` of them before a seq, around an entry, or at the end.
        const count = url.searchParams.get("count");
        if (count === null) return host.entries(key);
        const seq = (name: string) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined);
        const id = host.store.record(key)?.id ?? host.store.requireTrajectory(key).id;
        return host.store.transcriptWindow(
          id,
          {
            after: seq("after"),
            before: seq("before"),
            at: seq("at"),
            around: url.searchParams.get("around") ?? undefined,
          },
          Number(count),
        );
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/edits$/,
      ({ params: [key] }) => host.store.stackEdits(host.store.record(key)?.id ?? host.store.requireTrajectory(key).id),
    ],
    [
      "GET",
      /^\/api\/score$/,
      ({ url }) => {
        const number = (name: string) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined);
        return host.store.score(
          { from: number("from"), to: number("to") },
          number("buckets") ?? 1,
          number("pitch") ?? 1,
        );
      },
    ],
    ["GET", /^\/api\/trajectories\/([^/]+)\/inferences$/, ({ params: [name] }) => host.store.inferences(name)],
    ["GET", /^\/api\/trajectories\/([^/]+)\/commands$/, ({ params: [name] }) => host.store.commands(name)],
    ["GET", /^\/api\/trajectories\/([^/]+)\/script-calls$/, ({ params: [name] }) => host.store.scriptCalls(name)],
    ["GET", /^\/api\/timeline$/, () => host.store.timeline()],
    [
      "GET",
      /^\/api\/inferences\/(\d+)\/stack$/,
      ({ params: [id], response }) => {
        const { stack, sha256, recorded, wire } = host.dispatched(Number(id)) ?? refuse(404, `No inference ${id}.`);
        response.setHeader("x-request-sha256", recorded);
        if (wire) response.setHeader("x-wire-sha256", wire);
        return sha256 === recorded
          ? stack
          : refuse(
              409,
              `The request rebuilt for inference ${id} is not what was dispatched: its sha256 is ${sha256}, the one recorded at dispatch ${recorded}.`,
            );
      },
    ],
    [
      "GET",
      /^\/api\/entries\/([^/]+)$/,
      ({ params: [id] }) => host.store.entryOwner(id) ?? refuse(404, `No entry ${id}.`),
    ],
    ["GET", /^\/api\/path$/, ({ url }) => pathFacts(host, url.searchParams.get("path") ?? "")],
    ["GET", /^\/api\/mentions$/, ({ url }) => host.store.mentions(url.searchParams.get("text") ?? "")],
    ["GET", /^\/api\/tasks\/(\d+)$/, ({ params: [id] }) => taskSummary(host, Number(id))],
    [
      "GET",
      /^\/api\/observations$/,
      ({ url }) => host.store.observations(Number(url.searchParams.get("before")) || undefined),
    ],
    [
      "GET",
      /^\/api\/observations\/(\d+)$/,
      ({ params: [id] }) => host.store.observations(undefined, Number(id))[0] ?? refuse(404, `No observation ${id}.`),
    ],
    [
      "GET",
      /^\/api\/messages\/(\d+)$/,
      ({ params: [id] }) => host.store.message(Number(id)) ?? refuse(404, `No message ${id}.`),
    ],
    ["GET", /^\/api\/tasks\/(\d+)\/messages$/, ({ params: [id] }) => host.store.taskMessages(Number(id))],
    [
      "GET",
      /^\/api\/tasks\/(\d+)\/files$/,
      ({ params: [id], url }) =>
        taskFiles(
          host,
          Number(id),
          url.searchParams.get("path") ?? "",
          Number(url.searchParams.get("count")) || Infinity,
        ),
    ],
    [
      "GET",
      /^\/api\/tasks\/(\d+)\/links$/,
      ({ params: [id], url }) => host.store.taskLinks(Number(id), Number(url.searchParams.get("count")) || -1),
    ],
    ["GET", /^\/api\/tasks\/(\d+)\/instruments$/, ({ params: [id] }) => listInstruments(host, Number(id))],
    ["GET", /^\/api\/choices\/open$/, () => openChoices(host)],
    // A view reference as read where it was written; an agent's own reference is read from its own directory.
    [
      "GET",
      /^\/api\/view$/,
      ({ url, caller }) =>
        viewNamed(
          host,
          url.searchParams.get("ref") ?? "",
          url.searchParams.get("from") ??
            (caller ? join(host.agentsRoot, host.store.requireTrajectory(caller).id) : null),
        ),
    ],
    ["GET", /^\/api\/choices$/, ({ url }) => viewChoices(host, url.searchParams.get("view") ?? "")],
    [
      "GET",
      /^\/api\/file$/,
      async ({ url, response }) => {
        const file = await readTaskFile(host, url.searchParams.get("path") ?? "");
        response.writeHead(200, {
          "content-type": file.type,
          "x-revision": file.revision,
          "x-content-type-options": "nosniff",
          "content-security-policy": "sandbox",
        });
        response.end(file.bytes);
      },
    ],
    [
      "GET",
      /^\/api\/terminals\/([^/]+)\/stream$/,
      ({ request, response, url, params: [id] }) => {
        // Terminal bytes travel only on a view's own stream, never on the shared event stream.
        request.on("close", host.terminals.attach(id, url.searchParams.get("view") ?? "", writeEvent(response)));
        openEvents(response);
      },
    ],
    [
      "GET",
      /^\/api\/ops$/,
      ({ url }) => {
        const word = url.searchParams.get("q")?.trim() ?? "";
        const own = [...host.operations, ...host.controls];
        if (!word)
          return {
            text: `POST /api/ops/<operation> with the JSON parameters and the header "Authorization: Bearer $APPLE_PI_TOKEN" returns the result, or the refusal with an error status.\n${describe(own)}${host.madeHelp("")}`,
          };
        const matched = own.filter((o) => `${o.name}\n${o.description}`.toLowerCase().includes(word.toLowerCase()));
        return { text: [matched.length ? describe(matched) : "", host.madeHelp(word)].filter(Boolean).join("\n") };
      },
    ],
    [
      "POST",
      /^\/api\/ops\/([^/]+)$/,
      async ({ params: [requestedName], body, caller, request, response, url }) => {
        // Legacy HTTP consumers use the same read-only operation, including proposal restrictions.
        const name = requestedName === "workspace_sql" ? "introspect" : requestedName;
        // A client that goes away ends its call's work, such as a query still running.
        const gone = new AbortController();
        response.on("close", () => gone.abort());
        // An act a view proposed and the human committed: the record it made is linked, by the human, to the view's revision.
        const view = url.searchParams.get("proposed_by");
        if (view !== null && (caller !== null || !/^(file:\/\S+@sha256:[0-9a-f]{64}|(entry|message):\S+)$/.test(view)))
          refuse(
            400,
            "proposed_by names a view revision as file:<path>@sha256:<hex>, or the entry or message a view is written in, and only the human commits a proposal; nothing was done.",
          );
        if (
          view !== null &&
          [...host.operations, ...host.controls].some((o) => o.name === name) &&
          !(proposable as string[]).includes(name)
        )
          refuse(400, `A view does not propose ${name}; nothing was done.`);
        const result = await host.call(caller, name, body, gone.signal, requestAcceptsJson(request));
        if (!view || !result.ref) return result;
        const link = await host.call(null, "link", { from: result.ref, relation: "proposed-by", to: view });
        return { ...result, provenance: link.ref };
      },
    ],
    ["POST", /^\/api\/stop$/, async () => (await host.stopAll(), {})],
    ["POST", /^\/api\/services$/, ({ body }) => host.answerServices(body.start === true)],
    [
      "POST",
      /^\/api\/trajectories\/([^/]+)\/model$/,
      async ({ params: [name], body: { model, effort } }) => (
        await host.setModel(name, { model: model || undefined, effort: effort || undefined }),
        {}
      ),
    ],
    ["POST", /^\/api\/bash\/budget$/, ({ body }) => (host.setBashBudget(Number(body.total)), host.state().bash)],
    ["POST", /^\/api\/commands\/(\d+)\/cancel$/, ({ params: [id] }) => (host.cancelCommand(Number(id)), {})],
    ["POST", /^\/api\/choices$/, ({ body }) => choose(host, body)],
    ["POST", /^\/api\/views\/errors$/, ({ body }) => reportViewError(host, body)],
    [
      "POST",
      /^\/api\/views\/read$/,
      ({ body, response }) => {
        // A page that goes away no longer waits for a command it asked for.
        const gone = new AbortController();
        response.on("close", () => gone.abort());
        return readViewSource(host, body, gone.signal);
      },
    ],
    [
      "POST",
      /^\/api\/views\/data$/,
      async ({ body, response }) => {
        // Each source of the views a page shows, as it gives a new value, for as long as the page asks; a source shared
        // with the stream this one replaces is not read again.
        let gone = false;
        response.on("close", () => (gone = true));
        const sent: unknown[] = [];
        let write: (event: unknown) => void = (event) => void sent.push(event);
        const close = await showViews(
          host,
          Array.isArray(body.views) ? body.views.map(String) : [],
          (view, name, outcome) => write({ view, name, ...outcome }),
        );
        if (gone) return close();
        response.on("close", close);
        openEvents(response);
        response.flushHeaders();
        write = writeEvent(response);
        sent.forEach(write);
      },
    ],
    [
      "GET",
      /^\/api\/watch$/,
      async ({ request, response, url }) => {
        // One event, naming the path as asked, per change in a directory a page's view reads, for as long as the page asks.
        const paths = [
          ...url.searchParams.getAll("flat").map((path) => ({ path, deep: false })),
          ...url.searchParams.getAll("deep").map((path) => ({ path, deep: true })),
        ];
        const close = await watchPaths(host, paths, (path) => writeEvent(response)({ path }));
        if (request.destroyed) return close();
        openEvents(response);
        request.on("close", close);
      },
    ],
    [
      "POST",
      /^\/api\/checkpoint$/,
      async ({ body }) => {
        const written = await host.checkpoint(body.dir);
        return {
          ...written,
          restore: `APPLE_PI_STATE_DIR=<empty state directory> ${runtimeCommand("main")} restore ${shell(written.dir)}`,
        };
      },
    ],
    ["GET", /^\/api\/terminals\/([^/]+)$/, ({ params: [id] }) => host.terminals.record(id)],
    ["POST", /^\/api\/terminals$/, async ({ body }) => ({ id: await host.terminals.openForHuman(body.view) })],
    [
      "POST",
      /^\/api\/terminals\/([^/]+)\/([a-z]+)$/,
      async ({ params: [id, action], body: { view, ...rest } }) => (
        await host.terminals.humanAction(id, view, action, rest),
        {}
      ),
    ],
    ["POST", /^\/api\/host\/stop$/, () => (setImmediate(onStopRequested), {})],
  ];

  function identify(request: IncomingMessage) {
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (!token) return undefined;
    return humans.has(token) ? null : host.trajectoryOf(token);
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", origin);
    const path = url.pathname;
    // Programs read operation results as plain text; the page asks for JSON.
    const plain = /^\/api\/ops(\/|$)/.test(path) && !requestAcceptsJson(request);
    try {
      // A page on another site or port, or a rebound DNS name, never reaches past this.
      const requestOrigin =
        `http://${request.headers.host}` === origin
          ? origin
          : publicOrigin && request.headers.host === new URL(publicOrigin).host
            ? publicOrigin
            : null;
      if (!requestOrigin) refuse(403, `This server answers only to ${origin}.`);
      if (request.headers.origin !== undefined && request.headers.origin !== requestOrigin)
        refuse(403, `Requests from ${request.headers.origin} are refused.`);
      const file = staticFile(path);
      // The page frames only agent-made HTML pages it posts to /frame, and nothing an agent wrote (an image, a font, a
      // chart's data) can make the page fetch from anywhere but this server.
      if (file === page)
        response.setHeader(
          "content-security-policy",
          "frame-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self'; connect-src 'self'; object-src 'none'",
        );
      // An agent-made HTML page, as the page posts it into its frame: an opaque origin with no storage and no network,
      // not even this server, in force before its first byte. The connection allowlist closes what no content security
      // policy governs in Chrome: <link rel=prerender>, WebRTC, the frame navigating itself.
      if (request.method === "POST" && path === "/frame") {
        // Desktop system webviews do not yet have verified Connection-Allowlist isolation.
        if (process.env.APPLE_PI_DESKTOP === "1")
          refuse(403, "Custom HTML frames are disabled in the desktop webview; use the browser host.");
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy":
            "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'",
          "connection-allowlist": "()",
        });
        return response.end(new URLSearchParams(await readBody(request)).get("doc"));
      }
      if (request.method === "GET" && file) return send(response, 200, file[1], await readFile(file[0]));
      if (request.method === "POST" && path === "/api/session") {
        if (!codes.delete((await readJson(request)).code))
          refuse(401, "This launch code is used or unknown; press Enter in the host's terminal to open a new view.");
        const token = secret();
        humans.add(token);
        return sendJson(response, 200, { token });
      }
      const caller = identify(request);
      if (caller === undefined)
        return refuse(401, "No valid identity: open a view from the host's terminal, or present a trajectory token.");
      for (const [method, pattern, handle] of routes) {
        const match = request.method === method && pattern.exec(path);
        if (!match) continue;
        if (caller !== null && method !== "GET" && !path.startsWith("/api/ops/"))
          refuse(403, "Only the human can do this.");
        const body = method === "POST" ? await readJson(request) : undefined;
        const value = await handle({
          request,
          response,
          url,
          params: match.slice(1).map(decodeURIComponent),
          body,
          caller,
        });
        if (response.headersSent) return;
        return plain
          ? send(response, 200, "text/plain; charset=utf-8", `${(value as { text: string }).text}\n`)
          : sendJson(response, 200, value);
      }
      refuse(404, "Not found.");
    } catch (error) {
      const { message, status = 400 } = error as Error & { status?: number };
      if (response.headersSent) return response.end();
      if (plain) send(response, status, "text/plain; charset=utf-8", `${message}\n`);
      else sendJson(response, status, { error: message });
    }
  });

  return new Promise<{ url: string; launch: () => string; close: () => Promise<void> }>((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      host.serving(origin);
      resolve({
        url: `${origin}/`,
        // The code is in the fragment, which browsers never send to a server; the page exchanges it once for a token.
        launch: () => {
          const code = secret();
          codes.add(code);
          return `${origin}/#code=${code}`;
        },
        close: () => {
          server.closeAllConnections();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}
