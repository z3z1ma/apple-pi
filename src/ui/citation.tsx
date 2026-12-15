import { RefFace } from "./ref-face.tsx";
import { useState } from "react";
import type { Attachment } from "../core/attachments.ts";
import { operation } from "./api.ts";
import { AttachmentDownload } from "./attachment-download.tsx";

function actionLabel(kind: string, preview: string) {
  return kind === "file" ? "Fetch verified copy" : preview ? `Hide ${kind}` : `Read ${kind}`;
}

// Never turn a remote sender's prose into local links, views or paths. Only
// explicitly attached citations get controls, and only a click fetches bytes.
export function Citation({ value, inline = false }: { value: string; inline?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<Attachment>();
  const [preview, setPreview] = useState("");
  const kind = value.split(":")[0]!;
  const file = kind === "file";
  async function read() {
    setBusy(true);
    setError("");
    try {
      const result = await operation("transcript", { ref: value });
      if (!result) throw new Error("Evidence unavailable.");
      if (file) setCopy(result.attachment as Attachment);
      else setPreview(kind === "entry" ? result.text.split("\nConversation preview.")[0]! : result.text);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Evidence unavailable.");
    } finally {
      setBusy(false);
    }
  }
  const action = actionLabel(kind, preview);
  const label = inline ? value : `${action} · ${value.split("/")[0]!.split(":")[1]}`;
  return (
    <span>
      {copy ? (
        <AttachmentDownload attachment={copy} />
      ) : (
        <button
          className="ref ref-chip"
          type="button"
          title={value}
          disabled={busy}
          onClick={preview ? () => setPreview("") : read}
        >
          <RefFace value={value}>{busy ? "Fetching…" : label}</RefFace>
        </button>
      )}
      {error && <span className="fail-fact">{error}</span>}
      {preview && <span className="network-delivery">{preview}</span>}
    </span>
  );
}
