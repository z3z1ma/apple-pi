import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Host } from "./host.ts";
import { instrumentRoute } from "./instruments/routes.ts";
import { inferenceRoute } from "./inference-routes.ts";
import { terminalRoute } from "./terminal-routes.ts";

const root = join(import.meta.dirname, "..");
const files: Record<string, [string, string]> = {
  "/": [join(root, "src/ui/index.html"), "text/html"],
  "/app.js": [join(root, "dist/ui/app.js"), "text/javascript"],
};

export async function readJson(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

export function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

const shell = (value: string) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);

const secret = () => randomBytes(32).toString("base64url");

// Requests carry either the human's session cookie or a trajectory's bearer token; both live only in this
// process's memory. The trajectory is null for the human and undefined when the request has no valid identity.
function identify(request: IncomingMessage, cookie: string, sessions: Set<string>, host: Host) {
  const session = new RegExp(`(?:^|;\\s*)${cookie}=([^;]+)`).exec(request.headers.cookie ?? "")?.[1];
  if (session && sessions.has(session)) return { trajectory: null };
  const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
  const trajectory = token && host.trajectoryOf(token);
  return trajectory ? { trajectory } : undefined;
}

export function serve(host: Host, port: number, onStopRequested: () => void) {
  const codes = new Set<string>();
  const sessions = new Set<string>();
  let cookie = "";
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    try {
      const code = url.searchParams.get("code");
      if (request.method === "GET" && path === "/" && code !== null) {
        if (!codes.delete(code)) return sendJson(response, 401, { error: "This launch code is used or unknown; press Enter in the launcher's terminal to open a new view." });
        const session = secret();
        sessions.add(session);
        response.writeHead(303, { location: "/", "set-cookie": `${cookie}=${session}; HttpOnly; SameSite=Strict; Path=/` });
        return response.end();
      }
      const caller = identify(request, cookie, sessions, host);
      if (!caller) return sendJson(response, 401, { error: "No valid identity: open the UI from the launcher's terminal, or present a trajectory token." });
      if (path.startsWith("/api/ops/") && request.method === "POST") {
        const result = await host.call(caller.trajectory, path.slice("/api/ops/".length), await readJson(request));
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        return response.end(`${result.text}\n`);
      }
      if (caller.trajectory !== null && request.method !== "GET") return sendJson(response, 403, { error: "Only the human can do this." });
      if (await instrumentRoute(host, request, url, response)) return;
      if (await terminalRoute(host, request, url, response)) return;
      if (await inferenceRoute(host, request, url, response)) return;
      const file = files[path];
      if (request.method === "GET" && file) {
        response.writeHead(200, { "content-type": file[1] });
        response.end(await readFile(file[0]));
      } else if (request.method === "GET" && path === "/api/events") {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const write = (event: unknown) => response.write(`data: ${JSON.stringify(event)}\n\n`);
        write({ type: "state", state: host.state() });
        const unsubscribe = host.subscribe(write);
        request.on("close", unsubscribe);
      } else if (request.method === "GET" && path === "/api/state") {
        sendJson(response, 200, host.state());
      } else if (request.method === "GET" && path.startsWith("/api/trajectories/") && path.endsWith("/entries")) {
        const name = decodeURIComponent(path.split("/")[3]);
        sendJson(response, 200, host.entries(name));
      } else if (request.method === "POST" && path === "/api/trajectories") {
        const { name, message } = await readJson(request);
        sendJson(response, 200, await host.call(null, "start", { name, message: message ?? "" }));
      } else if (request.method === "POST" && path.startsWith("/api/trajectories/") && path.endsWith("/messages")) {
        const { text } = await readJson(request);
        sendJson(response, 200, await host.send(decodeURIComponent(path.split("/")[3]), text));
      } else if (request.method === "POST" && path.startsWith("/api/trajectories/") && path.endsWith("/stop")) {
        await host.stopTrajectory(decodeURIComponent(path.split("/")[3]));
        sendJson(response, 200, { ok: true });
      } else if (request.method === "POST" && path.startsWith("/api/trajectories/") && path.endsWith("/model")) {
        const { model, effort } = await readJson(request);
        await host.setModel(decodeURIComponent(path.split("/")[3]), { model: model || undefined, effort: effort || undefined });
        sendJson(response, 200, { ok: true });
      } else if (request.method === "POST" && path === "/api/bash/budget") {
        const { total } = await readJson(request);
        host.setBashBudget(Number(total));
        sendJson(response, 200, host.state().bash);
      } else if (request.method === "POST" && /^\/api\/commands\/\d+\/cancel$/.test(path)) {
        host.cancelCommand(Number(path.split("/")[3]));
        sendJson(response, 200, { ok: true });
      } else if (request.method === "GET" && /^\/api\/tasks\/\d+\/messages$/.test(path)) {
        sendJson(response, 200, host.taskMessages(Number(path.split("/")[3])));
      } else if (request.method === "POST" && path === "/api/tasks") {
        const { goal, path: dir, parent } = await readJson(request);
        sendJson(response, 200, await host.call(null, "create_task", { goal, path: dir || undefined, parent: parent ? Number(parent) : undefined }));
      } else if (request.method === "POST" && /^\/api\/tasks\/\d+\/status$/.test(path)) {
        const { status, outcome } = await readJson(request);
        sendJson(response, 200, await host.setTaskStatus(Number(path.split("/")[3]), status, outcome || undefined));
      } else if (request.method === "POST" && path === "/api/messages") {
        sendJson(response, 200, await host.call(null, "send", await readJson(request)));
      } else if (request.method === "POST" && path === "/api/checkpoint") {
        const { dir } = await readJson(request);
        const written = await host.checkpoint(dir);
        const restore = `APPLE_PI_STATE_DIR=<empty state directory> node ${shell(join(root, "src/main.ts"))} restore ${shell(written.dir)}`;
        sendJson(response, 200, { ...written, restore });
      } else if (request.method === "POST" && path === "/api/host/stop") {
        sendJson(response, 200, { ok: true });
        onStopRequested();
      } else {
        sendJson(response, 404, { error: "not found" });
      }
    } catch (error) {
      sendJson(response, 400, { error: (error as Error).message });
    }
  });

  return new Promise<{ url: string; launch: () => string; close: () => Promise<void> }>((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      const origin = `http://127.0.0.1:${port}`;
      const url = `${origin}/`;
      cookie = `apple_pi_${port}`;
      host.serving(origin);
      resolve({
        url,
        // A single-use code that the first request exchanges for the human's session cookie.
        launch: () => {
          const code = secret();
          codes.add(code);
          return `${url}?code=${code}`;
        },
        close: () => {
          server.closeAllConnections();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}
