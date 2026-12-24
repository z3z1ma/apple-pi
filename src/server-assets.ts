// Public UI assets and isolated frame documents. The caller has already checked the request origin.
import { createHash } from "node:crypto";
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
  (/^\/((agent|t|task|terminal|browser)\/[^/]+|view\/[^/]+\/[^/]+|floor|timeline|catch-up|nucleus(?:\/[^/]+)?|tasks|network(?:\/[^/]+)?|supervisor(?:\/(?:review|run|publication)-\d+)?|observations\/\d+|decisions(?:\/(?:consultation\/)?\d+(?:@\d+)?)?|changes|files)$/.test(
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

// Only esbuild's fingerprinted output names can survive an upgrade without
// revalidation. In particular, source maps can change independently of JS.
const fingerprinted = /^\/(?:chunks\/[\w.-]+-[A-Z2-7]{8}\.js|fonts\/[\w.-]+-[A-Z2-7]{8}\.woff2?)$/;

function acceptsGzip(header: string | undefined) {
  return header?.split(",").some((item) => {
    const match = /^gzip(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(item.trim());
    return match && Number(match[1] ?? 1) > 0;
  });
}

async function sendAsset(request: IncomingMessage, response: ServerResponse, path: string, type: string, body: Buffer) {
  // Hash the file we actually read: a host can span multiple in-place builds.
  // Identity and gzip are equivalent but not byte-identical (weak validator).
  const digest = createHash("sha256").update(body).digest("hex");
  const tag = `"${digest}"`;
  response.setHeader("etag", `W/${tag}`);
  response.setHeader(
    "cache-control",
    fingerprinted.test(path) ? "private, max-age=31536000, immutable" : "private, no-cache",
  );
  response.setHeader("vary", "Accept-Encoding");
  const validators = request.headers["if-none-match"];
  if (validators === "*" || validators?.split(",").some((item) => item.trim().replace(/^W\//, "") === tag)) {
    response.writeHead(304);
    response.end();
    return;
  }
  if (
    body.length >= 1024 &&
    (type === "text/javascript" || type === "text/css") &&
    acceptsGzip(request.headers["accept-encoding"])
  ) {
    // Optional, addressed by logical name even in native builds. A missing
    // sidecar (old build, lazy chunk or changed file) means send the original.
    const compressed = await readFile(resourceFile(`dist/ui/gzip/${digest}.gz`)).catch(() => undefined);
    if (compressed) {
      response.setHeader("content-encoding", "gzip");
      body = compressed;
    }
  }
  response.setHeader("content-length", body.length);
  send(response, 200, type, body);
}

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
  const body = await readFile(file[0]);
  if (file === page) send(response, 200, file[1], body);
  else await sendAsset(request, response, path, file[1], body);
  return true;
}
