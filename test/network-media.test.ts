import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { browserMediaType } from "../src/browser-contract.ts";
import { browserWriter } from "../src/browser-stream.ts";
import type { HostNetwork } from "../src/host-network.ts";
import { browserFrames, workspaceChunks } from "../src/network-browser-frames.ts";
import { networkBrowser, ownerApi } from "../src/network-browser.ts";
import { browserRecords, type BrowserStreamEvent } from "../src/ui/browser-records.ts";

async function listen(t: TestContext, handle: RequestListener) {
  const server = createServer(handle).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

// Exercise HTTP on both sides, substituting only the negotiated RPC link to
// count actual owner payload bytes (not RPC/WebSocket/SSH framing).
test("owner tunnel streams packed JPEGs and arbitrary files; old viewers or links keep legacy framing", async (t) => {
  const jpeg = Buffer.alloc(1024 * 1024, 255);
  const frame = { type: "frame", width: 640, height: 360, data: jpeg.toString("base64") } as const;
  const closed = { type: "closed" } as const;
  const origin = await listen(t, (request, response) => {
    if (request.url === "/api/file") return void response.end(jpeg);
    const write = browserWriter(response, request.headers.accept);
    write(frame);
    write(closed);
  });
  const serve = ownerApi(origin, "stub");
  let negotiated = true;
  let size = 0;
  const rpc = (optIn: boolean) =>
    async function* (_peer: string, call: { body: unknown }, signal: AbortSignal) {
      const binary = negotiated && optIn;
      let header = true;
      size = 0;
      for await (const chunk of serve(call.body, signal, binary)) {
        if (header) assert.equal(typeof chunk, "string");
        else {
          assert.equal(Buffer.isBuffer(chunk), binary);
          if (binary) assert.ok(chunk.length <= 65536);
          size += chunk.length;
        }
        header = false;
        yield chunk;
      }
    };
  const link = {
    self: { owner: "user" },
    peers: () => [{ id: "dest", owner: "user" }],
    request: rpc(false),
    requestBytes: rpc(true),
  };
  const connection = { network: () => link, mail: { routes: { host: (id: string) => id } } } as unknown as HostNetwork;
  const local = await listen(t, (request, response) => {
    networkBrowser(connection, new URL(request.url!, origin), request, response).catch(() => response.destroy());
  });
  const base = local + "/api/network/owner/dest/api/";
  const media = (accept: string) => fetch(base + "browsers/tab/stream?view=123", { headers: { accept } });
  const packed = await media(browserMediaType);
  assert.equal(packed.headers.get("content-type"), browserMediaType);
  const events: BrowserStreamEvent[] = [];
  browserRecords((event) => events.push(event))(await packed.bytes());
  const image = events[0];
  assert.ok(image?.type === "frame");
  assert.deepEqual(events, [{ ...frame, data: image.data }, closed]);
  assert.deepEqual(Buffer.from(await image.data.arrayBuffer()), jpeg);
  assert.equal(size, jpeg.length + 16 + JSON.stringify(closed).length);
  assert.deepEqual(Buffer.from(await (await fetch(base + "file")).bytes()), jpeg);
  assert.equal(size, jpeg.length);
  const legacy = `${JSON.stringify(frame)}\n${JSON.stringify(closed)}\n`;
  assert.equal(await (await media("*/*")).text(), legacy);
  negotiated = false;
  const downgrade = await media(browserMediaType);
  assert.equal(downgrade.headers.get("content-type"), "application/x-ndjson");
  assert.equal(await downgrade.text(), legacy);
  assert.ok(size >= (legacy.length * 4) / 3);
  t.diagnostic(
    `1 MiB JPEG + close: ${jpeg.length + 16 + JSON.stringify(closed).length} packed vs ${size} legacy bytes`,
  );
});

function record(body: Buffer, frame = true) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length);
  if (frame) {
    header.writeUInt16BE(640, 4);
    header.writeUInt16BE(360, 6);
  }
  return Buffer.concat([header, body]);
}

test("packed media finishes the partially sent record, preserves controls, and replaces only complete queued JPEGs", async () => {
  const first = record(Buffer.alloc(190000, 255));
  const control = record(Buffer.from('{"type":"error","error":"🌏"}'), false);
  const last = record(Buffer.from([0xff, 0, 0x0a, 0xff]));
  const source = new PassThrough();
  const stream = workspaceChunks(browserFrames(source, true), true);
  source.write(first);
  const start = await stream.next();
  assert.ok(!start.done && Buffer.isBuffer(start.value));
  assert.equal(start.value.length, 65536);
  const end = once(source, "end");
  const tail = Buffer.concat([record(Buffer.from("stale")), control, last, control]);
  for (const byte of tail) source.write(Buffer.of(byte));
  source.end();
  await end;
  const chunks = [start.value, ...(await Array.fromAsync(stream))];
  assert.ok(chunks.every((chunk) => Buffer.isBuffer(chunk)));
  assert.deepEqual(Buffer.concat(chunks), Buffer.concat([first, control, last, control]));
});

test("packed owner media rejects corrupt and truncated records", async () => {
  for (const bytes of [Buffer.alloc(8, 255), Buffer.alloc(8), Buffer.alloc(7), record(Buffer.of(1)).subarray(0, 8)]) {
    const source = new PassThrough();
    source.end(bytes);
    await assert.rejects(Array.fromAsync(browserFrames(source, true)), /length|Incomplete/);
  }
});
