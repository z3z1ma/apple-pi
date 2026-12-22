import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { RefName, RefPreview, previewReadsFile } from "./ref-chip.tsx";
import { RefFace } from "./ref-face.tsx";
import "./anchor-review.css";

type ReviewProps = { refs: string[]; name: string | undefined; change: (refs: string[]) => void };

// Keep the exact target visible immediately, but skip reads while stepping through the list.
function Selection({ value }: { value: string }) {
  const region = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const readsFile = previewReadsFile(value);
  useEffect(() => {
    if (readsFile) return;
    const timer = setTimeout(() => setReady(true), 120);
    return () => clearTimeout(timer);
  }, [readsFile, value]);
  return (
    <div ref={region} className="anchor-review-preview" tabIndex={0} role="region" aria-label="Reference preview">
      <div className="anchor-review-target">
        <strong>Exact reference</strong>
        <code dir="ltr">{value}</code>
      </div>
      {ready ? (
        <RefPreview value={value} />
      ) : (
        readsFile && (
          <>
            <p className="ref-detail">Loading a preview reads the entire current file or task brief.</p>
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

function step(key: string, index: number, last: number) {
  if (key === "ArrowUp" || key === "k") return Math.max(0, index - 1);
  if (key === "ArrowDown" || key === "j") return Math.min(last, index + 1);
  if (key === "Home") return 0;
  if (key === "End") return last;
  return null;
}

type Ordering = { index: number; last: number; move: (to: number) => void; remove: () => void };

function OrderControls({ index, last, move, remove }: Ordering) {
  return (
    <>
      {last > 0 && (
        <>
          <button
            aria-label="Move up"
            aria-keyshortcuts="Alt+ArrowUp"
            title="Move up (Alt+ArrowUp)"
            type="button"
            className="btn"
            disabled={index === 0}
            onClick={() => move(index - 1)}
          >
            <span aria-hidden="true">↑</span>
            <span className="anchor-move-label">Move up</span>
          </button>
          <button
            aria-label="Move down"
            aria-keyshortcuts="Alt+ArrowDown"
            title="Move down (Alt+ArrowDown)"
            type="button"
            className="btn"
            disabled={index === last}
            onClick={() => move(index + 1)}
          >
            <span aria-hidden="true">↓</span>
            <span className="anchor-move-label">Move down</span>
          </button>
        </>
      )}
      {last > 2 && (
        <label className="anchor-position">
          <span>Move to</span>
          <select
            aria-label="Move to position"
            title="Move to position"
            value={index}
            onChange={(e) => move(Number(e.currentTarget.value))}
          >
            {Array.from({ length: last + 1 }, (_, i) => (
              <option key={i} value={i}>
                #{i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        aria-keyshortcuts="Delete"
        title="Remove from this draft (Delete)"
        type="button"
        className="btn anchor-remove"
        onClick={remove}
      >
        Remove
      </button>
    </>
  );
}

function ReviewDialog({ refs, name, change, close }: ReviewProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const title = useId();
  const note = useId();
  const [selected, select] = useState(refs[0]!);
  const index = Math.max(0, refs.indexOf(selected));
  const value = refs[index]!;
  const last = refs.length - 1;
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  const restoreFocus = useRef(true);
  useLayoutEffect(() => {
    const current = list.current!.children[index] as HTMLButtonElement;
    if (restoreFocus.current) current.focus({ preventScroll: true });
    restoreFocus.current = false;
    current.scrollIntoView({ block: "nearest" });
  }, [value, index]);

  function move(to: number) {
    if (to < 0 || to > last || to === index) return;
    restoreFocus.current = true;
    const next = refs.slice();
    next.splice(index, 1);
    next.splice(to, 0, value);
    change(next);
  }
  function remove() {
    if (last === 0) dialog.current!.close();
    else {
      restoreFocus.current = true;
      select(refs[index === last ? index - 1 : index + 1]!);
    }
    change(refs.filter((_, i) => i !== index));
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (event.key === "Delete") {
      event.preventDefault();
      if (!event.repeat) remove();
      return;
    }
    const to = step(event.key, index, last);
    if (to === null) return;
    event.preventDefault();
    if (event.altKey) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") move(to);
    } else {
      select(refs[to]!);
      (list.current!.children[to] as HTMLButtonElement).focus();
    }
  }
  return (
    <dialog
      className="anchor-review"
      aria-labelledby={title}
      aria-describedby={note}
      ref={dialog}
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
      onDragOver={(event) => {
        event.stopPropagation();
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      }}
      onDrop={(event) => {
        // The surrounding composer accepts file drops. Review isn't an upload target.
        event.stopPropagation();
        event.preventDefault();
      }}
    >
      <header>
        <h2 id={title}>
          References
          {name && (
            <>
              {" "}
              for <bdi>{name}</bdi>
            </>
          )}
        </h2>
        <span role="status" aria-atomic="true">
          {index + 1} of {refs.length}
        </span>
        <p id={note}>
          Edits apply to this draft immediately. Done closes without sending.
          {!name && " Check recipients in the draft."}
        </p>
      </header>
      <div className="anchor-review-body">
        <div className="anchor-review-order">
          <strong>Send order</strong>
          <div
            className="anchor-review-list"
            role="toolbar"
            aria-orientation="vertical"
            aria-label="Send order"
            ref={list}
            onKeyDown={navigate}
          >
            {refs.map((ref, i) => (
              <button
                key={ref}
                type="button"
                title={ref}
                aria-current={index === i}
                tabIndex={index === i ? 0 : -1}
                onClick={(event) => {
                  select(ref);
                  event.currentTarget.focus({ preventScroll: true });
                }}
              >
                <span>{i + 1}</span>
                <RefFace value={ref}>
                  <RefName value={ref} />
                </RefFace>
              </button>
            ))}
          </div>
          {last > 0 && (
            <div className="anchor-review-keys">
              <span>↑ ↓ or j k to select</span>
              <span>Alt + ↑ ↓ to move</span>
              <span>Home / End to jump</span>
            </div>
          )}
        </div>
        <Selection key={value} value={value} />
      </div>
      <footer>
        <OrderControls index={index} last={last} move={move} remove={remove} />
        <button type="button" className="btn primary" onClick={() => dialog.current!.close()}>
          Done
        </button>
      </footer>
    </dialog>
  );
}

export function AnchorReview(props: ReviewProps) {
  const [open, setOpen] = useState(false);
  const [collapsed, collapse] = useState(false);
  const count = props.refs.length;
  const label = `Review ${count} reference${count === 1 ? "" : "s"}${props.name ? ` for ${props.name}` : ""}`;
  return (
    <>
      <button
        type="button"
        className="anchor-review-trigger btn small"
        aria-label={label}
        title={`${label} · Preview, reorder or remove`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-live="polite"
        aria-atomic="true"
        onClick={() => setOpen(true)}
      >
        Review <span>{count}</span>
      </button>
      {count > 2 && (
        <button
          type="button"
          className="btn small anchor-tray-toggle"
          aria-expanded={!collapsed}
          onClick={() => collapse(!collapsed)}
        >
          {collapsed ? "Show references" : "Hide references"}
        </button>
      )}
      {open && <ReviewDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}
