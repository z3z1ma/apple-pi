import {
  Children,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { UIElement } from "@json-render/core";
import { useBoundProp } from "@json-render/react";
import { createPortal } from "react-dom";
import type { layout as schemas } from "../../instruments/components/layout.ts";
import { Kbd as Keys } from "../keys.tsx";
import { Words } from "../words.tsx";
import "./layout.css";
import type { Renderers, ViewProps } from "./registry.tsx";

// A value the human changes: in view state when the agent bound it, else held by the component.
export function useHeld<T>(value: T, path: string | undefined): [T, (next: T) => void] {
  const [local, setLocal] = useState(value);
  const [, setBound] = useBoundProp<T>(value, path);
  return path ? [value, setBound] : [local, setLocal];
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
    const [folded, setFolded] = useState(false);
    const row = useRef<HTMLDivElement>(null);
    const panes = Children.toArray(children);
    const weights = panes.map((_, i) => sizes[i] ?? 100 / panes.length);
    const template = weights
      .flatMap((w, i) => [...(i ? [i === 1 && folded ? "var(--s5)" : "1px"] : []), `minmax(160px, ${w}fr)`])
      .slice(folded ? 1 : 0)
      .join(" ");
    const share = (i: number) => Math.round((100 * weights[i]!) / (weights[i]! + weights[i + 1]!));
    const resize = (i: number, by: number) => {
      const panes = row.current!.children;
      const a = panes[2 * i]!.getBoundingClientRect().width;
      const b = panes[2 * i + 2]!.getBoundingClientRect().width;
      const left = Math.min(Math.max(a + by, 160), a + b - 160);
      const pair = weights[i]! + weights[i + 1]!;
      setSizes(
        weights.map((w, j) =>
          j === i ? (pair * left) / (a + b) : j === i + 1 ? (pair * (a + b - left)) / (a + b) : w,
        ),
      );
    };
    const drag = (i: number) => (start: PointerEvent<HTMLDivElement>) => {
      const handle = start.currentTarget;
      handle.setPointerCapture(start.pointerId);
      let x = start.clientX;
      handle.onpointermove = (move) => {
        resize(i, move.clientX - x);
        x = move.clientX;
      };
      handle.onpointerup = () => (handle.onpointermove = handle.onpointerup = null);
    };
    const step = (i: number) => (e: KeyboardEvent) => {
      const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
      if (!by) return;
      e.preventDefault();
      resize(i, e.shiftKey ? by * 4 : by);
    };
    return (
      <div className={filled("view-split", props.fill)} data-panes={panes.length} data-folded={folded || undefined}>
        <div className="split-row" ref={row} style={{ "--split": template } as CSSProperties}>
          {panes.flatMap((pane, i) => [
            ...(i
              ? [
                  <div key={`h${i}`} className="split-gutter">
                    {!(i === 1 && folded) && (
                      <div
                        className="split-handle"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize panes"
                        aria-valuenow={share(i - 1)}
                        tabIndex={0}
                        onPointerDown={drag(i - 1)}
                        onKeyDown={step(i - 1)}
                      />
                    )}
                    {i === 1 && props.collapsible && (
                      <button
                        className="split-fold"
                        aria-expanded={!folded}
                        aria-label={folded ? "Show the first pane" : "Fold the first pane"}
                        onClick={() => setFolded(!folded)}
                      >
                        {folded ? "›" : "‹"}
                      </button>
                    )}
                  </div>,
                ]
              : []),
            <div key={i} className="split-pane">
              {pane}
            </div>,
          ])}
        </div>
      </div>
    );
  },
  Tabs: ({ props, bindings, children }) => {
    const [selected, select] = useHeld(props.selected ?? props.tabs[0]!, bindings?.selected);
    const at = Math.max(0, props.tabs.indexOf(selected));
    const id = useId();
    const list = useRef<HTMLDivElement>(null);
    const move = (e: KeyboardEvent) => {
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: props.tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const next = (to + props.tabs.length) % props.tabs.length;
      select(props.tabs[next]!);
      (list.current!.children[next] as HTMLElement).focus();
    };
    return (
      <div className={filled("view-tabs", props.fill)}>
        <div className="tab-row" role="tablist" ref={list} onKeyDown={move}>
          {props.tabs.map((tab, i) => (
            <button
              key={tab}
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
        {Children.toArray(children).map((child, i) => (
          <div
            key={i}
            id={`${id}-p${i}`}
            role="tabpanel"
            aria-labelledby={`${id}-${i}`}
            hidden={i !== at}
            className="tab-panel"
          >
            {child}
          </div>
        ))}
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
  Text: ({ props }) => <p>{props.text}</p>,
  Markdown: ({ props }) => <Words text={props.text} className="view-md" />,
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
      <span className="view-hint" aria-describedby={id}>
        {children}
        <span id={id} role="tooltip" className="hint-text">
          {props.text}
        </span>
      </span>
    );
  },
};
