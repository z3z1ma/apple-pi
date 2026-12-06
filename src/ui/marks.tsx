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

// Hues in OKLCH from teal through blue and violet to pink: never amber, orange or yellow (needs you), green (live)
// or red (Stop).
export function hue(id: string) {
  const h = 175 + Math.floor(random(id)() * 165);
  return `light-dark(oklch(0.52 0.11 ${h}), oklch(0.76 0.11 ${h}))`;
}

export const agentStyle = (id: string) => ({ "--a": hue(id) }) as CSSProperties;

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
    <span className={`mark ${size}${ring ? ` ${ring}` : ""}`} style={agentStyle(id)} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <rect width="24" height="24" fill="var(--a)" opacity=".15" />
        {parent && <rect width="24" height="9" fill={hue(parent.id)} opacity=".28" />}
        <g fill="var(--a)">{rows.flatMap((row, y) => row.map((kind, x) => <Tile key={`${x}${y}`} kind={kind} x={x} y={y} />))}</g>
      </svg>
      {needs && <i className="need-dot" />}
    </span>
  );
}
