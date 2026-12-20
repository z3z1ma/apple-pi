// A generated emblem per trajectory, seeded by its id, in its own hue. A fork keeps its parent's top row and a
// band of its parent's hue. The ring around it is host state only.
import type { CSSProperties } from "react";
import type { HostState } from "./api.ts";
import { indexOf, type Ring } from "./facts.ts";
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
  const row = () => {
    const side = Math.floor(next() * 7);
    return [side, 1 + Math.floor(next() * 6), side];
  };
  return [row(), row(), row()] as const;
}

// Hues in creation order: blue, violet, magenta, berry, cyan, slate and petrol families, apart from each other in OKLab
// in both themes and from saffron (needs you), green (live) and red (Stop). Dark is lighter.
// [lightness light, lightness dark, chroma light, chroma dark, hue]
const HUES = [
  [0.44, 0.69, 0.23, 0.16, 264],
  [0.48, 0.7, 0.2, 0.177, 336],
  [0.56, 0.68, 0.09, 0.083, 208],
  [0.37, 0.65, 0.13, 0.14, 2],
  [0.42, 0.68, 0.16, 0.15, 300],
  [0.42, 0.66, 0.09, 0.095, 236],
  [0.62, 0.81, 0.12, 0.094, 272],
  [0.7, 0.82, 0.12, 0.11, 336],
  [0.3, 0.61, 0.08, 0.093, 200],
  [0.72, 0.84, 0.09, 0.083, 236],
];

export const tints = HUES.length;

// The nth hue: an agent's by creation order, or a chart's nth series when no agent is charted.
export function tint(n: number) {
  const [l, ld, c, cd, h] = HUES[n % HUES.length] ?? HUES[0]!;
  return `light-dark(oklch(${l} ${c} ${h}), oklch(${ld} ${cd} ${h}))`;
}

// An agent's hue by its place in the state, or one seeded by its id (else its name) when the state does not hold it.
function hue(state: HostState | undefined, name: string, id?: string) {
  const index = state && indexOf(state);
  const n = (id ? index?.creationById.get(id) : index?.creationByName.get(name)) ?? -1;
  return tint(n >= 0 ? n : Math.floor(random(id ?? name)() * tints));
}

export const agentStyle = (state: HostState | undefined, name: string, id?: string) =>
  ({ "--a": hue(state, name, id) }) as CSSProperties;

// Each tile is a 6x6 cell: empty, dot, block, or a quarter disc anchored in one corner.
function Tile({ kind, x, y }: { kind: number; x: number; y: number }) {
  const px = 3 + x * 6;
  const py = 3 + y * 6;
  if (kind === 0) return null;
  if (kind === 1) return <circle cx={px + 3} cy={py + 3} r={1.9} />;
  if (kind === 2) return <rect x={px + 0.6} y={py + 0.6} width={4.8} height={4.8} rx={1.2} />;
  return <Quarter kind={kind} x={x} px={px} py={py} />;
}

function Quarter({ kind, x, px, py }: { kind: number; x: number; px: number; py: number }) {
  const corner = x === 2 ? (kind - 3) ^ 1 : kind - 3;
  const cx = corner === 0 || corner === 3 ? px : px + 6;
  const cy = corner < 2 ? py : py + 6;
  const sx = cx === px ? 1 : -1;
  const sy = cy === py ? 1 : -1;
  return <path d={`M${cx} ${cy} h${6 * sx} A6 6 0 0 ${sx * sy > 0 ? 1 : 0} ${cx} ${cy + 6 * sy} z`} />;
}

function emblem(state: HostState | undefined, name: string, id?: string) {
  if (!state) return { parent: undefined, rows: grid(id ?? name) };
  const index = indexOf(state);
  const t = id ? index.byId.get(id) : index.byName.get(name);
  const parent = t?.parent ? index.byName.get(t.parent) : undefined;
  const rows = grid(t?.id ?? id ?? name);
  return { parent, rows: parent ? [grid(parent.id)[0], rows[1], rows[2]] : rows };
}

// id names a retired agent, whose name the state may not hold or may give to another.
export function Mark({
  state,
  name,
  id,
  size = "md",
  ring = null,
  needs = false,
}: {
  state?: HostState | undefined;
  name: string;
  id?: string | undefined;
  size?: "xs" | "sm" | "md" | "lg";
  ring?: Ring;
  needs?: boolean;
}) {
  const { parent, rows } = emblem(state, name, id);
  return (
    <span className={`mark ${size}${ring ? ` ${ring}` : ""}`} style={agentStyle(state, name, id)} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <rect width="24" height="24" fill="var(--a)" opacity=".12" />
        {parent && <rect width="24" height="9" fill={hue(state, parent.name)} opacity=".3" />}
        <g fill="var(--a)">
          {rows.flatMap((row, y) => row.map((kind, x) => <Tile key={`${x}${y}`} kind={kind} x={x} y={y} />))}
        </g>
      </svg>
      {needs && <i className="need-dot" />}
    </span>
  );
}

// The human: a solid ink disc, in the same box as an agent's mark.
export const HumanMark = ({ size = "md" }: { size?: "xs" | "sm" | "md" | "lg" }) => (
  <span className={`human-mark ${size}`} aria-hidden="true" />
);

// A pin: the human's own mark on an agent; filled while pinned.
export function PinGlyph({ on = false }: { on?: boolean }) {
  return (
    <svg className="pin-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 10.5V15M5.5 2h5l-.75 4.25L12 8.75v1.75H4V8.75l2.25-2.5z" fill={on ? "currentColor" : "none"} />
    </svg>
  );
}

export function NucleusGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
      <ellipse cx="8" cy="8" rx="7" ry="3.5" transform="rotate(-45 8 8)" />
      <ellipse cx="8" cy="8" rx="7" ry="3.5" transform="rotate(45 8 8)" />
    </svg>
  );
}

export function CatchUpGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 3.5h12M2 7h8M2 10.5h4M8 11l2 2 4-5" />
    </svg>
  );
}
export function FloorGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5h-4.5zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5h-4.5z" />
    </svg>
  );
}

export function TimeGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.5 2v12M2.5 4.5h11M7 8h6.5M4.5 11.5h9" />
    </svg>
  );
}

export function TasksGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 3.5h3v3h-3zM8.5 5h5M8.5 11.5h5" />
      <path d="M2 9.5h4v4H2z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function DecisionsGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.25 14.75 8 8 14.75 1.25 8Z M5.5 8 7.3 9.8 10.75 6.3" />
    </svg>
  );
}

export function SupervisorGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1 8Q8 -2 15 8Q8 18 1 8Z" />
      <circle cx="8" cy="8" r="2.25" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ObservationsGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 2.5h10v11H3zM5.5 5.5h5M5.5 8h5M5.5 10.5h3" />
    </svg>
  );
}

export function CodebaseGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4h4l1.5 2h5.5v7h-11zM5.5 8l-1.5 1.5 1.5 1.5m5-3 1.5 1.5-1.5 1.5" />
    </svg>
  );
}

export function SideGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 2.5h12v11H2zM9.5 3v10" />
    </svg>
  );
}

export function ReopenGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 3v4h4M3 7l2-2a5 5 0 1 1 3.5 8.5" />
    </svg>
  );
}

export function GitGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 4v8M5 8c5 0 6-1 6-4" />
      <circle cx="5" cy="3" r="1.5" />
      <circle cx="5" cy="13" r="1.5" />
      <circle cx="11" cy="3" r="1.5" />
    </svg>
  );
}

// A view's name: its file name without the suffix, in Title Case; for a view written in a message, its first heading or
// question when its source is at hand, else its author when its reference names one.
export const viewTitle = (path: string, source?: string | null) =>
  /^(entry|message):/.test(path)
    ? (headingOf(source) ?? authorOf(path) ?? path)
    : (path.split("/").pop() ?? path)
        .replace(/\.(json|html)$/i, "")
        .replace(/[-_]+/g, " ")
        .replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase());

export const authorOf = (path: string) => /^entry:([^/]+)\//.exec(path)?.[1];

function headingOf(source: string | null | undefined) {
  try {
    const elements = Object.values(JSON.parse(source ?? "").elements) as {
      type: string;
      props: Record<string, unknown>;
    }[];
    const first = elements.find((el) => el.type === "Heading" || el.type === "Choice");
    const words = first?.props[first.type === "Choice" ? "question" : "text"];
    return typeof words === "string" ? words : undefined;
  } catch {
    return undefined;
  }
}

export function SplitGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1.5 2.5h13v11h-13zM7 2.5v11M9 8h3.5m-2-2 2 2-2 2" />
    </svg>
  );
}
