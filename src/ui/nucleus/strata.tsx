import { useState } from "react";
import type { Connection } from "./connections.ts";
import type { Ink } from "./stage-ink.ts";
import "./strata.css";

export type Layer = "recent" | "none" | "all" | "message" | "task" | "wait" | "family";
export function includes(row: Connection, layer: Layer) {
  return (
    layer === "all" ||
    row.facts.some((e) => (layer === "family" ? e.kind === "spawn" || e.kind === "fork" : e.kind === layer))
  );
}
export const quiet = (layer: Layer) => layer === "recent" || layer === "none";
const layers = ["recent", "none", "all", "message", "task", "wait", "family"] as const;
const titles = {
  recent: "Recent activity",
  none: "No lines",
  all: "All connections",
  message: "Messages",
  task: "Shared tasks",
  wait: "Waits",
  family: "Lineage",
};
const hints = {
  recent: "The three latest exchanges fade over a minute. Press [ or ] to inspect one connection at a time.",
  none: "Hide connections and traffic. The agents and their status stay visible.",
  all: "All connections between visible agents. Busy maps prioritize waits and recent messages.",
  message:
    "Solid: latest direction by delivery time locally. Hollow: earlier direction. Dots show more sampled messages, up to three where they fit.",
  task: "Diamond: on a shared task. Spokes connect participants to one focused member, not necessarily the owner.",
  wait: "Dashed arrow: points toward an agent being waited on.",
  family: "Circle: started here. Double bar: forked here.",
};
function Symbol({ layer, ink }: { layer: Layer; ink: Ink }) {
  return (
    <svg
      width="28"
      height="22"
      viewBox="0 0 28 22"
      strokeWidth="1.5"
      stroke="currentColor"
      fill="none"
      aria-hidden="true"
    >
      {layer === "recent" && (
        <g strokeLinecap="round">
          <path d="M4 15Q13 1 24 8" strokeWidth="2" strokeDasharray="0.4 4.5" />
          <circle cx="23" cy="8" r="2" fill="currentColor" />
        </g>
      )}
      {layer === "none" && (
        <g>
          <circle cx="6" cy="14" r="2.5" />
          <circle cx="22" cy="8" r="2.5" />
          <path d="M10 18 18 4" />
        </g>
      )}
      {layer === "all" && (
        <>
          <path d="M3 16 13 5l12 11M3 16h22" />
          <circle cx="13" cy="5" r="2.5" fill="currentColor" />
          <circle cx="3" cy="16" r="2" />
          <circle cx="25" cy="16" r="2" />
        </>
      )}
      {layer === "message" && (
        <g stroke={ink.status.tool}>
          <path d="M2 7h21M5 15h21M9 11l-6 4 6 4" />
          <path d="M18 3l7 4-7 4 1-4Z" fill={ink.status.tool} />
        </g>
      )}
      {layer === "task" && (
        <g stroke={ink.arrival}>
          <path d="M1 11h26" />
          <path d="M9 11l5-5 5 5-5 5Z" fill={ink.arrival} />
        </g>
      )}
      {layer === "wait" && (
        <g stroke={ink.wait}>
          <path d="M1 11h24" strokeDasharray="4 3" />
          <path d="M19 7l6 4-6 4" />
        </g>
      )}
      {layer === "family" && (
        <g stroke={ink.link}>
          <circle cx="5" cy="11" r="3" />
          <path d="M8 11h6l6-6h6M14 11l6 6h6" />
        </g>
      )}
    </svg>
  );
}
export function Strata({
  rows,
  layer,
  change,
  ink,
}: {
  rows: Connection[];
  layer: Layer;
  change: (l: Layer) => void;
  ink: Ink;
}) {
  const [over, point] = useState<Layer | null>(null);
  const [open, expand] = useState(false);
  const current = over ?? layer;
  const count = (l: Layer) => rows.filter((r) => includes(r, l)).length;
  if (!rows.length && quiet(layer)) return null;
  return (
    <div
      className="nu-strata"
      data-open={open}
      data-layer={layer}
      onPointerLeave={() => point(null)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          point(null);
          expand(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          point(null);
          expand(false);
          change("recent");
          e.currentTarget.parentElement?.querySelector("canvas")?.focus();
        }
      }}
    >
      <button
        className="nu-layers-toggle"
        aria-label="Connection layers"
        aria-expanded={open}
        onClick={() => expand(!open)}
        type="button"
      >
        <Symbol layer={layer} ink={ink} />
      </button>
      <div role="group" aria-label="Connection layers">
        {layers.map((l) => (
          <button
            key={l}
            type="button"
            aria-label={titles[l]}
            aria-description={quiet(l) ? hints[l] : `${count(l)} pairs. ${hints[l]}`}
            aria-pressed={layer === l}
            data-empty={!quiet(l) && !count(l)}
            onPointerEnter={(e) => {
              if (e.pointerType !== "touch") point(l);
            }}
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) point(l);
            }}
            onClick={(e) => {
              change(l === layer && !quiet(l) ? "recent" : l);
              expand(false);
              if (e.detail) point(null);
            }}
          >
            <Symbol layer={l} ink={ink} />
            <span>{titles[l]}</span>
          </button>
        ))}
      </div>
      {over && (
        <div className="nu-layer-note" role="tooltip">
          <strong>
            {titles[current]}
            {!quiet(current) && ` · ${count(current)} ${count(current) === 1 ? "pair" : "pairs"}`}
          </strong>
          {hints[current]}
        </div>
      )}
      {!quiet(layer) && layer !== "all" && !count(layer) && (
        <button type="button" className="nu-layer-reset" onClick={() => change("all")}>
          No {titles[layer].toLowerCase()} in view · Show all
        </button>
      )}
    </div>
  );
}
