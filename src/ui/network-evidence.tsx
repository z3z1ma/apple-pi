import { useState } from "react";
import { operation, type DeliveryDetails } from "./api.ts";
import { SentAttachments } from "./record-attachments.tsx";

// Never turn a remote sender's prose into local links, views or paths. Only
// explicitly attached citations get controls, and only a click fetches bytes.
function Citation({ value }: { value: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<string>();
  const [preview, setPreview] = useState("");
  const file = value.startsWith("file:");
  async function read() {
    setBusy(true);
    setError("");
    try {
      const result = await operation("transcript", { ref: value });
      if (!result) throw new Error("Evidence unavailable.");
      if (file) setCopy((result.attachment as { id: string }).id);
      else setPreview(result.text.split("\nConversation preview.")[0]!);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Evidence unavailable.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {copy ? (
        <SentAttachments ids={[copy]} previews={false} />
      ) : (
        <button
          className="link"
          type="button"
          title={value}
          disabled={busy}
          onClick={preview ? () => setPreview("") : read}
        >
          {busy ? "Fetching…" : file ? "Fetch verified copy" : preview ? "Hide entry" : "Read entry"} ·{" "}
          {value.split("/")[0]!.split(":")[1]}
        </button>
      )}
      {error && <span className="fail-fact">{error}</span>}
      {preview && <p className="network-delivery">{preview}</p>}
    </div>
  );
}

export function NetworkEvidence({ details }: { details: DeliveryDetails | undefined }) {
  return (
    <>
      {details?.networkRefs?.map((value, i) =>
        /^(entry|file):/.test(value) ? <Citation key={`${value}:${i}`} value={value} /> : null,
      )}
      <SentAttachments ids={details?.attachments} previews={false} />
    </>
  );
}
