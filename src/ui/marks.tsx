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

// Hues in creation order, chosen to stay apart from each other in both themes and from saffron (needs you),
// green (live) and red (Stop): [lightness light, lightness dark, chroma light, chroma dark, hue].
const HUES = [
  [0.53, 0.72, 0.17, 0.14, 262],
  [0.56, 0.78, 0.1, 0.11, 196],
  [0.55, 0.74, 0.2, 0.17, 340],
  [0.4, 0.6, 0.14, 0.15, 278],
  [0.72, 0.88, 0.11, 0.07, 212],
  [0.68, 0.86, 0.13, 0.08, 312],
  [0.64, 0.8, 0.15, 0.11, 356],
  [0.42, 0.62, 0.11, 0.12, 324],
  [0.5, 0.7, 0.18, 0.15, 298],
  [0.66, 0.84, 0.12, 0.09, 232],
];

export function hue(trajectories: TrajectoryInfo[] | undefined, name: string) {
  const at = trajectories?.findIndex((t) => t.name === name) ?? -1;
  const [l, ld, c, cd, h] = HUES[Math.max(0, at) % HUES.length];
  return `light-dark(oklch(${l} ${c} ${h}), oklch(${ld} ${cd} ${h}))`;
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
