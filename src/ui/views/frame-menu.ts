import type { PageKit } from "../../core/page-api.d.ts";
import type { menuItems, navigateMenu, showAfterRelease } from "../context-menu.ts";

export const menuStyle = `
.pi-menu[popover]{box-sizing:border-box;position:fixed;inset:0 auto auto 0;margin:0;width:max-content;min-width:min(15rem,100vw - 8px);max-width:min(20rem,100vw - 8px);max-height:calc(100dvh - 8px);overflow:auto;overscroll-behavior:contain;scroll-padding:var(--s1);padding:var(--s1);border:1px solid var(--line-2);border-radius:8px;background:var(--bg-float);box-shadow:var(--shadow);color:var(--fg);font:400 var(--sans)/1.3 var(--f-sans);text-align:start}
.pi-menu>div{padding:6px var(--s2);font:550 var(--mono-s)/1.4 var(--f-mono);color:var(--fg-3);border-bottom:1px solid var(--line)}
.pi-menu>div>bdi{overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}
.pi-menu>button{display:block;width:100%;height:auto;min-height:30px;border:0;border-radius:0;background:none;padding:6px var(--s2);font:inherit;text-align:inherit;white-space:normal;overflow-wrap:anywhere;color:inherit}
.pi-menu>button[data-separate]{margin-top:var(--s1);border-top:1px solid var(--line)}
.pi-menu>button:enabled:hover{background:var(--bg-3)}
.pi-menu>button:focus-visible{outline:none;background:var(--select);box-shadow:var(--chosen)}
.pi-menu>button:disabled{opacity:1;color:var(--fg-3)}
.pi-menu>button>small{display:block;margin-top:var(--s1);font:400 var(--sans-s)/1.35 var(--f-sans);color:var(--fg-3)}
@media(pointer:coarse){.pi-menu>button{min-height:44px}}
@media(forced-colors:active){.pi-menu>button:focus-visible{outline:2px solid Highlight}.pi-menu>button:disabled{color:GrayText}}`;

// Serialized into the sandbox. Keep callbacks, DOM and user activation in the page that owns them.
export function frameMenu(
  enabled: typeof menuItems,
  navigate: typeof navigateMenu,
  afterRelease: typeof showAfterRelease,
): PageKit["menu"] {
  let dismiss: (() => void) | undefined;
  function position(menu: HTMLElement, target: HTMLElement, event: MouseEvent | KeyboardEvent) {
    const rect = target.getBoundingClientRect();
    const pointer = event instanceof MouseEvent && event.type === "contextmenu" && (event.clientX || event.clientY);
    const { width, height } = menu.getBoundingClientRect();
    const x = pointer ? event.clientX : rect.left;
    const y = pointer ? event.clientY : rect.bottom + 4;
    const above = (pointer ? y : rect.top - 4) - height;
    menu.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + "px";
    menu.style.top =
      Math.max(4, y + height <= innerHeight - 4 ? y : above >= 4 ? above : innerHeight - height - 4) + "px";
  }
  return (event, { label, items, target }) => {
    const trigger = target ?? event.currentTarget;
    if (!(trigger instanceof HTMLElement) || !trigger.isConnected || !items.length) return;
    const source = trigger;
    event.preventDefault();
    event.stopPropagation();
    dismiss?.();
    const menu = document.createElement("div");
    menu.className = "pi-menu";
    menu.popover = "auto";
    menu.tabIndex = -1;
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", label);
    const heading = document.createElement("div");
    const text = document.createElement("bdi");
    text.textContent = label;
    heading.append(text);
    heading.title = label;
    heading.setAttribute("aria-hidden", "true");
    menu.append(heading);
    const controller = new AbortController();
    const { signal } = controller;
    const observer = new MutationObserver(() => {
      if (!source.isConnected || !menu.isConnected) close();
    });
    function close(restore = false) {
      if (signal.aborted) return;
      controller.abort();
      observer.disconnect();
      dismiss = undefined;
      menu.remove();
      if (restore) source.focus({ preventScroll: true });
    }
    for (const item of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.setAttribute("role", "menuitem");
      button.disabled = !!item.disabled;
      button.toggleAttribute("data-separate", !!item.separate);
      button.textContent = item.label;
      if (item.detail) {
        const detail = document.createElement("small");
        detail.textContent = item.detail;
        button.append(detail);
      }
      button.onmousedown = (down) => down.preventDefault();
      button.onclick = (click) => {
        click.stopPropagation();
        if (signal.aborted || !source.isConnected) return;
        close(true);
        item.run();
      };
      menu.append(button);
    }
    menu.onkeydown = (key) => {
      key.stopPropagation();
      if (key.key === "Escape" || key.key === "Tab") {
        if (key.key === "Escape") key.preventDefault();
        close(true);
      } else navigate(enabled(menu), key);
    };
    menu.addEventListener("beforetoggle", (change) => {
      if (change.newState === "closed") close();
    });
    const cancel = () => close();
    dismiss = cancel;
    const show = () => {
      if (!source.isConnected) return close();
      (source.closest(":modal, :popover-open") ?? document.body).append(menu);
      menu.showPopover();
      position(menu, source, event);
      (enabled(menu)[0] ?? menu).focus({ preventScroll: true });
      window.addEventListener("blur", cancel, { signal });
      window.addEventListener("resize", cancel, { signal });
      window.addEventListener(
        "scroll",
        (scroll) => {
          if (scroll.target !== menu) close();
        },
        { signal, capture: true },
      );
      observer.observe(document.body, { subtree: true, childList: true });
    };
    if (event instanceof MouseEvent && event.type === "contextmenu") afterRelease(event, show, signal);
    else show();
  };
}
