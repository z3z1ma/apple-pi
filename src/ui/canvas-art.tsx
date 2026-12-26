import geistUrl from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2";
import { memo, useMemo } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Box, Color, Connector, Item, Point, Shape, Stroke } from "../core/canvas.ts";
import {
  arrowPath,
  canvasBounds,
  capRadius,
  cornerRadius,
  expand,
  itemMap,
  labelBox,
  labelSize,
  type ItemMap,
} from "../core/canvas-geometry.ts";

const palette: Record<Color, [string, string]> = {
  gray: ["#46505d", "#ced5dd"],
  blue: ["#275cbd", "#86b6ff"],
  teal: ["#047773", "#60d6cc"],
  green: ["#29753d", "#8ad99c"],
  yellow: ["#916400", "#ffd257"],
  orange: ["#ae4916", "#ffac74"],
  red: ["#ba3540", "#ff9299"],
  pink: ["#ae3579", "#ffa2d4"],
  purple: ["#7244bc", "#c3a1ff"],
};
export function canvasColor(color: Color = "gray") {
  const [light, dark] = palette[color];
  return `light-dark(${light},${dark})`;
}
const paper = "var(--bg,white)";
const family = '"Geist Variable",system-ui,sans-serif';
const defaultInk = "var(--fg,#171717)";
function shapeFill(item: Shape, color: string) {
  const mode = item.fill ?? (item.type === "frame" || item.type === "text" ? "none" : "soft");
  if (mode === "solid") return color;
  if (mode === "none") return "transparent";
  if (item.type === "note" && (!item.color || item.color === "yellow")) return "light-dark(#fff1a7,#544622)";
  return `color-mix(in srgb, ${color} ${item.type === "note" ? 24 : 11}%, ${paper})`;
}
function ink(item: Item, color: string) {
  if ("fill" in item && item.fill === "solid") return paper;
  return item.type === "text" || item.type === "frame" || item.type === "arrow" ? color : defaultInk;
}

export function labelAlign(item: Item) {
  if (!("w" in item)) return "center";
  return item.align ?? (item.type === "text" || item.type === "frame" || item.type === "note" ? "left" : "center");
}

let ruler: CanvasRenderingContext2D | null;
const graphemes = new Intl.Segmenter();
function* words(text: string, fits: (word: string) => boolean) {
  for (const token of text.matchAll(/\n|[^\S\n]+|\S+/gu)) {
    const word = token[0];
    if (!word.trim() || fits(word)) yield word;
    else for (const { segment } of graphemes.segment(word)) yield segment;
  }
}
function ellipsis(line: string, fits: (str: string) => boolean) {
  const glyphs = Array.from(graphemes.segment(line), (part) => part.segment);
  while (glyphs.length && !fits(glyphs.join("") + "…")) glyphs.pop();
  return glyphs.join("") + "…";
}
// Use native font metrics and split overlong words only at grapheme boundaries.
function linesOf(text: string, width: number, limit: number, font: string) {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) throw new Error("Cannot measure canvas labels.");
  ruler.font = font;
  const fits = (str: string) => ruler!.measureText(str).width <= width;
  const lines: string[] = [];
  let current = "";
  for (const token of words(text.trimEnd(), fits)) {
    if (token === "\n" || (current && !fits(current + token))) {
      if (lines.length + 1 >= limit) return { lines: [...lines, ellipsis(current.trimEnd(), fits)], truncated: true };
      lines.push(current.trimEnd());
      current = "";
    }
    if (current || token.trim()) current += token;
  }
  lines.push(current.trimEnd());
  return { lines, truncated: false };
}

// Auto-grow only when the author commits a label; moving or zooming the
// canvas must never mutate the diagram as a side effect of font metrics.
export function textHeight(item: Shape) {
  const size = labelSize(item);
  const inset = item.type === "note" ? Math.min(12, item.w * 0.1) : 0;
  const { lines } = linesOf(
    item.text ?? "",
    item.w - 2 * inset,
    Infinity,
    `${item.bold ? 700 : 500} ${size}px ${family}`,
  );
  return Math.min(100000, Math.ceil(lines.length * size * 1.25 + 2 * inset));
}

function Label({ item, box, color }: { item: Item; box: Box; color: string }) {
  const { x, y, w, h } = box;
  const align = labelAlign(item);
  const size = labelSize(item),
    leading = 1.25 * size;
  const weight = item.bold ? 700 : 500;
  const { lines, truncated } = useMemo(
    () => linesOf(item.text!, w, Math.max(1, Math.floor(h / leading)), `${weight} ${size}px ${family}`),
    [item.text, w, h, leading, size, weight],
  );
  const left = align === "left" ? x : align === "right" ? x + w : x + w / 2;
  const top = item.type === "note" || item.type === "frame" ? y : y + (h - lines.length * leading) / 2;
  const floating = item.type === "pen" || item.type === "arrow";
  return (
    <text
      data-truncated={truncated ? item.id : undefined}
      x={left}
      fontFamily={family}
      fontSize={size}
      fontWeight={weight}
      textAnchor={({ left: "start", right: "end", center: "middle" } as const)[align]}
      fill={ink(item, color)}
      stroke={floating ? paper : "none"}
      strokeWidth={7}
      strokeDasharray="none"
      paintOrder="stroke"
      style={{ whiteSpace: "pre" }}
    >
      {lines.map((line, i) => (
        <tspan key={i} x={left} y={top + leading * (i + 0.5) + size * 0.35}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function silhouette(item: Shape) {
  const { x, y, w, h } = item;
  if (item.type === "ellipse") return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} />;
  if (item.type === "diamond")
    return <path d={`M${x + w / 2} ${y}l${w / 2} ${h / 2} -${w / 2} ${h / 2} -${w / 2} -${h / 2}Z`} />;
  if (item.type === "database") {
    const r = capRadius(item),
      arc = `a${w / 2} ${r} 0 0 1`;
    return (
      <>
        <path d={`M${x} ${y + r}${arc} ${w} 0v${h - 2 * r}${arc} -${w} 0Z`} />
        <path fill="none" d={`M${x + w} ${y + r}${arc} -${w} 0`} />
      </>
    );
  }
  return <rect x={x} y={y} width={w} height={h} rx={cornerRadius(item)} />;
}

function ShapeArt({ item, color, zoom }: { item: Shape; color: string; zoom: number }) {
  const border = item.type === "text" ? "none" : color;
  const frame = item.type === "frame";
  return (
    <>
      {frame && (
        <rect
          x={item.x}
          y={item.y}
          width={item.w}
          height={item.h}
          stroke="transparent"
          strokeWidth={12 / zoom}
          fill="none"
          pointerEvents="stroke"
        />
      )}
      <g
        stroke={border}
        strokeWidth={frame ? 1 : 1.7}
        strokeOpacity={item.type === "note" ? 0.25 : 1}
        fill={shapeFill(item, color)}
        pointerEvents={frame ? "stroke" : "all"}
      >
        {silhouette(item)}
      </g>
    </>
  );
}

function penPath({ points }: Stroke) {
  const first = points[0]!;
  let d = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!,
      q = points[i + 1]!;
    d += `Q${p.x} ${p.y} ${(p.x + q.x) / 2} ${(p.y + q.y) / 2}`;
  }
  const last = points.at(-1)!;
  return `${d}L${last.x} ${last.y}`;
}
function head(point: Point, angle: number) {
  return (
    <path transform={`translate(${point.x} ${point.y}) rotate(${angle})`} strokeDasharray="none" d="M-9 -5 L0 0 -9 5" />
  );
}
function LineArt({ item, map, color, zoom }: { item: Connector | Stroke; map: ItemMap; color: string; zoom: number }) {
  const arrow = item.type === "arrow" ? arrowPath(item, map) : undefined;
  const width = item.type === "pen" ? (item.width ?? 3) : 2;
  const heads = item.type === "arrow" ? item.head : undefined;
  const d = item.type === "pen" ? penPath(item) : arrow!.d;
  return (
    <g fill="none" stroke={color} strokeWidth={width}>
      <path d={d} stroke="transparent" strokeWidth={width + 12 / zoom} strokeDasharray="none" pointerEvents="stroke" />
      <path d={d} />
      {arrow && heads !== "none" && head(arrow.to, arrow.angle)}
      {arrow && heads === "both" && head(arrow.from, arrow.angle + 180)}
    </g>
  );
}

const Figure = memo(function Figure({
  item,
  map,
  zoom,
  editing,
}: {
  item: Item;
  map: ItemMap;
  zoom: number;
  editing: boolean;
}) {
  const color = canvasColor(item.color ?? (item.type === "note" ? "yellow" : "gray"));
  return (
    <g data-item={item.id} strokeDasharray={item.dashed ? "7 6" : undefined}>
      {"w" in item ? (
        <ShapeArt item={item} color={color} zoom={zoom} />
      ) : (
        <LineArt item={item} map={map} color={color} zoom={zoom} />
      )}
      {!editing && item.text && <Label item={item} box={labelBox(item, map)} color={color} />}
    </g>
  );
});
const unbound: ItemMap = new Map();
export function CanvasArt({
  items,
  zoom = 1,
  editing,
}: {
  items: readonly Item[];
  zoom?: number;
  editing?: string | undefined;
}) {
  const map = useMemo(() => itemMap(items), [items]);
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      {items.map((item) => (
        <Figure
          key={item.id}
          item={item}
          map={item.type === "arrow" ? map : unbound}
          zoom={zoom}
          editing={editing === item.id}
        />
      ))}
    </g>
  );
}

// Render the same scene without viewport chrome or editor state. A standalone SVG
// defaults to the light palette, independent of both sender and recipient themes.
function serialize(
  items: readonly Item[],
  box: Box,
  width: number,
  height: number,
  font: string,
  onTruncated?: (ids: string[]) => void,
) {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    flushSync(() =>
      root.render(
        <svg width={width} height={height} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} preserveAspectRatio="none">
          <style>{font}</style>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="white" />
          <CanvasArt items={items} />
        </svg>,
      ),
    );
    onTruncated?.(
      Array.from(container.querySelectorAll<SVGTextElement>("[data-truncated]"), (label) => label.dataset.truncated!),
    );
    return new XMLSerializer().serializeToString(container.firstElementChild!);
  } finally {
    root.unmount();
  }
}
// SVG images cannot refer to the host page's fonts. Inline the already
// packaged Geist face; native fallback still covers emoji and other scripts.
async function exportFont() {
  try {
    const response = await fetch(geistUrl);
    if (!response.ok) return "";
    const data = (await response.bytes()).toBase64();
    return `@font-face{font-family:"Geist Variable";font-weight:100 900;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  } catch {
    return "";
  }
}
export async function canvasPng(
  items: readonly Item[],
  box: Box = expand(canvasBounds(items), 24),
  onTruncated?: (ids: string[]) => void,
): Promise<Blob> {
  const scale = Math.min(2, 2400 / Math.max(box.w, box.h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(2400, Math.ceil(box.w * scale));
  canvas.height = Math.min(2400, Math.ceil(box.h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot create canvas image.");
  const [font] = await Promise.all([exportFont(), document.fonts.load(`500 16px ${family}`).catch(() => {})]);
  const source = serialize(items, box, canvas.width, canvas.height, font, onTruncated);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  await image.decode();
  ctx.drawImage(image, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode canvas image.")))),
  );
}
