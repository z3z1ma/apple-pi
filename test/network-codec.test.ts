import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, expandedSize, fragments, HEADER_SIZE, pack, readText, unpack } from "../src/network-codec.ts";

const id = "00112233445566778899aabbccddeeff";
const max = 32 * 1024 * 1024;

test("RPC v2 frames expose a fixed opaque routing key and use full non-final fragments", () => {
  const source = Buffer.alloc(2 * (32768 - HEADER_SIZE), 255);
  const frames = [...fragments(id, "bytes", source, max)];
  assert.equal(frames.length, 2);
  assert.equal(frames[0]!.toString("hex", 0, HEADER_SIZE), id + "0284000000007fe8");
  const packets = frames.map((frame, index) => {
    assert.equal(frame.length, 32768);
    const packet = decode(frame, max)!;
    assert.equal(packet.id, id);
    assert.equal(packet.index, index);
    assert.equal(packet.more, index === 0);
    return packet.payload;
  });
  assert.deepEqual(Buffer.concat(packets), source);
});

test("empty records and arbitrary JS strings survive boundaries inside UTF-8 and UTF-16", async () => {
  const limit = HEADER_SIZE + 3;
  for (const value of ["", "\ufeff🌍👋", "ab\udfff🌍\ud800"]) {
    const packets = [...fragments(id, "text", value, limit)].map((frame) => decode(frame, limit)!);
    const kind = packets[0]!.kind;
    assert.equal(kind, value.isWellFormed() ? "text" : "utf16");
    assert.equal(packets.at(-1)!.more, false);
    assert.equal(await unpack(kind, Buffer.concat(packets.map((p) => p.payload)), max), value);
  }
  assert.throws(() => readText("text", Buffer.from([0xff])));
  assert.throws(() => readText("utf16", Buffer.alloc(1)));
});

test("RPC rejects malformed header, index, fragment size and control payloads", () => {
  const frame = fragments(id, "text", "hi", max).next().value as Buffer;
  assert.equal(decode(frame.subarray(0, 23), max), undefined);
  assert.equal(decode(frame, HEADER_SIZE + 1), undefined);
  for (const [offset, byte] of [
    [16, 1],
    [17, 127],
    [18, 255],
    [22, 1],
    [17, 0x83],
  ] as const) {
    const bad = Buffer.from(frame);
    bad[offset] = byte;
    assert.equal(decode(bad, max), undefined);
  }
  for (const kind of ["ack", "end", "cancel"] as const) {
    assert.throws(() => fragments(id, kind, "hi", max).next());
    const [control] = fragments(id, kind, "", max);
    assert.equal(decode(control!, max)?.kind, kind);
    frame[17] = control![17]!;
    assert.equal(decode(frame, max), undefined);
  }
  const [error] = fragments(id, "error", Buffer.alloc(2048), max);
  assert.equal(decode(error!, max)?.kind, "error");
  error![17] = 0x88;
  assert.equal(decode(error!, error!.length), undefined);
  assert.throws(() => fragments(id, "error", "🌍".repeat(513), max).next());
  assert.throws(() => fragments(id, "error", "hi", HEADER_SIZE + 1).next());
  assert.throws(() => fragments(id.toUpperCase(), "open", "{}", max).next());
  assert.throws(() => fragments(id, "openBytes", "{}", HEADER_SIZE).next());
});

test("bulk compression advertises expanded bytes and skips small, large, high-diversity or malformed data", async () => {
  for (const value of ["🌍".repeat(4096), Buffer.alloc(8192, 1)]) {
    const packed = await pack(typeof value === "string" ? "text" : "bytes", value);
    assert.ok(Buffer.isBuffer(packed.value));
    assert.equal(expandedSize(packed.kind, packed.value.subarray(0, 4)), Buffer.byteLength(value));
    assert.deepEqual(await unpack(packed.kind, packed.value, max), value);
  }
  const binary = Buffer.alloc(8192);
  for (let i = 0; i < binary.length; i++) binary[i] = i & 255;
  for (const bytes of [binary, Buffer.alloc(4095), Buffer.alloc(1024 * 1024 + 1)]) {
    assert.equal((await pack("bytes", bytes)).value, bytes);
  }
  assert.equal((await pack("text", "\ud800".repeat(4096))).kind, "text");
});

test("inflate enforces caller and declared budgets, rejects truncation, trailing junk and length mismatches", async () => {
  const { kind, value } = await pack("bytes", Buffer.alloc(65536));
  assert.ok(Buffer.isBuffer(value));
  await assert.rejects(unpack(kind, value, 65535));
  await assert.rejects(unpack(kind, value.subarray(0, 3), max));
  await assert.rejects(unpack(kind, value.subarray(0, -1), max));
  await assert.rejects(unpack(kind, Buffer.concat([value, Buffer.alloc(1)]), max));
  for (const length of [0, 4096, 65537, 0xffffffff]) {
    value.writeUInt32BE(length);
    await assert.rejects(unpack(kind, value, max));
  }
});
