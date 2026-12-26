import { contains, inside, movingIds, canvasBounds, itemBounds, type ItemMap } from "../core/canvas-geometry.ts";
import type { Box, Connector, Endpoint, Item, Point, Shape, ShapeKind } from "../core/canvas.ts";
import { applyStyle, moveItem, removeItems } from "./canvas-editor-model.ts";
import type { CanvasStageProps } from "./canvas-stage.tsx";

export type Sample = Point & { shift: boolean; alt: boolean; target: string | null };
export type Draft = {
  items?: Item[];
  ids?: string[];
  region?: Box;
  marquee?: Box;
  guide?: Partial<Point>;
  bind?: string;
  edit?: string;
  done?: boolean;
};
export type Drag = (p: Sample, moved: boolean) => Draft;
type Scene = CanvasStageProps & { map: ItemMap; zoom: number };

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const grid = (v: number) => Math.round(v / 16) * 16;
function point(s: Scene, p: Sample): Point {
  return s.snap && !p.alt ? { x: grid(p.x), y: grid(p.y) } : { x: p.x, y: p.y };
}
function box(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
function intersects(a: Box, b: Box) {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}
function marquee(s: Scene, start: Sample): Drag {
  const base = start.shift ? s.selection : [];
  return (p, moved) => {
    if (!moved) return { ids: base };
    const region = box(start, p);
    const ids = new Set(base);
    for (const item of s.items) {
      const bounds = itemBounds(item, s.map);
      if (item.type === "frame" ? contains(region, bounds) : intersects(region, bounds)) ids.add(item.id);
    }
    return { marquee: region, ids: [...ids] };
  };
}
function defaultSize(type: ShapeKind) {
  switch (type) {
    case "note":
      return { w: 176, h: 176 };
    case "text":
      return { w: 208, h: 32 };
    case "frame":
      return { w: 448, h: 304 };
    case "diamond":
      return { w: 160, h: 128 };
    case "database":
      return { w: 112, h: 128 };
    default:
      return { w: 160, h: 96 };
  }
}
function shapeBox(a: Point, b: Point, square: boolean): Box {
  const { w, h } = box(a, b);
  const width = Math.max(16, square ? Math.max(w, h) : w);
  const height = Math.max(16, square ? width : h);
  return { x: b.x < a.x ? a.x - width : a.x, y: b.y < a.y ? a.y - height : a.y, w: width, h: height };
}
function createShape(s: Scene, start: Sample, type: ShapeKind): Drag {
  const id = crypto.randomUUID();
  const a = point(s, start);
  const { w, h } = defaultSize(type);
  const initial = { x: type === "text" ? a.x : a.x - w / 2, y: a.y - h / 2, w, h };
  return (p, moved) => {
    const rect = moved ? shapeBox(a, point(s, p), p.shift) : initial;
    const shape = applyStyle({ type, id, ...rect }, s.style);
    const items = type === "frame" ? [shape, ...s.items] : [...s.items, shape];
    const draft: Draft = { items, ids: [id], done: true };
    if (type === "text" || type === "note") draft.edit = id;
    return draft;
  };
}
function pen(s: Scene, start: Sample): Drag {
  const id = crypto.randomUUID();
  const points: Point[] = [{ x: start.x, y: start.y }];
  return (p) => {
    if (distance(points.at(-1)!, p) * s.zoom >= 1) points.push({ x: p.x, y: p.y });
    const stroke = applyStyle(
      {
        id,
        type: "pen",
        points: points.length === 1 ? [...points, { x: start.x + 0.01, y: start.y }] : points.slice(),
      },
      s.style,
    );
    return { items: [...s.items, stroke], ids: [] };
  };
}
function erase(s: Scene, start: Sample): Drag {
  const ids = new Set<string>();
  let last: Sample | undefined;
  return (p, moved) => {
    // Releasing over the exposed layer is not a second erase.
    const hit = moved ? p : start;
    if (hit.target && (!last || distance(last, hit) * s.zoom >= 3)) {
      ids.add(hit.target);
      last = hit;
    }
    return ids.size ? { items: removeItems(s.items, ids), ids: [] } : {};
  };
}
function endpoint(s: Scene, p: Sample): Endpoint {
  const item = p.target && s.map.get(p.target);
  return item && "w" in item ? item.id : point(s, p);
}
function link(s: Scene, start: Sample, side: "from" | "to", existing?: Connector): Drag {
  const arrow =
    existing ??
    applyStyle({ id: crypto.randomUUID(), type: "arrow", from: endpoint(s, start), to: point(s, start) }, s.style);
  if (arrow.type !== "arrow") throw new Error("Expected arrow");
  const fixed = side === "to" ? arrow.from : arrow.to;
  return (p, moved) => {
    if (!moved) return {};
    const candidate = endpoint(s, p);
    const end = candidate === fixed ? point(s, p) : candidate;
    const next = { ...arrow, [side]: end };
    const items = existing ? s.items.map((i) => (i === existing ? next : i)) : [...s.items, next];
    const draft: Draft = { items, ids: [arrow.id], done: true };
    if (typeof end === "string") draft.bind = end;
    return draft;
  };
}

// Edges and centers have priority over the grid. Compare in screen pixels so the
// magnetic range doesn't grow with zoom. Holding Alt bypasses both.
function align(pos: number, length: number, targets: number[], threshold: number) {
  let offset = grid(pos) - pos;
  let mark: number | undefined;
  for (const source of [pos, pos + length / 2, pos + length]) {
    for (const target of targets) {
      const gap = target - source;
      if (Math.abs(gap) >= threshold) continue;
      threshold = Math.abs(gap);
      mark = target;
      offset = gap;
    }
  }
  return { offset, mark };
}
function translation(s: Scene, start: Sample, bounds: Box, stationary: Shape[]) {
  const targets = {
    x: stationary.flatMap((b) => [b.x, b.x + b.w / 2, b.x + b.w]),
    y: stationary.flatMap((b) => [b.y, b.y + b.h / 2, b.y + b.h]),
  };
  return (p: Sample) => {
    const delta = { x: p.x - start.x, y: p.y - start.y };
    const guide: Partial<Point> = {};
    const lock = p.shift ? (Math.abs(delta.x) > Math.abs(delta.y) ? "y" : "x") : null;
    if (lock) delta[lock] = 0;
    if (!s.snap || p.alt) return { delta, guide };
    for (const axis of ["x", "y"] as const) {
      if (axis === lock) continue;
      const { offset, mark } = align(
        bounds[axis] + delta[axis],
        axis === "x" ? bounds.w : bounds.h,
        targets[axis],
        5 / s.zoom,
      );
      delta[axis] += offset;
      if (mark !== undefined) guide[axis] = mark;
    }
    return { delta, guide };
  };
}
function move(s: Scene, start: Sample, target: string): Drag {
  const selected = s.selection.includes(target);
  const ids = selected ? s.selection : [...(start.shift ? s.selection : []), target];
  const moving = movingIds(s.items, ids);
  const bounds = canvasBounds(
    s.items.filter((i) => ids.includes(i.id)),
    s.map,
  );
  const offset = translation(
    s,
    start,
    bounds,
    s.items.filter((i): i is Shape => "w" in i && !moving.has(i.id)),
  );
  return (p, moved) => {
    if (!moved && selected && start.shift) return { ids: ids.filter((id) => id !== target) };
    if (!moved || s.readOnly) return { ids };
    const { delta, guide } = offset(p);
    const items = s.items.map((i) => (moving.has(i.id) ? moveItem(i, delta) : i));
    return { items, guide, ids };
  };
}
function resize(s: Scene, start: Sample, b: Box, handle: string): (p: Sample) => Box {
  const left = handle.includes("w"),
    top = handle.includes("n");
  const horizontal = left || handle.includes("e"),
    vertical = top || handle.includes("s");
  const x = left ? b.x + b.w : b.x,
    y = top ? b.y + b.h : b.y;
  const sx = left ? -1 : 1,
    sy = top ? -1 : 1;
  return (p) => {
    const end = point(s, { ...p, x: x + sx * b.w + p.x - start.x, y: y + sy * b.h + p.y - start.y });
    let w = horizontal ? Math.max(8, sx * (end.x - x)) : b.w;
    let h = vertical ? Math.max(8, sy * (end.y - y)) : b.h;
    if (p.shift && horizontal && vertical) {
      const ratio = Math.max(w / b.w, h / b.h);
      w = b.w * ratio;
      h = b.h * ratio;
    }
    return { x: left ? x - w : x, y: top ? y - h : y, w, h };
  };
}
function handleDrag(s: Scene, start: Sample, handle: string): Drag {
  if (s.crop) {
    const region = resize(s, start, s.crop, handle);
    return (p, moved) => (moved ? { region: region(p) } : {});
  }
  const item = s.map.get(s.selection[0] ?? "");
  if (item?.type === "arrow" && (handle === "from" || handle === "to")) return link(s, start, handle, item);
  if (!item || !("w" in item)) return () => ({});
  if (handle === "connect") return link(s, { ...start, target: item.id }, "to");
  const resized = resize(s, start, item, handle);
  return (p, moved) => (moved ? { items: s.items.map((i) => (i === item ? { ...item, ...resized(p) } : i)) } : {});
}
function selectDrag(s: Scene, start: Sample, handle?: string): Drag {
  if (handle) return handleDrag(s, start, handle);
  const b = s.crop;
  if (b && inside(b, start)) return (p) => ({ region: { ...b, x: b.x + p.x - start.x, y: b.y + p.y - start.y } });
  return start.target ? move(s, start, start.target) : marquee(s, start);
}
export function begin(s: Scene, start: Sample, handle?: string): Drag {
  if (s.tool === "crop") return (p, moved) => (moved ? { region: shapeBox(start, p, p.shift), done: true } : {});
  const tool = s.readOnly ? "select" : s.tool;
  switch (tool) {
    case "select": {
      return selectDrag(s, start, handle);
    }
    case "pen":
      return pen(s, start);
    case "eraser":
      return erase(s, start);
    case "arrow":
      return link(s, start, "to");
    case "hand":
      return () => ({});
    default:
      return createShape(s, start, tool);
  }
}
