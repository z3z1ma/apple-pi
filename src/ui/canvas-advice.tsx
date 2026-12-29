import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Box, Item, Shape } from "../core/canvas.ts";
import { itemBounds, itemMap } from "../core/canvas-geometry.ts";
import type { CanvasRoomEntry } from "../core/canvas-room.ts";
import { AskAgents } from "./ask-agents.tsx";
import { canvasPng, textHeight } from "./canvas-art.tsx";
import { fragment } from "./canvas-editor-model.ts";

export type CanvasReview = { room: CanvasRoomEntry; revision: number; blocked: boolean };
type Props = CanvasReview & {
  items: Item[];
  scope: { box: Box; label: string; ids: string[] | undefined };
  add: (note: Shape, fail: (message: string) => void) => boolean;
};

async function snapshot({ items, scope, revision }: Props) {
  // A selection isn't a rectangular crop. Resolve loose connectors but never
  // include unselected objects, even if they're inside the selection bounds.
  if (!items.length) throw new Error("Add an object before requesting a new review.");
  const ids = new Set(scope.ids);
  const scene = ids.size ? fragment(items, ids).filter((it) => ids.has(it.id)) : items;
  const png = await canvasPng(scene, scope.box);
  const file = new File([png], `canvas-v${revision}.png`, { type: "image/png" });
  return { file, label: `Canvas PNG · ${scope.label}`, revision };
}

// Place below the current selection (or board), moving down only as far as
// needed to leave existing work uncovered. The user can move it like any note.
function feedback(items: Item[], box: Box, text: string): Shape {
  const note: Shape = { type: "note", id: crypto.randomUUID(), x: box.x, y: box.y + box.h + 16, w: 300, h: 96, text };
  note.h = Math.max(note.h, textHeight(note));
  const map = itemMap(items);
  const bounds = items.map((it) => itemBounds(it, map)).sort((a, b) => a.y - b.y);
  for (const b of bounds) {
    if (b.y >= note.y + note.h) break;
    if (b.y + b.h > note.y && b.x < note.x + note.w && b.x + b.w > note.x) note.y = b.y + b.h + 16;
  }
  return note;
}

function Draft({ items, scope, add, blocked, body, close }: Props & { body: string; close: () => void }) {
  const [text, edit] = useState(body);
  const [error, fail] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => dialog.current!.showModal(), []);
  function publish() {
    const note = feedback(items, scope.box, text);
    if (add(note, (message) => fail(message.replace(note.id, "of this note")))) dialog.current!.close();
  }
  const tooLong = text.length > 8000;
  return (
    <dialog
      className="canvas-chat"
      aria-labelledby={title}
      ref={dialog}
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="form">
        <h2 id={title}>Add a shared note</h2>
        <div className="canvas-chat-note">
          Everyone on this canvas can read and edit the note. Only the text below is added.
        </div>
        <textarea
          aria-label="Note text"
          rows={7}
          value={text}
          onChange={(e) => {
            fail("");
            edit(e.target.value);
          }}
        />
        {tooLong && <div role="alert">Shorten the note to 8,000 characters or fewer.</div>}
        {error && <div role="alert">{error}</div>}
        {blocked && <div role="status">Waiting for the canvas to sync.</div>}
        <div className="row">
          <button className="btn" onClick={() => dialog.current!.close()}>
            Cancel
          </button>
          <button className="btn primary" disabled={blocked || tooLong || !text.trim()} onClick={publish}>
            Add to canvas
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function CanvasAdvice(props: Props) {
  const { room, blocked } = props;
  const [draft, setDraft] = useState<string>();
  return (
    <>
      <AskAgents
        to={{ peer: room.host, canvas: room.id }}
        disabled={blocked}
        snapshot={() => snapshot(props)}
        useLabel="Draft a note"
        onUse={({ body }) => setDraft(body)}
      />
      {draft !== undefined && <Draft {...props} body={draft} close={() => setDraft(undefined)} />}
    </>
  );
}
