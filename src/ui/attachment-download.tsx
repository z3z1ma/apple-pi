import { useState } from "react";
import type { Attachment } from "../core/attachments.ts";
import { attachmentBlob, bytes } from "./api.ts";

export function AttachmentDownload({ attachment }: { attachment: Attachment }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const download = async () => {
    setBusy(true);
    setError(false);
    try {
      const blob = await attachmentBlob(attachment.id);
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
        {attachment.name}
      </button>
      <span className="fact-line">{bytes(attachment.size)}</span>
      {error && <span className="fail-fact">Download failed</span>}
    </span>
  );
}
