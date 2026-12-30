import { AppGlyph } from "./navigation.tsx";
import { createContext, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { revealMain } from "./route.ts";
import { useDesktopRail, RailToggle } from "./layout.tsx";
import { readSidebar } from "./views/frame-client.ts";
import type { AppSidebar } from "../core/page-api.d.ts";
import "./app-sidebar.css";

// Only the main, named app page has a slot. A preview or the same app in a
// second pane cannot publish to it, even when it knows the path and revision.
type Identity = { title: string; icon: string | undefined };
export const AppSidebarHost = createContext<Identity | null>(null);
type Sidebar = Identity & {
  header: Element | null;
  list: AppSidebar;
  select: (id: string) => void;
  visibility: (visible: boolean) => void;
};
let current: Sidebar | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export function useAppSidebar() {
  return useSyncExternalStore(subscribe, () => current);
}

export function connectSidebar(identity: Identity, tell: (message: unknown) => void, frame: HTMLIFrameElement) {
  const header = frame.closest(".view-page")?.querySelector(":scope > .view-line") ?? null;
  let mine: Sidebar | undefined;
  const visibility = (visible: boolean) => tell({ type: "apple-pi:sidebar-visible", visible });
  return (spec: AppSidebar | null, generation?: number) => {
    const list = spec && readSidebar(spec);
    if (spec !== null && (!list || !Number.isSafeInteger(generation))) return;
    if (list?.sections.length) {
      mine = {
        ...identity,
        header,
        list,
        visibility,
        select: (id) => tell({ type: "apple-pi:select", generation, id }),
      };
    } else {
      if (!mine || current !== mine) return;
      mine = undefined;
    }
    current = mine;
    listeners.forEach((listener) => listener());
  };
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export function SidebarList({ sidebar }: { sidebar: Sidebar }) {
  const desktop = useDesktopRail();
  const { title, header, list, select, visibility } = sidebar;
  const menu = useRef<HTMLElement>(null);
  // A phone drawer is transient, not a replacement for navigation in the page.
  useLayoutEffect(() => {
    if (!desktop) return;
    const nav = menu.current!;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === header) {
          // Follow the publishing app's toolbar, including wrapped rows in narrow panes.
          const height = entry.borderBoxSize[0]?.blockSize;
          if (height) nav.style.setProperty("--app-header-height", `${height}px`);
        } else visibility(!!entry.contentRect.width && !!entry.contentRect.height);
      }
    });
    // Observe the scrollport, not the list whose height we just changed.
    observer.observe(nav.parentElement!);
    if (header) observer.observe(header, { box: "border-box" });
    return () => {
      observer.disconnect();
      nav.style.removeProperty("--app-header-height");
      visibility(false);
    };
  }, [desktop, header, visibility]);
  function choose(id: string) {
    revealMain();
    document.querySelector<HTMLElement>("#drawer:popover-open")?.hidePopover();
    select(id);
  }
  return (
    <nav ref={menu} className="app-sidebar" aria-label={title}>
      <h2 className="sec-h places-heading">
        {sidebar.icon && <AppGlyph icon={sidebar.icon} className="sidebar-mark" />}
        <bdi title={title}>{title}</bdi>
        {desktop && <RailToggle compact={false} />}
      </h2>
      {list.sections.map((section, i) => (
        <section key={i}>
          {section.title && (
            <h3 title={section.title}>
              <bdi>{section.title}</bdi>
            </h3>
          )}
          {section.items.map(({ id, label, count }) => (
            <button
              key={id}
              type="button"
              className="row"
              aria-current={list.selected === id}
              title={label}
              aria-label={count === undefined ? undefined : `${label} · ${count}`}
              onClick={() => choose(id)}
            >
              <bdi>{label}</bdi>
              {count !== undefined && (
                <span title={String(count)}>{count >= 100_000 ? compact.format(count) : count}</span>
              )}
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
}
