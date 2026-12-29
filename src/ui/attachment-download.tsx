import { useState } from "react";
import { MAX_ATTACHMENT_BYTES, type Attachment } from "../core/attachments.ts";
import { attachmentBlob, bytes } from "./api.ts";

// Android WebView cannot hand blob: URLs to the system download manager. Only
// the paired, top-level shell can ask for a user-selected document destination.
type SaveWindow = Window & { ApplePiSave?: { postMessage(frame: ArrayBuffer): void } };

async function saveDocument(blob: Blob, name: string) {
  const shell = window.top as SaveWindow | null;
  // Cross-origin embedders must never be consulted for a workspace download.
  const save = (window as SaveWindow).ApplePiSave && shell?.ApplePiSave;
  if (!save) return false;
  const label = new TextEncoder().encode(name);
  if (!label.length || label.length > 1024 || label.includes(0) || blob.size > MAX_ATTACHMENT_BYTES)
    throw new Error("Invalid attachment");
  const frame = new Uint8Array(label.length + 1 + blob.size);
  frame.set(label);
  frame.set(new Uint8Array(await blob.arrayBuffer()), label.length + 1);
  save.postMessage(frame.buffer);
  return true;
}

export function AttachmentDownload({ attachment, load }: { attachment: Attachment; load?: () => Promise<Blob> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const download = async () => {
    setBusy(true);
    setError(false);
    try {
      const blob = await (load ? load() : attachmentBlob(attachment.id));
      if (await saveDocument(blob, attachment.name)) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = attachment.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="sent-attachment-file">
      <button type="button" className="link" disabled={busy} onClick={() => void download()}>
        <bdi>{attachment.name}</bdi>
      </button>
      <span className="fact-line">{bytes(attachment.size)}</span>
      {error && <span className="fail-fact">Download failed</span>}
    </span>
  );
}
