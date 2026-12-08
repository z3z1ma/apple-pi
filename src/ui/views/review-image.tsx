// Images as evidence: one in a fixed frame the human fits, zooms and picks regions on, or two compared.
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { KEYS } from "../keys.tsx";
import { keyTitle } from "./common.tsx";
import { TaskImage } from "./evidence.tsx";
import { fileName } from "./file-facts.ts";
import { useView, useViewFile, within } from "./host.tsx";
import { Hanging, keyOf, PickActions, sentAt, useFocus, useReview, wordsOf, type Writing } from "./review-lines.tsx";

type Rect = [number, number, number, number];
const rectOf = (fragment: string) => {
  const m = /^rect=(\d+),(\d+),(\d+),(\d+)$/.exec(fragment);
  return m ? (m.slice(1).map(Number) as Rect) : null;
};
const ZOOMS = ["fit", 1, 2] as const;

export function Picture({ path, caption }: { path: string; caption?: string }) {
  const { dir, attach } = useView();
  const abs = within(dir, path);
  const file = useViewFile(abs);
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>("fit");
  const [size, setSize] = useState<[number, number] | null>(null);
  const [frame, setFrame] = useState<[number, number]>([0, 0]);
  const [picked, setPicked] = useState<Rect | null>(null);
  const [start, setStart] = useState<[number, number] | null>(null);
  const [writing, setWriting] = useState<Writing>(null);
  const { drafts, sent, save, remove } = useReview(dir);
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
  useFocus(dir, abs, (c) => {
    setPicked(rectOf(c.ref.slice(c.ref.indexOf("#") + 1)));
    root.current?.scrollIntoView({ block: "nearest" });
  });
  if (file && !file.ok) return <p className="view-error">{file.text}</p>;

  const prefix = file ? `file:${abs}@${file.revision}#` : "";
  const label = (r: Rect) => `${path.startsWith("/") ? fileName(path) : path} ${r[2]}×${r[3]} at ${r[0]},${r[1]}`;
  const ref = picked && `${prefix}rect=${picked.join(",")}`;
  const mine = drafts.filter((c) => c.source === abs);
  const recorded = file
    ? sentAt(sent, prefix).flatMap((s) => {
        const rect = rectOf(s.fragment);
        return rect ? [{ id: s.id, ref: s.ref, rect, words: wordsOf(s.body, label(rect)) }] : [];
      })
    : [];
  const scale = size ? (zoom === "fit" ? Math.min(frame[0] / size[0], frame[1] / size[1]) : zoom) : 1;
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
  const comment = () => picked && setWriting({ text: "" });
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
  return (
    <figure
      ref={root}
      className="rv-image"
      tabIndex={0}
      data-keys
      onKeyDown={onKey}
      aria-label={`${path}: drag to pick a region`}
    >
      <figcaption className="rv-bar">
        <span className="rv-src" title={file ? `${abs}\n${file.revision}` : abs}>
          {caption && <span className="label">{caption}</span>} {fileName(path)}
        </span>
        {size && (
          <span className="rv-fact">
            {size[0]}×{size[1]} · {Math.round(scale * 100)}%
          </span>
        )}
        {picked && <PickActions label={label(picked)} onComment={comment} onAttach={() => ref && attach(ref)} />}
        <span className="rv-tools">
          <span className="rv-switch" role="radiogroup" aria-label="Zoom" title={keyTitle(KEYS.view.zoom)}>
            {ZOOMS.map((z) => (
              <button key={z} role="radio" aria-checked={zoom === z} onClick={() => setZoom(z)}>
                {z === "fit" ? "Fit" : `${z * 100}%`}
              </button>
            ))}
          </span>
        </span>
      </figcaption>
      <div ref={stage} className="rv-stage">
        <div
          ref={layer}
          className="rv-layer"
          style={size ? { width: size[0] * scale, height: size[1] * scale } : undefined}
          onPointerDown={(e) => {
            if (!size || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const at = point(e);
            setStart(at);
            setPicked([...at, 0, 0]);
            setWriting(null);
          }}
          onPointerMove={(e) => start && setPicked(drag(start, point(e)))}
          onPointerUp={() => {
            setStart(null);
            if (picked && (!picked[2] || !picked[3])) setPicked(null);
          }}
        >
          {file && (
            <TaskImage
              key={file.revision}
              path={abs}
              onLoad={(img) => setSize([img.naturalWidth, img.naturalHeight])}
            />
          )}
          {recorded.map((s, i) => (
            <span key={`s${i}`} className="rv-region sent" style={place(s.rect)}>
              <i>m{s.id}</i>
            </span>
          ))}
          {mine.map((c, i) => {
            const r = rectOf(c.ref.slice(c.ref.indexOf("#") + 1));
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
      <Hanging
        notes={[]}
        sent={recorded}
        comments={mine}
        editing={writing ?? false}
        label={picked ? label(picked) : ""}
        onSave={saveAt}
        onCancel={() => (setWriting(null), root.current?.focus())}
        onEdit={(c) => (setPicked(rectOf(c.ref.slice(c.ref.indexOf("#") + 1))), setWriting({ id: c.id, text: c.text }))}
        onRemove={remove}
      />
    </figure>
  );
}

export function Compare({ before, after, layout }: { before: string; after: string; layout: "side" | "slider" }) {
  const { dir } = useView();
  const [mode, setMode] = useState(layout);
  const [at, setAt] = useState(50);
  return (
    <figure className="rv-compare">
      <figcaption className="rv-bar">
        <span className="rv-src">
          {fileName(before)} → {fileName(after)}
        </span>
        <span className="rv-tools">
          <span className="rv-switch" role="radiogroup" aria-label="Compare">
            <button role="radio" aria-checked={mode === "side"} onClick={() => setMode("side")}>
              Side by side
            </button>
            <button role="radio" aria-checked={mode === "slider"} onClick={() => setMode("slider")}>
              Slider
            </button>
          </span>
        </span>
      </figcaption>
      {mode === "side" ? (
        <div className="rv-compare-side">
          <Picture path={before} caption="before" />
          <Picture path={after} caption="after" />
        </div>
      ) : (
        <div className="rv-shot">
          <div className="image-frame rv-slide" style={{ "--at": `${at}%` } as CSSProperties}>
            <TaskImage path={within(dir, before)} className="rv-under" />
            <TaskImage path={within(dir, after)} className="rv-over" />
            <input
              type="range"
              min={0}
              max={100}
              value={at}
              aria-label="Before and after: drag or use arrow keys"
              onChange={(e) => setAt(Number(e.target.value))}
            />
          </div>
          <figcaption>
            <span className="label">before</span> {fileName(before)} <span className="label">after</span>{" "}
            {fileName(after)}
          </figcaption>
        </div>
      )}
    </figure>
  );
}
