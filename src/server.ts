import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Host } from "./host.ts";
import { instrumentRoute } from "./instruments/routes.ts";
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

export function serve(host: Host, port: number, onStopRequested: () => void) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    try {
      if (await instrumentRoute(host, request, url, response)) return;
      if (await terminalRoute(host, request, url, response)) return;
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
        await host.startTrajectory(name, message || undefined);
        sendJson(response, 200, { ok: true });
      } else if (request.method === "POST" && path.startsWith("/api/trajectories/") && path.endsWith("/messages")) {
        const { text } = await readJson(request);
        await host.send(decodeURIComponent(path.split("/")[3]), text);
        sendJson(response, 200, { ok: true });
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
        sendJson(response, 200, host.createTask(goal, dir || undefined, parent ? Number(parent) : undefined));
      } else if (request.method === "POST" && /^\/api\/tasks\/\d+\/status$/.test(path)) {
        const { status, outcome } = await readJson(request);
        sendJson(response, 200, await host.setTaskStatus(Number(path.split("/")[3]), status, outcome || undefined));
      } else if (request.method === "POST" && path === "/api/messages") {
        sendJson(response, 200, await host.sendMessage(await readJson(request)));
      } else if (request.method === "POST" && path === "/api/checkpoint") {
        const { dir } = await readJson(request);
        sendJson(response, 200, await host.checkpoint(dir));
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

  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}/`,
        close: () => {
          server.closeAllConnections();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}
