import type { KeyboardEvent } from "react";

// Reuse each existing auto popover for both its ordinary trigger and the pointer context menu.
export type MenuPoint = { x: number; y: number };

export function clearMenuPoint(menu: HTMLElement) {
  delete menu.dataset.contextMenu;
  menu.style.removeProperty("--menu-x");
  menu.style.removeProperty("--menu-y");
}

function placeMenu(menu: HTMLElement, point: MenuPoint) {
  const { width, height } = menu.getBoundingClientRect();
  const x = Math.max(4, Math.min(point.x, window.innerWidth - width - 4));
  const y = Math.max(4, Math.min(point.y, window.innerHeight - height - 4));
  menu.style.setProperty("--menu-x", `${x}px`);
  menu.style.setProperty("--menu-y", `${y}px`);
}

export function showMenu(menu: HTMLElement, source: HTMLElement, point?: MenuPoint, preserveSelection = false) {
  if (point) {
    // A secondary click may have selected a word before contextmenu fired.
    // Pointer menus own this gesture, not the text-selection tools.
    if (!preserveSelection) window.getSelection()?.removeAllRanges();
    menu.dataset.contextMenu = "true";
    // Measure at the viewport origin before positioning, so a right-edge click
    // does not squeeze the menu into the small space to its right.
    menu.style.setProperty("--menu-x", "4px");
    menu.style.setProperty("--menu-y", "4px");
  } else clearMenuPoint(menu);
  if (!menu.matches(":popover-open")) (menu.showPopover as (options: { source: HTMLElement }) => void)({ source });
  if (point) placeMenu(menu, point);
}

// Some menus hide actions at wider breakpoints. Skip those just like disabled items.
export function menuItems(menu: HTMLElement) {
  const items = menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])');
  return [...items].filter((item) => item.getClientRects().length && getComputedStyle(item).visibility === "visible");
}

// Shared popovers use arrow navigation without changing the opener's own tab order.
export function onMenuKeys(event: KeyboardEvent<HTMLElement>) {
  navigateMenu(menuItems(event.currentTarget), event);
}

export function navigateMenu(
  items: HTMLElement[],
  event: Pick<KeyboardEvent, "key" | "preventDefault" | "stopPropagation">,
) {
  if (!items.length) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = {
    ArrowDown: (at + 1) % items.length,
    ArrowUp: (Math.max(at, 0) + items.length - 1) % items.length,
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  items[next]?.focus({ preventScroll: true });
  items[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

// WebKit can fire contextmenu on press, then light-dismiss the new popover on release.
// Snapshot the target on press, but present it only once that gesture completes.
export function showAfterRelease(event: { buttons?: number }, show: () => void, signal: AbortSignal) {
  if (!event.buttons) return show();
  const pending = new AbortController();
  const cancel = () => pending.abort();
  const options = { capture: true, signal: AbortSignal.any([signal, pending.signal]) };
  window.addEventListener(
    "pointerup",
    () => {
      cancel();
      show();
    },
    options,
  );
  window.addEventListener("pointercancel", cancel, options);
  window.addEventListener("pointerdown", cancel, options);
  window.addEventListener("blur", cancel, options);
}
