// The host's components inside an agent's HTML page: applePi.render(node, spec) mounts one catalog component or a whole
// JSON view into an element of the page, checked as the host checks a view, with the page's callbacks for its events.
// The host page sends this bundle only to a page that calls render.
import "./frame-shim.ts";
import "../base.css";
import "./frame.css";
// Preserve the cascade independently of the component import graph.
import "../marks.css";
import "../composer.css";
import "../places.css";
import "@xterm/xterm/css/xterm.css";
import "../terminal.css";
import "../rail.css";
import "../floor.css";
import "../record.css";
import "../views/drawing.css";
import "../words.css";
import "../views/layout.css";
import "../views/inputs.css";
import "../views/charts.css";
import "../views/parts.css";
import "../views/data.css";
import "../tasks.css";
import "../timeline.css";
import "../views/views.css";
import "../instruments.css";
import "../shell.css";
import { InlineRenderer, ViewRegistry } from "../render-context.ts";
import { registry } from "./registry.tsx";
import { useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as api from "../api.ts";
import type { HostState, TaskInfo } from "../api.ts";
import { Live } from "../facts.ts";
import { InlineView, Framed } from "../instruments.tsx";
import { provideLibraries } from "./drawing.tsx";
import { Workspace, type Act, type Partials } from "./host.tsx";

type Page = {
  view: { path: string; revision: string; owner: string | null; task: number | null; dir: string };
  theme: "light" | "dark";
  acts: () => Promise<Act[]>;
  onChange: (fn: () => unknown) => void;
  propose: (
    operation: string,
    params: Record<string, unknown>,
    more: { element?: string; event?: unknown },
  ) => Promise<unknown>;
  withdraw: (id: string) => void;
  draft: (text: string, options: { refs?: string[]; to?: string[] }) => void;
  open: (ref: string) => void;
  attach: (ref: string) => void;
};
const page = (window as unknown as { applePi: Page }).applePi;

// The workspace as the page's components read it: the host state over the relayed event stream, and the page's acts.
let now = { state: undefined as HostState | undefined, partials: {} as Partials, acts: [] as Act[], live: false };
const listeners = new Set<() => void>();
const change = (next: Partial<typeof now>) => (
  (now = { ...now, ...next }),
  listeners.forEach((listener) => listener())
);
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
api.watchHost(
  (event) => {
    if (event.type === "state") change({ state: event.state });
    else change({ partials: { ...now.partials, [event.trajectory]: event.type === "entry" ? null : event.event } });
  },
  (live) => change({ live }),
  new AbortController().signal,
);
const themed = () => (document.documentElement.dataset.theme = page.theme);
themed();
page.onChange(async () => (themed(), change({ acts: await page.acts() })));
page.acts().then((acts) => change({ acts }));

function Part({
  text,
  events,
  state,
}: {
  text: string;
  events?: Record<string, (value: unknown) => void>;
  state?: Record<string, unknown>;
}) {
  const { state: host, partials, acts, live } = useSyncExternalStore(subscribe, () => now);
  const [refused, setRefused] = useState("");
  const { view } = page;
  const workspace = {
    open: page.open,
    pick: page.attach,
    draft: ({ text, refs, to }: { text: string; refs?: string[]; to?: string[] }) =>
      page.draft(text, { ...(refs === undefined ? {} : { refs }), ...(to === undefined ? {} : { to }) }),
    // The host page ties the act to the page's revision and tells the page when the human commits it.
    propose: ({
      operation,
      params,
      element,
      event,
    }: {
      operation: string;
      params: Record<string, unknown>;
      element?: string;
      event?: unknown;
    }) => (
      page.propose(operation, params, { ...(element === undefined ? {} : { element }), event }).catch(() => {}),
      undefined
    ),
    withdraw: page.withdraw,
    acts,
    writeTo() {},
    ...(host === undefined ? {} : { state: host }),
    partials,
  };
  return (
    <Live.Provider value={live}>
      <InlineRenderer.Provider value={InlineView}>
        <ViewRegistry.Provider value={registry}>
          <Workspace.Provider value={workspace}>
            <Framed
              path={view.path}
              file={{ revision: view.revision, text, ok: true }}
              home={{ task: view.task === null ? null : ({ id: view.task } as TaskInfo), agent: null, dir: view.dir }}
              recorded={null}
              finished={false}
              onRefused={setRefused}
              {...(events === undefined ? {} : { events })}
              {...(state === undefined ? {} : { state })}
            />
            {refused && <p className="fact-line page-refused">{refused}</p>}
          </Workspace.Provider>
        </ViewRegistry.Provider>
      </InlineRenderer.Provider>
    </Live.Provider>
  );
}

// Normalize a single component into a view and keep page callbacks outside its serialized JSON.
function partView(key: string, spec: Record<string, unknown>) {
  const whole = typeof spec === "object" && "elements" in spec;
  if (whole && "data" in spec)
    throw new TypeError(
      "a view rendered by a page has no data sources: read with applePi.sql, file, files or run and pass the values in state or props",
    );
  if (whole) {
    const state = spec.state as Record<string, unknown> | undefined;
    return <Part text={JSON.stringify(spec)} {...(state === undefined ? {} : { state })} />;
  }
  const { on, ...element } = spec;
  const events = on && typeof on === "object" ? (on as Record<string, (value: unknown) => void>) : undefined;
  const text = JSON.stringify({ root: key, elements: { [key]: { props: {}, ...element } } });
  return <Part text={text} {...(events === undefined ? {} : { events })} />;
}

const parts = new Map<Element, { root: Root; key: string }>();
let made = 0;

// spec: { type, props, on?: { event: (value) => void } } for one component, or a JSON view { root, elements, state? };
// null unmounts. Rendering the same node again updates it in place.
function render(node: Element, spec: Record<string, unknown> | null) {
  if (!(node instanceof Element)) throw new TypeError("applePi.render takes an element of the page");
  let part = parts.get(node);
  if (spec === null) return part && (part.root.unmount(), parts.delete(node));
  if (!part) {
    node.setAttribute("data-apple-pi-part", "");
    part = { root: createRoot(node), key: `part${++made}` };
    parts.set(node, part);
  }
  part.root.render(partView(part.key, spec));
  return undefined;
}

const kit = window as unknown as {
  applePiKit: { render: typeof render; ask?: (message: object) => Promise<{ js: string }> };
  applePiLibrary: never;
};
kit.applePiKit = { render };

// A library a drawing needs arrives from the host page as one script, as this bundle did.
const arrive = (library: string) => async () => {
  const { js } = await kit.applePiKit.ask!({ type: "apple-pi:kit", library });
  const code = document.createElement("script");
  code.textContent = js;
  document.head.append(code);
  return kit.applePiLibrary;
};
provideLibraries({ mermaid: arrive("mermaid"), plot: arrive("plot"), math: arrive("math") });
