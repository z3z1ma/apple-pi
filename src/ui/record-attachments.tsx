import { useEffect, useRef, useState } from "react";
import { isImageMimeType, type Attachment } from "../core/attachments.ts";
import { attachmentBlob, attachmentMetadata, bytes } from "./api.ts";
import { useAttachmentUrl } from "./attachment-url.ts";
import { AnnotatedImage } from "./annotations.tsx";
import { imageFragment } from "./annotation-model.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { RefChip } from "./words.tsx";
import "./record-attachments.css";

// An image in a fixed frame that opens larger in a dialog with its reference; with a reference it can be attached.
export function Picture({ src, alt, reference }: { src: string; alt: string; reference?: string | undefined }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className="picture"
        aria-label={`Open ${alt} larger`}
        onClick={() => dialog.current?.showModal()}
      >
        <img src={src} alt={alt} />
      </button>
      <dialog
        ref={dialog}
        className="picture-dialog"
        onClick={(event) => event.target === dialog.current && dialog.current.close()}
      >
        {reference ? (
          <AnnotatedImage src={src} alt={alt} reference={reference} onDone={() => dialog.current?.close()} />
        ) : (
          <img src={src} alt={alt} />
        )}
        <p className="fact-line">
          <span>{alt}</span>
          {reference && <RefChip value={reference} />}
        </p>
        <div className="row">
          <button className="btn" autoFocus onClick={() => dialog.current?.close()}>
            Close <Kbd of={KEYS.anywhere.close} />
          </button>
        </div>
      </dialog>
    </>
  );
}

export function Pictures({
  content,
  reference,
  selected,
}: {
  content: unknown;
  reference?: string | undefined;
  selected?: string;
}) {
  if (!Array.isArray(content)) return null;
  const fragment = imageFragment(selected ?? "");
  return content.map((block, i) => {
    if (block.type !== "image") return null;
    const src = `data:${block.mimeType};base64,${block.data}`;
    const alt = `image, ${block.mimeType}`;
    const ref = reference ? `${reference}#image=${i}` : undefined;
    return ref && fragment.image === String(i) ? (
      <AnnotatedImage
        key={i}
        src={src}
        alt={alt}
        reference={ref}
        {...(fragment.region ? { initialRegion: fragment.region } : {})}
      />
    ) : (
      <Picture key={i} src={src} alt={alt} reference={ref} />
    );
  });
}

function AttachmentDownload({ attachment }: { attachment: Attachment }) {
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
    <div className="sent-attachment-file">
      <button type="button" className="link" disabled={busy} onClick={() => void download()}>
        {attachment.name}
      </button>
      <span className="fact-line">{bytes(attachment.size)}</span>
      {error && <span className="fail-fact">Download failed</span>}
    </div>
  );
}

function AttachmentPicture({
  src,
  attachment,
  reference,
  selected,
}: {
  src: string;
  attachment: Attachment;
  reference?: string | undefined;
  selected?: string | undefined;
}) {
  const ref = reference ? `${reference}#attachment=${attachment.id}` : undefined;
  const fragment = imageFragment(selected ?? "");
  if (ref && fragment.attachment === attachment.id)
    return (
      <AnnotatedImage
        src={src}
        alt={attachment.name}
        reference={ref}
        {...(fragment.region ? { initialRegion: fragment.region } : {})}
      />
    );
  return <Picture src={src} alt={attachment.name} reference={ref} />;
}

function AttachmentRecord({
  id,
  previews,
  reference,
  selected,
}: {
  id: string;
  previews: boolean;
  reference?: string | undefined;
  selected?: string | undefined;
}) {
  const [loaded, setLoaded] = useState<Attachment | null>();
  useEffect(() => {
    let active = true;
    attachmentMetadata(id).then(
      (value) => active && setLoaded(value),
      () => active && setLoaded(null),
    );
    return () => {
      active = false;
    };
  }, [id]);
  const attachment = loaded;
  const url = useAttachmentUrl(previews && attachment && isImageMimeType(attachment.mimeType) ? id : undefined);
  return (
    <li>
      {url && attachment && (
        <AttachmentPicture src={url} attachment={attachment} reference={reference} selected={selected} />
      )}
      {attachment ? (
        <AttachmentDownload attachment={attachment} />
      ) : (
        <span className="fact-line">{loaded === null ? "Attachment unavailable" : "Loading attachment…"}</span>
      )}
    </li>
  );
}

// Delivery entries already hold the image blocks the model actually saw. Other message records carry immutable IDs.
export function SentAttachments({
  ids,
  previews = true,
  reference,
  selected,
}: {
  ids?: string[] | string | null | undefined;
  previews?: boolean;
  reference?: string | undefined;
  selected?: string | undefined;
}) {
  const entries: string[] = typeof ids === "string" ? JSON.parse(ids) : (ids ?? []);
  if (!entries.length) return null;
  return (
    <ul className="sent-attachments">
      {entries.map((id) => (
        <AttachmentRecord key={id} id={id} previews={previews} reference={reference} selected={selected} />
      ))}
    </ul>
  );
}
