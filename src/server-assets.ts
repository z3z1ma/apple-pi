// Public UI assets and isolated frame documents. The caller has already checked the request origin.
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import { resourceFile } from "./layout.ts";
import { readBody, send } from "./server-http.ts";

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
export const staticFile = (path: string): [string, string] | undefined =>
  files[path] ??
  (/^\/((agent|t|task|terminal|browser)\/[^/]+|view\/[^/]+\/[^/]+|floor|timeline|catch-up|nucleus(?:\/[^/]+)?|tasks|network(?:\/[^/]+)?|supervisor(?:\/(?:review|run|publication)-\d+)?|observations(?:\/\d+)?|decisions(?:\/(?:consultation\/)?\d+(?:@\d+)?)?|changes|files)$/.test(
    path,
  )
    ? page
    : /^\/fonts\/[\w.-]+\.woff2?$/.test(path)
      ? [resourceFile(`dist/ui/fonts/${basename(path)}`), `font/${path.split(".").pop()}`]
      : /^\/(chunks|frame-drawing)\/[\w.-]+\.js(\.map)?$/.test(path)
        ? [resourceFile(`dist/ui${path}`), path.endsWith(".map") ? "application/json" : "text/javascript"]
        : undefined);

export const frameHeaders = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob:; form-action 'none'; base-uri 'none'",
  "connection-allowlist": "()",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-dns-prefetch-control": "off",
};

export async function serveStatic(request: IncomingMessage, response: ServerResponse, path: string) {
  const file = staticFile(path);
  // The shell and all workspace panes share one origin. No remote framing.
  if (file === page) {
    response.setHeader("cache-control", "no-store");
    response.setHeader(
      "content-security-policy",
      `frame-src 'self'; frame-ancestors 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self'; connect-src 'self'; object-src 'none'`,
    );
  }
  // Apply the same opaque sandbox and default-deny resource policy before the first byte on both hosts.
  // Chromium additionally enforces Connection-Allowlist for e.g. WebRTC and speculative connections.
  // Don't assume that extra protection on WebKit; desktop also restricts navigation in the native shell.
  if (request.method === "POST" && path === "/frame") {
    response.writeHead(200, frameHeaders);
    response.end(new URLSearchParams(await readBody(request)).get("doc"));
    return true;
  }
  if (request.method !== "GET" || !file) return false;
  send(response, 200, file[1], await readFile(file[0]));
  return true;
}
