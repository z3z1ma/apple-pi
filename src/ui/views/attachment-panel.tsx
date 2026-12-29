import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { MAX_ATTACHMENT_BYTES } from "../../core/attachments.ts";
import type { PanelProps } from "./app-panel.tsx";
import "./attachment-panel.css";

// Only inert text crosses this boundary. Never accept a path, upload ID, MIME type or audience.
export const textAttachment = z.strictObject({
  name: z
    .string()
    .max(120)
    .regex(/^[^/\\\p{Cc}\p{Cf}]+\.txt$/u),
  text: z.string().min(1).max(MAX_ATTACHMENT_BYTES),
});

function preview(request: unknown) {
  const input = textAttachment.safeParse(request).data;
  if (!input) return;
  const file = new File([input.text], input.name, { type: "text/plain" });
  return file.size <= MAX_ATTACHMENT_BYTES ? { file, text: input.text } : undefined;
}

export default function AttachmentPanel({ request, stage, close }: PanelProps) {
  const [item] = useState(() => preview(request));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function attach() {
    if (!item || !stage || busy) return;
    setBusy(true);
    setError("");
    try {
      await stage(item.file);
      dialog.current?.close("attached");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }
  const refusal = !item
    ? "Expected a .txt attachment up to 10 MiB."
    : !stage
      ? "No composer is available here."
      : error;
  return createPortal(
    <dialog
      className="app-attachment"
      aria-label="Attach to composer"
      ref={dialog}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) close(e.currentTarget.returnValue === "attached");
      }}
    >
      <header>
        <h2>Attach to composer</h2>
        <span>{item && `${item.file.size.toLocaleString()} bytes`}</span>
      </header>
      {item && (
        <>
          <bdi>{item.file.name}</bdi>
          <pre className="attachment-text" tabIndex={0} dir="auto">
            {item.text}
          </pre>
        </>
      )}
      {refusal && <p role="alert">{refusal}</p>}
      <footer>
        <span>Uploads to this host without sending a message.</span>
        <button className="btn" type="button" onClick={() => dialog.current?.close()} disabled={busy}>
          Cancel
        </button>
        <button className="btn primary" type="button" onClick={attach} disabled={!stage || !item || busy}>
          {busy ? "Attaching…" : "Attach"}
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
