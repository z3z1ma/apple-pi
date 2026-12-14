import type { ServerResponse } from "node:http";
import type { BrowserEvent } from "./browser-contract.ts";
import type { ChromePage } from "./browser-chrome.ts";

// Keep at most the latest frame and status behind a slow socket, independent of other viewers.
export function browserWriter(response: ServerResponse) {
  let stalled = false;
  const waiting = new Map<string, BrowserEvent>();
  function write(event: BrowserEvent) {
    if (response.destroyed || response.writableEnded) return;
    if (event.type === "disconnected") response.end();
    else if (event.type === "closed") {
      response.end(`${JSON.stringify(event)}\n`);
    } else if (stalled) waiting.set(event.type, event);
    else if (!response.write(`${JSON.stringify(event)}\n`)) {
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

// One Chrome screencast per visible tab, regardless of viewer count. Chrome need not paint while nobody watches.
export function screencast(page: ChromePage, send: (event: BrowserEvent) => void) {
  const off = page.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    void page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    send({ type: "frame", data, width: metadata.deviceWidth, height: metadata.deviceHeight });
  });
  void page
    .send("Page.startScreencast", { format: "jpeg", quality: 80 })
    .catch((error: Error) => send({ type: "error", error: error.message }));
  return () => {
    off();
    void page.send("Page.stopScreencast").catch(() => {});
  };
}
