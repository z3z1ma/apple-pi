// Floating coordinates never change when entering a pair. Even rotating a
// device or visiting another computer can’t erase the previous arrangement.
export const clamp = (n, max) => Math.max(0, Math.min(max, n));
export function area(root) {
  const width = root.clientWidth,
    h = root.clientHeight,
    top = 26,
    height = Math.max(1, h - Math.min(92, h * 0.13, width * 0.13) - top);
  return { left: 0, top, width, height };
}
export function floating(g, id, rect, h) {
  if (g.max) return rect;
  const { width: w, height: room, top } = rect;
  const width = Math.min(w, Math.max(id === "notes" ? 290 : Math.min(518, w * 0.94), w * g.w));
  const height = Math.min(room, Math.max(id === "notes" ? 225 : 334, h * g.h));
  return { left: clamp(w * g.x, w - width), top: top + clamp(h * g.y - top, room - height), width, height };
}
export function split(rect, ratio = 0.5) {
  const { width, height } = rect;
  const across = width >= 680 && height >= 300;
  if (!across && (width < 310 || height < 580)) return null;
  const axis = across ? "width" : "height",
    start = across ? "left" : "top",
    extent = rect[axis] - 10,
    min = across ? 326 : 280;
  const size = Math.round(Math.max(min, Math.min(extent - min, ratio * extent)));
  return {
    across,
    extent,
    min,
    size,
    first: { ...rect, [axis]: size },
    divider: { ...rect, [axis]: 10, [start]: rect[start] + size },
    second: { ...rect, [axis]: extent - size, [start]: rect[start] + size + 10 },
  };
}
export function place(node, rect) {
  for (const [k, v] of Object.entries(rect)) node.style[k] = `${Math.round(v)}px`;
}
// Choose the grid with the greatest legible preview area. A short last
// row is centred, not left dangling at the west edge of a wide display.
export function grid(rect, count) {
  let best = -1,
    cols = 1;
  for (let n = 1; n <= count; n++) {
    const w = rect.width / n - 18,
      h = rect.height / Math.ceil(count / n) - 48;
    const score = Math.min(w, h * 1.5);
    if (score > best) {
      cols = n;
      best = score;
    }
  }
  const w = rect.width / cols,
    h = rect.height / Math.ceil(count / cols);
  return (index) => {
    const row = Math.floor(index / cols),
      rowSize = Math.min(cols, count - cols * row);
    return {
      left: rect.left + (rect.width - rowSize * w) / 2 + w * (index % cols) + 9,
      top: rect.top + row * h + 6,
      width: Math.max(1, w - 18),
      height: Math.max(1, h - 45),
    };
  };
}
