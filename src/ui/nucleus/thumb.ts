// Native scrolling cancels Pointer Events. Observe Touch Events passively instead,
// keeping only the latest position for the eyes, never hover or shared presence.
export function thumbGaze(canvas: HTMLCanvasElement, surface: HTMLElement | null, motion: MediaQueryList) {
  const controller = new AbortController();
  const options = { capture: true, passive: true, signal: controller.signal };
  let point: { x: number; y: number } | null = null;
  let until = 0;
  function clear() {
    point = null;
  }
  function track(e: TouchEvent) {
    const touch = e.touches[0];
    if (!touch || e.touches.length !== 1 || motion.matches || document.hidden) return clear();
    point = { x: touch.clientX, y: touch.clientY };
    // Expire with the core’s attention even if scrolling unmounts the touch target.
    until = performance.now() + 1900;
  }
  function release(e: TouchEvent) {
    if (e.touches.length) return clear();
    // Even a tap shorter than one frame should earn a brief glance.
    until = performance.now() + 180;
  }
  surface?.addEventListener("touchstart", track, options);
  surface?.addEventListener("touchmove", track, options);
  surface?.addEventListener("touchend", release, options);
  surface?.addEventListener("touchcancel", clear, options);
  window.addEventListener("blur", clear, { signal: controller.signal });
  document.addEventListener("visibilitychange", clear, options);
  motion.addEventListener("change", clear, options);
  return {
    read(now: number, drawingWidth?: number) {
      if (now >= until) clear();
      if (!point) return null;
      const box = canvas.getBoundingClientRect();
      if (!box.width) return null;
      const scale = drawingWidth === undefined ? 1 : drawingWidth / box.width;
      return { x: (point.x - box.left) * scale, y: (point.y - box.top) * scale };
    },
    dispose: () => controller.abort(),
  };
}
