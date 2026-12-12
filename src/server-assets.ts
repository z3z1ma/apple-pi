// Public UI assets and isolated frame documents. The caller has already checked the request origin.
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import { resourceFile } from "./layout.ts";
import { readBody, send, refuse } from "./server-http.ts";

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
  (/^\/((agent|t|task|terminal)\/[^/]+|view\/[^/]+\/[^/]+|timeline|tasks|observations(?:\/\d+)?|changes|files)$/.test(
    path,
  )
    ? page
    : /^\/fonts\/[\w.-]+\.woff2?$/.test(path)
      ? [resourceFile(`dist/ui/fonts/${basename(path)}`), `font/${path.split(".").pop()}`]
      : /^\/(chunks|frame-drawing)\/[\w.-]+\.js(\.map)?$/.test(path)
        ? [resourceFile(`dist/ui${path}`), path.endsWith(".map") ? "application/json" : "text/javascript"]
        : undefined);

export async function serveStatic(request: IncomingMessage, response: ServerResponse, path: string) {
  const file = staticFile(path);
  // The page frames the workspace itself and isolated HTML pages it posts to /frame, and nothing an agent wrote (an image, a font, a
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
    response.end(new URLSearchParams(await readBody(request)).get("doc"));
    return true;
  }
  if (request.method !== "GET" || !file) return false;
  send(response, 200, file[1], await readFile(file[0]));
  return true;
}
