import { useId, useState } from "react";
import type { ElicitationField, ElicitationSpec } from "../core/elicitation.ts";
import { HtmlFrame } from "./views/evidence.tsx";
import "./decision-visual.css";

// Full-width form controls should stay inside the preview gutters even without authored CSS.
const previewDefaults = `<style>:where(input,select,textarea,button,progress,meter){box-sizing:border-box;max-width:100%;min-width:0}:where(input[type=range]){margin:0;padding:0;vertical-align:middle}</style>`;

// Deliberately no FrameView: this is a self-contained preview, not a workspace instrument.
// Keep the frame outside labels and preserve its local simulation across draft changes and resizing.
export function DecisionVisual({ visual, option }: { visual: ElicitationSpec["visual"]; option?: string }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [generation, reset] = useState(0);
  if (!visual) return null;
  const title = option ? `${option} · ${visual.title}` : visual.title;
  return (
    <figure className="decision-visual" data-expanded={(!hidden && expanded) || undefined}>
      <figcaption>
        <span className="decision-visual-title">
          <span className="label">Agent preview</span>
          <strong>{title}</strong>
        </span>
        <span className="decision-visual-actions">
          {!hidden && (
            <>
              <button type="button" className="link" aria-label={`Reset ${title}`} onClick={() => reset((n) => n + 1)}>
                Reset
              </button>
              <button
                type="button"
                className="link"
                aria-pressed={expanded}
                aria-controls={id}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Restore" : "Enlarge"}
              </button>
            </>
          )}
          <button
            type="button"
            className="link"
            aria-expanded={!hidden}
            aria-controls={id}
            onClick={() => setHidden(!hidden)}
          >
            {hidden ? "Show" : "Hide"}
          </button>
        </span>
      </figcaption>
      <div id={id} className="decision-visual-frame" hidden={hidden}>
        <HtmlFrame key={generation} title={title} html={previewDefaults + visual.html} />
      </div>
    </figure>
  );
}

export function DecisionOptionVisuals({
  field,
  includeFieldLabel,
}: {
  field: ElicitationField;
  includeFieldLabel?: boolean;
}) {
  if (!("options" in field)) return null;
  const options = field.options.filter((option) => option.visual);
  if (!options.length) return null;
  return (
    <div role="group" aria-label={`Option previews for ${field.label}`} className="decision-visuals">
      {includeFieldLabel && <strong>{field.label}</strong>}
      {options.map((option) => (
        <DecisionVisual key={option.value} visual={option.visual} option={option.label} />
      ))}
    </div>
  );
}
