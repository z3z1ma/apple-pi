import { personalKey } from "./identity.ts";
import { savePreference } from "./preferences.ts";
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { CodebaseAudience, COMPOSER_DISMISS, COMPOSER_REVEAL } from "./codebase-compose-events.ts";
import { Glyph } from "./shell.tsx";
import "./codebase-composer-float.css";

type Point = { x: number; y: number };
type Mode = "closed" | "peek" | "pinned";
const DEFAULT = { x: 1, y: 1 };
const KEY = "apple-pi:codebase-composer-position";
const EDGE = 12;
const GAP = 8;
const clamp = (value: number, max = 1) => Math.min(Math.max(0, value), Math.max(0, max));

function readPosition(): Point {
  try {
    const value = JSON.parse(localStorage.getItem(personalKey(KEY)) ?? "null") as Point | null;
    return value && Number.isFinite(value.x) && Number.isFinite(value.y)
      ? { x: clamp(value.x), y: clamp(value.y) }
      : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

function savePosition(point: Point) {
  try {
    savePreference(KEY, point);
  } catch {
    // Dragging still works if this browser disallows local storage.
  }
}

function travel(root: HTMLElement, button: HTMLElement) {
  return {
    x: Math.max(0, root.clientWidth - button.offsetWidth - EDGE * 2),
    y: Math.max(0, root.clientHeight - button.offsetHeight - EDGE * 2),
  };
}

function placeFloat(root: HTMLElement, button: HTMLElement, card: HTMLElement, anchor: Point) {
  const extent = travel(root, button);
  const x = EDGE + anchor.x * extent.x;
  const y = EDGE + anchor.y * extent.y;
  button.style.left = `${x}px`;
  button.style.top = `${y}px`;
  const before = y - GAP - EDGE;
  const after = root.clientHeight - (y + button.offsetHeight + GAP + EDGE);
  card.style.maxHeight = `${Math.min(500, Math.max(100, before, after))}px`;
  const left = x + button.offsetWidth - card.offsetWidth;
  const above = y - GAP - card.offsetHeight;
  const below = y + button.offsetHeight + GAP;
  const bottomLimit = root.clientHeight - card.offsetHeight - EDGE;
  card.style.left = `${EDGE + clamp(left - EDGE, root.clientWidth - card.offsetWidth - EDGE * 2)}px`;
  card.style.top = `${EDGE + clamp((above >= EDGE ? above : below) - EDGE, bottomLimit - EDGE)}px`;
}

type Drag = { id: number; x: number; y: number; from: Point; moved: boolean };

function movedPosition(root: HTMLElement, button: HTMLElement, event: PointerEvent, drag: Drag) {
  const rect = root.getBoundingClientRect();
  const extent = travel(root, button);
  const dx = ((event.clientX - drag.x) * root.clientWidth) / Math.max(1, rect.width);
  const dy = ((event.clientY - drag.y) * root.clientHeight) / Math.max(1, rect.height);
  return { x: clamp(drag.from.x + dx / Math.max(1, extent.x)), y: clamp(drag.from.y + dy / Math.max(1, extent.y)) };
}

function useLauncherPlacement(onDrag: () => void) {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const [initial] = useState(readPosition);
  const anchor = useRef(initial);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const redraw = () => {
    if (root.current && button.current && card.current)
      placeFloat(root.current, button.current, card.current, anchor.current);
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(redraw);
    observer.observe(root.current!);
    observer.observe(card.current!);
    observer.observe(button.current!);
    redraw();
    return () => observer.disconnect();
  }, []);
  const down = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    dragged.current = false;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: anchor.current, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.id !== event.pointerId || !root.current) return;
    if (!active.moved && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 6) return;
    if (!active.moved) onDrag();
    active.moved = true;
    dragged.current = true;
    anchor.current = movedPosition(root.current, event.currentTarget, event, active);
    redraw();
  };
  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    if (active.moved) savePosition(anchor.current);
    drag.current = null;
  };
  const moveWithKey = (key: string) => {
    const dx = { ArrowLeft: -0.07, ArrowRight: 0.07 }[key] ?? 0;
    const dy = { ArrowUp: -0.07, ArrowDown: 0.07 }[key] ?? 0;
    if (!dx && !dy && key !== "Home") return false;
    anchor.current = key === "Home" ? DEFAULT : { x: clamp(anchor.current.x + dx), y: clamp(anchor.current.y + dy) };
    redraw();
    savePosition(anchor.current);
    return true;
  };
  return { root, button, card, redraw, dragged, down, move, finish, moveWithKey };
}

function useFloatMode() {
  const [mode, setMode] = useState<Mode>("closed");
  const focus = useRef(false);
  const [, requestFocus] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clear = () => clearTimeout(timer.current);
  const open = (write: boolean) => {
    clear();
    focus.current ||= write;
    if (write) requestFocus((n) => n + 1);
    setMode("pinned");
  };
  const close = () => {
    clear();
    focus.current = false;
    setMode("closed");
  };
  const hover = (pointer: string) => {
    if (pointer !== "mouse") return;
    clear();
    if (mode === "closed") timer.current = setTimeout(() => setMode((now) => (now === "closed" ? "peek" : now)), 200);
  };
  const leave = () => {
    clear();
    timer.current = setTimeout(() => setMode((now) => (now === "peek" ? "closed" : now)), 250);
  };
  useEffect(() => clear, []);
  return { mode, open, close, focus, hover, leave, clear };
}

export function CodebaseComposerFloat({ children, unavailable }: { children: ReactNode; unavailable: string | null }) {
  const [audience, publish] = useState("");
  const label = unavailable ? `Unavailable · ${unavailable}` : audience;
  const description = label || "No recipient";
  const id = useId();
  const visibility = useFloatMode();
  const { mode, open, focus, hover, leave } = visibility;
  const launcher = useLauncherPlacement(() => {
    if (mode !== "pinned") visibility.close();
  });
  const dismiss = () => {
    if (launcher.card.current?.contains(document.activeElement))
      launcher.button.current?.focus({ preventScroll: true });
    visibility.close();
  };
  useEffect(() => {
    const reveal = (event: Event) => open(Boolean((event as CustomEvent).detail));
    addEventListener(COMPOSER_REVEAL, reveal);
    addEventListener(COMPOSER_DISMISS, dismiss);
    return () => {
      removeEventListener(COMPOSER_REVEAL, reveal);
      removeEventListener(COMPOSER_DISMISS, dismiss);
    };
  });
  useLayoutEffect(() => {
    launcher.redraw();
    if (mode === "pinned" && focus.current) {
      focus.current = false;
      launcher.card.current
        ?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)")
        ?.focus({ preventScroll: true });
    }
  });
  return (
    <div
      className="codebase-composer-float"
      ref={launcher.root}
      onPointerEnter={(event) => hover(event.pointerType)}
      onPointerLeave={leave}
    >
      <button
        type="button"
        className="codebase-compose-launcher"
        ref={launcher.button}
        data-audience={Boolean(label) || undefined}
        aria-label={`${mode === "pinned" ? "Collapse composer" : "Open composer"} · ${description}`}
        aria-expanded={mode !== "closed"}
        aria-controls={id}
        title={`${description} · Drag to move, Alt+arrow keys to adjust, Alt+Home to reset`}
        onPointerDown={launcher.down}
        onPointerMove={launcher.move}
        onPointerUp={launcher.finish}
        onPointerCancel={launcher.finish}
        onLostPointerCapture={launcher.finish}
        onKeyDown={(event) => {
          if (event.altKey && launcher.moveWithKey(event.key)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onClick={(event) => {
          if (event.detail && launcher.dragged.current) return;
          if (mode === "pinned") dismiss();
          else open(true);
        }}
      >
        <Glyph className="codebase-compose-glyph" />
        {label && <bdi>{label}</bdi>}
      </button>
      <section
        id={id}
        ref={launcher.card}
        className="codebase-compose-dock"
        aria-label="Writing panel"
        hidden={mode === "closed"}
        onFocusCapture={() => {
          if (mode === "peek") open(false);
        }}
      >
        <button type="button" className="codebase-compose-close" onClick={dismiss} aria-label="Hide composer">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4.5 4.5 7 7m0-7-7 7" />
          </svg>
        </button>
        <CodebaseAudience value={publish}>{children}</CodebaseAudience>
      </section>
    </div>
  );
}
