import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { dialogs as schemas } from "../../apps/components/dialogs.ts";
import type { Renderers } from "./registry.tsx";
import "./dialogs.css";

// Stick within the available pane, below the host's wrapping tab bar. For a
// long inline view (no pane of its own), open around the trigger instead of
// jumping to the top of the entry.
function fitSheet(layer: HTMLElement, opener: HTMLElement) {
  const page = layer.parentElement!.parentElement;
  if (!page?.matches(".view-page")) {
    const offset = opener.getBoundingClientRect().top - layer.getBoundingClientRect().top;
    layer.style.setProperty("--modal-anchor", `${offset}px`);
    return;
  }
  const bar = page.querySelector<HTMLElement>(":scope > .view-line");
  const fit = () => {
    const top = bar?.offsetHeight ?? 0;
    layer.style.setProperty("--modal-top", `${top}px`);
    layer.style.setProperty("--modal-height", `${Math.max(0, page.clientHeight - top)}px`);
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(page);
  if (bar) observer.observe(bar);
  return observer;
}

// JSON can live in a chat entry. Never put authored content in the host's top layer
// or make the workspace inert. Only the app behind the sheet is unavailable.
function Sheet({
  title,
  wide,
  opener,
  close,
  children,
}: {
  title: string;
  wide: boolean | undefined;
  opener: HTMLButtonElement;
  close: () => void;
  children?: ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const node = layer.current!;
    const behind = Array.from(node.parentElement!.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== node && !el.inert,
    );
    for (const el of behind) el.inert = true;
    const observer = fitSheet(node, opener);
    dismiss.current!.focus();
    return () => {
      observer?.disconnect();
      for (const el of behind) el.inert = false;
      if (node.contains(document.activeElement)) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  return (
    <div className="view-modal-layer" ref={layer}>
      <div className="view-modal-frame">
        <section
          role="dialog"
          aria-labelledby={heading}
          className="view-modal"
          data-wide={wide || undefined}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            close();
          }}
        >
          <div className="view-modal-head">
            <h2 id={heading}>{title}</h2>
            <button type="button" className="btn" title="Close · Escape" ref={dismiss} onClick={close}>
              Close
            </button>
          </div>
          <div className="view-modal-body canvas" tabIndex={0}>
            <div className="stack">{children}</div>
          </div>
        </section>
      </div>
    </div>
  );
}

export const dialogs: Renderers<typeof schemas> = {
  Modal: ({ props, children }) => {
    const [opener, show] = useState<HTMLButtonElement | null>(null);
    const box = opener?.closest(".authored");
    return (
      <>
        <button
          type="button"
          className="btn view-modal-trigger"
          aria-haspopup="dialog"
          onClick={(e) => show(e.currentTarget)}
        >
          {props.label}
        </button>
        {opener &&
          box &&
          createPortal(
            <Sheet opener={opener} title={props.title} wide={props.wide} close={() => show(null)}>
              {children}
            </Sheet>,
            box,
          )}
      </>
    );
  },
};
