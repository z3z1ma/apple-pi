import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from "react";
import { paneGeneration, paneSlot } from "./pane.ts";
import { Copy } from "./controls.tsx";
import { RefFace } from "./ref-face.tsx";
import { Editor } from "./views/review-lines.tsx";
import {
  annotationText,
  imagePoint,
  regionBetween,
  regionReference,
  type Annotation,
  type Point,
  type Region,
} from "./annotation-model.ts";
import { Workspace } from "./views/host.tsx";
import "./annotations.css";

// The preview only uses the image already on screen. It never travels with the draft.
type ImagePreview = { src: string; alt: string; region: Region | null; size: Point };
type Target = Annotation & { preview?: ImagePreview };
const Annotate = createContext<((target: Target) => void) | null>(null);
export const useAnnotation = () => useContext(Annotate);

function fits([x, y, w, h]: Region, [width, height]: Point) {
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height;
}

function ImageExcerpt({ src, alt, region, size }: ImagePreview) {
  // Use the same natural-pixel coordinates as the reference, even for a tiny pick on a large image.
  if (!region || !fits(region, size)) return <img className="annotation-excerpt" src={src} alt={alt} />;
  return (
    <svg
      className="annotation-excerpt"
      viewBox={region.join(" ")}
      style={{ width: `min(100%, calc(var(--excerpt-height) * ${region[2] / region[3]}))` }}
      role="img"
      aria-label={regionLabel(alt, region)}
    >
      <image href={src} width={size[0]} height={size[1]} />
    </svg>
  );
}

function Source({ target }: { target: Target }) {
  return (
    <div className="annotation-source" tabIndex={0} role="region" aria-label="Comment source">
      <header>
        <h2>Comment</h2>
        <span className="ref-heading">
          <RefFace value={target.reference}>{target.label}</RefFace>
        </span>
      </header>
      <div className="annotation-reference">
        <code className="annotation-ref" dir="ltr">
          {target.reference}
        </code>
        <Copy value={target.reference} label="Copy reference" />
      </div>
      {target.quote && <blockquote>{target.quote}</blockquote>}
      {target.preview && <ImageExcerpt {...target.preview} />}
    </div>
  );
}

// The host, not the evidence surface, owns the editor. A pointer selection can disappear, or an image dialog close,
// without losing the exact target that was captured when the human chose Comment.
export function AnnotationProvider({
  children,
  context,
  onSave,
  live,
}: {
  children: ReactNode;
  context: string;
  onSave: (text: string, reference: string) => boolean | undefined;
  live: boolean;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const paused = useRef(new Map<string, string>());
  const generation = paneGeneration();
  const key = target && JSON.stringify([paneSlot(), context, target.reference, target.label, target.quote]);
  const [refused, setRefused] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => setTarget(null), [context]);
  // Do not re-open an editor or offer its action on a sibling. Keep only the
  // words, in this document, for an explicit Comment on the same evidence.
  useLayoutEffect(() => {
    if (!key) return;
    const pause = () => {
      const text = dialog.current?.querySelector("textarea")?.value;
      if (text) paused.current.set(key, text);
      setTarget(null);
    };
    paused.current.delete(key);
    addEventListener("paneactivate", pause);
    return () => removeEventListener("paneactivate", pause);
  }, [key]);
  useEffect(() => {
    setRefused(false);
    if (target) {
      dialog.current?.showModal();
      dialog.current?.querySelector("textarea")?.focus();
    } else dialog.current?.close();
  }, [target]);
  return (
    <Annotate.Provider value={live ? setTarget : null}>
      {children}
      <dialog
        key={generation}
        ref={dialog}
        className="annotation-dialog"
        aria-label="Comment on evidence"
        onClose={() => setTarget(null)}
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing) event.stopPropagation();
        }}
      >
        {target && (
          <>
            <Source target={target} />
            <Editor
              label={target.label}
              initial={(key && paused.current.get(key)) || ""}
              saveLabel="Add to draft"
              onCancel={() => setTarget(null)}
              onSave={(text) => {
                if (generation !== paneGeneration()) return;
                if (onSave(annotationText(target, text), target.reference)) setTarget(null);
                else setRefused(true);
              }}
            />
            {refused && <p role="alert">Could not add comment to draft.</p>}
          </>
        )}
      </dialog>
    </Annotate.Provider>
  );
}

export function AnnotationButton({
  onOpen,
  buttonText = "Comment",
  ...target
}: Target & { onOpen?: () => void; buttonText?: string }) {
  const annotate = useAnnotation();
  return (
    annotate && (
      <button
        type="button"
        className="btn small annotation-button"
        aria-haspopup="dialog"
        onClick={() => {
          onOpen?.();
          annotate(target);
        }}
      >
        {buttonText}
      </button>
    )
  );
}

function point(event: PointerEvent<HTMLImageElement>) {
  const img = event.currentTarget;
  const box = img.getBoundingClientRect();
  return imagePoint(
    event.clientX - box.left,
    event.clientY - box.top,
    box.width,
    box.height,
    img.naturalWidth,
    img.naturalHeight,
  );
}

// Keep the cited or committed pick intact until the drag has two distinct corners.
function useRegion(initialRegion?: Region) {
  const [region, setRegion] = useState<Region | null>(initialRegion ?? null);
  const [size, setSize] = useState<Point>([0, 0]);
  const [drag, setDrag] = useState<Region | null>(null);
  const start = useRef<{ id: number; at: Point } | null>(null);
  const cancel = (event: PointerEvent<HTMLImageElement>) => {
    if (start.current?.id !== event.pointerId) return;
    start.current = null;
    setDrag(null);
  };
  const handlers = {
    onLoad: (e: React.SyntheticEvent<HTMLImageElement>) =>
      setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight]),
    onPointerDown: (e: PointerEvent<HTMLImageElement>) => {
      if (e.button !== 0 || !size[0] || start.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current = { id: e.pointerId, at: point(e) };
    },
    onPointerMove: (e: PointerEvent<HTMLImageElement>) => {
      if (start.current?.id === e.pointerId) setDrag(regionBetween(start.current.at, point(e)));
    },
    onPointerUp: (e: PointerEvent<HTMLImageElement>) => {
      if (start.current?.id !== e.pointerId) return;
      const next = regionBetween(start.current.at, point(e));
      if (fits(next, size)) setRegion(next);
      cancel(e);
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
  };
  return { region, setRegion, size, marked: drag ?? region, handlers };
}

function RegionMark({ region, size }: { region: Region | null; size: Point }) {
  if (!region || !fits(region, size)) return null;
  return (
    <span
      className="rv-region picked"
      style={{
        left: `${(region[0] / size[0]) * 100}%`,
        top: `${(region[1] / size[1]) * 100}%`,
        width: `${(region[2] / size[0]) * 100}%`,
        height: `${(region[3] / size[1]) * 100}%`,
      }}
    />
  );
}

function regionLabel(alt: string, region: Region | null) {
  return region && region[2] && region[3] ? `${alt} · ${region[2]}×${region[3]} at ${region[0]},${region[1]}` : alt;
}

function Coordinates({
  value,
  size,
  change,
  finish,
}: {
  value: Region;
  size: Point;
  change: (next: Region) => void;
  finish: (next?: Region) => void;
}) {
  const limits = [size[0] - 1, size[1] - 1, size[0] - value[0], size[1] - value[1]];
  return (
    <form
      className="annotation-coordinates"
      aria-label="Region in pixels"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (fits(value, size)) finish(value);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape") return;
        event.preventDefault();
        finish();
      }}
    >
      {value.map((n, i) => (
        <label key={i}>
          {["Left", "Top", "Width", "Height"][i]}
          <input
            type="number"
            required
            autoFocus={i === 0}
            min={i < 2 ? 0 : 1}
            max={Number.isFinite(limits[i]) ? limits[i] : undefined}
            value={Number.isNaN(n) ? "" : n}
            onChange={(event) => {
              const next: Region = [...value];
              next[i] = event.currentTarget.valueAsNumber;
              change(next);
            }}
          />
        </label>
      ))}
      <button className="btn small" type="button" onClick={() => finish()}>
        Cancel
      </button>
      <button className="btn small primary" type="submit">
        Set region
      </button>
    </form>
  );
}

type ImageProps = {
  src: string;
  alt: string;
  reference: string;
  initialRegion?: Region;
  onDone?: () => void;
};

export function AnnotatedImage(props: ImageProps) {
  // Following another citation on the same image must replace the pick. Parent renders often
  // reconstruct the coordinate tuple, so compare the canonical reference, not array identity.
  return <ImageSelection key={regionReference(props.reference, props.initialRegion ?? null)} {...props} />;
}

function ImageCommit({ target, onDone }: { target: Target; onDone: ImageProps["onDone"] }) {
  const { pick } = useContext(Workspace);
  const [refused, setRefused] = useState(false);
  const attach = () => {
    // A busy composer can refuse a pick. Keep the image and exact region available for retry.
    const failed = pick(target.reference) === false;
    setRefused(failed);
    if (!failed) onDone?.();
  };
  return (
    <div className="annotation-commit">
      {refused && <span role="alert">Could not attach to draft.</span>}
      <button type="button" className="btn small" onClick={attach}>
        Attach
      </button>
      <AnnotationButton {...target} {...(onDone ? { onOpen: onDone } : {})} />
    </div>
  );
}

function ImageSelection({ src, alt, reference, initialRegion, onDone }: ImageProps) {
  const { region, setRegion, size, marked, handlers } = useRegion(initialRegion);
  const [editing, setEditing] = useState<Region | null>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const ref = regionReference(reference, region);
  const label = regionLabel(alt, region);
  const choose = (next: Region | null) => {
    setRegion(next);
    edit.current?.focus();
  };
  const finish = (next?: Region) => {
    if (next) setRegion(next);
    setEditing(null);
    requestAnimationFrame(() => edit.current?.focus());
  };
  return (
    <div className="annotated-image" role="group" aria-label={label}>
      <div className="annotation-image-stage">
        <img
          src={src}
          alt={alt}
          draggable={false}
          {...handlers}
          onPointerDown={editing ? undefined : handlers.onPointerDown}
        />
        <RegionMark region={editing ?? marked} size={size} />
      </div>
      {editing ? (
        <Coordinates value={editing} size={size} change={setEditing} finish={finish} />
      ) : (
        <div className="row annotation-image-actions">
          <button
            type="button"
            ref={edit}
            className="annotation-geometry"
            disabled={!size[0]}
            title="Set region in pixels"
            onClick={() => setEditing(region ?? [0, 0, ...size])}
          >
            {region ? `${region[2]} × ${region[3]} at ${region[0]}, ${region[1]}` : "Set region"}
          </button>
          {!region && <span className="annotation-hint">Drag to select a region</span>}
          {region && (
            <button type="button" className="link" onClick={() => choose(null)}>
              Clear region
            </button>
          )}
          {initialRegion && ref !== regionReference(reference, initialRegion) && (
            <button type="button" className="link" onClick={() => choose(initialRegion)}>
              Restore cited region
            </button>
          )}
          <ImageCommit
            key={ref}
            target={{ reference: ref, label, preview: { src, alt, region, size } }}
            onDone={onDone}
          />
        </div>
      )}
    </div>
  );
}
