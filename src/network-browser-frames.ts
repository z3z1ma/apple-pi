import type { Readable } from "node:stream";
import { packedRecords } from "./core/browser-records.ts";

// Legacy media uses one UTF-8 JSON object per line. Split on the wire delimiter
// before decoding, so a split multibyte character is always reassembled intact.
function lines() {
  let rest: Buffer[] = [];
  let length = 0;
  function append(chunk: Buffer) {
    length += chunk.length;
    // Allow for base64 expansion of the packed decoder's 32 MiB limit.
    if (length > 48 * 1024 * 1024) throw new Error("Invalid browser event length.");
    rest.push(chunk);
  }
  function* read(chunk: Buffer) {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      append(chunk.subarray(start, end + 1));
      const bytes = Buffer.concat(rest, length);
      length = 0;
      rest = [];
      yield { bytes, frame: JSON.parse(bytes.toString()).type === "frame" };
      start = end + 1;
    }
    if (start < chunk.length) append(chunk.subarray(start));
  }
  function finish() {
    if (rest.length) throw new Error("Incomplete browser event.");
  }
  return { read, finish };
}

// RPC credit can run out partway through a JPEG. Finish that record, but drain
// loopback independently so the next frame isn't stuck behind stale frames in
// the socket. Never replace control events or reorder the surviving records.
export async function* browserFrames(response: Readable, packed = false) {
  const queue: Buffer[] = [];
  let frame = -1;
  let controlBytes = 0;
  let ready: (() => void) | undefined;
  let space: (() => void) | undefined;
  let done = false;
  let failure: unknown;

  function enqueue(bytes: Uint8Array, replaceable: boolean) {
    if (replaceable) {
      if (frame !== -1) queue.splice(frame, 1);
      frame = queue.length;
    } else controlBytes += bytes.length;
    queue.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    ready?.();
    ready = undefined;
  }

  async function read() {
    const records = packed ? packedRecords() : lines();
    for await (const chunk of response) {
      for (const { bytes, frame } of records.read(chunk)) {
        enqueue(bytes, frame);
        // Fall back to socket backpressure for a flood of non-frame events.
        while (!done && (queue.length >= 32 || controlBytes >= 1024 * 1024))
          await new Promise<void>((resolve) => {
            space = resolve;
          });
        if (done) return;
      }
    }
    records.finish();
  }
  void read()
    .catch((error) => {
      failure = error;
    })
    .finally(() => {
      done = true;
      ready?.();
    });
  try {
    while (!done || queue.length) {
      if (!queue.length) {
        await new Promise<void>((resolve) => {
          ready = resolve;
        });
        continue;
      }
      const bytes = queue.shift()!;
      if (frame !== 0) controlBytes -= bytes.length;
      if (frame !== -1) frame--;
      space?.();
      space = undefined;
      yield bytes;
    }
    if (failure) throw failure;
  } finally {
    done = true;
    space?.();
  }
}

// Keep reads bounded even if Node combines several socket reads. Only legacy
// sessions need independently base64-encoded pieces of the body.
export async function* workspaceChunks(body: AsyncIterable<Buffer>, binary: boolean) {
  const size = 64 * 1024;
  for await (const bytes of body) {
    for (let i = 0; i < bytes.length; i += size) {
      const chunk = bytes.subarray(i, i + size);
      yield binary ? chunk : chunk.toString("base64");
    }
  }
}
