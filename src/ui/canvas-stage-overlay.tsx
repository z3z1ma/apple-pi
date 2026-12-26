import { useLayoutEffect, useRef } from "react";
import type { Box, Item, Point } from "../core/canvas.ts";
import { arrowPath, expand, itemBounds, itemMap, labelBox, labelSize, type ItemMap } from "../core/canvas-geometry.ts";
import { labelAlign } from "./canvas-art.tsx";
import type { Draft } from "./canvas-stage-drag.ts";
import type { View } from "./canvas-stage-view.ts";

function Ring({ box, fill = "none", dash }: { box: Box; fill?: string; dash?: string }) {
  return (
    <rect
      x={box.x}
      y={box.y}
      width={box.w}
      height={box.h}
      strokeDasharray={dash}
      fill={fill}
      vectorEffect="non-scaling-stroke"
    />
  );
}
function Grip({ point, z, name, cursor }: { point: Point; z: number; name: string; cursor: string }) {
  return (
    <g
      transform={`translate(${point.x} ${point.y}) scale(${1 / z})`}
      data-grip={name}
      style={{ cursor }}
      pointerEvents="all"
    >
      <circle className="canvas-grip-hit" r={9} stroke="none" fill="transparent" />
      <rect x={-4} y={-4} width={8} height={8} rx={cursor === "crosshair" ? 4 : 2} fill="var(--bg)" />
    </g>
  );
}
function Handles({ box, z }: { box: Box; z: number }) {
  const nodes = [];
  for (const [i, h] of ["w", "", "e"].entries())
    for (const [j, v] of ["n", "", "s"].entries()) {
      const name = v + h;
      if (!name || (!h && box.w * z < 54) || (!v && box.h * z < 54)) continue;
      const point = { x: box.x + (i * box.w) / 2, y: box.y + (j * box.h) / 2 };
      nodes.push(<Grip key={name} name={name} point={point} z={z} cursor={`${name}-resize`} />);
    }
  return nodes;
}
function Ports({ box, z }: { box: Box; z: number }) {
  const cx = box.x + box.w / 2,
    cy = box.y + box.h / 2;
  if (Math.min(box.w, box.h) * z < 42) return null;
  return (
    <g className="canvas-ports" data-grip="connect" pointerEvents="all" cursor="crosshair">
      {[0, 90, 180, 270].map((angle) => (
        <g
          key={angle}
          transform={`translate(${cx} ${cy}) scale(${1 / z}) rotate(${angle}) translate(${((angle % 180 ? box.h : box.w) * z) / 2 + 24} 0)`}
        >
          <title>Drag to connect</title>
          <circle r={9} fill="var(--bg)" />
          <path d="M-4 0H4M0 -4L4 0 0 4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ))}
    </g>
  );
}
function Outline({ item, map, z, active }: { item: Item; map: ItemMap; z: number; active: boolean }) {
  if (item.type === "arrow") {
    const path = arrowPath(item, map);
    return (
      <>
        <path d={path.d} fill="none" strokeWidth={6} opacity={0.4} vectorEffect="non-scaling-stroke" />
        {active && (
          <>
            <Grip point={path.from} z={z} name="from" cursor="crosshair" />
            <Grip point={path.to} z={z} name="to" cursor="crosshair" />
          </>
        )}
      </>
    );
  }
  const bounds = itemBounds(item, map);
  return (
    <>
      <Ring box={expand(bounds, 3 / z)} />
      {active && item.type !== "pen" && (
        <>
          <Handles box={expand(bounds, 3 / z)} z={z} />
          <Ports box={bounds} z={z} />
        </>
      )}
    </>
  );
}
export function Overlay({
  view,
  items,
  draft,
  ids,
  crop,
  enabled,
}: {
  view: View;
  items: Item[];
  draft: Draft;
  ids: string[];
  crop: Box | null;
  enabled: boolean;
}) {
  const { x, y, z } = view;
  const map = itemMap(items);
  const bind = draft.bind && map.get(draft.bind);
  const region = draft.region ?? crop;
  const { x: gx, y: gy } = draft.guide ?? {};
  return (
    <g className="canvas-overlay" pointerEvents="none" stroke="var(--cyan)" strokeWidth={1.5}>
      {ids.map((id) => {
        const item = map.get(id);
        return item && <Outline key={id} item={item} map={map} z={z} active={enabled && ids.length === 1} />;
      })}
      {bind && <Ring box={expand(itemBounds(bind, map), 3 / z)} fill="var(--select)" />}
      {draft.marquee && <Ring box={draft.marquee} fill="var(--select)" />}
      {region && (
        <>
          <Ring box={region} fill="var(--select)" dash="6 3" />
          <Handles box={region} z={z} />
        </>
      )}
      <g strokeWidth={1} strokeDasharray="3 3" transform={`scale(${1 / z}) translate(${-x} ${-y})`}>
        {gx !== undefined && <line x1={gx * z + x} x2={gx * z + x} y2="100%" />}
        {gy !== undefined && <line y1={gy * z + y} y2={gy * z + y} x2="100%" />}
      </g>
    </g>
  );
}

export type Editing = { item: Item; items: Item[]; fresh: boolean };
export function InlineLabel({
  edit,
  view,
  close,
}: {
  edit: Editing;
  view: View;
  close: (value: string | null, focus: boolean) => void;
}) {
  const { item, items } = edit;
  const b = labelBox(item, itemMap(items));
  const input = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const fontSize = Math.max(16, Math.min(72, labelSize(item) * view.z));
  const top = item.type === "frame" || item.type === "note";
  const x = (b.x + b.w / 2) * view.z + view.x;
  const y = (b.y + (top ? 0 : b.h / 2)) * view.z + view.y;
  useLayoutEffect(() => {
    const field = input.current!;
    const stage = field.parentElement!;
    function place() {
      const { offsetWidth: w, offsetHeight: h } = field;
      field.style.left = `${Math.max(8, Math.min(x - w / 2, stage.clientWidth - w - 8))}px`;
      field.style.top = `${Math.max(8, Math.min(y - (top ? 4 : h / 2), stage.clientHeight - h - 8))}px`;
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(field);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [x, y, top]);
  useLayoutEffect(() => {
    input.current!.focus({ preventScroll: true });
    input.current!.select();
  }, []);
  function finish(value: string | null, focus: boolean) {
    if (done.current) return;
    done.current = true;
    close(value, focus);
  }
  return (
    <textarea
      ref={input}
      aria-label="Edit label"
      className="canvas-inline-label"
      maxLength={8000}
      defaultValue={item.text}
      style={{
        fontSize,
        fontWeight: item.bold ? 700 : 500,
        textAlign: labelAlign(item),
        width: Math.max(120, b.w * view.z) + 8,
      }}
      onBlur={(e) => finish(e.currentTarget.value, false)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") finish(null, true);
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          finish(e.currentTarget.value, true);
        }
      }}
    />
  );
}
