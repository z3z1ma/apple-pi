import { useImperativeHandle, useLayoutEffect, useRef, useState, type PointerEvent, type Ref } from "react";
import type { Box, CanvasRef, Item, Point } from "../core/canvas.ts";
import { inside, canvasBounds, itemMap } from "../core/canvas-geometry.ts";
import { CanvasArt, textHeight } from "./canvas-art.tsx";
import type { Style, Tool } from "./canvas-editor-model.ts";
import { begin, distance, type Drag, type Draft, type Sample } from "./canvas-stage-drag.ts";
import { InlineLabel, Overlay, type Editing } from "./canvas-stage-overlay.tsx";
import { local, useCamera, world } from "./canvas-stage-view.ts";
import { type Collaboration, Collaborators, usePresence } from "./canvas-presence.tsx";
import "./canvas-stage.css";

export type CanvasStageHandle = {
  fit(box?: Box): void;
  zoom(factor: number): void;
  edit(id: string): void;
  focus(): void;
  center(): Point;
  cancel(): boolean;
};
export type CanvasStageProps = Collaboration & {
  items: Item[];
  selection: string[];
  select(ids: string[]): void;
  commit(items: Item[], ids?: string[]): void;
  tool: Tool;
  setTool(tool: Tool): void;
  style: Style;
  baseline: boolean;
  grid: boolean;
  snap: boolean;
  context(clientX: number, clientY: number): void;
  crop: Box | null;
  setCrop(box: Box | null): void;
  onZoom(zoom: number): void;
  ref: Ref<CanvasStageHandle>;
  readOnly: boolean;
  busy(active: boolean): void;
  focus: CanvasRef | undefined;
};
type Input = PointerEvent<SVGSVGElement>;
type Press = { binding: boolean; origin: Point; drag: Drag; moved: boolean; start: Sample };
function targetAt(el: SVGSVGElement, e: { clientX: number; clientY: number }, shapes?: Set<string>) {
  for (const node of el.ownerDocument.elementsFromPoint(e.clientX, e.clientY)) {
    if (node === el) break;
    const id = node.closest("[data-item]")?.getAttribute("data-item");
    if (id && el.contains(node) && (!shapes || shapes.has(id))) return id;
  }
  return null;
}
function drawingCursor(tool: Tool, hand: boolean, panning: boolean) {
  if (panning) return "grabbing";
  if (hand || tool === "hand") return "grab";
  if (tool === "select") return "default";
  return tool === "text" ? "text" : "crosshair";
}
function shouldPan(e: Input, scene: CanvasStageProps, p: Sample, hand: boolean) {
  if (e.button === 1 || hand || scene.tool === "hand") return true;
  if (scene.tool !== "select" || e.pointerType !== "touch" || p.target) return false;
  if ((e.target as Element).closest("[data-grip]")) return false;
  return !scene.crop || !inside(scene.crop, p);
}
function canTap(s: CanvasStageProps) {
  return s.tool === "select" && !s.readOnly && !s.crop;
}
function changedLabel({ item, fresh }: Editing, value: string) {
  if (!fresh) return value !== (item.text ?? "");
  return item.type !== "text" || !!value.trim();
}
function selectedDraft(s: CanvasStageProps, d: Draft) {
  if (d.region) s.setCrop(d.region);
  else if (d.items && !s.readOnly) s.commit(d.items, d.ids);
  else if (d.ids) s.select(d.ids);
  if (d.done) s.setTool("select");
}

export function CanvasStage(s: CanvasStageProps) {
  const root = useRef<SVGSVGElement>(null);
  const [hand, space] = useState(false);
  const [panning, setPanning] = useState(false);
  const [draft, preview] = useState<Draft>({});
  const [edit, setEdit] = useState<Editing | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const touchTap = useRef<Point | null>(null);
  const press = useRef<Press | null>(null);
  const tap = useRef<{ at: number; target: string | null; pos: Point } | null>(null);
  const camera = useCamera(root, s);
  const { view, size } = camera;
  usePresence(root, view, size, s);
  const focus = () => root.current?.focus({ preventScroll: true });
  const scene = () => ({ ...s, map: itemMap(s.items), zoom: camera.live().z });
  function reset() {
    press.current = null;
    touchTap.current = null;
    pointers.current.clear();
    setPanning(false);
    preview({});
  }
  function cancel() {
    const active = !!edit || !!pointers.current.size;
    reset();
    setEdit(null);
    tap.current = null;
    return active;
  }
  function label(id: string, items = s.items) {
    const item = items.find((i) => i.id === id);
    if (!item || s.readOnly) return;
    setEdit({ item, items, fresh: items !== s.items });
  }
  function close(value: string | null, refocus: boolean) {
    setEdit(null);
    if (refocus) focus();
    if (!edit || value === null || s.readOnly) return;
    if (!changedLabel(edit, value)) return;
    const { item, items } = edit;
    const next = { ...item, text: value };
    if (next.type === "text" || next.type === "note") next.h = Math.max(next.h, textHeight(next));
    s.commit(
      items.map((i) => (i === item ? next : i)),
      [item.id],
    );
  }
  useImperativeHandle(s.ref, () => ({
    fit: (b = canvasBounds(s.items)) => camera.fit(b),
    zoom: camera.zoom,
    edit: label,
    focus,
    center: camera.center,
    cancel,
  }));
  const busy = !!edit || !!press.current;
  useLayoutEffect(() => {
    s.busy(busy);
  }, [busy]);
  // Never publish a gesture based on a superseded document.
  useLayoutEffect(() => {
    cancel();
  }, [s.items, s.readOnly]);
  function sample(e: Input, pos: Point, hit: boolean, binding: boolean): Sample {
    const shapes = binding ? new Set(s.items.filter((i) => "w" in i).map((i) => i.id)) : undefined;
    return {
      ...world(camera.live(), pos),
      shift: e.shiftKey,
      alt: e.altKey,
      target: hit ? targetAt(e.currentTarget, e, shapes) : null,
    };
  }
  function startPan(e: Input, origin: Point) {
    press.current = null;
    touchTap.current = pointers.current.size === 1 && e.pointerType === "touch" && s.tool === "select" ? origin : null;
    preview({});
    setPanning(true);
    tap.current = null;
  }
  function down(e: Input) {
    if (e.button > 1 || pointers.current.size >= 2) return;
    e.preventDefault();
    focus();
    if (edit) return;
    const el = e.currentTarget;
    const origin = local(el, e);
    el.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, origin);
    const start = sample(e, origin, true, s.tool === "arrow");
    if (pointers.current.size === 2 || shouldPan(e, s, start, hand)) {
      startPan(e, origin);
      return;
    }
    const grip = (e.target as Element).closest("[data-grip]")?.getAttribute("data-grip");
    const drag = begin(scene(), start, grip ?? undefined);
    press.current = {
      origin,
      start,
      drag,
      moved: false,
      binding: s.tool === "arrow" || ["from", "to", "connect"].includes(grip ?? ""),
    };
    preview(drag(start, false));
  }
  function advance(e: Input, pos: Point, g: Press) {
    g.moved ||= distance(g.origin, pos) >= (e.pointerType === "touch" ? 6 : 3);
    return g.drag(sample(e, pos, g.binding || s.tool === "eraser", g.binding), g.moved);
  }
  function move(e: Input) {
    const before = pointers.current.get(e.pointerId);
    if (!before) return;
    const pos = local(e.currentTarget, e);
    const fixed = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, pos);
    if (fixed) camera.pinch(before, pos, fixed);
    else if (press.current) preview(advance(e, pos, press.current));
    else camera.pan(before, pos);
  }
  function doubleTap(e: Input, g: Press) {
    const prev = tap.current;
    tap.current = null;
    if (g.moved || !canTap(s)) return false;
    const { target } = g.start;
    if (!prev || prev.target !== target || e.timeStamp - prev.at > 420 || distance(prev.pos, g.origin) > 8) {
      tap.current = { target, at: e.timeStamp, pos: g.origin };
      return false;
    }
    if (target) label(target);
    else {
      const d = begin({ ...scene(), tool: "text" }, g.start)(g.start, false);
      if (d.edit) label(d.edit, d.items);
    }
    return true;
  }
  function up(e: Input) {
    if (!pointers.current.delete(e.pointerId) || pointers.current.size) return;
    const g = press.current;
    if (touchTap.current && distance(touchTap.current, local(e.currentTarget, e)) < 6) s.select([]);
    reset();
    if (!g) return;
    const d = advance(e, local(e.currentTarget, e), g);
    if (doubleTap(e, g)) return;
    if (d.edit) {
      label(d.edit, d.items);
      s.setTool("select");
    } else selectedDraft(s, d);
  }
  function lost(e: Input) {
    if (pointers.current.has(e.pointerId)) reset();
  }
  const items = edit?.items ?? draft.items ?? s.items;
  const cursor = drawingCursor(s.tool, hand, panning);
  const step = 16 * view.z * 2 ** Math.max(0, Math.ceil(Math.log2(10 / (16 * view.z))));
  return (
    <div className="canvas-stage">
      <svg
        ref={root}
        width="100%"
        height="100%"
        tabIndex={0}
        aria-label="Diagram canvas"
        role="application"
        data-select={cursor === "default"}
        data-grid={s.grid}
        style={{
          cursor,
          backgroundSize: `${step}px ${step}px`,
          backgroundPosition: `${view.x - step / 2}px ${view.y - step / 2}px`,
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={lost}
        onLostPointerCapture={lost}
        onKeyDown={(e) => {
          if (e.code === "Space") {
            space(true);
            e.preventDefault();
          }
          if (press.current && e.key !== "Escape") e.stopPropagation();
        }}
        onKeyUp={(e) => {
          if (e.code === "Space") space(false);
        }}
        onBlur={() => space(false)}
        onContextMenu={(e) => {
          e.preventDefault();
          const id = targetAt(e.currentTarget, e);
          if (id && !s.selection.includes(id) && !s.crop) s.select([id]);
          s.context(e.clientX, e.clientY);
        }}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
          <CanvasArt items={items} zoom={view.z} editing={edit?.item.id} />
          <Collaborators presence={s.presence} items={items} view={view} size={size} />
          {!edit && (
            <Overlay
              view={view}
              draft={draft}
              items={items}
              crop={s.crop}
              ids={draft.ids ?? s.selection}
              enabled={canTap(s) && !hand}
            />
          )}
        </g>
      </svg>
      {edit && <InlineLabel edit={edit} view={view} close={close} />}
    </div>
  );
}
