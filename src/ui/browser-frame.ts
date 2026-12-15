import type { BrowserStreamEvent } from "./browser-stream.ts";

type Frame = Extract<BrowserStreamEvent, { type: "frame" }>;

// Updating src while an image is still decoding can starve the compositor.
// Keep only the newest waiting frame; an old stream must never repaint a new
// one or leave its high-resolution image pinned after the pane disappears.
export function browserFrame(image: HTMLImageElement) {
  let waiting: Frame | undefined;
  let loading: Frame | undefined;
  let url: string | undefined;
  function next(frame: Frame) {
    if (loading) {
      waiting = frame;
      return;
    }
    loading = frame;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(frame.data);
    image.src = url;
  }
  function finish(event: Event) {
    if (!loading || image.currentSrc !== url) return;
    if (event.type === "load") {
      // CDP input uses CSS pixels, not the size of the Retina JPEG.
      image.dataset.viewportWidth = String(loading.width);
      image.dataset.viewportHeight = String(loading.height);
    }
    loading = undefined;
    if (waiting) next(waiting);
    waiting = undefined;
  }
  image.addEventListener("load", finish);
  image.addEventListener("error", finish);
  function clear() {
    image.removeEventListener("load", finish);
    image.removeEventListener("error", finish);
    image.removeAttribute("src");
    delete image.dataset.viewportWidth;
    delete image.dataset.viewportHeight;
    if (url) URL.revokeObjectURL(url);
  }
  return { next, clear };
}
