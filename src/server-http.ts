import type { IncomingMessage, ServerResponse } from "node:http";

export async function readBody(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
}

export async function readJson(request: IncomingMessage) {
  const body = await readBody(request);
  return body ? JSON.parse(body) : {};
}

export function send(response: ServerResponse, status: number, type: string, body: string | Buffer) {
  response.writeHead(status, { "content-type": type });
  response.end(body);
}

export const refuse = (status: number, message: string): never => {
  throw Object.assign(new Error(message), { status });
};
