import type { IncomingMessage, ServerResponse } from "node:http";

export async function readBody(request: IncomingMessage, maxBytes = Infinity) {
  const chunks: Buffer[] = [];
  let size = 0;
  // Do not destroy the socket when refusing an oversized body: the caller must be able to return 413.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) {
      request.resume();
      refuse(413, "Request body too large.");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readJson(request: IncomingMessage, maxBytes?: number) {
  const body = await readBody(request, maxBytes);
  return body ? JSON.parse(body) : {};
}

export function send(response: ServerResponse, status: number, type: string, body: string | Buffer) {
  response.writeHead(status, { "content-type": type });
  response.end(body);
}

export const refuse = (status: number, message: string): never => {
  throw Object.assign(new Error(message), { status });
};

// An explicit JSON request (including curl --json) opts in; curl's */* keeps the plain-text default.
export const acceptsJson = (request: IncomingMessage) =>
  request.headers.accept?.split(",").some((item) => {
    const [type, ...params] = item.toLowerCase().split(";");
    return type?.trim() === "application/json" && !params.some((p) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  }) ?? false;
