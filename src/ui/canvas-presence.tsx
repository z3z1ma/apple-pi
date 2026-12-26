import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";
import type { Box, Item, Point } from "../core/canvas.ts";
import { canvasSync, type CanvasMember, type CanvasPresence } from "../core/canvas-room.ts";
import { expand, itemBounds, itemMap } from "../core/canvas-geometry.ts";
import { local, world, type View } from "./canvas-stage-view.ts";

export type Collaboration = {
  presence?: { publish: (value: CanvasPresence | undefined) => void; peers: CanvasMember[] } | undefined;
  jump?: Box | undefined;
};
type Size = Pick<Box, "w" | "h">;

// Sample only the diagram surface. Retain client coordinates so a stationary
// pointer stays accurate across wheel zoom, pan and panel resizes.
export function usePresence(
  root: RefObject<SVGSVGElement | null>,
  view: View,
  size: Size,
  stage: Collaboration & { selection: string[] },
) {
  const publish = stage.presence?.publish;
  const pointer = useRef<{ clientX: number; clientY: number } | null>(null);
  const selection = stage.selection.slice(0, 64);
  const report = useEffectEvent(() => {
    if (!publish || !size.w || !size.h) return;
    const cursor = pointer.current && world(view, local(root.current!, pointer.current));
    // Unlimited pan and extreme zoom can exceed the wire bounds. Drop
    // presence rather than invalidating a sync that also carries edits.
    const sample = canvasSync.shape.presence.safeParse({
      cursor,
      selection,
      view: { x: -view.x / view.z, y: -view.y / view.z, w: size.w / view.z, h: size.h / view.z },
    });
    publish(sample.data);
  });
  useLayoutEffect(() => {
    report();
  }, [publish, view, size, selection.join(",")]);
  useLayoutEffect(() => {
    if (!publish) return;
    const el = root.current!;
    let idle: number | undefined;
    function move(e: PointerEvent) {
      if (!e.isPrimary) return;
      pointer.current = { clientX: e.clientX, clientY: e.clientY };
      window.clearTimeout(idle);
      idle = window.setTimeout(clear, 5000);
      report();
    }
    function clear() {
      window.clearTimeout(idle);
      pointer.current = null;
      report();
    }
    function up(e: PointerEvent) {
      if (e.pointerType === "touch") clear();
    }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    el.addEventListener("pointerdown", move, options);
    el.addEventListener("pointermove", move, options);
    el.addEventListener("pointerup", up, options);
    el.addEventListener("pointerleave", clear, options);
    el.addEventListener("pointercancel", clear, options);
    window.addEventListener("blur", clear, options);
    return () => {
      controller.abort();
      window.clearTimeout(idle);
      pointer.current = null;
    };
  }, [publish]);
}

function Cursor({ cursor, view, size, name }: { cursor: Point; view: View; size: Size; name: string }) {
  const x = cursor.x * view.z + view.x,
    y = cursor.y * view.z + view.y;
  if (x < 0 || y < 0 || x >= size.w || y >= size.h) return null;
  const width = Math.max(0, Math.min(144, size.w / 2 - 12));
  const left = x > size.w / 2;
  const above = y < size.h / 2 ? y > 28 : y + 40 > size.h;
  return (
    <g transform={`translate(${cursor.x} ${cursor.y}) scale(${1 / view.z})`}>
      <path d="M0 0 5 17 8 9 16 6Z" fill="currentColor" stroke="var(--bg)" strokeWidth={1.5} strokeLinejoin="round" />
      <foreignObject x={left ? -width - 5 : 10} y={above ? -27 : 13} width={width} height={28}>
        <span className="canvas-peer" style={{ float: left ? "right" : "left" }}>
          <bdi>{name}</bdi>
        </span>
      </foreignObject>
    </g>
  );
}

export function Collaborators({
  presence: session,
  items,
  view,
  size,
}: {
  presence: Collaboration["presence"];
  items: Item[];
  view: View;
  size: Size;
}) {
  if (!session?.peers.length) return null;
  const map = itemMap(items);
  return (
    <g aria-hidden="true" pointerEvents="none">
      {session.peers.map(
        ({ key, color, name, presence }) =>
          presence && (
            <g key={key} color={color} className="canvas-participant">
              {[...new Set(presence.selection)].map((id) => {
                const item = map.get(id);
                if (!item) return null;
                const { x, y, w, h } = expand(itemBounds(item, map), 6 / view.z);
                return (
                  <rect
                    key={id}
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.5}
                    strokeDasharray="5 3"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              {presence.cursor && <Cursor cursor={presence.cursor} view={view} size={size} name={name} />}
            </g>
          ),
      )}
    </g>
  );
}
