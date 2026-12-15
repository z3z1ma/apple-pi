import type { Readable } from "node:stream";

// RPC credit can run out partway through a JPEG. Finish that line, but drain
// loopback independently so the next frame isn't stuck behind stale frames in
// the socket. Never replace control events or reorder the surviving lines.
export async function* browserFrames(response: Readable) {
  const queue: string[] = [];
  let frame = -1;
  let ready: (() => void) | undefined;
  let space: (() => void) | undefined;
  let done = false;
  let failure: unknown;

  function enqueue(line: string) {
    if (JSON.parse(line).type === "frame") {
      if (frame !== -1) queue.splice(frame, 1);
      frame = queue.length;
    }
    queue.push(line + "\n");
    ready?.();
    ready = undefined;
  }

  async function read() {
    let rest = "";
    for await (const chunk of response.setEncoding("utf8")) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        enqueue(line);
        // Fall back to socket backpressure for a flood of non-frame events.
        if (queue.length >= 32)
          await new Promise<void>((resolve) => {
            space = resolve;
          });
        if (done) return;
      }
    }
    if (rest) throw new Error("Incomplete browser event.");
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
      const bytes = Buffer.from(queue.shift()!);
      if (frame !== -1) frame--;
      space?.();
      space = undefined;
      // Keep the existing tunnel's bounded, individually base64-encoded chunks.
      const size = 64 * 1024;
      for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size).toString("base64");
    }
    if (failure) throw failure;
  } finally {
    done = true;
    space?.();
  }
}
