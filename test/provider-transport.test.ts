import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { test, type TestContext } from "node:test";
import { normalizeContext } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { createProviderTransport } from "../src/provider-transport.ts";

async function fixture(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const worker = createProviderTransport();
  t.after(async () => {
    await worker.close();
    server.closeAllConnections();
    server.close();
  });
  return { worker, url: `http://127.0.0.1:${address.port}` };
}

const init = { method: "POST", body: "{}" };

test("provider worker reads ahead within a fixed budget while preserving byte order and HTTP status", async (t) => {
  const data = Buffer.from("🎹 a reasonably long line\n".repeat(50000));
  const { worker, url } = await fixture(t, (_, response) => {
    response.writeHead(429, { "retry-after": "7" });
    response.end(data);
  });
  const response = await worker.fetch(url, init);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "7");
  // No host timers, socket callbacks or agent events can run during a synchronous host stall.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), data);
  const stats = worker.snapshot();
  assert.equal(stats.httpComplete, 1);
  assert.equal(stats.httpBytes, data.length);
  assert.equal(stats.httpActive, 0);
  assert(stats.maxBufferedBytes > 65536 && stats.maxBufferedBytes <= 262144, JSON.stringify(stats));
  assert(stats.maxReceiveToReadMs >= 50);
});

test("aborting one request does not end another; early reader cancellation releases its upstream", async (t) => {
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const { worker, url } = await fixture(t, (request, response) => {
    if (request.url === "/headers") return opened.resolve();
    if (request.url === "/body") {
      response.once("close", closed.resolve);
      response.write("a");
    } else response.end("intact");
  });
  const abort = new AbortController();
  const before = worker.fetch(url + "/headers", { ...init, signal: abort.signal });
  await opened.promise;
  const after = await worker.fetch(url + "/body", init);
  const concurrent = worker.fetch(url, init);
  abort.abort();
  await assert.rejects(before, { name: "AbortError" });
  await after.body!.cancel();
  await closed.promise;
  assert.equal(await (await concurrent).text(), "intact");
  assert.equal(worker.snapshot().httpCancelled, 2);
  assert.equal(worker.snapshot().httpActive, 0);
});

test("a dropped connection fails the body after its already received bytes", async (t) => {
  const drop = Promise.withResolvers<void>();
  const { worker, url } = await fixture(t, (_, response) => {
    response.write("some");
    void drop.promise.then(() => response.destroy());
  });
  const response = await worker.fetch(url, init);
  const reader = response.body!.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "some");
  drop.resolve();
  await assert.rejects(reader.read());
  assert.equal(worker.snapshot().httpFailed, 1);
});

test("worker shutdown rejects pending response body reads", async (t) => {
  const { worker, url } = await fixture(t, (_, response) => response.flushHeaders());
  const response = await worker.fetch(url, init);
  const rejected = assert.rejects(response.text(), /closed/);
  await worker.close();
  await rejected;
  assert.equal(worker.snapshot().httpActive, 0);
});

test("real OpenAI Responses adapter retains auth, payload hooks and completion through the isolated transport", async (t) => {
  const text = "real SDK, local synthetic response";
  const item = { type: "message", role: "assistant", id: "msg_1", content: [{ type: "output_text", text }] };
  const events = [
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
    { type: "response.output_text.delta", output_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "test", status: "completed", output: [item] } },
  ];
  let header;
  let payload;
  const { worker, url } = await fixture(t, async (request, response) => {
    header = request.headers.authorization;
    let body = "";
    for await (const chunk of request) body += chunk;
    payload = body;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  });
  const provider = openaiProvider();
  const model = { ...provider.getModels()[0]!, baseUrl: url };
  const call = worker.wrap((_, c, o) => provider.streamSimple(model, c, o));
  let hook;
  const stream = await call(
    model,
    normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }),
    {
      apiKey: "local-test",
      maxRetries: 0,
      onPayload(value) {
        hook = JSON.stringify(value);
      },
    },
  );
  const result = await stream.result();
  assert.equal(result.stopReason, "stop", result.errorMessage);
  assert.equal(result.content[0]?.type === "text" && result.content[0].text, text);
  assert.equal(header, "Bearer local-test");
  assert.equal(hook, payload);
  assert.equal(worker.snapshot().httpStarted + worker.snapshot().httpBypassed, 1);
  assert.equal(worker.snapshot().httpActive, 0);
});

test("SDK custom fetch keeps control of the request and Codex retains its selected transport", async () => {
  const isolated = createProviderTransport();
  const custom: typeof fetch = async () => new Response();
  const model = { ...openaiProvider().getModels()[0]!, api: "openai-codex-responses" as const };
  const call = isolated.wrap((_m, _c, options) => {
    assert.equal(options?.fetch, custom);
    assert.equal(options?.transport, "websocket");
    throw new Error("end before network");
  });
  assert.throws(
    () => call(model, normalizeContext({ messages: [] }), { fetch: custom, transport: "websocket" }),
    /end before network/,
  );
  assert.equal(isolated.snapshot().httpStarted, 0);
  await isolated.close();
});
