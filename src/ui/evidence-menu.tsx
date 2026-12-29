// Context menus belong to the evidence surface, with a snapshot of the exact place at the time of opening.
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { clearMenuPoint, onMenuKeys, showMenu, showAfterRelease, type MenuPoint } from "./context-menu.ts";
import { showRefusal } from "./api.ts";
import "./evidence-menu.css";

export type EvidenceAction = { label: string; run: () => void; disabled?: boolean };
type EvidenceMenu = { label: string; actions: EvidenceAction[] };

export const isMenuKey = (event: { key: string; shiftKey: boolean }) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

export type EvidencePoint = MenuPoint & { buttons?: number };
export function pointerPoint({
  clientX,
  clientY,
  buttons,
}: Pick<MouseEvent, "clientX" | "clientY" | "buttons">): EvidencePoint {
  return { x: clientX, y: clientY, buttons };
}

export function menuPoint(source: HTMLElement): EvidencePoint {
  const rect = source.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom };
}

// Secondary-click behavior over an actual highlight, rather than elsewhere in a large text container.
export function selectionContainsPoint(point: MenuPoint) {
  const selection = getSelection();
  return Boolean(
    selection &&
    !selection.isCollapsed &&
    selection.rangeCount &&
    [...selection.getRangeAt(0).getClientRects()].some(
      (r) => point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom,
    ),
  );
}

// Translate the two ends of a DOM highlight into a numbered review pick only when both ends are in that surface.
export function selectedLines(lineOf: (node: Node | null) => number | undefined) {
  const chosen = getSelection();
  if (!chosen || chosen.isCollapsed) return;
  const anchor = lineOf(chosen.anchorNode);
  const head = lineOf(chosen.focusNode);
  return anchor !== undefined && head !== undefined ? { anchor, head } : undefined;
}

export const elementOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement);

export function copyEvidence(value: string) {
  void navigator.clipboard.writeText(value).catch(() => showRefusal("Could not copy to the clipboard."));
}

function focusFirst(menu: HTMLElement, preserveSelection: boolean) {
  // WebKit clears even a non-editable highlight when focus enters a button.
  const selection = preserveSelection && getSelection();
  const range = selection && selection.rangeCount && selection.getRangeAt(0).cloneRange();
  menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  if (selection && range && selection.isCollapsed) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

export function useEvidenceMenu() {
  const ref = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const [target, setTarget] = useState<EvidenceMenu | null>(null);
  const isOpen = () => ref.current?.matches(":popover-open") ?? false;
  const close = () => {
    pending.current?.abort();
    if (isOpen()) ref.current?.hidePopover();
  };
  const open = (
    source: HTMLElement,
    point: EvidencePoint,
    label: string,
    actions: EvidenceAction[],
    preserveSelection = false,
  ) => {
    close();
    const show = () => {
      if (!source.isConnected) return;
      flushSync(() => setTarget({ label, actions }));
      const menu = ref.current;
      if (!menu) return;
      showMenu(menu, source, point, preserveSelection);
      focusFirst(menu, preserveSelection);
    };
    pending.current = new AbortController();
    showAfterRelease(point, show, pending.current.signal);
  };
  const menu = (
    <div
      className="row-menu evidence-menu"
      popover="auto"
      role="menu"
      aria-label={target?.label ?? "Evidence actions"}
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === "Tab") close();
        else onMenuKeys(event);
      }}
      onToggle={(event) => {
        if (event.newState === "closed" && !isOpen()) {
          clearMenuPoint(event.currentTarget);
          setTarget(null);
        }
      }}
    >
      {target && (
        <>
          <span className="evidence-menu-label" title={target.label}>
            <bdi>{target.label}</bdi>
          </span>
          {target.actions.map(({ label, run, disabled }) => (
            <button
              // Keep focus in the popover until dismissal. A mouse press on a button
              // otherwise blurs it in WebKit, losing both return focus and text selection.
              onMouseDown={(event) => event.preventDefault()}
              key={label}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => (close(), run())}
            >
              <span>{label}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
  return { open, close, isOpen, menu };
}
