import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { RefName, RefPreview, previewReadsFile } from "./ref-chip.tsx";
import { RefFace } from "./ref-face.tsx";
import "./anchor-review.css";

type ReviewProps = { refs: string[]; name: string; change: (refs: string[]) => void };

// Keep the exact target visible immediately, but skip reads while stepping through the list.
function Selection({ value }: { value: string }) {
  const region = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (previewReadsFile(value)) return;
    const timer = setTimeout(() => setReady(true), 120);
    return () => clearTimeout(timer);
  }, [value]);
  return (
    <div ref={region} className="anchor-review-preview" tabIndex={0} role="region" aria-label="Reference preview">
      <code dir="ltr">{value}</code>
      {ready ? (
        <RefPreview value={value} />
      ) : (
        previewReadsFile(value) && (
          <>
            <p className="ref-detail">Preview reads the entire current file or task brief.</p>
            <button
              type="button"
              className="btn"
              onClick={() => {
                region.current!.focus();
                setReady(true);
              }}
            >
              Load preview
            </button>
          </>
        )
      )}
    </div>
  );
}

function ReviewDialog({ refs, name, change, close }: ReviewProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const title = useId();
  const [selected, select] = useState(refs[0]!);
  const index = Math.max(0, refs.indexOf(selected));
  const value = refs[index]!;
  const last = refs.length - 1;
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  useLayoutEffect(() => {
    list.current!.children[index]?.scrollIntoView({ block: "nearest" });
  }, [value, index]);

  function move(offset: number) {
    const next = refs.slice();
    next.splice(index, 1);
    next.splice(index + offset, 0, value);
    change(next);
  }
  function remove() {
    if (last === 0) dialog.current!.close();
    else select(refs[index === last ? index - 1 : index + 1]!);
    change(refs.filter((_, i) => i !== index));
  }
  function step(key: string) {
    if (key === "ArrowUp") return Math.max(0, index - 1);
    if (key === "ArrowDown") return Math.min(last, index + 1);
    if (key === "Home") return 0;
    if (key === "End") return last;
    return null;
  }
  return (
    <dialog
      className="anchor-review"
      aria-labelledby={title}
      ref={dialog}
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2 id={title}>
          References for <bdi>{name}</bdi>
        </h2>
        <span role="status">
          {index + 1} of {refs.length}
        </span>
      </header>
      <div className="anchor-review-body">
        <div
          className="anchor-review-list"
          role="toolbar"
          aria-orientation="vertical"
          aria-label="Send order"
          ref={list}
          onKeyDown={(event) => {
            const i = step(event.key);
            if (i === null) return;
            event.preventDefault();
            select(refs[i]!);
            (list.current!.children[i] as HTMLButtonElement).focus();
          }}
        >
          {refs.map((ref, i) => (
            <button
              key={ref}
              type="button"
              title={ref}
              aria-current={index === i}
              tabIndex={index === i ? 0 : -1}
              onClick={() => select(ref)}
            >
              <span>{i + 1}</span>
              <RefFace value={ref}>
                <RefName value={ref} />
              </RefFace>
            </button>
          ))}
        </div>
        <Selection key={value} value={value} />
      </div>
      <footer>
        <button type="button" className="btn" disabled={index === 0} onClick={() => move(-1)}>
          Move up
        </button>
        <button type="button" className="btn" disabled={index === last} onClick={() => move(1)}>
          Move down
        </button>
        <button type="button" className="btn" onClick={remove}>
          Remove
        </button>
        <button type="button" className="btn primary" onClick={() => dialog.current!.close()}>
          Done
        </button>
      </footer>
    </dialog>
  );
}

export function AnchorReview(props: ReviewProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="anchor-review-trigger btn small"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Review {props.refs.length} · <bdi>{props.name}</bdi>
      </button>
      {open && <ReviewDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}
