import type { ServerResponse } from "node:http";
import { browserMediaType, type BrowserEvent } from "./browser-contract.ts";
import type { ChromePage } from "./browser-chrome.ts";

// All viewers of a tab receive the same immutable frame object. Decode once, only
// if at least one socket is ready; the cache lives no longer than the frame.
const encoded = new WeakMap<BrowserEvent, Buffer>();
function binary(event: BrowserEvent) {
  const cached = encoded.get(event);
  if (cached) return cached;
  const frame = event.type === "frame";
  const data = frame ? event.data : JSON.stringify(event);
  const encoding = frame ? "base64" : "utf8";
  const record = Buffer.allocUnsafe(8 + Buffer.byteLength(data, encoding));
  const length = record.write(data, 8, encoding);
  record.writeUInt32BE(length);
  record.writeUInt16BE(frame ? event.width : 0, 4);
  record.writeUInt16BE(frame ? event.height : 0, 6);
  const bytes = record.subarray(0, 8 + length);
  if (frame) encoded.set(event, bytes);
  return bytes;
}

// Keep at most the latest frame and status behind a slow socket, independent of other viewers.
export function browserWriter(response: ServerResponse, accept?: string) {
  const packed = accept === browserMediaType;
  response.setHeader("content-type", packed ? browserMediaType : "application/x-ndjson");
  response.setHeader("cache-control", "no-store");
  const encode = packed ? binary : (event: BrowserEvent) => JSON.stringify(event) + "\n";
  let stalled = false;
  const waiting = new Map<string, BrowserEvent>();
  function write(event: BrowserEvent) {
    if (response.destroyed || response.writableEnded) return;
    if (event.type === "disconnected") response.end();
    else if (event.type === "closed") {
      response.end(encode(event));
    } else if (stalled) {
      waiting.delete(event.type);
      waiting.set(event.type, event);
    } else if (!response.write(encode(event))) {
      stalled = true;
      response.once("drain", () => {
        stalled = false;
        const events = [...waiting.values()];
        waiting.clear();
        events.forEach(write);
      });
    }
  }
  return write;
}

export function density(width: number, height: number, scale: number) {
  return Math.min(scale, Math.sqrt((2560 * 1600) / (width * height)));
}

// One Chrome screencast per visible tab, regardless of viewer count. Chrome need not paint while nobody watches.
export function screencast(
  page: ChromePage,
  width: number,
  height: number,
  scale: number,
  send: (event: BrowserEvent) => void,
) {
  const factor = density(width, height, scale);
  let latest = 0;
  const off = page.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    void page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    // JPEGs can finish out of order (notably during resize). Never replace the
    // newest frame with an older one, but still return its CDP credit.
    const time = metadata.monotonicTimestamp ?? metadata.timestamp;
    if (time < latest) return;
    latest = time;
    send({ type: "frame", data, width, height });
  });
  void page
    .send("Page.startScreencast", {
      format: "jpeg",
      quality: 86,
      maxWidth: Math.round(width * factor),
      maxHeight: Math.round(height * factor),
    })
    .catch((error: Error) => send({ type: "error", error: error.message }));
  return () => {
    off();
    void page.send("Page.stopScreencast").catch(() => {});
  };
}
