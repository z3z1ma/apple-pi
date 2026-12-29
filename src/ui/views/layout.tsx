import {
  Children,
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { UIElement } from "@json-render/core";
import { useBoundProp } from "@json-render/react";
import { createPortal } from "react-dom";
import type { layout as schemas } from "../../apps/components/layout.ts";
import { Kbd as Keys } from "../keys.tsx";
import { InlineViewNumber, ReadingPlace } from "../reading-place.ts";
import { InertProse } from "../inert-prose.tsx";
import { Words } from "../words.tsx";
import { SplitPanes } from "../split-panes.tsx";
import "./layout.css";
import type { Renderers, ViewProps } from "./registry.tsx";

// A value the human changes: in view state when the agent bound it, else held by the component.
export function useHeld<T>(value: T, path: string | undefined): [T, (next: T) => void] {
  const [local, setLocal] = useState(value);
  const [, setBound] = useBoundProp<T>(value, path);
  return path ? [value, setBound] : [local, setLocal];
}

// Compare alternatives at the same frame size without sharing their zoom or selection.
export const TabPictureSize = createContext<[boolean, (large: boolean) => void] | null>(null);

// A bound selection belongs to the authored view, never to the reader.
function useTab(element: UIElement, initial: string, path: string | undefined) {
  const place = useContext(ReadingPlace);
  const view = useContext(InlineViewNumber);
  const tabs = path ? undefined : place?.tabs;
  const key = tabs ? JSON.stringify([view, element.children]) : "";
  const [selected, select] = useHeld(tabs?.get(key) ?? initial, path);
  return [
    selected,
    (next: string) => {
      tabs?.set(key, next);
      select(next);
    },
  ] as const;
}

// Reveal a restored or bound selection without scrolling the surrounding page or moving focus.
function useTabStrip(at: number) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = list.current!;
    const tab = row.children[at];
    if (!tab) return;
    const reveal = () => {
      const bounds = row.getBoundingClientRect();
      const active = tab.getBoundingClientRect();
      if (active.left < bounds.left) row.scrollLeft += active.left - bounds.left;
      else if (active.right > bounds.right) row.scrollLeft += active.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [at]);
  return list;
}

const notes = { warning: "warning", failed: "failed", ok: "ok" };

const filled = (name: string, fill?: boolean) => (fill ? `${name} fill` : name);

// Each child in a frame of its own; children drawn by repeat go straight into the parent.
const frames = (
  element: UIElement,
  children: ReactNode,
  frame: (child: ReactNode, key: string, i: number) => ReactNode,
) =>
  element.repeat
    ? children
    : Children.toArray(children).map((child, i) => frame(child, element.children?.[i] ?? String(i), i));

// Children in a panel over the right of the view's own box, never over the host's: shown while open holds a value.
function Drawer({ props, bindings, children }: ViewProps<{ title: string; open?: unknown }>) {
  const [open, setOpen] = useHeld(props.open, bindings?.open);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLElement>(null);
  const back = useRef<Element | null>(null);
  const [box, setBox] = useState<Element | null>(null);
  useLayoutEffect(() => setBox(anchor.current?.closest(".authored") ?? null), []);
  const shown = !!open && !!box;
  useEffect(() => {
    if (!shown) return;
    back.current = document.activeElement;
    panel.current?.querySelector<HTMLElement>(".view-drawer-close")?.focus();
    return () => (back.current as HTMLElement | null)?.focus?.();
  }, [shown]);
  return (
    <span ref={anchor} hidden>
      {shown &&
        createPortal(
          <div className="view-drawer" onClick={(e) => e.target === e.currentTarget && setOpen(null)}>
            <section
              ref={panel}
              className="view-drawer-panel"
              role="dialog"
              aria-label={props.title}
              onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(null))}
            >
              <header className="view-drawer-head">
                <h3>{props.title}</h3>
                <button
                  type="button"
                  className="btn small view-drawer-close"
                  aria-label={`Close ${props.title}`}
                  title="Close · Escape"
                  onClick={() => setOpen(null)}
                >
                  ×
                </button>
              </header>
              <div className="stack view-drawer-body">{children}</div>
            </section>
          </div>,
          box,
        )}
    </span>
  );
}

export const layout: Renderers<typeof schemas> = {
  Stack: ({ props, children }) => <div className={filled("stack", props.fill)}>{children}</div>,
  Inline: ({ children }) => <div className="view-inline">{children}</div>,
  Columns: ({ props, element, children }) => (
    <section aria-label={props.title} className="columns">
      {props.title && <h3>{props.title}</h3>}
      <div className="columns-row">
        {frames(element, children, (child, key) => (
          <div key={key} className="column">
            {child}
          </div>
        ))}
      </div>
    </section>
  ),
  Grid: ({ props, element, children }) => {
    const stray = Object.keys(props.span ?? {}).find((key) => !element.children?.includes(key));
    if (stray) throw new Error(`span names ${stray}, which is not a child of this Grid`);
    const weights = typeof props.columns === "number" ? Array<number>(props.columns).fill(1) : props.columns;
    const template = (ws: number[]) => ws.map((w) => `minmax(0, ${w}fr)`).join(" ");
    const style = { "--columns": template(weights), "--columns-2": template(weights.length === 2 ? weights : [1, 1]) };
    return (
      <div className={filled("view-grid", props.fill)} style={style as CSSProperties}>
        {frames(element, children, (child, key) => {
          const span = props.span?.[key];
          const style = span && {
            "--span": span.columns ?? 1,
            "--span-2": Math.min(span.columns ?? 1, 2),
            "--rows": span.rows ?? 1,
          };
          return (
            <div key={key} className="grid-cell" style={style as CSSProperties}>
              {child}
            </div>
          );
        })}
      </div>
    );
  },
  Split: ({ props, bindings, children }) => {
    const [sizes, setSizes] = useHeld(props.sizes, bindings?.sizes);
    return (
      <SplitPanes {...props} sizes={sizes} onSizesChange={setSizes} className="view-split">
        {children}
      </SplitPanes>
    );
  },
  Tabs: ({ props, bindings, children, element }) => {
    const [selected, select] = useTab(element, props.selected ?? props.tabs[0]!, bindings?.selected);
    const pictureSize = useState(false);
    const at = Math.max(0, props.tabs.indexOf(selected));
    const id = useId();
    const list = useTabStrip(at);
    const move = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: props.tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      const next = (to + props.tabs.length) % props.tabs.length;
      select(props.tabs[next]!);
      (list.current!.children[next] as HTMLElement).focus({ preventScroll: true });
    };
    return (
      <div className={filled("view-tabs", props.fill)}>
        <div className="tab-row" role="tablist" ref={list} onKeyDown={move}>
          {props.tabs.map((tab, i) => (
            <button
              type="button"
              key={tab}
              title={tab}
              id={`${id}-${i}`}
              role="tab"
              aria-selected={i === at}
              aria-controls={`${id}-p${i}`}
              tabIndex={i === at ? 0 : -1}
              onClick={() => select(tab)}
            >
              {tab}
            </button>
          ))}
        </div>
        <TabPictureSize value={pictureSize}>
          {Children.toArray(children).map((child, i) => (
            <div
              key={i}
              id={`${id}-p${i}`}
              role="tabpanel"
              tabIndex={0}
              aria-labelledby={`${id}-${i}`}
              hidden={i !== at}
              className="tab-panel"
            >
              {child}
            </div>
          ))}
        </TabPictureSize>
      </div>
    );
  },
  Section: ({ props, children }) => (
    <details className="view-section" open={!props.collapsed}>
      <summary>
        <h3>{props.title}</h3>
        {props.facts && (
          <dl className="section-facts">
            {props.facts.map((fact, i) => (
              <div key={i}>
                <dt>{fact.label}</dt>
                <dd>{fact.value ?? "—"}</dd>
              </div>
            ))}
          </dl>
        )}
      </summary>
      <div className="stack">{children}</div>
    </details>
  ),
  Drawer,
  Disclosure: ({ props, children }) => (
    <details className="view-disclosure">
      <summary>{props.label}</summary>
      <div className="stack">{children}</div>
    </details>
  ),
  Scroll: ({ props, children }) => (
    <div className="view-scroll" style={{ maxHeight: props.height }} tabIndex={0}>
      <div className="stack">{children}</div>
    </div>
  ),
  Sticky: ({ props, children }) => (
    <div className="view-sticky" data-edge={props.edge}>
      {children}
    </div>
  ),
  Divider: () => <hr className="view-divider" />,
  Heading: ({ props }) => {
    const Tag = ({ 1: "h2", 2: "h3", 3: "h4" } as const)[props.level];
    return <Tag className={`view-heading level-${props.level}`}>{props.text}</Tag>;
  },
  Text: ({ props }) => <p className="view-text">{props.text}</p>,
  Markdown: ({ props }) =>
    props.external ? (
      <InertProse text={props.text} external className="view-md" />
    ) : (
      <Words text={props.text} className="view-md" />
    ),
  Note: ({ props }) => (
    <div className="view-note" data-kind={props.kind} role="note">
      {props.kind !== "info" && <span className="note-kind">{notes[props.kind]}</span>}
      <Words text={props.text} />
    </div>
  ),
  Empty: ({ props }) => (
    <div className="view-empty">
      <p className="empty-title">{props.title}</p>
      <p className="empty-text">{props.text}</p>
    </div>
  ),
  Kbd: ({ props }) => (
    <span className="view-kbd">
      <span className="keys">
        <Keys of={{ keys: [props.keys], does: props.label ?? "" }} />
      </span>
      {props.label && <span>{props.label}</span>}
    </span>
  ),
  Hint: ({ props, children }) => {
    const id = useId();
    return (
      <span className="view-hint" tabIndex={0} aria-describedby={id}>
        <span className="hint-target">{children}</span>
        <span id={id} role="tooltip" className="hint-text">
          {props.text}
        </span>
      </span>
    );
  },
};
