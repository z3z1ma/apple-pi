import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { Host } from "./host.ts";
import { readJson, sendJson } from "./server.ts";

const xtermCss = createRequire(import.meta.url).resolve("@xterm/xterm/css/xterm.css");

// Terminal bytes travel only on a view's own stream and its own input posts, never on the shared event stream.
export async function terminalRoute(host: Host, request: IncomingMessage, url: URL, response: ServerResponse) {
  const path = url.pathname;
  const [, , , id, action] = path.split("/");
  if (request.method === "GET" && path === "/xterm.css") {
    response.writeHead(200, { "content-type": "text/css" });
    response.end(await readFile(xtermCss));
  } else if (request.method === "POST" && path === "/api/terminals") {
    const { view } = await readJson(request);
    sendJson(response, 200, { id: await host.terminals.openForHuman(view) });
  } else if (request.method === "GET" && path.startsWith("/api/terminals/") && action === "stream") {
    const detach = host.terminals.attach(id, url.searchParams.get("view") ?? "", (event) => response.write(`data: ${JSON.stringify(event)}\n\n`));
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    request.on("close", detach);
  } else if (request.method === "POST" && path.startsWith("/api/terminals/") && action) {
    const { view, ...body } = await readJson(request);
    await host.terminals.humanAction(id, view, action, body);
    sendJson(response, 200, { ok: true });
  } else return false;
  return true;
}
