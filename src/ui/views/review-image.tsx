// Images as evidence: one in a frame the human fits, zooms and picks regions on, or two compared.
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { taskFileImage } from "../api.ts";
import { KEYS } from "../keys.tsx";
import { keyTitle } from "./common.tsx";
import { TaskImage } from "./evidence.tsx";
import { TabPictureSize } from "./layout.tsx";
import { fileName } from "./file-facts.ts";
import { useView, useViewFile, within } from "./host.tsx";
import {
  Hanging,
  keyOf,
  PickActions,
  ReviewSwitch,
  sentAt,
  useFocus,
  useReview,
  wordsOf,
  type Writing,
} from "./review-lines.tsx";

type Rect = [number, number, number, number];
const rectOf = (fragment: string) => {
  const m = /^rect=(\d+),(\d+),(\d+),(\d+)$/.exec(fragment);
  return m ? (m.slice(1).map(Number) as Rect) : null;
};
const ZOOMS = ["fit", 1, 2] as const;

type Zoom = (typeof ZOOMS)[number];
function pictureScale(zoom: Zoom, frame: [number, number], size: [number, number] | null) {
  if (!size) return 1;
  return zoom === "fit" ? Math.min(frame[0] / size[0], frame[1] / size[1]) : zoom;
}
function ZoomSwitch({ zoom, setZoom }: { zoom: Zoom; setZoom: (zoom: Zoom) => void }) {
  return (
    <ReviewSwitch
      label="Zoom"
      title={keyTitle(KEYS.view.zoom)}
      options={ZOOMS.map((z) => (z === "fit" ? "Fit" : `${z * 100}%`))}
      index={ZOOMS.indexOf(zoom)}
      choose={(i) => setZoom(ZOOMS[i]!)}
    />
  );
}

const icons = {
  larger: "M4 10V4h16v6M4 14v6h16v-6M12 7v10M8 11l4-4 4 4m-8 2 4 4 4-4",
  smaller: "M4 9h16v6H4zM12 1v6m-3-3 3 3 3-3M12 23v-6m-3 3 3-3 3 3",
  expand: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  close: "M6 6l12 12M6 18 18 6",
};
function PictureButton({ icon, label, action }: { icon: keyof typeof icons; label: string; action: () => void }) {
  return (
    <button type="button" className="rv-picture-button" aria-label={label} title={label} onClick={action}>
      <svg
        aria-hidden="true"
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d={icons[icon]} />
      </svg>
    </button>
  );
}

// Reuse the authenticated blob without moving the review frame, its selection or the page's scroll position.
function Expanded({ image, close }: { image: HTMLImageElement; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState<Zoom>("fit");
  useLayoutEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="rv-expanded"
      aria-label={image.alt}
      onClose={close}
      onKeyDown={(e) => {
        e.stopPropagation();
        const next = { f: "fit", "1": 1, "2": 2 } as const;
        const key = keyOf(e);
        if (key === "f" || key === "1" || key === "2") setZoom(next[key]);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
    >
      <div className="rv-bar">
        <span className="rv-src" title={image.alt}>
          {fileName(image.alt)}
        </span>
        <span className="rv-tools">
          <ZoomSwitch zoom={zoom} setZoom={setZoom} />
          <PictureButton icon="close" label="Close image" action={() => dialog.current?.close()} />
        </span>
      </div>
      <div className="rv-inspect" tabIndex={0}>
        <img
          src={image.src}
          alt={image.alt}
          style={
            zoom === "fit"
              ? { width: "100%", height: "100%", objectFit: "contain" }
              : { width: image.naturalWidth * zoom, height: image.naturalHeight * zoom }
          }
        />
      </div>
    </dialog>
  );
}

type PictureProps = { path: string; caption?: string };

export function Picture(props: PictureProps) {
  const abs = within(useView().dir, props.path);
  return <WatchedPicture key={abs} {...props} abs={abs} />;
}

// Hold the displayed revision while the human writes. Saving still cites those pixels;
// once the editor closes a new revision gets a fresh region, drag and expanded state.
function WatchedPicture(props: PictureProps & { abs: string }) {
  const file = useViewFile(props.abs);
  const [held, hold] = useState<string | null>(null);
  const revision = held ?? (file?.ok ? file.revision : null);
  if (!revision && !file) return <p>Reading image…</p>;
  if (!revision) return <p className="view-error">{file && !file.ok ? file.text : "Missing image revision."}</p>;
  return (
    <PictureRevision key={revision} {...props} revision={revision} changed={revision !== file?.revision} hold={hold} />
  );
}

function PictureRevision({
  path,
  caption,
  abs,
  revision,
  changed,
  hold,
}: PictureProps & { abs: string; revision: string; changed: boolean; hold: (revision: string | null) => void }) {
  const { dir, attach } = useView();
  const [url, setUrl] = useState<string | null>(null);
  // The file may change between the watch read and the image request. Never attribute
  // a region to the watched revision unless that response actually supplied its bytes.
  useEffect(() => {
    let cancelled = false;
    let current: string | undefined;
    taskFileImage(abs).then(
      (image) => {
        if (cancelled || image?.revision !== revision) {
          if (image) URL.revokeObjectURL(image.url);
          if (!cancelled) setUrl("");
          return;
        }
        current = image.url;
        setUrl(current);
      },
      () => !cancelled && setUrl(""),
    );
    return () => {
      cancelled = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [abs, revision]);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const localSize = useState(false);
  const [large, setLarge] = useContext(TabPictureSize) ?? localSize;
  const [expanded, expand] = useState<HTMLImageElement | null>(null);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [frame, setFrame] = useState<[number, number]>([0, 0]);
  const [picked, setPicked] = useState<Rect | null>(null);
  const [start, setStart] = useState<[number, number] | null>(null);
  const [writing, edit] = useState<Writing>(null);
  const setWriting = (next: Writing) => {
    hold(next ? revision : null);
    edit(next);
  };
  const { review, drafts, sent, save, remove } = useReview(dir);
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(
      () => stage.current && setFrame([stage.current.clientWidth, stage.current.clientHeight]),
    );
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);
  const prefix = `file:${abs}@${revision}#`;
  useFocus(review, abs, (c) => {
    if (!c.ref.startsWith(prefix) || writing) return;
    setPicked(rectOf(c.ref.slice(prefix.length)));
    root.current?.scrollIntoView({ block: "nearest" });
  });

  const region = (r: Rect) => `${r[2]}×${r[3]} at ${r[0]},${r[1]}`;
  const label = (r: Rect) => `${path.startsWith("/") ? fileName(path) : path} ${region(r)}`;
  const ref = size && picked && `${prefix}rect=${picked.join(",")}`;
  const mine = drafts.filter((c) => c.source === abs && c.ref.startsWith(prefix));
  const recorded = sentAt(sent, prefix).flatMap((s) => {
    const rect = rectOf(s.fragment);
    return rect ? [{ id: s.id, ref: s.ref, rect, words: wordsOf(s.body, label(rect)) }] : [];
  });
  const scale = pictureScale(zoom, frame, size);
  const point = (event: PointerEvent): [number, number] => {
    const box = layer.current!.getBoundingClientRect();
    const clamp = (value: number, max: number) => Math.round(Math.min(max, Math.max(0, value / scale)));
    return [clamp(event.clientX - box.left, size![0]), clamp(event.clientY - box.top, size![1])];
  };
  const drag = (a: [number, number], b: [number, number]): Rect => [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.abs(a[0] - b[0]),
    Math.abs(a[1] - b[1]),
  ];
  const place = (r: Rect): CSSProperties =>
    size
      ? {
          left: `${(r[0] / size[0]) * 100}%`,
          top: `${(r[1] / size[1]) * 100}%`,
          width: `${(r[2] / size[0]) * 100}%`,
          height: `${(r[3] / size[1]) * 100}%`,
        }
      : {};
  const comment = () => ref && !writing && setWriting({ text: "" });
  const onKey = (event: KeyboardEvent) => {
    const act = {
      c: comment,
      a: () => ref && attach(ref),
      f: () => setZoom("fit"),
      "1": () => setZoom(1),
      "2": () => setZoom(2),
      Escape: () => (writing ? setWriting(null) : setPicked(null)),
    }[keyOf(event)];
    if (!act) return;
    event.preventDefault();
    act();
  };
  const saveAt = (text: string) => {
    if (writing?.id) save({ ...mine.find((c) => c.id === writing.id)!, text });
    else if (picked && ref)
      save({ source: abs, scope: "", from: 0, to: 0, label: label(picked), ref, quote: [], text });
    setWriting(null);
    root.current?.focus();
  };
  const inspect = () => expand(layer.current!.querySelector("img"));
  const renderPick = () =>
    size &&
    picked &&
    !start && <PickActions label={region(picked)} onComment={comment} onAttach={() => ref && attach(ref)} />;
  const renderBar = () => (
    <figcaption className="rv-bar">
      <span className="rv-src" title={`${abs}\n${revision}`}>
        {caption && <span className="label">{caption}</span>} {fileName(path)}
      </span>
      {size && (
        <span className="rv-fact">
          {size[0]}×{size[1]} · {Math.round(scale * 100)}%
        </span>
      )}
      <span className="rv-tools">
        <ZoomSwitch zoom={zoom} setZoom={setZoom} />
        <span className="rv-resize">
          <PictureButton
            icon={large ? "smaller" : "larger"}
            label={large ? "Compact image" : "Larger image"}
            action={() => {
              setZoom("fit");
              setLarge(!large);
            }}
          />
        </span>
        <PictureButton icon="expand" label="Expand image" action={inspect} />
      </span>
    </figcaption>
  );
  const renderStage = () => (
    <div
      ref={stage}
      className="rv-stage"
      data-large={large || undefined}
      style={size ? ({ "--picture-aspect": size[0] / size[1] } as CSSProperties) : undefined}
    >
      <div
        ref={layer}
        className="rv-layer"
        style={size ? { width: size[0] * scale, height: size[1] * scale } : undefined}
        onPointerDown={(e) => {
          if (writing || !size || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const at = point(e);
          setStart(at);
          setPicked(null);
        }}
        onPointerMove={(e) => start && setPicked(drag(start, point(e)))}
        onPointerCancel={() => {
          setStart(null);
          setPicked(null);
        }}
        onPointerUp={(event) => {
          if (!start) return;
          const end = point(event);
          setStart(null);
          if (Math.hypot(end[0] - start[0], end[1] - start[1]) * scale < 3) {
            setPicked(null);
            inspect();
          } else {
            const rect = drag(start, end);
            setPicked(rect[2] && rect[3] ? rect : null);
          }
        }}
      >
        {url && (
          <img
            src={url}
            alt={abs}
            draggable={false}
            onLoad={({ currentTarget: img }) => setSize([img.naturalWidth, img.naturalHeight])}
            onError={() => setUrl("")}
          />
        )}
        {recorded.map((s, i) => (
          <span key={`s${i}`} className="rv-region sent" style={place(s.rect)}>
            <i>m{s.id}</i>
          </span>
        ))}
        {mine.map((c, i) => {
          const r = rectOf(c.ref.slice(prefix.length));
          return (
            r && (
              <span key={c.id} className="rv-region draft" style={place(r)}>
                <i>{i + 1}</i>
              </span>
            )
          );
        })}
        {picked && picked[2] > 0 && <span className="rv-region picked" style={place(picked)} />}
      </div>
    </div>
  );
  return (
    <figure
      ref={root}
      className="rv-image"
      tabIndex={0}
      data-keys
      onKeyDown={onKey}
      aria-label={`${path}: click to expand or drag to pick a region`}
    >
      {renderBar()}
      {changed && <p role="status">Image changed. Finish your comment on the previous revision to refresh.</p>}
      {url === "" && <p className="view-error">Cannot load this revision of {path}.</p>}
      {renderStage()}
      {/* Never grow the toolbar above the image mid-drag: it moves the pixels under the pointer. */}
      {renderPick()}
      {expanded && <Expanded image={expanded} close={() => expand(null)} />}
      <Hanging
        notes={[]}
        sent={recorded}
        comments={mine}
        editing={writing ?? false}
        label={picked ? label(picked) : ""}
        onSave={saveAt}
        onCancel={() => (setWriting(null), root.current?.focus())}
        onEdit={(c) => (setPicked(rectOf(c.ref.slice(prefix.length))), setWriting({ id: c.id, text: c.text }))}
        onRemove={remove}
      />
    </figure>
  );
}

export function Compare({ before, after, layout }: { before: string; after: string; layout: "side" | "slider" }) {
  const { dir } = useView();
  const [mode, setMode] = useState(layout);
  const [at, setAt] = useState(50);
  const [left, setLeft] = useState(0);
  const [right, setRight] = useState(0);
  // Work across the actual image, not the letterbox. Differing aspects
  // share a centered canvas sized to the wider of the two photographs.
  const aspect = Math.max(left, right) || 1.6;
  return (
    <figure className="rv-compare">
      <figcaption className="rv-bar">
        <span className="rv-src" title={`${before} → ${after}`}>
          Compare
        </span>
        <span className="rv-tools">
          <ReviewSwitch
            label="Compare"
            options={[
              <>
                <span className="rv-horizontal">Side by side</span>
                <span className="rv-vertical">Stacked</span>
              </>,
              "Slider",
            ]}
            index={mode === "side" ? 0 : 1}
            choose={(i) => setMode(i === 0 ? "side" : "slider")}
          />
        </span>
      </figcaption>
      {mode === "side" ? (
        <div className="rv-compare-side">
          <Picture path={before} caption="before" />
          <Picture path={after} caption="after" />
        </div>
      ) : (
        <div className="rv-shot" style={{ "--aspect": aspect } as CSSProperties}>
          <div className="image-frame rv-slide" style={{ "--at": `${at}%` } as CSSProperties}>
            <TaskImage
              path={within(dir, before)}
              className="rv-under"
              onLoad={(img) => setLeft(img.naturalWidth / img.naturalHeight)}
            />
            <TaskImage
              path={within(dir, after)}
              className="rv-over"
              onLoad={(img) => setRight(img.naturalWidth / img.naturalHeight)}
            />
            <input
              type="range"
              min={0}
              max={100}
              value={at}
              aria-valuetext={`${at}% before, ${100 - at}% after`}
              aria-label="Before and after: drag or use arrow keys"
              onChange={(e) => setAt(Number(e.target.value))}
            />
          </div>
          <figcaption>
            <span>
              <span className="label">before</span> {fileName(before)}
            </span>
            <span>
              <span className="label">after</span> {fileName(after)}
            </span>
          </figcaption>
        </div>
      )}
    </figure>
  );
}
