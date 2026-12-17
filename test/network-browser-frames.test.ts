import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { browserFrames, workspaceChunks } from "../src/network-browser-frames.ts";
import { ownerApi } from "../src/network-browser.ts";

const frame = (n: number, data = "") => JSON.stringify({ type: "frame", n, data }) + "\n";
const status = JSON.stringify({ type: "status", title: "🌏", control: false }) + "\n";
const closed = '{"type":"closed"}\n';
const error = '{"type":"error","error":"oops"}\n';
const decode = (chunks: (string | Buffer)[]) =>
  Buffer.concat(
    chunks.map((chunk) => {
      assert.ok(typeof chunk === "string");
      return Buffer.from(chunk, "base64");
    }),
  ).toString();

test("paused browser tunnel finishes the in-flight frame, skips stale frames and retains ordered controls", async () => {
  const source = new PassThrough();
  const stream = workspaceChunks(browserFrames(source), false);
  const first = frame(1, "a".repeat(180000));
  source.write(first);
  const start = await stream.next();
  assert.ok(!start.done);
  const end = once(source, "end");
  const bytes = Buffer.from(frame(2) + status + frame(3) + error + frame(4) + closed);
  const split = bytes.indexOf("🌏") + 2;
  source.write(bytes.subarray(0, split));
  source.end(bytes.subarray(split));
  // The producer must continue draining even while RPC isn't pulling.
  await end;
  const chunks = [start.value, ...(await Array.fromAsync(stream))];
  assert.ok(chunks.every((chunk) => typeof chunk === "string" && Buffer.from(chunk, "base64").length <= 65536));
  assert.equal(decode(chunks), first + status + error + frame(4) + closed);
});

test("browser control floods backpressure rather than dropping events", async () => {
  const source = new PassThrough();
  source.end(status.repeat(100) + closed);
  assert.equal(Buffer.concat(await Array.fromAsync(browserFrames(source))).toString(), status.repeat(100) + closed);
});

test("only successful browser GET streams use frame coalescing", async (t) => {
  const body = frame(1) + frame(2) + closed;
  const server = createServer((req, res) => {
    res.statusCode = req.url?.includes("bad") ? 404 : 200;
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const serve = ownerApi(`http://127.0.0.1:${address.port}`, "stub");
  async function read(path: string, method = "GET") {
    const chunks = await Array.fromAsync(serve({ method, path, json: false, body: "" }, t.signal));
    return decode(chunks.slice(1));
  }
  assert.equal(await read("/api/browsers/abc/stream?view=123"), frame(2) + closed);
  assert.equal(await read("/api/browsers/bad/stream"), body);
  assert.equal(await read("/api/terminals/abc/stream"), body);
  assert.equal(await read("/api/browsers/abc/stream", "POST"), body);
});

test("stopping a browser tunnel with a partially sent frame closes loopback", async (t) => {
  const closed = Promise.withResolvers<void>();
  const server = createServer((_req, res) => {
    res.once("close", closed.resolve);
    res.write(frame(1, "a".repeat(180000)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const serve = ownerApi(`http://127.0.0.1:${address.port}`, "stub");
  const stream = serve({ method: "GET", path: "/api/browsers/abc/stream", json: false, body: "" }, t.signal);
  await stream.next();
  assert.ok(!(await stream.next()).done);
  await stream.return(undefined);
  await closed.promise;
});
