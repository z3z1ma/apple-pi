import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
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

const Annotate = createContext<((target: Annotation) => void) | null>(null);
export const useAnnotation = () => useContext(Annotate);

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
  const [target, setTarget] = useState<Annotation | null>(null);
  const [refused, setRefused] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => setTarget(null), [context]);
  useEffect(() => {
    setRefused(false);
    if (target) dialog.current?.showModal();
    else dialog.current?.close();
  }, [target]);
  return (
    <Annotate.Provider value={live ? setTarget : null}>
      {children}
      <dialog
        ref={dialog}
        className="annotation-dialog"
        aria-label="Comment on evidence"
        onClose={() => setTarget(null)}
      >
        {target && (
          <>
            <p className="fact-line annotation-ref">{target.reference}</p>
            {target.quote && <blockquote>{target.quote}</blockquote>}
            <Editor
              label={target.label}
              initial=""
              onCancel={() => setTarget(null)}
              onSave={(text) => {
                if (onSave(annotationText(target, text), target.reference)) setTarget(null);
                else setRefused(true);
              }}
            />
            <p className="fact-line">Adds to your draft. Nothing is sent.</p>
            {refused && (
              <p role="alert">The composer cannot take this comment yet. Try saving again when it is ready.</p>
            )}
          </>
        )}
      </dialog>
    </Annotate.Provider>
  );
}

export function AnnotationButton({
  reference,
  label,
  quote,
  onOpen,
  buttonText = "Comment",
}: Annotation & { onOpen?: () => void; buttonText?: string }) {
  const annotate = useAnnotation();
  return (
    annotate && (
      <button
        type="button"
        className="btn small annotation-button"
        onClick={() => {
          onOpen?.();
          annotate({ reference, label, ...(quote === undefined ? {} : { quote }) });
        }}
      >
        {buttonText}
      </button>
    )
  );
}

// Pixel coordinates are relative to the displayed image, independent of fit and zoom.
function useRegion(initialRegion?: Region) {
  const [region, setRegion] = useState<Region | null>(initialRegion ?? null);
  const [size, setSize] = useState<Point>([0, 0]);
  const start = useRef<Point | null>(null);
  const point = (event: PointerEvent<HTMLImageElement>) => {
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
  };
  const clear = () => {
    start.current = null;
    setRegion(null);
  };
  const update = (event: PointerEvent<HTMLImageElement>) =>
    start.current && setRegion(regionBetween(start.current, point(event)));
  const handlers = {
    onLoad: (e: React.SyntheticEvent<HTMLImageElement>) =>
      setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight]),
    onPointerDown: (e: PointerEvent<HTMLImageElement>) => {
      if (e.button !== 0 || !size[0]) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current = point(e);
      setRegion(null);
    },
    onPointerMove: update,
    onPointerUp: (e: PointerEvent<HTMLImageElement>) => {
      update(e);
      start.current = null;
    },
    onPointerCancel: clear,
  };
  return { region, size, clear, handlers };
}

function RegionMark({ region, size }: { region: Region | null; size: Point }) {
  if (!region || !size[0] || !size[1]) return null;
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

export function AnnotatedImage({
  src,
  alt,
  reference,
  initialRegion,
  onDone,
}: {
  src: string;
  alt: string;
  reference: string;
  initialRegion?: Region;
  onDone?: () => void;
}) {
  const { pick } = useContext(Workspace);
  const { region, size, clear, handlers } = useRegion(initialRegion);
  const ref = regionReference(reference, region);
  const label = regionLabel(alt, region);
  return (
    <div className="annotated-image">
      <div className="annotation-image-stage">
        <img src={src} alt={alt} draggable={false} {...handlers} />
        <RegionMark region={region} size={size} />
      </div>
      <div className="row annotation-image-actions">
        <span className="fact-line">{ref !== reference ? label : "Drag to select a region"}</span>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            pick(ref);
            onDone?.();
          }}
        >
          Attach
        </button>
        <AnnotationButton reference={ref} label={label} {...(onDone ? { onOpen: onDone } : {})} />
        {region && (
          <button type="button" className="link" onClick={clear}>
            Clear region
          </button>
        )}
      </div>
    </div>
  );
}
