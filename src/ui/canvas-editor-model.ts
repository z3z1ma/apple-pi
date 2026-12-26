import type { Connector, Item, Point, Shape, Stroke } from "../core/canvas.ts";
import { arrowPath, canvasBounds, itemBounds, itemMap } from "../core/canvas-geometry.ts";

export type Tool = "select" | "hand" | "crop" | "eraser" | Item["type"];
export type Style = Pick<Shape, "fill" | "align" | "bold" | "dashed" | "fontSize" | "color"> &
  Pick<Connector, "route" | "head"> &
  Pick<Stroke, "width">;

export function applyStyle(item: Item, style: Style): Item {
  const { width, route, head, align, fill, bold, fontSize, ...common } = style;
  if (item.type === "pen") return { ...item, ...common, ...(width && { width }) };
  const label = { ...common, ...(bold !== undefined && { bold }), ...(fontSize && { fontSize }) };
  if (item.type === "arrow") return { ...item, ...label, ...(route && { route }), ...(head && { head }) };
  return { ...item, ...label, ...(align && { align }), ...(fill && { fill }) };
}

export function moveItem(item: Item, delta: Point): Item {
  const move = (p: Point) => ({ x: p.x + delta.x, y: p.y + delta.y });
  if (item.type === "pen") return { ...item, points: item.points.map(move) };
  if (item.type === "arrow")
    return {
      ...item,
      from: typeof item.from === "string" ? item.from : move(item.from),
      to: typeof item.to === "string" ? item.to : move(item.to),
    };
  return { ...item, ...move(item) };
}

export function removeItems(items: Item[], ids: Set<string>) {
  const gone = (end: Connector["from"]) => typeof end === "string" && ids.has(end);
  return items.filter((item) => !ids.has(item.id) && !(item.type === "arrow" && (gone(item.from) || gone(item.to))));
}

// Include wiring internal to the copied subgraph; loose ends at the boundary
// retain their rendered coordinates, never a reference to the original node.
export function fragment(items: Item[], ids: Set<string>) {
  const map = itemMap(items);
  const bound = (end: Connector["from"]) => typeof end === "string" && ids.has(end);
  return items
    .filter((item) => ids.has(item.id) || (item.type === "arrow" && bound(item.from) && bound(item.to)))
    .map((item) => {
      if (item.type !== "arrow") return item;
      const path = arrowPath(item, map);
      return { ...item, from: bound(item.from) ? item.from : path.from, to: bound(item.to) ? item.to : path.to };
    });
}

export function duplicate(items: Item[], delta: Point) {
  const names = new Map(items.map(({ id }) => [id, crypto.randomUUID()]));
  const remap = (end: Connector["from"]) => (typeof end === "string" ? names.get(end)! : end);
  return items.map((item) => {
    const copy = moveItem({ ...item, id: names.get(item.id)! }, delta);
    return copy.type === "arrow" ? { ...copy, from: remap(copy.from), to: remap(copy.to) } : copy;
  });
}

export function arrange(items: Item[], ids: Set<string>, axis: "x" | "y", position: 0 | 0.5 | 1 | "space") {
  const map = itemMap(items);
  const size = axis === "x" ? "w" : "h";
  const movable = items.filter((item) => ids.has(item.id) && item.type !== "arrow");
  const total = canvasBounds(movable, map);
  const boxes = movable.map((item) => ({ item, box: itemBounds(item, map) })).sort((a, b) => a.box[axis] - b.box[axis]);
  const gap = (total[size] - boxes.reduce((s, b) => s + b.box[size], 0)) / (boxes.length - 1);
  let cursor = total[axis];
  const moved = new Map<string, Item>();
  for (const { item, box } of boxes) {
    const start = position === "space" ? cursor : total[axis] + (total[size] - box[size]) * position;
    moved.set(item.id, moveItem(item, { x: 0, y: 0, [axis]: start - box[axis] }));
    cursor += box[size] + gap;
  }
  return items.map((item) => moved.get(item.id) ?? item);
}
