import { Children, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useBoundProp } from "@json-render/react";
import type { layout as schemas } from "../../instruments/components/layout.ts";
import { Words } from "../words.tsx";
import type { Renderers } from "./registry.tsx";

// A value the human changes: in view state when the agent bound it, else held by the component.
export function useHeld<T>(value: T, path: string | undefined): [T, (next: T) => void] {
  const [local, setLocal] = useState(value);
  const [, setBound] = useBoundProp<T>(value, path);
  return path ? [value, setBound] : [local, setLocal];
}

const notes = { info: "note", warning: "warning", failed: "failed", ok: "ok" };

export const layout: Renderers<typeof schemas> = {
  Stack: ({ children }) => <div className="stack">{children}</div>,
  Inline: ({ children }) => <div className="view-inline">{children}</div>,
  Columns: ({ props, children }) => (
    <section aria-label={props.title} className="columns">
      {props.title && <h3>{props.title}</h3>}
      <div className="columns-row">{children}</div>
    </section>
  ),
  Grid: ({ props, children }) => (
    <div className="view-grid" style={{ "--columns": props.columns } as CSSProperties}>
      {children}
    </div>
  ),
  Split: ({ props, bindings, children }) => {
    const [sizes, setSizes] = useHeld(props.sizes, bindings?.sizes);
    const [folded, setFolded] = useState(false);
    const row = useRef<HTMLDivElement>(null);
    const panes = Children.toArray(children);
    const weights = panes.map((_, i) => sizes[i] ?? 100 / panes.length);
    const template = weights.flatMap((w, i) => [...(i ? ["1px"] : []), `minmax(160px, ${w}fr)`]).slice(folded ? 1 : 0).join(" ");
    const share = (i: number) => Math.round((100 * weights[i]) / (weights[i] + weights[i + 1]));
    const resize = (i: number, by: number) => {
      const [a, b] = [row.current!.children[2 * i], row.current!.children[2 * i + 2]].map((pane) => pane.getBoundingClientRect().width);
      const left = Math.min(Math.max(a + by, 160), a + b - 160);
      const pair = weights[i] + weights[i + 1];
      setSizes(weights.map((w, j) => (j === i ? (pair * left) / (a + b) : j === i + 1 ? (pair * (a + b - left)) / (a + b) : w)));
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
      <div className="view-split" data-folded={folded || undefined}>
        <div className="split-row" ref={row} style={{ "--split": template } as CSSProperties}>
          {panes.flatMap((pane, i) => [
            ...(i
              ? [
                  <div key={`h${i}`} className="split-gutter">
                    {!(i === 1 && folded) && (
                      <div className="split-handle" role="separator" aria-orientation="vertical" aria-label="Resize panes" aria-valuenow={share(i - 1)} tabIndex={0} onPointerDown={drag(i - 1)} onKeyDown={step(i - 1)} />
                    )}
                    {i === 1 && props.collapsible && (
                      <button className="split-fold" aria-expanded={!folded} aria-label={folded ? "Show the first pane" : "Fold the first pane"} onClick={() => setFolded(!folded)}>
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
    const [selected, select] = useHeld(props.selected ?? props.tabs[0], bindings?.selected);
    const at = Math.max(0, props.tabs.indexOf(selected));
    const id = useId();
    const list = useRef<HTMLDivElement>(null);
    const move = (e: KeyboardEvent) => {
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: props.tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const next = (to + props.tabs.length) % props.tabs.length;
      select(props.tabs[next]);
      (list.current!.children[next] as HTMLElement).focus();
    };
    return (
      <div className="view-tabs">
        <div className="tab-row" role="tablist" ref={list} onKeyDown={move}>
          {props.tabs.map((tab, i) => (
            <button key={tab} id={`${id}-${i}`} role="tab" aria-selected={i === at} aria-controls={`${id}-p${i}`} tabIndex={i === at ? 0 : -1} onClick={() => select(tab)}>
              {tab}
            </button>
          ))}
        </div>
        {Children.toArray(children).map((child, i) => (
          <div key={i} id={`${id}-p${i}`} role="tabpanel" aria-labelledby={`${id}-${i}`} hidden={i !== at} className="tab-panel">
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
    const Tag = (["h2", "h3", "h4"] as const)[props.level - 1];
    return <Tag className={`view-heading level-${props.level}`}>{props.text}</Tag>;
  },
  Text: ({ props }) => <p>{props.text}</p>,
  Markdown: ({ props }) => <Words text={props.text} className="view-md" />,
  Note: ({ props }) => (
    <div className="view-note" data-kind={props.kind} role="note">
      <span className="note-kind">{notes[props.kind]}</span>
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
        {props.keys.map((key, i) => (
          <kbd key={i} className="kbd">
            {key}
          </kbd>
        ))}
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
