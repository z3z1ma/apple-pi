import type { BrowserStreamEvent } from "./browser-stream.ts";

type Frame = Extract<BrowserStreamEvent, { type: "frame" }>;

// Replacing a visible img's src can expose the pane background on every
// asynchronous decode. Keep the previous pixels until the next full paint.
export function browserFrame(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { alpha: false })!;
  let waiting: Frame | undefined;
  let decoding = false;
  let stopped = false;

  function paint(bitmap: ImageBitmap, frame: Frame) {
    // Even assigning the same size clears a canvas. Resize only when
    // needed, in the same turn as the draw and the CSS input mapping.
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    context.drawImage(bitmap, 0, 0);
    if (canvas.dataset.viewportWidth !== String(frame.width)) canvas.dataset.viewportWidth = String(frame.width);
    if (canvas.dataset.viewportHeight !== String(frame.height)) canvas.dataset.viewportHeight = String(frame.height);
  }

  async function next(frame: Frame) {
    if (stopped) return;
    if (decoding) {
      waiting = frame;
      return;
    }
    decoding = true;
    // A bad JPEG must not erase the previous frame or block later ones.
    const bitmap = await createImageBitmap(frame.data).catch(() => null);
    try {
      if (!bitmap || stopped) return;
      paint(bitmap, frame);
    } finally {
      bitmap?.close();
      decoding = false;
      const latest = waiting;
      waiting = undefined;
      if (latest) void next(latest);
    }
  }
  function clear() {
    stopped = true;
    waiting = undefined;
    canvas.width = 0;
    delete canvas.dataset.viewportWidth;
    delete canvas.dataset.viewportHeight;
  }
  return { next, clear };
}
