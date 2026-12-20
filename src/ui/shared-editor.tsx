import { useLayoutEffect, useReducer, useRef, useState } from "react";
import { draftLimit, EditBuffer, type EditSnapshot, type EditUpdate, type Selection } from "../core/shared-edit.ts";
import "./shared-editor.css";

type Peer = { name: string; color: string };
type Props = {
  client: string;
  generation: string;
  snapshot: EditSnapshot;
  peers: Record<string, Peer>;
  readOnly: boolean;
  update: (update: EditUpdate) => Promise<EditSnapshot>;
  onDirty: (dirty: boolean) => void;
};

function selection(area: HTMLTextAreaElement): Selection {
  const { selectionStart: a, selectionEnd: b } = area;
  return area.selectionDirection === "backward" ? { anchor: b, head: a } : { anchor: a, head: b };
}
function replace(area: HTMLTextAreaElement, text: string, { anchor, head }: Selection) {
  const scroll = area.scrollTop;
  area.value = text;
  area.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), anchor > head ? "backward" : "forward");
  area.scrollTop = scroll;
}

// Measure the same wrapped text without inserting markers, which would change
// wrapping and shaping. A final zero-width space gives empty lines a caret box.
function paint(
  area: HTMLTextAreaElement,
  mirror: HTMLDivElement,
  overlay: HTMLDivElement,
  doc: Draft,
  peers: Props["peers"],
) {
  overlay.replaceChildren();
  const entries = Object.entries(doc.snapshot.selections).filter(([key]) => peers[key] && key !== doc.client);
  if (!entries.length) return;
  mirror.style.width = `${area.clientWidth}px`;
  mirror.textContent = area.value + "\u200b";
  const text = mirror.firstChild!;
  const origin = mirror.getBoundingClientRect();
  const range = document.createRange();
  const fragment = document.createDocumentFragment();
  for (const [key, cursor] of entries) {
    const { anchor, head } = doc.buffer.project(cursor);
    if (Math.max(anchor, head) > area.value.length) continue;
    range.setStart(text, Math.min(anchor, head));
    range.setEnd(text, Math.max(anchor, head));
    const peer = peers[key]!;
    if (anchor !== head) {
      for (const rect of range.getClientRects()) mark(rect, peer, false);
    }
    range.collapse(head <= anchor);
    const box = range.getClientRects()[0];
    if (box) mark(box, peer, true);
  }
  overlay.append(fragment);
  function mark(rect: DOMRect, peer: Peer, caret: boolean) {
    const top = rect.top - origin.top - area.scrollTop;
    if (top + rect.height < 0 || top > area.clientHeight) return;
    const bar = document.createElement("span");
    bar.className = caret ? "shared-caret" : "shared-selection";
    const left = rect.left - origin.left - area.scrollLeft;
    Object.assign(bar.style, {
      left: `${left}px`,
      top: `${top}px`,
      height: `${rect.height}px`,
      width: `${caret ? 2 : rect.width}px`,
      backgroundColor: peer.color,
    });
    if (caret) {
      const label = document.createElement("b");
      label.textContent = peer.name;
      if (left > area.clientWidth / 2) label.style.right = "0";
      if (top < 16) label.style.top = "100%";
      bar.append(label);
    }
    fragment.append(bar);
  }
}

class Draft {
  generation: string;
  client: string;
  snapshot: EditSnapshot;
  buffer: EditBuffer;
  sending = false;
  composing = false;
  error = "";
  lastCursor = "null";
  response?: EditSnapshot | undefined;
  constructor(props: Props) {
    this.generation = props.generation;
    this.client = props.client;
    this.snapshot = props.snapshot;
    this.buffer = new EditBuffer(props.snapshot);
  }
  receive(area: HTMLTextAreaElement, snapshot: EditSnapshot) {
    if (snapshot.revision < this.buffer.revision) return;
    const cursor = this.buffer.receive(this.client, snapshot, selection(area));
    this.snapshot = snapshot;
    if (area.value !== this.buffer.text) replace(area, this.buffer.text, cursor);
  }
  sync(area: HTMLTextAreaElement, props: Props, refresh: () => void) {
    if (this.composing) return;
    try {
      if (this.response) {
        this.receive(area, this.response);
        this.response = undefined;
      }
      this.receive(area, props.snapshot);
    } catch {
      this.error = "The shared message changed too much to merge.";
      return;
    }
    if (props.readOnly || this.sending || this.error) return;
    const cursor = document.activeElement === area ? selection(area) : null;
    if (!this.buffer.dirty && this.lastCursor === JSON.stringify(cursor)) return;
    this.lastCursor = JSON.stringify(cursor);
    const request = this.buffer.request(cursor);
    this.sending = true;
    void props
      .update(request)
      .then(
        (snapshot) => {
          this.response = snapshot;
        },
        () => {
          if (!request.change) return;
          this.lastCursor = "";
          this.error = "Could not sync with the shared message.";
        },
      )
      .finally(() => {
        this.sending = false;
        refresh();
      });
  }
}

export function SharedEditor(props: Props) {
  const area = useRef<HTMLTextAreaElement>(null),
    mirror = useRef<HTMLDivElement>(null),
    overlay = useRef<HTMLDivElement>(null);
  const [doc, reset] = useState(() => new Draft(props));
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const changed = props.generation !== doc.generation || props.client !== doc.client;
  const [error, warn] = useState("");
  useLayoutEffect(() => {
    const input = area.current!;
    const observer = new ResizeObserver(refresh);
    observer.observe(input);
    document.fonts.addEventListener("loadingdone", refresh);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", refresh);
    };
  }, []);
  useLayoutEffect(() => {
    const input = area.current!;
    if (changed) {
      overlay.current!.replaceChildren();
      if (doc.buffer.dirty || doc.composing) {
        warn("This editing session ended. Your unsynced text is still here.");
        props.onDirty(true);
      } else reset(new Draft(props));
      return;
    }
    doc.sync(input, props, refresh);
    props.onDirty(doc.buffer.dirty || doc.composing || props.snapshot.revision !== doc.buffer.revision);
    warn(doc.error);
    paint(input, mirror.current!, overlay.current!, doc, props.peers);
  });
  return (
    <>
      <div className="shared-editor">
        <textarea
          ref={area}
          aria-label="Shared message"
          placeholder="Write a shared message…"
          rows={2}
          maxLength={draftLimit}
          readOnly={props.readOnly || changed || !!error}
          onFocus={refresh}
          onBlur={refresh}
          onSelect={refresh}
          onScroll={refresh}
          onCompositionStart={() => {
            doc.composing = true;
            refresh();
          }}
          onCompositionEnd={() => {
            doc.composing = false;
            refresh();
          }}
          onInput={({ currentTarget: input }) => {
            doc.buffer.input(input.value, input.selectionStart);
            refresh();
          }}
        />
        <div ref={mirror} className="shared-mirror" aria-hidden="true" />
        <div ref={overlay} className="shared-overlay" aria-hidden="true" />
      </div>
      {error && (
        <div role="alert" className="shared-error">
          {error} Copy anything you want to keep.
          {!changed && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                doc.error = "";
                refresh();
              }}
            >
              Retry
            </button>
          )}
          <button type="button" className="btn small" onClick={() => reset(new Draft(props))}>
            Use latest draft
          </button>
        </div>
      )}
    </>
  );
}
