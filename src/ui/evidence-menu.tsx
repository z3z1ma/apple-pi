// Context menus belong to the evidence surface, with a snapshot of the exact place at the time of opening.
import { useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { clearMenuPoint, showMenu, type MenuPoint } from "./context-menu.ts";
import { showRefusal } from "./api.ts";
import "./evidence-menu.css";

type EvidenceAction = { label: string; description: string; run: () => void; disabled?: boolean };
type EvidenceMenu = { label: string; actions: EvidenceAction[] };

export const isMenuKey = (event: { key: string; shiftKey: boolean }) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

export function menuPoint(source: HTMLElement): MenuPoint {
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

function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = {
    ArrowDown: (at + 1) % items.length,
    ArrowUp: (at + items.length - 1) % items.length,
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  items[next]?.focus();
}

export function useEvidenceMenu() {
  const ref = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<EvidenceMenu | null>(null);
  const isOpen = () => ref.current?.matches(":popover-open") ?? false;
  const close = () => {
    if (isOpen()) ref.current?.hidePopover();
  };
  const open = (
    source: HTMLElement,
    point: MenuPoint,
    label: string,
    actions: EvidenceAction[],
    preserveSelection = false,
  ) => {
    if (isOpen()) close();
    flushSync(() => setTarget({ label, actions }));
    const menu = ref.current!;
    showMenu(menu, source, point, preserveSelection);
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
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
        else menuKeys(event);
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
          <span className="evidence-menu-label">{target.label}</span>
          {target.actions.map(({ label, description, run, disabled }) => (
            <button key={label} type="button" role="menuitem" disabled={disabled} onClick={() => (close(), run())}>
              <span>
                {label}
                <small>{description}</small>
              </span>
            </button>
          ))}
        </>
      )}
    </div>
  );
  return { open, close, isOpen, menu };
}
