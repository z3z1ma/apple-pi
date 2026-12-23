import { useContext, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import type { TaskInfo } from "./api.ts";
import { Live } from "./facts.ts";
import { session } from "./identity.ts";

// The same snapshot check protects the interval spent dragging and the interval
// spent editing a blocker or closure. In particular, never reopen a newly closed task.
export function unchangedTask(tasks: TaskInfo[], original: TaskInfo) {
  const task = tasks.find((item) => item.id === original.id);
  return task &&
    task.status === original.status &&
    task.blocked_reason === original.blocked_reason &&
    task.blocked_refs === original.blocked_refs
    ? task
    : undefined;
}

const destinations = ["ready", "draft", "blocked", "closed"] as const;
type Status = TaskInfo["status"];
type Gesture = {
  task: TaskInfo;
  source: HTMLElement;
  pointer: number;
  x: number;
  y: number;
  dragging: boolean;
  frame?: number;
  over?: { target: HTMLElement; status: Status | undefined } | undefined;
};

// Capture keeps the pointer in this document. Hit-test under it, not on its
// capture target. In work, Needs you and Running are observations, not statuses.
function destination(page: HTMLElement, event: PointerEvent, gesture: Gesture) {
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const target = hit?.closest<HTMLElement>(".task-lane, .task-group, .ended, .task-drop-strip [data-group]");
  if (!target || !page.contains(target)) return;
  const name = target.matches(".ended") ? "closed" : target.dataset.group;
  const status = destinations.find((item) => item === name);
  return { target, status: status === gesture.task.status ? undefined : status };
}

// A live update can move another lane under a stationary pointer. Only
// commit the destination the user actually highlighted while dragging.
function highlightedStatus(event: PointerEvent<HTMLElement>, gesture: Gesture) {
  const hit = destination(event.currentTarget, event, gesture);
  const over = gesture.over;
  return over && hit?.target === over.target && hit.status === over.status ? over.status : undefined;
}

function highlight(page: HTMLElement, event: PointerEvent, gesture: Gesture, preview: HTMLElement) {
  const over = destination(page, event, gesture);
  if (gesture.over?.target === over?.target) return;
  gesture.over?.target.removeAttribute("data-drop");
  gesture.over = over;
  if (over?.status) {
    over.target.setAttribute("data-drop", "");
    preview.dataset.action = `→ ${over.status}`;
  } else preview.dataset.action = over?.target.dataset.group === "in work" ? "Auto · joined or running" : "";
}

// Wrapped lanes share one vertical scroller. Re-hit-test only after an intentional
// scroll, not every frame: a live update alone must never select a new target.
function followEdge(page: HTMLElement, event: PointerEvent, gesture: Gesture, preview: HTMLElement) {
  const list = gesture.source.closest<HTMLElement>(".task-list")!;
  const { left, right, top, bottom, height } = list.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  if (gesture.frame) cancelAnimationFrame(gesture.frame);
  if (x < left || x > right || y < top || y > bottom) return;
  const edge = Math.min(60, height / 5);
  const speed = Math.max(0, y - bottom + edge) - Math.max(0, top + edge - y);
  if (!speed) return;
  let last = performance.now();
  function scroll(now: number) {
    const before = list.scrollTop;
    list.scrollTop += (speed * Math.min(32, Math.max(4, now - last))) / 60;
    if (before === list.scrollTop) return;
    last = now;
    highlight(page, event, gesture, preview);
    gesture.frame = requestAnimationFrame(scroll);
  }
  gesture.frame = requestAnimationFrame(scroll);
}

function startCard(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.defaultPrevented) return;
  const target = event.target as Element;
  // On touch screens leave the body of the card available for scrolling.
  if (event.pointerType !== "mouse" && !target.closest(".card-key b:first-child, .task-row-id")) return;
  if (target.closest("button:not(.t), a, [popover], dialog, input, select, textarea")) return;
  return (
    target.closest<HTMLElement>(".task-card")?.querySelector<HTMLElement>(":scope > .t") ??
    target.closest<HTMLElement>(".task-ledger-row > .t")
  );
}

function DropStrip({ task, working }: { task: TaskInfo; working: boolean }) {
  return (
    <div className="task-drop-strip" aria-hidden="true">
      <span>
        #{task.id} · {task.status === "closed" ? "Reopen as" : "Set status"}
        {working && " · Ready and Draft show under “In work”"}
      </span>
      {destinations.map((status) => (
        <span key={status} data-group={status} data-current={task.status === status}>
          {status}
          {(status === "blocked" || status === "closed") && "…"}
        </span>
      ))}
    </div>
  );
}

export function useTaskDrag(
  board: boolean,
  tasks: TaskInfo[],
  running: (task: TaskInfo) => boolean,
  drop: (task: TaskInfo, status: Status) => void,
) {
  const live = useContext(Live);
  const enabled = board && live && session()?.person.role === "owner";
  const preview = useRef<HTMLSpanElement>(null);
  const active = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const [moving, setMoving] = useState<TaskInfo | null>(null);

  function reset() {
    const gesture = active.current;
    if (!gesture) return;
    if (gesture.frame) cancelAnimationFrame(gesture.frame);
    gesture.source.removeAttribute("data-dragging");
    gesture.over?.target.removeAttribute("data-drop");
    active.current = null;
    setMoving(null);
  }
  useLayoutEffect(() => {
    const gesture = active.current;
    if (gesture && (!enabled || !gesture.source.isConnected || !unchangedTask(tasks, gesture.task))) reset();
  });
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !active.current) return;
      event.stopPropagation();
      event.preventDefault();
      reset();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", reset);
    return () => {
      if (active.current?.frame) cancelAnimationFrame(active.current.frame);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", reset);
    };
  }, []);

  function onPointerDown(event: PointerEvent) {
    if (active.current) return;
    suppressClick.current = false;
    if (!enabled) return;
    const source = startCard(event);
    if (!source) return;
    const id = Number(source.parentElement?.dataset.id);
    const task = tasks.find((item) => item.id === id);
    if (!task) return;
    source.setPointerCapture(event.pointerId);
    active.current = { task, source, pointer: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const gesture = active.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    if (!gesture.dragging) {
      if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 6) return;
      gesture.dragging = suppressClick.current = true;
      gesture.source.setAttribute("data-dragging", "");
      preview.current!.dataset.action = "";
      setMoving(gesture.task);
    }
    // Follow the pointer without rebuilding the board for every pixel.
    const box = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(event.clientX - box.left - 100, box.width - 200));
    const y = event.clientY - box.top + (event.clientY > box.bottom - 86 ? -76 : 16);
    preview.current!.style.transform = `translate(${x}px, ${y}px)`;
    highlight(event.currentTarget, event, gesture, preview.current!);
    followEdge(event.currentTarget, event, gesture, preview.current!);
  }
  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const gesture = active.current;
    if (!gesture || event.pointerId !== gesture.pointer) return;
    reset();
    if (!gesture.dragging || !enabled || session()?.person.role !== "owner") return;
    const task = unchangedTask(tasks, gesture.task);
    const status = highlightedStatus(event, gesture);
    if (task && status) drop(task, status);
  }
  function cancel(event: PointerEvent) {
    if (active.current?.pointer === event.pointerId) reset();
  }
  // A browser can synthesize a click on the captured title even after Escape.
  function onClickCapture(event: MouseEvent) {
    if (suppressClick.current && event.detail && (event.target as Element).closest(".task-line > .t")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  return {
    enabled,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onClickCapture,
      "data-draggable": enabled || undefined,
    },
    strip: (
      <>
        <span ref={preview} aria-hidden="true" className="task-drag-preview" hidden={!moving}>
          {moving && `#${moving.id} · ${moving.title}`}
        </span>
        {moving && <DropStrip task={moving} working={!!moving.participants.length || running(moving)} />}
      </>
    ),
  };
}
