import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { test } from "node:test";
import { browserMediaType, type BrowserEvent } from "../src/browser-contract.ts";
import { browserWriter, screencast } from "../src/browser-stream.ts";
import { browserRecords, type BrowserStreamEvent } from "../src/ui/browser-records.ts";

function socket() {
  const chunks: Buffer[] = [];
  const response = Object.assign(new EventEmitter(), {
    setHeader() {},
    write(bytes: Buffer) {
      chunks.push(bytes);
      return chunks.length !== 1;
    },
    end(bytes: Buffer) {
      chunks.push(bytes);
    },
  });
  const write = browserWriter(response as unknown as ServerResponse, browserMediaType);
  return { chunks, write, drain: () => response.emit("drain") };
}

const frame = (data: string): BrowserEvent => ({ type: "frame", width: 640, height: 360, data });

test("binary viewers share JPEG bytes; a stalled viewer resumes with ordered control and only the newest frame", async () => {
  const fast = socket();
  const slow = socket();
  const raw = Buffer.alloc(240001, 255);
  const head = { type: "error", error: "🪟" } as const;
  const last = frame(raw.toString("base64"));
  const both = (event: BrowserEvent) => {
    fast.write(event);
    slow.write(event);
  };
  both(head);
  fast.drain();
  both(frame("Aw=="));
  both(head);
  both(last);
  assert.equal(fast.chunks.length, 4);
  assert.equal(slow.chunks.length, 1);
  slow.drain();
  assert.equal(slow.chunks[2], fast.chunks[3]);
  assert.equal(slow.chunks[2]?.length, raw.length + 8);
  both({ type: "closed" });
  const bytes = Buffer.concat(slow.chunks);
  for (const size of [1, 65536, bytes.length]) {
    const seen: BrowserStreamEvent[] = [];
    const read = browserRecords((event) => seen.push(event));
    for (let i = 0; i < bytes.length; i += size) read(bytes.subarray(i, i + size));
    const image = seen[2];
    assert.ok(image?.type === "frame");
    assert.deepEqual(seen, [head, head, { ...last, data: image.data }, { type: "closed" }]);
    assert.equal(image.data.type, "image/jpeg");
    assert.deepEqual(Buffer.from(await image.data.arrayBuffer()), raw);
  }
  assert.throws(() => browserRecords(() => {})(Buffer.alloc(8, 255)), /length/);
});

test("Chrome receives credit even for late JPEGs; Retina frames preserve CSS coordinates", () => {
  const source = new EventEmitter();
  const commands: string[] = [];
  const frames: BrowserEvent[] = [];
  const stop = screencast(
    {
      on(method, listener) {
        source.on(method, listener);
        return () => source.off(method, listener);
      },
      async send(method, params) {
        commands.push(method);
        if (method === "Page.startScreencast") {
          assert.equal(params?.maxWidth, 1280);
          assert.equal(params?.maxHeight, 720);
        }
      },
      async close() {},
    },
    640,
    360,
    2,
    (event) => frames.push(event),
  );
  for (const timestamp of [2, 1, 3])
    source.emit("Page.screencastFrame", {
      sessionId: 1,
      metadata: { timestamp, deviceWidth: 1280, deviceHeight: 720 },
      data: String(timestamp),
    });
  stop();
  assert.deepEqual(frames, [frame("2"), frame("3")]);
  assert.deepEqual(commands, [
    "Page.startScreencast",
    ...Array(3).fill("Page.screencastFrameAck"),
    "Page.stopScreencast",
  ]);
});
