// Graph: nodes in layers by longest path from the sources, ordered by the mean position of their neighbours, edges
// drawn after the page has laid the nodes out, and each edge's label placed on its edge where no other label is.
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { display as schemas } from "../../instruments/components/display.ts";
import { StatusMark } from "./common.tsx";
import { useAgents, useView } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

type Props = (typeof schemas)["Graph"]["props"]["_zod"]["output"];
// An edge that closes a cycle is laid out upside down, from its target down to its source, with its arrow at its start.
type Edge = { from: string; to: string; label: string | null | undefined; chain: string[]; back: boolean };

function predecessors(ids: string[], edges: Props["edges"]) {
  const known = new Set(ids);
  for (const e of edges)
    for (const end of [e.from, e.to])
      if (!known.has(String(end))) throw new Error(`edge ${e.from} → ${e.to}: no node has id ${end}`);
  const into = new Map(ids.map((id) => [id, [] as string[]]));
  for (const e of edges) if (String(e.from) !== String(e.to)) into.get(String(e.to))!.push(String(e.from));

  // An edge that closes a cycle, walking from the sources first, is left out of the layering.
  const closing = new Set<string>();
  const walked = new Map<string, "open" | "done">();
  const walk = (id: string) => {
    walked.set(id, "open");
    for (const e of edges.filter((e) => String(e.from) === id && String(e.to) !== id)) {
      const to = String(e.to);
      if (walked.get(to) === "open") closing.add(`${id}\n${to}`);
      else if (!walked.has(to)) walk(to);
    }
    walked.set(id, "done");
  };
  for (const id of [...ids.filter((id) => !into.get(id)!.length), ...ids]) if (!walked.has(id)) walk(id);

  return { into, closing };
}

function layout({ nodes, edges }: Props) {
  const ids = nodes.map((n) => String(n.id));
  const { into, closing } = predecessors(ids, edges);

  // Longest path from a source.
  const layer = new Map<string, number>();
  const depth = (id: string): number => {
    if (!layer.has(id))
      layer.set(
        id,
        Math.max(
          0,
          ...into
            .get(id)!
            .filter((p) => !closing.has(`${p}\n${id}`))
            .map((p) => depth(p) + 1),
        ),
      );
    return layer.get(id)!;
  };
  ids.forEach(depth);

  const layers: string[][] = Array.from({ length: Math.max(0, ...layer.values()) + 1 }, () => []);
  for (const id of ids) layers[layer.get(id)!]!.push(id);
  const routed: Edge[] = edges.map((e, n) => {
    const back = layer.get(String(e.from))! > layer.get(String(e.to))!;
    const [from, to] = back ? [String(e.to), String(e.from)] : [String(e.from), String(e.to)];
    const chain = [from];
    for (let l = layer.get(from)! + 1; l < layer.get(to)!; l++) {
      const dummy = `\u0000${n}:${l}`;
      layers[l]!.push(dummy);
      layer.set(dummy, l);
      chain.push(dummy);
    }
    chain.push(to);
    return { from, to, label: e.label, chain, back };
  });
  orderLayers(layers, routed, layer);
  return { layers, edges: routed, layer };
}

function orderLayers(layers: string[][], routed: Edge[], layer: Map<string, number>) {
  const near = new Map<string, { up: string[]; down: string[] }>();
  const link = (id: string) => near.get(id) ?? near.set(id, { up: [], down: [] }).get(id)!;
  for (const e of routed)
    for (let i = 1; i < e.chain.length; i++)
      if (layer.get(e.chain[i]!)! === layer.get(e.chain[i - 1]!)! + 1) {
        link(e.chain[i]!).up.push(e.chain[i - 1]!);
        link(e.chain[i - 1]!).down.push(e.chain[i]!);
      }
  const sweep = (l: number, side: "up" | "down", other: string[]) => {
    const at = new Map(other.map((id, i) => [id, i]));
    const key = (id: string, i: number) => {
      const ns = link(id)[side].filter((n) => at.has(n));
      return ns.length ? ns.reduce((s, n) => s + at.get(n)!, 0) / ns.length : i;
    };
    layers[l] = layers[l]!.map((id, i) => ({ id, k: key(id, i) }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.id);
  };
  for (let l = 1; l < layers.length; l++) sweep(l, "up", layers[l - 1]!);
  for (let l = layers.length - 2; l >= 0; l--) sweep(l, "down", layers[l + 1]!);
  for (let l = 1; l < layers.length; l++) sweep(l, "up", layers[l - 1]!);
}

type Box = { x: number; width: number; top: number; bottom: number };
type Placed = { left: number; top: number };
type Geometry = { width: number; height: number; paths: string[]; labels: (Placed | null)[]; gaps: number[] };

// x along a vertical-tangent cubic from (xa, ya) to (xb, yb) where it crosses y.
function crossing(xa: number, ya: number, xb: number, yb: number, y: number) {
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2;
    if (ya + (yb - ya) * (1.5 * t - 1.5 * t * t + t * t * t) < y) lo = t;
    else hi = t;
  }
  const t = (lo + hi) / 2;
  return xa + (xb - xa) * (3 * t * t - 2 * t * t * t);
}

function placeLabel(
  placed: { left: number; right: number; row: number }[],
  labels: (Placed | null)[],
  i: number,
  a: { x: number; bottom: number },
  b: { x: number },
  yb: number,
  w: number,
  top: number,
  lh: number,
) {
  for (let row = 0; ; row++) {
    const y = top + 6 + row * (lh + 4) + lh / 2;
    const x = crossing(a.x, a.bottom, b.x, yb, y);
    const left = Math.max(0, x - w / 2);
    if (!placed.some((p) => p.row === row && left < p.right + 8 && left + w > p.left - 8)) {
      placed.push({ left, right: left + w, row });
      labels[i] = { left, top: y - lh / 2 };
      return row;
    }
  }
}

const curve = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  `C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`;

type Graphs = Pick<typeof schemas, "Graph">;

export const graph: Renderers<Graphs> = {
  Graph: ({ props }) => {
    const agentOf = useAgents();
    const { open } = useView();
    const { layers, edges, layer } = layout(props);
    const byId = new Map(props.nodes.map((n) => [String(n.id), n]));
    const canvas = useRef<HTMLDivElement>(null);
    const arrow = useId();
    const [geometry, setGeometry] = useState<Geometry | null>(null);
    const [focus, setFocus] = useState<string | null>(null);
    const [hover, setHover] = useState<string | null>(null);
    const active = hover ?? focus;
    const signature = JSON.stringify([props, geometry?.gaps]);

    useLayoutEffect(() => {
      const root = canvas.current;
      if (!root) return;
      const measure = () => {
        const origin = root.getBoundingClientRect();
        const boxes = new Map<string, Box>();
        for (const el of root.querySelectorAll<HTMLElement>("[data-node]")) {
          const r = el.getBoundingClientRect();
          boxes.set(el.dataset.node!, {
            x: r.left - origin.left + r.width / 2,
            width: r.width,
            top: r.top - origin.top,
            bottom: r.bottom - origin.top,
          });
        }
        const gapEls = [...root.querySelectorAll<HTMLElement>(".graph-gap")].map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top - origin.top, height: r.height };
        });
        const widths = new Map(
          [...root.querySelectorAll<HTMLElement>(".graph-edge-label")].map((el) => [
            Number(el.dataset.edge),
            el.offsetWidth,
          ]),
        );
        const lh = Math.max(
          0,
          ...[...root.querySelectorAll<HTMLElement>(".graph-edge-label")].map((el) => el.offsetHeight),
        );
        // Edges leave a node's bottom and reach a node's top side by side, in the order of their other ends.
        const ports = new Map<string, number>();
        const spread = (id: string, side: "out" | "in", ends: { key: string; x: number }[]) => {
          const b = boxes.get(id)!;
          const gap = Math.min(16, (b.width * 0.6) / Math.max(1, ends.length));
          ends
            .sort((p, q) => p.x - q.x)
            .forEach((end, n) => ports.set(`${side}${end.key}`, b.x + (n - (ends.length - 1) / 2) * gap));
        };
        for (const id of boxes.keys()) {
          if (!byId.has(id)) continue;
          spread(
            id,
            "out",
            edges.flatMap((e, i) => (e.from === id ? [{ key: String(i), x: boxes.get(e.chain[1]!)!.x }] : [])),
          );
          spread(
            id,
            "in",
            edges.flatMap((e, i) => (e.to === id ? [{ key: String(i), x: boxes.get(e.chain.at(-2)!)!.x }] : [])),
          );
        }
        const paths = edges.map((e, n) => {
          const points = e.chain.map((id, i) => {
            const b = boxes.get(id)!;
            const x = i === 0 ? ports.get(`out${n}`)! : i === e.chain.length - 1 ? ports.get(`in${n}`)! : b.x;
            return { x, y: i === 0 ? b.bottom : b.top, through: { ...b, x } };
          });
          let d = `M${points[0]!.x},${points[0]!.y}`;
          for (let i = 1; i < points.length; i++) {
            const from = i === 1 ? points[0]! : { x: points[i - 1]!.x, y: points[i - 1]!.through.bottom };
            if (i > 1) d += ` L${from.x},${from.y}`;
            d += ` ${curve(from, points[i]!)}`;
          }
          return d;
        });
        // Labels go in the gap under their edge's first node, in as few rows as keep them apart.
        const labels: (Placed | null)[] = edges.map(() => null);
        const gaps = gapEls.map(() => 0);
        gapEls.forEach((gap, g) => {
          const mine = edges
            .map((e, i) => ({ e, i }))
            .filter(({ e }) => e.label && layer.get(e.from) === g && layer.get(e.chain[1]!) === g + 1);
          let rows = 1;
          for (;;) {
            const height = rows * (lh + 4) + 12;
            const placed: { left: number; right: number; row: number }[] = [];
            let used = 1;
            for (const { e, i } of mine.sort((a, b) => boxes.get(a.e.chain[1]!)!.x - boxes.get(b.e.chain[1]!)!.x)) {
              const a = { x: ports.get(`out${i}`)!, bottom: boxes.get(e.from)!.bottom };
              const b = { x: e.chain.length === 2 ? ports.get(`in${i}`)! : boxes.get(e.chain[1]!)!.x };
              const yb = gap.top + height;
              const w = widths.get(i) ?? 0;
              const row = placeLabel(placed, labels, i, a, b, yb, w, gap.top, lh);
              used = Math.max(used, row + 1);
            }
            gaps[g] = mine.length ? height : 0;
            if (used <= rows) break;
            rows = used;
          }
        });
        const next: Geometry = { width: root.offsetWidth, height: root.offsetHeight, paths, labels, gaps };
        setGeometry((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(root);
      return () => observer.disconnect();
    }, [signature]);

    if (!props.nodes.length) return <p className="empty">No nodes.</p>;
    const labelled = edges.map((e, i) => ({ e, i })).filter(({ e }) => e.label);
    return (
      <div className="graph" role="group" aria-label={`graph of ${props.nodes.length} nodes`}>
        <div ref={canvas} className="graph-canvas">
          {geometry && (
            <svg className="graph-edges" width={geometry.width} height={geometry.height} aria-hidden="true">
              <defs>
                <marker
                  id={arrow}
                  viewBox="0 0 6 6"
                  refX="6"
                  refY="3"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path className="arrow" d="M0,0 L6,3 L0,6 z" />
                </marker>
              </defs>
              {geometry.paths.slice(0, edges.length).map((d, i) => (
                <path
                  key={i}
                  d={d}
                  className="graph-edge"
                  data-active={
                    active !== null && (edges[i]!.from === active || edges[i]!.to === active) ? "" : undefined
                  }
                  {...{ [edges[i]!.back ? "markerStart" : "markerEnd"]: `url(#${CSS.escape(arrow)})` }}
                />
              ))}
            </svg>
          )}
          {layers.map((ids, l) => (
            <div key={l} className="graph-step">
              <div className="graph-layer">
                {ids.map((id) => {
                  const node = byId.get(id);
                  if (!node) return <span key={id} className="graph-dummy" data-node={id} />;
                  const agent = agentOf(node.label);
                  const inner = (
                    <>
                      <span className="graph-label">
                        {agent?.mark}
                        {node.label}
                      </span>
                      {node.facts && <span className="item-facts">{node.facts}</span>}
                      {node.status && <StatusMark status={node.status} />}
                    </>
                  );
                  const common = {
                    "data-node": id,
                    style: agent?.style,
                    "data-agent": agent ? "" : undefined,
                    onPointerEnter: () => setHover(id),
                    onPointerLeave: () => setHover(null),
                  };
                  return node.ref ? (
                    <button
                      key={id}
                      type="button"
                      className="graph-node"
                      title={`Open ${node.ref}`}
                      onFocus={() => setFocus(id)}
                      onBlur={() => setFocus(null)}
                      onClick={() => open(node.ref!)}
                      {...common}
                    >
                      {inner}
                    </button>
                  ) : (
                    <div key={id} className="graph-node" {...common}>
                      {inner}
                    </div>
                  );
                })}
              </div>
              {l < layers.length - 1 && (
                <div className="graph-gap" style={{ height: geometry?.gaps[l] || undefined }} />
              )}
            </div>
          ))}
          {labelled.map(({ e, i }) => {
            const at = geometry?.labels[i];
            return (
              <span
                key={i}
                className="graph-edge-label"
                data-edge={i}
                data-active={active !== null && (e.from === active || e.to === active) ? "" : undefined}
                style={at ? { left: at.left, top: at.top } : { visibility: "hidden" }}
              >
                {e.label}
              </span>
            );
          })}
        </div>
      </div>
    );
  },
};
