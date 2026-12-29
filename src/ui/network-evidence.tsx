import { useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { isImageMimeType, type Attachment } from "../core/attachments.ts";
import { attachmentBlob, request, type DeliveryDetails } from "./api.ts";
import { Citation } from "./citation.tsx";
import {
  AttachmentButton,
  checkFiles,
  clipboardFiles,
  ComposerAttachments,
  uploadDraftFile,
} from "./composer-attachments.tsx";
import { localOwner } from "./identity.ts";
import { LocalClipPicker } from "./local-clip-picker.tsx";
import type { Destination } from "./network-api.ts";
import { SharedPreview, SentAttachments } from "./record-attachments.tsx";
import "./network-evidence.css";

type Source = { to: Destination | undefined; seq?: number; contribution?: number };
// A peer's IDs are never local reads, even if the chat or contribution is gone.
export async function readCopy(file: Attachment, { to, seq, contribution }: Source) {
  if (!to) return attachmentBlob(file.id);
  const query = new URLSearchParams({ ...to, attachment: file.id });
  if (seq !== undefined) query.set("seq", String(seq));
  if (contribution !== undefined) query.set("contribution", String(contribution));
  const result = await request(`/api/network/attachment?${query}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!result.ok) throw new Error("Copy unavailable");
  const blob = await result.blob();
  if (blob.size !== file.size) throw new Error("Unexpected file size");
  return blob.slice(0, blob.size, isImageMimeType(file.mimeType) ? file.mimeType : "application/octet-stream");
}
export function SharedCopies({ files, ...source }: Source & { files?: Attachment[] | undefined }) {
  if (!files?.length) return null;
  return (
    <ul className="sent-attachments" aria-label="Shared copies">
      {files.map((file) => (
        <SharedPreview
          key={JSON.stringify([source.to?.peer, source.to?.id, source.seq, source.contribution, file.id])}
          file={file}
          load={() => readCopy(file, source)}
        />
      ))}
    </ul>
  );
}

type Composer = { files: Attachment[]; change: (files: Attachment[]) => void; busy: boolean };
// Upload to this workspace only. Group publication is part of the eventual
// post, never the drop, paste, preview, or a background autosave.
export function useSharedEvidence({ files, change, busy }: Composer) {
  const [picker, choose] = useState(false);
  const [error, fail] = useState("");
  const [uploading, pending] = useState(false);
  const current = useRef<Composer>(null);
  useLayoutEffect(() => {
    current.current = { files, change, busy };
    return () => {
      current.current = null;
    };
  });
  const active = useRef(false);
  async function add(batch: File[]) {
    if (!batch.length || busy || active.current) return;
    active.current = true;
    pending(true);
    fail("");
    try {
      checkFiles(batch, files);
      const staged: Attachment[] = [];
      for (const file of batch) {
        if (!current.current) return;
        staged.push(await uploadDraftFile(file));
      }
      const draft = current.current;
      if (!draft || draft.busy) return;
      checkFiles(batch, draft.files);
      draft.change([...draft.files, ...staged]);
    } catch (reason) {
      fail(String(reason));
    } finally {
      active.current = false;
      pending(false);
    }
  }
  const disabled = busy || uploading;
  const events = {
    onPaste(e: ClipboardEvent<HTMLElement>) {
      if ((e.target as Element).closest("dialog")) return;
      const batch = clipboardFiles(e.clipboardData);
      if (batch.length) {
        e.preventDefault();
        e.stopPropagation();
        void add(batch);
      }
    },
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = disabled ? "none" : "copy";
      if (!disabled) e.currentTarget.dataset.dropping = "";
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) delete e.currentTarget.dataset.dropping;
    },
    onDrop(e: DragEvent<HTMLElement>) {
      delete e.currentTarget.dataset.dropping;
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      void add(Array.from(e.dataTransfer.files));
    },
  };
  const tools = (
    <div className="shared-tools">
      <AttachmentButton disabled={disabled} add={(batch) => void add(batch)} />
      {localOwner() && (
        <button type="button" className="link" disabled={disabled} onClick={() => choose(true)}>
          From workspace
        </button>
      )}
      {picker && <LocalClipPicker onClose={() => choose(false)} onAdd={(file) => void add([file])} />}
    </div>
  );
  const tray = (
    <>
      <div inert={busy || uploading}>
        <ComposerAttachments
          files={files}
          uploading={uploading}
          error={error}
          dismiss={() => fail("")}
          remove={(id) => change(files.filter((f) => f.id !== id))}
        />
      </div>
      {!!files.length && <p className="shared-warning">Sending shares copies with current and future chat readers.</p>}
    </>
  );
  return {
    events,
    busy: disabled,
    tools,
    tray,
  };
}

export function NetworkEvidence({ details }: { details: DeliveryDetails | undefined }) {
  return (
    <>
      {details?.networkRefs?.map((value, i) =>
        /^(entry|file|task|run|observation):/.test(value) ? <Citation key={`${value}:${i}`} value={value} /> : null,
      )}
      {details?.advisor && (
        <p className="fact-line">
          With <bdi>{details.advisor}</bdi>
        </p>
      )}
      <LocalCopies details={details} />
    </>
  );
}

export function LocalCopies({ details }: { details: DeliveryDetails | undefined }) {
  return (
    <>
      {details?.publishedAttachments && <p className="fact-line">Copies shared with chat readers</p>}
      <SentAttachments ids={details?.attachments} previews={false} shared={!!details?.publishedAttachments} />
    </>
  );
}
