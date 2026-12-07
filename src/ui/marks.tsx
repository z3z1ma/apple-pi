// A generated emblem per trajectory, seeded by its id, in its own hue. A fork keeps its parent's top row and a
// band of its parent's hue. The ring around it is host state only.
import type { CSSProperties } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import type { Ring } from "./facts.ts";
import "./marks.css";

function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 1000) / 1000;
  };
}

function grid(seed: string) {
  const next = random(seed);
  return [0, 1, 2].map(() => {
    const side = Math.floor(next() * 7);
    return [side, 1 + Math.floor(next() * 6), side];
  });
}

// Hues in creation order: blue, violet, magenta, cyan, slate and lime families, apart from each other in OKLab
// in both themes and from saffron (needs you), green (live) and red (Stop). Dark is lighter.
// [lightness light, lightness dark, chroma light, chroma dark, hue]
const HUES = [
  [0.44, 0.56, 0.23, 0.212, 264],
  [0.48, 0.6, 0.2, 0.184, 336],
  [0.56, 0.68, 0.09, 0.083, 208],
  [0.66, 0.78, 0.12, 0.11, 118],
  [0.42, 0.54, 0.16, 0.147, 300],
  [0.42, 0.54, 0.09, 0.083, 236],
  [0.62, 0.74, 0.12, 0.11, 272],
  [0.7, 0.82, 0.12, 0.11, 336],
  [0.44, 0.56, 0.09, 0.083, 118],
  [0.72, 0.84, 0.09, 0.083, 236],
];

export const tints = HUES.length;

// The nth hue: an agent's by creation order, or a chart's nth series when no agent is charted.
export function tint(n: number) {
  const [l, ld, c, cd, h] = HUES[n % HUES.length];
  return `light-dark(oklch(${l} ${c} ${h}), oklch(${ld} ${cd} ${h}))`;
}

export function hue(trajectories: TrajectoryInfo[] | undefined, name: string) {
  return tint(Math.max(0, trajectories?.findIndex((t) => t.name === name) ?? -1));
}

export const agentStyle = (state: HostState | undefined, name: string) => ({ "--a": hue(state?.trajectories, name) }) as CSSProperties;

// Each tile is a 6x6 cell: empty, dot, block, or a quarter disc anchored in one corner.
function Tile({ kind, x, y }: { kind: number; x: number; y: number }) {
  const px = 3 + x * 6;
  const py = 3 + y * 6;
  if (kind === 0) return null;
  if (kind === 1) return <circle cx={px + 3} cy={py + 3} r={1.9} />;
  if (kind === 2) return <rect x={px + 0.6} y={py + 0.6} width={4.8} height={4.8} rx={1.2} />;
  let corner = kind - 3;
  if (x === 2) corner = [1, 0, 3, 2][corner];
  const cx = corner === 0 || corner === 3 ? px : px + 6;
  const cy = corner < 2 ? py : py + 6;
  const sx = cx === px ? 1 : -1;
  const sy = cy === py ? 1 : -1;
  return <path d={`M${cx} ${cy} h${6 * sx} A6 6 0 0 ${sx * sy > 0 ? 1 : 0} ${cx} ${cy + 6 * sy} z`} />;
}

export function Mark({ state, name, size = "md", ring = null, needs = false }: { state?: HostState; name: string; size?: "xs" | "sm" | "md" | "lg"; ring?: Ring; needs?: boolean }) {
  const t = state?.trajectories.find((x) => x.name === name);
  const parent: TrajectoryInfo | undefined = t?.parent ? state!.trajectories.find((x) => x.name === t.parent) : undefined;
  const id = t?.id ?? name;
  const rows = parent ? [grid(parent.id)[0], ...grid(id).slice(1)] : grid(id);
  return (
    <span className={`mark ${size}${ring ? ` ${ring}` : ""}`} style={agentStyle(state, name)} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <rect width="24" height="24" fill="var(--a)" opacity=".12" />
        {parent && <rect width="24" height="9" fill={hue(state?.trajectories, parent.name)} opacity=".3" />}
        <g fill="var(--a)">{rows.flatMap((row, y) => row.map((kind, x) => <Tile key={`${x}${y}`} kind={kind} x={x} y={y} />))}</g>
      </svg>
      {needs && <i className="need-dot" />}
    </span>
  );
}

// The human: a solid ink disc, in the same box as an agent's mark.
export const HumanMark = ({ size = "md" }: { size?: "xs" | "sm" | "md" | "lg" }) => <span className={`human-mark ${size}`} aria-hidden="true" />;

// A pin: the human's own mark on an agent; filled while pinned.
export function PinGlyph({ on = false }: { on?: boolean }) {
  return (
    <svg className="pin-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 10.5V15M5.5 2h5l-.75 4.25L12 8.75v1.75H4V8.75l2.25-2.5z" fill={on ? "currentColor" : "none"} />
    </svg>
  );
}

// A view's name: its file name without the suffix, in Title Case; for a view written in a message, its record's reference.
export const viewTitle = (path: string) =>
  /^(entry|message):/.test(path)
    ? path
    : (path.split("/").pop() ?? path)
        .replace(/\.(json|html)$/i, "")
        .replace(/[-_]+/g, " ")
        .replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase());
