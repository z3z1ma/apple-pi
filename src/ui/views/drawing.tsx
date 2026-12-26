// Diagram, Plot, Svg and Math: the languages models already write (Mermaid, Vega-Lite, SVG, TeX), drawn in the
// interface's type and colours, in a view or as a fenced block in any Markdown. Each library loads on first use, and a
// block draws once it is on screen, again only when its source, the theme or (for a plot) its width changes.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { drawing as schemas } from "../../instruments/components/drawing.ts";
import { tint } from "../marks.tsx";
import { useCarried, useWidth } from "./common.tsx";
import { useColorPalette, useTheme, useView } from "./host.tsx";
import type { Renderers } from "./registry.tsx";
import "./drawing.css";

type Libraries = {
  mermaid: typeof import("../drawing/mermaid.ts");
  plot: typeof import("../drawing/plot.ts");
  math: typeof import("../drawing/math.ts");
};
type Loaders = { [K in keyof Libraries]: () => Promise<Libraries[K]> };
let loaders: Loaders;
const loaded: Partial<Record<keyof Libraries, Promise<unknown>>> = {};
// The page that holds the components says how a library arrives: the interface imports a chunk, a frame asks its host.
export const provideLibraries = (given: Loaders) => void (loaders = given);
const library = <K extends keyof Libraries>(name: K) => (loaded[name] ??= loaders[name]()) as Promise<Libraries[K]>;

// The tokens as plain colours, for libraries that compute with colours and cannot read CSS variables.
export type Look = {
  dark: boolean;
  bg: string;
  bg2: string;
  bg3: string;
  line: string;
  line2: string;
  fg: string;
  fg2: string;
  fg3: string;
  sans: string;
  mono: string;
  hues: string[];
};
const looks = new Map<string, Look>();
function lookOf(theme: "light" | "dark", palette: string): Look {
  const key = `${theme}:${palette}`;
  if (looks.has(key)) return looks.get(key)!;
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const probe = document.body.appendChild(document.createElement("i"));
  const color = (value: string) => {
    probe.style.color = value;
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = getComputedStyle(probe).color;
    canvas.fillRect(0, 0, 1, 1);
    return `#${Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) => v.toString(16).padStart(2, "0")).join("")}`;
  };
  const token = (name: string) => color(`var(--${name})`);
  const root = getComputedStyle(document.documentElement);
  const look = {
    dark: theme === "dark",
    ...Object.fromEntries(
      ["bg", "bg-2", "bg-3", "line", "line-2", "fg", "fg-2", "fg-3"].map((name) => [
        name.replace("-", ""),
        token(name),
      ]),
    ),
    sans: root.getPropertyValue("--f-sans").trim(),
    mono: root.getPropertyValue("--f-mono").trim(),
    hues: Array.from({ length: 10 }, (_, n) => color(tint(n))),
  } as Look;
  probe.remove();
  looks.set(key, look);
  return look;
}

function useSeen(ref: RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true), {
      rootMargin: "400px",
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [seen]);
  return seen;
}

type Made = { node: Node; finalize?: () => void };

type DrawingResult = { drawing: string; error: string | null };
function drawingStatus(made: DrawingResult | undefined, drawing: string, closed: boolean, opened: boolean) {
  const current = made?.drawing === drawing ? made : undefined;
  const error = closed && current?.error;
  const showSource = !closed || !!error || (opened && !current);
  return { current, error, showSource };
}

// The source stands until the drawing is made; a block that arrives open (streaming) shows it as it grows, and one that
// fails shows it with the library's error under it.
function Drawn({
  kind,
  drawing,
  draw,
  source,
  closed = true,
  sized = false,
  interactive = false,
}: {
  kind: string;
  drawing: string;
  draw: (width: number, look: Look, within: HTMLElement) => Promise<Made>;
  source: ReactNode;
  closed?: boolean | undefined;
  sized?: boolean;
  interactive?: boolean;
}) {
  const [outer, width] = useWidth<HTMLDivElement>();
  const box = useRef<HTMLDivElement>(null);
  const finalize = useRef<(() => void) | undefined>(undefined);
  const seen = useSeen(outer);
  const theme = useTheme();
  const palette = useColorPalette();
  const { report } = useView();
  const opened = useRef(!closed);
  const [made, setMade] = useState<DrawingResult>();
  useEffect(() => {
    if (!seen || !closed || (sized && !width)) return;
    let gone = false;
    draw(width, lookOf(theme, palette), outer.current!).then(
      (next) => {
        if (gone) return next.finalize?.();
        box.current!.replaceChildren(next.node);
        finalize.current?.();
        finalize.current = next.finalize;
        setMade({ drawing, error: null });
      },
      (error: Error) => {
        if (gone) return;
        setMade({ drawing, error: error.message });
        report(`${kind}: ${error.message}`);
      },
    );
    return () => void (gone = true);
  }, [seen, closed, theme, palette, sized ? width : 0, drawing]);
  useEffect(() => () => finalize.current?.(), []);
  const { current, error, showSource } = drawingStatus(made, drawing, closed, opened.current);
  return (
    <div ref={outer} className="drawing" data-kind={kind} data-interactive={interactive || undefined}>
      {showSource && source}
      {error && <p className="view-error">{error}</p>}
      <div ref={box} className="drawing-box" hidden={showSource} inert={!current} />
    </div>
  );
}

const Source = ({ text }: { text: string }) => <pre className="drawing-source">{text}</pre>;
const html = (markup: string) => Object.assign(document.createElement("div"), { innerHTML: markup });

type Block = { source: string; closed?: boolean | undefined; fallback?: ReactNode };

// A diagram keeps the size it was laid out at, so its words stay legible, and scrolls where the column is narrower.
async function diagram(source: string, look: Look, within: HTMLElement) {
  const node = html(await (await library("mermaid")).draw(source, look, within));
  const svg = node.querySelector("svg");
  if (svg?.style.maxWidth) Object.assign(svg.style, { width: svg.style.maxWidth, maxWidth: "none" });
  return { node };
}

export const Diagram = ({ source, closed, fallback }: Block) => (
  <Drawn
    kind="mermaid"
    drawing={source}
    closed={closed}
    source={fallback ?? <Source text={source} />}
    draw={(_, look, within) => diagram(source, look, within)}
  />
);

export function Plot({
  spec,
  data,
  pick,
  closed,
  fallback,
}: {
  spec: string | Record<string, unknown>;
  data?: unknown[] | undefined;
  pick?: ((datum: unknown) => void) | null;
  closed?: boolean | undefined;
  fallback?: ReactNode;
}) {
  const picked = useRef(pick);
  picked.current = pick;
  const text = typeof spec === "string" ? spec : JSON.stringify(spec, null, 2);
  // Vega annotates input rows with tuple IDs. Give each render its own copy, never frozen view state.
  const draw = async (width: number, look: Look) =>
    (await library("plot")).draw(JSON.parse(text), {
      ...(data === undefined ? {} : { data: structuredClone(data) }),
      width,
      look,
      pick: (datum) => picked.current?.(datum),
    });
  return (
    <Drawn
      kind="vega-lite"
      drawing={JSON.stringify([text, data])}
      closed={closed}
      sized
      interactive={!!pick}
      source={fallback ?? <Source text={text} />}
      draw={draw}
    />
  );
}

export const MathBlock = ({ source, closed, fallback }: Block) => (
  <Drawn
    kind="math"
    drawing={source}
    closed={closed}
    source={fallback ?? <Source text={source} />}
    draw={async () => ({ node: html((await library("math")).draw(source, true)) })}
  />
);

export function MathSpan({ source, display }: { source: string; display: boolean }) {
  const [made, setMade] = useState<{ source: string; markup?: string; error?: string }>();
  useEffect(() => {
    let gone = false;
    library("math")
      .then((math) => {
        if (!gone) setMade({ source, markup: math.draw(source, display) });
      })
      .catch((error: Error) => {
        if (!gone) setMade({ source, error: error.message });
      });
    return () => void (gone = true);
  }, [source, display]);
  const current = made?.source === source ? made : undefined;
  return current?.markup ? (
    <span className="math" data-display={display || undefined} dangerouslySetInnerHTML={{ __html: current.markup }} />
  ) : (
    <code title={current?.error}>{source}</code>
  );
}

const svg = "http://www.w3.org/2000/svg";
function parseSvg(source: string) {
  const doc = new DOMParser().parseFromString(
    source.replace(/<svg\b(?![^>]*\sxmlns=)/, `<svg xmlns="${svg}"`),
    "image/svg+xml",
  );
  const failed = doc.querySelector("parsererror");
  if (failed) throw new Error((failed.querySelector("div") ?? failed).textContent!.trim());
  if (doc.documentElement.namespaceURI !== svg || doc.documentElement.localName !== "svg")
    throw new Error("the source is not one <svg> element");
  return doc;
}

// The drawing as an image: an image runs no script and fetches nothing, whatever its source says.
function picture(source: string, look: Look) {
  const doc = parseSvg(source);
  const style = doc.createElementNS(svg, "style");
  const { dark: _dark, sans, mono, hues: _hues, ...colors } = look;
  style.textContent = `:root{${Object.entries(colors)
    .map(([name, value]) => `--${name.replace(/(\d)$/, "-$1")}:${value}`)
    .join(";")};--f-sans:${sans};--f-mono:${mono};color:${look.fg};fill:currentColor;font-family:${sans}}`;
  doc.documentElement.prepend(style);
  const image = new Image();
  // A viewBox gives a ratio but no intrinsic size. Don't stretch a small sketch across a wide instrument.
  const root = doc.querySelector("svg")!;
  if (!root.hasAttribute("width") && !root.hasAttribute("height") && root.hasAttribute("viewBox")) {
    const { width, height } = root.viewBox.baseVal;
    if (width > 0 && height > 0) image.width = Math.ceil(Math.max(width, Math.min(240, (320 * width) / height)));
  }
  image.alt = doc.querySelector("title")?.textContent ?? "";
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(doc))}`;
  return image;
}

export const Svg = ({ source, closed, fallback }: Block) => (
  <Drawn
    kind="svg"
    drawing={source}
    closed={closed}
    source={fallback ?? <Source text={source} />}
    draw={async (_, look) => ({ node: picture(source, look) })}
  />
);

export const drawing: Renderers<typeof schemas> = {
  Diagram: ({ props }) => <Diagram source={props.source} />,
  Plot: (view) => <Plot spec={view.props.spec} data={view.props.data} pick={useCarried(view, "press")} />,
  Svg: ({ props }) => <Svg source={props.source} />,
  Math: ({ props }) => <MathBlock source={props.source} />,
};
