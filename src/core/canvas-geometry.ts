import type { Box, Connector, Endpoint, Item, Point, Shape, Stroke } from "./canvas.ts";

export type ItemMap = ReadonlyMap<string, Item>;
export const itemMap = (items: readonly Item[]): ItemMap => new Map(items.map((item) => [item.id, item]));
export const center = ({ x, y, w, h }: Box): Point => ({ x: x + w / 2, y: y + h / 2 });
export const expand = ({ x, y, w, h }: Box, n: number): Box => ({ x: x - n, y: y - n, w: w + 2 * n, h: h + 2 * n });
const zero = { x: 0, y: 0, w: 0, h: 0 };
const dot = ({ x, y }: Point): Box => ({ x, y, w: 0, h: 0 });
function union(a: Box, b: Box) {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

type Anchor = Box & { type?: Shape["type"] };
function endpoint(end: Endpoint, map: ItemMap): Anchor {
  if (typeof end !== "string") return dot(end);
  const item = map.get(end);
  return item && "w" in item ? item : zero;
}

export const cornerRadius = ({ w, h, type }: Anchor) =>
  type === "note" ? Math.min(2, w / 2, h / 2) : Math.min(10, h * 0.16, w * 0.16);
export const capRadius = ({ w, h }: Box) => Math.min(h * 0.12, w * 0.2, 14);

// A database is a rounded box with half-ellipses as wide as the box.
// In the corner quadrant, normalize the ellipse to a unit circle, then
// project its center onto the ray to find the outer intersection.
function roundedScale(box: Anchor, x: number, y: number) {
  const rx = box.type === "database" ? box.w / 2 : cornerRadius(box);
  const ry = box.type === "database" ? capRadius(box) : rx;
  const cx = box.w / 2 - rx,
    cy = box.h / 2 - ry;
  if (x <= cx || y <= cy) return 1;
  const u = x / rx,
    v = y / ry,
    len = Math.hypot(u, v);
  const along = ((u * cx) / rx + (v * cy) / ry) / len;
  const across = ((u * cy) / ry - (v * cx) / rx) / len;
  return (along + Math.sqrt(Math.max(0, 1 - across * across))) / len;
}

// Intersect the centerline with the actual outline, not the rectangular selection.
function boundary(box: Anchor, dx: number, dy: number) {
  const p = center(box);
  if (!box.w || !box.h || (!dx && !dy)) return p;
  const x = (2 * Math.abs(dx)) / box.w,
    y = (2 * Math.abs(dy)) / box.h;
  let scale = 1 / Math.max(x, y);
  if (box.type === "ellipse") scale = 1 / Math.hypot(x, y);
  else if (box.type === "diamond") scale = 1 / (x + y);
  else scale *= roundedScale(box, Math.abs(dx) * scale, Math.abs(dy) * scale);
  return { x: p.x + dx * scale, y: p.y + dy * scale };
}
const xy = (p: Point) => `${p.x} ${p.y}`;
function roundedElbow(a: Point, b: Point, horizontal: boolean) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const r = Math.min(12, Math.abs(dx) / (horizontal ? 4 : 2), Math.abs(dy) / (horizontal ? 2 : 4));
  const rx = Math.sign(dx) * r,
    ry = Math.sign(dy) * r;
  if (horizontal) return `h${dx / 2 - rx}q${rx} 0 ${rx} ${ry}v${dy - 2 * ry}q0 ${ry} ${rx} ${ry}L${xy(b)}`;
  return `v${dy / 2 - ry}q0 ${ry} ${rx} ${ry}h${dx - 2 * rx}q${rx} 0 ${rx} ${ry}L${xy(b)}`;
}

export function arrowPath(item: Connector, map: ItemMap) {
  const a = endpoint(item.from, map),
    b = endpoint(item.to, map);
  const dx = center(b).x - center(a).x,
    dy = center(b).y - center(a).y;
  const horizontal = Math.abs(dx) - (a.w + b.w) / 2 >= Math.abs(dy) - (a.h + b.h) / 2;
  const direct = !item.route || item.route === "straight";
  const vx = direct || horizontal ? dx : 0,
    vy = direct || !horizontal ? dy : 0;
  const from = boundary(a, vx, vy),
    to = boundary(b, -vx, -vy);
  const mid = center(union(dot(from), dot(to)));
  const angle = (Math.atan2(vy, vx) * 180) / Math.PI;
  let d = `M${xy(from)}`;
  if (direct) d += `L${xy(to)}`;
  else if (item.route === "elbow") d += roundedElbow(from, to, horizontal);
  else
    d += horizontal
      ? `C${mid.x} ${from.y} ${mid.x} ${to.y} ${xy(to)}`
      : `C${from.x} ${mid.y} ${to.x} ${mid.y} ${xy(to)}`;
  return { from, to, mid, angle, d };
}

function penBounds(item: Stroke) {
  let box = dot(item.points[0] ?? zero);
  for (const point of item.points) box = union(box, dot(point));
  return expand(box, (item.width ?? 3) / 2);
}

export function labelSize(item: Item) {
  return item.fontSize ?? (item.type === "arrow" ? 14 : 16);
}

function floatingLabel(item: Connector | Stroke, p: Point) {
  const size = labelSize(item);
  const w = size * Math.min(16, (item.text?.length ?? 10) * 0.75 + 1),
    h =
      size *
      1.25 *
      Math.min(3, Math.max(item.text?.split("\n").length ?? 1, Math.ceil(((item.text?.length ?? 1) + 1) / 20)));
  return { x: p.x - w / 2, y: p.y - h / 2, w, h };
}

export function labelBox(item: Item, map: ItemMap): Box {
  if (item.type === "arrow") return floatingLabel(item, arrowPath(item, map).mid);
  if (item.type === "pen") return floatingLabel(item, center(penBounds(item)));
  const { x, y, w, h } = item;
  if (item.type === "text") return { x, y, w, h };
  if (item.type === "diamond") return { x: x + w * 0.22, y: y + h * 0.28, w: w * 0.56, h: h * 0.44 };
  if (item.type === "ellipse") return { x: x + w * 0.12, y: y + h * 0.18, w: w * 0.76, h: h * 0.64 };
  const area = expand(item, -Math.min(12, w * 0.1, h * 0.12));
  if (item.type === "database") {
    const rim = capRadius(item);
    return { ...area, y: area.y + 2 * rim, h: area.h - 2 * rim };
  }
  return area;
}

export function itemBounds(item: Item, map: ItemMap): Box {
  if ("w" in item) return expand(item, 0);
  const box = item.type === "pen" ? penBounds(item) : arrowBounds(item, map);
  return item.text ? union(box, expand(labelBox(item, map), 4)) : box;
}
function arrowBounds(item: Connector, map: ItemMap) {
  const { from, to } = arrowPath(item, map);
  return expand(union(dot(from), dot(to)), 6);
}
export function canvasBounds(items: readonly Item[], map: ItemMap = itemMap(items)): Box {
  let bounds: Box | undefined;
  for (const item of items) {
    const box = itemBounds(item, map);
    bounds = bounds ? union(bounds, box) : box;
  }
  return bounds ?? { ...zero };
}

export function inside(b: Box, p: Point) {
  return b.x <= p.x && p.x <= b.x + b.w && b.y <= p.y && p.y <= b.y + b.h;
}
export function contains(a: Box, b: Box) {
  return inside(a, b) && inside(a, { x: b.x + b.w, y: b.y + b.h });
}

// A frame carries every enclosed figure without changing the document stacking order.
export function movingIds(items: readonly Item[], ids: string[]) {
  const moving = new Set(ids);
  const frames = items.filter((i): i is Shape => i.type === "frame" && moving.has(i.id));
  if (!frames.length) return moving;
  const map = itemMap(items);
  for (const item of items) {
    const bounds = itemBounds(item, map);
    if (frames.some((frame) => contains(frame, bounds))) moving.add(item.id);
  }
  return moving;
}
