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
  over?: { target: HTMLElement; status: Status } | undefined;
};

// Capture keeps the pointer in this document. Hit-test under it, not on its
// capture target. In work, Needs you and Running are observations, not statuses.
function destination(page: HTMLElement, event: PointerEvent, gesture: Gesture) {
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const target = hit?.closest<HTMLElement>(".task-lane, .task-group, .ended, .task-drop-strip [data-group]");
  if (!target || !page.contains(target)) return;
  const name = target.matches(".ended") ? "closed" : target.dataset.group;
  const status = destinations.find((item) => item === name);
  return status && status !== gesture.task.status ? { target, status } : undefined;
}

// A live update can move another lane under a stationary pointer. Only
// commit the destination the user actually highlighted while dragging.
function highlightedStatus(event: PointerEvent<HTMLElement>, gesture: Gesture) {
  const hit = destination(event.currentTarget, event, gesture);
  const over = gesture.over;
  return over && hit?.target === over.target && hit.status === over.status ? over.status : undefined;
}

function startCard(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.defaultPrevented) return;
  const target = event.target as Element;
  // On touch screens leave the body of the card available for scrolling.
  if (event.pointerType !== "mouse" && !target.closest(".card-key b:first-child")) return;
  return target.closest<HTMLElement>(".task-card > .t");
}

function DropStrip({ task, working }: { task: TaskInfo; working: boolean }) {
  return (
    <div className="task-drop-strip" aria-hidden="true">
      <span>
        #{task.id} · Set status{working && " · Ready and Draft show under “In work”"}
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
      setMoving(gesture.task);
    }
    // Follow the pointer without rebuilding the board for every pixel.
    const box = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(event.clientX - box.left - 100, box.width - 200));
    preview.current!.style.transform = `translate(${x}px, ${event.clientY - box.top + 16}px)`;
    const over = destination(event.currentTarget, event, gesture);
    if (gesture.over?.target === over?.target) return;
    gesture.over?.target.removeAttribute("data-drop");
    gesture.over = over;
    over?.target.setAttribute("data-drop", "");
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
    if (suppressClick.current && event.detail && (event.target as Element).closest(".task-card > .t")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  return {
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
